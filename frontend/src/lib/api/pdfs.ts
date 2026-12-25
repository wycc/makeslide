import type {
  TutorProposal,
  ChatHistoryResponse,
  ChatMessage,
  PageChatResponse,
  PageFiguresResponse,
  PagePoll,
  PagePollVoter,
  PdfDetail,
  PdfDetailPageStep,
  PdfListItem,
  PipelineRunsResponse,
  QuizAttempt,
  SlowArtifactsResponse,
  QuizAttemptsResponse,
  QuizQuestion,
  QuizSet,
  RegenJobState,
  RollbackRegenerateResponse,
  SyncAiAnswer,
  SyncFollowerQuestion,
  SyncJoinResponse,
  SyncQuizLeave,
  SyncCameraError,
  SyncStateResponse,
  StartProcessingResponse,
  PdfSourceItem,
  SlideAnimationSpec,
  SlideRenderType,
} from '../../types';
import type { ReactSlideConfig, ReactSlideTextLayer, SlideTheme } from '../reactSlide';
import type { SentenceTimelineItem } from '../subtitles';
import type { PageElement } from '../pageElements';
import { ApiError, isApiErrorBody, parseErrorBody } from './common';
import { filenameFromContentDisposition } from '../contentDisposition';
import { SHARE_TOKEN_HEADER, shareTokenForApiUrl } from '../shareTokenFetch';

export async function fetchPdfs(): Promise<PdfListItem[]> {
  const resp = await fetch('api/pdfs');
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  const data = (await resp.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new ApiError('Invalid list response', 'INVALID_RESPONSE', 500);
  }
  return data as PdfListItem[];
}

export async function fetchPdfDetail(id: string, shareToken?: string): Promise<PdfDetail> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}${suffix}`);
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as PdfDetail;
}

export interface PdfRevision {
  updated_at: string;
  page_count: number | null;
  status: string;
}

/** Lightweight content-revision probe (see backend GET /api/pdfs/:id/revision). Used to detect
 * when a presentation was rewritten so open viewers can re-fetch the detail and auto-update. */
export async function fetchPdfRevision(id: string, shareToken?: string): Promise<PdfRevision> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/revision${suffix}`);
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as PdfRevision;
}

/** Pipeline run history (initial/regenerate/resume/...) for this PDF, for the "系統資料" tab's run history section. */
export async function fetchPdfRunHistory(id: string, shareToken?: string, limit?: number): Promise<PipelineRunsResponse> {
  const token = shareToken?.trim();
  const params = new URLSearchParams();
  if (token) params.set('share', token);
  if (limit) params.set('limit', String(limit));
  const query = params.toString();
  const suffix = query ? `?${query}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/runs${suffix}`);
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as PipelineRunsResponse;
}

/** Slowest page artifacts (image/text/script/audio) ranked by duration_ms, for the "系統資料" tab's slow artifact ranking section. */
export async function fetchPdfSlowArtifacts(id: string, shareToken?: string, limit?: number): Promise<SlowArtifactsResponse> {
  const token = shareToken?.trim();
  const params = new URLSearchParams();
  if (token) params.set('share', token);
  if (limit) params.set('limit', String(limit));
  const query = params.toString();
  const suffix = query ? `?${query}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/slow-artifacts${suffix}`);
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as SlowArtifactsResponse;
}

export async function addPdfTextSource(
  id: string,
  payload: { source_name?: string; content_text: string },
): Promise<PdfSourceItem> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sources/txt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PdfSourceItem;
}

export async function addPdfFileSource(id: string, file: File): Promise<PdfSourceItem> {
  const form = new FormData();
  form.append('file', file);
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sources/pdf`, {
    method: 'POST',
    body: form,
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PdfSourceItem;
}

export interface PageAnimationResponse {
  page_number: number;
  render_type: SlideRenderType;
  spec: SlideAnimationSpec;
}

export async function fetchPageAnimation(
  id: string,
  pageNumber: number,
  shareToken?: string,
): Promise<PageAnimationResponse> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`/api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/animation${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PageAnimationResponse;
}

export interface SavePageAnimationResponse {
  page_number: number;
  render_type: SlideRenderType;
  animation_spec_url: string | null;
  updated_at: string;
}

export interface PageNotebookResponse {
  page_number: number;
  render_type: SlideRenderType;
  /** Raw nbformat document; normalize with parseNbNotebook before use. */
  notebook: unknown;
}

/** Fetch a page's `.ipynb` (nbformat JSON). Returns a default empty notebook when none is stored. */
export async function fetchPageNotebook(
  id: string,
  pageNumber: number,
  shareToken?: string,
): Promise<PageNotebookResponse> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`/api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/notebook${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PageNotebookResponse;
}

export interface SavePageNotebookResponse {
  page_number: number;
  render_type: SlideRenderType;
  notebook_url: string;
  updated_at: string;
}

/** Store a page's `.ipynb` (editing cells or writing execution outputs back). */
export async function savePageNotebook(
  id: string,
  pageNumber: number,
  notebook: unknown,
): Promise<SavePageNotebookResponse> {
  const resp = await fetch(`/api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/notebook`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ notebook }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SavePageNotebookResponse;
}

export interface GeneratePageNotebookResponse extends SavePageNotebookResponse {
  notebook: unknown;
}

/** Ask the backend to AI-generate a notebook page from a topic and store it (phase 4b). */
export async function generatePageNotebook(
  id: string,
  pageNumber: number,
  topic: string,
  context?: string,
): Promise<GeneratePageNotebookResponse> {
  const resp = await fetch(`/api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/notebook/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(context ? { topic, context } : { topic }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as GeneratePageNotebookResponse;
}

/**
 * Turn a notebook page back into an ordinary slide. The stored `.ipynb` is kept, so the page can
 * become a notebook again without losing its cells.
 */
export async function convertNotebookPageToSlide(
  id: string,
  pageNumber: number,
): Promise<{ page_number: number; render_type: SlideRenderType; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/convert-to-slide`, {
    method: 'POST',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { page_number: number; render_type: SlideRenderType; updated_at: string };
}

// ── React slide pages (docs/react-slide-design.md) ─────────────────────────

export interface PageReactSlideResponse {
  page_number: number;
  render_type: SlideRenderType;
  /** JSX source, for editing. */
  code: string;
  /** esbuild-compiled JS — this is what the sandbox executes. */
  compiled: string;
  config: ReactSlideConfig;
  theme: SlideTheme;
  /** False when the page has no stored code yet and `code` is just the default skeleton. */
  has_code: boolean;
  /** The deck's canvas, derived from its page images (backend services/deckCanvas.ts). */
  canvas?: { width: number; height: number };
}

/** Fetch a page's React slide code, config and the deck theme in one round-trip. */
export async function fetchPageReactSlide(
  id: string,
  pageNumber: number,
  shareToken?: string,
): Promise<PageReactSlideResponse> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PageReactSlideResponse;
}

export interface SavePageReactSlideResponse {
  page_number: number;
  render_type: SlideRenderType;
  /** Present when code was saved: the stored source, which carries the element ids added on save. */
  code?: string;
  compiled?: string;
  config: ReactSlideConfig;
  updated_at: string;
}

/** One element edit, written into the page's JSX (see backend services/reactSlideEdit.ts). */
export type SlideEdit =
  | { kind: 'text'; id: string; text: string }
  | { kind: 'richText'; id: string; html: string }
  | { kind: 'style'; id: string; property: string; value: string }
  | { kind: 'delete'; id: string }
  | { kind: 'insertText'; text: string; style: Record<string, string>; href?: string }
  | { kind: 'insertImage'; asset: string; style: Record<string, string>; href?: string }
  /** An empty href removes the link. */
  | { kind: 'link'; id: string; href: string };

export interface ApplySlideEditsResponse {
  page_number: number;
  code: string;
  compiled: string;
  /** Edits that matched nothing — surfaced, never dropped silently. */
  skipped: Array<{ edit: SlideEdit; reason: string }>;
  updated_at: string;
}

/**
 * Write pending element edits into the page's JSX.
 *
 * Sent as one batch on save rather than per keystroke: the panel restyles the live DOM while the
 * user works, and this is the point where the code — the only place an edit lives — catches up.
 */
export async function applyPageSlideEdits(
  id: string,
  pageNumber: number,
  edits: SlideEdit[],
): Promise<ApplySlideEditsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/edits`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ edits }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as ApplySlideEditsResponse;
}

/** Save code and/or config. Saving code turns the page into a React slide (and compiles it). */
export async function savePageReactSlide(
  id: string,
  pageNumber: number,
  body: { code?: string; config?: ReactSlideConfig },
): Promise<SavePageReactSlideResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SavePageReactSlideResponse;
}

/**
 * Convert a React slide page back to an ordinary slide — the fusion step, where added text and
 * pictures become part of the page image (docs/page-overlay-and-fusion.md §2.2). The stored code
 * is kept on disk either way.
 *
 * Throws when the fusion bake fails, leaving the page a React slide so nothing is lost; pass
 * `force` only when the user has explicitly chosen to convert without it.
 */
export async function deletePageReactSlide(
  id: string,
  pageNumber: number,
  options?: { force?: boolean },
): Promise<{ page_number: number; render_type: SlideRenderType; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ force: options?.force === true }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { page_number: number; render_type: SlideRenderType; updated_at: string };
}

export interface OverlayPreflight {
  page_number: number;
  render_type: SlideRenderType;
  /** GSAP effects that would stop playing if this page became a React slide. */
  animation_effect_count: number;
  /** False when this server has no headless browser, which is what blocks entry to React mode. */
  bake_available: boolean;
  bake_reason?: string;
}

/** What the user needs to know before this page is converted — see design doc §3. */
export async function fetchOverlayPreflight(id: string, pageNumber: number): Promise<OverlayPreflight> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/overlay-preflight`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as OverlayPreflight;
}

export interface UploadedSlideAsset {
  page_number: number;
  name: string;
  bytes: number;
  width: number;
  height: number;
}

/** Store an image for this page, to be placed on the slide as an `<img>`. */
export async function uploadReactSlideAsset(
  id: string,
  pageNumber: number,
  file: File,
): Promise<UploadedSlideAsset> {
  const body = new FormData();
  body.append('file', file);
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/assets`, {
    method: 'POST',
    body,
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as UploadedSlideAsset;
}

/**
 * This page's images as `{ name: data-url }`, for the sandbox's `MS_ASSET`.
 *
 * Inline rather than URLs the sandbox could fetch: it is an opaque origin, so its requests are
 * cross-site and carry no session cookie — an `<img>` pointing here would 403. Fetched by the
 * parent, which has the session, and embedded in the sandbox document.
 */
export async function fetchReactSlideAssets(
  id: string,
  pageNumber: number,
  shareToken?: string,
): Promise<Record<string, string>> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/assets${suffix}`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { assets?: Record<string, string> }).assets ?? {};
}

export interface GeneratePageReactSlideResponse extends SavePageReactSlideResponse {
  code: string;
  compiled: string;
}

/** Ask the LLM to write this page's React code from a one-line description. */
export async function generatePageReactSlide(
  id: string,
  pageNumber: number,
  prompt: string,
): Promise<GeneratePageReactSlideResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as GeneratePageReactSlideResponse;
}

/** Generate a background image for the page and record it in the page's config. */
export async function generatePageReactSlideBackground(
  id: string,
  pageNumber: number,
  prompt: string,
  overlayOpacity?: number,
): Promise<{ page_number: number; config: ReactSlideConfig; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/background`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(overlayOpacity === undefined ? { prompt } : { prompt, overlayOpacity }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { page_number: number; config: ReactSlideConfig; updated_at: string };
}

/**
 * URL of the page's generated background image. `cacheKey` (the config's `updated_at`) is what
 * makes a regenerated background actually show up — the path itself never changes.
 */
export function reactSlideBackgroundUrl(id: string, pageNumber: number, cacheKey?: string): string {
  const base = `api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/background.png`;
  return cacheKey ? `${base}?v=${encodeURIComponent(cacheKey)}` : base;
}

/**
 * Render the React page into its JPG so thumbnails and exports show the slide itself.
 * Returns 424 (BAKE_UNAVAILABLE) when the server has no headless browser available.
 */
export async function bakeReactSlide(
  id: string,
  pageNumber: number,
): Promise<{ page_number: number; image_path: string; bytes: number; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/bake`, {
    method: 'POST',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { page_number: number; image_path: string; bytes: number; updated_at: string };
}

/**
 * Set a React page's background from an image file (the "apply" target for edited images on a
 * React page — the page JPG is a bake artifact and would be overwritten by the next save).
 */
export async function setReactSlideBackgroundImage(
  id: string,
  pageNumber: number,
  file: File,
): Promise<{ page_number: number; config: ReactSlideConfig; updated_at: string }> {
  const form = new FormData();
  form.append('file', file);
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/background-image`, {
    method: 'POST',
    body: form,
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { page_number: number; config: ReactSlideConfig; updated_at: string };
}

/** Put back the background this page had before the last replace/erase. */
export async function undoReactSlideBackground(
  id: string,
  pageNumber: number,
): Promise<{ page_number: number; config: ReactSlideConfig; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/background/undo`, {
    method: 'POST',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { page_number: number; config: ReactSlideConfig; updated_at: string };
}

export interface ExtractSlideTextResponse {
  page_number: number;
  layer: ReactSlideTextLayer | null;
  /** One layer per colour along the line; `layer` is the first of these. */
  layers?: ReactSlideTextLayer[];
  /** Whether the text was also erased from the background image. */
  erase: 'done' | 'skipped' | 'failed';
  /** The page's source with the recognised text added as an element, and its compiled form. */
  code?: string;
  compiled?: string;
  config: ReactSlideConfig;
}

/** Find the text on the page's background, so the user picks boxes instead of drawing them. */
export interface DetectedTextRegion {
  xPct: number;
  yPct: number;
  widthPct: number;
  heightPct: number;
  /** What the OCR read — used to label the box, not to build the slide. */
  text: string;
  /** Narrow boxes (chart labels, page furniture) start out unselected. */
  preselected: boolean;
}

export async function detectSlideTextRegions(
  id: string,
  pageNumber: number,
): Promise<{ regions: DetectedTextRegion[] }> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/detect-text`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { regions: DetectedTextRegion[] };
}

/** Lift several boxes at once: one compile, one commit, one version-history entry. */
export async function extractSlideTextBatch(
  id: string,
  pageNumber: number,
  regions: Array<{ xPct: number; yPct: number; widthPct: number; heightPct: number }>,
): Promise<{ added: number; empty: number; erase: 'done' | 'skipped' | 'failed' | 'partial'; code?: string; compiled?: string; config: ReactSlideConfig }> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/extract-text/batch`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ regions }) },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { added: number; empty: number; erase: 'done' | 'skipped' | 'failed' | 'partial'; code?: string; compiled?: string; config: ReactSlideConfig };
}

/** Turn the text inside a region into a React text layer, erasing it from the background. */
export async function extractSlideText(
  id: string,
  pageNumber: number,
  region: { xPct: number; yPct: number; widthPct: number; heightPct: number },
  eraseBackground = true,
): Promise<ExtractSlideTextResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/react-slide/extract-text`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ region, eraseBackground }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as ExtractSlideTextResponse;
}

