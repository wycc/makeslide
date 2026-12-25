/**
 * 拍照批改紙本答卷（使用者需求，2026-11-16）：AI 找姓名學號、讀選擇題答案、評問答題，
 * 老師確認後才寫入作答記錄；依學號併入線上作答或建立紙本作答。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { config } from '../src/config';
import { setSystemAuthSettings } from '../src/services/aiSettings';
import { setOpenAIClientForTest } from '../src/services/openai';
import { interpretPaperSheet, lettersToIndices, normalizeStudentId, type PaperSheetQuestion } from '../src/services/paperAnswerSheet';

function sessionCookie(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `makeslide_session=${encodeURIComponent(`${payload}.${signature}`)}`;
}
setSystemAuthSettings({ googleAuthEnabled: false });
const OWNER = sessionCookie('pps-owner');

const QUESTIONS = [
  { id: 'c1', type: 'single', question: 'C1', options: [{ text: 'a' }, { text: 'b' }], answer_indices: [1], explanation: '', score: 10 },
  { id: 'c2', type: 'multiple', question: 'C2', options: [{ text: 'a' }, { text: 'b' }, { text: 'c' }], answer_indices: [0, 2], explanation: '', score: 10 },
  { id: 'e1', type: 'essay', question: 'Prove it', options: [], answer_indices: [], explanation: '', reference_answer: 'R1', score: 15 },
  { id: 'e2', type: 'essay', question: 'Explain it', options: [], answer_indices: [], explanation: '', reference_answer: 'R2', score: 5 },
];

function seed(pdfId: string): number {
  const t = new Date().toISOString();
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,owner_sub,visibility,created_at,updated_at) VALUES (?,?,?,'ready',1,'pps-owner','private',?,?)`,
  ).run(pdfId, 't', `${pdfId}.pdf`, t, t);
  const quiz = db
    .prepare(`INSERT INTO quiz_sets (pdf_id, title, prompt, questions_json, created_at, updated_at) VALUES (?, 'Mid', '', ?, ?, ?)`)
    .run(pdfId, JSON.stringify(QUESTIONS), t, t);
  return Number(quiz.lastInsertRowid);
}

async function photo(): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 250, g: 250, b: 250 } } }).jpeg().toBuffer();
}

async function multipartPhotos(count: number): Promise<{ payload: Buffer; contentType: string }> {
  const boundary = '----paper-sheet';
  const parts: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photos"; filename="p${i}.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`));
    parts.push(await photo());
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

function fakeModel(reply: unknown, calls: unknown[]): void {
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (args: unknown) => {
          calls.push(args);
          return {
            choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          };
        },
      },
    },
  } as never);
}

const sheetQuestions: PaperSheetQuestion[] = QUESTIONS.map((q, i) => ({
  id: q.id, number: i + 1, type: q.type as PaperSheetQuestion['type'], question: q.question, options: q.options, reference_answer: q.reference_answer ?? '', max_score: q.score,
}));

test('interpretPaperSheet: student id, choice letters, essay scores clamped, missing essays scored 0', () => {
  assert.equal(normalizeStudentId(' b-1234 5 '), 'B12345');
  assert.deepEqual(lettersToIndices('(B)(A)', sheetQuestions[0]!), [0], 'single keeps one');
  assert.deepEqual(lettersToIndices('c, a, z', sheetQuestions[1]!), [0, 2]);
  const r = interpretPaperSheet(
    {
      student_name: '王小明',
      student_id: 'b 123',
      choice_answers: [{ number: 1, letters: 'B' }, { number: 2, letters: '' }, { number: 3, letters: 'A' }],
      essays: [{ number: 3, answered: true, score: 99, feedback: 'ok' }],
    },
    sheetQuestions,
    'zh-TW',
  );
  assert.equal(r.student_id, 'B123');
  assert.deepEqual(r.choice_answers, { c1: [1] }, 'blank and essay numbers ignored');
  assert.deepEqual(r.essays.map((e) => [e.question_id, e.score]), [['e1', 15], ['e2', 0]]);
});

test('a photographed sheet is graded, then merged into the student\'s online attempt only after confirmation', async () => {
  const pdfId = 'pps-merge-01';
  const quizId = seed(pdfId);
  const t = new Date().toISOString();
  db.prepare(
    `INSERT INTO quiz_attempts (pdf_id, quiz_id, session_id, client_id, code, answers_json, score, submitted_at, created_at, updated_at)
     VALUES (?, ?, 'live-1', 'client-1', 'B123', ?, 20, ?, ?, ?)`,
  ).run(pdfId, quizId, JSON.stringify({ c1: [1], c2: [0, 2] }), t, t, t);
  const calls: unknown[] = [];
  fakeModel({ student_name: '王小明', student_id: 'b123', choice_answers: [{ number: 1, letters: 'A' }], essays: [{ number: 3, score: 12, feedback: 'good' }, { number: 4, answered: false }] }, calls);
  const app = await buildApp();
  try {
    const { payload, contentType } = await multipartPhotos(2);
    const resp = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER, 'content-type': contentType }, payload });
    assert.equal(resp.statusCode, 200, resp.body);
    const body = resp.json() as { token: string; student_id: string; student_name: string; match: { kind: string }; essays: Array<{ score: number }>; photo_count: number };
    assert.equal(body.student_id, 'B123');
    assert.equal(body.match.kind, 'online');
    assert.equal(body.photo_count, 2);
    assert.deepEqual(body.essays.map((e) => e.score), [12, 0]);
    const sent = JSON.stringify(calls[0]);
    assert.ok(!sent.includes('answer_indices'), 'the model is not given the answer key');
    for (const word of ['Prove it', 'R1', '滿分 15', 'student_id', '答案格', 'student_answer', 'deductions']) assert.ok(sent.includes(word), `prompt includes ${word}`);
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM quiz_essay_answers WHERE quiz_id = ?`).get(quizId) as { n: number }).n, 0, 'nothing written before confirmation');

    const stranger = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${body.token}/confirm`, headers: { cookie: sessionCookie('pps-other'), 'content-type': 'application/json' }, payload: { student_id: 'B123' } });
    assert.equal(stranger.statusCode, 403);

    const confirm = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${body.token}/confirm`, headers: { cookie: OWNER, 'content-type': 'application/json' }, payload: { student_id: 'B123', student_name: '王小明' } });
    assert.equal(confirm.statusCode, 200, confirm.body);
    assert.equal((confirm.json() as { merged_with_online: boolean }).merged_with_online, true);
    const essays = db.prepare(`SELECT question_id, session_id, client_id, ai_score, file_names FROM quiz_essay_answers WHERE quiz_id = ? ORDER BY question_id`).all(quizId) as Array<{ question_id: string; session_id: string; client_id: string; ai_score: number; file_names: string }>;
    assert.deepEqual(essays.map((e) => [e.question_id, e.session_id, e.client_id, e.ai_score]), [['e1', 'live-1', 'client-1', 12], ['e2', 'live-1', 'client-1', 0]]);
    assert.equal(JSON.parse(essays[0]!.file_names).length, 2, 'each essay carries the whole sheet');
    const attempt = db.prepare(`SELECT answers_json, student_name FROM quiz_attempts WHERE quiz_id = ?`).get(quizId) as { answers_json: string; student_name: string };
    assert.deepEqual(JSON.parse(attempt.answers_json), { c1: [1], c2: [0, 2] }, 'online choice answers are kept, not the ones read off paper');
    assert.equal(attempt.student_name, '王小明');

    const again = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${body.token}/confirm`, headers: { cookie: OWNER, 'content-type': 'application/json' }, payload: { student_id: 'B123' } });
    assert.equal(again.statusCode, 404, 'a token is used once');
  } finally {
    await app.close();
    setOpenAIClientForTest(null);
  }
});

test('a student with no online attempt gets a paper attempt; a misread id can be corrected before saving', async () => {
  const pdfId = 'pps-new-01';
  const quizId = seed(pdfId);
  fakeModel({ student_name: '陳大文', student_id: 'C9999', choice_answers: [{ number: 1, letters: 'B' }, { number: 2, letters: 'AC' }], essays: [{ number: 3, score: 10 }, { number: 4, score: 4 }] }, []);
  const app = await buildApp();
  try {
    const { payload, contentType } = await multipartPhotos(1);
    const resp = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER, 'content-type': contentType }, payload });
    const body = resp.json() as { token: string; match: { kind: string }; choice_answers: Array<{ number: number; letters: string }>; choices: Array<Record<string, unknown>> };
    assert.equal(body.match.kind, 'new');
    assert.deepEqual(body.choice_answers, [{ number: 1, letters: 'B' }, { number: 2, letters: 'AC' }]);
    assert.deepEqual(body.choices, [
      { question_id: 'c1', number: 1, type: 'single', option_count: 2, answer_indices: [1], max_score: 10, selected: [1] },
      { question_id: 'c2', number: 2, type: 'multiple', option_count: 3, answer_indices: [0, 2], max_score: 10, selected: [0, 2] },
    ], 'the answer key lets the page score the choices');

    const lookup = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/match?student_id=c-1000`, headers: { cookie: OWNER } });
    assert.deepEqual(lookup.json(), { student_id: 'C1000', match: { kind: 'new', display_name: null } });

    // The teacher corrects the id the model misread.
    const confirm = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${body.token}/confirm`, headers: { cookie: OWNER, 'content-type': 'application/json' }, payload: { student_id: 'C1000', student_name: '陳大文' } });
    assert.equal(confirm.statusCode, 200, confirm.body);
    assert.equal((confirm.json() as { merged_with_online: boolean; essay_total: number }).essay_total, 14);
    const attempt = db.prepare(`SELECT session_id, code, student_name, answers_json, score FROM quiz_attempts WHERE quiz_id = ?`).get(quizId) as { session_id: string; code: string; student_name: string; answers_json: string; score: number };
    assert.equal(attempt.session_id, `paper-${quizId}`);
    assert.equal(attempt.code, 'C1000');
    assert.deepEqual(JSON.parse(attempt.answers_json), { c1: [1], c2: [0, 2] }, 'choice answers read off the sheet');
    assert.equal(attempt.score, 20);

    const list = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/attempts`, headers: { cookie: OWNER } });
    const names = (list.json() as { sessions: Array<{ attempts: Array<{ display_name: string | null }> }> }).sessions.flatMap((s) => s.attempts.map((a) => a.display_name));
    assert.deepEqual(names, ['陳大文'], 'the handwritten name shows where there is no account name');

    // The history carries the essays of the same attempt; an essay with no submitted attempt gets its own row.
    const t = new Date().toISOString();
    const orphan = db.prepare(
      `INSERT INTO quiz_essay_answers (pdf_id, quiz_id, question_id, session_id, client_id, code, file_names, max_score, ai_score, teacher_score, created_at, updated_at)
       VALUES (?, ?, 'e1', 'live-9', 'client-9', 'E9', '[]', 15, 7, 8, ?, ?)`,
    ).run(pdfId, quizId, t, t);
    type History = { sessions: Array<{ session_id: string; attempts: Array<{ id: number; code: string; score: number | null; essay_answers?: Array<{ question_id: string; effective_score: number | null }> }> }> };
    const history = (await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/attempts`, headers: { cookie: OWNER } })).json() as History;
    const byCode = new Map(history.sessions.flatMap((s) => s.attempts).map((a) => [a.code, a]));
    assert.equal(byCode.size, 2);
    assert.equal(byCode.get('C1000')!.score, 20, 'score stays the choice part');
    assert.deepEqual(byCode.get('C1000')!.essay_answers!.map((e) => [e.question_id, e.effective_score]).sort(), [['e1', 10], ['e2', 4]]);
    assert.equal(byCode.get('E9')!.id, -Number(orphan.lastInsertRowid));
    assert.equal(byCode.get('E9')!.score, null);
    assert.deepEqual(byCode.get('E9')!.essay_answers!.map((e) => e.effective_score), [8], 'the teacher score wins');

    // A student sees their own attempt; the essay grades only once the quiz is public and not running.
    db.prepare(`UPDATE pdfs SET visibility = 'public' WHERE id = ?`).run(pdfId);
    db.prepare(`UPDATE quiz_attempts SET sub = 'pps-student' WHERE quiz_id = ?`).run(quizId);
    const readMine = async () => (await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/attempts`, headers: { cookie: sessionCookie('pps-student') } })).json() as History;
    db.prepare(`UPDATE quiz_sets SET is_public = 0 WHERE id = ?`).run(quizId);
    const mine = await readMine();
    assert.equal(mine.sessions.flatMap((s) => s.attempts).length, 1);
    assert.equal('essay_answers' in mine.sessions[0]!.attempts[0]!, false, 'not public: no essay grades');
    db.prepare(`UPDATE quiz_sets SET is_public = 1 WHERE id = ?`).run(quizId);
    const shown = (await readMine()).sessions.flatMap((s) => s.attempts);
    assert.deepEqual(shown.map((a) => a.code), ['C1000'], 'nobody else\'s essay-only row');
    const own = shown[0]!.essay_answers!;
    assert.deepEqual(own.map((e) => [e.question_id, e.effective_score]).sort(), [['e1', 10], ['e2', 4]]);
    for (const hidden of ['ai_score', 'teacher_score', 'breakdown']) assert.equal(hidden in own[0]!, false, hidden);
    const photo = (answerId: number, who: string) => app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/essay-answers/${answerId}/photo/0`, headers: { cookie: sessionCookie(who) } });
    const ownId = (own[0] as unknown as { id: number }).id;
    assert.equal((await photo(ownId, 'pps-student')).statusCode, 200, 'their own photo');
    assert.equal((await photo(ownId, 'pps-other')).statusCode, 403, 'not somebody else\'s');
    db.prepare(`UPDATE quiz_attempts SET sub = NULL WHERE quiz_id = ?`).run(quizId);
    db.prepare(`DELETE FROM quiz_essay_answers WHERE id = ?`).run(orphan.lastInsertRowid);
    const essayList = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/essay-answers`, headers: { cookie: OWNER } });
    const essays = (essayList.json() as { answers: Array<{ display_name: string | null; ai_score: number }> }).answers;
    assert.equal(essays.length, 2);
    assert.ok(essays.every((e) => e.display_name === '陳大文'));

    // Re-shooting the same student replaces the paper attempt instead of adding a second one.
    const second = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER, 'content-type': contentType }, payload });
    const token2 = (second.json() as { token: string; match: { kind: string } });
    assert.equal(token2.match.kind, 'new', 'the model still reads C9999');
    await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${token2.token}/confirm`, headers: { cookie: OWNER, 'content-type': 'application/json' }, payload: { student_id: 'C1000', student_name: '陳大文' } });
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM quiz_attempts WHERE quiz_id = ?`).get(quizId) as { n: number }).n, 1);
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM quiz_essay_answers WHERE quiz_id = ?`).get(quizId) as { n: number }).n, 2);
  } finally {
    await app.close();
    setOpenAIClientForTest(null);
  }
});

test('a sheet shot on the phone is listed for every teacher device, can be corrected there, and is handled once', async () => {
  const pdfId = 'pps-shared-01';
  const quizId = seed(pdfId);
  fakeModel({ student_name: '李四', student_id: 'D777', choice_answers: [{ number: 1, letters: 'B' }], essays: [{ number: 3, score: 6, feedback: 'f1' }, { number: 4, score: 5 }] }, []);
  const app = await buildApp();
  try {
    const { payload, contentType } = await multipartPhotos(2);
    const shot = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER, 'content-type': contentType }, payload });
    const token = (shot.json() as { token: string }).token;
    const second = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER, 'content-type': contentType }, payload });
    const token2 = (second.json() as { token: string }).token;

    // Another device (same teacher, no token in hand) sees both pending sheets.
    const list = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER } });
    const sheets = (list.json() as { sheets: Array<{ token: string; photo_count: number; student_id: string; essays: unknown[] }> }).sheets;
    assert.deepEqual(sheets.map((s) => s.token), [token, token2]);
    assert.equal(sheets[0]!.photo_count, 2);
    assert.equal((await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: sessionCookie('pps-other') } })).statusCode, 403);
    const photoResp = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${token}/photo/1`, headers: { cookie: OWNER } });
    assert.equal(photoResp.statusCode, 200);
    assert.equal(photoResp.headers['content-type'], 'image/jpeg');

    // The teacher corrects question 3 from 6 to 9 on the computer before saving.
    const confirm = await app.inject({
      method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${token}/confirm`,
      headers: { cookie: OWNER, 'content-type': 'application/json' },
      payload: { student_id: 'D777', student_name: '李四', essay_scores: { e1: 9, e2: 5 }, choice_answers: { c1: '', c2: 'ca', e1: 'A', nope: 'A' } },
    });
    assert.equal(confirm.statusCode, 200, confirm.body);
    assert.equal((confirm.json() as { essay_total: number }).essay_total, 14);
    const rows = db.prepare(`SELECT question_id, ai_score, teacher_score FROM quiz_essay_answers WHERE quiz_id = ? ORDER BY question_id`).all(quizId);
    assert.deepEqual(rows, [{ question_id: 'e1', ai_score: 6, teacher_score: 9 }, { question_id: 'e2', ai_score: 5, teacher_score: null }], 'only the changed score becomes a teacher score');
    const saved = db.prepare(`SELECT answers_json, score FROM quiz_attempts WHERE quiz_id = ?`).get(quizId) as { answers_json: string; score: number };
    assert.deepEqual(JSON.parse(saved.answers_json), { c2: [0, 2] }, 'corrected choice answers replace the ones the model read');
    assert.equal(saved.score, 10);
    // The phone, still showing it, cannot save it a second time.
    const late = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${token}/confirm`, headers: { cookie: OWNER, 'content-type': 'application/json' }, payload: { student_id: 'D777' } });
    assert.equal(late.statusCode, 404);

    const discard = await app.inject({ method: 'DELETE', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${token2}`, headers: { cookie: OWNER } });
    assert.equal(discard.statusCode, 200);
    const after = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER } });
    assert.deepEqual((after.json() as { sheets: unknown[] }).sheets, []);
    assert.equal((await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${token2}/photo/0`, headers: { cookie: OWNER } })).statusCode, 404, 'discarded photos are deleted');
  } finally {
    await app.close();
    setOpenAIClientForTest(null);
  }
});

test('student-results groups every attempt by student id, newest first, with choice / essay / total', async () => {
  const pdfId = 'pps-results-01';
  const quizId = seed(pdfId);
  const ins = db.prepare(
    `INSERT INTO quiz_attempts (pdf_id, quiz_id, session_id, client_id, code, student_name, answers_json, score, submitted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  );
  // Two sessions for B1 (history), one for C2; c1 correct = 10, c2 fully correct = 10.
  ins.run(pdfId, quizId, 's-old', 'k1', 'b1', null, JSON.stringify({ c1: [0], c2: [1] }), '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
  ins.run(pdfId, quizId, 's-new', 'k1', 'B1', null, JSON.stringify({ c1: [1], c2: [0, 2] }), '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z');
  ins.run(pdfId, quizId, `paper-${quizId}`, 'paper-C2', 'C2', '陳二', JSON.stringify({ c1: [1] }), '2026-11-12T00:00:00Z', '2026-11-12T00:00:00Z', '2026-11-12T00:00:00Z');
  const essay = db.prepare(
    `INSERT INTO quiz_essay_answers (pdf_id, quiz_id, question_id, session_id, client_id, code, file_names, max_score, ai_score, teacher_score, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)`,
  );
  essay.run(pdfId, quizId, 'e1', 's-new', 'k1', 'B1', 15, 12, 14, '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z');
  essay.run(pdfId, quizId, 'e2', 's-new', 'k1', 'B1', 5, 5, null, '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z');
  const app = await buildApp();
  try {
    const resp = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/student-results`, headers: { cookie: OWNER } });
    assert.equal(resp.statusCode, 200, resp.body);
    const body = resp.json() as { full_mark: number; students: Array<{ student_id: string; name: string; latest_total: number; attempts: Array<{ session_id: string; source: string; choice_score: number; essay_score: number; total: number; has_ungraded: boolean }> }> };
    assert.equal(body.full_mark, 40);
    assert.deepEqual(body.students.map((s) => [s.student_id, s.name, s.attempts.length]), [['B1', '', 2], ['C2', '陳二', 1]]);
    const b1 = body.students[0]!;
    assert.equal(b1.attempts[0]!.session_id, 's-new', 'newest first');
    assert.deepEqual([b1.attempts[0]!.choice_score, b1.attempts[0]!.essay_score, b1.attempts[0]!.total, b1.attempts[0]!.has_ungraded], [20, 19, 39, false], 'teacher score wins over the AI score');
    assert.equal(b1.latest_total, 39);
    assert.equal(b1.attempts[1]!.has_ungraded, true, 'the old attempt has no essays graded');
    const detail = b1.attempts[0] as unknown as { answers: Record<string, number[]>; question_scores: Array<number | null> };
    assert.deepEqual(detail.answers, { c1: [1], c2: [0, 2] }, 'the choices the student picked');
    assert.deepEqual(detail.question_scores, [10, 10, 14, 5], 'one score per question, in quiz order');
    assert.deepEqual((b1.attempts[1] as unknown as { question_scores: Array<number | null> }).question_scores, [0, 0, null, null], 'ungraded essays are null');
    assert.equal(body.students[1]!.attempts[0]!.source, 'paper');
    assert.equal((await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/student-results`, headers: { cookie: sessionCookie('pps-other') } })).statusCode, 403);
  } finally {
    await app.close();
  }
});

test('a paper sheet with essays only leaves the choice part unscored instead of crediting blank answers', async () => {
  const pdfId = 'pps-essay-only-01';
  const quizId = seed(pdfId);
  fakeModel({ student_name: '王五', student_id: 'E5', choice_answers: [], essays: [{ number: 3, score: 11 }, { number: 4, score: 3 }] }, []);
  const app = await buildApp();
  try {
    const { payload, contentType } = await multipartPhotos(1);
    const shot = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER, 'content-type': contentType }, payload });
    const token = (shot.json() as { token: string }).token;
    await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets/${token}/confirm`, headers: { cookie: OWNER, 'content-type': 'application/json' }, payload: { student_id: 'E5', student_name: '王五' } });
    assert.equal((db.prepare(`SELECT score FROM quiz_attempts WHERE quiz_id = ?`).get(quizId) as { score: number | null }).score, null);
    const res = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/student-results`, headers: { cookie: OWNER } });
    const body = res.json() as { choice_max: number; essay_max: number; students: Array<{ attempts: Array<{ choice_score: number | null; essay_score: number; total: number; question_scores: Array<number | null> }> }> };
    assert.deepEqual([body.choice_max, body.essay_max], [20, 20]);
    const a = body.students[0]!.attempts[0]!;
    assert.deepEqual([a.choice_score, a.essay_score, a.total], [null, 14, 14], 'the blank multiple-choice question earns nothing');
    assert.deepEqual(a.question_scores, [null, null, 11, 3]);
  } finally {
    await app.close();
    setOpenAIClientForTest(null);
  }
});

test('the grading instruction is saved on its own, and the next photographed sheet is graded with it', async () => {
  const pdfId = 'pps-instruction-01';
  const quizId = seed(pdfId);
  const app = await buildApp();
  const calls: unknown[] = [];
  fakeModel({ student_name: '', student_id: 'F6', choice_answers: [], essays: [] }, calls);
  try {
    const put = await app.inject({ method: 'PUT', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/grading-instruction`, headers: { cookie: OWNER, 'content-type': 'application/json' }, payload: { instruction: '  錯字不扣分  ' } });
    assert.equal(put.statusCode, 200);
    assert.equal((put.json() as { grading_instruction: string }).grading_instruction, '錯字不扣分');
    const listed = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/essay-answers`, headers: { cookie: OWNER } });
    assert.equal((listed.json() as { grading_instruction: string }).grading_instruction, '錯字不扣分', 'it comes back when the panel is reopened');
    const { payload, contentType } = await multipartPhotos(1);
    await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/paper-sheets`, headers: { cookie: OWNER, 'content-type': contentType }, payload });
    assert.ok(JSON.stringify(calls[0]).includes('錯字不扣分'), 'the saved instruction reaches the grader without a regrade');
    const stranger = await app.inject({ method: 'PUT', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/grading-instruction`, headers: { cookie: sessionCookie('pps-other'), 'content-type': 'application/json' }, payload: { instruction: 'x' } });
    assert.equal(stranger.statusCode, 403);
  } finally {
    await app.close();
    setOpenAIClientForTest(null);
  }
});

test('the teacher can correct a student id and name on every attempt of that student; a taken paper id is refused', async () => {
  const pdfId = 'pps-edit-student-01';
  const quizId = seed(pdfId);
  const t = '2026-11-16T00:00:00Z';
  const paper = `paper-${quizId}`;
  const ins = db.prepare(
    `INSERT INTO quiz_attempts (pdf_id, quiz_id, session_id, client_id, code, student_name, answers_json, score, submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '{}', NULL, ?, ?, ?)`,
  );
  ins.run(pdfId, quizId, paper, 'paper-B1O', 'B1O', '林小美', t, t, t); // AI read the 0 as an O
  ins.run(pdfId, quizId, paper, 'paper-C2', 'C2', '陳二', t, t, t);
  db.prepare(
    `INSERT INTO quiz_essay_answers (pdf_id, quiz_id, question_id, session_id, client_id, code, student_name, file_names, max_score, ai_score, created_at, updated_at) VALUES (?, ?, 'e1', ?, 'paper-B1O', 'B1O', '林小美', '[]', 15, 9, ?, ?)`,
  ).run(pdfId, quizId, paper, t, t);
  const app = await buildApp();
  const patch = (payload: unknown, cookie = OWNER) =>
    app.inject({ method: 'PATCH', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/students`, headers: { cookie, 'content-type': 'application/json' }, payload: payload as never });
  try {
    assert.equal((await patch({ student_id: 'B10', student_name: '林小美', attempts: [{ session_id: paper, client_id: 'paper-B1O' }] }, sessionCookie('pps-other'))).statusCode, 403);
    const ok = await patch({ student_id: 'b10', student_name: '林曉美', attempts: [{ session_id: paper, client_id: 'paper-B1O' }] });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(ok.json(), { student_id: 'B10', student_name: '林曉美' });
    assert.deepEqual(db.prepare(`SELECT client_id, code, student_name FROM quiz_attempts WHERE quiz_id = ? AND code = 'B10'`).get(quizId), { client_id: 'paper-B10', code: 'B10', student_name: '林曉美' }, 'the paper key follows the id');
    assert.deepEqual(db.prepare(`SELECT client_id, code, student_name FROM quiz_essay_answers WHERE quiz_id = ?`).get(quizId), { client_id: 'paper-B10', code: 'B10', student_name: '林曉美' }, 'the essays move with it');
    const taken = await patch({ student_id: 'C2', student_name: '林曉美', attempts: [{ session_id: paper, client_id: 'paper-B10' }] });
    assert.equal(taken.statusCode, 409);
    assert.equal((db.prepare(`SELECT code FROM quiz_attempts WHERE client_id = 'paper-B10'`).get() as { code: string }).code, 'B10', 'nothing changed');
    const results = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes/${quizId}/student-results`, headers: { cookie: OWNER } });
    assert.deepEqual((results.json() as { students: Array<{ student_id: string; name: string; has_account: boolean }> }).students.map((s) => [s.student_id, s.name, s.has_account]), [['B10', '林曉美', false], ['C2', '陳二', false]]);
  } finally {
    await app.close();
  }
});
