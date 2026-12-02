import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APIError } from 'openai';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { config } from '../src/config';
import { getAccountSettingsLocation, setSystemAuthSettings } from '../src/services/aiSettings';
import { upsertAccountProfile } from '../src/services/accountProfiles';
import { setOpenAIClientForTest } from '../src/services/openai';
import { pagesDir, pageScriptPath } from '../src/services/storage';

setSystemAuthSettings({ googleAuthEnabled: false });

function testSessionCookie(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

const OWNER = 'owner-tutorquiz';
const OWNER_HEADERS = { cookie: `makeslide_session=${encodeURIComponent(testSessionCookie(OWNER))}` };
const OTHER_HEADERS = { cookie: `makeslide_session=${encodeURIComponent(testSessionCookie('other-tutorquiz'))}` };
const CLIENT_ID = 'client-tq-1';

function nowIso() { return new Date().toISOString(); }

/** 建立一份有兩頁逐字稿的簡報——出題會讀整份逐字稿，沒有內容的簡報會被擋在 NO_CONTENT。 */
function seedPdf(id: string, opts: { ownerSub?: string; visibility?: string; withScripts?: boolean } = {}): void {
  const t = nowIso();
  cleanup(id);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,owner_sub,visibility,created_at,updated_at)
     VALUES (?,?,?,'ready',2,?,?,?,?)`,
  ).run(id, `PDF ${id}`, `${id}.pdf`, opts.ownerSub ?? OWNER, opts.visibility ?? 'private', t, t);
  for (const n of [1, 2]) {
    const uid = `uid-tq-${id}-${n}`;
    db.prepare(
      `INSERT INTO pages (pdf_id,page_number,page_uid,status,script_path,text_path,created_at,updated_at)
       VALUES (?,?,?,'audio_ready',NULL,NULL,?,?)`,
    ).run(id, n, uid, t, t);
    if (opts.withScripts !== false) {
      fs.mkdirSync(pagesDir(id), { recursive: true });
      fs.writeFileSync(pageScriptPath(id, uid), `第 ${n} 頁的逐字稿：遞迴函式一定要有終止條件，否則會無限展開。`, 'utf8');
    }
  }
}

function cleanup(id: string): void {
  db.prepare(`DELETE FROM tutor_quiz_topics WHERE pdf_id = ?`).run(id);
  const sessions = db.prepare(`SELECT id FROM tutor_quiz_sessions WHERE pdf_id = ?`).all(id) as Array<{ id: number }>;
  for (const s of sessions) {
    db.prepare(`DELETE FROM tutor_quiz_questions WHERE session_id = ?`).run(s.id);
    db.prepare(`DELETE FROM tutor_quiz_assessments WHERE session_id = ?`).run(s.id);
  }
  db.prepare(`DELETE FROM tutor_quiz_sessions WHERE pdf_id = ?`).run(id);
  db.prepare(`DELETE FROM pages WHERE pdf_id = ?`).run(id);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(id);
  try { fs.rmSync(path.dirname(pagesDir(id)), { recursive: true, force: true }); } catch { /* best effort */ }
}

/** 每次呼叫依序回傳題目；評估請求（含 summary 欄位要求）另外回評語 JSON。 */
function mockLlm(): { questionCalls: string[] } {
  const questionCalls: string[] = [];
  let n = 0;
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          const system = params.messages.find((m) => m.role === 'system')?.content ?? '';
          const user = params.messages.find((m) => m.role === 'user')?.content ?? '';
          const isAssessment = system.includes('weak_topics');
          const content = isAssessment
            ? JSON.stringify({ summary: '你對遞迴的基本觀念已經掌握，下一步練習終止條件的邊界情形。', weak_topics: ['終止條件'] })
            : (() => {
                n += 1;
                questionCalls.push(user);
                return JSON.stringify({
                  question: `第 ${n} 題：關於遞迴，下列何者正確？`,
                  options: ['選項A', '選項B', '選項C', '選項D'],
                  correct_index: 0,
                  explanation: '因為遞迴需要終止條件。',
                  page_number: 1,
                });
              })();
          return {
            choices: [{ message: { content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 20, completion_tokens: 60, total_tokens: 80 },
          };
        },
      },
    },
  } as never);
  return { questionCalls };
}

interface QuestionResponse {
  question: { seq: number; level: number; question: string; options: string[]; page_number: number | null };
}

interface AnswerResponse {
  correct: boolean;
  correct_index: number;
  explanation: string;
  level: number;
  next_level: number;
  answered_count: number;
  until_assessment: number;
  assessment: { through_seq: number; level_estimate: number; correct_count: number; summary: string; weak_topics: string[]; trend: string } | null;
}

async function startSession(app: Awaited<ReturnType<typeof buildApp>>, id: string, topics: string[] = []): Promise<number> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${id}/tutor-quiz/session`,
    headers: OWNER_HEADERS,
    payload: { client_id: CLIENT_ID, topics },
  });
  assert.equal(res.statusCode, 200, `start session failed: ${res.body.slice(0, 200)}`);
  return (res.json() as { session: { id: number } }).session.id;
}

/**
 * mock 出題一律以「選項A」為正解內容。後端會重排選項（修正模型偏好把正解放第一個的問題），
 * 所以測試不能寫死索引 0，要用內容去找它現在在哪一格。
 */
const CORRECT_OPTION_TEXT = '選項A';