export async function fetchSlideTheme(id: string, shareToken?: string): Promise<SlideTheme> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/slide-theme${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { theme: SlideTheme }).theme;
}

export async function saveSlideTheme(id: string, theme: SlideTheme): Promise<SlideTheme> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/slide-theme`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ theme }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { theme: SlideTheme }).theme;
}

/** Ask the LLM for a deck-wide theme from one sentence; the result is stored server-side. */
export async function generateSlideTheme(id: string, prompt: string): Promise<SlideTheme> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/slide-theme/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { theme: SlideTheme }).theme;
}

export async function savePageAnimation(
  id: string,
  pageNumber: number,
  spec: SlideAnimationSpec,
): Promise<SavePageAnimationResponse> {
  const resp = await fetch(`/api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/animation`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ spec }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SavePageAnimationResponse;
}

/** Relative URL for an extracted figure's image, as used by `PageFigure.image_url` and `overlay-image` effects (`effect.figureId`). */
export function figureImageUrl(pdfId: string, figureId: string): string {
  return `api/pdfs/${encodeURIComponent(pdfId)}/figures/${encodeURIComponent(figureId)}/image`;
}

/** Lists the figures extracted from this slide's source PDF page(s), for the figure-asset browser/picker. */
export async function fetchPageFigures(
  id: string,
  pageNumber: number,
  shareToken?: string,
): Promise<PageFiguresResponse> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/figures${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PageFiguresResponse;
}

export interface SaveFigureSelectionResponse {
  page_number: number;
  excluded: string[];
  updated_at: string;
}

/** Saves which extracted figure ids are excluded from use as image-generation reference for this slide. */
export async function savePageFigureSelection(
  id: string,
  pageNumber: number,
  excluded: string[],
): Promise<SaveFigureSelectionResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/figures/selection`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ excluded }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SaveFigureSelectionResponse;
}

export interface GenerateAiFocusEffectsResponse {
  effects: SlideAnimationSpec['effects'];
}

/** Asks the backend's LLM to decide, per transcript sentence, whether/where to show a focus effect. */
export async function generateAiFocusEffects(
  id: string,
  pageNumber: number,
  body: { sentences: string[]; hints?: Record<string, string> },
): Promise<GenerateAiFocusEffectsResponse> {
  const resp = await fetch(`/api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/animation/auto-focus-ai`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as GenerateAiFocusEffectsResponse;
}

export interface GenerateCustomScriptCodeResponse {
  code: string;
  plan: string;
}

export interface GenerateCustomScriptCodeCallbacks {
  /** A chunk of the implementation step plan, streamed before code generation begins. */
  onPlanDelta?: (delta: string) => void;
  /** The final implementation step plan, shown to the user before code generation begins. */
  onPlanDone?: (plan: string) => void;
  /**
   * A chunk of the patch, when an existing animation is being edited. The stream carries
   * search/replace fragments rather than code, so this is deliberately separate from `onDelta` —
   * showing half a patch in the source editor would look like the code had been mangled.
   */
  onPatchDelta?: (delta: string) => void;
  /** The patch applied cleanly; `applied` is how many fragments changed. No code is streamed. */
  onPatchDone?: (applied: number) => void;
  /** The patch could not be applied, so the backend is regenerating the whole file instead. */
  onPatchFallback?: (reason: string) => void;
  /** A chunk of generated code, streamed as it's produced. */
  onDelta?: (delta: string) => void;
}

/**
 * Asks the backend's LLM to generate (or revise) the JavaScript source for a
 * `custom-script` effect, in two steps. The backend responds with an SSE stream:
 * - `event: plan-delta` — `{ text }`, a chunk of the implementation step plan; reported via `onPlanDelta`.
 * - `event: plan-done`  — `{ plan }`, the final step plan, shown to the user before code generation begins; reported via `onPlanDone`.
 * - `event: patch-delta` — `{ text }`, a chunk of the patch when editing existing code; via `onPatchDelta`.
 * - `event: patch-done` — `{ applied }`, the patch applied cleanly; via `onPatchDone`. No `delta` follows.
 * - `event: patch-fallback` — `{ reason }`, the patch failed, so a full regeneration follows; via `onPatchFallback`.
 * - `event: delta` — `{ text }`, a chunk of generated code; reported via `onDelta` as it arrives.
 * - `event: done`  — `{ code }`, the final, validated code.
 * - `event: error` — `{ code, message }`, thrown as an `ApiError`.
 */
export async function generateCustomScriptCode(
  id: string,
  pageNumber: number,
  body: { prompt: string; previousCode?: string; history?: ChatMessage[]; images?: string[] },
  callbacks?: GenerateCustomScriptCodeCallbacks,
): Promise<GenerateCustomScriptCodeResponse> {
  const resp = await fetch(`/api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/animation/custom-script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  if (!resp.body) throw new ApiError('Empty response body', 'INTERNAL_ERROR', resp.status);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let code: string | null = null;
  let plan = '';

  const handleEvent = (block: string): void => {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
      else if (line.startsWith('data:')) data += line.slice('data:'.length).trim();
    }
    if (!data) return;
    const parsed = JSON.parse(data) as Record<string, unknown>;
    if (event === 'plan-delta') {
      const text = parsed.text;
      if (typeof text === 'string' && text) callbacks?.onPlanDelta?.(text);
    } else if (event === 'plan-done') {
      const donePlan = parsed.plan;
      if (typeof donePlan === 'string') {
        plan = donePlan;
        callbacks?.onPlanDone?.(donePlan);
      }
    } else if (event === 'patch-delta') {
      const text = parsed.text;
      if (typeof text === 'string' && text) callbacks?.onPatchDelta?.(text);
    } else if (event === 'patch-done') {
      const applied = parsed.applied;
      callbacks?.onPatchDone?.(typeof applied === 'number' ? applied : 0);
    } else if (event === 'patch-fallback') {
      const reason = parsed.reason;
      callbacks?.onPatchFallback?.(typeof reason === 'string' ? reason : '');
    } else if (event === 'delta') {
      const text = parsed.text;
      if (typeof text === 'string' && text) callbacks?.onDelta?.(text);
    } else if (event === 'done') {
      const doneCode = parsed.code;
      if (typeof doneCode === 'string') code = doneCode;
    } else if (event === 'error') {
      throw new ApiError(
        typeof parsed.message === 'string' ? parsed.message : 'Generation failed',
        typeof parsed.code === 'string' ? parsed.code : 'INTERNAL_ERROR',
        resp.status,
      );
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        handleEvent(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
      }
    }
    if (buffer.trim()) handleEvent(buffer);
  } finally {
    reader.cancel().catch(() => {});
  }

  if (code === null) {
    throw new ApiError('Stream ended without a result', 'INTERNAL_ERROR', resp.status);
  }
  return { code, plan };
}

export type ShareAccessMode = 'read_only' | 'editable';
export type PdfVisibilityMode = 'private' | 'public' | 'public_editable';

export interface ShareInfoResponse {
  token: string;
  pdf_id: string;
  access: ShareAccessMode;
  expires_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateShareResponse extends ShareInfoResponse {
  share_url: string;
  visibility?: PdfVisibilityMode;
}

export async function resolveShareToken(token: string): Promise<ShareInfoResponse> {
  const resp = await fetch(`api/share/${encodeURIComponent(token)}`);
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as ShareInfoResponse;
}

export async function createPdfShare(id: string, access: ShareAccessMode, expiresDays?: number): Promise<CreateShareResponse> {
  // A share link is a standalone capability token: creating one grants the chosen access
  // (read_only / editable) to anyone who holds the link, and does NOT change the presentation's
  // visibility. Identity-based access (visibility + ACL) is managed separately.
  const body: Record<string, unknown> = { access };
  if (expiresDays != null) body.expires_days = expiresDays;
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/share`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as CreateShareResponse;
}

export interface UpdatePdfVisibilityResponse {
  id: string;
  visibility: PdfVisibilityMode;
  updated_at: string;
}

export async function updatePdfVisibility(id: string, visibility: PdfVisibilityMode): Promise<UpdatePdfVisibilityResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/visibility`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ visibility }),
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as UpdatePdfVisibilityResponse;
}

// ─── Per-user access control list (identity-based sharing) ───────────────────
/**
 * Access an ACL entry grants. `owner` marks a CO-OWNER: a user the owner delegated their own
 * rights to (sync master / start a quiz, change the default permission, manage this list and
 * share links, view quiz recordings). Only user entries may hold it — groups get at most
 * `read_write`. Deleting the whole presentation stays with the real owner.
 */
export type PdfPermissionAccess = 'read_only' | 'read_write' | 'owner';

export interface PdfPermissionEntry {
  principal_type: 'user' | 'group';
  /** Set for user principals, null for groups. */
  email: string | null;
  /** Set for group principals, null for users. */
  group_id: string | null;
  access: PdfPermissionAccess;
  /** User: account name or email. Group: the group name. */
  display_name: string | null;
  /** Group only: number of members; null for users. */
  member_count: number | null;
  created_at: string;
  updated_at: string;
}

export interface PdfPermissionsResponse {
  pdf_id: string;
  default_visibility: PdfVisibilityMode;
  permissions: PdfPermissionEntry[];
}

export interface AccountSearchResult {
  email: string;
  display_name: string;
}

export async function listPdfPermissions(id: string): Promise<PdfPermissionsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/permissions`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PdfPermissionsResponse;
}

export async function upsertPdfPermission(id: string, email: string, access: PdfPermissionAccess): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/permissions`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, access }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function upsertPdfGroupPermission(id: string, groupId: string, access: PdfPermissionAccess): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/permissions`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ group_id: groupId, access }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function removePdfGroupPermission(id: string, groupId: string): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/permissions`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ group_id: groupId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function removePdfPermission(id: string, email: string): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/permissions`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function searchAccounts(query: string): Promise<AccountSearchResult[]> {
  const resp = await fetch(`api/accounts/search?q=${encodeURIComponent(query)}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { accounts: AccountSearchResult[] }).accounts;
}

// ─── User-defined groups (reusable member sets for sharing) ──────────────────
export interface GroupSummary {
  id: string;
  name: string;
  member_count: number;
  created_at: string;
  updated_at: string;
}

export interface GroupDetail {
  id: string;
  name: string;
  members: string[];
  created_at: string;
  updated_at: string;
}

export async function listGroups(): Promise<GroupSummary[]> {
  const resp = await fetch('api/groups');
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { groups: GroupSummary[] }).groups;
}

export async function createGroup(name: string, emails?: string[]): Promise<GroupDetail> {
  const resp = await fetch('api/groups', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, ...(emails && emails.length ? { emails } : {}) }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as GroupDetail;
}

export async function getGroup(groupId: string): Promise<GroupDetail> {
  const resp = await fetch(`api/groups/${encodeURIComponent(groupId)}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as GroupDetail;
}

export async function renameGroup(groupId: string, name: string): Promise<void> {
  const resp = await fetch(`api/groups/${encodeURIComponent(groupId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function deleteGroup(groupId: string): Promise<void> {
  const resp = await fetch(`api/groups/${encodeURIComponent(groupId)}`, { method: 'DELETE' });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function addGroupMember(groupId: string, email: string): Promise<string[]> {
  const resp = await fetch(`api/groups/${encodeURIComponent(groupId)}/members`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { members: string[] }).members;
}

export async function removeGroupMember(groupId: string, email: string): Promise<string[]> {
  const resp = await fetch(`api/groups/${encodeURIComponent(groupId)}/members`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { members: string[] }).members;
}

export interface CreateYoutubeTaskResponse {
  id: string;
  status: string;
  source_type: 'youtube';
  source_url: string;
  source_video_id: string;
  source_caption_language: string | null;
  host_mode?: 'solo' | 'dual';
  content_language?: 'zh-TW' | 'en' | null;
  category: string;
  created_at: string;
}

export async function createYoutubeTask(
  youtubeUrl: string,
  language?: string,
  hostMode?: 'solo' | 'dual',
  /** Category to file the new presentation under; omit/null = backend default. */
  category?: string | null,
  /** 產生出來的簡報要用哪一種語言（與 `language` 的「抓哪一種字幕」無關）。 */
  contentLanguage?: 'zh-TW' | 'en',
): Promise<CreateYoutubeTaskResponse> {
  const resp = await fetch('api/youtube', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      youtube_url: youtubeUrl,
      language: language?.trim() || undefined,
      host_mode: hostMode,
      category: category || undefined,
      content_language: contentLanguage,
    }),
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as CreateYoutubeTaskResponse;
}

export interface CreateBlankPdfResponse {
  id: string;
  status: string;
  title: string;
  original_filename: string;
  category: string;
  page_count: number;
  created_at: string;
}

/**
 * Create an empty deck holding a single blank slide, ready to be built up page by page.
 * Nothing is generated, so it comes back already 'ready' — no prompt step.
 */
export async function createBlankPdf(
  title?: string,
  /** Category to file it under; omit/null = backend default. */
  category?: string | null,
  /** 之後逐頁產生內容時要用的語言；省略 = 後端記下帳號設定的語言。 */
  contentLanguage?: 'zh-TW' | 'en',
): Promise<CreateBlankPdfResponse> {
  const resp = await fetch('api/pdfs/blank', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: title?.trim() || undefined,
      category: category || undefined,
      content_language: contentLanguage,
    }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as CreateBlankPdfResponse;
}

export async function deletePdf(id: string): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!resp.ok && resp.status !== 204) {
    throw await parseErrorBody(resp);
  }
}

export async function duplicatePdf(id: string): Promise<PdfListItem> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/duplicate`, {
    method: 'POST',
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as PdfListItem;
}

export async function exportPdfZip(id: string): Promise<Blob> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/export.zip`);
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return await resp.blob();
}

export async function importPdfZip(
  file: File,
  opts: {
    onProgress?: (loaded: number, total: number) => void;
    signal?: AbortSignal;
    /** Category to file the imported presentation under; omit/null = archive's own category. */
    category?: string | null;
  } = {},
): Promise<PdfListItem> {
  return await new Promise<PdfListItem>((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);

    const xhr = new XMLHttpRequest();
    // Sent as a query param rather than a multipart field: the backend streams the
    // zip straight to disk, so it never parses sibling fields.
    const query = opts.category ? `?category=${encodeURIComponent(opts.category)}` : '';
    xhr.open('POST', `api/pdfs/import.zip${query}`);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && opts.onProgress) {
        opts.onProgress(ev.loaded, ev.total);
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error', 'NETWORK_ERROR', 0));
    };

    xhr.onabort = () => {
      reject(new ApiError('Upload aborted', 'ABORTED', 0));
    };

    xhr.onload = () => {
      const text = xhr.responseText;
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        // ignore
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as PdfListItem);
        return;
      }

      if (isApiErrorBody(body)) {
        reject(new ApiError(body.error.message, body.error.code, xhr.status));
        return;
      }

      reject(new ApiError(`HTTP ${xhr.status}`, 'HTTP_ERROR', xhr.status));
    };

    if (opts.signal) {
      if (opts.signal.aborted) {
        xhr.abort();
        return;
      }
      opts.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }

    xhr.send(form);
  });
}

export async function updatePdfCategory(
  id: string,
  category: string,
): Promise<{ id: string; category: string; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/category`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ category }),
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as { id: string; category: string; updated_at: string };
}

