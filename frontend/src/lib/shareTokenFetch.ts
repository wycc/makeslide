import { readShareToken } from './followerSession';

/**
 * 分享連結進來的學生，所有對該簡報的 API 請求都附上分享 token（docs/quiz-robustness-fixes.md #18）。
 *
 * 私人簡報只能靠分享 token 讀取。播放頁的幾個請求自己帶了 token，但測驗頁（PlayPage 導過去時網址
 * 不帶 `?share=`）的詳情、題目、交卷、作答草稿、錄影與問答題照片上傳都沒有帶，學生被導進測驗頁後
 * 一直停在「載入簡報中…」，根本不能作答。播放頁已把 token 記在這個分頁的 sessionStorage
 *（rememberShareToken），這裡在 fetch 層統一補上，不必逐一修改每個 API 函式。
 */
export const SHARE_TOKEN_HEADER = 'x-makeslide-share-token';
const HEADER = SHARE_TOKEN_HEADER;
const PDF_API = /(?:^|\/)api\/pdfs\/([^/?#]+)/;

/** 這個請求網址是哪份簡報的 API，以及這個分頁記住的分享 token；不適用時回 null。 */
export function shareTokenForApiUrl(url: string, read: (pdfId: string) => string = readShareToken): string | null {
  const match = PDF_API.exec(url);
  if (!match?.[1]) return null;
  if (/[?&]share=/.test(url)) return null;
  let pdfId = match[1];
  try {
    pdfId = decodeURIComponent(pdfId);
  } catch {
    /* 保留原字串 */
  }
  const token = read(pdfId).trim();
  return token || null;
}

let installed = false;

export function installShareTokenFetch(): void {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    if (url === null) return original(input, init);
    const token = shareTokenForApiUrl(url);
    if (!token) return original(input, init);
    const headers = new Headers(init?.headers);
    if (headers.get(HEADER)?.trim()) return original(input, init);
    headers.set(HEADER, token);
    return original(input, { ...init, headers });
  };
}