/** 出一題並作答；`correct` 決定要不要選中正解。 */
async function answerOne(
  app: Awaited<ReturnType<typeof buildApp>>,
  id: string,
  sid: number,
  correct: boolean,
): Promise<{ asked: QuestionResponse['question']; result: AnswerResponse }> {
  const next = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
    headers: OWNER_HEADERS,
    payload: { client_id: CLIENT_ID },
  });
  assert.equal(next.statusCode, 200, `next failed: ${next.body.slice(0, 200)}`);
  const asked = (next.json() as QuestionResponse).question;

  const correctIdx = asked.options.indexOf(CORRECT_OPTION_TEXT);
  assert.ok(correctIdx >= 0, `mock 的正解內容應該還在選項裡：${asked.options.join('/')}`);
  const answerIndex = correct ? correctIdx : (correctIdx + 1) % asked.options.length;
  const answer = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
    headers: OWNER_HEADERS,
    payload: { client_id: CLIENT_ID, seq: asked.seq, answer_index: answerIndex },
  });
  assert.equal(answer.statusCode, 200, `answer failed: ${answer.body.slice(0, 200)}`);
  return { asked, result: answer.json() as AnswerResponse };
}

/** 主題抽取用的 mock；回傳含重複與過長項目，順帶驗證後端有整理過才存。 */
function mockTopicsLlm(): { calls: number } {
  const state = { calls: 0 };
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async () => {
          state.calls += 1;
          return {
            choices: [{
              message: { content: JSON.stringify({ topics: ['遞迴的終止條件', '遞迴的終止條件 ', '尾遞迴最佳化', '  '] }) },
              finish_reason: 'stop',
            }],
            usage: { prompt_tokens: 30, completion_tokens: 40, total_tokens: 70 },
          };
        },
      },
    },
  } as never);
  return state;
}

