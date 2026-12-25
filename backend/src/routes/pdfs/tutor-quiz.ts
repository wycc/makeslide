import { getAccountOwnUserCode, getRuntimeAiSettings } from '../../services/aiSettings';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import { canReadPdf, aclCtx, hasOwnerAccess } from './permissions';
import { db } from '../../db';
import type { PdfRow } from '../../types';
import { sessionSub } from '../auth';
import { callChatJSON, currentLlmProviderLabel, type ChatJSONResult } from '../../services/openai';
import { formatLlmFailureForUser, llmFailureHttpStatus } from '../../services/llmFailureMessage';
import { isApiKeyMissingError } from '../../services/apiKeyErrors';
import { safeJoinPdfPath, pageScriptPath, pageTextPath } from '../../services/storage';
import { logger } from '../../logger';
import { errorResponse, IdParamSchema } from './shared';
import { shuffleChoices } from '../../services/quizShuffle';
import { getAccountDisplayNames } from '../../services/accountProfiles';
import { buildTutorQuizUsage, tutorSnapshotsBySub } from '../../services/tutorQuizUsage';
import {
  TUTOR_ASSESSMENT_INTERVAL,
  buildTutorAssessmentSystemPrompt,
  TUTOR_DEFAULT_LEVEL,
  TUTOR_MAX_QUESTIONS,
  buildTutorQuestionSystemPrompt,
  buildTutorTopicsSystemPrompt,
  abilityTrend,
  buildAssessmentPrompt,
  buildDeckContext,
  buildQuestionPrompt,
  buildTopicsPrompt,
  clampLevel,
  estimateAbility,
  isSameAnswerSet,
  nextLevel,
  normalizeAnswerIndices,
  pickQuestionType,
  normalizeTopics,
  resolveQuestionTopic,
  segmentRecords,
  shouldAssess,
} from '../../services/tutorQuiz';

interface TutorSessionRow {
  id: number;
  pdf_id: string;
  sub: string | null;
  client_id: string;
  /** 舊欄位（單一主題），只由 migration 搬進 topics_json 後保留；程式一律讀 topics_json。 */
  topic: string;
  topics_json: string;
  /** 1＝這輪練習包含多選題（開始前由使用者選擇）。舊資料預設 0。 */
  allow_multi: number;
  current_level: number;
  asked_count: number;
  correct_count: number;
  status: string;
  created_at: string;
  updated_at: string;
}

interface TutorQuestionRow {
  seq: number;
  level: number;
  question: string;
  options_json: string;
  correct_index: number;
  explanation: string;
  page_number: number | null;
  answered_index: number | null;
  is_correct: number | null;
  /** 多選題的完整正解（JSON 陣列）；單選題為 NULL，正解看 correct_index。 */
  correct_indices_json: string | null;
  /** 多選題的完整作答（JSON 陣列）；單選題為 NULL。 */
  answered_indices_json: string | null;
}

interface PageScriptRow {
  page_number: number;
  page_uid: string;
  script_path: string | null;
  text_path: string | null;
}

const SessionParamSchema = IdParamSchema.extend({
  sid: z.coerce.number().int().min(1),
});

const ClientIdSchema = z.string().trim().min(1).max(120);

const CreateSessionBodySchema = z.object({
  client_id: ClientIdSchema,
  /** 選取的主題；空陣列或省略代表整份簡報。 */
  topics: z.array(z.string().max(200)).max(20).optional().default([]),
  /** 這輪是否包含多選題；省略為 false（只出單選題，與舊行為相同）。 */
  allow_multi: z.boolean().optional().default(false),
});

const NextQuestionBodySchema = z.object({ client_id: ClientIdSchema });

const AnswerBodySchema = z.object({
  client_id: ClientIdSchema,
  seq: z.number().int().min(1).max(TUTOR_MAX_QUESTIONS),
  /** 單選題用；多選題請送 answer_indices。兩者擇一。 */
  answer_index: z.number().int().min(0).max(3).optional(),
  answer_indices: z.array(z.number().int().min(0).max(3)).min(1).max(4).optional(),
}).refine((b) => b.answer_index !== undefined || (b.answer_indices?.length ?? 0) > 0, {
  message: 'answer_index or answer_indices is required',
});

const GeneratedQuestionSchema = z.object({
  question: z.string().trim().min(1).max(400),
  options: z.array(z.string().trim().min(1).max(200)).length(4),
  // 單選模式回 correct_index，包含多選題的模式回 correct_indices；模型偶爾會用錯欄位，所以兩個都收。
  correct_index: z.number().int().min(0).max(3).optional(),
  correct_indices: z.array(z.number().int().min(0).max(3)).min(1).max(4).optional(),
  explanation: z.string().trim().max(600).optional().default(''),
  page_number: z.number().int().min(1).max(9999).nullable().optional(),
  // 模型回報的主題；對不上主題清單時這題就不歸因（見 resolveQuestionTopic）。
  topic: z.string().max(200).nullable().optional(),
}).refine((q) => q.correct_index !== undefined || (q.correct_indices?.length ?? 0) > 0, {
  message: 'correct_index or correct_indices is required',
});

