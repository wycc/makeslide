import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { __getSyncSessionForTest } from '../src/routes/pdfs/sync';
import { config } from '../src/config';
import { setSystemAuthSettings } from '../src/services/aiSettings';
import { setOpenAIClientForTest } from '../src/services/openai';
import crypto from 'node:crypto';
import FormData from 'form-data';
import sharp from 'sharp';

function testSessionCookie(sub = 'account-1'): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

const OWNER_HEADERS = { cookie: `makeslide_session=${encodeURIComponent(testSessionCookie('account-1'))}`, 'content-type': 'application/json' };
const OTHER_HEADERS = { cookie: `makeslide_session=${encodeURIComponent(testSessionCookie('account-2'))}`, 'content-type': 'application/json' };

setSystemAuthSettings({ googleAuthEnabled: false });

function nowIso(): string {
  return new Date().toISOString();
}

function seedQuizPdf(pdfId: string, visibility: 'private' | 'public' | 'public_editable' = 'public'): void {
  const t = nowIso();
  db.prepare(`DELETE FROM quiz_sets WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdf_shares WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,progress_step,progress_current,progress_total,error_message,user_prompt,require_script_confirmation,owner_sub,visibility,tts_voice,tts_speed,script_max_chars_per_page,created_at,updated_at)
     VALUES (?,?,?,'ready',1,NULL,NULL,NULL,NULL,NULL,0,'account-1',?,NULL,NULL,NULL,?,?)`,
  ).run(pdfId, 't', `${pdfId}.pdf`, visibility, t, t);
}

