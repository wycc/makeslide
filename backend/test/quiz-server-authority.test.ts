import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { config } from '../src/config';
import { setSystemAuthSettings } from '../src/services/aiSettings';

// docs/quiz-robustness-fixes.md #1、#2、#3、#16：伺服器成為作答／交卷的依據。

function cookieFor(sub: string): Record<string, string> {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return { cookie: `makeslide_session=${encodeURIComponent(`${payload}.${signature}`)}`, 'content-type': 'application/json' };
}

const OWNER = cookieFor('owner-auth');
const STUDENT = cookieFor('student-auth-1');
const STUDENT2 = cookieFor('student-auth-2');

setSystemAuthSettings({ googleAuthEnabled: false });

type App = Awaited<ReturnType<typeof buildApp>>;

function seedPdf(pdfId: string): void {
  const t = new Date().toISOString();
  db.prepare(`DELETE FROM quiz_sets WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,progress_step,progress_current,progress_total,error_message,user_prompt,require_script_confirmation,owner_sub,visibility,tts_voice,tts_speed,script_max_chars_per_page,created_at,updated_at)
     VALUES (?,?,?,'ready',1,NULL,NULL,NULL,NULL,NULL,0,'owner-auth','public',NULL,NULL,NULL,?,?)`,
  ).run(pdfId, 't', `${pdfId}.pdf`, t, t);
}

async function createQuiz(app: App, pdfId: string): Promise<number> {
  const resp = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${pdfId}/quizzes`,
    headers: OWNER,
    payload: {
      title: '小考',
      prompt: '',
      // 這裡測的不是考場驗證碼（見 quiz-access-code.test.ts），關掉以免每位學生都要先驗證。
      require_access_code: false,
      questions: [
        { id: 'q1', type: 'single', question: '1+1=?', options: [{ text: '1' }, { text: '2' }], answer_indices: [1], explanation: '' },
        { id: 'q2', type: 'single', question: '2+2=?', options: [{ text: '4' }, { text: '5' }], answer_indices: [0], explanation: '' },
      ],
    },
  });
  assert.equal(resp.statusCode, 201, resp.body);
  return (resp.json() as { id: number }).id;
}

async function pushState(app: App, pdfId: string, extra: Record<string, unknown>): Promise<void> {
  const resp = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${pdfId}/sync/state`,
    headers: OWNER,
    payload: { client_id: 'master-1', page_number: 1, is_playing: false, current_time: 0, ...extra },
  });
  assert.equal(resp.statusCode, 200, resp.body);
}

/** 老師加入並開始測驗，回傳場次 id。 */
async function startQuiz(app: App, pdfId: string, quizId: number): Promise<string> {
  const join = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/join`, headers: OWNER, payload: { client_id: 'master-1' } });
  assert.equal(join.statusCode, 200, join.body);
  await pushState(app, pdfId, { quiz_mode: true, active_quiz_id: quizId, quiz_show_answers: false, quiz_session_reset: true });
  return studentState(app, pdfId, 'probe', STUDENT).then((s) => s.quiz_session_id as string);
}

async function endQuiz(app: App, pdfId: string): Promise<void> {
  await pushState(app, pdfId, { quiz_mode: false, active_quiz_id: null, quiz_show_answers: false });
}

async function studentState(app: App, pdfId: string, clientId: string, headers: Record<string, string>): Promise<Record<string, unknown>> {
  const resp = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/state?client_id=${clientId}`, headers });
  assert.equal(resp.statusCode, 200, resp.body);
  return resp.json() as Record<string, unknown>;
}

function submit(app: App, pdfId: string, quizId: number, sessionId: string, clientId: string, headers: Record<string, string>, answers: Record<string, number[]>, code: string | null = null) {
  return app.inject({
    method: 'POST',
    url: `/api/pdfs/${pdfId}/quizzes/${quizId}/attempts`,
    headers,
    payload: { client_id: clientId, session_id: sessionId, code, answers },
  });
}

function saveDraft(app: App, pdfId: string, quizId: number, sessionId: string, clientId: string, headers: Record<string, string>, answers: Record<string, number[]>, code: string | null = null) {
  return app.inject({
    method: 'PUT',
    url: `/api/pdfs/${pdfId}/quizzes/${quizId}/draft`,
    headers,
    payload: { client_id: clientId, session_id: sessionId, code, answers },
  });
}

function attemptsFor(sessionId: string) {
  return db
    .prepare(`SELECT client_id, sub, code, answers_json, score, reopened_at, auto_submitted FROM quiz_attempts WHERE session_id = ? ORDER BY id`)
    .all(sessionId) as Array<{ client_id: string; sub: string | null; code: string | null; answers_json: string; score: number; reopened_at: string | null; auto_submitted: number }>;
}