// 刻意寬鬆：空字串、重複、過長的主題交給 normalizeTopics 整理，不在這裡擋。
// 用 .min(1) 的話，模型多回一個空字串就會讓整份主題清單抽取失敗——而那是它常做的事。
const GeneratedTopicsSchema = z.object({
  topics: z.array(z.string().max(200)).max(40),
});

const GeneratedAssessmentSchema = z.object({
  summary: z.string().trim().max(600),
  weak_topics: z.array(z.string().trim().min(1).max(60)).max(3).optional().default([]),
});

function nowIso(): string {
  return new Date().toISOString();
}

function readScript(pdfId: string, row: PageScriptRow): string {
  const scriptAbs = row.script_path ? safeJoinPdfPath(pdfId, row.script_path) : pageScriptPath(pdfId, row.page_uid);
  const textAbs = row.text_path ? safeJoinPdfPath(pdfId, row.text_path) : pageTextPath(pdfId, row.page_uid);
  try { return fs.readFileSync(scriptAbs, 'utf8').trim(); } catch { /* fall through */ }
  try { return fs.readFileSync(textAbs, 'utf8').trim(); } catch { return ''; }
}

/**
 * 整份簡報的逐字稿，逐頁標上頁碼後串接。出題要跨頁（L4/L5 本來就需要整合多頁），
 * 標頁碼則是為了讓模型能回報 page_number，答錯時可直接跳回該頁複習。
 * 長度配額的處理見 buildDeckContext。
 */
function readDeckContext(pdfId: string): string {
  const pages = db
    .prepare(`SELECT page_number, page_uid, script_path, text_path FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
    .all(pdfId) as PageScriptRow[];
  return buildDeckContext(pages.map((p) => ({ page_number: p.page_number, text: readScript(pdfId, p) })));
}

/** 讀簡報並檢查讀取權限；練習是給學生用的，所以用 canReadPdf 而不是 canEditPdf。 */
function loadReadablePdf(request: FastifyRequest, id: string): { ok: true } | { ok: false; code: number; body: ReturnType<typeof errorResponse> } {
  const pdf = db.prepare(`SELECT owner_sub, visibility FROM pdfs WHERE id = ?`).get(id) as
    | Pick<PdfRow, 'owner_sub' | 'visibility'>
    | undefined;
  if (!pdf) return { ok: false, code: 404, body: errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`) };
  if (!canReadPdf(sessionSub(request), pdf, aclCtx(request, id))) {
    return { ok: false, code: 403, body: errorResponse('FORBIDDEN', 'Access denied') };
  }
  return { ok: true };
}

/**
 * 取出 session 並確認它屬於這位請求者。只靠 sid（自增整數）就能讀寫，等於任何人都能
 * 猜號碼翻別人的練習紀錄與正解，所以一律比對 client_id；登入者另外接受 sub 相符
 * （同一人換了瀏覽器分頁時 client_id 會不同）。
 */
function loadOwnedSession(sid: number, pdfId: string, clientId: string, sub: string | null): TutorSessionRow | null {
  const row = db.prepare(`SELECT * FROM tutor_quiz_sessions WHERE id = ? AND pdf_id = ?`).get(sid, pdfId) as
    | TutorSessionRow
    | undefined;
  if (!row) return null;
  if (row.client_id === clientId) return row;
  if (sub && row.sub === sub) return row;
  return null;
}

/** session 的主題陣列。舊資料若沒搬到 topics_json，退回單一 topic 欄位。 */
function sessionTopics(row: TutorSessionRow): string[] {
  const parsed = safeParseTopics(row.topics_json ?? '[]');
  if (parsed.length > 0) return parsed;
  const legacy = (row.topic ?? '').trim();
  return legacy ? [legacy] : [];
}