function seedShareToken(pdfId: string, token: string, access: 'read_only' | 'editable' = 'read_only'): void {
  const t = nowIso();
  db.prepare(`INSERT INTO pdf_shares (pdf_id, token, access, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(pdfId, token, access, t, t);
}

function validQuizPayload() {
  return {
    title: '測驗一',
    prompt: '',
    questions: [
      {
        id: 'q1',
        type: 'single',
        question: '1+1=?',
        options: [{ text: '1' }, { text: '2' }],
        answer_indices: [1],
        explanation: '',
      },
    ],
  };
}

test('POST /quizzes/generate rejects a non-owner request on a read-only shared presentation', async () => {
  seedQuizPdf('quiz-generate-readonly-01', 'public');
  const app = await buildApp();
  const resp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-generate-readonly-01/quizzes/generate',
    headers: OTHER_HEADERS,
    payload: { prompt: 'make a quiz' },
  });
  assert.equal(resp.statusCode, 403);
  assert.equal((resp.json() as { error: { code: string } }).error.code, 'FORBIDDEN');
  await app.close();
});

test('POST /quizzes/generate allows the owner past the permission check', async () => {
  seedQuizPdf('quiz-generate-owner-01', 'private');
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async () => ({
          choices: [
            {
              message: { content: JSON.stringify({ title: '測驗', questions: [{ type: 'single', question: 'Q?', options: ['A', 'B'], answer_indices: [0] }] }) },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      },
    },
  } as never);
  try {
    const app = await buildApp();
    const resp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-generate-owner-01/quizzes/generate',
      headers: OWNER_HEADERS,
      payload: { prompt: 'make a quiz' },
    });
    assert.equal(resp.statusCode, 200);
    await app.close();
  } finally {
    setOpenAIClientForTest(null);
  }
});

test('POST /quizzes/generate edits an existing quiz by patch: only named questions change, the rest (incl. essays) are preserved', async () => {
  seedQuizPdf('quiz-edit-merge-01', 'private');
  // The model returns only a patch: rewrite q2, add one new question, delete q3. q1 and the essay q4
  // are untouched and must survive verbatim even though the model never mentions them.
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: '改過的測驗',
                  changed_questions: [
                    { id: 'q2', type: 'single', question: 'Q2 改寫?', options: ['甲', '乙'], answer_indices: [1], explanation: '新解釋' },
                    { type: 'single', question: '全新題?', options: ['x', 'y'], answer_indices: [0] },
                  ],
                  removed_question_ids: ['q3'],
                }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      },
    },
  } as never);
  try {
    const app = await buildApp();
    const resp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-edit-merge-01/quizzes/generate',
      headers: OWNER_HEADERS,
      payload: {
        prompt: '把第二題改寫、刪掉第三題、再加一題',
        existing_questions: [
          { id: 'q1', type: 'single', question: 'Q1?', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
          { id: 'q2', type: 'single', question: 'Q2?', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
          { id: 'q3', type: 'single', question: 'Q3?', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
          { id: 'q4', type: 'essay', question: '申論題?', options: [], answer_indices: [], reference_answer: '參考', explanation: '' },
        ],
      },
    });
    assert.equal(resp.statusCode, 200);
    const out = resp.json() as { title: string; questions: Array<{ id: string; question: string; type: string }> };
    assert.equal(out.title, '改過的測驗');
    // q1 preserved verbatim; q2 rewritten in place; q3 removed; q4 essay preserved; new question appended.
    const byId = new Map(out.questions.map((q) => [q.id, q]));
    assert.equal(out.questions.length, 4);
    assert.equal(byId.get('q1')?.question, 'Q1?');
    assert.equal(byId.get('q2')?.question, 'Q2 改寫?');
    assert.equal(byId.has('q3'), false);
    assert.equal(byId.get('q4')?.type, 'essay');
    assert.equal(byId.get('q4')?.question, '申論題?');
    // the appended new question keeps a fresh, non-colliding id
    const added = out.questions.filter((q) => !['q1', 'q2', 'q4'].includes(q.id));
    assert.equal(added.length, 1);
    assert.equal(added[0]?.question, '全新題?');
    await app.close();
  } finally {
    setOpenAIClientForTest(null);
  }
});

// 2026-10-20 使用者回報：用修改指示把題目改寫成 LaTeX 後，問答題的參考答案不見了。模型回傳的 essay 沒帶
// reference_answer，整題覆蓋掉原題；自訂分數與對應頁碼同樣會被清掉。
test('POST /quizzes/generate edit mode: a rewritten question keeps its reference answer, score and page when the model omits them', async () => {
  seedQuizPdf('quiz-edit-keep-01', 'private');
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: '改過的測驗',
                  changed_questions: [
                    { id: 'q1', type: 'single', question: '$A^{T}$ 改寫?', options: ['甲', '乙'], answer_indices: [1], explanation: '新解釋' },
                    { id: 'q2', type: 'essay', question: '$\\dim N(A)$ 改寫?', options: [], answer_indices: [], explanation: '' },
                    { id: 'q3', type: 'essay', question: '改寫且重寫參考答案?', options: [], answer_indices: [], explanation: '', reference_answer: '新的參考答案' },
                  ],
                  removed_question_ids: [],
                }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      },
    },
  } as never);
  try {
    const app = await buildApp();
    const resp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-edit-keep-01/quizzes/generate',
      headers: OWNER_HEADERS,
      payload: {
        prompt: '把所有數學改用 LaTeX 寫',
        existing_questions: [
          { id: 'q1', type: 'single', question: 'Q1?', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 30, page_number: 5 },
          { id: 'q2', type: 'essay', question: '申論題?', options: [], answer_indices: [], reference_answer: '原本的參考答案', explanation: '', score: 40, page_number: 7 },
          { id: 'q3', type: 'essay', question: '另一題?', options: [], answer_indices: [], reference_answer: '舊參考答案', explanation: '' },
        ],
      },
    });
    assert.equal(resp.statusCode, 200);
    const out = resp.json() as { questions: Array<{ id: string; question: string; reference_answer?: string; score?: number | null; page_number?: number | null }> };
    const byId = new Map(out.questions.map((q) => [q.id, q]));
    assert.equal(byId.get('q1')?.question, '$A^{T}$ 改寫?');
    assert.equal(byId.get('q1')?.score, 30, 'the explicit score survives a rewrite');
    assert.equal(byId.get('q1')?.page_number, 5, 'the page link survives a rewrite');
    assert.equal(byId.get('q2')?.question, '$\\dim N(A)$ 改寫?');
    assert.equal(byId.get('q2')?.reference_answer, '原本的參考答案', 'an omitted reference answer keeps the original');
    assert.equal(byId.get('q2')?.score, 40);
    assert.equal(byId.get('q2')?.page_number, 7);
    assert.equal(byId.get('q3')?.reference_answer, '新的參考答案', 'a reference answer the model did write wins');
    await app.close();
  } finally {
    setOpenAIClientForTest(null);
  }
});

test('POST /quizzes/generate edit mode: a new question with an empty id and an essay both merge (no 500)', async () => {
  seedQuizPdf('quiz-edit-emptyid-01', 'private');
  // Reproduces the reported 500: told to "leave id blank" for a new question, the model emits
  // `"id": ""`, which the old GeneratedQuizQuestionSchema (id .min(1)) rejected -> callChatJSON
  // threw -> 500. It also returns an essay (no options) which the old schema couldn't express.
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: '改過的測驗',
                  changed_questions: [
                    { id: '', type: 'single', question: '新選擇題?', options: ['甲', '乙'], answer_indices: [1] },
                    { id: '', type: 'essay', question: '新問答題?' },
                  ],
                  removed_question_ids: [],
                }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      },
    },
  } as never);
  try {
    const app = await buildApp();
    const resp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-edit-emptyid-01/quizzes/generate',
      headers: OWNER_HEADERS,
      payload: {
        prompt: '加一題選擇題和一題問答題',
        existing_questions: [
          { id: 'q1', type: 'single', question: 'Q1?', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
        ],
      },
    });
    assert.equal(resp.statusCode, 200);
    const out = resp.json() as { questions: Array<{ id: string; type: string; question: string; options: unknown[]; answer_indices: number[] }> };
    // q1 preserved, plus the two new questions with fresh, unique, non-empty ids.
    assert.equal(out.questions.length, 3);
    const ids = out.questions.map((q) => q.id);
    assert.ok(ids.every((id) => id.length > 0), 'every merged question has a non-empty id');
    assert.equal(new Set(ids).size, 3, 'ids are unique');
    const essay = out.questions.find((q) => q.type === 'essay');
    assert.ok(essay, 'the new essay question is present');
    assert.equal(essay!.question, '新問答題?');
    assert.deepEqual(essay!.options, []);
    assert.deepEqual(essay!.answer_indices, []);
    await app.close();
  } finally {
    setOpenAIClientForTest(null);
  }
});

test('POST /quizzes rejects a non-owner request and returns 404 for an unknown presentation', async () => {
  seedQuizPdf('quiz-create-readonly-01', 'public');
  const app = await buildApp();
  const forbidden = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-create-readonly-01/quizzes',
    headers: OTHER_HEADERS,
    payload: validQuizPayload(),
  });
  assert.equal(forbidden.statusCode, 403);
  assert.equal((forbidden.json() as { error: { code: string } }).error.code, 'FORBIDDEN');
  const count = db.prepare(`SELECT COUNT(*) as c FROM quiz_sets WHERE pdf_id = ?`).get('quiz-create-readonly-01') as { c: number };
  assert.equal(count.c, 0);

  const missing = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-create-missing-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  assert.equal(missing.statusCode, 404);

  await app.close();
});

test('POST /quizzes saves an essay question that still carries blank placeholder options (options stripped, no 400)', async () => {
  seedQuizPdf('quiz-essay-blank-opts-01', 'private');
  const app = await buildApp();
  try {
    // Mirrors the editor bug: a question switched to "essay" keeps emptyQuestion()'s blank options.
    // Before the fix these `{ text: '' }` options failed QuizOptionSchema.text.min(1) with
    // "String must contain at least 1 character(s)" and blocked the save.
    const resp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-essay-blank-opts-01/quizzes',
      headers: OWNER_HEADERS,
      payload: {
        title: '問答測驗',
        prompt: '',
        questions: [
          {
            id: 'q1',
            type: 'essay',
            question: '請拍照作答',
            options: [{ text: '' }, { text: '' }, { text: '' }, { text: '' }],
            answer_indices: [0],
            reference_answer: '有答案就可以',
            explanation: '',
          },
        ],
      },
    });
    assert.equal(resp.statusCode, 201);
    const created = resp.json() as { questions: Array<{ type: string; options: unknown[]; answer_indices: number[] }> };
    assert.equal(created.questions[0]!.type, 'essay');
    assert.deepEqual(created.questions[0]!.options, []);
    assert.deepEqual(created.questions[0]!.answer_indices, []);
  } finally {
    await app.close();
  }
});

test('POST /quizzes/:quizId/essay-answers accepts multiple answer photos in one request', async () => {
  seedQuizPdf('quiz-essay-multi-01', 'private');
  const app = await buildApp();
  try {
    // Create an essay question to answer.
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-essay-multi-01/quizzes',
      headers: OWNER_HEADERS,
      payload: { title: '問答測驗', prompt: '', questions: [{ id: 'q1', type: 'essay', question: '請拍照作答', options: [], answer_indices: [], reference_answer: '', explanation: '' }] },
    });
    assert.equal(createResp.statusCode, 201);
    const quizId = (createResp.json() as { id: number }).id;

    // Two decodable images — before the fix the global `files: 1` multipart limit rejected the 2nd
    // (FilesLimitError -> caught as 413), so multi-photo essay answers always failed.
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 200, g: 100, b: 50 } } }).png().toBuffer();
    const form = new FormData();
    form.append('session_id', 'sess-multi-1');
    form.append('client_id', 'client-multi-1');
    form.append('question_id', 'q1');
    form.append('photo', png, { filename: 'a.png', contentType: 'image/png' });
    form.append('photo', png, { filename: 'b.png', contentType: 'image/png' });

    const resp = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-essay-multi-01/quizzes/${quizId}/essay-answers`,
      headers: { cookie: OWNER_HEADERS.cookie, ...form.getHeaders() },
      payload: form.getBuffer(),
    });
    assert.equal(resp.statusCode, 201);
    const body = resp.json() as { ok: boolean; photo_count: number };
    assert.equal(body.ok, true);
    assert.equal(body.photo_count, 2);
  } finally {
    await app.close();
  }
});