export async function deleteCategory(
  category: string,
): Promise<{ category: string; reassigned_to: string; affected_count: number; updated_at: string }> {
  const resp = await fetch(`api/categories/${encodeURIComponent(category)}`, {
    method: 'DELETE',
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as { category: string; reassigned_to: string; affected_count: number; updated_at: string };
}

export async function retryFailedPdf(id: string): Promise<{ id: string; status: string; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as { id: string; status: string; updated_at: string };
}

/**
 * Submit the user's style / tone prompt and ask the backend to start the
 * full pipeline. `prompt` may be an empty string (user skipped customising).
 */
export async function startProcessing(
  id: string,
  prompt: string,
  requireScriptConfirmation: boolean,
  opts: {
    ttsVoice?: string;
    ttsSpeed?: number;
    scriptMaxCharsPerPage?: number;
    tonePrompt?: string;
    imageStylePrompt?: string;
    requireSplitConfirmation?: boolean;
    /** Solo narration vs two-host dialogue; omitted keeps the deck's upload-time choice. */
    hostMode?: 'solo' | 'dual';
    /** 產生語言；省略則沿用簡報在上傳畫面就記下的語言。 */
    contentLanguage?: 'zh-TW' | 'en';
    /** 使用者已確認要產生超過頁數門檻的 PDF（後端回 PAGE_COUNT_CONFIRMATION_REQUIRED 之後）。 */
    confirmPageCount?: boolean;
  } = {},
): Promise<StartProcessingResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt,
      require_script_confirmation: requireScriptConfirmation,
      require_split_confirmation: opts.requireSplitConfirmation,
      tts_voice: opts.ttsVoice,
      tts_speed: opts.ttsSpeed,
      script_max_chars_per_page: opts.scriptMaxCharsPerPage,
      host_mode: opts.hostMode,
      content_language: opts.contentLanguage,
      tone_prompt: opts.tonePrompt,
      image_style_prompt: opts.imageStylePrompt,
      confirm_page_count: opts.confirmPageCount || undefined,
    }),
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as StartProcessingResponse;
}

export interface RegenerateAudioResponse {
  id: string;
  page_number: number;
  script_url: string;
  audio_url: string;
  updated_at: string;
  audio_bytes?: number;
  audio_mime?: string;
}

export interface RewriteScriptResponse {
  id: string;
  page_number: number;
  script: string;
}

export interface GenerateVideoResponse {
  id: string;
  video_url: string;
  updated_at: string;
}

export interface AddSlideResponse {
  id: string;
  page_number: number;
  page_count: number;
  updated_at: string;
}

export interface DeleteSlideResponse {
  id: string;
  page_count: number;
  updated_at: string;
}

export interface MoveSlideResponse {
  id: string;
  page_count: number;
  updated_at: string;
}

export interface ReplaceSlideImageResponse {
  id: string;
  page_number: number;
  image_url: string;
  updated_at: string;
}

export interface ClearSlideImageResponse {
  id: string;
  page_number: number;
  /** false when the page had no picture to begin with (the call is still a success). */
  cleared: boolean;
  candidate_id: string | null;
  /** The cleared picture, kept as a candidate so it can be applied back. */
  candidate_image_url: string | null;
  updated_at: string;
}

export interface RegenerateSlideImageResponse {
  id: string;
  page_number: number;
  image_url: string;
  candidate_id?: string;
  updated_at: string;
}

export interface InpaintImageResponse {
  id: string;
  page_number: number;
  image_url: string;
  candidate_id: string;
  updated_at: string;
}

export interface UpdateTtsSettingsResponse {
  id: string;
  tts_voice: string;
  tts_speaker1_voice: string | null;
  tts_speaker2_voice: string | null;
  tts_speed: number;
  updated_at: string;
}

export interface UpdateScriptSettingsResponse {
  id: string;
  script_max_chars_per_page: number | null;
  updated_at: string;
}

export interface UpdatePdfTitleResponse {
  id: string;
  title: string;
  updated_at: string;
}

export interface RegeneratePdfTitleResponse {
  id: string;
  title: string;
  updated_at: string;
  source: 'script' | 'text';
}

export interface UpdatePdfPromptResponse {
  id: string;
  page_number: number;
  page_prompt: string | null;
  updated_at: string;
}

export interface PagePromptResponse {
  id: string;
  page_number: number;
  page_prompt: string | null;
  updated_at: string;
}

export async function fetchPagePrompt(
  id: string,
  pageNumber: number,
): Promise<PagePromptResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/prompt`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PagePromptResponse;
}

export async function updatePdfTitle(
  id: string,
  title: string,
): Promise<UpdatePdfTitleResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/title`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as UpdatePdfTitleResponse;
}

export async function regeneratePdfTitle(id: string): Promise<RegeneratePdfTitleResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/regenerate-title`, {
    method: 'POST',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RegeneratePdfTitleResponse;
}

export async function updatePdfPrompt(
  id: string,
  pageNumber: number,
  prompt: string,
): Promise<UpdatePdfPromptResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/prompt`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as UpdatePdfPromptResponse;
}

export async function fetchPagePolls(id: string, pageNumber: number, shareToken?: string): Promise<PagePoll[]> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/polls${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { polls?: PagePoll[] };
  return Array.isArray(data.polls) ? data.polls : [];
}

/** 取得某投票的投票人名單（僅限可編輯者／老師）。 */
export async function fetchPagePollVoters(id: string, pollId: number): Promise<PagePollVoter[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/polls/${encodeURIComponent(String(pollId))}/voters`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { voters?: PagePollVoter[] };
  return Array.isArray(data.voters) ? data.voters : [];
}

export async function createPagePoll(id: string, pageNumber: number, question: string, options: string[], showResults = true): Promise<PagePoll> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/polls`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question, options, show_results: showResults }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PagePoll;
}

export interface CreateVoicePagePollResponse {
  poll: PagePoll;
  transcript: string;
}

export async function createVoicePagePoll(
  id: string,
  pageNumber: number,
  audio: Blob,
  prompt: string,
): Promise<CreateVoicePagePollResponse> {
  const form = new FormData();
  const ext = audio.type.includes('mp4') ? 'm4a' : 'webm';
  form.append('audio', audio, `voice-poll.${ext}`);
  form.append('prompt', prompt);
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/polls/voice`, {
    method: 'POST',
    body: form,
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as CreateVoicePagePollResponse;
}
export async function deletePagePoll(id: string, pollId: number): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/polls/${encodeURIComponent(String(pollId))}`, {
    method: 'DELETE',
  });
  if (!resp.ok && resp.status !== 204) throw await parseErrorBody(resp);
}

export async function votePagePoll(id: string, pollId: number, voterId: string, optionIndex: number, shareToken?: string): Promise<PagePoll> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/polls/${encodeURIComponent(String(pollId))}/votes${suffix}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ voter_id: voterId, option_index: optionIndex }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PagePoll;
}

export async function resetPagePollVotes(id: string, pollId: number): Promise<PagePoll> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/polls/${encodeURIComponent(String(pollId))}/reset-votes`, {
    method: 'POST',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PagePoll;
}

export async function updatePagePoll(id: string, pollId: number, patch: { is_active: boolean }): Promise<PagePoll> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/polls/${encodeURIComponent(String(pollId))}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { poll: PagePoll };
  return data.poll;
}

export interface ReportWatchProgressInput {
  viewer_id: string;
  listened_ms: number;
  tab_hidden_ms: number;
  duration_ms: number | null;
  completed: boolean;
}

export interface WatchProgressReport {
  pdf_id: string;
  page_number: number;
  viewer_id: string;
  listened_ms: number;
  tab_hidden_ms: number;
  duration_ms: number | null;
  completed: boolean;
  updated_at: string;
}

export async function reportWatchProgress(
  id: string,
  pageNumber: number,
  input: ReportWatchProgressInput,
): Promise<WatchProgressReport> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/watch-progress`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as WatchProgressReport;
}

export interface PageWatchProgressStats {
  page_number: number;
  total_viewers: number;
  completed_viewers: number;
  avg_listened_ratio: number | null;
}

export interface PdfReportQuizQuestionSummary {
  question_id: string;
  question?: string;
  attempt_count: number;
  wrong_count: number;
  wrong_rate: number;
  /** Option texts in display order (absent on older backends). */
  options?: string[];
  /** Indices of the correct option(s). */
  answer_indices?: number[];
  explanation?: string;
}

export interface PdfReportQuestionStat {
  question_id: string;
  question: string;
  option_count: number;
  attempt_count: number;
  correct_count: number;
  wrong_count: number;
  correct_rate: number;
  option_votes: number[];
}

export interface PdfReportPollPageSummary {
  page_number: number;
  question?: string | null;
  total_votes: number;
  divergence_score: number;
}


export interface PdfReportWatchProgressPageSummary {
  page_number: number;
  total_viewers: number;
  completed_viewers: number;
  completion_rate: number;
  avg_listened_ratio: number | null;
}

/** One page's combined difficulty score (completion + poll divergence + question rate). */
export interface PdfReportPageDifficultySummary {
  page_number: number;
  difficulty_score: number | null;
  completion_rate: number | null;
  poll_divergence_score: number | null;
  question_count: number;
}

export interface PdfReportSummary {
  pdf_id: string;
  participant_count: number;
  quiz: {
    attempt_count: number;
    participant_count: number;
    average_score: number | null;
    hardest_questions?: PdfReportQuizQuestionSummary[];
    question_stats?: PdfReportQuestionStat[];
  };
  polls: {
    poll_count: number;
    vote_count: number;
    participant_count: number;
    participation_rate: number;
    most_divergent_pages?: PdfReportPollPageSummary[];
  };
  questions: {
    count: number;
    participant_count: number;
  };
  watch_progress: {
    pages: PdfReportWatchProgressPageSummary[];
    lowest_completion_pages?: PdfReportWatchProgressPageSummary[];
  };
  page_difficulty?: {
    pages: PdfReportPageDifficultySummary[];
  };
  generated_at: string;
}

export async function resetWatchProgress(id: string): Promise<{ ok: boolean; deleted_rows: number }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/watch-progress`, { method: 'DELETE' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; deleted_rows: number };
}

export async function fetchWatchProgress(id: string): Promise<PageWatchProgressStats[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/watch-progress`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { pages?: PageWatchProgressStats[] };
  return Array.isArray(data.pages) ? data.pages : [];
}

/** 單筆逐位觀眾的觀看明細（老師專用）。 */
export interface WatchProgressDetailRecord {
  page_number: number;
  viewer_id: string;
  listened_ms: number;
  tab_hidden_ms: number;
  duration_ms: number | null;
  completed: boolean;
  updated_at: string;
}

/** 取得逐位觀眾的觀看明細；給定 `page` 時只取單張投影片。 */
export async function fetchWatchProgressDetails(id: string, page?: number): Promise<WatchProgressDetailRecord[]> {
  const query = page != null ? `?page=${encodeURIComponent(String(page))}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/watch-progress/details${query}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { records?: WatchProgressDetailRecord[] };
  return Array.isArray(data.records) ? data.records : [];
}

export async function fetchPdfReportSummary(id: string): Promise<PdfReportSummary> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/report/summary`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PdfReportSummary;
}

export interface StudentAttemptQuestionResult {
  question_id: string;
  question: string;
  options: string[];
  selected: number[];
  correct_indices: number[];
  is_correct: boolean;
}

