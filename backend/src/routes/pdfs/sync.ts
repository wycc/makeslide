import { getRuntimeAiSettings } from '../../services/aiSettings';
import { assistantLanguage } from '../../services/contentLanguage';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getPdfPermissionRow, canEditPdf, canReadPdf, hasOwnerAccess, aclCtx } from './permissions';
import { z } from 'zod';
import { db } from '../../db';
import { sessionSub } from '../auth';
import { getAccountDisplayNames } from '../../services/accountProfiles';
import type { PdfRow } from '../../types';
import { errorResponse, IdParamSchema, nowIso } from './shared';
import { callChatJSON } from '../../services/openai';
import { hasSubmittedAttempt, reopenStudentAttempts } from '../../services/quizAttemptIdentity';
import crypto from 'node:crypto';
import { config } from '../../config';

type SyncRole = 'master' | 'follower';

type SyncJoinAccess = 'direct' | 'share';

interface SyncSessionState {
  pdfId: string;
  masterClientId: string | null;
  masterExpiresAt: number;
  userCodes: Map<string, string>;
  followerAccess: Map<string, SyncJoinAccess>;
  clients: Map<string, number>;
  pageNumber: number;
  isPlaying: boolean;
  currentTime: number;
  followerAudioUnlocked: boolean;
  realtimePollStarted: boolean;
  quizMode: boolean;
  activeQuizId: number | null;
  quizSessionId: string | null;
  /** 進行中測驗的自動結束時間（epoch ms，依該測驗的考試時間）；null 表示不會自動結束。 */
  quizEndsAt: number | null;
  quizShowAnswers: boolean;
  quizAllowReentry: boolean;
  quizReentryAllowedClients: Set<string>;
  /**
   * 以學生代碼發放的重進許可（使用者回報，2026-10-20）。client_id 存在學生分頁的 sessionStorage，
   * 關掉瀏覽器、從 LINE 重開連結、分頁被系統回收後就是新的 client_id，只記 client_id 的許可永遠
   * 送不到；代碼跨分頁不變，所以老師按下許可時連同該列的代碼一起記，狀態回應時代碼相符也算許可。
   */
  quizReentryAllowedCodes: Set<string>;
  followerQuestions: SyncFollowerQuestion[];
  displayedQuestionId: string | null;
  aiAnswer: SyncAiAnswer | null;
  quizProgress: Map<string, SyncQuizProgress>;
  updatedAt: string;
  cursorX: number | null;
  cursorY: number | null;
  drawingPageNumber: number | null;
  drawingJson: string | null;
  /**
   * 目前 master 端已套用的最高 seq（由前端在每次呼叫 `updatePlaybackSyncState()` 時遞增送出）。
   * PlayPage 對同一個 client 會從三個獨立來源（換頁/播放狀態 effect、節流後的繪圖推送、節流後的
   * 游標推送）平行送出這個請求，瀏覽器/網路不保證送達伺服器的順序與送出順序一致；沒有這個欄位時，
   * 較晚送出但較早到達的請求會先套用，較早送出但較晚到達的請求接著無條件覆蓋過去，導致 follower
   * 端看到頁碼/播放秒數/繪圖內容悄悄「跳回」較舊的狀態。帶 seq 的請求若 seq 小於目前已套用的值，
   * 直接整批忽略（視為過期更新），不寫入任何欄位；未帶 seq 的呼叫者（例如未升級的舊前端或測試）
   * 維持原有「後到先贏」行為，不受影響。
   */
  lastUpdateSeq: number;
}

const ShareTokenParamSchema = z.string().regex(/^[A-Za-z0-9_-]{12,128}$/, 'Invalid share token');

