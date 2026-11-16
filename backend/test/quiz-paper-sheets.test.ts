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
    for (const word of ['Prove it', 'R1', '滿分 15', 'student_id', '答案格']) assert.ok(sent.includes(word), `prompt includes ${word}`);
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
    const body = resp.json() as { token: string; match: { kind: string }; choice_answers: Array<{ number: number; letters: string }> };
    assert.equal(body.match.kind, 'new');
    assert.deepEqual(body.choice_answers, [{ number: 1, letters: 'B' }, { number: 2, letters: 'AC' }]);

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