export interface StudentAttempt {
  attempt_id: number;
  quiz_id: number;
  quiz_title: string;
  score: number | null;
  submitted_at: string;
  question_results: StudentAttemptQuestionResult[];
}

export interface StudentRecord {
  client_id: string;
  attempt_count: number;
  average_score: number | null;
  attempts: StudentAttempt[];
}

export async function fetchPdfStudentRecords(id: string): Promise<StudentRecord[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/report/students`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { students?: StudentRecord[] };
  return Array.isArray(data.students) ? data.students : [];
}

export async function fetchReportAiSuggestions(id: string): Promise<string> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/report/ai-suggestions`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { suggestions?: string };
  return data.suggestions ?? '';
}

// 旁白時間軸區段（相對段起點）。
export interface SlideTimelineSeg {
  page: number;
  startMs: number;
  endMs: number;
}
export interface NarrationCursorPoint { tMs: number; x: number; y: number }
export interface NarrationStrokeData { tMs: number; points: { x: number; y: number; tMs?: number }[] }
// 原生畫筆（DrawingCanvas）的一筆畫，與其 DrawingStroke 結構一致（含顏色/粗細/橡皮擦）。
export interface NarrationDrawingStroke { color: string; lineWidth: number; points: [number, number][]; isEraser?: boolean }
export interface NarrationDrawingData { strokes: NarrationDrawingStroke[] }
// 錄音時原生畫筆每次變化的畫面快照（帶相對段起點時間與所屬頁碼；畫筆逐頁，重播以頁為單位取快照）。
export interface NarrationDrawSnapshot { tMs: number; data: NarrationDrawingData; page?: number }
// 錄音時播放原有 TTS 的區間（重播時同步播放該頁語音並切字幕）。startMs/endMs 相對段起點，fromSec 為該頁音檔起播秒數。
export interface NarrationAudioCue { startMs: number; endMs: number; page: number; fromSec: number }
// 一段錄音（一次錄音，可跨多頁）。
export interface NarrationSegment {
  id: string;
  duration_ms: number;
  pages: number[];
  slide_timeline: SlideTimelineSeg[];
  transcript_by_page: Record<string, string>;
  word_cues: { tMs: number; word: string }[];
  cursor_track: NarrationCursorPoint[];
  draw_track: NarrationStrokeData[];
  draw_snapshots: NarrationDrawSnapshot[];
  audio_cues: NarrationAudioCue[];
  created_at: string;
}
export interface NarrationList {
  segments: NarrationSegment[];
}
export interface NarrationTimelineUpload {
  durationMs: number;
  segments: SlideTimelineSeg[];
  cursorTrack?: NarrationCursorPoint[];
  drawTrack?: NarrationStrokeData[];
  drawSnapshots?: NarrationDrawSnapshot[];
  audioCues?: NarrationAudioCue[];
}

export async function getNarration(id: string): Promise<NarrationList> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/narration`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as NarrationList;
}

function narrationForm(audio: Blob, timeline: NarrationTimelineUpload): FormData {
  const form = new FormData();
  form.append('timeline', JSON.stringify(timeline));
  form.append('file', audio, 'audio.webm');
  return form;
}

export async function addNarrationSegment(
  id: string,
  audio: Blob,
  timeline: NarrationTimelineUpload,
): Promise<{ id: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/narration/segments`, { method: 'POST', body: narrationForm(audio, timeline) });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string };
}

export async function reRecordNarrationSegment(
  id: string,
  segId: string,
  audio: Blob,
  timeline: NarrationTimelineUpload,
): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/narration/segments/${encodeURIComponent(segId)}`, { method: 'PUT', body: narrationForm(audio, timeline) });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function deleteNarrationSegment(id: string, segId: string): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/narration/segments/${encodeURIComponent(segId)}`, { method: 'DELETE' });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function reorderNarrationSegments(id: string, order: string[]): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/narration/order`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ order }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export function narrationSegmentAudioUrl(id: string, segId: string): string {
  return `api/pdfs/${encodeURIComponent(id)}/narration/segments/${encodeURIComponent(segId)}/audio`;
}

export async function transcribeNarrationSegment(id: string, segId: string): Promise<{ transcript_by_page: Record<string, string> }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/narration/segments/${encodeURIComponent(segId)}/transcribe`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { transcript_by_page: Record<string, string> };
}

export async function updateNarrationTranscript(id: string, segId: string, transcriptByPage: Record<string, string>): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/narration/segments/${encodeURIComponent(segId)}/transcript`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ transcript_by_page: transcriptByPage }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function fetchCoursePackage(id: string): Promise<{ blob: Blob; filename: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/course-package`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  const blob = await resp.blob();
  const filename = filenameFromContentDisposition(resp.headers.get('content-disposition'), 'course-package.zip');
  return { blob, filename };
}

export type { TutorProposal } from '../../types';

export interface PageAskMessage {
  role: 'user' | 'assistant';
  content: string;
  /** UI-only: human-readable notes of tools the tutor called for this answer (ignored by the backend). */
  toolNotes?: string[];
}

/**
 * Asks the AI tutor a question about a page. The backend responds with an SSE
 * stream so the answer can be shown token-by-token as it's generated:
 * - `event: tool`  — `{ name, args }`, the model called a read-only tool; reported via `onTool`.
 * - `event: delta` — `{ text }`, a chunk of the answer; reported via `onDelta` as it arrives.
 * - `event: done`  — `{ answer }`, the final answer after server-side normalization.
 * - `event: error` — `{ code, message }`, thrown as an `ApiError`.
 * Resolves with the final `{ answer }`.
 * `allowOutsideKnowledge` lets the tutor add knowledge from beyond the deck (marked as such);
 * omitted/false keeps it to the materials only.
 */
export async function askPageQuestion(
  id: string,
  pageNumber: number,
  question: string,
  shareToken?: string,
  history: PageAskMessage[] = [],
  verbosity?: 'brief' | 'detailed',
  allowOutsideKnowledge?: boolean,
  onDelta?: (delta: string) => void,
  onTool?: (call: { name: string; args: Record<string, unknown> }) => void,
  signal?: AbortSignal,
): Promise<{ answer: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (shareToken) headers['X-MakeSlide-Share-Token'] = shareToken;
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/ask`,
    { method: 'POST', headers, body: JSON.stringify({ question, history, ...(verbosity ? { verbosity } : {}), ...(allowOutsideKnowledge ? { allowOutsideKnowledge: true } : {}) }), signal },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  if (!resp.body) throw new ApiError('Empty response body', 'INTERNAL_ERROR', resp.status);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let answer: string | null = null;

  const handleEvent = (block: string): void => {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
      else if (line.startsWith('data:')) data += line.slice('data:'.length).trim();
    }
    if (!data) return;
    const parsed = JSON.parse(data) as Record<string, unknown>;
    if (event === 'tool') {
      const name = parsed.name;
      if (typeof name === 'string' && name) {
        const args = parsed.args && typeof parsed.args === 'object' ? (parsed.args as Record<string, unknown>) : {};
        onTool?.({ name, args });
      }
    } else if (event === 'delta') {
      const text = parsed.text;
      if (typeof text === 'string' && text) onDelta?.(text);
    } else if (event === 'done') {
      const doneAnswer = parsed.answer;
      if (typeof doneAnswer === 'string') answer = doneAnswer;
    } else if (event === 'error') {
      throw new ApiError(
        typeof parsed.message === 'string' ? parsed.message : 'Failed to answer question',
        typeof parsed.code === 'string' ? parsed.code : 'INTERNAL_ERROR',
        resp.status,
      );
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        handleEvent(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
      }
    }
    if (buffer.trim()) handleEvent(buffer);
  } finally {
    reader.cancel().catch(() => {});
  }

  if (answer === null) {
    throw new ApiError('Stream ended without a result', 'INTERNAL_ERROR', resp.status);
  }
  return { answer };
}

export async function fetchQuizSets(id: string): Promise<QuizSet[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { quizzes?: QuizSet[] };
  return Array.isArray(data.quizzes) ? data.quizzes : [];
}

export async function generateQuizSet(
  id: string,
  prompt: string,
  existingQuestions: QuizQuestion[],
): Promise<{ title: string; questions: QuizQuestion[] }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, existing_questions: existingQuestions }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { title: string; questions: QuizQuestion[] };
}

export interface QuizFromPdfResult {
  title: string;
  questions: QuizQuestion[];
  /** 試卷沒附答案、由 AI 自行作答的題目 id，老師要逐題確認。 */
  ai_answered_ids: string[];
  /** 試卷題目超過 50 題，後面的沒有匯入。 */
  truncated: boolean;
  page_count: number;
}

/** 上傳試卷 PDF，回傳依原卷分好的題目（不存檔，由編輯器附加後老師再儲存）。 */
export async function importQuizFromPdf(id: string, file: File, instruction = ''): Promise<QuizFromPdfResult> {
  const form = new FormData();
  if (instruction.trim()) form.append('instruction', instruction.trim());
  form.append('file', file);
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/import-pdf`, { method: 'POST', body: form });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as QuizFromPdfResult;
}

export async function editQuizQuestion(id: string, prompt: string, question: QuizQuestion): Promise<QuizQuestion> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/edit-question`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, question }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { question: QuizQuestion }).question;
}

export async function saveQuizSet(
  id: string,
  payload: { title: string; prompt: string; questions: QuizQuestion[]; quizId?: number | null; time_limit_seconds?: number; exam_duration_minutes?: number; shuffle_questions?: boolean; is_public?: boolean; require_access_code?: boolean; record_camera?: boolean; strict_proctor?: boolean },
): Promise<QuizSet> {
  const url = payload.quizId
    ? `api/pdfs/${encodeURIComponent(id)}/quizzes/${encodeURIComponent(String(payload.quizId))}`
    : `api/pdfs/${encodeURIComponent(id)}/quizzes`;
  const resp = await fetch(url, {
    method: payload.quizId ? 'PUT' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: payload.title, prompt: payload.prompt, questions: payload.questions, time_limit_seconds: payload.time_limit_seconds ?? 0, exam_duration_minutes: payload.exam_duration_minutes ?? 120, shuffle_questions: payload.shuffle_questions ?? false, is_public: payload.is_public ?? false, require_access_code: payload.require_access_code ?? true, record_camera: payload.record_camera ?? true, strict_proctor: payload.strict_proctor ?? true }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as QuizSet;
}

export async function deleteQuizSet(id: string, quizId: number): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${encodeURIComponent(String(quizId))}`, {
    method: 'DELETE',
  });
  if (!resp.ok && resp.status !== 204) throw await parseErrorBody(resp);
}

export async function copyQuizSetTo(srcId: string, quizId: number, targetId: string): Promise<QuizSet> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(srcId)}/quizzes/${encodeURIComponent(String(quizId))}/copy-to/${encodeURIComponent(targetId)}`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as QuizSet;
}

export interface UpdatePdfCoverFromPageResponse {
  id: string;
  page_number: number;
  cover_url: string;
  cover_thumbnail_url: string;
  updated_at: string;
}

export async function updatePdfCoverFromPage(
  id: string,
  pageNumber: number,
): Promise<UpdatePdfCoverFromPageResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/cover/from-page/${encodeURIComponent(String(pageNumber))}`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as UpdatePdfCoverFromPageResponse;
}

export interface RegenerateAllImagesResponse {
  id: string;
  page_count: number;
  updated_at: string;
}

export async function addSlide(id: string, afterPageNumber: number): Promise<AddSlideResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ after_page_number: afterPageNumber }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as AddSlideResponse;
}

export interface SplitPageResponse {
  id: string;
  page_number: number;
  new_page_number: number;
  page_count: number;
  /** Titles of the two re-planned pages, so the result can be named rather than just counted. */
  first_title: string;
  second_title: string;
  /** Whether the rebuild (image → script → audio) was scheduled for both pages. */
  regenerating: boolean;
  /** Why it was not: 'ALREADY_RUNNING' when the deck already has a job. */
  regenerate_error?: 'ALREADY_RUNNING' | 'START_FAILED';
  updated_at: string;
}

/**
 * Split an over-full page in two by re-planning it.
 *
 * The model writes a fresh outline for each half and the deck's regenerate job then rebuilds both
 * pages' image, script and audio from those outlines — so this returns quickly and the pages are
 * visibly unfinished (old picture, no narration) until that job completes.
 */
export async function splitSlide(id: string, pageNumber: number): Promise<SplitPageResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/split`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SplitPageResponse;
}

export async function deleteSlide(id: string, pageNumber: number): Promise<DeleteSlideResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}`,
    { method: 'DELETE' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as DeleteSlideResponse;
}

export async function moveSlide(
  id: string,
  fromPageNumber: number,
  toPageNumber: number,
): Promise<MoveSlideResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/move`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      from_page_number: fromPageNumber,
      to_page_number: toPageNumber,
    }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as MoveSlideResponse;
}

/**
 * `mode` only matters on a page with an element layer (docs/page-elements.md §3.4): `base`
 * (default) swaps the picture under the elements; `fuse` means the new picture already contains
 * them (an AI redraw of the composite) and the layer is dropped.
 */
export async function replaceSlideImage(
  id: string,
  pageNumber: number,
  file: File,
  mode: 'base' | 'fuse' = 'base',
): Promise<ReplaceSlideImageResponse> {
  const form = new FormData();
  // Fields must precede the file: the server reads them off the file part it awaits.
  form.append('mode', mode);
  form.append('file', file);
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/replace-image`,
    { method: 'POST', body: form },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as ReplaceSlideImageResponse;
}

/**
 * Throws the page's picture away so the next AI run draws a new one from the text instead of
 * editing the old picture. The cleared picture comes back as an image candidate.
 */
export async function clearSlideImage(id: string, pageNumber: number): Promise<ClearSlideImageResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/clear-image`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as ClearSlideImageResponse;
}

export async function regenerateSlideImage(
  id: string,
  pageNumber: number,
  prompt: string,
  history: ChatMessage[] = [],
): Promise<RegenerateSlideImageResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/regenerate-image`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt, history }),
    },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RegenerateSlideImageResponse;
}