function grantReentry(app: App, pdfId: string, quizId: number, clientId: string, headers: Record<string, string>) {
  return app.inject({
    method: 'POST',
    url: `/api/pdfs/${pdfId}/sync/quiz/progress`,
    headers,
    payload: { client_id: clientId, quiz_id: quizId, answered_count: 0, total_questions: 2, submitted: false, reentry_allowed: true },
  });
}

test('#1 a student cannot grant themselves re-entry; the owner can, without overwriting the student row', async () => {
  seedPdf('qsa-reentry-01');
  const app = await buildApp();
  try {
    const quizId = await createQuiz(app, 'qsa-reentry-01');
    await startQuiz(app, 'qsa-reentry-01', quizId);
    const report = await app.inject({
      method: 'POST',
      url: '/api/pdfs/qsa-reentry-01/sync/quiz/progress',
      headers: STUDENT,
      payload: { client_id: 'stu-a', user_code: 'S001', quiz_id: quizId, answered_count: 2, total_questions: 2, submitted: true },
    });
    assert.equal(report.statusCode, 200, report.body);

    const self = await grantReentry(app, 'qsa-reentry-01', quizId, 'stu-a', STUDENT);
    assert.equal(self.statusCode, 403);
    assert.equal((await studentState(app, 'qsa-reentry-01', 'stu-a', STUDENT)).quiz_allow_reentry, false);

    const byOwner = await grantReentry(app, 'qsa-reentry-01', quizId, 'stu-a', OWNER);
    assert.equal(byOwner.statusCode, 200, byOwner.body);
    assert.equal((await studentState(app, 'qsa-reentry-01', 'stu-a', STUDENT)).quiz_allow_reentry, true);

    const masterView = await app.inject({ method: 'GET', url: '/api/pdfs/qsa-reentry-01/sync/state?client_id=master-1', headers: OWNER });
    const row = (masterView.json() as { quiz_progress: Array<{ client_id: string; code: string | null; answered_count: number }> }).quiz_progress
      .find((p) => p.client_id === 'stu-a');
    assert.equal(row?.code, 'S001', 'the owner grant must not wipe the student code');
    assert.equal(row?.answered_count, 2, 'the owner grant must not overwrite the student progress');
  } finally {
    await app.close();
  }
});

test('#2 the same student cannot submit again from another tab, but the same tab may resend', async () => {
  seedPdf('qsa-second-tab-01');
  const app = await buildApp();
  try {
    const quizId = await createQuiz(app, 'qsa-second-tab-01');
    const sessionId = await startQuiz(app, 'qsa-second-tab-01', quizId);
    assert.equal((await submit(app, 'qsa-second-tab-01', quizId, sessionId, 'tab-a', STUDENT, { q1: [0] })).statusCode, 201);
    assert.equal((await submit(app, 'qsa-second-tab-01', quizId, sessionId, 'tab-a', STUDENT, { q1: [0] })).statusCode, 201);

    const retake = await submit(app, 'qsa-second-tab-01', quizId, sessionId, 'tab-b', STUDENT, { q1: [1], q2: [0] });
    assert.equal(retake.statusCode, 409);
    assert.equal((retake.json() as { error?: { code?: string }; code?: string }).error?.code ?? (retake.json() as { code?: string }).code, 'QUIZ_ALREADY_SUBMITTED');

    // 其他學生不受影響
    assert.equal((await submit(app, 'qsa-second-tab-01', quizId, sessionId, 'tab-c', STUDENT2, { q1: [1] })).statusCode, 201);
    // 沒登入的學生以代碼辨識
    assert.equal((await submit(app, 'qsa-second-tab-01', quizId, sessionId, 'anon-1', { 'content-type': 'application/json' }, { q1: [1] }, 'S900')).statusCode, 201);
    assert.equal((await submit(app, 'qsa-second-tab-01', quizId, sessionId, 'anon-2', { 'content-type': 'application/json' }, { q1: [1] }, 'S900')).statusCode, 409);

    assert.equal(attemptsFor(sessionId).length, 3);
    // 已交卷的學生在新分頁會被告知已交卷
    assert.equal((await studentState(app, 'qsa-second-tab-01', 'tab-b', STUDENT)).quiz_attempt_submitted, true);
    assert.equal((await studentState(app, 'qsa-second-tab-01', 'tab-new', STUDENT2)).quiz_attempt_submitted, true);
    assert.equal((await studentState(app, 'qsa-second-tab-01', 'fresh', cookieFor('student-auth-3'))).quiz_attempt_submitted, false);
  } finally {
    await app.close();
  }
});