test('POST /quizzes/:quizId/essay-regrade saves the grading instruction and re-grades answers with it', async () => {
  seedQuizPdf('quiz-essay-regrade-01', 'private');
  const gradeMock = (score: number, feedback: string) => ({
    chat: { completions: { create: async () => ({
      choices: [{ message: { content: JSON.stringify({ score, feedback }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }) } },
  } as never);
  try {
    const app = await buildApp();
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-essay-regrade-01/quizzes',
      headers: OWNER_HEADERS,
      payload: { title: '問答測驗', prompt: '', questions: [{ id: 'q1', type: 'essay', question: '請拍照作答', options: [], answer_indices: [], reference_answer: '', explanation: '' }] },
    });
    const quizId = (createResp.json() as { id: number }).id;

    // Upload one answer; initial AI grade = 3.
    setOpenAIClientForTest(gradeMock(3, '初評'));
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
    const form = new FormData();
    form.append('session_id', 'sess-rg-1');
    form.append('client_id', 'client-rg-1');
    form.append('question_id', 'q1');
    form.append('photo', png, { filename: 'a.png', contentType: 'image/png' });
    const upload = await app.inject({ method: 'POST', url: `/api/pdfs/quiz-essay-regrade-01/quizzes/${quizId}/essay-answers`, headers: { cookie: OWNER_HEADERS.cookie, ...form.getHeaders() }, payload: form.getBuffer() });
    assert.equal(upload.statusCode, 201);

    // Re-grade with a tighter instruction; mock now returns 9.
    setOpenAIClientForTest(gradeMock(9, '重評'));
    const regrade = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-essay-regrade-01/quizzes/${quizId}/essay-regrade`,
      headers: OWNER_HEADERS,
      payload: { instruction: '從嚴評分，需列出完整推導' },
    });
    assert.equal(regrade.statusCode, 200);
    const rg = regrade.json() as { ok: boolean; regraded: number; grading_instruction: string; answers: Array<{ ai_score: number | null }> };
    assert.equal(rg.regraded, 1);
    assert.equal(rg.grading_instruction, '從嚴評分，需列出完整推導');
    assert.equal(rg.answers[0]!.ai_score, 9);

    // The instruction persists and comes back on GET.
    const list = await app.inject({ method: 'GET', url: `/api/pdfs/quiz-essay-regrade-01/quizzes/${quizId}/essay-answers`, headers: OWNER_HEADERS });
    assert.equal(list.statusCode, 200);
    assert.equal((list.json() as { grading_instruction: string }).grading_instruction, '從嚴評分，需列出完整推導');
    await app.close();
  } finally {
    setOpenAIClientForTest(null);
  }
});

test('POST /quizzes allows the owner and a read-write collaborator to create a quiz', async () => {
  seedQuizPdf('quiz-create-owner-01', 'private');
  const app = await buildApp();
  const ownerResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-create-owner-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  assert.equal(ownerResp.statusCode, 201);

  seedQuizPdf('quiz-create-editable-01', 'public_editable');
  const editableResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-create-editable-01/quizzes',
    headers: OTHER_HEADERS,
    payload: validQuizPayload(),
  });
  assert.equal(editableResp.statusCode, 201);

  await app.close();
});

test('PUT /quizzes/:quizId rejects a non-owner request and allows the owner', async () => {
  seedQuizPdf('quiz-update-01', 'public');
  const app = await buildApp();
  const createResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-update-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  assert.equal(createResp.statusCode, 201);
  const quizId = (createResp.json() as { id: number }).id;

  const forbidden = await app.inject({
    method: 'PUT',
    url: `/api/pdfs/quiz-update-01/quizzes/${quizId}`,
    headers: OTHER_HEADERS,
    payload: { ...validQuizPayload(), title: '改過的標題' },
  });
  assert.equal(forbidden.statusCode, 403);
  const unchanged = db.prepare(`SELECT title FROM quiz_sets WHERE id = ?`).get(quizId) as { title: string };
  assert.equal(unchanged.title, '測驗一');

  const allowed = await app.inject({
    method: 'PUT',
    url: `/api/pdfs/quiz-update-01/quizzes/${quizId}`,
    headers: OWNER_HEADERS,
    payload: { ...validQuizPayload(), title: '改過的標題' },
  });
  assert.equal(allowed.statusCode, 200);
  assert.equal((allowed.json() as { title: string }).title, '改過的標題');

  await app.close();
});

test('DELETE /quizzes/:quizId rejects a non-owner request, then allows the owner to delete it (cascading attempts)', async () => {
  seedQuizPdf('quiz-delete-01', 'public');
  const app = await buildApp();
  const createResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-delete-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  assert.equal(createResp.statusCode, 201);
  const quizId = (createResp.json() as { id: number }).id;

  const attemptResp = await app.inject({
    method: 'POST',
    url: `/api/pdfs/quiz-delete-01/quizzes/${quizId}/attempts`,
    headers: OTHER_HEADERS,
    payload: { client_id: 'client-1', session_id: 'session-1', answers: { q1: [1] } },
  });
  assert.equal(attemptResp.statusCode, 201);

  const forbidden = await app.inject({
    method: 'DELETE',
    url: `/api/pdfs/quiz-delete-01/quizzes/${quizId}`,
    headers: OTHER_HEADERS,
  });
  assert.equal(forbidden.statusCode, 403);
  assert.equal((forbidden.json() as { error: { code: string } }).error.code, 'FORBIDDEN');
  const stillThere = db.prepare(`SELECT id FROM quiz_sets WHERE id = ?`).get(quizId);
  assert.ok(stillThere);

  const allowed = await app.inject({
    method: 'DELETE',
    url: `/api/pdfs/quiz-delete-01/quizzes/${quizId}`,
    headers: OWNER_HEADERS,
  });
  assert.equal(allowed.statusCode, 204);
  const gone = db.prepare(`SELECT id FROM quiz_sets WHERE id = ?`).get(quizId);
  assert.equal(gone, undefined);
  const attemptsGone = db.prepare(`SELECT COUNT(*) as c FROM quiz_attempts WHERE quiz_id = ?`).get(quizId) as { c: number };
  assert.equal(attemptsGone.c, 0);

  await app.close();
});

test('DELETE /quizzes/:quizId rejects a fully anonymous request (no session cookie) on a public_editable presentation', async () => {
  seedQuizPdf('quiz-delete-editable-anon-01', 'public_editable');
  const app = await buildApp();
  const createResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-delete-editable-anon-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  const quizId = (createResp.json() as { id: number }).id;

  // No `headers` at all: a visitor who never logged in and holds no share token, just knows the
  // pdf id and a quiz id. public_editable is meant to let signed-in collaborators edit content,
  // not let anonymous requests delete a whole quiz (and cascade-delete every student's attempts).
  const resp = await app.inject({ method: 'DELETE', url: `/api/pdfs/quiz-delete-editable-anon-01/quizzes/${quizId}` });
  assert.equal(resp.statusCode, 403);
  assert.equal((resp.json() as { error: { code: string } }).error.code, 'FORBIDDEN');
  const stillThere = db.prepare(`SELECT id FROM quiz_sets WHERE id = ?`).get(quizId);
  assert.ok(stillThere);

  await app.close();
});

test('DELETE /quizzes/:quizId allows a read-write collaborator on a public_editable presentation', async () => {
  seedQuizPdf('quiz-delete-editable-collab-01', 'public_editable');
  const app = await buildApp();
  const createResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-delete-editable-collab-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  const quizId = (createResp.json() as { id: number }).id;

  const resp = await app.inject({
    method: 'DELETE',
    url: `/api/pdfs/quiz-delete-editable-collab-01/quizzes/${quizId}`,
    headers: OTHER_HEADERS,
  });
  assert.equal(resp.statusCode, 204);

  await app.close();
});

test('DELETE /quizzes/:quizId returns 404 for an unknown quiz id or a mismatched pdf id', async () => {
  seedQuizPdf('quiz-delete-missing-01', 'public');
  const app = await buildApp();
  const createResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-delete-missing-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  const quizId = (createResp.json() as { id: number }).id;

  const wrongQuizId = await app.inject({
    method: 'DELETE',
    url: '/api/pdfs/quiz-delete-missing-01/quizzes/999999',
    headers: OWNER_HEADERS,
  });
  assert.equal(wrongQuizId.statusCode, 404);
  assert.equal((wrongQuizId.json() as { error: { code: string } }).error.code, 'QUIZ_NOT_FOUND');

  seedQuizPdf('quiz-delete-other-pdf-01', 'public');
  const crossPdf = await app.inject({
    method: 'DELETE',
    url: `/api/pdfs/quiz-delete-other-pdf-01/quizzes/${quizId}`,
    headers: OWNER_HEADERS,
  });
  assert.equal(crossPdf.statusCode, 404);

  await app.close();
});

test('POST /quizzes/:quizId/attempts is not gated by edit permission so followers can submit answers', async () => {
  seedQuizPdf('quiz-attempt-01', 'public');
  const app = await buildApp();
  const createResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-attempt-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  const quizId = (createResp.json() as { id: number }).id;

  const resp = await app.inject({
    method: 'POST',
    url: `/api/pdfs/quiz-attempt-01/quizzes/${quizId}/attempts`,
    headers: OTHER_HEADERS,
    payload: { client_id: 'client-1', session_id: 'session-1', answers: { q1: [1] } },
  });
  assert.equal(resp.statusCode, 201);

  await app.close();
});

test('POST /quizzes/:quizId/attempts accepts code: null from a student with no configured code', async () => {
  // The client resolves the student code to null when none is configured; a schema that only
  // allowed undefined answered 400 and the attempt silently vanished (PnefnAntiK 小考一, 2026-09-14).
  seedQuizPdf('quiz-attempt-nullcode-01', 'public');
  const app = await buildApp();
  const createResp = await app.inject({
    method: 'POST',
    url: '/api/pdfs/quiz-attempt-nullcode-01/quizzes',
    headers: OWNER_HEADERS,
    payload: validQuizPayload(),
  });
  const quizId = (createResp.json() as { id: number }).id;

  const resp = await app.inject({
    method: 'POST',
    url: `/api/pdfs/quiz-attempt-nullcode-01/quizzes/${quizId}/attempts`,
    headers: OTHER_HEADERS,
    payload: { client_id: 'client-nc', session_id: 'session-nc', code: null, answers: { q1: [1] }, score: 0 },
  });
  assert.equal(resp.statusCode, 201, resp.body);
  assert.equal((resp.json() as { code: string | null }).code, null);
  const row = db.prepare(`SELECT code FROM quiz_attempts WHERE quiz_id = ? AND client_id = 'client-nc'`).get(quizId) as { code: string | null };
  assert.equal(row.code, null, 'stored with no code rather than not at all');

  await app.close();
});

test('POST /quizzes/:quizId/attempts records an essay question the student never uploaded as 0, until a real upload replaces it', async () => {
  // PnefnAntiK 小考一 (2026-09-15): the attempt existed but the essay question had no upload, so the
  // grading panel said "no answers" and the essay simply did not count. The student must appear with 0.
  seedQuizPdf('quiz-essay-missing-01', 'private');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-essay-missing-01/quizzes',
      headers: OWNER_HEADERS,
      payload: {
        title: '混合測驗',
        prompt: '',
        questions: [
          { id: 'q1', type: 'single', question: '選擇', options: [{ text: 'a' }, { text: 'b' }], answer_indices: [0], explanation: '', score: 40 },
          { id: 'q2', type: 'essay', question: '請拍照作答', options: [], answer_indices: [], reference_answer: '', explanation: '', score: 60 },
        ],
      },
    });
    assert.equal(createResp.statusCode, 201, createResp.body);
    const quizId = (createResp.json() as { id: number }).id;

    const submit = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-essay-missing-01/quizzes/${quizId}/attempts`,
      headers: OWNER_HEADERS,
      payload: { client_id: 'client-em', session_id: 'sess-em', answers: { q1: [0] } },
    });
    assert.equal(submit.statusCode, 201, submit.body);

    const list = await app.inject({ method: 'GET', url: `/api/pdfs/quiz-essay-missing-01/quizzes/${quizId}/essay-answers`, headers: OWNER_HEADERS });
    assert.equal(list.statusCode, 200);
    const answers = (list.json() as { answers: Array<{ question_id: string; photo_count: number; ai_score: number | null; effective_score: number | null; max_score: number; ai_feedback: string | null }> }).answers;
    assert.equal(answers.length, 1, 'one placeholder for the one essay question');
    assert.deepEqual(
      { q: answers[0]!.question_id, photos: answers[0]!.photo_count, ai: answers[0]!.ai_score, eff: answers[0]!.effective_score, max: answers[0]!.max_score },
      { q: 'q2', photos: 0, ai: 0, eff: 0, max: 60 },
    );
    assert.ok(answers[0]!.ai_feedback, 'the row says why it is 0');

    // Submitting again (show answers / quiz end re-trigger the client) must not duplicate or reset it.
    const again = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-essay-missing-01/quizzes/${quizId}/attempts`,
      headers: OWNER_HEADERS,
      payload: { client_id: 'client-em', session_id: 'sess-em', answers: { q1: [1] } },
    });
    assert.equal(again.statusCode, 201);
    const count = db.prepare(`SELECT COUNT(*) as c FROM quiz_essay_answers WHERE quiz_id = ?`).get(quizId) as { c: number };
    assert.equal(count.c, 1);

    // A real upload for the same student/question replaces the placeholder.
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
    const form = new FormData();
    form.append('session_id', 'sess-em');
    form.append('client_id', 'client-em');
    form.append('question_id', 'q2');
    form.append('photo', png, { filename: 'a.png', contentType: 'image/png' });
    const upload = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-essay-missing-01/quizzes/${quizId}/essay-answers`,
      headers: { cookie: OWNER_HEADERS.cookie, ...form.getHeaders() },
      payload: form.getBuffer(),
    });
    assert.equal(upload.statusCode, 201, upload.body);
    const after = (await app.inject({ method: 'GET', url: `/api/pdfs/quiz-essay-missing-01/quizzes/${quizId}/essay-answers`, headers: OWNER_HEADERS })).json() as { answers: Array<{ photo_count: number }> };
    assert.equal(after.answers.length, 1);
    assert.equal(after.answers[0]!.photo_count, 1, 'the placeholder became the real answer');
  } finally {
    await app.close();
  }
});