export async function inpaintImage(
  id: string,
  pageNumber: number,
  maskFile: File | null,
  referenceFile: File | null,
  prompt: string,
): Promise<InpaintImageResponse> {
  const form = new FormData();
  if (maskFile) form.append('mask', maskFile);
  if (referenceFile) form.append('reference', referenceFile);
  form.append('prompt', prompt);
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/inpaint-image`,
    { method: 'POST', body: form },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as InpaintImageResponse;
}

export async function updatePdfTtsSettings(
  id: string,
  ttsVoice: string,
  ttsSpeed: number,
  /** Dual-host voices for this deck; null = use the global speaker voice. */
  speakerVoices?: { speaker1: string | null; speaker2: string | null },
): Promise<UpdateTtsSettingsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/tts-settings`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tts_voice: ttsVoice,
      tts_speed: ttsSpeed,
      tts_speaker1_voice: speakerVoices?.speaker1 ?? null,
      tts_speaker2_voice: speakerVoices?.speaker2 ?? null,
    }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as UpdateTtsSettingsResponse;
}

export async function updatePdfScriptSettings(
  id: string,
  scriptMaxCharsPerPage: number | null,
  hostMode?: 'solo' | 'dual',
  /**
   * Target characters for one step of an animated page. Omitted leaves the stored value alone —
   * the backend only writes the field when it is sent, so a caller that does not know about it
   * cannot clear it.
   */
  scriptCharsPerStep?: number | null,
): Promise<UpdateScriptSettingsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/script-settings`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      script_max_chars_per_page: scriptMaxCharsPerPage,
      ...(hostMode ? { host_mode: hostMode } : {}),
      ...(scriptCharsPerStep !== undefined ? { script_chars_per_step: scriptCharsPerStep } : {}),
    }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as UpdateScriptSettingsResponse;
}

/**
 * The steps of one page as they stand right now.
 *
 * Used while a re-narration is running: the words land in the manifest as soon as they are
 * written and each clip as it is recorded, so polling this shows the page filling in step by
 * step — whereas reloading the deck detail refetches every page to learn about one.
 */
export async function fetchPageSteps(
  id: string,
  pageNumber: number,
): Promise<{ page_number: number; steps: PdfDetailPageStep[] }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/steps`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { page_number: number; steps: PdfDetailPageStep[] };
}

export interface SavePageStepScriptResponse {
  page_number: number;
  step_index: number;
  script: string;
  audio_url: string | null;
  audio_duration_seconds: number | null;
  voice_error: string | null;
  updated_at: string;
}

/**
 * Write one step's narration on a step-built page, and (unless `voice: false`) re-record it.
 *
 * The page-level transcript save does not reach these words — a step-built page plays
 * `steps[].script` with one clip each — so this is the only way to edit what such a page says.
 */
export async function savePageStepScript(
  id: string,
  pageNumber: number,
  stepIndex: number,
  script: string,
  opts: { voice?: boolean } = {},
): Promise<SavePageStepScriptResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/steps/${stepIndex}/script`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ script, ...(opts.voice === false ? { voice: false } : {}) }),
    },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SavePageStepScriptResponse;
}

/**
 * Have the AI rewrite the step narration of a pptx-imported deck, optionally only for some pages.
 *
 * Returns as soon as the job starts; progress comes from `fetchPptxImportStatus`. Pages that are
 * not listed keep the narration and the audio they have.
 */
export async function renarratePptxSteps(
  id: string,
  opts: {
    pages?: number[];
    /** A whole page's worth, spread over the steps by what each reveals. The normal control. */
    charsPerPage?: number;
    /** An explicit per-step length; only for "every step this long" exactly. */
    charsPerStep?: number;
    /** Rewrite what the steps say without changing how long they are. */
    keepLengths?: boolean;
    textOnly?: boolean;
    instruction?: string;
  } = {},
): Promise<{ id: string; status: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pptx-narration`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...(opts.pages && opts.pages.length > 0 ? { pages: opts.pages } : {}),
      ...(opts.charsPerStep ? { chars_per_step: opts.charsPerStep } : {}),
      ...(opts.charsPerPage ? { chars_per_page: opts.charsPerPage } : {}),
      ...(opts.keepLengths ? { keep_lengths: true } : {}),
      ...(opts.textOnly ? { text_only: true } : {}),
      ...(opts.instruction?.trim() ? { instruction: opts.instruction.trim() } : {}),
    }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; status: string };
}

/**
 * 這份簡報的產生語言。上傳時選過一次，之後在「生成設定」還能改；改完只影響之後
 * 重新產生的內容（逐字稿、圖片、語音、測驗…），已經產生好的不會自動翻譯。
 */
export async function updatePdfContentLanguage(
  id: string,
  contentLanguage: 'zh-TW' | 'en',
): Promise<{ id: string; content_language: 'zh-TW' | 'en'; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/content-language`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content_language: contentLanguage }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; content_language: 'zh-TW' | 'en'; updated_at: string };
}

export async function updatePdfImageStyleSettings(
  id: string,
  imageStylePrompt: string,
): Promise<{ id: string; image_style_prompt: string | null; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/image-style-settings`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image_style_prompt: imageStylePrompt }),
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as { id: string; image_style_prompt: string | null; updated_at: string };
}

export async function regenerateAllImages(
  id: string,
  prompt: string,
): Promise<RegenerateAllImagesResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/regenerate-images`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RegenerateAllImagesResponse;
}

export interface StartRegenerateOptions {
  scripts?: { prompt?: string; script_max_chars_per_page?: number } | null;
  audio?: { voice?: string; speed?: number } | null;
  images?: { prompt: string } | null;
  animations?: Record<string, never> | null;
  /** Auto-detect regions, cut them out, erase them and add reveal animations, per page. */
  cutouts?: { prompt?: string; animate?: boolean } | null;
  page_numbers?: number[] | null;
}

/**
 * 啟動批次「重生」任務（逐字稿 / 語音 / 圖檔，至少選一）。
 * 後端以 image → script → audio 順序執行，進度以 {@link fetchRegenerateStatus}
 * 輪詢。回傳值是任務建立當下的初始狀態（202 Accepted）。
 */
export async function startRegenerateJob(
  id: string,
  options: StartRegenerateOptions,
): Promise<RegenJobState> {
  const body: Record<string, unknown> = {};
  if (options.scripts) {
    const scriptsBody: Record<string, unknown> = { prompt: options.scripts.prompt ?? '' };
    if (options.scripts.script_max_chars_per_page !== undefined) {
      scriptsBody.script_max_chars_per_page = options.scripts.script_max_chars_per_page;
    }
    body.scripts = scriptsBody;
  }
  if (options.audio) {
    const audioBody: Record<string, unknown> = {};
    if (options.audio.voice !== undefined) audioBody.voice = options.audio.voice;
    if (options.audio.speed !== undefined) audioBody.speed = options.audio.speed;
    body.audio = audioBody;
  }
  if (options.images) {
    body.images = { prompt: options.images.prompt };
  }
  if (options.animations) {
    body.animations = {};
  }
  if (options.cutouts) {
    const cutoutsBody: Record<string, unknown> = {};
    if (options.cutouts.prompt) cutoutsBody.prompt = options.cutouts.prompt;
    if (options.cutouts.animate !== undefined) cutoutsBody.animate = options.cutouts.animate;
    body.cutouts = cutoutsBody;
  }
  if (options.page_numbers?.length) {
    body.page_numbers = options.page_numbers;
  }
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/regenerate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RegenJobState;
}

/** 查詢批次重生任務的最新進度。未建立過任務時會回傳 404 ApiError。 */
export async function fetchRegenerateStatus(id: string): Promise<RegenJobState> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/regenerate/status`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RegenJobState;
}

export async function joinPlaybackSync(id: string, clientId: string, userCode?: string): Promise<SyncJoinResponse> {
  const body: { client_id: string; user_code?: string } = { client_id: clientId };
  const code = userCode?.trim();
  if (code) body.user_code = code;
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/join`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SyncJoinResponse;
}

export async function joinSharedPlaybackSync(
  id: string,
  clientId: string,
  shareToken: string,
): Promise<SyncJoinResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/share-join`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-makeslide-share-token': shareToken,
    },
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SyncJoinResponse;
}

export async function fetchPlaybackSyncState(id: string, clientId?: string, userCode?: string): Promise<SyncStateResponse> {
  const params = new URLSearchParams();
  if (clientId) params.set('client_id', clientId);
  if (clientId && userCode) params.set('user_code', userCode);
  const q = params.size > 0 ? `?${params.toString()}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/state${q}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SyncStateResponse;
}

// PlayPage 對同一個 (pdfId, clientId) 會從三個獨立來源平行呼叫 updatePlaybackSyncState()：
// 換頁/播放狀態變化的 effect、節流後的繪圖推送、節流後的游標推送。瀏覽器與網路都不保證
// 這些並行請求送達伺服器的順序與呼叫順序一致，沒有序號的話，較晚呼叫但較早到達的請求會先套用，
// 較早呼叫但較晚到達的請求接著無條件覆蓋過去，導致 follower 端看到的頁碼/秒數/繪圖內容悄悄
// 跳回較舊的狀態。這裡用一個依 (pdfId, clientId) 各自累計的單調序號，讓伺服器可以判斷並忽略
// 過期到達的請求；序號只要求嚴格遞增、不要求連續。
const syncStateSeqCounters = new Map<string, number>();

function nextSyncStateSeq(id: string, clientId: string): number {
  const key = `${id}:${clientId}`;
  const next = (syncStateSeqCounters.get(key) ?? 0) + 1;
  syncStateSeqCounters.set(key, next);
  return next;
}

export async function updatePlaybackSyncState(
  id: string,
  clientId: string,
  payload: {
    page_number: number;
    is_playing: boolean;
    current_time: number;
    follower_audio_unlocked?: boolean;
    realtime_poll_started?: boolean;
    quiz_mode?: boolean;
    active_quiz_id?: number | null;
    quiz_show_answers?: boolean;
    quiz_allow_reentry?: boolean;
    quiz_session_reset?: boolean;
    cursor_x?: number | null;
    cursor_y?: number | null;
    drawing_page_number?: number | null;
    drawing_json?: string | null;
  },
): Promise<{ ok: boolean; role: 'master'; updated_at: string }> {
  const seq = nextSyncStateSeq(id, clientId);
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, ...payload, seq }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; role: 'master'; updated_at: string };
}

export async function leavePlaybackSync(id: string, clientId: string): Promise<{ ok: boolean }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/leave`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean };
}

export async function submitSyncFollowerQuestion(
  id: string,
  clientId: string,
  question: string,
  userCode?: string,
): Promise<SyncFollowerQuestion> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/questions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, question, user_code: userCode }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SyncFollowerQuestion;
}

export async function toggleSyncDisplayedQuestion(
  id: string,
  clientId: string,
): Promise<{ ok: boolean; displayed_question_id: string | null }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/questions/toggle-display`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; displayed_question_id: string | null };
}

export async function deleteSyncFollowerQuestion(
  id: string,
  clientId: string,
  questionId: string,
): Promise<{ ok: boolean }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/questions/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, question_id: questionId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean };
}

export async function clearSyncFollowerQuestions(
  id: string,
  clientId: string,
): Promise<{ ok: boolean }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/questions/clear`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean };
}

export async function submitSyncQuizProgress(
  id: string,
  clientId: string,
  payload: { quiz_id: number; answered_count: number; total_questions: number; submitted?: boolean; reentry_allowed?: boolean; user_code?: string; leaves?: SyncQuizLeave[]; camera_error?: SyncCameraError | null; page_loaded_at?: string },
): Promise<{ ok: boolean }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/quiz/progress`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, ...payload }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean };
}

export interface QuizAccessCodeResponse {
  required: boolean;
  code: string;
  expires_at: string;
  window_ms: number;
  server_time: string;
}

/** 老師（擁有者）取得目前的考場驗證碼（每 2 分鐘更換）。 */
export async function fetchQuizAccessCode(id: string): Promise<QuizAccessCodeResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/quiz/access-code`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as QuizAccessCodeResponse;
}

/** 老師延長考試時間（預設 30 分鐘），回傳新的結束時刻。 */
export async function extendQuizExam(id: string, minutes = 30): Promise<{ quiz_ends_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/quiz/extend`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ minutes }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { quiz_ends_at: string };
}

/** 學生輸入考場驗證碼；錯誤時丟 ApiError（403 QUIZ_ACCESS_CODE_INVALID、429 QUIZ_ACCESS_CODE_RATE_LIMITED）。 */
export async function verifyQuizAccessCode(id: string, clientId: string, code: string, userCode?: string): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/quiz/access-code/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, code, ...(userCode ? { user_code: userCode } : {}) }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export async function submitQuizAttempt(
  id: string,
  quizId: number,
  payload: { client_id: string; session_id: string; code?: string | null; answers: Record<string, number[]>; score?: number },
): Promise<QuizAttempt> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/attempts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as QuizAttempt;
}

/** 作答草稿存到伺服器（docs/quiz-robustness-fixes.md #16）：斷線、關分頁、被鎖卷時仍保有部份答案，
 *  測驗結束時伺服器會把沒交卷學生的草稿自動提交。 */
export async function saveQuizDraft(
  id: string,
  quizId: number,
  payload: { client_id: string; session_id: string; code?: string | null; answers: Record<string, number[]> },
): Promise<{ ok: boolean; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/draft`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; updated_at: string };
}