test('第一次取主題時就地產生並存下來，之後直接回快取不再打 LLM', async () => {
  const id = `tq-topics-${Date.now()}`;
  seedPdf(id);
  const llm = mockTopicsLlm();
  const app = await buildApp();
  try {
    const first = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics`, headers: OWNER_HEADERS });
    assert.equal(first.statusCode, 200);
    const firstBody = first.json() as { topics: Array<{ topic: string }>; generated: boolean };
    assert.equal(firstBody.generated, true);
    assert.deepEqual(firstBody.topics.map((t) => t.topic), ['遞迴的終止條件', '尾遞迴最佳化'], '重複與空白項目應已整理掉');
    assert.equal(llm.calls, 1);

    const second = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics`, headers: OWNER_HEADERS });
    const secondBody = second.json() as { topics: Array<{ topic: string }>; generated: boolean };
    assert.deepEqual(secondBody.topics, firstBody.topics);
    assert.equal(secondBody.generated, false);
    assert.equal(llm.calls, 1, '第二次取主題不該再打 LLM');

    const stored = db.prepare(`SELECT COUNT(*) AS c FROM tutor_quiz_topics WHERE pdf_id = ?`).get(id) as { c: number };
    assert.equal(stored.c, 2);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('主題清單附上這位使用者的作答成績，供依分數上色', async () => {
  const id = `tq-topic-stats-${Date.now()}`;
  seedPdf(id);
  // 出題時回報主題（第一題答對、第二題答錯），主題清單抽取則另外回主題陣列
  let asked = 0;
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          const system = params.messages.find((m) => m.role === 'system')?.content ?? '';
          let content: string;
          if (system.includes('主題清單')) {
            content = JSON.stringify({ topics: ['遞迴的終止條件', '尾遞迴最佳化'] });
          } else {
            asked += 1;
            content = JSON.stringify({
              question: `第 ${asked} 題`,
              options: ['選項A', '選項B', '選項C', '選項D'],
              correct_index: 0,
              explanation: '說明',
              page_number: 1,
              topic: '遞迴的終止條件',
            });
          }
          return {
            choices: [{ message: { content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
          };
        },
      },
    },
  } as never);
  const app = await buildApp();
  try {
    // 先產生主題清單（出題時要拿它當可選主題）
    await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics?client_id=${CLIENT_ID}`, headers: OWNER_HEADERS });

    const sid = await startSession(app, id, ['遞迴的終止條件']);
    await answerOne(app, id, sid, true);
    await answerOne(app, id, sid, false);

    const res = await app.inject({
      method: 'GET',
      url: `/api/pdfs/${id}/tutor-quiz/topics?client_id=${encodeURIComponent(CLIENT_ID)}`,
      headers: OWNER_HEADERS,
    });
    const body = res.json() as { topics: Array<{ topic: string; answered: number; correct: number }> };
    const practised = body.topics.find((t) => t.topic === '遞迴的終止條件');
    assert.deepEqual(practised, { topic: '遞迴的終止條件', answered: 2, correct: 1 });
    // 沒練過的主題要回 0 而不是消失，前端才知道它是「未測驗」而不是「零分」
    const untouched = body.topics.find((t) => t.topic === '尾遞迴最佳化');
    assert.deepEqual(untouched, { topic: '尾遞迴最佳化', answered: 0, correct: 0 });
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('模型回報的主題對不上清單時不歸因，統計不會冒出自創主題', async () => {
  const id = `tq-topic-unknown-${Date.now()}`;
  seedPdf(id);
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          const system = params.messages.find((m) => m.role === 'system')?.content ?? '';
          const content = system.includes('主題清單')
            ? JSON.stringify({ topics: ['遞迴的終止條件'] })
            : JSON.stringify({
                question: '題目',
                options: ['選項A', '選項B', '選項C', '選項D'],
                correct_index: 0,
                explanation: '說明',
                page_number: 1,
                topic: '模型自己發明的主題',
              });
          return {
            choices: [{ message: { content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
          };
        },
      },
    },
  } as never);
  const app = await buildApp();
  try {
    await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics?client_id=${CLIENT_ID}`, headers: OWNER_HEADERS });
    const sid = await startSession(app, id, ['遞迴的終止條件']);
    await answerOne(app, id, sid, true);

    const res = await app.inject({
      method: 'GET',
      url: `/api/pdfs/${id}/tutor-quiz/topics?client_id=${encodeURIComponent(CLIENT_ID)}`,
      headers: OWNER_HEADERS,
    });
    const body = res.json() as { topics: Array<{ topic: string; answered: number }> };
    assert.equal(body.topics.length, 1);
    assert.equal(body.topics[0].answered, 0, '對不上的題目不該被算到任何主題頭上');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('別人的作答不會算進我的主題成績', async () => {
  const id = `tq-topic-other-${Date.now()}`;
  seedPdf(id, { visibility: 'public' });
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          const system = params.messages.find((m) => m.role === 'system')?.content ?? '';
          const content = system.includes('主題清單')
            ? JSON.stringify({ topics: ['遞迴的終止條件'] })
            : JSON.stringify({
                question: '題目',
                options: ['選項A', '選項B', '選項C', '選項D'],
                correct_index: 0,
                explanation: '說明',
                page_number: 1,
                topic: '遞迴的終止條件',
              });
          return {
            choices: [{ message: { content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
          };
        },
      },
    },
  } as never);
  const app = await buildApp();
  try {
    await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics?client_id=${CLIENT_ID}`, headers: OWNER_HEADERS });
    const sid = await startSession(app, id, ['遞迴的終止條件']);
    await answerOne(app, id, sid, true);

    const res = await app.inject({
      method: 'GET',
      url: `/api/pdfs/${id}/tutor-quiz/topics?client_id=someone-else`,
      headers: OTHER_HEADERS,
    });
    const body = res.json() as { topics: Array<{ topic: string; answered: number }> };
    assert.equal(body.topics[0].answered, 0);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('refresh=1 重新分析主題並覆寫舊清單（簡報改寫後用）', async () => {
  const id = `tq-topics-refresh-${Date.now()}`;
  seedPdf(id);
  const llm = mockTopicsLlm();
  const app = await buildApp();
  try {
    await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics`, headers: OWNER_HEADERS });
    const res = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics?refresh=1`, headers: OWNER_HEADERS });
    assert.equal(res.statusCode, 200);
    assert.equal((res.json() as { generated: boolean }).generated, true);
    assert.equal(llm.calls, 2);
    // 覆寫而不是累加：重跑後仍是兩筆，不會變成四筆
    const stored = db.prepare(`SELECT COUNT(*) AS c FROM tutor_quiz_topics WHERE pdf_id = ?`).get(id) as { c: number };
    assert.equal(stored.c, 2);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('主題抽取失敗時回空清單而不是擋住練習', async () => {
  const id = `tq-topics-fail-${Date.now()}`;
  seedPdf(id);
  setOpenAIClientForTest({
    chat: { completions: { create: async () => { throw new Error('topics upstream is down'); } } },
  } as never);
  const app = await buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics`, headers: OWNER_HEADERS });
    assert.equal(res.statusCode, 200, '抽不出主題不該是錯誤——使用者仍可自己輸入主題');
    assert.deepEqual((res.json() as { topics: unknown[] }).topics, []);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('沒有讀取權限的人拿不到主題清單', async () => {
  const id = `tq-topics-403-${Date.now()}`;
  seedPdf(id, { visibility: 'private' });
  const app = await buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics`, headers: OTHER_HEADERS });
    assert.equal(res.statusCode, 403);
  } finally {
    cleanup(id);
    await app.close();
  }
});

test('出題不外洩正解，作答後才回傳 correct_index 與解說', async () => {
  const id = `tq-secret-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const next = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID },
    });
    assert.equal(next.statusCode, 200);
    const raw = next.body;
    assert.ok(!raw.includes('correct_index'), '未作答的題目不得帶出 correct_index');
    assert.ok(!raw.includes('因為遞迴需要終止條件'), '未作答的題目不得帶出解說');

    const asked = (next.json() as QuestionResponse).question;
    const correctIdx = asked.options.indexOf(CORRECT_OPTION_TEXT);
    const answered = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID, seq: asked.seq, answer_index: correctIdx },
    });
    const body = answered.json() as AnswerResponse;
    assert.equal(body.correct, true);
    assert.equal(body.correct_index, correctIdx);
    assert.equal(body.explanation, '因為遞迴需要終止條件。');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('選項重排後，判分仍以使用者看到的順序為準（選到正解內容就算對）', async () => {
  const id = `tq-shuffle-${Date.now()}`;
  seedPdf(id);
  // 模型一律把正解放在第一個（真實世界的偏差），重排後正解會落在別的位置
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                question: '哪一個是正解？',
                options: ['這是正解', '錯誤選項一', '錯誤選項二', '錯誤選項三'],
                correct_index: 0,
                explanation: '說明',
                page_number: 1,
              }),
            },
            finish_reason: 'stop',
          }],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }),
      },
    },
  } as never);
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const next = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID },
    });
    const asked = (next.json() as QuestionResponse).question;
    const shownIndex = asked.options.indexOf('這是正解');
    assert.ok(shownIndex >= 0, '正解的內容必須仍在選項中');

    const answer = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID, seq: asked.seq, answer_index: shownIndex },
    });
    const body = answer.json() as AnswerResponse;
    assert.equal(body.correct, true, '選到「這是正解」就該判對——回傳的選項順序與後端存的正解必須一致');
    assert.equal(body.correct_index, shownIndex);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('連續出題時正解不會固定落在同一個位置', async () => {
  const id = `tq-shuffle-spread-${Date.now()}`;
  seedPdf(id);
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          const system = params.messages.find((m) => m.role === 'system')?.content ?? '';
          const content = system.includes('weak_topics')
            ? JSON.stringify({ summary: '評語', weak_topics: [] })
            : JSON.stringify({
                question: '題目',
                options: ['正解', '錯一', '錯二', '錯三'],
                correct_index: 0,
                explanation: '說明',
                page_number: 1,
              });
          return {
            choices: [{ message: { content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
          };
        },
      },
    },
  } as never);
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const positions = new Set<number>();
    for (let i = 0; i < 20; i += 1) {
      const next = await app.inject({
        method: 'POST',
        url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
        headers: OWNER_HEADERS,
        payload: { client_id: CLIENT_ID },
      });
      const asked = (next.json() as QuestionResponse).question;
      positions.add(asked.options.indexOf('正解'));
      await app.inject({
        method: 'POST',
        url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
        headers: OWNER_HEADERS,
        payload: { client_id: CLIENT_ID, seq: asked.seq, answer_index: 0 },
      });
    }
    // 模型每一題都把正解放在第一個；20 題後若仍只出現一個位置，就是重排沒有生效
    assert.ok(positions.size >= 3, `正解應散落在不同位置，實得 ${[...positions].join(',')}`);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('答對升一級、答錯降一級，並反映在下一題的難度上', async () => {
  const id = `tq-ladder-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const first = await answerOne(app, id, sid, true);
    assert.equal(first.asked.level, 2, '起始難度為 L2');
    assert.equal(first.result.next_level, 3);

    const second = await answerOne(app, id, sid, false);
    assert.equal(second.asked.level, 3, '答對後下一題應升到 L3');
    assert.equal(second.result.next_level, 2);

    const third = await answerOne(app, id, sid, true);
    assert.equal(third.asked.level, 2, '答錯後下一題應降回 L2');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('連續答錯會停在 L1 而不是掉到 L0', async () => {
  const id = `tq-floor-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    for (let i = 0; i < 4; i += 1) await answerOne(app, id, sid, false);
    const last = await answerOne(app, id, sid, false);
    assert.equal(last.asked.level, 1);
    assert.equal(last.result.next_level, 1);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('答滿十題產生難度評估，第十一題不再產生', async () => {
  const id = `tq-assess-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    let tenth: AnswerResponse | null = null;
    for (let i = 0; i < 10; i += 1) {
      // 對錯交錯，讓落點落在中間而不是貼著上下界
      const { result } = await answerOne(app, id, sid, i % 2 === 0);
      if (i < 9) assert.equal(result.assessment, null, `第 ${i + 1} 題不應產生評估`);
      tenth = result;
    }
    assert.ok(tenth?.assessment, '第 10 題應產生評估');
    assert.equal(tenth.assessment.through_seq, 10);
    assert.equal(tenth.assessment.correct_count, 5);
    assert.equal(tenth.assessment.trend, 'first');
    assert.ok(tenth.assessment.level_estimate >= 1 && tenth.assessment.level_estimate <= 5);
    assert.ok(tenth.assessment.summary.length > 0, '評語應由 AI 產生');
    assert.deepEqual(tenth.assessment.weak_topics, ['終止條件']);
    assert.equal(tenth.answered_count, 10);

    const eleventh = await answerOne(app, id, sid, true);
    assert.equal(eleventh.result.assessment, null);
    assert.equal(eleventh.result.until_assessment, 9, '應回報距離下次評估還有 9 題');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('未作答時重複呼叫 next 回同一題，不重複產生題目', async () => {
  const id = `tq-pending-${Date.now()}`;
  seedPdf(id);
  const { questionCalls } = mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const payload = { client_id: CLIENT_ID };
    const a = await app.inject({ method: 'POST', url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`, headers: OWNER_HEADERS, payload });
    const b = await app.inject({ method: 'POST', url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`, headers: OWNER_HEADERS, payload });
    assert.deepEqual((a.json() as QuestionResponse).question, (b.json() as QuestionResponse).question);
    assert.equal(questionCalls.length, 1, '第二次呼叫不應再打 LLM');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('同一題不能重複作答', async () => {
  const id = `tq-double-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const { asked } = await answerOne(app, id, sid, true);
    const again = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID, seq: asked.seq, answer_index: 2 },
    });
    assert.equal(again.statusCode, 409);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('出題會把已出過的題目與主題帶進提示詞', async () => {
  const id = `tq-prompt-${Date.now()}`;
  seedPdf(id);
  const { questionCalls } = mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id, ['遞迴']);
    await answerOne(app, id, sid, false);
    await answerOne(app, id, sid, true);
    assert.equal(questionCalls.length, 2);
    assert.ok(questionCalls[0].includes('主題聚焦'), '第一題就該帶主題');
    assert.ok(questionCalls[1].includes('第 1 題：關於遞迴'), '第二題應列出第一題以避免重複');
    assert.ok(questionCalls[1].includes('最近答錯的題目'), '答錯的題目應餵回模型');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('複選主題：全部主題都進出題提示詞，session 也回傳整組', async () => {
  const id = `tq-multi-topic-${Date.now()}`;
  seedPdf(id);
  const { questionCalls } = mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id, ['遞迴的終止條件', '尾遞迴最佳化']);
    await answerOne(app, id, sid, true);
    assert.ok(questionCalls[0].includes('「遞迴的終止條件」'));
    assert.ok(questionCalls[0].includes('「尾遞迴最佳化」'));

    const res = await app.inject({
      method: 'GET',
      url: `/api/pdfs/${id}/tutor-quiz/session?client_id=${encodeURIComponent(CLIENT_ID)}`,
      headers: OWNER_HEADERS,
    });
    const body = res.json() as { session: { topics: string[] } };
    assert.deepEqual(body.session.topics, ['遞迴的終止條件', '尾遞迴最佳化']);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('送進來的主題會去重與去空白（使用者可自行輸入，不限選單內的）', async () => {
  const id = `tq-topic-normalize-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id, ['遞迴', ' 遞迴 ', '', '  ', '排序']);
    const res = await app.inject({
      method: 'GET',
      url: `/api/pdfs/${id}/tutor-quiz/session?client_id=${encodeURIComponent(CLIENT_ID)}`,
      headers: OWNER_HEADERS,
    });
    const body = res.json() as { session: { id: number; topics: string[] } };
    assert.equal(body.session.id, sid);
    assert.deepEqual(body.session.topics, ['遞迴', '排序']);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('升級前建立的 session（只有單一 topic 欄位）仍讀得到主題', async () => {
  const id = `tq-legacy-topic-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    // 模擬 migration 之前寫入的資料列：topic 有值、topics_json 是空陣列
    const t = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO tutor_quiz_sessions (pdf_id, sub, client_id, topic, topics_json, current_level, asked_count, correct_count, status, created_at, updated_at)
         VALUES (?,?,?,?,'[]',2,0,0,'active',?,?)`,
      )
      .run(id, null, CLIENT_ID, '舊的單一主題', t, t);

    const res = await app.inject({
      method: 'GET',
      url: `/api/pdfs/${id}/tutor-quiz/session?client_id=${encodeURIComponent(CLIENT_ID)}`,
      headers: OWNER_HEADERS,
    });
    const body = res.json() as { session: { id: number; topics: string[] } };
    assert.equal(body.session.id, Number(info.lastInsertRowid));
    assert.deepEqual(body.session.topics, ['舊的單一主題'], '舊資料不該在升級後變成「整份簡報」');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('唯讀（非擁有者）也能在公開簡報上練習', async () => {
  const id = `tq-public-${Date.now()}`;
  seedPdf(id, { visibility: 'public' });
  mockLlm();
  const app = await buildApp();
  try {
    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-other' },
    });
    assert.equal(res.statusCode, 200, '學生（唯讀）必須能開始練習');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('沒有讀取權限的人無法開始練習', async () => {
  const id = `tq-403-${Date.now()}`;
  seedPdf(id, { visibility: 'private' });
  const app = await buildApp();
  try {
    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'client-other' },
    });
    assert.equal(res.statusCode, 403);
  } finally {
    cleanup(id);
    await app.close();
  }
});

test('別人的 session id 猜不到內容（client_id 不符回 404）', async () => {
  const id = `tq-owned-${Date.now()}`;
  seedPdf(id, { visibility: 'public' });
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
      headers: OTHER_HEADERS,
      payload: { client_id: 'someone-else' },
    });
    assert.equal(res.statusCode, 404, '不屬於自己的練習 session 不得存取');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('GET session 還原進行中的練習：已答題目含正解、未答題目不含', async () => {
  const id = `tq-resume-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id, ['遞迴']);
    await answerOne(app, id, sid, true);
    // 再出一題但不作答
    await app.inject({ method: 'POST', url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`, headers: OWNER_HEADERS, payload: { client_id: CLIENT_ID } });

    const res = await app.inject({
      method: 'GET',
      url: `/api/pdfs/${id}/tutor-quiz/session?client_id=${encodeURIComponent(CLIENT_ID)}`,
      headers: OWNER_HEADERS,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json() as {
      session: { id: number; topics: string[]; current_level: number; correct_count: number };
      questions: Array<{ seq: number; options: string[]; correct_index?: number; is_correct?: boolean }>;
    };
    assert.equal(body.session.id, sid);
    assert.deepEqual(body.session.topics, ['遞迴']);
    assert.equal(body.session.current_level, 3);
    assert.equal(body.session.correct_count, 1);
    assert.equal(body.questions.length, 2);
    assert.equal(body.questions[0].is_correct, true);
    assert.equal(
      body.questions[0].options[body.questions[0].correct_index ?? -1],
      CORRECT_OPTION_TEXT,
      '已作答的題目可帶正解（用於還原歷史），且索引要對得上重排後的選項',
    );
    assert.equal(body.questions[1].correct_index, undefined, '未作答的題目仍不得帶正解');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('開始新練習會把先前未結束的練習收掉，不會同時存在兩個進行中', async () => {
  const id = `tq-restart-${Date.now()}`;
  seedPdf(id);
  mockLlm();
  const app = await buildApp();
  try {
    const first = await startSession(app, id);
    const second = await startSession(app, id);
    assert.notEqual(first, second);
    const active = db
      .prepare(`SELECT COUNT(*) AS c FROM tutor_quiz_sessions WHERE pdf_id = ? AND status = 'active'`)
      .get(id) as { c: number };
    assert.equal(active.c, 1);

    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${first}/next`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID },
    });
    assert.equal(res.statusCode, 409, '已結束的練習不能再出題');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('沒有逐字稿的簡報回 409 而不是出一題瞎猜的題目', async () => {
  const id = `tq-empty-${Date.now()}`;
  seedPdf(id, { withScripts: false });
  mockLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID },
    });
    assert.equal(res.statusCode, 409);
    assert.ok(res.body.includes('NO_CONTENT'));
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('AI 評語失敗時仍寫入評估（只是沒有評語），不吃掉作答進度', async () => {
  const id = `tq-assess-fail-${Date.now()}`;
  seedPdf(id);
  let n = 0;
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          const system = params.messages.find((m) => m.role === 'system')?.content ?? '';
          if (system.includes('weak_topics')) throw new Error('assessment upstream is down');
          n += 1;
          return {
            choices: [{
              message: {
                content: JSON.stringify({
                  question: `第 ${n} 題`,
                  options: ['選項A', '選項B', '選項C', '選項D'],
                  correct_index: 0,
                  explanation: '說明',
                  page_number: 2,
                }),
              },
              finish_reason: 'stop',
            }],
            usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
          };
        },
      },
    },
  } as never);
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    let last: AnswerResponse | null = null;
    for (let i = 0; i < 10; i += 1) last = (await answerOne(app, id, sid, true)).result;
    assert.ok(last?.assessment, '評語失敗也要有評估');
    assert.equal(last.assessment.summary, '');
    assert.equal(last.assessment.correct_count, 10);
    // 難度序列 2,3,4,5,5,5,5,5,5,5：前三題還在往上爬，所以落點是 4.4 而不是 5。
    assert.equal(last.assessment.level_estimate, 4.4);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