test('POST /quizzes/:quizId/attempts still requires at least read access to a private presentation', async () => {
  seedQuizPdf('quiz-attempt-readperm-01', 'private');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-attempt-readperm-01/quizzes',
      headers: OWNER_HEADERS,
      payload: validQuizPayload(),
    });
    const quizId = (createResp.json() as { id: number }).id;

    const noAccess = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-attempt-readperm-01/quizzes/${quizId}/attempts`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-1', session_id: 'session-1', answers: { q1: [1] } },
    });
    assert.equal(noAccess.statusCode, 403);
    assert.equal((noAccess.json() as { error: { code: string } }).error.code, 'FORBIDDEN');

    const ownerSubmit = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-attempt-readperm-01/quizzes/${quizId}/attempts`,
      headers: OWNER_HEADERS,
      payload: { client_id: 'client-2', session_id: 'session-2', answers: { q1: [1] } },
    });
    assert.equal(ownerSubmit.statusCode, 201);
  } finally {
    await app.close();
  }
});

test('GET /quizzes rejects a non-owner request on a private presentation', async () => {
  seedQuizPdf('quiz-read-priv-01', 'private');
  const app = await buildApp();
  const resp = await app.inject({
    method: 'GET',
    url: '/api/pdfs/quiz-read-priv-01/quizzes',
    headers: OTHER_HEADERS,
  });
  assert.equal(resp.statusCode, 403);
  assert.equal((resp.json() as { error: { code: string } }).error.code, 'FORBIDDEN');
  await app.close();
});

