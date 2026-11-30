/**
 * Pure outline-parsing / context-building helpers for the "add pages from
 * prompt" flow. Split out of addPagesFromPrompt.ts (which imports the DB and
 * other heavy worker deps) so this logic can be unit tested in isolation.
 */

export interface OutlineSlide {
  title: string;
  bullets: string[];
}

/**
 * Parse an LLM outline into slides. A line that is not a bullet starts a new
 * slide title (an optional `Slide N:` prefix is stripped); `-`/`•`/`*` lines are
 * bullets. Only slides with at least two bullets are kept, so thin/garbled
 * sections are dropped.
 */
export function parseOutlineText(text: string): OutlineSlide[] {
  const slides: OutlineSlide[] = [];
  let current: OutlineSlide | null = null;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      if (current && current.bullets.length >= 2) {
        slides.push(current);
        current = null;
      }
      continue;
    }
    if (line.startsWith('-') || line.startsWith('•') || line.startsWith('*')) {
      const bullet = line.replace(/^[-•*]\s*/, '').trim();
      if (bullet && current) {
        current.bullets.push(bullet);
      }
    } else {
      const titleMatch = line.match(/^(?:Slide\s*\d+\s*[:：]\s*)?(.+)$/i);
      const title = (titleMatch ? (titleMatch[1] ?? line) : line).trim();
      if (!title) continue;
      if (current && current.bullets.length >= 2) {
        slides.push(current);
      }
      current = { title, bullets: [] };
    }
  }
  if (current && current.bullets.length >= 2) {
    slides.push(current);
  }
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