// ── 使用記錄（擁有者）────────────────────────────────────────────────────────

const STUDENT = 'student-tutorusage';

/** 直接寫入一輪學生的練習：使用記錄要看的是別人的資料，而 startSession 只會以擁有者身分建立。 */
function seedStudentRound(pdfId: string, opts: { sub: string | null; clientId: string; startedAt: string; answers: boolean[] }): number {
  const start = Date.parse(opts.startedAt);
  const iso = (offsetSec: number) => new Date(start + offsetSec * 1000).toISOString();
  const info = db
    .prepare(
      `INSERT INTO tutor_quiz_sessions (pdf_id, sub, client_id, topic, topics_json, current_level, asked_count, correct_count, status, created_at, updated_at)
       VALUES (?, ?, ?, '', '["遞迴"]', 3, ?, ?, 'ended', ?, ?)`,
    )
    .run(pdfId, opts.sub, opts.clientId, opts.answers.length, opts.answers.filter(Boolean).length, iso(0), iso(3600));
  const sid = Number(info.lastInsertRowid);
  opts.answers.forEach((ok, i) => {
    db.prepare(
      `INSERT INTO tutor_quiz_questions (session_id, seq, level, question, options_json, correct_index, explanation, page_number, answered_index, is_correct, answered_at, created_at)
       VALUES (?, ?, 2, ?, '["甲","乙","丙","丁"]', 1, '解說', 1, ?, ?, ?, ?)`,
    ).run(sid, i + 1, `學生題 ${i + 1}`, ok ? 1 : 0, ok ? 1 : 0, iso(i * 60 + 40), iso(i * 60 + 10));
  });
  return sid;
}

