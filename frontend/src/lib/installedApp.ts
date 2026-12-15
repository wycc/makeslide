// 平板／手機以「加入主畫面」安裝的 App 作答（使用者需求，2026-12-15）：manifest 以
// display_override 要求 fullscreen，從主畫面圖示開啟時沒有網址列，往下滑不會退出全螢幕。
// 但主畫面圖示一律從首頁開啟，所以學生在瀏覽器打開測驗時先記下測驗網址，App 開啟後顯示「回到測驗」。
// Android 安裝的 App 與 Chrome 共用 localStorage 與登入狀態，記下的網址在 App 裡讀得到。

const KEY = 'makeslide:lastQuizPath';
/** 記下的測驗網址多久後失效：一堂課的長度，避免隔天打開 App 還被帶回舊測驗。 */
export const LAST_QUIZ_TTL_MS = 12 * 60 * 60 * 1000;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function safeStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** 是否從主畫面安裝的 App 開啟（standalone／fullscreen 顯示模式，或 iOS 的 navigator.standalone）。 */
export function isInstalledDisplayMode(): boolean {
  if (typeof window === 'undefined') return false;
  const mm = typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null;
  if (mm && (mm('(display-mode: fullscreen)').matches || mm('(display-mode: standalone)').matches)) return true;
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** 觸控為主的裝置（平板、手機）。 */
export function isTouchPrimaryDevice(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/** 記下目前測驗的路由路徑（HashRouter 的 # 之後，例如 /play/abc/quizzes?share=…）。 */
export function rememberLastQuizPath(path: string, now = Date.now(), storage: StorageLike | null = safeStorage()): void {
  if (!storage || !path.startsWith('/')) return;
  try {
    storage.setItem(KEY, JSON.stringify({ path, at: now }));
  } catch {
    /* 無痕模式或容量不足：只是少了「回到測驗」捷徑 */
  }
}

/** 讀回仍在有效期內的測驗路徑；過期或格式不對回 null。 */
export function readLastQuizPath(now = Date.now(), storage: StorageLike | null = safeStorage()): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof parsed.path !== 'string' || !parsed.path.startsWith('/') || typeof parsed.at !== 'number') return null;
    if (now - parsed.at > LAST_QUIZ_TTL_MS || parsed.at > now + 60_000) return null;
    return parsed.path;
  } catch {
    return null;
  }
}

export function forgetLastQuizPath(storage: StorageLike | null = safeStorage()): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