test('#3 after the owner allows re-entry the student may resubmit from a new tab and keeps a single row', async () => {
  seedPdf('qsa-reopen-01');
  const app = await buildApp();
  try {
    const quizId = await createQuiz(app, 'qsa-reopen-01');
    const sessionId = await startQuiz(app, 'qsa-reopen-01', quizId);
    assert.equal((await submit(app, 'qsa-reopen-01', quizId, sessionId, 'tab-a', STUDENT, { q1: [0] })).statusCode, 201);
    const report = await app.inject({
      method: 'POST',
      url: '/api/pdfs/qsa-reopen-01/sync/quiz/progress',
      headers: STUDENT,
      payload: { client_id: 'tab-a', quiz_id: quizId, answered_count: 1, total_questions: 2, submitted: true },
    });
    assert.equal(report.statusCode, 200);
    assert.equal((await grantReentry(app, 'qsa-reopen-01', quizId, 'tab-a', OWNER)).statusCode, 200);
    assert.equal((await studentState(app, 'qsa-reopen-01', 'tab-b', STUDENT)).quiz_attempt_submitted, false);

    const resubmit = await submit(app, 'qsa-reopen-01', quizId, sessionId, 'tab-b', STUDENT, { q1: [1], q2: [0] });
    assert.equal(resubmit.statusCode, 201, resubmit.body);
    const rows = attemptsFor(sessionId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.client_id, 'tab-b');
    assert.equal(rows[0]?.reopened_at, null);
    assert.equal(rows[0]?.score, 100);
    // 重交之後再開第三個分頁又被擋
    assert.equal((await submit(app, 'qsa-reopen-01', quizId, sessionId, 'tab-c', STUDENT, { q1: [0] })).statusCode, 409);
  } finally {
    await app.close();
  }
});

test('#16 drafts are saved during the quiz and auto-submitted when the quiz ends', async () => {
  seedPdf('qsa-drafts-01');
  const app = await buildApp();
  try {
    const quizId = await createQuiz(app, 'qsa-drafts-01');
    const sessionId = await startQuiz(app, 'qsa-drafts-01', quizId);

    // 學生 1：存了兩次草稿、沒交卷（斷線）——取最新那份
    assert.equal((await saveDraft(app, 'qsa-drafts-01', quizId, sessionId, 'd-1', STUDENT, { q1: [0] }, 'S001')).statusCode, 200);
    assert.equal((await saveDraft(app, 'qsa-drafts-01', quizId, sessionId, 'd-1', STUDENT, { q1: [1] }, 'S001')).statusCode, 200);
    // 學生 1 換了分頁又存一份更新的（同帳號）——同一位學生只提交一份
    assert.equal((await saveDraft(app, 'qsa-drafts-01', quizId, sessionId, 'd-1b', STUDENT, { q1: [1], q2: [0] }, 'S001')).statusCode, 200);
    // 學生 2：存了草稿也自己交卷——不重複
    assert.equal((await saveDraft(app, 'qsa-drafts-01', quizId, sessionId, 'd-2', STUDENT2, { q1: [0] })).statusCode, 200);
    assert.equal((await submit(app, 'qsa-drafts-01', quizId, sessionId, 'd-2', STUDENT2, { q1: [1] })).statusCode, 201);
    // 交卷後再送草稿被拒
    assert.equal((await saveDraft(app, 'qsa-drafts-01', quizId, sessionId, 'd-2', STUDENT2, { q1: [0] })).statusCode, 409);
    // 學生 3：空白草稿——不提交
    assert.equal((await saveDraft(app, 'qsa-drafts-01', quizId, sessionId, 'd-3', cookieFor('student-auth-3'), {})).statusCode, 200);

    // 取回自己的草稿（換了 client 也認得同帳號的）
    const own = await app.inject({ method: 'GET', url: `/api/pdfs/qsa-drafts-01/quizzes/${quizId}/draft?client_id=new-tab&session_id=${sessionId}`, headers: STUDENT });
    assert.equal(own.statusCode, 200, own.body);
    assert.deepEqual((own.json() as { answers: unknown }).answers, { q1: [1], q2: [0] });
    const none = await app.inject({ method: 'GET', url: `/api/pdfs/qsa-drafts-01/quizzes/${quizId}/draft?client_id=x&session_id=${sessionId}`, headers: cookieFor('nobody') });
    assert.equal(none.statusCode, 404);

    await endQuiz(app, 'qsa-drafts-01');

    const rows = attemptsFor(sessionId);
    assert.equal(rows.length, 2, JSON.stringify(rows));
    const auto = rows.find((r) => r.sub === 'student-auth-1');
    assert.equal(auto?.client_id, 'd-1b');
    assert.equal(auto?.auto_submitted, 1);
    assert.equal(auto?.score, 100);
    const manual = rows.find((r) => r.sub === 'student-auth-2');
    assert.equal(manual?.auto_submitted, 0);
    assert.equal(JSON.parse(manual?.answers_json ?? '{}').q1[0], 1);
    const left = db.prepare(`SELECT COUNT(*) AS n FROM quiz_attempt_drafts WHERE session_id = ?`).get(sessionId) as { n: number };
    assert.equal(left.n, 0);

    // 結束後的草稿不收
    assert.equal((await saveDraft(app, 'qsa-drafts-01', quizId, sessionId, 'd-9', STUDENT, { q1: [1] })).statusCode, 409);
    // 學生端在結束時自己補送（同一個 client）仍可覆寫自動提交的那一列
    const late = await submit(app, 'qsa-drafts-01', quizId, sessionId, 'd-1b', STUDENT, { q1: [1], q2: [1] }, 'S001');
    assert.equal(late.statusCode, 201, late.body);
    assert.equal(attemptsFor(sessionId).find((r) => r.sub === 'student-auth-1')?.auto_submitted, 0);
  } finally {
    await app.close();
  }
});

