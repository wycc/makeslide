import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { config } from '../src/config';
import { setSystemAuthSettings } from '../src/services/aiSettings';
import { __dropSyncSessionsForTest, __getSyncSessionForTest, endOverTimeQuizzes } from '../src/routes/pdfs/sync';

// 考試時間：老師按「開始測驗」起算，時間到伺服器自動結束測驗並提交草稿（老師不在也會結束）。

function cookieFor(sub: string): Record<string, string> {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return { cookie: `makeslide_session=${encodeURIComponent(`${payload}.${signature}`)}`, 'content-type': 'application/json' };
}

const OWNER = cookieFor('owner-exam');
const STUDENT = cookieFor('student-exam-1');

setSystemAuthSettings({ googleAuthEnabled: false });

type App = Awaited<ReturnType<typeof buildApp>>;

function seedPdf(pdfId: string): void {
  const t = new Date().toISOString();
  db.prepare(`DELETE FROM pdf_sync_sessions WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM quiz_sets WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,progress_step,progress_current,progress_total,error_message,user_prompt,require_script_confirmation,owner_sub,visibility,tts_voice,tts_speed,script_max_chars_per_page,created_at,updated_at)
     VALUES (?,?,?,'ready',1,NULL,NULL,NULL,NULL,NULL,0,'owner-exam','public',NULL,NULL,NULL,?,?)`,
  ).run(pdfId, 't', `${pdfId}.pdf`, t, t);
}

function cleanup(pdfId: string): void {
  db.prepare(`DELETE FROM quiz_attempts WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdf_sync_sessions WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM quiz_sets WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
}

const QUESTIONS = [
  { id: 'q1', type: 'single', question: '1+1=?', options: [{ text: '1' }, { text: '2' }], answer_indices: [1], explanation: '' },
];

function saveQuiz(app: App, pdfId: string, extra: Record<string, unknown> = {}) {
  return app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes`, headers: OWNER, payload: { title: '小考', prompt: '', questions: QUESTIONS, require_access_code: false, ...extra } });
}

async function pushState(app: App, pdfId: string, extra: Record<string, unknown>): Promise<void> {
  const resp = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${pdfId}/sync/state`,
    headers: OWNER,
    payload: { client_id: 'master-exam', page_number: 1, is_playing: false, current_time: 0, ...extra },
  });
  assert.equal(resp.statusCode, 200, resp.body);
}

async function startQuiz(app: App, pdfId: string, quizId: number): Promise<void> {
  const join = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/join`, headers: OWNER, payload: { client_id: 'master-exam' } });
  assert.equal(join.statusCode, 200, join.body);
  await pushState(app, pdfId, { quiz_mode: true, active_quiz_id: quizId, quiz_show_answers: false, quiz_session_reset: true });
}