test('使用記錄：擁有者看得到每位學生的姓名、代碼、使用時間與整體統計', async () => {
  const id = 'tq-usage-owner';
  seedPdf(id, { visibility: 'public' });
  upsertAccountProfile({ sub: STUDENT, email: `${STUDENT}@example.com`, name: '林同學' });
  const { envPath, accountDir } = getAccountSettingsLocation(STUDENT);
  fs.mkdirSync(accountDir, { recursive: true });
  fs.writeFileSync(envPath, 'USER_CODE=B9900123\n', 'utf8');
  const app = await buildApp();
  try {
    const sid = seedStudentRound(id, { sub: STUDENT, clientId: 'dev-student-1', startedAt: '2026-09-08T02:00:00Z', answers: [true, false, true] });
    seedStudentRound(id, { sub: null, clientId: 'dev-anon-abcdef', startedAt: '2026-08-11T02:00:00Z', answers: [true] });

    const res = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/usage?tz=Asia/Taipei`, headers: OWNER_HEADERS });
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    const usage = res.json() as {
      time_zone: string;
      totals: { sessions: number; learners: number; answered: number; correct: number; active_seconds: number };
      weekly: Array<{ period: string; sessions: number }>;
      monthly: Array<{ period: string; sessions: number; active_seconds: number }>;
      learners: Array<{ display_name: string | null; code: string | null; signed_in: boolean; device_hint: string; answered: number; correct: number; active_seconds: number; sessions: Array<{ id: number; topics: string[] }> }>;
    };
    assert.equal(usage.time_zone, 'Asia/Taipei');
    assert.deepEqual(usage.totals, { sessions: 2, learners: 2, answered: 4, correct: 3, active_seconds: 160 + 40 });
    assert.deepEqual(usage.weekly.map((w) => w.period), ['2026-09-07', '2026-08-10']);
    assert.deepEqual(usage.monthly.map((m) => [m.period, m.sessions, m.active_seconds]), [['2026-09', 1, 160], ['2026-08', 1, 40]]);

    const student = usage.learners[0];
    assert.equal(student?.display_name, '林同學');
    assert.equal(student?.code, 'B9900123');
    assert.equal(student?.answered, 3);
    assert.equal(student?.correct, 2);
    // 0→10→40→70→100→130→160 秒；結束練習時的 updated_at（一小時後）不算使用時間。
    assert.equal(student?.active_seconds, 160);
    assert.deepEqual(student?.sessions.map((s) => [s.id, s.topics]), [[sid, ['遞迴']]]);
    const anon = usage.learners[1];
    assert.equal(anon?.signed_in, false);
    assert.equal(anon?.display_name, null);
    assert.equal(anon?.code, null, '未登入者不可以拿到全域的 USER_CODE');
    assert.equal(anon?.device_hint, 'abcdef');

    // 點開某一輪：逐題內容含正解與學生選的答案。
    const detail = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/usage/sessions/${sid}`, headers: OWNER_HEADERS });
    assert.equal(detail.statusCode, 200, detail.body.slice(0, 200));
    const round = detail.json() as { questions: Array<{ seq: number; question: string; correct_index: number; answered_index: number | null; is_correct: boolean | null; explanation: string }> };
    assert.deepEqual(round.questions.map((q) => [q.seq, q.answered_index, q.is_correct]), [[1, 1, true], [2, 0, false], [3, 1, true]]);
    assert.equal(round.questions[0]?.correct_index, 1);
  } finally {
    cleanup(id);
    db.prepare(`DELETE FROM accounts WHERE sub = ?`).run(STUDENT);
    fs.rmSync(accountDir, { recursive: true, force: true });
    await app.close();
  }
});

