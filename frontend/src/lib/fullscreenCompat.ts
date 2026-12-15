// 全螢幕 API 相容層（使用者需求，2026-12-15）：iPadOS 16.4 以前的 Safari 只有 webkit 前綴版本
//（webkitRequestFullscreen／webkitFullscreenElement／webkitfullscreenchange），只用標準 API 時
// iPad 不會進入全螢幕，也收不到「離開全螢幕」的事件。iPhone Safari 不支援元素全螢幕，兩者都沒有就略過。

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebkitElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

/** 目前的全螢幕元素（標準或 webkit 前綴）。 */
export function currentFullscreenElement(doc: Document = document): Element | null {
  return doc.fullscreenElement ?? (doc as WebkitDocument).webkitFullscreenElement ?? null;
}

/** 這個元素能否要求全螢幕。 */
export function canRequestFullscreen(el: HTMLElement | null | undefined): el is HTMLElement {
  return Boolean(el && (typeof el.requestFullscreen === 'function' || typeof (el as WebkitElement).webkitRequestFullscreen === 'function'));
}

/** 要求全螢幕；不支援時 reject。webkit 版本可能不回傳 Promise，以事件後的狀態判斷成敗。 */
export function requestFullscreenCompat(el: HTMLElement): Promise<void> {
  if (typeof el.requestFullscreen === 'function') return el.requestFullscreen();
  const webkit = (el as WebkitElement).webkitRequestFullscreen;
  if (typeof webkit !== 'function') return Promise.reject(new Error('fullscreen unsupported'));
  try {
    const result = webkit.call(el);
    if (result && typeof (result as Promise<void>).then === 'function') return result as Promise<void>;
  } catch (err) {
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    window.setTimeout(() => (currentFullscreenElement() ? resolve() : reject(new Error('fullscreen refused'))), 300);
  });
}

/** 退出全螢幕（若目前在全螢幕）。 */
export function exitFullscreenCompat(doc: Document = document): void {
  if (!currentFullscreenElement(doc)) return;
  try {
    if (typeof doc.exitFullscreen === 'function') { void doc.exitFullscreen().catch(() => {}); return; }
    void Promise.resolve((doc as WebkitDocument).webkitExitFullscreen?.call(doc)).catch(() => {});
  } catch {
    /* ignore */
  }
}

/** 監聽全螢幕切換（標準與 webkit 事件都掛；同一次切換兩個都觸發時由呼叫端的冪等處理吸收）。 */
export function onFullscreenChange(handler: () => void, doc: Document = document): () => void {
  doc.addEventListener('fullscreenchange', handler);
  doc.addEventListener('webkitfullscreenchange', handler);
  return () => {
    doc.removeEventListener('fullscreenchange', handler);
    doc.removeEventListener('webkitfullscreenchange', handler);
  };
}