test('GET /quizzes returns 404 for an unknown pdf id', async () => {
  const app = await buildApp();
  const resp = await app.inject({
    method: 'GET',
    url: '/api/pdfs/quiz-read-missing-01/quizzes',
    headers: OWNER_HEADERS,
  });
  assert.equal(resp.statusCode, 404);
  await app.close();
});

test('GET /quizzes allows the owner, a reader on a public presentation, and a share-token holder', async () => {
  seedQuizPdf('quiz-read-owner-01', 'private');
  const app = await buildApp();
  try {
    const ownerResp = await app.inject({
      method: 'GET',
      url: '/api/pdfs/quiz-read-owner-01/quizzes',
      headers: OWNER_HEADERS,
    });
    assert.equal(ownerResp.statusCode, 200);

    seedQuizPdf('quiz-read-public-01', 'public');
    const publicResp = await app.inject({
      method: 'GET',
      url: '/api/pdfs/quiz-read-public-01/quizzes',
      headers: OTHER_HEADERS,
    });
    assert.equal(publicResp.statusCode, 200);

    seedQuizPdf('quiz-read-shared-01', 'private');
    seedShareToken('quiz-read-shared-01', 'share-token-quiz-read-01');
    const sharedResp = await app.inject({
      method: 'GET',
      url: '/api/pdfs/quiz-read-shared-01/quizzes?share=share-token-quiz-read-01',
      headers: OTHER_HEADERS,
    });
    assert.equal(sharedResp.statusCode, 200);
  } finally {
    await app.close();
  }
});

test('GET /quizzes/:quizId/attempts rejects a non-owner request on a private presentation', async () => {
  seedQuizPdf('quiz-attempts-read-priv-01', 'private');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-attempts-read-priv-01/quizzes',
      headers: OWNER_HEADERS,
      payload: validQuizPayload(),
    });
    const quizId = (createResp.json() as { id: number }).id;

    const resp = await app.inject({
      method: 'GET',
      url: `/api/pdfs/quiz-attempts-read-priv-01/quizzes/${quizId}/attempts`,
      headers: OTHER_HEADERS,
    });
    assert.equal(resp.statusCode, 403);
    assert.equal((resp.json() as { error: { code: string } }).error.code, 'FORBIDDEN');
  } finally {
    await app.close();
  }
});