test('使用記錄：不是擁有者一律 403——就算簡報是任何人可編輯', async () => {
  const id = 'tq-usage-forbidden';
  const otherId = 'tq-usage-otherdeck';
  // public_editable 讓任何登入者都能「編輯」；全班的作答記錄不能因此外流。
  seedPdf(id, { visibility: 'public_editable' });
  seedPdf(otherId, { visibility: 'public' });
  const app = await buildApp();
  try {
    const sid = seedStudentRound(id, { sub: STUDENT, clientId: 'dev-student-1', startedAt: '2026-09-08T02:00:00Z', answers: [true] });
    const studentHeaders = { cookie: `makeslide_session=${encodeURIComponent(testSessionCookie(STUDENT))}` };
    for (const headers of [OTHER_HEADERS, studentHeaders, {}]) {
      const list = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/usage`, headers });
      assert.equal(list.statusCode, 403);
      const detail = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/usage/sessions/${sid}`, headers });
      assert.equal(detail.statusCode, 403, '學生本人也不能走這條路看到未作答題目的正解');
    }
    // 擁有者也不能用自己的另一份簡報去讀這份簡報的練習。
    const cross = await app.inject({ method: 'GET', url: `/api/pdfs/${otherId}/tutor-quiz/usage/sessions/${sid}`, headers: OWNER_HEADERS });
    assert.equal(cross.statusCode, 404);
    const missing = await app.inject({ method: 'GET', url: `/api/pdfs/no-such-deck/tutor-quiz/usage`, headers: OWNER_HEADERS });
    assert.equal(missing.statusCode, 404);
    // 時區亂填不會 500，退回 UTC。
    const badTz = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/usage?tz=Not/AZone`, headers: OWNER_HEADERS });
    assert.equal(badTz.statusCode, 200);
    assert.equal((badTz.json() as { time_zone: string }).time_zone, 'UTC');
  } finally {
    cleanup(id);
    cleanup(otherId);
    await app.close();
  }
});

/** LLM 一律回 429 額度用完（模擬 OpenAI／CGU gateway 的真實錯誤內容）。 */
function mockCreditExhaustedLlm(): void {
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async () => {
          throw new APIError(
            429,
            {
              code: 'credit_balance_exhausted',
              message: 'You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.',
            },
            undefined,
            undefined as never,
          );
        },
      },
    },
  } as never);
}

// 2026-11-07 的實際狀況：額度用完後每次出題都 429，學生只看到「出題失敗，請再試一次」而一直重開。
test('出題時 LLM 失敗，回 LLM_PROVIDER_ERROR 並附上供應商的錯誤訊息（遮掉網址）', async () => {
  const id = `tq-llmerr-${Date.now()}`;
  seedPdf(id);
  mockCreditExhaustedLlm();
  const app = await buildApp();
  try {
    const sid = await startSession(app, id);
    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID },
    });
    assert.equal(res.statusCode, 429);
    const body = res.json() as { error: { code: string; message: string } };
    assert.equal(body.error.code, 'LLM_PROVIDER_ERROR');
    assert.match(body.error.message, /額度已用盡/);
    assert.match(body.error.message, /no credits remaining/);
    assert.doesNotMatch(body.error.message, /platform\.openai\.com/);
    const session = db.prepare(`SELECT asked_count FROM tutor_quiz_sessions WHERE id = ?`).get(sid) as { asked_count: number };
    assert.equal(session.asked_count, 0, '出題失敗不該佔用題數');
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('主題分析時 LLM 失敗，仍回 200 讓使用者自行輸入，但附上錯誤訊息', async () => {
  const id = `tq-topicerr-${Date.now()}`;
  seedPdf(id);
  mockCreditExhaustedLlm();
  const app = await buildApp();
  try {
    const res = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/topics`, headers: OWNER_HEADERS });
    assert.equal(res.statusCode, 200);
    const body = res.json() as { topics: unknown[]; generated: boolean; error?: string };
    assert.deepEqual(body.topics, []);
    assert.equal(body.generated, false);
    assert.match(String(body.error), /no credits remaining/);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

