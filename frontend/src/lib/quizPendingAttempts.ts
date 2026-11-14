/**
 * 交卷佇列（docs/quiz-robustness-fixes.md #5、#6）：正式作答送出前先存進 localStorage，送成功（或伺服器
 * 回「已交過」）才移除。原本送出重試 3 次、每次 1.5 秒後就放棄，交卷那一刻斷線的學生畫面顯示「已完成」，
 * 伺服器卻沒有紀錄，關掉分頁就沒了。放進佇列後，連回網路、定時、或下次打開測驗頁都會補送。
 */
export interface PendingAttempt {
  pdfId: string;
  quizId: number;
  payload: {
    client_id: string;
    session_id: string;
    code?: string | null;
    answers: Record<string, number[]>;
  };
  queuedAt: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY = 'makeslide.quiz_pending_attempts';
/** 佇列上限：只是保險，正常情況下一位學生同時只會有一兩筆。 */
const MAX_PENDING = 20;

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    /* 隱私模式等存取被拒 */
  }
  return null;
}

function isPendingAttempt(value: unknown): value is PendingAttempt {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<PendingAttempt>;
  return (
    typeof v.pdfId === 'string'
    && typeof v.quizId === 'number'
    && typeof v.queuedAt === 'string'
    && Boolean(v.payload)
    && typeof v.payload?.client_id === 'string'
    && typeof v.payload?.session_id === 'string'
    && Boolean(v.payload?.answers)
    && typeof v.payload?.answers === 'object'
  );
}

function readAll(store: StorageLike): PendingAttempt[] {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPendingAttempt) : [];
  } catch {
    return [];
  }
}

function writeAll(store: StorageLike, items: PendingAttempt[]): void {
  try {
    if (items.length === 0) store.removeItem(KEY);
    else store.setItem(KEY, JSON.stringify(items.slice(-MAX_PENDING)));
  } catch {
    /* 容量滿：仍有記憶體中的重試 */
  }
}

function sameAttempt(a: PendingAttempt, pdfId: string, quizId: number, sessionId: string, clientId: string): boolean {
  return a.pdfId === pdfId && a.quizId === quizId && a.payload.session_id === sessionId && a.payload.client_id === clientId;
}

/** 放進佇列；同一份（簡報、測驗、場次、client）只留最新的一筆。 */
export function enqueuePendingAttempt(item: Omit<PendingAttempt, 'queuedAt'>, storage?: StorageLike, now = new Date()): void {
  const store = resolveStorage(storage);
  if (!store) return;
  const rest = readAll(store).filter(
    (a) => !sameAttempt(a, item.pdfId, item.quizId, item.payload.session_id, item.payload.client_id),
  );
  writeAll(store, [...rest, { ...item, queuedAt: now.toISOString() }]);
}

export function removePendingAttempt(pdfId: string, quizId: number, sessionId: string, clientId: string, storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  const all = readAll(store);
  const rest = all.filter((a) => !sameAttempt(a, pdfId, quizId, sessionId, clientId));
  if (rest.length !== all.length) writeAll(store, rest);
}

/** 這份簡報還沒送成功的交卷。 */
export function listPendingAttempts(pdfId: string, storage?: StorageLike): PendingAttempt[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  return readAll(store).filter((a) => a.pdfId === pdfId);
}

export function hasPendingAttempt(pdfId: string, quizId: number, sessionId: string, clientId: string, storage?: StorageLike): boolean {
  return listPendingAttempts(pdfId, storage).some((a) => sameAttempt(a, pdfId, quizId, sessionId, clientId));
}