test('GET /quizzes/:quizId/attempts allows the owner to read student attempt records', async () => {
  // public (not private): the attempt below is submitted by OTHER_HEADERS, which now requires
  // at least read access to the presentation, matching real classroom usage where students
  // access a publicly shared quiz rather than the owner's own private session.
  seedQuizPdf('quiz-attempts-read-owner-01', 'public');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-attempts-read-owner-01/quizzes',
      headers: OWNER_HEADERS,
      payload: validQuizPayload(),
    });
    const quizId = (createResp.json() as { id: number }).id;

    await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-attempts-read-owner-01/quizzes/${quizId}/attempts`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-attempts-read-owner-01', session_id: 'session-attempts-read-owner-01', answers: { q1: [1] } },
    });

    const resp = await app.inject({
      method: 'GET',
      url: `/api/pdfs/quiz-attempts-read-owner-01/quizzes/${quizId}/attempts`,
      headers: OWNER_HEADERS,
    });
    assert.equal(resp.statusCode, 200);
    const body = resp.json() as { sessions: Array<{ session_id: string }> };
    assert.equal(body.sessions.length, 1);
    assert.equal(body.sessions[0]?.session_id, 'session-attempts-read-owner-01');
  } finally {
    await app.close();
  }
});

test('GET /quizzes/:quizId/attempts returns 404 for an unknown pdf id', async () => {
  const app = await buildApp();
  const resp = await app.inject({
    method: 'GET',
    url: '/api/pdfs/quiz-attempts-missing-pdf-01/quizzes/1/attempts',
    headers: OWNER_HEADERS,
  });
  assert.equal(resp.statusCode, 404);
  await app.close();
});

test('POST /quizzes/:quizId/attempts ignores a client-claimed score and recomputes it from the answer key', async () => {
  seedQuizPdf('quiz-score-trust-01', 'public');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-score-trust-01/quizzes',
      headers: OWNER_HEADERS,
      payload: validQuizPayload(), // single question, correct answer is index 1, no custom score => worth 100
    });
    const quizId = (createResp.json() as { id: number }).id;

    const correctButClaimsZero = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-score-trust-01/quizzes/${quizId}/attempts`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-correct', session_id: 'session-correct', answers: { q1: [1] }, score: 0 },
    });
    assert.equal(correctButClaimsZero.statusCode, 201);
    assert.equal((correctButClaimsZero.json() as { score: number }).score, 100);

    const wrongButClaimsFull = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-score-trust-01/quizzes/${quizId}/attempts`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-wrong', session_id: 'session-wrong', answers: { q1: [0] }, score: 1000 },
    });
    assert.equal(wrongButClaimsFull.statusCode, 201);
    assert.equal((wrongButClaimsFull.json() as { score: number }).score, 0);

    const dbRow = db.prepare(`SELECT score FROM quiz_attempts WHERE client_id = ?`).get('client-wrong') as { score: number };
    assert.equal(dbRow.score, 0);
  } finally {
    await app.close();
  }
});

test('POST /quizzes/:quizId/attempts computes per-option partial credit for a multiple-choice question server-side', async () => {
  seedQuizPdf('quiz-score-partial-01', 'public');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-score-partial-01/quizzes',
      headers: OWNER_HEADERS,
      payload: {
        title: '測驗',
        prompt: '',
        questions: [
          {
            id: 'm1',
            type: 'multiple',
            question: '選出偶數',
            options: [{ text: '1' }, { text: '2' }, { text: '3' }, { text: '4' }],
            answer_indices: [1, 3],
            explanation: '',
            score: 100,
          },
        ],
      },
    });
    const quizId = (createResp.json() as { id: number }).id;

    // Selects only option 1 (correct) but misses option 3 and doesn't over-select: idx0 match, idx1 match, idx2 match, idx3 mismatch => 3/4 * 100 = 75
    const partial = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-score-partial-01/quizzes/${quizId}/attempts`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-partial', session_id: 'session-partial', answers: { m1: [1] }, score: 100 },
    });
    assert.equal(partial.statusCode, 201);
    assert.equal((partial.json() as { score: number }).score, 75);
  } finally {
    await app.close();
  }
});

test('PUT /quizzes/:quizId persists a custom per-question score that GET /quizzes returns unchanged', async () => {
  seedQuizPdf('quiz-score-persist-01', 'public');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-score-persist-01/quizzes',
      headers: OWNER_HEADERS,
      payload: {
        title: '測驗',
        prompt: '',
        questions: [
          { id: 'q1', type: 'single', question: 'Q1', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 30 },
          { id: 'q2', type: 'single', question: 'Q2', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
        ],
      },
    });
    assert.equal(createResp.statusCode, 201);
    const created = createResp.json() as { id: number; questions: Array<{ id: string; score: number | null }> };
    assert.equal(created.questions.find((q) => q.id === 'q1')?.score, 30);

    const getResp = await app.inject({
      method: 'GET',
      url: '/api/pdfs/quiz-score-persist-01/quizzes',
      headers: OWNER_HEADERS,
    });
    const body = getResp.json() as { quizzes: Array<{ id: number; questions: Array<{ id: string; score: number | null }> }> };
    const quiz = body.quizzes.find((q) => q.id === created.id);
    assert.equal(quiz?.questions.find((q) => q.id === 'q1')?.score, 30);
    assert.equal(quiz?.questions.find((q) => q.id === 'q2')?.score ?? null, null);
  } finally {
    await app.close();
  }
});

// 每題都有分數時滿分就是加總、可以超過 100（從試卷 PDF 依原配分匯入，2026-11-16）；只有部分題目
// 有分數時，其餘題目平分剩下的 100 分，這時加總仍不能超過 100。
test('POST /quizzes rejects explicit scores above 100 when some questions are left to share the 100-point pool', async () => {
  seedQuizPdf('quiz-score-cap-create-01', 'public');
  const app = await buildApp();
  try {
    const resp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-score-cap-create-01/quizzes',
      headers: OWNER_HEADERS,
      payload: {
        title: '測驗',
        prompt: '',
        questions: [
          { id: 'q1', type: 'single', question: 'Q1', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 80 },
          { id: 'q2', type: 'single', question: 'Q2', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 80 },
          { id: 'q3', type: 'single', question: 'Q3', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
        ],
      },
    });
    assert.equal(resp.statusCode, 400);
    assert.equal((resp.json() as { error: { code: string } }).error.code, 'INVALID_REQUEST');
    const count = db.prepare(`SELECT COUNT(*) AS n FROM quiz_sets WHERE pdf_id = ?`).get('quiz-score-cap-create-01') as { n: number };
    assert.equal(count.n, 0, 'rejected quiz must not be persisted');
  } finally {
    await app.close();
  }
});

