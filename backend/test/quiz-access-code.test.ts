import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { config } from '../src/config';
import { setSystemAuthSettings } from '../src/services/aiSettings';
import { quizAccessCodeFor, quizAccessWindowIndex } from '../src/routes/pdfs/sync';

// 考場驗證碼：開考後老師畫面顯示每 2 分鐘換一次的六位數，學生輸入正確才能開始作答（防止遠端作答）。

function cookieFor(sub: string): Record<string, string> {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return { cookie: `makeslide_session=${encodeURIComponent(`${payload}.${signature}`)}`, 'content-type': 'application/json' };
}

const OWNER = cookieFor('owner-access');
const STUDENT = cookieFor('student-access-1');
const STUDENT2 = cookieFor('student-access-2');

setSystemAuthSettings({ googleAuthEnabled: false });

type App = Awaited<ReturnType<typeof buildApp>>;

function seedPdf(pdfId: string): void {
  const t = new Date().toISOString();
  cleanup(pdfId);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,progress_step,progress_current,progress_total,error_message,user_prompt,require_script_confirmation,owner_sub,visibility,tts_voice,tts_speed,script_max_chars_per_page,created_at,updated_at)
     VALUES (?,?,?,'ready',1,NULL,NULL,NULL,NULL,NULL,0,'owner-access','public',NULL,NULL,NULL,?,?)`,
  ).run(pdfId, 't', `${pdfId}.pdf`, t, t);
}

function cleanup(pdfId: string): void {
  const sessions = db.prepare(`SELECT session_id FROM quiz_access_sessions WHERE pdf_id = ?`).all(pdfId) as Array<{ session_id: string }>;
  for (const { session_id: sid } of sessions) db.prepare(`DELETE FROM quiz_access_grants WHERE session_id = ?`).run(sid);
  db.prepare(`DELETE FROM quiz_access_sessions WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM quiz_attempt_drafts WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM quiz_attempts WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdf_sync_sessions WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM quiz_sets WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
}

const QUESTIONS = [
  { id: 'q1', type: 'single', question: '1+1=?', options: [{ text: '1' }, { text: '2' }], answer_indices: [1], explanation: '' },
];

async function createQuiz(app: App, pdfId: string, extra: Record<string, unknown> = {}): Promise<{ id: number; require_access_code: boolean }> {
  const resp = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes`, headers: OWNER, payload: { title: '小考', prompt: '', questions: QUESTIONS, ...extra } });
  assert.equal(resp.statusCode, 201, resp.body);
  return resp.json() as { id: number; require_access_code: boolean };
}

async function startQuiz(app: App, pdfId: string, quizId: number): Promise<string> {
  const join = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/join`, headers: OWNER, payload: { client_id: 'master-access' } });
  assert.equal(join.statusCode, 200, join.body);
  const start = await app.inject({
    method: 'POST', url: `/api/pdfs/${pdfId}/sync/state`, headers: OWNER,
    payload: { client_id: 'master-access', page_number: 1, is_playing: false, current_time: 0, quiz_mode: true, active_quiz_id: quizId, quiz_show_answers: false, quiz_session_reset: true },
  });
  assert.equal(start.statusCode, 200, start.body);
  return String((await state(app, pdfId, 'probe', STUDENT)).quiz_session_id);
}

async function state(app: App, pdfId: string, clientId: string, headers: Record<string, string>): Promise<Record<string, unknown>> {
  const resp = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/state?client_id=${clientId}`, headers });
  assert.equal(resp.statusCode, 200, resp.body);
  return resp.json() as Record<string, unknown>;
}

function verify(app: App, pdfId: string, clientId: string, headers: Record<string, string>, code: string) {
  return app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/quiz/access-code/verify`, headers, payload: { client_id: clientId, code } });
}

function saveDraft(app: App, pdfId: string, quizId: number, sessionId: string, clientId: string, headers: Record<string, string>) {
  return app.inject({ method: 'PUT', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/draft`, headers, payload: { client_id: clientId, session_id: sessionId, answers: { q1: [1] } } });
}

function submit(app: App, pdfId: string, quizId: number, sessionId: string, clientId: string, headers: Record<string, string>) {
  return app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/attempts`, headers, payload: { client_id: clientId, session_id: sessionId, answers: { q1: [1] } } });
}

/** 與目前（以及上一個、上上個）時段都不同的六位數。 */
function wrongCode(sessionId: string): string {
  const w = quizAccessWindowIndex();
  const used = new Set([w, w - 1, w - 2, w + 1].map((i) => quizAccessCodeFor(sessionId, i)));
  for (let n = 0; ; n++) {
    const c = String(n).padStart(6, '0');
    if (!used.has(c)) return c;
  }
}

