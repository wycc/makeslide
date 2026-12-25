/**
 * 逐項修正評分與批改影像（使用者需求，2026-12-24）：修正一個得分／扣分項目會改分數、留下紀錄與影像，
 * 同一份試卷之後的評分帶著修正，批改影像是可以獨立打開的單一 HTML 檔。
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
import { formatEssayFeedback } from '../src/services/essayFeedback';
import { buildBreakdown, parseFeedback, toRegion } from '../src/services/essayBreakdown';
import { scoreAfter, withCorrections } from '../src/services/gradingCorrections';
import { cropBox, renderEssayReport, renderRichText } from '../src/services/essayReport';

function sessionCookie(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `makeslide_session=${encodeURIComponent(`${payload}.${signature}`)}`;
}
setSystemAuthSettings({ googleAuthEnabled: false });
const OWNER = sessionCookie('qgc-owner');
const OTHER = sessionCookie('qgc-other');

const QUESTIONS = [
  { id: 'c1', type: 'single', question: 'C1', options: [{ text: 'a' }, { text: 'b' }], answer_indices: [1], explanation: '', score: 10 },
  { id: 'e1', type: 'essay', question: 'Prove $a=b$', options: [], answer_indices: [], explanation: '', reference_answer: 'R1', score: 10 },
  { id: 'e2', type: 'essay', question: 'Explain', options: [], answer_indices: [], explanation: '', reference_answer: 'R2', score: 5 },
];

const GRADE = {
  score: 6, // 重新閱卷一次只評一題，讀的是最外層的分數
  student_name: '王小明',
  student_id: 'B1',
  choice_answers: [{ number: 1, letters: 'B' }],
  essays: [
    {
      number: 2, score: 6, student_answer: '<img src=x onerror=alert(1)> $x^2$',
      credits: [{ point: '方法正確', points: 6, photo: 1, box: { left: 100, top: 200, right: 600, bottom: 300 } }],
      deductions: [{ point: '計算錯誤 $1+1=3$', points: 4, photo: 1, box: { left: 100, top: 400, right: 600, bottom: 450 } }],
      feedback: '再檢查一次',
    },
    { number: 3, score: 5, student_answer: 'ok', credits: [{ point: '完整', points: 5, photo: 9, box: 'bad' }], deductions: [] },
  ],
};

function seed(pdfId: string): number {
  const t = new Date().toISOString();
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
  db.prepare(`INSERT INTO pdfs (id,title,original_filename,status,page_count,owner_sub,visibility,created_at,updated_at) VALUES (?,?,?,'ready',1,'qgc-owner','private',?,?)`).run(pdfId, 't', `${pdfId}.pdf`, t, t);
  return Number(db.prepare(`INSERT INTO quiz_sets (pdf_id, title, prompt, questions_json, created_at, updated_at) VALUES (?, '期中 <考>', '', ?, ?, ?)`).run(pdfId, JSON.stringify(QUESTIONS), t, t).lastInsertRowid);
}

function fakeModel(reply: unknown, calls: string[]): void {
  setOpenAIClientForTest({
    chat: { completions: { create: async (args: unknown) => {
      calls.push(JSON.stringify(args));
      return { choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    } } },
  } as never);
}

async function setup(pdfId: string, reply: unknown = GRADE) {
  const quizId = seed(pdfId);
  const calls: string[] = [];
  fakeModel(reply, calls);
  const app = await buildApp();
  const base = `/api/pdfs/${pdfId}/quizzes/${quizId}`;
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, cookie = OWNER) =>
    app.inject({ method, url: `${base}${url}`, headers: { cookie, ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: payload as never } : {}) });
  const shoot = async () => {
    const boundary = '----qgc';
    const jpeg = await sharp({ create: { width: 400, height: 600, channels: 3, background: '#fafafa' } }).jpeg().toBuffer();
    const resp = await app.inject({
      method: 'POST', url: `${base}/paper-sheets`, headers: { cookie: OWNER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photos"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), jpeg, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    });
    assert.equal(resp.statusCode, 200, resp.body);
    return resp.json() as Sheet;
  };
  return { app, quizId, calls, call, shoot, done: async () => { await app.close(); setOpenAIClientForTest(null); } };
}
interface Item { id: string; point: string; points: number; region: { photo: number; left: number } | null; correction: { id: number; original_points: number; reason: string } | null }
interface Sheet { token: string; essays: Array<{ question_id: string; score: number; current_score: number; feedback: string; breakdown: { items: Item[] } }> }
interface Answer { id: number; question_id: string; session_id: string; client_id: string; ai_score: number; teacher_score: number | null; effective_score: number; ai_feedback: string; breakdown: { items: Item[] } }

const fix = (extra: Record<string, unknown>) => ({
  question_id: 'e1', item_id: 'd0', expected_point: '計算錯誤 $1+1=3$', expected_points: 4, point: '小計算錯誤', points: 1, reason: '方法正確就只扣 1 分', region: { photo: 0, left: 0.1, top: 0.6, right: 0.5, bottom: 0.7 }, ...extra,
});

test('locations from the model become photo fractions; unusable ones are dropped without losing the item', () => {
  assert.deepEqual(toRegion(2, { left: 100, top: 200, right: 1200, bottom: 300 }, 2), { photo: 1, left: 0.1, top: 0.2, right: 1, bottom: 0.3 });
  for (const [photo, box, count] of [[3, { left: 0, top: 0, right: 9, bottom: 9 }, 2], [1, { left: 5, top: 5, right: 5, bottom: 9 }, 1], [1, null, 1], [null, { left: 0, top: 0, right: 9, bottom: 9 }, 2]] as const) {
    assert.equal(toRegion(photo, box, count), null);
  }
});

test('feedback stored before itemised grading is split back into the same items, in both languages', () => {
  const parts = { student_answer: '第一行\n\n- 不是評分 (+9)', credits: [{ point: '定義 (a)', points: 2.5 }, { point: '沒寫分數', points: 0 }], deductions: [{ point: '少了 $x$', points: 1 }], feedback: '加油' };
  for (const language of ['zh-TW', 'en'] as const) assert.deepEqual(parseFeedback(formatEssayFeedback(parts, language)), buildBreakdown(parts, 0));
  assert.equal(parseFeedback('只有一段評語'), null);
});

test('a correction moves the score by the difference and stays within the question', () => {
  assert.equal(scoreAfter(6, 10, 'deduction', 4, 1), 9);
  assert.equal(scoreAfter(6, 10, 'credit', 6, 2), 2);
  assert.equal(scoreAfter(9, 10, 'deduction', 4, 0), 10);
});

test('corrections are added to the grading instruction, with question numbers only when a whole sheet is graded', () => {
  const lesson = { question_id: 'e1', kind: 'deduction' as const, original_point: 'A', original_points: 2, new_point: 'A', new_points: 0, reason: 'R' };
  assert.equal(withCorrections('base', []), 'base');
  assert.match(withCorrections('base', [lesson], new Map([['e1', 7]])), /^base\n\n[\s\S]*- 第 7 題，扣分項「A」：原本扣 2 分，老師改為不扣分。理由：R$/);
  assert.doesNotMatch(withCorrections('', [lesson]), /第 \d+ 題/);
  assert.equal(withCorrections('base', [lesson], new Map([['e2', 1]])), 'base', 'a question that was removed');
});

test('correcting an item on a pending sheet changes the score, keeps evidence, follows the sheet when saved, and guides later grading', async () => {
  const { call, shoot, calls, quizId, done } = await setup('qgc-flow-01');
  try {
    const sheet = await shoot();
    assert.ok(!calls[0]!.includes('老師批改這份試卷時'), 'nothing to follow yet');
    assert.equal(sheet.essays[1]!.breakdown.items[0]!.region, null, 'a malformed box does not fail the grading');
    assert.equal((await call('POST', '/grading-corrections', fix({ sheet_token: sheet.token }), OTHER)).statusCode, 403);
    assert.equal((await call('POST', '/grading-corrections', fix({ sheet_token: sheet.token, expected_points: 3 }))).statusCode, 409, 'the item changed since the teacher saw it');
    assert.equal((await call('POST', '/grading-corrections', fix({ sheet_token: sheet.token, points: 11 }))).statusCode, 400);
    assert.equal((await call('POST', '/grading-corrections', fix({ sheet_token: sheet.token, region: { photo: 1, left: 0, top: 0, right: 1, bottom: 1 } }))).statusCode, 400);
    const made = await call('POST', '/grading-corrections', fix({ sheet_token: sheet.token }));
    assert.equal(made.statusCode, 201, made.body);
    const { id, score } = made.json() as { id: number; score: number };
    assert.equal(score, 9);

    const pending = ((await call('GET', '/paper-sheets')).json() as { sheets: Sheet[] }).sheets[0]!.essays[0]!;
    assert.deepEqual([pending.score, pending.current_score], [6, 9]);
    assert.match(pending.feedback, /小計算錯誤（−1 分）|小計算錯誤 \(−1\)/);
    const evidence = await call('GET', `/grading-corrections/${id}/evidence`);
    assert.equal(evidence.headers['content-type'], 'image/jpeg');
    assert.equal((await sharp(evidence.rawPayload).metadata()).width, 400);
    assert.equal((await call('GET', `/grading-corrections/${id}/evidence`, undefined, OTHER)).statusCode, 403);

    // 不送分數（例如另一台裝置的舊畫面）也要存成修正後的分數。
    assert.equal((await call('POST', `/paper-sheets/${sheet.token}/confirm`, { student_id: 'B1', student_name: '王小明' })).statusCode, 200);
    const answers = async () => ((await call('GET', '/essay-answers')).json() as { answers: Answer[] }).answers.find((a) => a.question_id === 'e1')!;
    const saved = await answers();
    assert.deepEqual([saved.ai_score, saved.teacher_score, saved.breakdown.items[1]!.correction!.reason], [6, 9, '方法正確就只扣 1 分']);

    const next = await shoot();
    assert.match(calls.at(-1)!, /第 2 題，扣分項「計算錯誤 \$1\+1=3\$」：原本扣 4 分，老師改為扣 1 分，說明改為「小計算錯誤」。理由：方法正確就只扣 1 分/);
    assert.equal(next.essays[0]!.current_score, 6, 'the new sheet has its own grading');

    const before = calls.length;
    const regrade = (await call('POST', '/essay-regrade', { instruction: '' })).json() as { regraded: number; kept_corrected: number };
    assert.equal(regrade.kept_corrected, 1, 'the corrected answer is final');
    assert.equal(calls.length - before, 1, 'only the other question is graded again');

    assert.equal((await call('DELETE', `/grading-corrections/${id}`)).statusCode, 200);
    assert.equal((await call('DELETE', `/grading-corrections/${id}`)).statusCode, 404);
    const undone = await answers();
    assert.deepEqual([undone.teacher_score, undone.effective_score, undone.breakdown.items[1]!.points, undone.breakdown.items[1]!.correction], [null, 6, 4, null]);
    const log = ((await call('GET', '/grading-corrections')).json() as { corrections: Array<{ id: number; revoked_at: string | null; has_evidence: boolean }> }).corrections;
    assert.equal(log.length, 1, 'the record stays');
    assert.ok(log[0]!.revoked_at && log[0]!.has_evidence);
    await shoot();
    assert.ok(!calls.at(-1)!.includes('老師批改這份試卷時'), 'a revoked correction no longer guides grading');
    assert.ok(quizId > 0);
  } finally {
    await done();
  }
});

test('correcting the same item twice can be undone step by step; a retaken sheet does not inherit the old corrections', async () => {
  const { call, shoot, done } = await setup('qgc-twice-01');
  const confirm = (token: string) => call('POST', `/paper-sheets/${token}/confirm`, { student_id: 'B1' });
  const answer = async () => ((await call('GET', '/essay-answers')).json() as { answers: Answer[] }).answers.find((a) => a.question_id === 'e1')!;
  try {
    await confirm((await shoot()).token);
    const { id: answerId } = await answer();
    const first = (await call('POST', '/grading-corrections', fix({ answer_id: answerId }))).json() as { id: number };
    const second = await call('POST', '/grading-corrections', fix({ answer_id: answerId, expected_point: '小計算錯誤', expected_points: 1, points: 0 }));
    assert.equal((second.json() as { score: number }).score, 10);
    await call('DELETE', `/grading-corrections/${(second.json() as { id: number }).id}`);
    const back = await answer();
    assert.deepEqual([back.effective_score, back.breakdown.items[1]!.points, back.breakdown.items[1]!.correction!.id], [9, 1, first.id]);

    await confirm((await shoot()).token);
    const retaken = await answer();
    assert.deepEqual([retaken.id, retaken.effective_score, retaken.breakdown.items[1]!.correction], [answerId, 6, null]);
    await call('DELETE', `/grading-corrections/${first.id}`);
    assert.equal((await answer()).effective_score, 6, 'undoing an old correction leaves the new sheet alone');
  } finally {
    await done();
  }
});

test('the marked paper is one self-contained html file with an image and the reason for every item', async () => {
  const { call, shoot, done } = await setup('qgc-report-01');
  try {
    const sheet = await shoot();
    await call('POST', '/grading-corrections', fix({ sheet_token: sheet.token }));
    await call('POST', `/paper-sheets/${sheet.token}/confirm`, { student_id: 'B1', student_name: '王小明' });
    const { session_id, client_id } = ((await call('GET', '/essay-answers')).json() as { answers: Answer[] }).answers[0]!;
    const url = `/essay-report?${new URLSearchParams({ session_id, client_id })}`;
    assert.equal((await call('GET', url, undefined, OTHER)).statusCode, 403);
    assert.equal((await call('GET', `/essay-report?session_id=x&client_id=y`)).statusCode, 404);
    const resp = await call('GET', `${url}&download=1`);
    assert.equal(resp.statusCode, 200, resp.body.slice(0, 300));
    assert.match(String(resp.headers['content-disposition']), /^attachment; .*filename\*=UTF-8''.*B1_/);
    assert.match(String(resp.headers['content-security-policy']), /sandbox allow-scripts/);
    const html = resp.body;
    const withoutData = html.replace(/data:[^")]+/g, 'data:');
    assert.doesNotMatch(withoutData, /(?:src|href)=["']?(?:https?:|\/|api)|url\((?!data:)|@import/, 'nothing is loaded from outside the file');
    assert.equal(html.match(/href="data:image\/jpeg;base64,/g)!.length, 1, 'the shared sheet photo is embedded once');
    assert.equal(html.match(/<figure /g)!.length, 3, 'one image per item');
    for (const text of ['王小明', '方法正確', '小計算錯誤', '方法正確就只扣 1 分', 'font/woff2']) assert.ok(html.includes(text), text);
    assert.ok(!html.includes('<img src=x'), 'what the student wrote stays text');
    assert.ok(html.includes('期中 &lt;考&gt;'));
  } finally {
    await done();
  }
});

test('crops stay inside the photo and rich text is escaped', () => {
  const photo = { width: 1000, height: 1400 };
  for (const region of [{ photo: 0, left: 0, top: 0, right: 0.05, bottom: 0.01 }, { photo: 0, left: 0.95, top: 0.98, right: 1, bottom: 1 }, { photo: 0, left: 0, top: 0, right: 1, bottom: 1 }]) {
    const b = cropBox(region, photo);
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1000.01 && b.y + b.h <= 1400.01, JSON.stringify(b));
    assert.ok(b.x <= region.left * 1000 + 0.01 && b.x + b.w >= region.right * 1000 - 0.01);
  }
  assert.equal(renderRichText('<b>&"\n**x**'), '&lt;b&gt;&amp;&quot;<br><strong>x</strong>');
  assert.ok(renderRichText('$\\href{javascript:alert(1)}{x}$').includes('katex') && !/href="javascript/.test(renderRichText('$\\href{javascript:alert(1)}{x}$')));
  const empty = renderEssayReport({ language: 'en', title: 'T', student_id: '', student_name: '', submitted_at: 'bad', choice: null, essay: { score: 0, max: 5 }, questions: [], photos: [] });
  assert.ok(empty.startsWith('<!DOCTYPE html>') && !empty.includes('Invalid Date'));
});