/** 取回自己在伺服器上的作答草稿；沒有回 null。 */
export async function fetchQuizDraft(
  id: string,
  quizId: number,
  clientId: string,
  sessionId: string,
): Promise<Record<string, number[]> | null> {
  const params = new URLSearchParams({ client_id: clientId, session_id: sessionId });
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/draft?${params.toString()}`);
  if (resp.status === 404) return null;
  if (!resp.ok) throw await parseErrorBody(resp);
  const body = (await resp.json()) as { answers?: Record<string, number[]> };
  return body.answers ?? null;
}

export async function fetchQuizAttempts(id: string, quizId: number): Promise<QuizAttemptsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/attempts`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as QuizAttemptsResponse;
}

/**
 * 送出 multipart 表單並回報上傳進度（0～1）。fetch 量不到上傳進度，所以有 onProgress 時改用
 * XMLHttpRequest，回傳包成 Response，呼叫端照舊用 resp.ok／parseErrorBody。同源請求一樣會帶 cookie。
 */
export function postFormWithProgress(url: string, form: FormData, onProgress?: (fraction: number) => void): Promise<Response> {
  if (!onProgress || typeof XMLHttpRequest === 'undefined') return fetch(url, { method: 'POST', body: form });
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    // installShareTokenFetch 只包了 fetch；XHR 要自己帶分享 token，否則經分享連結進來的學生上傳會 403。
    const shareToken = shareTokenForApiUrl(url);
    if (shareToken) xhr.setRequestHeader(SHARE_TOKEN_HEADER, shareToken);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total)); };
    xhr.upload.onload = () => onProgress(1);
    xhr.onload = () => {
      resolve(new Response(xhr.responseText, {
        status: xhr.status,
        statusText: xhr.statusText,
        headers: { 'content-type': xhr.getResponseHeader('content-type') ?? 'application/json' },
      }));
    };
    xhr.onerror = () => reject(new TypeError('Network request failed'));
    xhr.ontimeout = () => reject(new TypeError('Network request timed out'));
    xhr.onabort = () => reject(new TypeError('Network request aborted'));
    xhr.send(form);
  });
}

export async function uploadQuizRecording(
  id: string,
  quizId: number,
  payload: { client_id: string; session_id: string; code?: string | null; blob: Blob },
  onProgress?: (fraction: number) => void,
): Promise<{ ok: boolean; size_bytes: number }> {
  const form = new FormData();
  form.append('session_id', payload.session_id);
  form.append('client_id', payload.client_id);
  if (payload.code) form.append('code', payload.code);
  form.append('recording', payload.blob, 'recording.webm');
  const resp = await postFormWithProgress(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/recordings`, form, onProgress);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; size_bytes: number };
}

export interface QuizRecording {
  id: number;
  session_id: string;
  client_id: string;
  code: string | null;
  display_name: string | null;
  size_bytes: number;
  mime_type: string | null;
  created_at: string;
  updated_at: string;
}

export async function fetchQuizRecordings(id: string, quizId: number): Promise<QuizRecording[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/recordings`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { recordings: QuizRecording[] }).recordings;
}

export function quizRecordingFileUrl(id: string, quizId: number, recordingId: number): string {
  return `api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/recordings/${recordingId}/file`;
}

/**
 * Download link for one quiz's score sheet (one row per attempt: name, code, per-question scores,
 * total). `lang` picks the CSV headers; `timeZone` makes the submission time the teacher's local time.
 */
export interface MergeTutorResult {
  merged_at: string;
  attempts_merged: number;
  attempts_with_tutor: number;
  attempts_anonymous: number;
  tutor_only_learners: number;
}

/** 把每位學生此刻的課後輔導答題數與能力落點寫進這份測驗的作答記錄（僅擁有者）。 */
export async function mergeTutorIntoQuiz(id: string, quizId: number): Promise<MergeTutorResult> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/merge-tutor`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as MergeTutorResult;
}

export function quizScoresCsvUrl(id: string, quizId: number, lang: 'zh-TW' | 'en', timeZone?: string): string {
  const params = new URLSearchParams({ lang });
  if (timeZone) params.set('tz', timeZone);
  return `api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/scores.csv?${params.toString()}`;
}

/** 下載試卷（variant='paper'）或含答案的解答（variant='answers'）PDF；僅可編輯者。 */
export async function downloadQuizPaperPdf(
  id: string,
  quizId: number,
  variant: 'paper' | 'answers',
  lang: 'zh-TW' | 'en',
): Promise<{ blob: Blob; filename: string }> {
  const params = new URLSearchParams({ variant, lang });
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/paper.pdf?${params.toString()}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(resp.headers.get('content-disposition') ?? '')?.[1];
  return { blob: await resp.blob(), filename: encoded ? decodeURIComponent(encoded) : `quiz-${quizId}-${variant}.pdf` };
}

export async function uploadEssayAnswer(
  id: string,
  quizId: number,
  payload: { client_id: string; session_id: string; code?: string | null; question_id: string; photos: Blob[] },
  onProgress?: (fraction: number) => void,
): Promise<{ ok: boolean; photo_count: number; graded: boolean }> {
  const form = new FormData();
  form.append('session_id', payload.session_id);
  form.append('client_id', payload.client_id);
  form.append('question_id', payload.question_id);
  if (payload.code) form.append('code', payload.code);
  payload.photos.forEach((photo, i) => form.append('photo', photo, `answer-${i}.jpg`));
  const resp = await postFormWithProgress(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/essay-answers`, form, onProgress);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; photo_count: number; graded: boolean };
}

/** 作答照片上的一塊區域；座標是佔照片寬、高的比例（0–1），photo 從 0 起算。 */
export interface GradingRegion { photo: number; left: number; top: number; right: number; bottom: number }

export interface GradingItem {
  id: string;
  kind: 'credit' | 'deduction';
  point: string;
  /** 正數；0 表示不給分／不扣分。 */
  points: number;
  region: GradingRegion | null;
  /** 老師目前生效的修正。 */
  correction: { id: number; original_point: string; original_points: number; reason: string; created_at: string } | null;
}

export interface GradingBreakdown { student_answer: string; items: GradingItem[]; comment: string }

export interface GradingCorrection {
  id: number;
  question_id: string;
  kind: 'credit' | 'deduction';
  original_point: string;
  original_points: number;
  new_point: string;
  new_points: number;
  reason: string;
  has_evidence: boolean;
  score_before: number;
  score_after: number;
  created_by: string | null;
  created_at: string;
  revoked_by: string | null;
  revoked_at: string | null;
}

export interface GradingCorrectionInput {
  sheet_token?: string;
  answer_id?: number;
  question_id: string;
  item_id: string;
  expected_point: string;
  expected_points: number;
  point: string;
  points: number;
  reason: string;
  region: GradingRegion | null;
}

function gradingCorrectionsUrl(id: string, quizId: number): string {
  return `api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/grading-corrections`;
}

/** 修正一個得分／扣分項目；同一份試卷之後的評分會參考。 */
export async function correctGradingItem(id: string, quizId: number, input: GradingCorrectionInput): Promise<{ id: number; score: number }> {
  const resp = await fetch(gradingCorrectionsUrl(id, quizId), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: number; score: number };
}

/** 這份試卷的修正紀錄，新到舊，含已撤銷的。 */
export async function fetchGradingCorrections(id: string, quizId: number): Promise<GradingCorrection[]> {
  const resp = await fetch(gradingCorrectionsUrl(id, quizId));
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { corrections: GradingCorrection[] }).corrections;
}

export async function revokeGradingCorrection(id: string, quizId: number, correctionId: number): Promise<void> {
  const resp = await fetch(`${gradingCorrectionsUrl(id, quizId)}/${correctionId}`, { method: 'DELETE' });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export function gradingEvidenceUrl(id: string, quizId: number, correctionId: number): string {
  return `${gradingCorrectionsUrl(id, quizId)}/${correctionId}/evidence`;
}

/** 一份作答的批改影像（單一 HTML 檔）；download 為 true 時下載而不是在瀏覽器開啟。 */
export function essayReportUrl(id: string, quizId: number, sessionId: string, clientId: string, download = false): string {
  const query = new URLSearchParams({ session_id: sessionId, client_id: clientId, ...(download ? { download: '1' } : {}) });
  return `api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/essay-report?${query}`;
}

export interface QuizEssayAnswer {
  id: number;
  question_id: string;
  /** 對回同一份作答（依學生分組時用）。 */
  session_id: string;
  client_id: string;
  code: string | null;
  display_name: string | null;
  photo_count: number;
  max_score: number;
  ai_score: number | null;
  ai_feedback: string | null;
  /** 逐項明細；評語不是逐項格式時為 null。 */
  breakdown: GradingBreakdown | null;
  teacher_score: number | null;
  effective_score: number | null;
  updated_at: string;
}

/** 歷史紀錄裡的問答題；學生拿不到 AI 原始分數、老師改分與逐項明細，只有最後分數與評語。 */
export type HistoryEssayAnswerData = Omit<QuizEssayAnswer, 'ai_score' | 'teacher_score' | 'breakdown'> & Partial<Pick<QuizEssayAnswer, 'ai_score' | 'teacher_score' | 'breakdown'>>;

export interface EssayAnswersResult {
  answers: QuizEssayAnswer[];
  /** Teacher's saved grading instruction for this quiz (AI 修正評分標準). */
  gradingInstruction: string;
}

export async function fetchEssayAnswers(id: string, quizId: number): Promise<EssayAnswersResult> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/essay-answers`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { answers: QuizEssayAnswer[]; grading_instruction?: string };
  return { answers: data.answers, gradingInstruction: data.grading_instruction ?? '' };
}

/** Saves the teacher's grading instruction and re-grades all essay answers of this quiz with it. */
export async function regradeEssayAnswers(
  id: string,
  quizId: number,
  instruction: string,
): Promise<EssayAnswersResult & { regraded: number; keptCorrected: number }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/essay-regrade`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instruction }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { answers: QuizEssayAnswer[]; grading_instruction?: string; regraded?: number; kept_corrected?: number };
  return { answers: data.answers, gradingInstruction: data.grading_instruction ?? '', regraded: data.regraded ?? 0, keptCorrected: data.kept_corrected ?? 0 };
}

/** 只儲存問答題的評分標準（不重新閱卷）；之後的拍照批改與學生上傳都會沿用。 */
export async function saveGradingInstruction(id: string, quizId: number, instruction: string): Promise<string> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/grading-instruction`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instruction }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { grading_instruction: string }).grading_instruction;
}

export function essayAnswerPhotoUrl(id: string, quizId: number, answerId: number, index: number): string {
  return `api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/essay-answers/${answerId}/photo/${index}`;
}

export async function updateEssayTeacherScore(
  id: string,
  quizId: number,
  answerId: number,
  teacherScore: number | null,
): Promise<{ ok: boolean; teacher_score: number | null }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/essay-answers/${answerId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ teacher_score: teacherScore }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; teacher_score: number | null };
}

/** 紙本答卷的學號比對結果：併入既有線上作答、覆寫先前拍的紙本作答，或建立新的作答。 */
export interface PaperSheetMatch {
  kind: 'online' | 'paper' | 'new';
  display_name: string | null;
}

/** 一份待確認的紙本答卷（AI 已評、老師還沒存檔），手機與電腦都看得到。 */
export interface PaperSheetChoice {
  question_id: string;
  number: number;
  type: 'single' | 'multiple';
  option_count: number;
  answer_indices: number[];
  max_score: number;
  /** AI 在卷上讀到的選項（0 起算），沒作答為空陣列。 */
  selected: number[];
}

export interface PaperSheetGradeResult {
  token: string;
  created_at: string;
  photo_count: number;
  student_name: string;
  student_id: string;
  match: PaperSheetMatch;
  choices: PaperSheetChoice[];
  /** score 是 AI 給的；current_score 是老師逐項修正後的（沒有修正時相同）。 */
  essays: Array<{ question_id: string; number: number; max_score: number; score: number; current_score: number; feedback: string; breakdown: GradingBreakdown | null }>;
}

/** 拍照批改第一步：上傳一位學生的答卷照片，AI 辨識姓名學號並評分，成為一份待確認答卷（還不存檔）。 */
export async function gradePaperSheet(
  id: string,
  quizId: number,
  photos: Blob[],
  onProgress?: (fraction: number) => void,
): Promise<PaperSheetGradeResult> {
  const form = new FormData();
  photos.forEach((photo, i) => form.append('photos', photo, `sheet-${i}.jpg`));
  const resp = await postFormWithProgress(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/paper-sheets`, form, onProgress);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PaperSheetGradeResult;
}

/** 這份測驗所有待確認的紙本答卷（其他裝置拍的也在內）。 */
export async function fetchPendingPaperSheets(id: string, quizId: number): Promise<PaperSheetGradeResult[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/paper-sheets`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { sheets: PaperSheetGradeResult[] }).sheets;
}

export function paperSheetPhotoUrl(id: string, quizId: number, token: string, index: number): string {
  return `api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/paper-sheets/${encodeURIComponent(token)}/photo/${index}`;
}

/** 放棄一份待確認答卷（連照片一起刪掉）。 */
export async function discardPaperSheet(id: string, quizId: number, token: string): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/paper-sheets/${encodeURIComponent(token)}`, { method: 'DELETE' });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export interface StudentResultAttempt {
  /** null＝只有問答題、沒有選擇題作答列。 */
  attempt_id: number | null;
  session_id: string;
  client_id: string;
  source: 'online' | 'paper';
  submitted_at: string;
  /** 選擇題分數；這份作答一題選擇題都沒答時（例如答卷照片上沒有選擇題）為 null＝未作答，不計分。 */
  choice_score: number | null;
  essay_score: number;
  total: number;
  has_ungraded: boolean;
  /** 學生選的選項（question id → 0 起算的選項索引）。 */
  answers: Record<string, number[]>;
  /** 每題得分，依題目順序；未評的問答題為 null。 */
  question_scores: Array<number | null>;
}

export interface StudentResult {
  key: string;
  student_id: string;
  name: string;
  /** 有登入帳號的學生顯示帳號名稱，姓名不能在成績列表改。 */
  has_account: boolean;
  latest_total: number;
  /** 新到舊。 */
  attempts: StudentResultAttempt[];
}