test('PUT /quizzes/:quizId rejects explicit scores above 100 on a partly scored quiz and leaves the stored quiz unchanged', async () => {
  seedQuizPdf('quiz-score-cap-update-01', 'public');
  const app = await buildApp();
  try {
    const createResp = await app.inject({
      method: 'POST',
      url: '/api/pdfs/quiz-score-cap-update-01/quizzes',
      headers: OWNER_HEADERS,
      payload: validQuizPayload(),
    });
    const quizId = (createResp.json() as { id: number }).id;

    const updateResp = await app.inject({
      method: 'PUT',
      url: `/api/pdfs/quiz-score-cap-update-01/quizzes/${quizId}`,
      headers: OWNER_HEADERS,
      payload: {
        title: '測驗',
        prompt: '',
        questions: [
          { id: 'q1', type: 'single', question: 'Q1', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 60 },
          { id: 'q2', type: 'single', question: 'Q2', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 60 },
          { id: 'q3', type: 'single', question: 'Q3', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
        ],
      },
    });
    assert.equal(updateResp.statusCode, 400);

    const row = db.prepare(`SELECT questions_json FROM quiz_sets WHERE id = ?`).get(quizId) as { questions_json: string };
    const storedQuestions = JSON.parse(row.questions_json) as Array<{ id: string }>;
    assert.equal(storedQuestions.length, 1, 'original single-question quiz must remain untouched');
    assert.equal(storedQuestions[0]?.id, 'q1');
  } finally {
    await app.close();
  }
});

test('POST /quizzes/:quizId/copy-to/:targetId copies quiz to target PDF (201), 403 without target edit rights, 404 for unknown quiz', async () => {
  seedQuizPdf('quiz-copy-src-01', 'public');
  seedQuizPdf('quiz-copy-dst-01', 'public');
  const t = nowIso();
  const insertResult = db
    .prepare(`INSERT INTO quiz_sets (pdf_id, title, prompt, questions_json, time_limit_seconds, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)`)
    .run('quiz-copy-src-01', '複製測驗', '', JSON.stringify([{ id: 'q1', type: 'single', question: 'Q?', options: [{ text: 'A' }], answer_indices: [0], explanation: '', score: 100 }]), t, t);
  const quizId = insertResult.lastInsertRowid as number;

  const app = await buildApp();
  try {
    // copy-to takes no request body; send cookie only. The shared *_HEADERS set
    // content-type: application/json, which makes Fastify reject the empty body
    // with 400 — the frontend's copyQuizSetTo() sends no content-type either.
    const ok = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-copy-src-01/quizzes/${quizId}/copy-to/quiz-copy-dst-01`,
      headers: { cookie: OWNER_HEADERS.cookie },
    });
    assert.equal(ok.statusCode, 201);
    const body = ok.json() as { pdf_id: string; title: string };
    assert.equal(body.pdf_id, 'quiz-copy-dst-01');
    assert.equal(body.title, '複製測驗');

    const forbidden = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-copy-src-01/quizzes/${quizId}/copy-to/quiz-copy-dst-01`,
      headers: { cookie: OTHER_HEADERS.cookie },
    });
    assert.equal(forbidden.statusCode, 403);

    const notFound = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-copy-src-01/quizzes/99999/copy-to/quiz-copy-dst-01`,
      headers: { cookie: OWNER_HEADERS.cookie },
    });
    assert.equal(notFound.statusCode, 404);
  } finally {
    await app.close();
  }
});

test('POST /quizzes/:quizId/attempts never awards more than the full mark even if a stored quiz predates the score-sum cap', async () => {
  // A quiz_sets row can carry per-question scores summing above 100 if it was written before the
  // SaveQuizBodySchema sum validation existed (or edited directly in the database). Bypass the
  // (now-enforced) POST/PUT validation by inserting the row directly to simulate that legacy state,
  // then confirm computeAttemptScore() still clamps the awarded total to 100.
  seedQuizPdf('quiz-score-cap-legacy-01', 'public');
  const t = nowIso();
  const legacyQuestions = [
    { id: 'q1', type: 'single', question: 'Q1', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 80 },
    { id: 'q2', type: 'single', question: 'Q2', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '', score: 80 },
    // Left unscored, so the full mark is the 100-point pool (not the 160 the two scores add up to).
    { id: 'q3', type: 'single', question: 'Q3', options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0], explanation: '' },
  ];
  const insertResult = db
    .prepare(`INSERT INTO quiz_sets (pdf_id, title, prompt, questions_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run('quiz-score-cap-legacy-01', '測驗', '', JSON.stringify(legacyQuestions), t, t);
  const quizId = insertResult.lastInsertRowid as number;

  const app = await buildApp();
  try {
    const attemptResp = await app.inject({
      method: 'POST',
      url: `/api/pdfs/quiz-score-cap-legacy-01/quizzes/${quizId}/attempts`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-legacy-allcorrect', session_id: 'session-legacy', answers: { q1: [0], q2: [0], q3: [0] } },
    });
    assert.equal(attemptResp.statusCode, 201);
    assert.equal((attemptResp.json() as { score: number }).score, 100, 'awarded score must be clamped to the 100-point total');
  } finally {
    await app.close();
  }
});

test('GET /quizzes hides non-public quizzes from read-only users but shows them to the owner', async () => {
  seedQuizPdf('quiz-public-vis-01', 'public');
  const app = await buildApp();
  try {
    const pubResp = await app.inject({ method: 'POST', url: '/api/pdfs/quiz-public-vis-01/quizzes', headers: OWNER_HEADERS, payload: { ...validQuizPayload(), title: '公開測驗', is_public: true } });
    assert.equal(pubResp.statusCode, 201);
    const publicId = (pubResp.json() as { id: number }).id;
    const privResp = await app.inject({ method: 'POST', url: '/api/pdfs/quiz-public-vis-01/quizzes', headers: OWNER_HEADERS, payload: { ...validQuizPayload(), title: '備課測驗' } });
    assert.equal(privResp.statusCode, 201);
    const privateId = (privResp.json() as { id: number }).id;

    // 唯讀使用者只看得到 public 的那一份。
    const readOnly = await app.inject({ method: 'GET', url: '/api/pdfs/quiz-public-vis-01/quizzes', headers: OTHER_HEADERS });
    const roIds = (readOnly.json() as { quizzes: Array<{ id: number }> }).quizzes.map((q) => q.id);
    assert.deepEqual(roIds, [publicId], 'read-only user should only see the public quiz');

    // 老師看得到全部。
    const owner = await app.inject({ method: 'GET', url: '/api/pdfs/quiz-public-vis-01/quizzes', headers: OWNER_HEADERS });
    const ownerIds = (owner.json() as { quizzes: Array<{ id: number }> }).quizzes.map((q) => q.id).sort((a, b) => a - b);
    assert.deepEqual(ownerIds, [publicId, privateId].sort((a, b) => a - b), 'owner should see both quizzes');
  } finally {
    db.prepare('DELETE FROM quiz_sets WHERE pdf_id = ?').run('quiz-public-vis-01');
    db.prepare('DELETE FROM pdfs WHERE id = ?').run('quiz-public-vis-01');
    await app.close();
  }
});

test('GET /quizzes keeps showing the running non-public quiz after the teacher left past the master lease', async () => {
  // 老師開始測驗後關掉分頁（不會送 /sync/leave），超過 10 分鐘沒有輪詢：記憶體中的租約也過期了，但測驗
  // 仍在進行。學生切回分頁、重整、重開或晚到時重抓清單，題目不能消失（e2e/specs/quiz-teacher-away.spec.ts）。
  const pdfId = 'quiz-teacher-away-01';
  seedQuizPdf(pdfId, 'public');
  db.prepare('DELETE FROM pdf_sync_sessions WHERE pdf_id = ?').run(pdfId);
  const app = await buildApp();
  try {
    const created = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes`, headers: OWNER_HEADERS, payload: { ...validQuizPayload(), title: '備課測驗' } });
    const quizId = (created.json() as { id: number }).id;
    await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/join`, headers: OWNER_HEADERS, payload: { client_id: 'master-away' } });
    const push = (extra: Record<string, unknown>) => app.inject({
      method: 'POST', url: `/api/pdfs/${pdfId}/sync/state`, headers: OWNER_HEADERS,
      payload: { client_id: 'master-away', page_number: 1, is_playing: false, current_time: 0, ...extra },
    });
    assert.equal((await push({ quiz_mode: true, active_quiz_id: quizId, quiz_session_reset: true })).statusCode, 200);
    const studentIds = async () => ((await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes`, headers: OTHER_HEADERS })).json() as { quizzes: Array<{ id: number }> }).quizzes.map((q) => q.id);

    const session = __getSyncSessionForTest(pdfId);
    assert.ok(session);
    session.masterExpiresAt = Date.now() - 60_000;
    db.prepare(`UPDATE pdf_sync_sessions SET master_expires_at = ? WHERE pdf_id = ?`).run(new Date(Date.now() - 60_000).toISOString(), pdfId);
    assert.deepEqual(await studentIds(), [quizId], 'the running quiz stays visible after the master lease expired');

    // 老師回來、結束測驗後，不公開的測驗才對學生隱藏。
    assert.equal((await push({ quiz_mode: false, active_quiz_id: null })).statusCode, 200);
    assert.deepEqual(await studentIds(), [], 'hidden once the teacher ends the quiz');
  } finally {
    db.prepare('DELETE FROM pdf_sync_sessions WHERE pdf_id = ?').run(pdfId);
    db.prepare('DELETE FROM quiz_sets WHERE pdf_id = ?').run(pdfId);
    db.prepare('DELETE FROM pdfs WHERE id = ?').run(pdfId);
    await app.close();
  }
});

test('GET /quizzes keeps showing the running non-public quiz to students while the master only polls (stale DB lease)', async () => {
  // 回報（2026-10-21，`_X77oTTrEG` 測驗 33）：老師開始測驗後沒換頁，靠輪詢 GET /sync/state 續租只更新記憶體，
  // 資料庫的 master_expires_at 十分鐘後就過期；學生重新抓清單時作答中的測驗消失、被踢出作答畫面。
  const pdfId = 'quiz-live-lease-01';
  seedQuizPdf(pdfId, 'public');
  db.prepare('DELETE FROM pdf_sync_sessions WHERE pdf_id = ?').run(pdfId);
  const app = await buildApp();
  try {
    const created = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/quizzes`, headers: OWNER_HEADERS, payload: { ...validQuizPayload(), title: '備課測驗' } });
    const quizId = (created.json() as { id: number }).id;
    const join = await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/join`, headers: OWNER_HEADERS, payload: { client_id: 'master-1' } });
    assert.equal(join.statusCode, 200);
    const start = await app.inject({
      method: 'POST', url: `/api/pdfs/${pdfId}/sync/state`, headers: OWNER_HEADERS,
      payload: { client_id: 'master-1', page_number: 1, is_playing: false, current_time: 0, quiz_mode: true, active_quiz_id: quizId, quiz_session_reset: true },
    });
    assert.equal(start.statusCode, 200);
    const studentIds = async () => ((await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/quizzes`, headers: OTHER_HEADERS })).json() as { quizzes: Array<{ id: number }> }).quizzes.map((q) => q.id);
    assert.deepEqual(await studentIds(), [quizId], 'the running quiz is visible to students');

    // 十分鐘後：資料庫的租約已過期，但 master 一直在輪詢（記憶體中的租約仍有效）。
    db.prepare(`UPDATE pdf_sync_sessions SET master_expires_at = ? WHERE pdf_id = ?`).run(new Date(Date.now() - 60_000).toISOString(), pdfId);
    const poll = await app.inject({ method: 'GET', url: `/api/pdfs/${pdfId}/sync/state?client_id=master-1`, headers: OWNER_HEADERS });
    assert.equal(poll.statusCode, 200);
    assert.deepEqual(await studentIds(), [quizId], 'still visible while the master is alive in memory');

    // master 真的離開後，不公開的測驗才對學生隱藏。
    await app.inject({ method: 'POST', url: `/api/pdfs/${pdfId}/sync/leave`, headers: OWNER_HEADERS, payload: { client_id: 'master-1' } });
    assert.deepEqual(await studentIds(), [], 'hidden again once the master has left');
  } finally {
    db.prepare('DELETE FROM pdf_sync_sessions WHERE pdf_id = ?').run(pdfId);
    db.prepare('DELETE FROM quiz_sets WHERE pdf_id = ?').run(pdfId);
    db.prepare('DELETE FROM pdfs WHERE id = ?').run(pdfId);
    await app.close();
  }
});
