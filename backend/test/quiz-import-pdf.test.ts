/**
 * 從試卷 PDF 匯入測驗題目（使用者需求，2026-11-16）：依原卷分題、判斷單選／多選／問答，
 * 選項保留原順序，沒附答案的題目標記給老師確認。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { config } from '../src/config';
import { setSystemAuthSettings } from '../src/services/aiSettings';
import { setOpenAIClientForTest } from '../src/services/openai';
import { quizFullMark } from '../src/services/quizScoring';
import { buildQuizScoreSheet } from '../src/services/quizScoreSheet';
import { normalizeImportedQuestions, stripOptionLabel, QuizFromPdfResponseSchema, QUIZ_PDF_MAX_QUESTIONS } from '../src/services/quizFromPdf';

function sessionCookie(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `makeslide_session=${encodeURIComponent(`${payload}.${signature}`)}`;
}
setSystemAuthSettings({ googleAuthEnabled: false });

function seedPdf(id: string, owner: string): void {
  const t = new Date().toISOString();
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(id);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,owner_sub,visibility,created_at,updated_at)
     VALUES (?,?,?,'ready',1,?,'private',?,?)`,
  ).run(id, 't', `${id}.pdf`, owner, t, t);
}

/** A minimal text PDF, one line of ASCII per page. */
function buildTextPdf(pageLines: string[]): Buffer {
  const pageCount = pageLines.length;
  const objects: string[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageLines.map((_, i) => `${3 + i} 0 R`).join(' ')}] /Count ${pageCount} >>`;
  const fontObjNum = 3 + pageCount * 2;
  pageLines.forEach((line, i) => {
    objects[3 + i] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 ${fontObjNum} 0 R >> >> /Contents ${3 + pageCount + i} 0 R >>`;
    const content = `BT /F1 12 Tf 10 100 Td (${line}) Tj ET\n`;
    objects[3 + pageCount + i] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`;
  });
  objects[fontObjNum] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i <= fontObjNum; i++) {
    offsets[i] = Buffer.byteLength(pdf);
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${fontObjNum + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= fontObjNum; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${fontObjNum + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

function multipart(file: Buffer, fileName: string, fields: Record<string, string> = {}): { payload: Buffer; contentType: string } {
  const boundary = '----quiz-import-pdf';
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/pdf\r\n\r\n`));
  parts.push(file);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

const raw = (questions: unknown[]) => QuizFromPdfResponseSchema.parse({ title: 'T', questions }).questions;

test('normalizeImportedQuestions: types, option labels, answer keys and AI-answered marks', () => {
  const result = normalizeImportedQuestions(raw([
    { number: '1', type: 'single', question: '1+1=?', options: ['(A) 1', '(B) 2', '(C) 3'], answer_indices: [1], answer_source: 'key' },
    { number: '2', type: 'single', question: '質數有哪些？', options: ['A. 2', 'B. 4', 'C. 5'], answer_indices: [0, 2], answer_source: 'key' },
    { number: '3', type: 'single', question: '說明勾股定理', options: [], answer_indices: [], answer_source: 'ai', reference_answer: 'a²+b²=c²' },
    { number: '4', type: 'multiple', question: '選出偶數', options: [{ text: 'Ｃ、2' }, { text: '3' }], answer_indices: [], answer_source: 'ai' },
  ]));
  const [q1, q2, q3, q4] = result.questions;
  assert.deepEqual(q1!.options.map((o) => o.text), ['1', '2', '3'], 'option labels stripped, original order kept');
  assert.equal(q1!.type, 'single');
  assert.deepEqual(q1!.answer_indices, [1]);
  assert.equal(q2!.type, 'multiple', 'two answers on a "single" question make it multiple');
  assert.deepEqual(q2!.answer_indices, [0, 2]);
  assert.equal(q3!.type, 'essay', 'no options means an essay question');
  assert.deepEqual(q3!.options, []);
  assert.equal(q3!.reference_answer, 'a²+b²=c²');
  assert.equal(q4!.options[0]!.text, '2');
  assert.deepEqual(q4!.answer_indices, [0], 'a choice question always gets an answer the teacher can correct');
  assert.deepEqual(result.ai_answered_ids, [q3!.id, q4!.id]);
  assert.equal(new Set(result.questions.map((q) => q.id)).size, 4, 'unique ids');
  assert.equal(result.truncated, false);
});

test('normalizeImportedQuestions: returns the paper\'s own scores untouched, and caps the count', () => {
  const over = normalizeImportedQuestions(raw([
    { type: 'single', question: 'a', options: ['x', 'y'], answer_indices: [0], score: 5 },
    { type: 'essay', question: 'b', score: 110 },
    { type: 'essay', question: 'c' },
  ]));
  assert.deepEqual(over.questions.map((q) => q.score), [5, 110, null], 'no scaling here — the teacher picks that in the editor');
  const many = normalizeImportedQuestions(raw(Array.from({ length: 60 }, (_, i) => ({ type: 'essay', question: `q${i}` }))));
  assert.equal(many.questions.length, QUIZ_PDF_MAX_QUESTIONS);
  assert.equal(many.truncated, true);
});

test('stripOptionLabel leaves real option text alone', () => {
  assert.equal(stripOptionLabel('(D) 以上皆是'), '以上皆是');
  assert.equal(stripOptionLabel('1. 3'), '3');
  assert.equal(stripOptionLabel('Apple'), 'Apple');
  assert.equal(stripOptionLabel('$x^2$'), '$x^2$');
  assert.equal(stripOptionLabel('1.5'), '1.5', 'a decimal is not a label');
  assert.equal(stripOptionLabel('（Ｂ）甲'), '甲');
});

