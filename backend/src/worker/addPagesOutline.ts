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

const DASH_MARK = /^[-•*·‧▪●○◦–—]/;
const RULE_LINE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const BOLD_LINE = /^\*\*.+\*\*$/;
/** Ends like a sentence, so it is prose that belongs to the slide above, not a new title. */
const SENTENCE_END = /(?:[。！？；…，、,;!?]|[^.\d]\.)$/;

type OutlineLine = { text: string; math: boolean };
type OutlineToken = OutlineLine | 'blank' | 'rule';

/**
 * Split into lines, folding each display-math block (`\[ … \]`, `$$ … $$`, a bare
 * `\begin{env} … \end{env}`) into one line so the matrix rows inside it are not read as separate
 * lines, and the blank lines around it do not split the slide.
 */
function tokenizeOutline(text: string): OutlineToken[] {
  const lines = text.split('\n');
  const tokens: OutlineToken[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (!line) {
      tokens.push('blank');
      continue;
    }
    if (RULE_LINE.test(line)) {
      tokens.push('rule');
      continue;
    }
    let closer: ((l: string, first: boolean) => boolean) | null = null;
    if (line.startsWith('\\[')) closer = (l) => l.includes('\\]');
    else if (line.startsWith('$$')) closer = (l, first) => (first ? l.slice(2).includes('$$') : l.includes('$$'));
    else {
      const env = line.match(/^\\begin\{([^}]+)\}/)?.[1];
      if (env) closer = (l) => l.includes(`\\end{${env}}`);
    }
    if (!closer) {
      tokens.push({ text: line, math: false });
      continue;
    }
    const parts = [line];
    let j = i;
    if (!closer(line, true)) {
      while (j + 1 < lines.length) {
        j += 1;
        const next = (lines[j] ?? '').trim();
        if (next) parts.push(next);
        if (closer(next, false)) break;
      }
    }
    tokens.push({ text: parts.join(' '), math: true });
    i = j;
  }
  return tokens;
}