// ── 多選題（開始前由使用者選擇是否包含）──────────────────────────────────────

/** 模型回 correct_indices（選項A、選項C 為正解），並記下 system 提示詞以驗證有沒有切到多選版本。 */
function mockMultiLlm(): { systems: string[] } {
  const systems: string[] = [];
  setOpenAIClientForTest({
    chat: {
      completions: {
        create: async (params: { messages: Array<{ role: string; content: string }> }) => {
          const system = params.messages.find((m) => m.role === 'system')?.content ?? '';
          systems.push(system);
          return {
            choices: [{
              message: {
                content: JSON.stringify({
                  question: '關於遞迴，下列哪些正確？',
                  options: ['選項A', '選項B', '選項C', '選項D'],
                  correct_indices: [0, 2],
                  explanation: 'A 與 C 都成立。',
                  page_number: 1,
                }),
              },
              finish_reason: 'stop',
            }],
            usage: { prompt_tokens: 20, completion_tokens: 60, total_tokens: 80 },
          };
        },
      },
    },
  } as never);
  return { systems };
}

async function startSessionWith(
  app: Awaited<ReturnType<typeof buildApp>>,
  id: string,
  allowMulti: boolean,
): Promise<{ sid: number; allowMulti: boolean }> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${id}/tutor-quiz/session`,
    headers: OWNER_HEADERS,
    payload: { client_id: CLIENT_ID, topics: [], allow_multi: allowMulti },
  });
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  const session = (res.json() as { session: { id: number; allow_multi: boolean } }).session;
  return { sid: session.id, allowMulti: session.allow_multi };
}

async function nextQuestion(app: Awaited<ReturnType<typeof buildApp>>, id: string, sid: number) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/next`,
    headers: OWNER_HEADERS,
    payload: { client_id: CLIENT_ID },
  });
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  return { raw: res.body, question: (res.json() as { question: QuestionResponse['question'] & { multiple: boolean } }).question };
}