test('POST /quizzes/import-pdf sends every page as text and image, and returns the questions in order', async () => {
  seedPdf('qip-route', 'qip-owner');
  const calls: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (args: { messages: Array<{ role: string; content: unknown }> }) => {
          calls.push(args);
          return {
            choices: [{
              message: {
                content: JSON.stringify({
                  title: 'Midterm',
                  questions: [
                    { number: '1', type: 'single', question: 'Q1', options: ['(A) a', '(B) b', '(C) c', '(D) d'], answer_indices: [3], answer_source: 'key' },
                    { number: '2', type: 'essay', question: 'Q2', answer_source: 'ai', reference_answer: 'R' },
                  ],
                }),
              },
              finish_reason: 'stop',
            }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          };
        },
      },
    },
  } as never);
  const app = await buildApp();
  try {
    const { payload, contentType } = multipart(buildTextPdf(['Question one text', 'Question two text']), 'midterm.pdf', { instruction: 'only part A' });
    const resp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/qip-route/quizzes/import-pdf',
      headers: { cookie: sessionCookie('qip-owner'), 'content-type': contentType },
      payload,
    });
    assert.equal(resp.statusCode, 200, resp.body);
    const body = resp.json() as { title: string; questions: Array<{ type: string; options: Array<{ text: string }>; answer_indices: number[] }>; ai_answered_ids: string[]; page_count: number };
    assert.equal(body.title, 'Midterm');
    assert.equal(body.page_count, 2);
    assert.deepEqual(body.questions.map((q) => q.type), ['single', 'essay']);
    assert.deepEqual(body.questions[0]!.options.map((o) => o.text), ['a', 'b', 'c', 'd'], 'not shuffled');
    assert.deepEqual(body.questions[0]!.answer_indices, [3]);
    assert.equal(body.ai_answered_ids.length, 1);

    assert.equal(calls.length, 1);
    const user = calls[0]!.messages.find((m) => m.role === 'user')!;
    const parts = user.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
    assert.match(text, /Question one text/);
    assert.match(text, /Question two text/);
    assert.match(text, /only part A/, 'the teacher\'s note reaches the model');
    const images = parts.filter((p) => p.type === 'image_url');
    assert.equal(images.length, 2, 'one image per page');
    assert.match(images[0]!.image_url!.url, /^data:image\/jpeg;base64,/);
    const system = calls[0]!.messages.find((m) => m.role === 'system')!.content as string;
    for (const word of ['single', 'multiple', 'essay', 'answer_source', '原卷順序']) assert.ok(system.includes(word), `system prompt mentions ${word}`);
    assert.match(system, /小題時，整題保留成「一題」，不要拆開/, 'essay sub-questions stay one question');
    assert.doesNotMatch(system, /拆成獨立的題目/);

    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/pdfs/qip-route/quizzes/import-pdf',
      headers: { cookie: sessionCookie('qip-stranger'), 'content-type': contentType },
      payload,
    });
    assert.equal(forbidden.statusCode, 403);

    const big = multipart(buildTextPdf(Array.from({ length: 21 }, (_, i) => `page ${i + 1}`)), 'big.pdf');
    const tooMany = await app.inject({
      method: 'POST',
      url: '/api/pdfs/qip-route/quizzes/import-pdf',
      headers: { cookie: sessionCookie('qip-owner'), 'content-type': big.contentType },
      payload: big.payload,
    });
    assert.equal(tooMany.statusCode, 422);
    assert.equal((tooMany.json() as { error: { code: string } }).error.code, 'TOO_MANY_PAGES');
    assert.equal(calls.length, 1, 'no AI call for a paper that is too long');
  } finally {
    await app.close();
    setOpenAIClientForTest(null);
  }
});

test('a quiz whose every question is scored may total more than 100; a partly scored one may not', async () => {
  assert.equal(quizFullMark([{ type: 'essay', options: [], answer_indices: [], score: 15 }, { type: 'single', options: [1, 2], answer_indices: [0], score: 100 }]), 115);
  assert.equal(quizFullMark([{ type: 'essay', options: [], answer_indices: [], score: 15 }, { type: 'single', options: [1, 2], answer_indices: [0], score: null }]), 100);
  seedPdf('qip-save', 'qip-owner');
  const app = await buildApp();
  try {
    const headers = { cookie: sessionCookie('qip-owner'), 'content-type': 'application/json' };
    const q = (id: string, score: number | null) => ({ id, type: 'single', question: id, options: [{ text: 'x' }, { text: 'y' }], answer_indices: [0], score });
    const full = await app.inject({ method: 'POST', url: '/api/pdfs/qip-save/quizzes', headers, payload: { title: 'Mid', questions: [q('a', 100), q('b', 15)] } });
    assert.equal(full.statusCode, 201, full.body);
    const partial = await app.inject({ method: 'POST', url: '/api/pdfs/qip-save/quizzes', headers, payload: { title: 'Mid', questions: [q('a', 100), q('b', 15), q('c', null)] } });
    assert.equal(partial.statusCode, 400);
  } finally {
    await app.close();
  }
});

test('the score sheet does not cut a 115-point paper down to 100', () => {
  const sheet = buildQuizScoreSheet({
    questions: [
      { id: 'a', type: 'single', question: 'a', options: [{ text: 'x' }, { text: 'y' }], answer_indices: [0], score: 100 },
      { id: 'b', type: 'single', question: 'b', options: [{ text: 'x' }, { text: 'y' }], answer_indices: [0], score: 15 },
    ],
    attempts: [{ session_id: 's', client_id: 'c', display_name: 'S', code: null, submitted_at: '2026-11-16T00:00:00Z', answers: { a: [0], b: [0] }, recorded_score: 115 }],
    essays: [],
  });
  assert.equal(sheet.rows[0]!.total, 115);
});