/** 更正學生的學號與姓名，套用到這位學生的每一份作答。 */
export async function updateStudentIdentity(
  id: string,
  quizId: number,
  payload: { student_id: string; student_name: string; attempts: Array<{ session_id: string; client_id: string }> },
): Promise<{ student_id: string; student_name: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/students`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { student_id: string; student_name: string };
}

/** 這份測驗的成績，依學號分組（每位學生的每一份作答都在內）。 */
export async function fetchStudentResults(id: string, quizId: number): Promise<{ full_mark: number; choice_max: number; essay_max: number; students: StudentResult[] }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/student-results`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { full_mark: number; choice_max: number; essay_max: number; students: StudentResult[] };
}

/** 老師改了學號時重新查比對結果。 */
export async function matchPaperSheetStudent(id: string, quizId: number, studentId: string): Promise<PaperSheetMatch> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/paper-sheets/match?student_id=${encodeURIComponent(studentId)}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { match: PaperSheetMatch }).match;
}

/** 拍照批改第二步：老師確認（可更正）姓名學號後寫入作答記錄。 */
export async function confirmPaperSheet(
  id: string,
  quizId: number,
  token: string,
  student: { student_id: string; student_name: string; essay_scores?: Record<string, number>; choice_answers?: Record<string, string> },
): Promise<{ attempt_id: number; merged_with_online: boolean; essay_total: number }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quizzes/${quizId}/paper-sheets/${encodeURIComponent(token)}/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(student),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { attempt_id: number; merged_with_online: boolean; essay_total: number };
}

export async function answerSyncFollowerQuestionsWithAi(
  id: string,
  clientId: string,
): Promise<SyncAiAnswer> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/questions/ai-answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SyncAiAnswer;
}

export async function clearSyncAiAnswer(
  id: string,
  clientId: string,
): Promise<{ ok: boolean }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/questions/clear-ai-answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean };
}

export async function summarizeSyncFollowerQuestions(
  id: string,
  clientId: string,
): Promise<{ summary: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/questions/summarize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { summary: string };
}

/**
 * 向後端送出「停止正在執行中的重生任務」請求；實際會在下一個頁面安全檢查點
 * 停止，並讓 status 進入 `cancelling` → `cancelled`。
 */
export type AddPagesStep =
  | 'generating_outline'
  | 'rendering_images'
  | 'generating_scripts'
  | 'synthesizing_audio';

export interface AddPagesPageResult {
  pageNumber: number;
  imageDone: boolean;
  scriptPreview: string | null;
}

export interface AddPagesJobState {
  pdfId: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled';
  step: AddPagesStep | null;
  progress: { current: number; total: number } | null;
  addedPageNumbers: number[];
  totalPagesAfter: number | null;
  insertAfterPage: number | null;
  pageResults: AddPagesPageResult[];
  /** 只新增頁面與圖片，沒有產生逐字稿與語音（舊後端沒有此欄位）。 */
  imagesOnly?: boolean;
  error: string | null;
  startedAt: string;
  updatedAt: string;
}

export interface StartAddPagesOptions {
  prompt?: string;
  outlineText?: string;
  insertAfterPage?: number;
  /** 只新增頁面與圖片，不產生逐字稿與語音。 */
  imagesOnly?: boolean;
}

export async function startAddPagesFromPrompt(
  id: string,
  opts: StartAddPagesOptions,
): Promise<AddPagesJobState> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/add-pages-from-prompt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: opts.prompt ?? '',
      outline_text: opts.outlineText,
      insert_after_page: opts.insertAfterPage,
      ...(opts.imagesOnly ? { images_only: true } : {}),
    }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as AddPagesJobState;
}

export async function fetchAddPagesStatus(id: string): Promise<AddPagesJobState> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/add-pages-from-prompt/status`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as AddPagesJobState;
}

export async function cancelAddPagesJob(id: string): Promise<void> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/add-pages-from-prompt/cancel`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
}

export interface AddPagesOutlineChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AddPagesOutlineChatResponse {
  assistant_message: string;
  outline_text: string;
}

export interface PageGenerationPrompt {
  stage: string;
  prompt_text: string;
  model: string | null;
  created_at: string;
}

export async function fetchPageGenerationPrompts(
  pdfId: string,
  pageNumber: number,
): Promise<PageGenerationPrompt[]> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(pdfId)}/pages/${encodeURIComponent(String(pageNumber))}/generation-prompts`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as PageGenerationPrompt[];
}

export type ParsedOutlineSlide = { title: string; line_count: number };

/** Dry-run the backend outline parser: how many pages (and which titles) an outline becomes. */
export async function parseAddPagesOutline(pdfId: string, outlineText: string, signal?: AbortSignal): Promise<ParsedOutlineSlide[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(pdfId)}/add-pages-outline-parse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ outline_text: outlineText }),
    signal,
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return ((await resp.json()) as { slides: ParsedOutlineSlide[] }).slides;
}

export async function continueAddPagesOutlineChat(
  pdfId: string,
  messages: AddPagesOutlineChatMessage[],
  insertAfterPage?: number,
): Promise<AddPagesOutlineChatResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(pdfId)}/add-pages-outline-chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages, insert_after_page: insertAfterPage }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as AddPagesOutlineChatResponse;
}

export async function cancelRegenerateJob(id: string): Promise<RegenJobState> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/regenerate/cancel`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RegenJobState;
}

/**
 * 還原最近一次重生任務啟動前的快照；包含圖片 / 逐字稿 / 語音，「原本不存在」
 * 的檔案也會被還原為不存在。
 */
export async function rollbackRegenerate(
  id: string,
): Promise<RollbackRegenerateResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/regenerate/rollback`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RollbackRegenerateResponse;
}

export async function generatePdfVideo(id: string): Promise<GenerateVideoResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/generate-video`, {
    method: 'POST',
  });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as GenerateVideoResponse;
}

/**
 * 只把逐字稿存回這一頁，不合成語音。TTS 沒有設定 API key 時，逐字稿編輯器改走這條路——
 * 否則使用者連「改個錯字存起來」都做不到（唯一的儲存入口是 regenerate-audio，它必然失敗）。
 */
export async function savePageScript(
  id: string,
  pageNumber: number,
  script: string,
): Promise<{ id: string; page_number: number; script: string }> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/script`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ script }),
    },
  );
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as { id: string; page_number: number; script: string };
}

/** One synthesis running on the server (backend/src/services/audioProgress.ts). */
export interface AudioProgressItem {
  page: number;
  step: number | null;
  chars: number;
  started_at: string;
  estimated_seconds: number;
  segments_done: number;
  segments_total: number;
}

export async function fetchAudioProgress(id: string): Promise<{ now: string; items: AudioProgressItem[] }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/audio-progress`, { cache: 'no-store' });
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as { now: string; items: AudioProgressItem[] };
}

export async function regeneratePageAudio(
  id: string,
  pageNumber: number,
  script: string,
): Promise<RegenerateAudioResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/regenerate-audio`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ script }),
    },
  );
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as RegenerateAudioResponse;
}

export async function rewritePageScript(
  id: string,
  pageNumber: number,
  prompt: string,
  script: string,
  context: {
    previousScript?: string;
    currentScript?: string;
    nextScript?: string;
    /**
     * Target length for this rewrite only. The deck's own setting is left alone — it is the
     * standing instruction, this is "make this one longer, just now".
     */
    targetChars?: number;
  } = {},
  history: ChatMessage[] = [],
): Promise<RewriteScriptResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/rewrite-script`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt,
        script,
        previous_script: context.previousScript,
        current_script: context.currentScript,
        next_script: context.nextScript,
        ...(context.targetChars ? { target_chars: context.targetChars } : {}),
        history,
      }),
    },
  );
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as RewriteScriptResponse;
}

/**
 * Ask about the current page. Responds as SSE so the panel can report progress:
 * - `event: tool`  — `{ name, args }`, a tool is starting. An image proposal takes ten seconds or
 *   more, and this is what lets the panel say so instead of appearing to hang.
 * - `event: done`  — `{ answer, proposals }`, the final answer and any offered edits.
 * - `event: error` — `{ code, message }`, thrown as an `ApiError`.
 */
export async function chatWithPageContext(
  id: string,
  pageNumber: number,
  question: string,
  history: ChatMessage[],
  onTool?: (call: { name: string; args: Record<string, unknown> }) => void,
  /** The box the user has dragged on the slide, if any; confines an image edit to it. */
  imageEditRegion?: { x: number; y: number; w: number; h: number } | null,
): Promise<PageChatResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/chat`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question,
        history,
        ...(imageEditRegion ? { image_edit_region: imageEditRegion } : {}),
      }),
    },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  if (!resp.body) throw new ApiError('Empty response body', 'INTERNAL_ERROR', resp.status);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: PageChatResponse | null = null;

  const handleEvent = (block: string): void => {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
      else if (line.startsWith('data:')) data += line.slice('data:'.length).trim();
    }
    if (!data) return;
    const parsed = JSON.parse(data) as Record<string, unknown>;
    if (event === 'tool') {
      const name = parsed.name;
      if (typeof name === 'string' && name) {
        onTool?.({ name, args: (parsed.args as Record<string, unknown>) ?? {} });
      }
    } else if (event === 'done') {
      result = {
        answer: typeof parsed.answer === 'string' ? parsed.answer : '',
        proposals: Array.isArray(parsed.proposals) ? (parsed.proposals as TutorProposal[]) : [],
      };
    } else if (event === 'error') {
      throw new ApiError(
        typeof parsed.message === 'string' ? parsed.message : 'Failed to answer',
        typeof parsed.code === 'string' ? parsed.code : 'INTERNAL_ERROR',
        resp.status,
      );
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      handleEvent(block);
    }
  }
  if (buffer.trim()) handleEvent(buffer);
  if (!result) throw new ApiError('Stream ended without an answer', 'INTERNAL_ERROR', resp.status);
  return result;
}

export async function fetchPageChatHistory(
  id: string,
  pageNumber: number,
): Promise<ChatHistoryResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/chat-history`,
  );
  if (!resp.ok) {
    throw await parseErrorBody(resp);
  }
  return (await resp.json()) as ChatHistoryResponse;
}

export async function clearPageChatHistory(id: string, pageNumber: number): Promise<void> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/chat-history`,
    { method: 'DELETE' },
  );
  if (!resp.ok && resp.status !== 204) {
    throw await parseErrorBody(resp);
  }
}

export async function confirmScript(id: string): Promise<{ id: string; status: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/confirm-script`, {
    method: 'POST',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; status: string };
}

// ---- Versioning (git history) ----

export interface FileVersionEntry {
  hash: string;
  date: string;
  message: string;
}

export interface FileHistoryResponse {
  history: FileVersionEntry[];
}

export async function fetchImageHistory(id: string, pageNumber: number): Promise<FileHistoryResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/image/history`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as FileHistoryResponse;
}

export async function fetchScriptHistory(id: string, pageNumber: number): Promise<FileHistoryResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/script/history`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as FileHistoryResponse;
}

export function imageVersionUrl(id: string, pageNumber: number, hash: string): string {
  return `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/image/versions/${encodeURIComponent(hash)}`;
}

/** The React slide's source history — where element edits now live, so where undo lives too. */
export async function fetchReactSlideHistory(id: string, pageNumber: number): Promise<FileHistoryResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/react-slide/history`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as FileHistoryResponse;
}

export async function fetchReactSlideVersion(id: string, pageNumber: number, hash: string): Promise<string> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/react-slide/versions/${encodeURIComponent(hash)}`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return resp.text();
}

export async function restoreReactSlideVersion(
  id: string,
  pageNumber: number,
  hash: string,
): Promise<{ code: string; compiled: string; updated_at: string }> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/react-slide/restore/${encodeURIComponent(hash)}`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { code: string; compiled: string; updated_at: string };
}

export async function fetchScriptVersion(id: string, pageNumber: number, hash: string): Promise<string> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/script/versions/${encodeURIComponent(hash)}`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return resp.text();
}

/**
 * Real per-sentence subtitle timing, present only when this page's audio was synthesized while
 * the "subtitleSyncMode: whisper" precision setting was on; null otherwise (the caller falls
 * back to buildSentenceTimeline()'s character-count estimate in that case).
 */
export async function fetchPageSubtitleTimeline(id: string, pageNumber: number): Promise<SentenceTimelineItem[] | null> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/subtitle-timeline`,
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  const body = (await resp.json()) as { timeline: SentenceTimelineItem[] | null };
  return body.timeline;
}

export interface RestoreImageResponse {
  id: string;
  page_number: number;
  image_url: string;
  updated_at: string;
}

export async function restoreImageVersion(
  id: string,
  pageNumber: number,
  hash: string,
): Promise<RestoreImageResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/image/restore/${encodeURIComponent(hash)}`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RestoreImageResponse;
}

export interface RestoreScriptResponse {
  id: string;
  page_number: number;
  script: string;
  updated_at: string;
}

// ---- GitHub sync ----

export interface GithubSyncResponse {
  ok: boolean;
  id: string;
  branch: string;
  repo_url: string;
}

export async function syncPresentationToGitHub(id: string): Promise<GithubSyncResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/github-sync`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as GithubSyncResponse;
}

export async function restoreScriptVersion(
  id: string,
  pageNumber: number,
  hash: string,
): Promise<RestoreScriptResponse> {
  const resp = await fetch(
    `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/script/restore/${encodeURIComponent(hash)}`,
    { method: 'POST' },
  );
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as RestoreScriptResponse;
}

export interface SearchResultItem {
  pdf_id: string;
  pdf_title: string | null;
  page_number: number | null;
  match_type: 'title' | 'script' | 'text' | 'semantic';
  snippet: string;
  score?: number;
}

export interface SearchResponse {
  query: string;
  results: SearchResultItem[];
  semantic?: boolean;
}

export async function searchPdfs(q: string, limit = 20, semantic = false): Promise<SearchResponse> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  if (semantic) params.set('semantic', 'true');
  const resp = await fetch(`api/search?${params.toString()}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SearchResponse;
}