function publicSession(row: TutorSessionRow): Record<string, unknown> {
  return {
    id: row.id,
    topics: sessionTopics(row),
    allow_multi: row.allow_multi === 1,
    current_level: row.current_level,
    asked_count: row.asked_count,
    correct_count: row.correct_count,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function parseIndices(raw: string | null): number[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((n): n is number => Number.isInteger(n)) : null;
  } catch {
    return null;
  }
}

/** 這題的正解集合。單選題（含所有舊資料）就是 [correct_index]。 */
function correctIndicesOf(row: TutorQuestionRow): number[] {
  return parseIndices(row.correct_indices_json) ?? [row.correct_index];
}

/** 這題的作答集合；未作答回空陣列。 */
function answeredIndicesOf(row: TutorQuestionRow): number[] {
  if (row.answered_index === null) return [];
  return parseIndices(row.answered_indices_json) ?? [row.answered_index];
}

/** 多選題＝正解不只一個。前端要在作答前就知道，才能改成可勾選多個選項。 */
function isMultipleQuestion(row: TutorQuestionRow): boolean {
  return correctIndicesOf(row).length > 1;
}

/** 對外的題目形狀——刻意不含 correct_index / explanation，未作答前正解只留在後端。 */
function publicQuestion(row: TutorQuestionRow): Record<string, unknown> {
  return {
    seq: row.seq,
    level: row.level,
    question: row.question,
    options: JSON.parse(row.options_json) as string[],
    page_number: row.page_number,
    multiple: isMultipleQuestion(row),
  };
}

/** 已作答的題目可以連正解與解說一起回（用於重整後還原歷史）。 */
function answeredQuestion(row: TutorQuestionRow): Record<string, unknown> {
  return {
    ...publicQuestion(row),
    answered_index: row.answered_index,
    answered_indices: answeredIndicesOf(row),
    is_correct: row.is_correct === 1,
    correct_index: row.correct_index,
    correct_indices: correctIndicesOf(row),
    explanation: row.explanation,
  };
}

function listQuestions(sessionId: number): TutorQuestionRow[] {
  return db
    .prepare(
      `SELECT seq, level, question, options_json, correct_index, explanation, page_number, answered_index, is_correct,
              correct_indices_json, answered_indices_json
         FROM tutor_quiz_questions WHERE session_id = ? ORDER BY seq ASC`,
    )
    .all(sessionId) as TutorQuestionRow[];
}

interface AssessmentRow {
  through_seq: number;
  level_estimate: number;
  correct_count: number;
  summary: string;
  weak_topics: string;
  created_at: string;
}

function listAssessments(sessionId: number): Array<Record<string, unknown>> {
  const rows = db
    .prepare(
      `SELECT through_seq, level_estimate, correct_count, summary, weak_topics, created_at
         FROM tutor_quiz_assessments WHERE session_id = ? ORDER BY through_seq ASC`,
    )
    .all(sessionId) as AssessmentRow[];
  return rows.map((r) => ({
    through_seq: r.through_seq,
    level_estimate: r.level_estimate,
    correct_count: r.correct_count,
    summary: r.summary,
    weak_topics: safeParseTopics(r.weak_topics),
    created_at: r.created_at,
  }));
}

function safeParseTopics(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * 產生一次難度評估。落點與正確率由純函式算出（一定有值），AI 只負責那段文字回饋——
 * 所以 LLM 失敗時仍寫入評估、只是 summary 留空，不讓一次 API 抖動吃掉學習者的作答進度。
 */
async function createAssessment(session: TutorSessionRow, throughSeq: number): Promise<Record<string, unknown>> {
  const answered = listQuestions(session.id).filter((q) => q.answered_index !== null);
  const segment = segmentRecords(answered, throughSeq);
  const estimate = estimateAbility(segment.map((q) => ({ level: q.level, is_correct: q.is_correct === 1 })));

  const previous = db
    .prepare(`SELECT level_estimate FROM tutor_quiz_assessments WHERE session_id = ? ORDER BY through_seq DESC LIMIT 1`)
    .get(session.id) as { level_estimate: number } | undefined;
  const trend = abilityTrend(estimate.level_estimate, previous ? previous.level_estimate : null);

  let summary = '';
  let weakTopics: string[] = [];
  try {
    const result = await callChatJSON({
      label: 'tutor_quiz_assessment',
      schema: GeneratedAssessmentSchema,
      maxTokens: 500,
      temperature: 0.4,
      messages: [
        { role: 'system', content: buildTutorAssessmentSystemPrompt(getRuntimeAiSettings().contentLanguage) },
        {
          role: 'user',
          content: buildAssessmentPrompt({
            estimate,
            trend,
            topics: sessionTopics(session),
            segment: segment.map((q) => ({ question: q.question, level: q.level, is_correct: q.is_correct === 1 })),
          }),
        },
      ],
    });
    summary = result.data.summary;
    weakTopics = result.data.weak_topics ?? [];
  } catch (err) {
    logger.warn({ err, sessionId: session.id, throughSeq }, 'tutor quiz assessment summary failed; storing stats only');
  }

  const t = nowIso();
  db.prepare(
    `INSERT OR REPLACE INTO tutor_quiz_assessments
       (session_id, through_seq, level_estimate, correct_count, summary, weak_topics, created_at)
     VALUES (?,?,?,?,?,?,?)`,
  ).run(session.id, throughSeq, estimate.level_estimate, estimate.correct_count, summary, JSON.stringify(weakTopics), t);

  return {
    through_seq: throughSeq,
    level_estimate: estimate.level_estimate,
    correct_count: estimate.correct_count,
    total: estimate.total,
    accuracy: estimate.accuracy,
    trend,
    summary,
    weak_topics: weakTopics,
    created_at: t,
  };
}

interface TopicRow {
  topic: string;
}

function listTopics(pdfId: string): string[] {
  const rows = db
    .prepare(`SELECT topic FROM tutor_quiz_topics WHERE pdf_id = ? ORDER BY sort_order ASC, id ASC`)
    .all(pdfId) as TopicRow[];
  return rows.map((r) => r.topic);
}

interface TopicStatRow {
  topic: string;
  answered: number;
  correct: number;
}

/**
 * 這位使用者在每個主題上的作答成績（跨這份簡報的所有練習輪次）。
 * 只算已作答的題目；沒歸因到主題的題目（模型回報對不上清單）不計入任何主題。
 */
function topicStats(pdfId: string, clientId: string, sub: string | null): Map<string, { answered: number; correct: number }> {
  const rows = db
    .prepare(
      `SELECT q.topic AS topic,
              COUNT(*) AS answered,
              SUM(CASE WHEN q.is_correct = 1 THEN 1 ELSE 0 END) AS correct
         FROM tutor_quiz_questions q
         JOIN tutor_quiz_sessions s ON s.id = q.session_id
        WHERE s.pdf_id = ?
          AND (s.client_id = ? OR (s.sub IS NOT NULL AND s.sub = ?))
          AND q.answered_index IS NOT NULL
          AND q.topic IS NOT NULL AND TRIM(q.topic) != ''
        GROUP BY q.topic`,
    )
    .all(pdfId, clientId, sub) as TopicStatRow[];
  return new Map(rows.map((r) => [r.topic, { answered: r.answered, correct: r.correct }]));
}

/** 從整份逐字稿抽出主題清單並存下來（覆寫既有的）。 */
async function generateTopics(pdfId: string): Promise<string[]> {
  const context = readDeckContext(pdfId);
  if (!context) return [];

  const result = await callChatJSON({
    label: 'tutor_quiz_topics',
    schema: GeneratedTopicsSchema,
    maxTokens: 500,
    temperature: 0.3,
    messages: [
      { role: 'system', content: buildTutorTopicsSystemPrompt(getRuntimeAiSettings().contentLanguage) },
      { role: 'user', content: buildTopicsPrompt(context) },
    ],
  });
  const topics = normalizeTopics(result.data.topics);
  if (topics.length === 0) return [];

  const t = nowIso();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO tutor_quiz_topics (pdf_id, topic, sort_order, created_at) VALUES (?,?,?,?)`,
  );
  db.transaction(() => {
    db.prepare(`DELETE FROM tutor_quiz_topics WHERE pdf_id = ?`).run(pdfId);
    topics.forEach((topic, idx) => insert.run(pdfId, topic, idx, t));
  })();
  return listTopics(pdfId);
}

const UsageQuerySchema = z.object({ tz: z.string().max(64).optional() });

const MergeTutorParamSchema = IdParamSchema.extend({
  quizId: z.coerce.number().int().min(1),
});

function validTimeZone(tz: string | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/**
 * 使用記錄只給擁有者（含共同擁有者）看：裡面有每位學生的姓名、代碼與逐題作答。
 * 刻意不用 canEditPdf——`public_editable` 的簡報任何登入者都能編輯，但不該因此看到全班的記錄。
 */
function loadOwnedPdf(request: FastifyRequest, id: string): { ok: true } | { ok: false; code: number; body: ReturnType<typeof errorResponse> } {
  const pdf = db.prepare(`SELECT owner_sub FROM pdfs WHERE id = ?`).get(id) as Pick<PdfRow, 'owner_sub'> | undefined;
  if (!pdf) return { ok: false, code: 404, body: errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`) };
  if (!hasOwnerAccess(request, id, pdf)) {
    return { ok: false, code: 403, body: errorResponse('FORBIDDEN', '只有簡報擁有者可以查看使用記錄') };
  }
  return { ok: true };
}