async function studentState(app: App, pdfId: string): Promise<Record<string, unknown>> {
  const resp = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/state?client_id=stu-1`, headers: STUDENT });
  assert.equal(resp.statusCode, 200, resp.body);
  return resp.json() as Record<string, unknown>;
}

test('exam_duration_minutes defaults to 120, can be changed, and is validated', async () => {
  const pdfId = 'exam-dur-save-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const created = await saveQuiz(app, pdfId);
    assert.equal(created.statusCode, 201, created.body);
    const quiz = created.json() as { id: number; exam_duration_minutes: number };
    assert.equal(quiz.exam_duration_minutes, 120);

    const updated = await app.inject({ method: 'PUT', url: `/api/pdfs/${pdfId}/quizzes/${quiz.id}`, headers: OWNER, payload: { title: '小考', prompt: '', questions: QUESTIONS, exam_duration_minutes: 45 } });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal((updated.json() as { exam_duration_minutes: number }).exam_duration_minutes, 45);
    const listed = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes`, headers: OWNER });
    assert.equal((listed.json() as { quizzes: Array<{ exam_duration_minutes: number }> }).quizzes[0]?.exam_duration_minutes, 45);

    assert.equal((await saveQuiz(app, pdfId, { exam_duration_minutes: 0 })).statusCode, 400);
    assert.equal((await saveQuiz(app, pdfId, { exam_duration_minutes: 24 * 60 + 1 })).statusCode, 400);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('starting a quiz sets quiz_ends_at from the exam duration; a realtime poll and ending clear it', async () => {
  const pdfId = 'exam-dur-start-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quizId = (( await saveQuiz(app, pdfId, { exam_duration_minutes: 30 })).json() as { id: number }).id;
    const before = Date.now();
    await startQuiz(app, pdfId, quizId);
    const endsAt = Date.parse(String((await studentState(app, pdfId)).quiz_ends_at));
    assert.ok(endsAt >= before + 30 * 60_000 && endsAt <= Date.now() + 30 * 60_000, `quiz_ends_at ${endsAt}`);
    const persisted = db.prepare(`SELECT quiz_ends_at FROM pdf_sync_sessions WHERE pdf_id = ?`).get(pdfId) as { quiz_ends_at: string | null };
    assert.equal(Date.parse(persisted.quiz_ends_at ?? ''), endsAt);

    await pushState(app, pdfId, { quiz_mode: false, active_quiz_id: null, quiz_show_answers: false });
    assert.equal((await studentState(app, pdfId)).quiz_ends_at, null);

    // 即時投票借用 active_quiz_id 但不帶 quiz_mode：不會有考試時間。
    await pushState(app, pdfId, { active_quiz_id: quizId });
    assert.equal((await studentState(app, pdfId)).quiz_ends_at, null);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('a quiz past its exam duration is ended by the server even when nobody polls, and drafts are auto-submitted', async () => {
  const pdfId = 'exam-dur-end-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quizId = ((await saveQuiz(app, pdfId, { exam_duration_minutes: 10 })).json() as { id: number }).id;
    await startQuiz(app, pdfId, quizId);
    const sessionId = String((await studentState(app, pdfId)).quiz_session_id);
    const draft = await app.inject({
      method: 'PUT', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/draft`, headers: STUDENT,
      payload: { client_id: 'stu-1', session_id: sessionId, code: 'E001', answers: { q1: [1] } },
    });
    assert.equal(draft.statusCode, 200, draft.body);

    // 還沒到時間：不結束。
    assert.deepEqual(endOverTimeQuizzes().filter((id) => id === pdfId), []);

    // 老師早就離開（主控權過期），考試時間也到了：定時檢查直接結束，不需要任何人輪詢。
    const session = __getSyncSessionForTest(pdfId);
    assert.ok(session);
    session.masterExpiresAt = Date.now() - 60_000;
    session.quizEndsAt = Date.now() - 1_000;
    db.prepare(`UPDATE pdf_sync_sessions SET quiz_ends_at = ? WHERE pdf_id = ?`).run(new Date(session.quizEndsAt).toISOString(), pdfId);
    assert.deepEqual(endOverTimeQuizzes().filter((id) => id === pdfId), [pdfId]);

    const state = await studentState(app, pdfId);
    assert.equal(state.quiz_mode, false);
    assert.equal(state.active_quiz_id, null);
    assert.equal(state.quiz_ends_at, null);
    const attempts = db.prepare(`SELECT code, answers_json, auto_submitted FROM quiz_attempts WHERE session_id = ?`).all(sessionId) as Array<{ code: string; answers_json: string; auto_submitted: number }>;
    assert.equal(attempts.length, 1, JSON.stringify(attempts));
    assert.equal(attempts[0]?.code, 'E001');
    assert.deepEqual(JSON.parse(attempts[0]?.answers_json ?? '{}'), { q1: [1] });
    assert.equal(attempts[0]?.auto_submitted, 1);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('a quiz that ran past its exam duration while the server was down ends on the first read after restart', async () => {
  const pdfId = 'exam-dur-restart-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quizId = ((await saveQuiz(app, pdfId)).json() as { id: number }).id;
    await startQuiz(app, pdfId, quizId);
    db.prepare(`UPDATE pdf_sync_sessions SET quiz_ends_at = ? WHERE pdf_id = ?`).run(new Date(Date.now() - 1_000).toISOString(), pdfId);
    __dropSyncSessionsForTest(); // 模擬重啟：記憶體中的場次消失，只剩資料庫
    const state = await studentState(app, pdfId);
    assert.equal(state.quiz_mode, false);
    assert.equal(state.active_quiz_id, null);
    const row = db.prepare(`SELECT quiz_mode, active_quiz_id, quiz_ends_at FROM pdf_sync_sessions WHERE pdf_id = ?`).get(pdfId);
    assert.deepEqual(row, { quiz_mode: 0, active_quiz_id: null, quiz_ends_at: null });
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});

test('the owner can extend the exam by 30 minutes; students cannot; it needs a running quiz', async () => {
  const pdfId = 'exam-dur-extend-01';
  seedPdf(pdfId);
  const app = await buildApp();
  try {
    const quizId = ((await saveQuiz(app, pdfId, { exam_duration_minutes: 10 })).json() as { id: number }).id;
    const extend = (headers: Record<string, string>, payload: Record<string, unknown> = {}) =>
      app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/quiz/extend`, headers, payload });
    assert.equal((await extend(OWNER)).statusCode, 409, 'no running quiz yet');

    await startQuiz(app, pdfId, quizId);
    const before = Date.parse(String((await studentState(app, pdfId)).quiz_ends_at));
    assert.equal((await extend(STUDENT)).statusCode, 403);

    const resp = await extend(OWNER);
    assert.equal(resp.statusCode, 200, resp.body);
    const after = Date.parse((resp.json() as { quiz_ends_at: string }).quiz_ends_at);
    assert.equal(after - before, 30 * 60_000);
    assert.equal(Date.parse(String((await studentState(app, pdfId)).quiz_ends_at)), after, 'students see the new end time');
    const persisted = db.prepare(`SELECT quiz_ends_at FROM pdf_sync_sessions WHERE pdf_id = ?`).get(pdfId) as { quiz_ends_at: string };
    assert.equal(Date.parse(persisted.quiz_ends_at), after);

    // 時間已到：伺服器先結束測驗，延長就太晚了。
    const session = __getSyncSessionForTest(pdfId);
    assert.ok(session);
    session.quizEndsAt = Date.now() - 1_000;
    assert.equal((await extend(OWNER)).statusCode, 409);
    assert.equal((await studentState(app, pdfId)).quiz_mode, false);
  } finally {
    cleanup(pdfId);
    await app.close();
  }
});