function shareTokenFromRequest(request: FastifyRequest): string | null {
  const raw = request.headers['x-makeslide-share-token'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const token = typeof value === 'string' ? value.trim() : '';
  return token ? token : null;
}

function hasValidShareTokenForPdf(pdfId: string, token: string | null): boolean {
  if (!token || !ShareTokenParamSchema.safeParse(token).success) return false;
  const row = db
    .prepare(
      `SELECT s.token
         FROM pdf_shares s
         JOIN pdfs p ON p.id = s.pdf_id
        WHERE s.token = ? AND s.pdf_id = ?`,
    )
    .get(token, pdfId) as { token: string } | undefined;
  return Boolean(row);
}

interface SyncQuizProgress {
  clientId: string;
  code: string | null;
  /** 回報者的 Google 帳號 sub（登入時），回應時解析成顯示名稱；不直接送給前端。 */
  sub: string | null;
  quizId: number;
  answeredCount: number;
  totalQuestions: number;
  submitted: boolean;
  reentryAllowed: boolean;
  /** 作答中離開測驗畫面的紀錄（依 leftAt 合併；awayMs 為 null 表示尚未返回）。 */
  leaves: SyncQuizLeave[];
  /** 問答題的 App 內相機打不開（瀏覽器不支援／被拒），老師名單上標出來，課堂上就能處理；null 為正常。 */
  cameraError: SyncCameraError | null;
  updatedAt: string;
}

type SyncCameraError = 'unsupported' | 'denied';

interface SyncQuizLeave {
  leftAt: string;
  awayMs: number | null;
}

/** 單一學員最多保留幾筆離開紀錄，避免異常用戶端把 session 撐大。 */
const MAX_QUIZ_LEAVES = 100;

/** 以 leftAt 為鍵合併離開紀錄：同一次離開後續回報（補上 awayMs）覆寫舊值；依時間排序、保留最新的上限筆數。
 *  用戶端重整後只帶得出本頁記下的紀錄，合併而非取代才不會把先前的離開洗掉。 */
/** 學生離開後重新載入或關掉重開：舊頁面記下的「尚未返回」離開永遠不會被補上返回時間，老師端就一直
 *  顯示未返回（使用者回報，2026-11-15）。新頁面打開＝人回來了：把打開前就開始、仍未返回的離開，以頁面
 *  打開的時刻補上離開時間。新頁面自己的離開都在打開之後，不受影響。 */
/** 收到正式作答時，老師名單上這位學生立刻標成已交卷（不必等學生端最後一筆進度回報，分頁可能已關）。 */
export function markQuizProgressSubmitted(pdfId: string, quizId: number, clientId: string, answeredCount: number): void {
  const session = getSession(pdfId);
  const progress = session.quizProgress.get(clientId);
  if (!progress || progress.quizId !== quizId) return;
  const now = nowIso();
  session.quizProgress.set(clientId, { ...progress, submitted: true, answeredCount: Math.max(progress.answeredCount, answeredCount), updatedAt: now });
  session.updatedAt = now;
}

export function closeLeavesBeforePageLoad(leaves: SyncQuizLeave[], pageLoadedAt: string | undefined, nowMs: number): SyncQuizLeave[] {
  if (!pageLoadedAt) return leaves;
  const loadedMs = Math.min(Date.parse(pageLoadedAt), nowMs);
  if (!Number.isFinite(loadedMs)) return leaves;
  return leaves.map((leave) => {
    if (leave.awayMs !== null) return leave;
    const leftMs = Date.parse(leave.leftAt);
    if (!Number.isFinite(leftMs) || leftMs >= loadedMs) return leave;
    return { leftAt: leave.leftAt, awayMs: Math.max(0, Math.round(loadedMs - leftMs)) };
  });
}

export function mergeQuizLeaves(existing: SyncQuizLeave[], incoming: SyncQuizLeave[]): SyncQuizLeave[] {
  const byTime = new Map<string, SyncQuizLeave>();
  for (const leave of existing) byTime.set(leave.leftAt, leave);
  for (const leave of incoming) {
    const prev = byTime.get(leave.leftAt);
    byTime.set(leave.leftAt, { leftAt: leave.leftAt, awayMs: leave.awayMs ?? prev?.awayMs ?? null });
  }
  return [...byTime.values()].sort((a, b) => a.leftAt.localeCompare(b.leftAt)).slice(-MAX_QUIZ_LEAVES);
}

interface SyncFollowerQuestion {
  id: string;
  clientId: string;
  code: string | null;
  /** Google account `sub` of the asker (when logged in); resolved to a display name in responses. Never sent to clients directly. */
  sub: string | null;
  question: string;
  createdAt: string;
}

interface SyncAiAnswer {
  id: string;
  answer: string;
  questionIds: string[];
  createdAt: string;
}

const sessions = new Map<string, SyncSessionState>();
/** 考試時間（分鐘）預設值與上限：老師按「開始測驗」起算，到時伺服器自動結束測驗。 */
export const DEFAULT_EXAM_DURATION_MINUTES = 120;
export const MAX_EXAM_DURATION_MINUTES = 24 * 60;
/**
 * 考場驗證碼每隔多久換一次。`QUIZ_ACCESS_CODE_WINDOW_MS` 只給測試用（e2e 不必等 2 分鐘）。
 */
export const QUIZ_ACCESS_CODE_WINDOW_MS = (() => {
  const fromEnv = Number(process.env.QUIZ_ACCESS_CODE_WINDOW_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 2 * 60_000;
})();
/** 同一位學生（帳號或 client）在一個驗證碼時段內最多可以輸錯幾次；同一個 IP 的上限。 */
const QUIZ_ACCESS_MAX_FAILURES = 8;
const QUIZ_ACCESS_MAX_FAILURES_PER_IP = 40;
/** 多久檢查一次有沒有測驗已超過考試時間（沒有人輪詢時也要結束）。 */
const QUIZ_EXPIRY_SWEEP_MS = 15_000;
/**
 * 老師（master）主控權的租約長度。`SYNC_MASTER_TTL_MS` 只給測試用：e2e 要驗證「老師離開超過租約」
 * 的情境，不必真的等 10 分鐘（e2e/specs/quiz-teacher-away.spec.ts）。
 */
const MASTER_TTL_MS = (() => {
  const fromEnv = Number(process.env.SYNC_MASTER_TTL_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 10 * 60 * 1000;
})();
const CLIENT_TTL_MS = 30_000;

/** Call when a PDF is deleted so its in-memory sync session state doesn't leak forever. */
export function clearSyncSession(pdfId: string): void {
  sessions.delete(pdfId);
}

/** Exported for unit testing; not part of the public sync routes API. */
export function hasInMemorySyncSession(pdfId: string): boolean {
  return sessions.has(pdfId);
}

/** Exported for unit testing; not part of the public sync routes API. */
export function __getSyncSessionForTest(pdfId: string): SyncSessionState | undefined {
  return sessions.get(pdfId);
}

/** Exported for unit testing: drops the in-memory sessions so the next access rebuilds from the DB
 *  (what a server restart looks like to a session). */
export function __dropSyncSessionsForTest(): void {
  sessions.clear();
}

/** Snapshot current in-memory follower questions for read-only reporting routes. */
export function getSyncFollowerQuestionsSnapshot(pdfId: string): Array<Pick<SyncFollowerQuestion, 'id' | 'clientId' | 'code' | 'question' | 'createdAt'>> {
  const session = sessions.get(pdfId);
  // Explicitly project the reporting fields (no `sub`) so the asker's account id never
  // escapes through this snapshot.
  return session
    ? session.followerQuestions.map(({ id, clientId, code, question, createdAt }) => ({ id, clientId, code, question, createdAt }))
    : [];
}

interface SyncSessionRow {
  pdf_id: string;
  master_client_id: string | null;
  master_expires_at: string | null;
  page_number: number;
  is_playing: 0 | 1;
  current_time: number;
  follower_audio_unlocked: 0 | 1;
  realtime_poll_started: 0 | 1;
  quiz_mode: 0 | 1;
  active_quiz_id: number | null;
  quiz_show_answers: 0 | 1;
  quiz_session_id: string | null;
  quiz_ends_at: string | null;
  updated_at: string;
}

function ensurePdfExists(id: string): boolean {
  const row = db.prepare(`SELECT id FROM pdfs WHERE id = ?`).get(id) as { id: string } | undefined;
  return Boolean(row);
}

function nowMs(): number {
  return Date.now();
}

function rowToExpiresAt(row: SyncSessionRow): number {
  return row.master_expires_at ? Date.parse(row.master_expires_at) : 0;
}

function clearPersistedMasterIfExpired(row: SyncSessionRow): SyncSessionRow {
  const expiresAt = rowToExpiresAt(row);
  // 測驗進行中不清：後端重啟後第一次從 DB 還原場次時，老師的主控權租約若已過期（老師離開超過 10 分鐘），
  // 原本會連 quiz_mode／active_quiz_id 一起清掉——測驗直接消失、學生 share-join 吃 409、草稿也沒有自動
  // 提交（部署重啟時在 demo16 實際發生）。與 getSession() 一樣，測驗期間保留整個場次，只讓 master 維持
  // 逾期，等老師下一次輪詢或推狀態再取回主控權。
  if (row.quiz_mode && row.active_quiz_id !== null) return row;
  if (row.master_client_id && expiresAt <= nowMs()) {
    const updatedAt = nowIso();
    db.prepare(
      `UPDATE pdf_sync_sessions
          SET master_client_id = NULL,
              master_expires_at = NULL,
              is_playing = 0,
              current_time = 0,
              follower_audio_unlocked = 0,
              realtime_poll_started = 0,
              quiz_mode = 0,
              active_quiz_id = NULL,
              quiz_show_answers = 0,
              updated_at = ?
        WHERE pdf_id = ?`,
    ).run(updatedAt, row.pdf_id);
    return {
      ...row,
      master_client_id: null,
      master_expires_at: null,
      is_playing: 0,
      current_time: 0,
      follower_audio_unlocked: 0,
      realtime_poll_started: 0,
      quiz_mode: 0,
      active_quiz_id: null,
      quiz_show_answers: 0,
      updated_at: updatedAt,
    };
  }
  return row;
}

/**
 * Hand the master role to a (possibly new) client. Resets `lastUpdateSeq` so that a
 * fresh master's own seq counter (which always starts from a small number on its end)
 * isn't immediately treated as stale leftover state from whichever previous master last
 * held the role.
 */
function claimMaster(session: SyncSessionState, clientId: string): void {
  session.masterClientId = clientId;
  session.masterExpiresAt = nowMs() + MASTER_TTL_MS;
  session.lastUpdateSeq = 0;
}

/** 這個 session 是否正在跑一份測驗（有學生可能正在作答）。 */
function quizInProgress(session: SyncSessionState): boolean {
  return session.quizMode && session.activeQuizId !== null;
}

function resetSyncMode(session: SyncSessionState): void {
  const endedQuizId = session.activeQuizId;
  const endedSessionId = session.quizSessionId;
  session.masterClientId = null;
  session.masterExpiresAt = 0;
  session.lastUpdateSeq = 0;
  session.isPlaying = false;
  session.currentTime = 0;
  session.followerAudioUnlocked = false;
  session.realtimePollStarted = false;
  session.quizMode = false;
  session.activeQuizId = null;
  session.quizShowAnswers = false;
  session.quizAllowReentry = false;
  session.quizReentryAllowedClients.clear();
  session.quizReentryAllowedCodes.clear();
  session.displayedQuestionId = null;
  session.aiAnswer = null;
  session.followerQuestions = [];
  session.quizProgress.clear();
  session.quizSessionId = null;
  session.quizEndsAt = null;
  session.followerAccess.clear();
  session.updatedAt = nowIso();
  emitQuizSessionEnded(session.pdfId, endedQuizId, endedSessionId);
}

function revokePdfShares(pdfId: string): void {
  db.prepare(`DELETE FROM pdf_shares WHERE pdf_id = ?`).run(pdfId);
}

function getPersistedSession(pdfId: string): SyncSessionRow | null {
  const row = db.prepare(`SELECT * FROM pdf_sync_sessions WHERE pdf_id = ?`).get(pdfId) as SyncSessionRow | undefined;
  return row ? clearPersistedMasterIfExpired(row) : null;
}

function upsertPersistedSession(session: SyncSessionState): void {
  const now = nowIso();
  const masterExpiresAt = session.masterClientId ? new Date(session.masterExpiresAt).toISOString() : null;
  db.prepare(
    `INSERT INTO pdf_sync_sessions (
       pdf_id, master_client_id, master_expires_at, page_number, is_playing, current_time,
       follower_audio_unlocked, realtime_poll_started, quiz_mode, active_quiz_id, quiz_show_answers,
       quiz_session_id, quiz_ends_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(pdf_id) DO UPDATE SET
       master_client_id = excluded.master_client_id,
       master_expires_at = excluded.master_expires_at,
       page_number = excluded.page_number,
       is_playing = excluded.is_playing,
       current_time = excluded.current_time,
       follower_audio_unlocked = excluded.follower_audio_unlocked,
       realtime_poll_started = excluded.realtime_poll_started,
       quiz_mode = excluded.quiz_mode,
       active_quiz_id = excluded.active_quiz_id,
       quiz_show_answers = excluded.quiz_show_answers,
       quiz_session_id = excluded.quiz_session_id,
       quiz_ends_at = excluded.quiz_ends_at,
       updated_at = excluded.updated_at`,
  ).run(
    session.pdfId,
    session.masterClientId,
    masterExpiresAt,
    session.pageNumber,
    session.isPlaying ? 1 : 0,
    session.currentTime,
    session.followerAudioUnlocked ? 1 : 0,
    session.realtimePollStarted ? 1 : 0,
    session.quizMode ? 1 : 0,
    session.activeQuizId,
    session.quizShowAnswers ? 1 : 0,
    session.quizSessionId,
    session.quizEndsAt === null ? null : new Date(session.quizEndsAt).toISOString(),
    now,
    session.updatedAt,
  );
}

function toQuestionResponse(question: SyncFollowerQuestion, displayName?: string | null): Omit<SyncFollowerQuestion, 'sub'> & {
  client_id: string;
  created_at: string;
  show_on_screen: boolean;
  display_name: string | null;
} {
  // Strip `sub` from the wire shape: it's the asker's Google account id and other
  // followers also receive this list when polling state, so only the resolved
  // display name should leave the server.
  const { sub: _sub, ...rest } = question;
  return {
    ...rest,
    client_id: question.clientId,
    created_at: question.createdAt,
    show_on_screen: false,
    display_name: displayName ?? null,
  };
}

function toQuizProgressResponse(progress: SyncQuizProgress, displayName?: string | null): {
  client_id: string;
  code: string | null;
  display_name: string | null;
  quiz_id: number;
  answered_count: number;
  total_questions: number;
  submitted: boolean;
  reentry_allowed: boolean;
  leaves: Array<{ left_at: string; away_ms: number | null }>;
  camera_error: SyncCameraError | null;
  updated_at: string;
} {
  return {
    client_id: progress.clientId,
    code: progress.code,
    display_name: displayName ?? null,
    quiz_id: progress.quizId,
    answered_count: progress.answeredCount,
    total_questions: progress.totalQuestions,
    submitted: progress.submitted,
    reentry_allowed: progress.reentryAllowed,
    leaves: progress.leaves.map((leave) => ({ left_at: leave.leftAt, away_ms: leave.awayMs })),
    camera_error: progress.cameraError,
    updated_at: progress.updatedAt,
  };
}

function toAiAnswerResponse(answer: SyncAiAnswer | null): (SyncAiAnswer & { question_ids: string[]; created_at: string }) | null {
  if (!answer) return null;
  return {
    ...answer,
    question_ids: answer.questionIds,
    created_at: answer.createdAt,
  };
}

/**
 * 這個 follower 在進行中的場次是否已經交卷（伺服器上有未被重開的正式作答）。清掉 localStorage、
 * 換瀏覽器或開第二個分頁的學生，本機沒有完成旗標，靠這個欄位顯示已交卷而不是再考一次。
 */
function attemptSubmittedFor(session: SyncSessionState, role: SyncRole, clientId: string | undefined, sub: string | null): boolean {
  if (role !== 'follower' || !clientId || !session.quizMode || !session.quizSessionId) return false;
  if (isReentryAllowedFor(session, clientId)) return false;
  return hasSubmittedAttempt(session.quizSessionId, {
    clientId,
    sub,
    code: session.userCodes.get(clientId) ?? null,
  });
}

function buildStateResponse(session: SyncSessionState, pdfId: string, role: SyncRole, clientId?: string, sub: string | null = null) {
  // Resolve askers' Google `sub` to account display names in one batch (name → email fallback);
  // anonymous askers stay null and the client falls back to their manual code / 「匿名」.
  const questionNames = getAccountDisplayNames(session.followerQuestions.map((q) => q.sub));
  const followerQuestions = session.followerQuestions.map((q) =>
    toQuestionResponse(q, q.sub ? questionNames.get(q.sub) ?? null : null),
  );
  return {
    pdf_id: pdfId,
    role,
    user_code: clientId ? (session.userCodes.get(clientId) ?? null) : null,
    master_client_id: session.masterClientId,
    page_number: session.pageNumber,
    is_playing: session.isPlaying,
    current_time: session.currentTime,
    follower_audio_unlocked: session.followerAudioUnlocked,
    realtime_poll_started: session.realtimePollStarted,
    quiz_mode: session.quizMode,
    active_quiz_id: session.activeQuizId,
    quiz_session_id: session.quizSessionId,
    quiz_ends_at: session.quizEndsAt === null ? null : new Date(session.quizEndsAt).toISOString(),
    quiz_show_answers: session.quizShowAnswers,
    quiz_allow_reentry: clientId ? isReentryAllowedFor(session, clientId) : false,
    quiz_attempt_submitted: attemptSubmittedFor(session, role, clientId, sub),
    quiz_access_required: quizAccessRequired(session),
    quiz_access_verified: clientId ? quizAccessVerified(session.quizSessionId, clientId, sub) : false,
    follower_questions: followerQuestions,
    questions: followerQuestions,
    displayed_question_id: session.displayedQuestionId,
    quiz_progress: (() => {
      const active = Array.from(session.quizProgress.values()).filter((p) => p.quizId === session.activeQuizId);
      const names = getAccountDisplayNames(active.map((p) => p.sub));
      return active.map((p) => toQuizProgressResponse(p, p.sub ? names.get(p.sub) ?? null : null));
    })(),
    ai_answer: toAiAnswerResponse(session.aiAnswer),
    updated_at: session.updatedAt,
    master_expires_at: session.masterClientId ? new Date(session.masterExpiresAt).toISOString() : null,
    online_count: onlineClientCount(session),
    cursor_x: session.cursorX,
    cursor_y: session.cursorY,
    drawing_page_number: session.drawingPageNumber,
    drawing_json: session.drawingJson,
  };
}

/**
 * 目前「正在進行」的測驗 id（測驗模式中的 active_quiz_id；非測驗時則要 master 在線），給測驗清單判斷唯讀學生能否看到
 * 不公開的測驗。必須看記憶體中的 session：master 靠輪詢 GET /sync/state 續租只更新記憶體，資料庫
 * 的 master_expires_at 停在最後一次寫入（join／換頁）後 10 分鐘。老師開測驗後不換頁，十分鐘後
 * 資料庫就顯示「已過期」，學生一重新抓清單，作答中的測驗就從清單消失、被踢出作答畫面
 *（使用者回報，2026-10-21，`_X77oTTrEG` 測驗 33）。
 */
export function getLiveActiveQuizId(pdfId: string): number | null {
  const session = getSession(pdfId);
  // 測驗進行中不看主控權：老師關掉分頁、切去別份簡報或裝置休眠超過租約，測驗並沒有結束（getSession
  // 也刻意保留場次）。原本這裡要求 master 未逾期，老師離開 10 分鐘後非公開的測驗就從學生清單消失，
  // 學生切回分頁、重整、重開或晚到時題目全不見、也無法交卷（e2e/specs/quiz-teacher-away.spec.ts）。
  if (quizInProgress(session)) return session.activeQuizId;
  if (!session.masterClientId || session.masterExpiresAt <= nowMs()) return null;
  return session.activeQuizId ?? null;
}

/** 目前進行中的測驗場次（測驗 id＋場次 id）；沒有就回 null。草稿 API 只接受進行中場次的草稿。 */
export function getLiveQuizSession(pdfId: string): { quizId: number; sessionId: string } | null {
  const session = getSession(pdfId);
  if (!session.quizMode || session.activeQuizId === null || !session.quizSessionId) return null;
  return { quizId: session.activeQuizId, sessionId: session.quizSessionId };
}

export interface QuizSessionEnded {
  pdfId: string;
  quizId: number;
  sessionId: string;
}

type QuizSessionEndedListener = (ended: QuizSessionEnded) => void;
const quizSessionEndedListeners: QuizSessionEndedListener[] = [];

/**
 * 測驗場次結束（老師結束測驗、換一份測驗、重新開始同一份、或整個同步被重設）時通知。測驗路由用它
 * 把該場次沒有正式作答的草稿自動提交（docs/quiz-robustness-fixes.md #16）。以註冊的方式而不是直接
 * import，是因為測驗路由本來就 import 這支檔案，反過來 import 會形成循環。
 */
export function onQuizSessionEnded(listener: QuizSessionEndedListener): () => void {
  quizSessionEndedListeners.push(listener);
  return () => {
    const idx = quizSessionEndedListeners.indexOf(listener);
    if (idx >= 0) quizSessionEndedListeners.splice(idx, 1);
  };
}

function emitQuizSessionEnded(pdfId: string, quizId: number | null, sessionId: string | null): void {
  if (quizId === null || !sessionId) return;
  for (const listener of quizSessionEndedListeners) {
    try {
      listener({ pdfId, quizId, sessionId });
    } catch {
      // 自動提交失敗不能擋住老師結束測驗；學生端仍會在結束時自己送出作答。
    }
  }
}

function getSession(pdfId: string): SyncSessionState {
  const hit = sessions.get(pdfId);
  if (hit) {
    pruneExpiredClients(hit);
    endQuizIfOverTime(hit);
    const now = nowMs();
    // master 逾期通常只代表老師那個分頁暫時沒在推狀態（被瀏覽器凍結、切到別份簡報、裝置休眠）。
    // 測驗進行中不能因此 resetSyncMode——那會把 quiz_mode/active_quiz_id/quiz_session_id 與
    // quizProgress 全部清掉，學生立刻被強制交卷（可能是空白卷）、而且回不來（share-join 吃 409）、
    // 老師的「測驗中的學員」也變空。測驗期間保留整個場次，只讓 master 維持逾期狀態，由老師的
    // 下一次輪詢（見 GET /sync/state 的 keep-alive）或下一次推狀態重新取得主控權。
    if (hit.masterClientId && hit.masterExpiresAt <= now && !quizInProgress(hit)) {
      resetSyncMode(hit);
      upsertPersistedSession(hit);
    }
    return hit;
  }
  const persisted = getPersistedSession(pdfId);
  const created: SyncSessionState = {
    pdfId,
    masterClientId: persisted?.master_client_id ?? null,
    masterExpiresAt: persisted ? rowToExpiresAt(persisted) : 0,
    userCodes: new Map<string, string>(),
    followerAccess: new Map<string, SyncJoinAccess>(),
    clients: new Map(),
    pageNumber: persisted?.page_number ?? 1,
    isPlaying: Boolean(persisted?.is_playing),
    currentTime: persisted?.current_time ?? 0,
    followerAudioUnlocked: Boolean(persisted?.follower_audio_unlocked),
    realtimePollStarted: Boolean(persisted?.realtime_poll_started),
    quizMode: Boolean(persisted?.quiz_mode),
    activeQuizId: persisted?.active_quiz_id ?? null,
    // 從 DB 還原場次 id：重啟後 quiz_mode／active_quiz_id 會還原，場次 id 若歸零，學生的
    // sessionKey 就從 `<quizId>:qs-…` 退化成 `<quizId>:`，與舊場次的 proctor 旗標撞鍵。
    quizSessionId: persisted?.quiz_session_id ?? null,
    quizEndsAt: persisted?.quiz_ends_at ? Date.parse(persisted.quiz_ends_at) : null,
    quizShowAnswers: Boolean(persisted?.quiz_show_answers),
    quizAllowReentry: false,
    quizReentryAllowedClients: new Set<string>(),
    quizReentryAllowedCodes: new Set<string>(),
    followerQuestions: [],
    displayedQuestionId: null,
    aiAnswer: null,
    quizProgress: new Map<string, SyncQuizProgress>(),
    updatedAt: persisted?.updated_at ?? nowIso(),
    cursorX: null,
    cursorY: null,
    drawingPageNumber: null,
    drawingJson: null,
    lastUpdateSeq: 0,
  };
  sessions.set(pdfId, created);
  // 伺服器重啟期間超過考試時間的測驗，第一次被讀到時就結束。
  endQuizIfOverTime(created);
  return created;
}

/**
 * 測驗超過考試時間就由伺服器結束，效果與老師按「結束」相同：清掉測驗欄位與進度、通知測驗路由把
 * 沒交卷的草稿自動提交；學生端看到 active_quiz_id 變 null 會自己交卷並回到播放頁。老師不在（關掉
 * 分頁、休眠）時測驗原本永遠不會結束，這是它的終點。
 */
function endQuizIfOverTime(session: SyncSessionState): boolean {
  if (!quizInProgress(session) || session.quizEndsAt === null || session.quizEndsAt > nowMs()) return false;
  const endedQuizId = session.activeQuizId;
  const endedSessionId = session.quizSessionId;
  session.quizMode = false;
  session.activeQuizId = null;
  session.quizShowAnswers = false;
  session.quizAllowReentry = false;
  session.quizReentryAllowedClients.clear();
  session.quizReentryAllowedCodes.clear();
  session.quizProgress.clear();
  session.quizSessionId = null;
  session.quizEndsAt = null;
  session.updatedAt = nowIso();
  upsertPersistedSession(session);
  emitQuizSessionEnded(session.pdfId, endedQuizId, endedSessionId);
  return true;
}

/** 結束所有已超過考試時間的測驗（含還沒載入記憶體的）；回傳結束的簡報 id。測試也直接呼叫。 */
export function endOverTimeQuizzes(): string[] {
  const rows = db
    .prepare(`SELECT pdf_id FROM pdf_sync_sessions WHERE quiz_mode = 1 AND quiz_ends_at IS NOT NULL AND quiz_ends_at <= ?`)
    .all(new Date(nowMs()).toISOString()) as Array<{ pdf_id: string }>;
  const ended: string[] = [];
  for (const { pdf_id: pdfId } of rows) {
    // getSession 會先結束超時的測驗（不論是否已在記憶體中）。
    if (!quizInProgress(getSession(pdfId))) ended.push(pdfId);
  }
  return ended;
}

// ─── 考場驗證碼 ──────────────────────────────────────────────────────────────
// 開考後老師畫面顯示一組每 2 分鐘換一次的六位數，學生輸入正確才能開始作答，防止不在考場的人
// 從遠端進來考試。碼由伺服器金鑰＋場次 id＋時段算出（HMAC），不用另外存、重啟後不變；
// 驗證通過的學生記在 quiz_access_grants，草稿與交卷都要求已驗證（quizAccessDenied）。

/** 某場次在第 `windowIndex` 個時段的驗證碼（六位數字字串）。 */
export function quizAccessCodeFor(sessionId: string, windowIndex: number): string {
  const digest = crypto.createHmac('sha256', config.authSessionSecret).update(`quiz-access:${sessionId}:${windowIndex}`).digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

export function quizAccessWindowIndex(at = nowMs()): number {
  return Math.floor(at / QUIZ_ACCESS_CODE_WINDOW_MS);
}

function sessionRequiresAccessCode(sessionId: string | null): boolean {
  if (!sessionId) return false;
  return Boolean(db.prepare(`SELECT 1 FROM quiz_access_sessions WHERE session_id = ?`).get(sessionId));
}

function quizAccessRequired(session: SyncSessionState): boolean {
  return quizInProgress(session) && sessionRequiresAccessCode(session.quizSessionId);
}

function quizAccessVerified(sessionId: string | null, clientId: string, sub: string | null): boolean {
  if (!sessionId) return false;
  return Boolean(
    db.prepare(`SELECT 1 FROM quiz_access_grants WHERE session_id = ? AND (client_id = ? OR (? IS NOT NULL AND sub = ?)) LIMIT 1`)
      .get(sessionId, clientId, sub, sub),
  );
}

/**
 * 這個場次要求考場驗證碼、而這位學生（client 或登入帳號）還沒驗證過：草稿與交卷都要擋。
 * 不要求驗證碼的場次（含沒有經過同步開考的舊資料）一律放行。
 */
export function quizAccessDenied(sessionId: string, clientId: string, sub: string | null): boolean {
  return sessionRequiresAccessCode(sessionId) && !quizAccessVerified(sessionId, clientId, sub);
}

/** 錯誤次數：key → { window, count }，換時段自動歸零。 */
const quizAccessFailures = new Map<string, { window: number; count: number }>();

function failuresFor(key: string, window: number): number {
  const hit = quizAccessFailures.get(key);
  return hit && hit.window === window ? hit.count : 0;
}

function recordFailure(key: string, window: number): void {
  quizAccessFailures.set(key, { window, count: failuresFor(key, window) + 1 });
  if (quizAccessFailures.size > 10_000) {
    for (const [k, v] of quizAccessFailures) if (v.window < window) quizAccessFailures.delete(k);
  }
}

function examDurationMs(quizId: number): number {
  const row = db.prepare(`SELECT exam_duration_minutes FROM quiz_sets WHERE id = ?`).get(quizId) as { exam_duration_minutes: number | null } | undefined;
  const minutes = row?.exam_duration_minutes && row.exam_duration_minutes > 0 ? row.exam_duration_minutes : DEFAULT_EXAM_DURATION_MINUTES;
  return Math.min(minutes, MAX_EXAM_DURATION_MINUTES) * 60_000;
}

function roleFor(session: SyncSessionState, clientId: string, isOwner = false): SyncRole {
  return isOwner || session.masterClientId === clientId ? 'master' : 'follower';
}

/**
 * Drop a client's quiz progress entry — unless it belongs to the currently active quiz.
 * Once a student has entered the answering screen, their row must stay on the master's
 * progress list for the whole quiz (so the teacher can still see them and grant reentry),
 * even if their tab times out of CLIENT_TTL_MS (backgrounded/throttled tab, closed tab,
 * network drop) or they call /sync/leave. Active-quiz entries are lifecycle-managed by the
 * quiz itself instead: starting/switching a quiz and resetSyncMode() clear quizProgress.
 */
function deleteQuizProgressUnlessActive(session: SyncSessionState, clientId: string): void {
  const progress = session.quizProgress.get(clientId);
  if (!progress || session.activeQuizId === null || progress.quizId !== session.activeQuizId) {
    session.quizProgress.delete(clientId);
  }
}

function pruneExpiredClients(session: SyncSessionState): void {
  const now = nowMs();
  for (const [clientId, expiresAt] of session.clients.entries()) {
    if (expiresAt <= now) {
      session.clients.delete(clientId);
      deleteQuizProgressUnlessActive(session, clientId);
      // userCodes/followerAccess are also per-client state, but unlike clients/quizProgress
      // they were never pruned here — only /sync/leave deleted a single client's entry.
      // Most disconnects (tab closed, network drop) never reach /sync/leave, so without this
      // these two maps grow without bound for the lifetime of the in-memory session (i.e.
      // until the PDF is deleted or the server restarts), even though the client itself has
      // long since timed out of every other piece of bookkeeping.
      session.userCodes.delete(clientId);
      session.followerAccess.delete(clientId);
    }
  }
}

/** 這個 client 是否獲准重新進入：直接點名的 client_id，或它目前登記的代碼被點名。 */
function isReentryAllowedFor(session: SyncSessionState, clientId: string): boolean {
  if (session.quizReentryAllowedClients.has(clientId)) return true;
  const code = session.userCodes.get(clientId);
  return Boolean(code) && session.quizReentryAllowedCodes.has(code as string);
}

/**
 * 同一代碼換了 client（關掉瀏覽器、從 LINE 重開連結、分頁被回收）時，把舊 client 的那一列併進新的：
 * 離開紀錄合併、重進許可延續，老師名單上同一個學生只有一列，按「允許重新進入」也按得到現在這個 client。
 */
function adoptProgressFromSameCode(
  session: SyncSessionState,
  clientId: string,
  code: string,
  quizId: number,
): { leaves: SyncQuizLeave[]; reentryAllowed: boolean } {
  let leaves: SyncQuizLeave[] = [];
  let reentryAllowed = false;
  for (const [otherId, other] of session.quizProgress.entries()) {
    if (otherId === clientId || other.quizId !== quizId || other.code !== code) continue;
    leaves = mergeQuizLeaves(leaves, other.leaves);
    reentryAllowed = reentryAllowed || other.reentryAllowed;
    if (session.quizReentryAllowedClients.has(otherId)) session.quizReentryAllowedClients.add(clientId);
    session.quizProgress.delete(otherId);
  }
  return { leaves, reentryAllowed };
}

function touchClient(session: SyncSessionState, clientId: string): void {
  pruneExpiredClients(session);
  session.clients.set(clientId, nowMs() + CLIENT_TTL_MS);
}

function onlineClientCount(session: SyncSessionState): number {
  pruneExpiredClients(session);
  return session.clients.size;
}

export async function registerSyncRoutes(app: FastifyInstance): Promise<void> {
  const overTimeSweep = setInterval(() => {
    try {
      endOverTimeQuizzes();
    } catch {
      // 下一輪再試；學生或老師輪詢時 getSession 也會結束超時的測驗。
    }
  }, QUIZ_EXPIRY_SWEEP_MS);
  overTimeSweep.unref();
  app.addHook('onClose', async () => clearInterval(overTimeSweep));
  const ClientBodySchema = z.object({
    client_id: z.string().trim().min(1).max(128),
    user_code: z.string().trim().min(1).max(128).optional(),
  });
  const ShareJoinBodySchema = z.object({
    client_id: z.string().trim().min(1).max(128),
  });
  const FollowerQuestionBodySchema = z.object({
    client_id: z.string().trim().min(1).max(128),
    user_code: z.string().trim().max(128).optional(),
    question: z.string().trim().min(1).max(500),
  });
  const MasterQuestionActionBodySchema = z.object({ client_id: z.string().trim().min(1).max(128) });
  const DeleteQuestionBodySchema = z.object({
    client_id: z.string().trim().min(1).max(128),
    question_id: z.string().trim().min(1).max(128),
  });
  const QuizProgressBodySchema = z.object({
    client_id: z.string().trim().min(1).max(128),
    // Followers join through share-join, which carries no code, so the progress report is the one
    // place a student's code reaches the session — without it the teacher's list shows login names.
    user_code: z.string().trim().max(128).optional(),
    quiz_id: z.number().int().positive(),
    answered_count: z.number().int().min(0),
    total_questions: z.number().int().min(0),
    submitted: z.boolean().optional(),
    reentry_allowed: z.boolean().optional(),
    leaves: z
      .array(z.object({ left_at: z.string().datetime(), away_ms: z.number().int().min(0).nullable() }))
      .max(MAX_QUIZ_LEAVES)
      .optional(),
    // 問答題相機失敗時回報原因；之後照片上傳成功就回報 null 清掉。沒帶就維持原狀。
    camera_error: z.enum(['unsupported', 'denied']).nullable().optional(),
    // 回報這筆的作答頁是何時打開的。比它更早、仍「尚未返回」的離開是舊頁面（離開後重新載入／關掉重開）
    // 留下的，舊頁面不會再補返回時間，伺服器以這個時刻當作回來（見 closeLeavesBeforePageLoad）。
    page_loaded_at: z.string().datetime().optional(),
  });
  const AiAnswerSchema = z.object({ answer: z.string().min(1).max(2000) });
  const UpdateBodySchema = z.object({
    client_id: z.string().trim().min(1).max(128),
    page_number: z.number().int().min(1),
    is_playing: z.boolean(),
    current_time: z.number().min(0),
    follower_audio_unlocked: z.boolean().optional(),
    realtime_poll_started: z.boolean().optional(),
    quiz_mode: z.boolean().optional(),
    active_quiz_id: z.number().int().positive().nullable().optional(),
    quiz_show_answers: z.boolean().optional(),
    quiz_allow_reentry: z.boolean().optional(),
    // 老師「開始測驗」時帶上，強制重新產生 quiz_session_id（即使重開同一份測驗也視為全新一次），
    // 讓之前作答過/被鎖定的學生不會因舊 sessionKey 而進不去。
    quiz_session_reset: z.boolean().optional(),
    cursor_x: z.number().min(0).max(1).nullable().optional(),
    cursor_y: z.number().min(0).max(1).nullable().optional(),
    drawing_page_number: z.number().int().min(1).nullable().optional(),
    drawing_json: z.string().max(2_000_000).nullable().optional(),
    // Monotonically increasing per-client push counter; see SyncSessionState.lastUpdateSeq.
    seq: z.number().int().min(0).optional(),
  });
  const StateQuerySchema = z.object({
    client_id: z.string().trim().min(1).max(128).optional(),
    // 學生端輪詢時帶上代碼：已結束畫面的新 client 沒有其他機會登記代碼，而重進許可要靠代碼比對。
    user_code: z.string().trim().max(128).optional(),
  });

  app.post('/api/pdfs/:id/sync/join', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = ClientBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync join request'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    // master（主控）角色的定義：只有「自己的簡報」——即簡報擁有者，或擁有者指定的共同擁有者
    // （ACL 的 owner 授權）——按下同步模式才會成為 master。其他所有人（唯讀訪客、public_editable
    // 協作者、read_write 授權者）一律是 follower，改走下方的 /sync/share-join。因此這裡的門檻用
    // hasOwnerAccess() 而非 canEditPdf()：即使是有編輯權限的協作者，也不能透過本端點搶下主控權
    // （會被導向以 follower 身分加入）。
    if (!hasOwnerAccess(request, id, pdfRow)) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '只有簡報擁有者可取得同步主控權'));
    }
    const { client_id: clientId, user_code: userCode } = parsedBody.data;
    const session = getSession(id);
    const isNew = !session.clients.has(clientId);
    touchClient(session, clientId);
    if (userCode) session.userCodes.set(clientId, userCode);
    if (!session.masterClientId || session.masterExpiresAt <= nowMs() || session.masterClientId !== clientId) {
      claimMaster(session, clientId);
      session.updatedAt = nowIso();
      upsertPersistedSession(session);
    }
    if (isNew) {
      db.prepare(`INSERT INTO sync_attendees (pdf_id, client_id, user_code, joined_at) VALUES (?, ?, ?, ?)`)
        .run(id, clientId, userCode ?? null, nowIso());
    }
    return reply.send(buildStateResponse(session, id, roleFor(session, clientId, true), clientId));
  });

  app.post('/api/pdfs/:id/sync/share-join', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = ShareJoinBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid shared sync join request'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const shareToken = shareTokenFromRequest(request);
    // 以 follower（唯讀跟隨）身分加入直播同步的門檻：持有有效分享 token，或本來就能讀
    // 這份簡報（例如 public visibility，靠 QR/網址觀看但 token 沒帶到的情況）。master
    // 主控權仍只在 /sync/join 以 canEditPdf 把關，唯讀觀看者拿不到主控。
    if (!hasValidShareTokenForPdf(id, shareToken) && !canReadPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限加入此簡報的同步階段'));
    }
    const { client_id: clientId } = parsedBody.data;
    const session = getSession(id);
    const isNew = !session.clients.has(clientId);
    touchClient(session, clientId);
    // 測驗進行中一律放行：學生離開（重整、切 App、鎖屏、斷線）後要回到自己的考卷，不該因為老師
    // 那端剛好沒在推狀態、master 租約過期而被擋在外面——那正是「離開後回不到測驗中」的成因。
    if (!quizInProgress(session) && (!session.masterClientId || session.masterExpiresAt <= nowMs())) {
      return reply.code(409).send(errorResponse('SYNC_NOT_ACTIVE', '原使用者尚未開啟定步模式'));
    }
    if (session.masterClientId === clientId) {
      return reply.send(buildStateResponse(session, id, roleFor(session, clientId), clientId, sessionSub(request)));
    }
    session.followerAccess.set(clientId, 'share');
    session.updatedAt = nowIso();
    if (isNew) {
      db.prepare(`INSERT INTO sync_attendees (pdf_id, client_id, user_code, joined_at) VALUES (?, ?, ?, ?)`)
        .run(id, clientId, null, nowIso());
    }
    return reply.send(buildStateResponse(session, id, 'follower', clientId, sessionSub(request)));
  });

  app.post('/api/pdfs/:id/sync/state', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = UpdateBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync state request'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const {
      client_id: clientId,
      page_number: pageNumber,
      is_playing: isPlaying,
      current_time: currentTime,
      follower_audio_unlocked: followerAudioUnlocked,
      realtime_poll_started: realtimePollStarted,
      quiz_mode: quizMode,
      active_quiz_id: activeQuizId,
      quiz_show_answers: quizShowAnswers,
      quiz_allow_reentry: quizAllowReentry,
      quiz_session_reset: quizSessionReset,
      cursor_x: cursorX,
      cursor_y: cursorY,
      drawing_page_number: drawingPageNumber,
      drawing_json: drawingJson,
      seq,
    } = parsedBody.data;
    const session = getSession(id);
    touchClient(session, clientId);
    if (!session.masterClientId || session.masterExpiresAt <= nowMs()) {
      // 取得主控權與 /sync/join 走相同的擁有者門檻：master 只屬於簡報擁有者與共同擁有者，不能讓
      // 其他人（即使是 public_editable 協作者）繞過 /sync/join 直接呼叫這個端點、在沒有 master 的
      // 空窗期搶下主控權。
      if (!hasOwnerAccess(request, id, pdfRow)) {
        return reply.code(403).send(errorResponse('FORBIDDEN', '只有簡報擁有者可取得同步主控權'));
      }
      claimMaster(session, clientId);
    }
    if (session.masterClientId !== clientId) {
      if (!hasOwnerAccess(request, id, pdfRow)) {
        return reply.code(403).send(errorResponse('SYNC_NOT_MASTER', 'Only master can update sync state'));
      }
      claimMaster(session, clientId);
    }
    // 同一個 master client 的三個並行推送來源（換頁/播放 effect、節流後的繪圖推送、節流後的
    // 游標推送）送出的請求，網路到達順序不保證與送出順序一致；帶 seq 的請求若比目前已套用的
    // 更舊，整批忽略，避免較新的狀態被較晚到達、但實際更舊的請求悄悄覆蓋回去。
    if (typeof seq === 'number' && seq < session.lastUpdateSeq) {
      return reply.send({ ok: true, role: 'master', updated_at: session.updatedAt });
    }
    if (typeof seq === 'number') session.lastUpdateSeq = seq;
    session.masterExpiresAt = nowMs() + MASTER_TTL_MS;
    session.pageNumber = pageNumber;
    session.isPlaying = isPlaying;
    session.currentTime = currentTime;
    if (typeof followerAudioUnlocked === 'boolean') session.followerAudioUnlocked = followerAudioUnlocked;
    if (typeof realtimePollStarted === 'boolean') session.realtimePollStarted = realtimePollStarted;
    const previousActiveQuizId = session.activeQuizId;
    const previousQuizSessionId = session.quizSessionId;
    // 即時投票（PlayPage）借用同一組欄位：active_quiz_id 載「正在顯示的投票 id」、
    // quiz_show_answers 載「是否公布投票結果」，而它從不送 quiz_mode。老師同時開著投影頁與測驗頁
    // 時兩個分頁會互相搶 master（擁有者可直接 claimMaster），投影頁的心跳就把 active_quiz_id 推成
    // null，整場測驗被清掉、全班被強制交卷並導離。因此測驗進行中只接受明確帶 quiz_mode 的推送
    //（測驗頁一定會送），投影頁的心跳不動測驗欄位。
    const quizFieldsAllowed = typeof quizMode === 'boolean' || !quizInProgress(session);
    if (quizFieldsAllowed && typeof activeQuizId !== 'undefined') session.activeQuizId = activeQuizId;
    if (quizFieldsAllowed && typeof quizShowAnswers === 'boolean') session.quizShowAnswers = quizShowAnswers;
    if (typeof quizAllowReentry === 'boolean') session.quizAllowReentry = quizAllowReentry;
    if (typeof quizMode === 'boolean') {
      session.quizMode = quizMode;
      if (!quizMode) {
        session.activeQuizId = null;
        session.quizShowAnswers = false;
        session.quizAllowReentry = false;
        session.quizReentryAllowedClients.clear();
        session.quizReentryAllowedCodes.clear();
      }
    }
    // 換測驗（active_quiz_id 改變）或老師明確「開始測驗」（quiz_session_reset，即使重開同一份）
    // 都重新產生 session id 並清空進度，讓本次成為全新一次測驗、不受之前作答/鎖定影響。
    if (
      session.activeQuizId !== previousActiveQuizId ||
      (quizSessionReset === true && session.activeQuizId)
    ) {
      session.quizProgress.clear();
      session.quizAllowReentry = false;
      session.quizReentryAllowedClients.clear();
      session.quizReentryAllowedCodes.clear();
      session.quizSessionId = session.activeQuizId
        ? `qs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
        : null;
      // 新的一場測驗從現在起算考試時間；即時投票（不帶 quiz_mode）不會自動結束。
      session.quizEndsAt = quizInProgress(session) && session.activeQuizId !== null
        ? nowMs() + examDurationMs(session.activeQuizId)
        : null;
      if (quizInProgress(session) && session.activeQuizId !== null && session.quizSessionId) {
        const quizRow = db.prepare(`SELECT require_access_code FROM quiz_sets WHERE id = ?`).get(session.activeQuizId) as { require_access_code: number | null } | undefined;
        if (quizRow && quizRow.require_access_code !== 0) {
          db.prepare(`INSERT OR IGNORE INTO quiz_access_sessions (session_id, pdf_id, quiz_id, created_at) VALUES (?, ?, ?, ?)`)
            .run(session.quizSessionId, id, session.activeQuizId, nowIso());
        }
      }
      emitQuizSessionEnded(id, previousActiveQuizId, previousQuizSessionId);
    }
    if (!quizInProgress(session)) session.quizEndsAt = null;
    if (typeof cursorX !== 'undefined') session.cursorX = cursorX;
    if (typeof cursorY !== 'undefined') session.cursorY = cursorY;
    if (typeof drawingPageNumber !== 'undefined') session.drawingPageNumber = drawingPageNumber;
    if (typeof drawingJson !== 'undefined') session.drawingJson = drawingJson;
    session.updatedAt = nowIso();
    upsertPersistedSession(session);
    return reply.send({ ok: true, role: 'master', updated_at: session.updatedAt });
  });

  app.get('/api/pdfs/:id/sync/state', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedQuery = StateQuerySchema.safeParse(request.query);
    if (!parsedParams.success || !parsedQuery.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync query request'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const clientId = parsedQuery.data.client_id;
    const session = getSession(id);
    const ownerAccess = hasOwnerAccess(request, id, pdfRow);
    if (clientId) {
      touchClient(session, clientId);
      if (parsedQuery.data.user_code) session.userCodes.set(clientId, parsedQuery.data.user_code);
      // Keep-alive: renew master TTL while master is actively polling so the
      // role does not expire during an idle-but-watching session (no page changes).
      // 擁有者的輪詢連「已經逾期」的租約也能續回去：原本的 `> nowMs()` 讓逾期變成不可逆，老師
      // 的分頁被凍結超過 TTL 後即使恢復輪詢也救不回來，非得做一個會推狀態的動作才行。
      if (session.masterClientId === clientId && (ownerAccess || session.masterExpiresAt > nowMs())) {
        session.masterExpiresAt = nowMs() + MASTER_TTL_MS;
      }
    }
    const role = clientId ? roleFor(session, clientId, ownerAccess) : 'follower';
    return reply.send(buildStateResponse(session, id, role, clientId, sessionSub(request)));
  });

  // 老師（擁有者）取得目前的考場驗證碼，投影在測驗頁右側。
  app.get('/api/pdfs/:id/sync/quiz/access-code', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid pdf id'));
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!hasOwnerAccess(request, id, pdfRow)) return reply.code(403).send(errorResponse('FORBIDDEN', '只有簡報擁有者可以查看考場驗證碼'));
    const session = getSession(id);
    if (!quizInProgress(session) || !session.quizSessionId) {
      return reply.code(409).send(errorResponse('QUIZ_NOT_ACTIVE', '目前沒有進行中的測驗'));
    }
    const now = nowMs();
    const window = quizAccessWindowIndex(now);
    return reply.send({
      required: quizAccessRequired(session),
      code: quizAccessCodeFor(session.quizSessionId, window),
      expires_at: new Date((window + 1) * QUIZ_ACCESS_CODE_WINDOW_MS).toISOString(),
      window_ms: QUIZ_ACCESS_CODE_WINDOW_MS,
      server_time: new Date(now).toISOString(),
    });
  });

  // 老師延長考試時間（預設 30 分鐘）：從目前的結束時刻往後延；已過時刻（伺服器還沒來得及結束）就從現在起算。
  app.post('/api/pdfs/:id/sync/quiz/extend', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = z.object({ minutes: z.number().int().min(1).max(MAX_EXAM_DURATION_MINUTES).default(30) }).safeParse(request.body ?? {});
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid extend request'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!hasOwnerAccess(request, id, pdfRow)) return reply.code(403).send(errorResponse('FORBIDDEN', '只有簡報擁有者可以延長考試時間'));
    const session = getSession(id);
    if (!quizInProgress(session)) return reply.code(409).send(errorResponse('QUIZ_NOT_ACTIVE', '目前沒有進行中的測驗'));
    const now = nowMs();
    // 上限：從現在起最多 MAX_EXAM_DURATION_MINUTES，避免連按把考試延到好幾天後。
    const extended = Math.max(session.quizEndsAt ?? now, now) + parsedBody.data.minutes * 60_000;
    session.quizEndsAt = Math.min(extended, now + MAX_EXAM_DURATION_MINUTES * 60_000);
    session.updatedAt = nowIso();
    upsertPersistedSession(session);
    return reply.send({ quiz_ends_at: new Date(session.quizEndsAt).toISOString() });
  });

  // 學生輸入考場驗證碼。接受目前與上一個時段的碼（剛好在輸入時換碼也不會失敗）。
  app.post('/api/pdfs/:id/sync/quiz/access-code/verify', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = z.object({
      client_id: z.string().trim().min(1).max(200),
      code: z.string().trim().max(20),
      user_code: z.string().trim().max(128).optional(),
    }).safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid access code request'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    const sub = sessionSub(request);
    if (!hasValidShareTokenForPdf(id, shareTokenFromRequest(request)) && !canReadPdf(sub, pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限參加此簡報的測驗'));
    }
    const session = getSession(id);
    if (!quizInProgress(session) || !session.quizSessionId) {
      return reply.code(409).send(errorResponse('QUIZ_NOT_ACTIVE', '目前沒有進行中的測驗'));
    }
    const sessionId = session.quizSessionId;
    const { client_id: clientId, code, user_code: userCode } = parsedBody.data;
    if (!quizAccessRequired(session) || quizAccessVerified(sessionId, clientId, sub)) return reply.send({ ok: true });
    const window = quizAccessWindowIndex();
    const who = `${sessionId}:${sub ?? `client:${clientId}`}`;
    const ipKey = `${sessionId}:ip:${request.ip}`;
    if (failuresFor(who, window) >= QUIZ_ACCESS_MAX_FAILURES || failuresFor(ipKey, window) >= QUIZ_ACCESS_MAX_FAILURES_PER_IP) {
      return reply.code(429).send(errorResponse('QUIZ_ACCESS_CODE_RATE_LIMITED', '輸入錯誤太多次，請等驗證碼更換後再試'));
    }
    const digits = code.replace(/\s+/g, '');
    const valid = /^\d{6}$/.test(digits)
      && [window, window - 1].some((w) => crypto.timingSafeEqual(Buffer.from(quizAccessCodeFor(sessionId, w)), Buffer.from(digits)));
    if (!valid) {
      recordFailure(who, window);
      recordFailure(ipKey, window);
      return reply.code(403).send(errorResponse('QUIZ_ACCESS_CODE_INVALID', '驗證碼不正確'));
    }
    db.prepare(`INSERT OR REPLACE INTO quiz_access_grants (session_id, client_id, sub, user_code, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(sessionId, clientId, sub, userCode || session.userCodes.get(clientId) || null, nowIso());
    return reply.send({ ok: true });
  });

  app.post('/api/pdfs/:id/sync/leave', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = ClientBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync leave request'));
    }
    const { id } = parsedParams.data;
    const { client_id: clientId } = parsedBody.data;
    const session = getSession(id);
    session.clients.delete(clientId);
    deleteQuizProgressUnlessActive(session, clientId);
    if (session.masterClientId === clientId) {
      resetSyncMode(session);
      revokePdfShares(id);
      upsertPersistedSession(session);
    }
    session.userCodes.delete(clientId);
    session.followerAccess.delete(clientId);
    return reply.send({ ok: true });
  });

  app.post('/api/pdfs/:id/sync/quiz/progress', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = QuizProgressBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync quiz progress request'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const { client_id: clientId, user_code: userCode, quiz_id: quizId, answered_count: answeredCount, total_questions: totalQuestions, submitted, reentry_allowed: reentryAllowed, leaves, camera_error: cameraError, page_loaded_at: pageLoadedAt } = parsedBody.data;
    const session = getSession(id);
    if (roleFor(session, clientId) !== 'follower') {
      return reply.code(403).send(errorResponse('SYNC_NOT_FOLLOWER', 'Only followers can report quiz progress'));
    }
    if (!session.quizMode || session.activeQuizId !== quizId) {
      return reply.code(409).send(errorResponse('SYNC_QUIZ_NOT_ACTIVE', 'No matching active quiz to report progress for'));
    }
    // 「允許重新進入」只有老師（簡報擁有者）能給。原本只檢查 client_id 是 follower，學生用自己的登入
    // 送 reentry_allowed:true 就能替自己解鎖（docs/quiz-robustness-fixes.md #1）。學生自己送 false
    //（用掉許可）仍然允許。
    const grantedByOwner = hasOwnerAccess(request, id, pdfRow);
    if (reentryAllowed === true && !grantedByOwner) {
      return reply.code(403).send(errorResponse('SYNC_REENTRY_OWNER_ONLY', 'Only the presentation owner can allow quiz re-entry'));
    }
    if (reentryAllowed === true) {
      // 老師的瀏覽器代學生送的這一筆只動許可：不更新學生的線上狀態、不把老師的帳號與代碼寫進學生那一列。
      const now = nowIso();
      const existing = session.quizProgress.get(clientId);
      const code = existing?.code ?? session.userCodes.get(clientId) ?? null;
      session.quizReentryAllowedClients.add(clientId);
      if (code) session.quizReentryAllowedCodes.add(code);
      if (session.quizSessionId) {
        reopenStudentAttempts(session.quizSessionId, { clientId, sub: existing?.sub ?? null, code }, now);
      }
      session.quizProgress.set(clientId, {
        clientId,
        code,
        sub: existing?.sub ?? null,
        quizId,
        answeredCount: existing?.quizId === quizId ? existing.answeredCount : answeredCount,
        totalQuestions: existing?.quizId === quizId ? existing.totalQuestions : totalQuestions,
        submitted: false,
        reentryAllowed: true,
        leaves: existing?.quizId === quizId ? existing.leaves : [],
        cameraError: existing?.quizId === quizId ? existing.cameraError : null,
        updatedAt: now,
      });
      session.updatedAt = now;
      return reply.send({ ok: true });
    }
    touchClient(session, clientId);
    if (userCode) {
      session.userCodes.set(clientId, userCode);
      // 加入時還沒有代碼的學生，測驗開始前才輸入：補上出席紀錄，老師名單才認得出來。
      db.prepare(`UPDATE sync_attendees SET user_code = ? WHERE pdf_id = ? AND client_id = ? AND user_code IS NULL`)
        .run(userCode, id, clientId);
    }
    const now = nowIso();
    const existing = session.quizProgress.get(clientId);
    // 老師按的是列表上那一筆的 client_id，學生若已離線，userCodes 早被清掉，代碼只剩進度列上有。
    const code = session.userCodes.get(clientId) ?? existing?.code ?? null;
    const adopted = code ? adoptProgressFromSameCode(session, clientId, code, quizId) : { leaves: [], reentryAllowed: false };
    if (reentryAllowed === false) {
      session.quizReentryAllowedClients.delete(clientId);
      if (code) session.quizReentryAllowedCodes.delete(code);
    }
    // 伺服器上已有這位學生本場的正式作答（沒被老師重開）＝已交卷。學生端的進度回報可能亂序到達，
    // 交卷前那一筆「答 3 題、未交卷」晚到時不能把老師名單翻回作答中（60 人同時作答模擬抓到）。
    const sub = sessionSub(request);
    const alreadySubmitted = Boolean(session.quizSessionId && hasSubmittedAttempt(session.quizSessionId, { clientId, sub, code }));
    const keepCount = alreadySubmitted && existing?.quizId === quizId;
    session.quizProgress.set(clientId, {
      clientId,
      code,
      sub,
      quizId,
      answeredCount: keepCount ? Math.max(answeredCount, existing.answeredCount) : answeredCount,
      totalQuestions,
      submitted: (submitted ?? false) || alreadySubmitted,
      reentryAllowed: reentryAllowed ?? existing?.reentryAllowed ?? adopted.reentryAllowed,
      leaves: closeLeavesBeforePageLoad(
        mergeQuizLeaves(
          mergeQuizLeaves(existing?.quizId === quizId ? existing.leaves : [], adopted.leaves),
          (leaves ?? []).map((leave) => ({ leftAt: leave.left_at, awayMs: leave.away_ms })),
        ),
        pageLoadedAt,
        Date.now(),
      ),
      cameraError: cameraError !== undefined ? cameraError : existing?.quizId === quizId ? existing.cameraError : null,
      updatedAt: now,
    });
    session.updatedAt = now;
    return reply.send({ ok: true });
  });

  app.post('/api/pdfs/:id/sync/questions', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = FollowerQuestionBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync question request'));
    }
    const { id } = parsedParams.data;
    if (!ensurePdfExists(id)) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const { client_id: clientId, user_code: userCode, question } = parsedBody.data;
    const session = getSession(id);
    if (userCode) session.userCodes.set(clientId, userCode);
    if (roleFor(session, clientId) !== 'follower') {
      return reply.code(403).send(errorResponse('SYNC_NOT_FOLLOWER', 'Only followers can submit questions'));
    }
    const now = nowIso();
    const sub = sessionSub(request);
    const item: SyncFollowerQuestion = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      clientId,
      code: userCode?.trim() || session.userCodes.get(clientId) || null,
      sub,
      question,
      createdAt: now,
    };
    session.followerQuestions = [item, ...session.followerQuestions].slice(0, 100);
    session.updatedAt = now;
    const displayName = sub ? getAccountDisplayNames([sub]).get(sub) ?? null : null;
    return reply.code(201).send(toQuestionResponse(item, displayName));
  });

  app.post('/api/pdfs/:id/sync/questions/toggle-display', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = MasterQuestionActionBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync question display request'));
    }
    const { id } = parsedParams.data;
    const { client_id: clientId } = parsedBody.data;
    const session = getSession(id);
    if (roleFor(session, clientId) !== 'master') {
      return reply.code(403).send(errorResponse('SYNC_NOT_MASTER', 'Only master can display follower questions'));
    }
    session.displayedQuestionId = session.displayedQuestionId ? null : session.followerQuestions[0]?.id ?? null;
    session.updatedAt = nowIso();
    return reply.send({ ok: true, displayed_question_id: session.displayedQuestionId });
  });

  app.post('/api/pdfs/:id/sync/questions/delete', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = DeleteQuestionBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync question delete request'));
    }
    const { id } = parsedParams.data;
    const { client_id: clientId, question_id: questionId } = parsedBody.data;
    const session = getSession(id);
    if (roleFor(session, clientId) !== 'master') {
      return reply.code(403).send(errorResponse('SYNC_NOT_MASTER', 'Only master can delete follower questions'));
    }
    session.followerQuestions = session.followerQuestions.filter((q) => q.id !== questionId);
    if (session.displayedQuestionId === questionId) session.displayedQuestionId = null;
    session.updatedAt = nowIso();
    return reply.send({ ok: true });
  });

  app.post('/api/pdfs/:id/sync/questions/clear', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = MasterQuestionActionBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync question clear request'));
    }
    const { id } = parsedParams.data;
    const { client_id: clientId } = parsedBody.data;
    const session = getSession(id);
    if (roleFor(session, clientId) !== 'master') {
      return reply.code(403).send(errorResponse('SYNC_NOT_MASTER', 'Only master can clear follower questions'));
    }
    session.followerQuestions = [];
    session.displayedQuestionId = null;
    session.updatedAt = nowIso();
    return reply.send({ ok: true });
  });

  app.post('/api/pdfs/:id/sync/questions/ai-answer', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = MasterQuestionActionBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync AI answer request'));
    }
    const { id } = parsedParams.data;
    const { client_id: clientId } = parsedBody.data;
    if (!ensurePdfExists(id)) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const session = getSession(id);
    if (roleFor(session, clientId) !== 'master') {
      return reply.code(403).send(errorResponse('SYNC_NOT_MASTER', 'Only master can ask AI to answer follower questions'));
    }
    const questions = session.followerQuestions.slice(0, 20).reverse();
    if (questions.length === 0) {
      return reply.code(400).send(errorResponse('NO_FOLLOWER_QUESTIONS', 'No follower questions to answer'));
    }
    const pageRow = db
      .prepare(`SELECT text_path, script_path FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, session.pageNumber) as { text_path?: string | null; script_path?: string | null } | undefined;
    const pdfRow = db.prepare(`SELECT title FROM pdfs WHERE id = ?`).get(id) as { title?: string | null } | undefined;
    try {
      const fs = await import('node:fs');
      const { safeJoinPdfPath } = await import('../../services/storage');
      const pageText = pageRow?.text_path ? await fs.promises.readFile(safeJoinPdfPath(id, pageRow.text_path), 'utf8').catch(() => '') : '';
      const pageScript = pageRow?.script_path ? await fs.promises.readFile(safeJoinPdfPath(id, pageRow.script_path), 'utf8').catch(() => '') : '';
      const syncLanguage = assistantLanguage(getRuntimeAiSettings().contentLanguage);
      const result = await callChatJSON({
        label: `sync-follower-questions-ai-answer ${id}`,
        schema: AiAnswerSchema,
        maxTokens: 1200,
        temperature: 0.3,
        messages: [
          {
            role: 'system',
            content: `你是${syncLanguage.name}課堂助教。請只輸出 JSON：{"answer":"..."}。請總結學生問題並直接回答，適合投影給全班看。\n${syncLanguage.closing}`,
          },
          {
            role: 'user',
            content: [
              `簡報標題：${pdfRow?.title?.trim() || '（未命名）'}`,
              `目前頁碼：${session.pageNumber}`,
              `頁面文字：${pageText.trim() || '（無）'}`,
              `頁面逐字稿：${pageScript.trim() || '（無）'}`,
              `學生問題：\n${questions.map((q, idx) => `${idx + 1}. ${q.code ? `[${q.code}] ` : ''}${q.question}`).join('\n')}`,
              '請先用一句話歸納問題主題，再用條列提供清楚回答。',
            ].join('\n\n'),
          },
        ],
      });
      const now = nowIso();
      session.aiAnswer = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        answer: result.data.answer.trim(),
        questionIds: questions.map((q) => q.id),
        createdAt: now,
      };
      session.displayedQuestionId = null;
      session.updatedAt = now;
      return reply.send(toAiAnswerResponse(session.aiAnswer));
    } catch (err) {
      request.log.error({ err, pdfId: id }, 'Failed to answer follower questions with AI');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to answer follower questions with AI'));
    }
  });

  // 隱藏目前廣播給全班的 AI 回答：清掉 session.aiAnswer，followers 端的 overlay 隨即消失。
  app.post('/api/pdfs/:id/sync/questions/clear-ai-answer', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = MasterQuestionActionBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync clear AI answer request'));
    }
    const { id } = parsedParams.data;
    const { client_id: clientId } = parsedBody.data;
    const session = getSession(id);
    if (roleFor(session, clientId) !== 'master') {
      return reply.code(403).send(errorResponse('SYNC_NOT_MASTER', 'Only master can hide the AI answer'));
    }
    session.aiAnswer = null;
    session.updatedAt = nowIso();
    return reply.send({ ok: true });
  });

  // POST /api/pdfs/:id/sync/questions/summarize
  app.post('/api/pdfs/:id/sync/questions/summarize', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    const parsedBody = MasterQuestionActionBodySchema.safeParse(request.body);
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid sync summarize request'));
    }
    const { id } = parsedParams.data;
    const { client_id: clientId } = parsedBody.data;
    if (!ensurePdfExists(id)) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const session = getSession(id);
    if (roleFor(session, clientId) !== 'master') {
      return reply.code(403).send(errorResponse('SYNC_NOT_MASTER', 'Only master can summarize follower questions'));
    }
    const questions = session.followerQuestions.slice(0, 50);
    if (questions.length === 0) {
      return reply.code(400).send(errorResponse('NO_FOLLOWER_QUESTIONS', 'No follower questions to summarize'));
    }
    const pdfRow = db.prepare(`SELECT title FROM pdfs WHERE id = ?`).get(id) as { title?: string | null } | undefined;
    try {
      const SummarizeQuestionsSchema = z.object({ summary: z.string().min(1).max(3000) });
      const summaryLanguage = assistantLanguage(getRuntimeAiSettings().contentLanguage);
      const result = await callChatJSON({
        label: `sync-follower-questions-summarize ${id}`,
        schema: SummarizeQuestionsSchema,
        maxTokens: 1500,
        temperature: 0.3,
        messages: [
          {
            role: 'system',
            content: `你是${summaryLanguage.name}課堂助教。請只輸出 JSON：{"summary":"..."}。請分析所有學生問題，用 Markdown 格式產生一份條列摘要，歸納主要問題類型與關鍵主題，適合課後回顧用。\n${summaryLanguage.closing}`,
          },
          {
            role: 'user',
            content: [
              `簡報標題：${pdfRow?.title?.trim() || '（未命名）'}`,
              `學生問題（共 ${questions.length} 則）：\n${questions.map((q, idx) => `${idx + 1}. ${q.code ? `[${q.code}] ` : ''}${q.question}`).join('\n')}`,
              '請歸納問題主題（3-5 個分類），每類列出代表問題，並提供整體學習重點建議。',
            ].join('\n\n'),
          },
        ],
      });
      return reply.send({ summary: result.data.summary });
    } catch (err) {
      request.log.error({ err, pdfId: id }, 'Failed to summarize follower questions');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to summarize follower questions'));
    }
  });

  // DELETE /api/pdfs/:id/sync/attendees/:clientId
  app.delete('/api/pdfs/:id/sync/attendees/:clientId', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const { id } = parsed.data;
    const { clientId } = request.params as { clientId: string };
    if (!clientId || clientId.length < 4) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid clientId'));
    }
    const pdfRow = db
      .prepare(`SELECT id, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as Pick<PdfRow, 'id' | 'owner_sub' | 'visibility'> | undefined;
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限踢出學生'));
    }
    db.prepare(`DELETE FROM sync_attendees WHERE pdf_id = ? AND client_id = ?`).run(id, clientId);
    return reply.send({ ok: true, pdf_id: id, client_id: clientId });
  });

  // GET /api/pdfs/:id/sync/attendees
  app.get('/api/pdfs/:id/sync/attendees', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const { id } = parsed.data;
    const pdfRow = db
      .prepare(`SELECT id, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as Pick<PdfRow, 'id' | 'owner_sub' | 'visibility'> | undefined;
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限查看出席名單'));
    }
    interface AttendeeRow { client_id: string; user_code: string | null; joined_at: string }
    const rows = db
      .prepare(`SELECT client_id, user_code, joined_at FROM sync_attendees WHERE pdf_id = ? ORDER BY joined_at ASC`)
      .all(id) as AttendeeRow[];
    return reply.send({ attendees: rows });
  });
}