/** `Slide:` / `Slide 3:` (also `## Slide 3:`, `**Slide 3:**`). The colon is required. */
const SLIDE_HEADER = /^(?:#{1,6}\s*)?(?:\*\*)?Slide\s*\d*\s*[:：]\s*(?:\*\*)?\s*/i;

/** Slides marked by `Slide N:` headers only; see {@link parseOutlineText}. */
function parseBySlideHeaders(tokens: OutlineToken[]): OutlineSlide[] {
  const slides: OutlineSlide[] = [];
  let current: OutlineSlide | null = null;
  let needTitle = false;
  const finish = () => {
    if (current && current.title && current.bullets.length > 0) slides.push(current);
    current = null;
  };
  for (const token of tokens) {
    if (typeof token !== 'object') continue;
    if (!token.math && SLIDE_HEADER.test(token.text)) {
      finish();
      const title = cleanTitle(token.text.replace(SLIDE_HEADER, '').replace(/\*\*$/, ''));
      current = { title, bullets: [] };
      // "Slide 3:" alone on its line: the next text line is the title.
      needTitle = !title;
      continue;
    }
    if (!current) continue;
    if (needTitle && !token.math) {
      const bullet = token.text.match(BULLET_MARK);
      current.title = cleanTitle(bullet ? token.text.slice(bullet[0].length) : token.text);
      needTitle = !current.title;
      continue;
    }
    const bullet = token.math || BOLD_LINE.test(token.text) ? null : token.text.match(BULLET_MARK);
    const body = bullet ? token.text.slice(bullet[0].length).trim() : token.text;
    if (body) current.bullets.push(body);
  }
  finish();
  return slides;
}

/**
 * Parse an outline (the AI's or one the user typed) into slides.
 *
 * A slide is a title line followed by body lines. Body lines may be `-`/`•`/`*` bullets,
 * numbered items, plain sentences or display math. Display-math blocks always stay with the
 * slide they are in.
 *
 * - If any line is a `Slide:` / `Slide N:` header (optionally wrapped in `##` / `**`), only those
 *   lines start slides. Everything between two of them — blank lines, `##` headings, `---`,
 *   formulas — belongs to that slide, and a slide needs just one body line. Text before the
 *   first header is ignored.
 * - Otherwise, with two or more explicit headers (`## `, `第 N 頁`, a `**bold**` line) or a
 *   `---` rule, those mark the slides and blank lines are just spacing.
 * - Otherwise blank lines separate slides, except that a paragraph which opens with math, a
 *   bullet, or a line ending like a sentence (`。`, `，`, `.` …) continues the slide above, as
 *   does anything after a title that has no body yet. So a worked example with paragraphs and
 *   formulas stays one slide.
 * - Without blank lines, a short plain line right after bullets starts the next slide, so the
 *   compact "title / - a / - b / title / - a / - b" form still works.
 *
 * Slides with fewer than {@link MIN_OUTLINE_BODY_LINES} body lines are dropped, and body lines
 * before any title are ignored.
 */
export function parseOutlineText(text: string): OutlineSlide[] {
  type Draft = OutlineSlide & { bulletKind: 'dash' | 'number' | null };
  const slides: OutlineSlide[] = [];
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
    const bullet = BOLD_LINE.test(line) ? null : line.match(BULLET_MARK);
    const title = cleanTitle(bullet ? line.slice(bullet[0].length) : line);
    if (title) current = { title, bullets: [], bulletKind: null };
  };
  const isExplicitTitle = (line: OutlineLine) => !line.math && (EXPLICIT_TITLE.test(line.text) || BOLD_LINE.test(line.text));

  /** Add a line to the current slide; `compact` lets a title-like line after bullets start a new slide. */
  const addLine = (line: OutlineLine, compact: boolean) => {
    if (!current) {
      // Body before any title (a dash bullet or a formula) has nowhere to go.
      if (line.math || DASH_MARK.test(line.text)) return;
      startSlide(line.text);
      return;
    }
    if (line.math) {
      current.bullets.push(line.text);
      return;
    }
    const bulletMatch = BOLD_LINE.test(line.text) ? null : line.text.match(BULLET_MARK);
    if (bulletMatch) {
      const kind = DASH_MARK.test(line.text) ? 'dash' : 'number';
      const body = line.text.slice(bulletMatch[0].length).trim();
      // "1. 介紹 / - a / - b / 2. 方法": a numbered line after dash bullets is the next title.
      if (compact && kind === 'number' && current.bulletKind === 'dash' && !SENTENCE_END.test(body)) {
        startSlide(line.text);
        return;
      }
      if (body) {
        current.bullets.push(body);
        current.bulletKind = kind;
      }
      return;
    }
    if (compact && current.bulletKind && line.text.length <= 40 && !SENTENCE_END.test(line.text)) {
      startSlide(line.text);
      return;
    }
    current.bullets.push(line.text);
  };

  const tokens = tokenizeOutline(text);

  if (tokens.some((t) => typeof t === 'object' && !t.math && SLIDE_HEADER.test(t.text))) {
    return parseBySlideHeaders(tokens);
  }
  const headerCount = tokens.filter((t) => typeof t === 'object' && isExplicitTitle(t)).length;
  const explicit = headerCount >= 2 || tokens.includes('rule');

  if (explicit) {
    for (const token of tokens) {
      if (token === 'blank') continue;
      if (token === 'rule') finish();
      else if (isExplicitTitle(token)) startSlide(token.text);
      else addLine(token, true);
    }
    finish();
    return slides;
  }

  // No headers: work paragraph by paragraph.
  const paragraphs: OutlineLine[][] = [];
  let para: OutlineLine[] = [];
  for (const token of tokens) {
    if (typeof token === 'object') para.push(token);
    else if (para.length) {
      paragraphs.push(para);
      para = [];
    }
  }
  if (para.length) paragraphs.push(para);

  for (const lines of paragraphs) {
    const first = lines[0]!;
    const continues =
      current !== null &&
      !isExplicitTitle(first) &&
      (current.bullets.length === 0 || first.math || DASH_MARK.test(first.text) || SENTENCE_END.test(first.text));
    if (!continues) finish();
    // A fresh paragraph's first plain line becomes its title (addLine with no current slide).
    for (const line of lines) {
      if (isExplicitTitle(line)) startSlide(line.text);
      else addLine(line, true);
    }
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