export async function registerTutorQuizRoutes(app: FastifyInstance): Promise<void> {
  /**
   * 主題清單，附上這位使用者在每個主題上的作答成績（讓已練過的主題能依分數上色）。
   * 第一次呼叫時（還沒存過）就地產生並存下來，之後直接回快取——所以前端開啟練習時一律打
   * 這支就好，不必自己判斷是不是第一次。`refresh=1` 用於簡報改寫後重新分析。
   */
  app.get('/api/pdfs/:id/tutor-quiz/topics', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid pdf id'));
    const query = z
      .object({
        refresh: z.coerce.boolean().optional().default(false),
        client_id: ClientIdSchema.optional(),
      })
      .safeParse(request.query ?? {});
    if (!query.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid query'));
    const { id } = parsed.data;

    const access = loadReadablePdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const sub = sessionSub(request);
    // 沒帶 client_id 就沒有成績可算（例如尚未產生 viewer id 的呼叫端），統計為空而不是報錯。
    const stats = query.data.client_id ? topicStats(id, query.data.client_id, sub) : new Map();
    const withStats = (topics: string[]) =>
      topics.map((topic) => {
        const stat = stats.get(topic);
        return { topic, answered: stat?.answered ?? 0, correct: stat?.correct ?? 0 };
      });

    const cached = listTopics(id);
    if (cached.length > 0 && !query.data.refresh) return reply.send({ topics: withStats(cached), generated: false });

    try {
      const topics = await generateTopics(id);
      return reply.send({ topics: withStats(topics), generated: true });
    } catch (err) {
      logger.warn({ err, pdfId: id }, 'tutor quiz topic extraction failed');
      // 主題只是輸入的方便選項，抽不出來不該擋住練習——前端會退回讓使用者自己輸入，
      // 但附上 LLM 的錯誤訊息，讓使用者知道為什麼沒有主題（例如額度用完）。
      return reply.send({
        topics: withStats(cached),
        generated: false,
        error: formatLlmFailureForUser(err, currentLlmProviderLabel()),
      });
    }
  });

  // 取回目前進行中的練習（含已答題目與歷次評估），供側欄顯示「繼續練習」與重整後還原。
  app.get('/api/pdfs/:id/tutor-quiz/session', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid pdf id'));
    const query = z.object({ client_id: ClientIdSchema }).safeParse(request.query);
    if (!query.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'client_id is required'));
    const { id } = parsed.data;

    const access = loadReadablePdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const sub = sessionSub(request);
    const row = db
      .prepare(
        `SELECT * FROM tutor_quiz_sessions
          WHERE pdf_id = ? AND status = 'active' AND (client_id = ? OR (sub IS NOT NULL AND sub = ?))
          ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(id, query.data.client_id, sub) as TutorSessionRow | undefined;
    if (!row) return reply.send({ session: null, questions: [], assessments: [] });

    const questions = listQuestions(row.id);
    return reply.send({
      session: publicSession(row),
      // 未作答的那題不能帶正解出去，所以兩種形狀分開。
      questions: questions.map((q) => (q.answered_index === null ? publicQuestion(q) : answeredQuestion(q))),
      assessments: listAssessments(row.id),
    });
  });

  // 開始一輪新的練習（同時把這位使用者先前未結束的練習收掉，避免同時存在兩個 active）。
  app.post('/api/pdfs/:id/tutor-quiz/session', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid pdf id'));
    const body = CreateSessionBodySchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', body.error.issues[0]?.message ?? 'Invalid body'));
    const { id } = parsed.data;

    const access = loadReadablePdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const sub = sessionSub(request);
    const t = nowIso();
    // 沿用主題清單同一套整理規則（去空白／去重／截長／限量）——使用者可以自己輸入主題，
    // 所以送進來的東西不會只有選單裡那些。
    const topics = normalizeTopics(body.data.topics);
    db.prepare(
      `UPDATE tutor_quiz_sessions SET status = 'ended', updated_at = ?
        WHERE pdf_id = ? AND status = 'active' AND (client_id = ? OR (sub IS NOT NULL AND sub = ?))`,
    ).run(t, id, body.data.client_id, sub);

    const info = db
      .prepare(
        `INSERT INTO tutor_quiz_sessions (pdf_id, sub, client_id, topic, topics_json, allow_multi, current_level, asked_count, correct_count, status, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,0,0,'active',?,?)`,
      )
      .run(id, sub, body.data.client_id, '', JSON.stringify(topics), body.data.allow_multi ? 1 : 0, TUTOR_DEFAULT_LEVEL, t, t);

    const row = db.prepare(`SELECT * FROM tutor_quiz_sessions WHERE id = ?`).get(info.lastInsertRowid) as TutorSessionRow;
    return reply.send({ session: publicSession(row), questions: [], assessments: [] });
  });

  // 出下一題。若上一題還沒作答就回同一題（重整／連點不會重複燒 AI 額度，也不會跳題）。
  app.post('/api/pdfs/:id/tutor-quiz/session/:sid/next', async (request, reply) => {
    const parsed = SessionParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or session id'));
    const body = NextQuestionBodySchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'client_id is required'));
    const { id, sid } = parsed.data;

    const access = loadReadablePdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const sub = sessionSub(request);
    const session = loadOwnedSession(sid, id, body.data.client_id, sub);
    if (!session) return reply.code(404).send(errorResponse('SESSION_NOT_FOUND', 'Tutor quiz session not found'));
    if (session.status !== 'active') return reply.code(409).send(errorResponse('SESSION_ENDED', 'This practice session has ended'));

    const existing = listQuestions(session.id);
    const pending = existing.find((q) => q.answered_index === null);
    if (pending) return reply.send({ question: publicQuestion(pending) });

    if (existing.length >= TUTOR_MAX_QUESTIONS) {
      return reply.code(409).send(errorResponse('SESSION_LIMIT_REACHED', `A practice session is limited to ${TUTOR_MAX_QUESTIONS} questions`));
    }

    const context = readDeckContext(id);
    if (!context) return reply.code(409).send(errorResponse('NO_CONTENT', 'This presentation has no transcript to draw questions from'));

    const level = clampLevel(session.current_level);
    // 主題統計要能歸因到某個主題，所以請模型從我們認得的清單裡挑一個：選了主題就用那些，
    // 沒選（整份簡報）則給整份的主題清單，這樣「整份簡報」的練習也累積得到主題成績。
    const selected = sessionTopics(session);
    const topicChoices = selected.length > 0 ? selected : listTopics(id);
    let result: ChatJSONResult<z.infer<typeof GeneratedQuestionSchema>>;
    try {
      result = await callChatJSON({
        label: 'tutor_quiz_question',
        schema: GeneratedQuestionSchema,
        maxTokens: 700,
        temperature: 0.7,
        messages: [
          { role: 'system', content: buildTutorQuestionSystemPrompt(getRuntimeAiSettings().contentLanguage, session.allow_multi === 1) },
          {
            role: 'user',
            content: buildQuestionPrompt({
              level,
              context,
              topics: sessionTopics(session),
              askedQuestions: existing.map((q) => q.question),
              recentWrongQuestions: existing.filter((q) => q.is_correct === 0).map((q) => q.question),
              topicChoices,
              questionType: session.allow_multi === 1 ? pickQuestionType() : undefined,
            }),
          },
        ],
      });
    } catch (err) {
      // 金鑰沒設定交給全域 handler 回 API_KEY_MISSING，前端靠這個碼跳出「填入金鑰」提示。
      if (isApiKeyMissingError(err)) throw err;
      // 把 LLM 的錯誤訊息（遮掉金鑰）交給使用者：只說「出題失敗」時，學生只會一直重試，
      // 看不出其實是額度用完、金鑰失效之類需要老師處理的問題。
      logger.warn({ err, pdfId: id, sessionId: session.id }, 'tutor quiz question generation failed');
      return reply
        .code(llmFailureHttpStatus(err))
        .send(errorResponse('LLM_PROVIDER_ERROR', formatLlmFailureForUser(err, currentLlmProviderLabel())));
    }

    // 正解集合：模型兩種欄位都可能回，優先用 correct_indices。沒勾選多選題的練習一律收斂成
    // 單一正解——即使模型多給了幾個，也不能讓學生在單選畫面上碰到「怎麼選都錯」的題目。
    const rawCorrect = result.data.correct_indices ?? (result.data.correct_index !== undefined ? [result.data.correct_index] : []);
    let correctIndices = normalizeAnswerIndices(rawCorrect, result.data.options.length);
    if (correctIndices.length === 0) {
      logger.warn({ pdfId: id, sessionId: session.id, raw: rawCorrect }, 'tutor quiz question has no valid correct option');
      return reply.code(502).send(errorResponse('LLM_PROVIDER_ERROR', 'The generated question had no valid answer; please retry'));
    }
    if (session.allow_multi !== 1) correctIndices = correctIndices.slice(0, 1);

    // 模型很偏好把正解放在第一個選項（實際體感就是「答案幾乎都是 A」），所以存檔前自己重排。
    const shuffledChoices = shuffleChoices(result.data.options, correctIndices);
    const shuffledCorrect = normalizeAnswerIndices(shuffledChoices.answerIndices, shuffledChoices.options.length);
    const shuffled = { options: shuffledChoices.options, correctIndex: shuffledCorrect[0] ?? 0 };
    const multiple = shuffledCorrect.length > 1;

    const seq = existing.length + 1;
    const t = nowIso();
    db.prepare(
      `INSERT INTO tutor_quiz_questions (session_id, seq, level, question, options_json, correct_index, correct_indices_json, explanation, page_number, topic, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      session.id,
      seq,
      level,
      result.data.question,
      JSON.stringify(shuffled.options),
      shuffled.correctIndex,
      multiple ? JSON.stringify(shuffledCorrect) : null,
      result.data.explanation ?? '',
      result.data.page_number ?? null,
      resolveQuestionTopic(result.data.topic, topicChoices),
      t,
    );
    db.prepare(`UPDATE tutor_quiz_sessions SET asked_count = ?, updated_at = ? WHERE id = ?`).run(seq, t, session.id);

    return reply.send({
      question: {
        seq,
        level,
        question: result.data.question,
        // 必須是重排後的順序：回傳原順序而正解索引是重排後的，等於使用者選對了卻被判錯。
        options: shuffled.options,
        page_number: result.data.page_number ?? null,
        multiple,
      },
    });
  });

  // 作答。判分在後端做，順帶調整難度；滿 10 題時一併回傳這一輪的難度評估。
  app.post('/api/pdfs/:id/tutor-quiz/session/:sid/answer', async (request, reply) => {
    const parsed = SessionParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or session id'));
    const body = AnswerBodySchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', body.error.issues[0]?.message ?? 'Invalid body'));
    const { id, sid } = parsed.data;

    const access = loadReadablePdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const sub = sessionSub(request);
    const session = loadOwnedSession(sid, id, body.data.client_id, sub);
    if (!session) return reply.code(404).send(errorResponse('SESSION_NOT_FOUND', 'Tutor quiz session not found'));
    if (session.status !== 'active') return reply.code(409).send(errorResponse('SESSION_ENDED', 'This practice session has ended'));

    const question = db
      .prepare(
        `SELECT seq, level, question, options_json, correct_index, explanation, page_number, answered_index, is_correct,
              correct_indices_json, answered_indices_json
           FROM tutor_quiz_questions WHERE session_id = ? AND seq = ?`,
      )
      .get(session.id, body.data.seq) as TutorQuestionRow | undefined;
    if (!question) return reply.code(404).send(errorResponse('QUESTION_NOT_FOUND', `Question ${body.data.seq} not found`));
    if (question.answered_index !== null) {
      return reply.code(409).send(errorResponse('ALREADY_ANSWERED', 'This question has already been answered'));
    }

    const optionCount = (JSON.parse(question.options_json) as unknown[]).length;
    const multiple = isMultipleQuestion(question);
    const answered = normalizeAnswerIndices(
      body.data.answer_indices ?? (body.data.answer_index !== undefined ? [body.data.answer_index] : []),
      optionCount,
    );
    if (answered.length === 0) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Answer is out of range'));
    // 單選題只能選一個；送多個多半是前端狀態錯亂，擋下來而不是默默判錯。
    if (!multiple && answered.length > 1) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'This question accepts a single answer'));
    }
    const correctIndices = correctIndicesOf(question);
    const correct = isSameAnswerSet(answered, correctIndices, optionCount);
    const t = nowIso();
    db.prepare(
      `UPDATE tutor_quiz_questions SET answered_index = ?, answered_indices_json = ?, is_correct = ?, answered_at = ?
        WHERE session_id = ? AND seq = ?`,
    ).run(answered[0], multiple ? JSON.stringify(answered) : null, correct ? 1 : 0, t, session.id, body.data.seq);

    const level = clampLevel(question.level);
    const newLevel = nextLevel(level, correct);
    const correctCount = session.correct_count + (correct ? 1 : 0);
    db.prepare(`UPDATE tutor_quiz_sessions SET current_level = ?, correct_count = ?, updated_at = ? WHERE id = ?`)
      .run(newLevel, correctCount, t, session.id);

    const answeredCount = (
      db.prepare(`SELECT COUNT(*) AS c FROM tutor_quiz_questions WHERE session_id = ? AND answered_index IS NOT NULL`)
        .get(session.id) as { c: number }
    ).c;

    const updated = { ...session, current_level: newLevel, correct_count: correctCount };
    const assessment = shouldAssess(answeredCount) ? await createAssessment(updated, answeredCount) : null;

    return reply.send({
      correct,
      correct_index: question.correct_index,
      correct_indices: correctIndices,
      answered_indices: answered,
      explanation: question.explanation,
      page_number: question.page_number,
      level,
      next_level: newLevel,
      answered_count: answeredCount,
      correct_count: correctCount,
      // 距離下一次難度評估還差幾題，讓 UI 能顯示「再 3 題就有評估」。
      until_assessment: TUTOR_ASSESSMENT_INTERVAL - (answeredCount % TUTOR_ASSESSMENT_INTERVAL),
      assessment,
    });
  });

  // 結束練習。
  app.post('/api/pdfs/:id/tutor-quiz/session/:sid/end', async (request, reply) => {
    const parsed = SessionParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or session id'));
    const body = NextQuestionBodySchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'client_id is required'));
    const { id, sid } = parsed.data;

    const access = loadReadablePdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const session = loadOwnedSession(sid, id, body.data.client_id, sessionSub(request));
    if (!session) return reply.code(404).send(errorResponse('SESSION_NOT_FOUND', 'Tutor quiz session not found'));

    db.prepare(`UPDATE tutor_quiz_sessions SET status = 'ended', updated_at = ? WHERE id = ?`).run(nowIso(), session.id);
    return reply.send({ ok: true });
  });

  // ── 使用記錄（擁有者）──────────────────────────────────────────────────────
  // 誰用過、用了多久、答得如何，加上整體每週／每月／全部的使用次數與時間。
  app.get('/api/pdfs/:id/tutor-quiz/usage', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id'));
    const { id } = parsed.data;
    const query = UsageQuerySchema.safeParse(request.query ?? {});

    const access = loadOwnedPdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const sessions = db
      .prepare(`SELECT * FROM tutor_quiz_sessions WHERE pdf_id = ? ORDER BY created_at ASC, id ASC`)
      .all(id) as TutorSessionRow[];
    const questions = db
      .prepare(
        `SELECT q.session_id, q.created_at, q.answered_at, q.is_correct
           FROM tutor_quiz_questions q JOIN tutor_quiz_sessions s ON s.id = q.session_id
          WHERE s.pdf_id = ?`,
      )
      .all(id) as Array<{ session_id: number; created_at: string; answered_at: string | null; is_correct: number | null }>;
    const assessments = db
      .prepare(
        `SELECT a.session_id, a.through_seq, a.level_estimate
           FROM tutor_quiz_assessments a JOIN tutor_quiz_sessions s ON s.id = a.session_id
          WHERE s.pdf_id = ?`,
      )
      .all(id) as Array<{ session_id: number; through_seq: number; level_estimate: number }>;

    const subs = Array.from(new Set(sessions.map((s) => s.sub).filter((s): s is string => Boolean(s))));
    const codes = new Map<string, string>();
    for (const sub of subs) {
      const code = getAccountOwnUserCode(sub);
      if (code) codes.set(sub, code);
    }

    reply.header('cache-control', 'no-store');
    return reply.send(
      buildTutorQuizUsage({
        sessions: sessions.map((s) => ({
          id: s.id,
          sub: s.sub,
          client_id: s.client_id,
          topics: sessionTopics(s),
          status: s.status,
          current_level: s.current_level,
          created_at: s.created_at,
          updated_at: s.updated_at,
        })),
        questions,
        assessments,
        names: getAccountDisplayNames(subs),
        codes,
        timeZone: validTimeZone(query.success ? query.data.tz : undefined),
      }),
    );
  });

  // ── 合併到測驗記錄（擁有者）──────────────────────────────────────────────
  // 對這份測驗的每一筆作答，查同一位學生（依登入帳號）在這份簡報的課後輔導記錄，把「此刻」的
  // 答題數與能力落點寫進作答列。只比對帳號：測驗的 client_id 是同步連線的 id、輔導的是瀏覽器
  // viewer id，兩者從來不同；未登入的作答無從比對，維持空白。重按會以新的快照覆寫。
  app.post('/api/pdfs/:id/quizzes/:quizId/merge-tutor', async (request, reply) => {
    const parsed = MergeTutorParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid quiz parameters'));
    const { id, quizId } = parsed.data;

    const access = loadOwnedPdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);
    const quiz = db.prepare(`SELECT id FROM quiz_sets WHERE id = ? AND pdf_id = ?`).get(quizId, id);
    if (!quiz) return reply.code(404).send(errorResponse('QUIZ_NOT_FOUND', `Quiz ${quizId} not found`));

    const attempts = db
      .prepare(`SELECT id, sub FROM quiz_attempts WHERE quiz_id = ? AND pdf_id = ?`)
      .all(quizId, id) as Array<{ id: number; sub: string | null }>;
    const answers = db
      .prepare(
        `SELECT s.sub, q.level, q.is_correct, q.answered_at
           FROM tutor_quiz_questions q JOIN tutor_quiz_sessions s ON s.id = q.session_id
          WHERE s.pdf_id = ? AND s.sub IS NOT NULL AND q.answered_at IS NOT NULL`,
      )
      .all(id) as Array<{ sub: string; level: number; is_correct: number | null; answered_at: string }>;
    const snapshots = tutorSnapshotsBySub(answers);

    const mergedAt = nowIso();
    const update = db.prepare(
      `UPDATE quiz_attempts SET tutor_answered = ?, tutor_level_estimate = ?, tutor_merged_at = ? WHERE id = ?`,
    );
    let merged = 0;
    let withTutor = 0;
    const quizSubs = new Set<string>();
    db.transaction(() => {
      for (const attempt of attempts) {
        if (!attempt.sub) continue;
        quizSubs.add(attempt.sub);
        const snap = snapshots.get(attempt.sub);
        // 查過但沒做過輔導記 0 題（而不是留空）：老師要能分辨「沒做」與「沒合併到」。
        update.run(snap?.answered ?? 0, snap?.level_estimate ?? null, mergedAt, attempt.id);
        merged += 1;
        if (snap && snap.answered > 0) withTutor += 1;
      }
    })();

    return reply.send({
      merged_at: mergedAt,
      /** 寫入快照的作答筆數。 */
      attempts_merged: merged,
      /** 其中有課後輔導記錄的作答筆數。 */
      attempts_with_tutor: withTutor,
      /** 未登入、無從比對的作答筆數。 */
      attempts_anonymous: attempts.length - merged,
      /** 做過課後輔導、但沒有作答這份測驗的人數——不會出現在測驗記錄裡，所以另外告訴老師。 */
      tutor_only_learners: [...snapshots.keys()].filter((sub) => !quizSubs.has(sub)).length,
    });
  });

  // 單一輪練習的逐題內容與難度評估——清單只給摘要，點開某一輪才載入題目。
  app.get('/api/pdfs/:id/tutor-quiz/usage/sessions/:sid', async (request, reply) => {
    const parsed = SessionParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or session id'));
    const { id, sid } = parsed.data;

    const access = loadOwnedPdf(request, id);
    if (!access.ok) return reply.code(access.code).send(access.body);

    const session = db.prepare(`SELECT * FROM tutor_quiz_sessions WHERE id = ? AND pdf_id = ?`).get(sid, id) as
      | TutorSessionRow
      | undefined;
    if (!session) return reply.code(404).send(errorResponse('SESSION_NOT_FOUND', 'Tutor quiz session not found'));

    reply.header('cache-control', 'no-store');
    return reply.send({
      session: publicSession(session),
      // 擁有者看的是記錄，不是在作答：還沒答的那一題也一併附上正解。
      questions: listQuestions(session.id).map((q) => ({
        ...answeredQuestion(q),
        is_correct: q.answered_index === null ? null : q.is_correct === 1,
      })),
      assessments: listAssessments(session.id),
    });
  });
}