test('require_access_code defaults to true and can be turned off', async () => {
  const pdfId = 'access-save-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    assert.equal((await createQuiz(app, pdfId)).require_access_code, true);
    assert.equal((await createQuiz(app, pdfId, { require_access_code: false })).require_access_code, false);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('only the owner can read the access code; it is six digits and rotates every window', async () => {
  const pdfId = 'access-code-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quiz = await createQuiz(app, pdfId);
    const notActive = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/quiz/access-code`, headers: OWNER });
    assert.equal(notActive.statusCode, 409);
    const sessionId = await startQuiz(app, pdfId, quiz.id);

    const resp = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/quiz/access-code`, headers: OWNER });
    assert.equal(resp.statusCode, 200, resp.body);
    const body = resp.json() as { required: boolean; code: string; expires_at: string; window_ms: number };
    assert.equal(body.required, true);
    assert.match(body.code, /^\d{6}$/);
    assert.equal(body.window_ms, 120_000);
    assert.equal(body.code, quizAccessCodeFor(sessionId, quizAccessWindowIndex()));
    assert.ok(Date.parse(body.expires_at) > Date.now());
    assert.notEqual(quizAccessCodeFor(sessionId, 1), quizAccessCodeFor(sessionId, 2), 'different windows give different codes');

    assert.equal((await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/quiz/access-code`, headers: STUDENT })).statusCode, 403);
    // 學生的同步狀態裡看不到碼，只看到「需要驗證」與「是否已驗證」。
    const st = await state(app, pdfId, 'stu-1', STUDENT);
    assert.equal(st.quiz_access_required, true);
    assert.equal(st.quiz_access_verified, false);
    assert.ok(!JSON.stringify(st).includes(body.code), 'the code must not leak through the student state');
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('students must enter the current (or previous) code before drafts and attempts are accepted', async () => {
  const pdfId = 'access-verify-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quiz = await createQuiz(app, pdfId);
    const sessionId = await startQuiz(app, pdfId, quiz.id);

    // 沒驗證：草稿與交卷都被擋（直接打 API 也一樣）。
    const draft = await saveDraft(app, pdfId, quiz.id, sessionId, 'stu-1', STUDENT);
    assert.equal(draft.statusCode, 403, draft.body);
    assert.equal((draft.json() as { error: { code: string } }).error.code, 'QUIZ_ACCESS_CODE_REQUIRED');
    assert.equal((await submit(app, pdfId, quiz.id, sessionId, 'stu-1', STUDENT)).statusCode, 403);

    // 錯的碼、上上個時段的碼都不行。
    const wrong = await verify(app, pdfId, 'stu-1', STUDENT, wrongCode(sessionId));
    assert.equal(wrong.statusCode, 403);
    assert.equal((wrong.json() as { error: { code: string } }).error.code, 'QUIZ_ACCESS_CODE_INVALID');
    const w = quizAccessWindowIndex();
    const stale = quizAccessCodeFor(sessionId, w - 2);
    if (stale !== quizAccessCodeFor(sessionId, w) && stale !== quizAccessCodeFor(sessionId, w - 1)) {
      assert.equal((await verify(app, pdfId, 'stu-1', STUDENT, stale)).statusCode, 403, 'a code two windows old is rejected');
    }

    // 目前的碼可以；之後換分頁（同帳號）也算已驗證。
    assert.equal((await verify(app, pdfId, 'stu-1', STUDENT, quizAccessCodeFor(sessionId, w))).statusCode, 200);
    assert.equal((await state(app, pdfId, 'stu-1', STUDENT)).quiz_access_verified, true);
    assert.equal((await state(app, pdfId, 'stu-1-newtab', STUDENT)).quiz_access_verified, true);
    assert.equal((await saveDraft(app, pdfId, quiz.id, sessionId, 'stu-1', STUDENT)).statusCode, 200);
    assert.equal((await submit(app, pdfId, quiz.id, sessionId, 'stu-1', STUDENT)).statusCode, 201);

    // 剛換碼：上一個時段的碼仍接受（學生輸入到一半換碼不會失敗）。
    assert.equal((await verify(app, pdfId, 'stu-2', STUDENT2, quizAccessCodeFor(sessionId, w - 1))).statusCode, 200);
    assert.equal((await submit(app, pdfId, quiz.id, sessionId, 'stu-2', STUDENT2)).statusCode, 201);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('too many wrong codes are rate limited until the code changes', async () => {
  const pdfId = 'access-limit-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quiz = await createQuiz(app, pdfId);
    const sessionId = await startQuiz(app, pdfId, quiz.id);
    const bad = wrongCode(sessionId);
    for (let i = 0; i < 8; i++) assert.equal((await verify(app, pdfId, 'stu-x', STUDENT, bad)).statusCode, 403);
    const limited = await verify(app, pdfId, 'stu-x', STUDENT, quizAccessCodeFor(sessionId, quizAccessWindowIndex()));
    assert.equal(limited.statusCode, 429, 'even the right code is refused once the limit is hit');
    // 換一個 client 也一樣（以登入帳號計）。
    assert.equal((await verify(app, pdfId, 'stu-x2', STUDENT, bad)).statusCode, 429);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('a quiz with require_access_code off needs no code', async () => {
  const pdfId = 'access-off-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quiz = await createQuiz(app, pdfId, { require_access_code: false });
    const sessionId = await startQuiz(app, pdfId, quiz.id);
    assert.equal((await state(app, pdfId, 'stu-1', STUDENT)).quiz_access_required, false);
    assert.equal((await submit(app, pdfId, quiz.id, sessionId, 'stu-1', STUDENT)).statusCode, 201);
    const code = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/quiz/access-code`, headers: OWNER });
    assert.equal((code.json() as { required: boolean }).required, false);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});