export type QualityIssueCode =
  | 'missing_image'
  | 'missing_audio'
  | 'missing_script'
  | 'empty_script'
  | 'short_script'
  | 'animation_over_limit';

export interface PageQualityIssue {
  code: QualityIssueCode;
  detail?: string;
}

export interface PageQualityResult {
  pageNumber: number;
  issues: PageQualityIssue[];
}

export interface QualityCheckSummary {
  /** Completed (audio_ready) pages inspected. */
  pagesChecked: number;
  /** How many of those pages have at least one issue (the play-page badge count). */
  pagesWithIssues: number;
  /** Total issues across all flagged pages. */
  totalIssues: number;
}

export interface QualityCheckResponse {
  pages: PageQualityResult[];
  summary: QualityCheckSummary;
  checkedAt: string;
}

export async function fetchQualityCheck(id: string): Promise<QualityCheckResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/quality-check`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as QualityCheckResponse;
}

export interface ScriptContextBreak {
  pageNumber: number;
  nextPageNumber: number;
  suggestion: string;
}

export interface ScriptQualityResponse {
  contextBreaks: ScriptContextBreak[];
  analyzedAt: string;
}

export async function fetchScriptQuality(id: string): Promise<ScriptQualityResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/script-quality`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as ScriptQualityResponse;
}

export interface ImageMismatchResult {
  pageNumber: number;
  mismatch: boolean;
  detail: string;
}

export interface ImageQualityResponse {
  pages: ImageMismatchResult[];
  analyzedAt: string;
}

export async function fetchImageQuality(id: string): Promise<ImageQualityResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/image-quality`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as ImageQualityResponse;
}

export interface SyncAttendee {
  client_id: string;
  user_code: string | null;
  joined_at: string;
}

export async function fetchSyncAttendees(id: string): Promise<SyncAttendee[]> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/attendees`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const body = (await resp.json()) as { attendees: SyncAttendee[] };
  return body.attendees;
}

export async function kickSyncAttendee(id: string, clientId: string): Promise<{ ok: boolean; pdf_id: string; client_id: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/sync/attendees/${encodeURIComponent(clientId)}`, { method: 'DELETE' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { ok: boolean; pdf_id: string; client_id: string };
}

export async function updatePdfTags(id: string, tags: string): Promise<{ id: string; tags: string; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/tags`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; tags: string; updated_at: string };
}

export async function updatePdfDescription(id: string, description: string): Promise<{ id: string; description: string; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/description`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; description: string; updated_at: string };
}

export async function generatePdfDescription(id: string): Promise<{ id: string; description: string; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/generate-description`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; description: string; updated_at: string };
}

export interface SimilarPage {
  pdf_id: string;
  page_number: number;
  pdf_title: string | null;
  score: number;
}

export interface SimilarPagesResult {
  similar: SimilarPage[];
  indexed: boolean;
}

export async function fetchSimilarPages(id: string, pageNumber: number): Promise<SimilarPagesResult> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/similar`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SimilarPagesResult;
}

export async function updatePageNote(id: string, pageNumber: number, note: string): Promise<{ id: string; page_number: number; page_notes: string; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; page_number: number; page_notes: string; updated_at: string };
}

export async function generatePollDraft(id: string, pageNumber: number, question?: string): Promise<{ question: string; options: string[] }> {
  const trimmed = question?.trim() ?? '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/generate-poll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(trimmed ? { question: trimmed } : {}),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { question: string; options: string[] };
}

export async function updateLastPlayed(id: string): Promise<{ id: string; last_played_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/last-played`, { method: 'PATCH' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; last_played_at: string };
}

export async function incrementPlayCount(id: string): Promise<{ id: string; play_count: number }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/increment-play-count`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; play_count: number };
}

export async function startBatchExport(): Promise<{ jobId: string; status: string }> {
  const resp = await fetch('api/export/batch', { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { jobId: string; status: string };
}

export async function pollBatchExport(jobId: string): Promise<{ jobId: string; status: string; progress: number; total: number; error: string | null }> {
  const resp = await fetch(`api/export/batch/${encodeURIComponent(jobId)}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { jobId: string; status: string; progress: number; total: number; error: string | null };
}

export function batchExportDownloadUrl(jobId: string): string {
  return `api/export/batch/${encodeURIComponent(jobId)}/download`;
}

// Job-based counterpart to exportPdfZip(), so a single deck's export can show progress
// (PlayPage) instead of blocking on one long request — mirrors the batch export job/poll/
// download shape above.
export async function startSingleExportJob(id: string, shareToken?: string): Promise<{ jobId: string; status: string }> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/export-job${suffix}`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { jobId: string; status: string };
}

export async function pollSingleExportJob(
  id: string,
  jobId: string,
  shareToken?: string,
): Promise<{ jobId: string; status: string; progress: number; total: number; error: string | null }> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/export-job/${encodeURIComponent(jobId)}${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { jobId: string; status: string; progress: number; total: number; error: string | null };
}

export function singleExportJobDownloadUrl(id: string, jobId: string, shareToken?: string): string {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  return `api/pdfs/${encodeURIComponent(id)}/export-job/${encodeURIComponent(jobId)}/download${suffix}`;
}

export async function generateAiQuizQuestion(id: string, pageNumber: number): Promise<{ question: string; options: string[]; correct_index: number; explanation: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/generate-quiz-question`, { method: 'POST' });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { question: string; options: string[]; correct_index: number; explanation: string };
}

export interface PageComment {
  id: number;
  pdf_id: string;
  page_number: number;
  author: string;
  text: string;
  resolved: boolean;
  created_at: string;
}

export async function listPageComments(id: string, pageNumber: number, shareToken?: string): Promise<PageComment[]> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/comments${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { comments: PageComment[] };
  return data.comments;
}

export async function listAllComments(id: string, shareToken?: string): Promise<PageComment[]> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/comments${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { comments: PageComment[] };
  return data.comments;
}

export async function createPageComment(id: string, pageNumber: number, author: string, text: string, shareToken?: string): Promise<PageComment> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${pageNumber}/comments${suffix}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ author, text }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { comment: PageComment };
  return data.comment;
}

export async function resolvePageComment(id: string, commentId: number, resolved: boolean): Promise<PageComment> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/comments/${commentId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resolved }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { comment: PageComment };
  return data.comment;
}

export async function editPageComment(id: string, commentId: number, text: string): Promise<PageComment> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/comments/${commentId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  const data = (await resp.json()) as { comment: PageComment };
  return data.comment;
}

export async function deletePageComment(id: string, commentId: number): Promise<void> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/comments/${commentId}`, { method: 'DELETE' });
  if (!resp.ok) throw await parseErrorBody(resp);
}

export interface FromPagesSpec {
  pdf_id: string;
  page_number: number;
}

export interface FromPagesResponse {
  id: string;
  title: string;
  pageCount: number;
}

export async function createPdfFromPages(
  pages: FromPagesSpec[],
  title?: string,
  /** Category to file the new presentation under; omit/null = backend default. */
  category?: string | null,
): Promise<FromPagesResponse> {
  const resp = await fetch('api/pdfs/from-pages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pages, title, category: category || undefined }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as FromPagesResponse;
}

export interface CreateCollectionResponse {
  id: string;
  title: string;
  pageCount: number;
}

/**
 * Create a "collection" presentation from several source presentations. Each page is an
 * AI-generated summary of one source plus a link back to it; a quiz generated from the collection
 * aggregates the full content of every source.
 */
export async function createCollection(
  sourcePdfIds: string[],
  title?: string,
  /** Category to file the new collection under; omit/null = backend default. */
  category?: string | null,
): Promise<CreateCollectionResponse> {
  const resp = await fetch('api/pdfs/collections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_pdf_ids: sourcePdfIds, title, category: category || undefined }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as CreateCollectionResponse;
}

// ─── Page element layer (docs/page-elements.md §4) ──────────────────────────

export interface SavePageElementsResponse {
  id: string;
  page_number: number;
  updated_at: string;
  has_elements: boolean;
}

export interface BeautifyPageElementsResponse extends SavePageElementsResponse {
  elements: PageElement[];
  /** Ids the model actually moved; empty when it left everything where it was. */
  moved: string[];
  background_changed: boolean;
  has_beautify_undo: boolean;
  /** Half-failures worth telling the user about (the background, or the layout pass). */
  warnings: string[];
}

/** New background under the elements and/or AI re-layout; the elements stay editable either way. */
export async function beautifyPageElements(
  id: string,
  pageNumber: number,
  options: { instruction?: string; background?: boolean; relayout?: boolean },
): Promise<BeautifyPageElementsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/elements/beautify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(options),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as BeautifyPageElementsResponse;
}

export async function undoBeautifyPageElements(id: string, pageNumber: number): Promise<{ elements: PageElement[]; updated_at: string }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/elements/beautify/undo`, {
    method: 'POST',
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { elements: PageElement[]; updated_at: string };
}

export async function fetchPageElements(id: string, pageNumber: number, shareToken?: string | null): Promise<{ elements: PageElement[]; has_beautify_undo?: boolean; updated_at: string }> {
  const token = shareToken?.trim();
  const suffix = token ? `?share=${encodeURIComponent(token)}` : '';
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/elements${suffix}`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { elements: PageElement[]; has_beautify_undo?: boolean; updated_at: string };
}

export async function savePageElements(id: string, pageNumber: number, elements: PageElement[]): Promise<SavePageElementsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/elements`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ elements }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as SavePageElementsResponse;
}

export interface UploadPageElementAssetResponse {
  id: string;
  page_number: number;
  asset: string;
  width: number;
  height: number;
  bytes: number;
}

export async function uploadPageElementAsset(id: string, pageNumber: number, file: File): Promise<UploadPageElementAssetResponse> {
  const form = new FormData();
  form.append('file', file);
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/elements/assets`, {
    method: 'POST',
    body: form,
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as UploadPageElementAssetResponse;
}

export function pageElementAssetUrl(id: string, pageNumber: number, assetName: string): string {
  return `api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/elements/assets/${encodeURIComponent(assetName)}`;
}

// ─── Cut-out regions (docs/page-elements.md §9) ─────────────────────────────

export interface CutoutPageRegionsResponse {
  id: string;
  page_number: number;
  render_type: string | null;
  results: Array<{
    index: number;
    status: 'done' | 'failed';
    message: string | null;
    figure_id: string | null;
    effect_id: string | null;
    /** Transcript sentence (0-based) the cut-out illustrates; null when none was chosen. */
    line: number | null;
    sentence: string | null;
    /** immediate = shown from the start (title / first sentence); before-sentence = fades in one sentence ahead of `line`. */
    reveal: 'immediate' | 'before-sentence' | 'timeline' | null;
    params: { xPct: number; yPct: number; widthPct: number; heightPct: number } | null;
  }>;
  updated_at: string;
}

export async function cutoutPageRegions(
  id: string,
  pageNumber: number,
  regions: Array<{ x: number; y: number; w: number; h: number }>,
  options: { prompt?: string; animate?: boolean } = {},
): Promise<CutoutPageRegionsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/cutouts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ regions, ...options }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as CutoutPageRegionsResponse;
}

export interface DetectCutoutRegionsResponse {
  id: string;
  page_number: number;
  regions: Array<{ x: number; y: number; w: number; h: number; label?: string }>;
  /** How many raw candidates the analysis found before the model grouped them. */
  candidates: number;
  /** True when the model grouping ran. */
  refined: boolean;
}

export async function detectCutoutRegions(id: string, pageNumber: number): Promise<DetectCutoutRegionsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/cutouts/detect`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as DetectCutoutRegionsResponse;
}

// ─── Cut-out history (docs/page-elements.md §9.9) ───────────────────────────

export interface PageCutoutItem {
  figureId: string;
  caption: string | null;
  /** Where it was cut from (0..1). */
  origin: { x: number; y: number; w: number; h: number };
  /** Where the overlay shows it (0..1). */
  box: { x: number; y: number; w: number; h: number };
  effectId: string | null;
  hidden: boolean;
  /** exact: recorded in the history; paste-back: made before the history existed. */
  restorable: 'exact' | 'paste-back' | 'none';
  /** Cut out but with no reveal effect (the animation spec was full at the time): it never comes back during playback. */
  missingEffect: boolean;
}

export async function fetchPageCutouts(id: string, pageNumber: number): Promise<{ id: string; page_number: number; cuts: PageCutoutItem[] }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/cutouts`);
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { id: string; page_number: number; cuts: PageCutoutItem[] };
}

export async function setPageCutoutHidden(id: string, pageNumber: number, figureId: string, hidden: boolean): Promise<{ cuts: PageCutoutItem[] }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/cutouts/${encodeURIComponent(figureId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hidden }),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { cuts: PageCutoutItem[] };
}

export interface ApplyPageCutoutsResponse extends CutoutPageRegionsResponse {
  restored: Array<{ figureId: string; status: 'restored' | 'pasted-back' | 'skipped'; message?: string }>;
  cuts: PageCutoutItem[];
}

/** One batch: restore some cut-outs and cut new regions; the picture is rewritten once. */
export async function applyPageCutouts(
  id: string,
  pageNumber: number,
  changes: { restore: string[]; cut: Array<{ x: number; y: number; w: number; h: number; label?: string }>; prompt?: string; animate?: boolean },
): Promise<ApplyPageCutoutsResponse> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/cutouts/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(changes),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as ApplyPageCutoutsResponse;
}

/** Adds reveal effects for cut-outs that have none. */
export async function reattachPageCutoutEffects(id: string, pageNumber: number): Promise<{ attached: number; cuts: PageCutoutItem[] }> {
  const resp = await fetch(`api/pdfs/${encodeURIComponent(id)}/pages/${encodeURIComponent(String(pageNumber))}/cutouts/reattach`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (!resp.ok) throw await parseErrorBody(resp);
  return (await resp.json()) as { attached: number; cuts: PageCutoutItem[] };
}
