/**
 * Pull an image out of a paste / drop DataTransfer. Handles a real image file on the clipboard
 * (screenshots, "copy image") and HTML whose first <img> is a data: URL or a fetchable URL
 * (copying a picture from a web page or an office app).
 *
 * The item list must be read during the event, so call this synchronously from the handler;
 * only the later steps await.
 */
export async function extractImageFileFromDataTransfer(data: DataTransfer | null | undefined): Promise<File | null> {
  const items = Array.from(data?.items ?? []);
  const directFile = items
    .map((it) => (it.kind === 'file' ? it.getAsFile() : null))
    .find((f): f is File => !!f && /^image\//i.test(f.type || ''));
  if (directFile) return directFile;
  // Drops from the file manager arrive in `files` even when `items` is empty in some browsers.
  const listed = Array.from(data?.files ?? []).find((f) => /^image\//i.test(f.type || ''));
  if (listed) return listed;

  const htmlItem = items.find((it) => it.kind === 'string' && /html/i.test(it.type));
  if (!htmlItem) return null;
  const html = await new Promise<string>((resolve) => htmlItem.getAsString((s) => resolve(s || '')));
  return imageFileFromHtml(html);
}

/** The first <img src> of an HTML fragment, as a File, or null. */
export async function imageFileFromHtml(html: string): Promise<File | null> {
  if (!html) return null;
  const src = html.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1];
  if (!src) return null;
  try {
    if (src.startsWith('data:image/')) return dataUrlToFile(src);
    const resp = await fetch(src, { credentials: 'include' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!/^image\//i.test(blob.type || '')) return null;
    return new File([blob], 'clipboard-image', { type: blob.type || 'image/png' });
  } catch {
    return null;
  }
}

export function dataUrlToFile(src: string): File | null {
  const [meta, b64] = src.split(',', 2);
  if (!meta || !b64) return null;
  const mime = /data:([^;]+)/i.exec(meta)?.[1] || 'image/png';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], 'clipboard-image', { type: mime });
}

/**
 * Read an image through the async Clipboard API (the "從剪貼簿貼上" button — no keyboard needed).
 * Returns null when the clipboard holds no image; throws when the browser refuses access.
 */
export async function readImageFromClipboardApi(): Promise<File | null> {
  if (!navigator.clipboard?.read) throw new Error('clipboard-api-unavailable');
  const entries = await navigator.clipboard.read();
  for (const entry of entries) {
    const imageType = entry.types.find((type) => /^image\//i.test(type));
    if (imageType) {
      const blob = await entry.getType(imageType);
      return new File([blob], 'clipboard-image', { type: blob.type || imageType });
    }
  }
  for (const entry of entries) {
    if (entry.types.includes('text/html')) {
      const html = await (await entry.getType('text/html')).text();
      const file = await imageFileFromHtml(html);
      if (file) return file;
    }
  }
  return null;
}