test('包含多選題：出題標示 multiple、不外洩正解，選中完整集合才算對', async () => {
  const id = `tq-multi-${Date.now()}`;
  seedPdf(id);
  const { systems } = mockMultiLlm();
  const app = await buildApp();
  try {
    const { sid, allowMulti } = await startSessionWith(app, id, true);
    assert.equal(allowMulti, true);
    const { raw, question } = await nextQuestion(app, id, sid);
    assert.match(systems[0] ?? '', /correct_indices/, '勾選多選題時要用多選版提示詞');
    assert.equal(question.multiple, true);
    assert.ok(!raw.includes('correct_ind'), '未作答前不得帶出正解');

    const want = ['選項A', '選項C'].map((o) => question.options.indexOf(o)).sort((a, b) => a - b);
    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
      headers: OWNER_HEADERS,
      // 故意倒序送，驗證判分與順序無關
      payload: { client_id: CLIENT_ID, seq: question.seq, answer_indices: [...want].reverse() },
    });
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    const body = res.json() as { correct: boolean; correct_indices: number[]; answered_indices: number[] };
    assert.equal(body.correct, true);
    assert.deepEqual(body.correct_indices, want);

    // 重整後還原：已答題目帶完整的作答與正解集合
    const state = await app.inject({ method: 'GET', url: `/api/pdfs/${id}/tutor-quiz/session?client_id=${CLIENT_ID}`, headers: OWNER_HEADERS });
    const restored = (state.json() as { questions: Array<{ multiple: boolean; answered_indices: number[]; correct_indices: number[] }> }).questions[0];
    assert.equal(restored?.multiple, true);
    assert.deepEqual(restored?.answered_indices, want);
    assert.deepEqual(restored?.correct_indices, want);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('包含多選題：只選到部分正解判為答錯（不部分給分）', async () => {
  const id = `tq-multi-partial-${Date.now()}`;
  seedPdf(id);
  mockMultiLlm();
  const app = await buildApp();
  try {
    const { sid } = await startSessionWith(app, id, true);
    const { question } = await nextQuestion(app, id, sid);
    const res = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID, seq: question.seq, answer_indices: [question.options.indexOf('選項A')] },
    });
    assert.equal(res.statusCode, 200);
    assert.equal((res.json() as { correct: boolean }).correct, false);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});

test('未勾選多選題：用單選版提示詞，模型多給的正解只留一個，送多個答案回 400', async () => {
  const id = `tq-single-only-${Date.now()}`;
  seedPdf(id);
  const { systems } = mockMultiLlm();
  const app = await buildApp();
  try {
    const { sid, allowMulti } = await startSessionWith(app, id, false);
    assert.equal(allowMulti, false);
    const { question } = await nextQuestion(app, id, sid);
    assert.doesNotMatch(systems[0] ?? '', /correct_indices/);
    assert.equal(question.multiple, false);

    const both = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID, seq: question.seq, answer_indices: [0, 1] },
    });
    assert.equal(both.statusCode, 400);

    const one = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/tutor-quiz/session/${sid}/answer`,
      headers: OWNER_HEADERS,
      payload: { client_id: CLIENT_ID, seq: question.seq, answer_index: question.options.indexOf('選項A') },
    });
    const body = one.json() as { correct: boolean; correct_indices: number[] };
    assert.equal(body.correct, true);
    assert.equal(body.correct_indices.length, 1);
  } finally {
    setOpenAIClientForTest(null);
    cleanup(id);
    await app.close();
  }
});