test('#16 restarting the same quiz also auto-submits the previous session drafts', async () => {
  seedPdf('qsa-drafts-restart-01');
  const app = await buildApp();
  try {
    const quizId = await createQuiz(app, 'qsa-drafts-restart-01');
    const sessionId = await startQuiz(app, 'qsa-drafts-restart-01', quizId);
    assert.equal((await saveDraft(app, 'qsa-drafts-restart-01', quizId, sessionId, 'r-1', STUDENT, { q1: [1] })).statusCode, 200);
    await pushState(app, 'qsa-drafts-restart-01', { quiz_mode: true, active_quiz_id: quizId, quiz_show_answers: false, quiz_session_reset: true });
    const rows = attemptsFor(sessionId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.auto_submitted, 1);
  } finally {
    await app.close();
  }
});

test('a late "not submitted" progress report cannot flip a submitted student back to answering; the attempt itself marks them submitted', async () => {
  // 60 人同時作答模擬：學生端進度回報亂序到達，交卷前的「答 3 題、未交卷」晚到，老師名單顯示作答中。
  seedPdf('qsa-progress-order-01');
  const app = await buildApp();
  try {
    const quizId = await createQuiz(app, 'qsa-progress-order-01');
    const sessionId = await startQuiz(app, 'qsa-progress-order-01', quizId);
    const report = (answered: number, submitted: boolean) => app.inject({
      method: 'POST',
      url: '/api/pdfs/qsa-progress-order-01/sync/quiz/progress',
      headers: STUDENT,
      payload: { client_id: 'stu-order', user_code: 'S777', quiz_id: quizId, answered_count: answered, total_questions: 2, submitted },
    });
    const teacherRow = async () => {
      const state = await studentState(app, 'qsa-progress-order-01', 'master-1', OWNER);
      return (state.quiz_progress as Array<{ client_id: string; answered_count: number; submitted: boolean }>).find((p) => p.client_id === 'stu-order');
    };
    assert.equal((await report(1, false)).statusCode, 200);
    assert.deepEqual(await teacherRow().then((p) => p && [p.answered_count, p.submitted]), [1, false]);

    // 交卷本身就把名單標成已交卷、題數更新（學生端最後一筆回報可能根本沒送到：分頁已關）。
    const sent = await submit(app, 'qsa-progress-order-01', quizId, sessionId, 'stu-order', STUDENT, { q1: [1], q2: [0] }, 'S777');
    assert.equal(sent.statusCode, 201, sent.body);
    assert.deepEqual(await teacherRow().then((p) => p && [p.answered_count, p.submitted]), [2, true], 'attempt marks the row submitted');

    // 交卷前送出、晚到的舊回報：不能翻回作答中，也不能把題數改小。
    assert.equal((await report(1, false)).statusCode, 200);
    assert.deepEqual(await teacherRow().then((p) => p && [p.answered_count, p.submitted]), [2, true], 'stale report does not revert');

    // 老師允許重進後，學生真的回到作答中（不受上面的保護影響）。
    assert.equal((await grantReentry(app, 'qsa-progress-order-01', quizId, 'stu-order', OWNER)).statusCode, 200);
    const consumed = await app.inject({
      method: 'POST',
      url: '/api/pdfs/qsa-progress-order-01/sync/quiz/progress',
      headers: STUDENT,
      payload: { client_id: 'stu-order', user_code: 'S777', quiz_id: quizId, answered_count: 2, total_questions: 2, submitted: false, reentry_allowed: false },
    });
    assert.equal(consumed.statusCode, 200, consumed.body);
    assert.equal(await teacherRow().then((p) => p?.submitted), false, 'after re-entry the student is answering again');
    await endQuiz(app, 'qsa-progress-order-01');
  } finally {
    await app.close();
  }
});
