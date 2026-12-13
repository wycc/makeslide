/**
 * Pure outline-parsing / context-building helpers for the "add pages from
 * prompt" flow. Split out of addPagesFromPrompt.ts (which imports the DB and
 * other heavy worker deps) so this logic can be unit tested in isolation.
 */

export interface OutlineSlide {
  title: string;
  bullets: string[];
}

/** Minimum body lines a slide needs to be kept. Any line counts, not only `-` bullets. */
export const MIN_OUTLINE_BODY_LINES = 2;

const BULLET_MARK = /^(?:[-•*·‧▪●○◦–—]|\d{1,2}[.)、]|[（(]\d{1,2}[)）]|[①-⑳])\s*/;
const EXPLICIT_TITLE =
  /^(?:#{1,6}\s+|Slide\s*\d+\s*[:：.]\s*|第\s*[\d一二三四五六七八九十]+\s*[頁页張张]\s*[:：.、]?\s*)/i;

function cleanTitle(line: string): string {
  return line
    .replace(EXPLICIT_TITLE, '')
    .replace(/^(?:標題|标题|Title)\s*[:：]\s*/i, '')
    .replace(/^\*\*(.+)\*\*$/, '$1')
    .replace(/[:：]\s*$/, '')
    .trim();
}

/**
 * Parse an outline (the AI's or one the user typed) into slides.
 *
 * A slide is a title line followed by body lines. Body lines may be `-`/`•`/`*` bullets,
 * numbered items, or plain sentences — a free-form paragraph per line is fine. Blank lines
 * separate slides. Without blank lines, a plain line right after bulleted lines (or an explicit
 * `Slide N:` / `## ` / `第 N 頁` header) starts the next slide, so the compact
 * "title / - a / - b / title / - a / - b" form still works.
 *
 * Slides with fewer than {@link MIN_OUTLINE_BODY_LINES} body lines are dropped, and body lines
 * before any title are ignored.
 */
export function parseOutlineText(text: string): OutlineSlide[] {
  const slides: OutlineSlide[] = [];
  type Draft = OutlineSlide & { bulletKind: 'dash' | 'number' | null };
  // Assigned inside the helpers below, so widen the type to stop TS narrowing it to `null`.
  let current = null as Draft | null;

  const finish = () => {
    if (current && current.bullets.length >= MIN_OUTLINE_BODY_LINES) {
      slides.push({ title: current.title, bullets: current.bullets });
    }
    current = null;
  };
  const startSlide = (line: string) => {
    finish();
    const title = cleanTitle(line);
    if (title) current = { title, bullets: [], bulletKind: null };
  };

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      finish();
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      finish();
      continue;
    }
    if (EXPLICIT_TITLE.test(line)) {
      startSlide(line);
      continue;
    }
    // `**Title**` alone on a line is a title, not a `*` bullet.
    const isBoldLine = /^\*\*.+\*\*$/.test(line);
    const bulletMatch = isBoldLine ? null : line.match(BULLET_MARK);
    if (!current) {
      // A numbered line can be a title ("1. 介紹"); a dash bullet with no title is an orphan.
      if (bulletMatch && /^[-•*·‧▪●○◦–—]/.test(line)) continue;
      startSlide(bulletMatch ? line.slice(bulletMatch[0].length) : line);
      continue;
    }
    if (bulletMatch) {
      const kind = /^[-•*·‧▪●○◦–—]/.test(line) ? 'dash' : 'number';
      const body = line.slice(bulletMatch[0].length).trim();
      // "1. 介紹 / - a / - b / 2. 方法": a numbered line after dash bullets is the next title.
      if (kind === 'number' && current.bulletKind === 'dash') {
        startSlide(body);
        continue;
      }
      if (body) {
        current.bullets.push(body);
        current.bulletKind = kind;
      }
      continue;
    }
    if (current.bulletKind || isBoldLine) {
      startSlide(line);
      continue;
    }
    current.bullets.push(line);
  }
  finish();
  return slides;
}

/**
 * Build insertion context: the current page (the one new pages are inserted
 * after) plus the `radius` pages before and after it, in page order.
 *
 * The current page is labelled explicitly and an insertion marker sits between
 * it and the next page, so a request like "split this page into three" refers to
 * a page the model can actually see. Each page is truncated on its own
 * (`maxCharsPerPage`) rather than truncating the joined string, which used to
 * silently drop the pages *after* the insertion point first.
 */
export function buildInsertionContext(
  pageTexts: Array<{ page_number: number; text: string }>,
  insertAfter: number,
  radius = 3,
  maxCharsPerPage = 2500,
): string {
  if (pageTexts.length === 0) return '';

  const selected = pageTexts
    .filter((p) => p.page_number >= insertAfter - radius && p.page_number <= insertAfter + radius)
    .sort((a, b) => a.page_number - b.page_number);
  if (selected.length === 0) return '';

  const blocks: string[] = [];
  for (const p of selected) {
    const raw = p.text.trim();
    const body = raw
      ? raw.length > maxCharsPerPage
        ? `${raw.slice(0, maxCharsPerPage)}…（以下省略）`
        : raw
      : '（此頁沒有文字內容）';
    const label =
      p.page_number === insertAfter
        ? `[第 ${p.page_number} 頁｜目前頁面，使用者說的「這一頁」就是此頁]`
        : `[第 ${p.page_number} 頁]`;
    blocks.push(`${label}\n${body}`);
    if (p.page_number === insertAfter) {
      blocks.push('>>> 新頁面將插入在此處（第 ' + insertAfter + ' 頁之後） <<<');
    }
  }
  if (insertAfter < (selected[0]?.page_number ?? 0)) {
    blocks.unshift('>>> 新頁面將插入在此處（簡報最前面） <<<');
  }
  return blocks.join('\n\n---\n\n');
}

export function renderNewSlideTexts(
  slides: OutlineSlide[],
  startPageNumber: number,
): Array<{ pageNumber: number; content: string }> {
  return slides.map((slide, idx) => {
    const pageNumber = startPageNumber + idx;
    const lines = [`Slide ${pageNumber}: ${slide.title.trim()}`];
    for (const bullet of slide.bullets) {
      const trimmed = bullet.trim();
      if (trimmed) lines.push(`- ${trimmed}`);
    }
    return { pageNumber, content: lines.join('\n') };
  });
}
