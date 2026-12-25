import type { HistoryEssayAnswerData } from './lib/api/pdfs';
import type { PageElement } from './lib/pageElements';
/**
 * PDF lifecycle states. `awaiting_prompt` is the initial state right
 * after upload — the frontend should show a prompt dialog and call
 * POST /api/pdfs/:id/start before the backend pipeline runs.
 */
export type PdfStatus =
  | 'awaiting_prompt'
  | 'uploaded'
  | 'processing'
  | 'awaiting_script_confirmation'
  | 'ready'
  | 'failed';

export type ProgressStep =
  | null
  | 'rendering'
  | 'rendering_video'
  | 'extracting_text'
  | 'text_extracted'
  | 'scripting'
  | 'script_ready'
  | 'synthesizing'
  | 'downloading_captions'
  | 'downloading_audio'
  | 'transcribing_audio';

export type PageStatus =
  | 'pending'
  | 'rendered'
  | 'text_ready'
  | 'script_ready'
  | 'audio_ready'
  | 'failed';

export type PageArtifact = 'image' | 'text' | 'script' | 'audio';
export type PageArtifactReason = 'initial' | 'regenerate' | 'resume' | 'retry' | 'dependency_changed' | 'manual_edit';
export type TimingEventStatus = 'running' | 'succeeded' | 'failed' | 'skipped' | 'canceled' | 'unknown';
export type TimingSlaStatus = 'met' | 'warning' | 'breached' | 'unknown';

export interface PdfDetailPageTimingItem {
  artifact: PageArtifact;
  status: TimingEventStatus;
  duration_ms: number | null;
  started_at: string | null;
  ended_at: string | null;
  sla_target_ms: number | null;
  sla_status: TimingSlaStatus;
  run_id: string | null;
  attempt: number | null;
  reason: PageArtifactReason | null;
  error_code?: string | null;
  error_message?: string | null;
}

export interface PdfDetailPageTimings {
  image: PdfDetailPageTimingItem | null;
  text: PdfDetailPageTimingItem | null;
  script: PdfDetailPageTimingItem | null;
  audio: PdfDetailPageTimingItem | null;
}

export type PipelineRunType =
  | 'initial'
  | 'retry'
  | 'resume'
  | 'regenerate_batch'
  | 'regenerate_page'
  | 'regenerate_artifact'
  | 'generate_video';

export type PipelineRunStatus = 'running' | 'succeeded' | 'failed' | 'canceled' | 'partial';

export type PipelineStage =
  | 'queue_wait'
  | 'source_prepare'
  | 'render_pages'
  | 'extract_text'
  | 'extract_figures'
  | 'split_text'
  | 'generate_scripts'
  | 'synthesize_audio'
  | 'generate_animations'
  | 'generate_title'
  | 'generate_video'
  | 'finalize';

export interface PipelineRunStageSummary {
  stage: PipelineStage;
  status: TimingEventStatus;
  attempt: number;
  started_at: string | null;
  ended_at: string | null;
  duration_ms: number | null;
  sla_target_ms: number | null;
  sla_status: TimingSlaStatus;
  error_code: string | null;
  error_message: string | null;
}

export interface LlmUsageSummary {
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  total_latency_ms: number;
  estimated_cost_usd: number | null;
}

export interface PipelineRunSummary {
  id: string;
  run_type: PipelineRunType;
  parent_run_id: string | null;
  triggered_by: string;
  status: PipelineRunStatus;
  attempt: number;
  started_at: string;
  ended_at: string | null;
  duration_ms: number | null;
  sla_status: TimingSlaStatus;
  error_code: string | null;
  error_message: string | null;
  metadata: Record<string, unknown> | null;
  stages: PipelineRunStageSummary[];
  llm_usage: LlmUsageSummary;
}

export interface PipelineRunsResponse {
  runs: PipelineRunSummary[];
}

export interface SlowArtifactSummary {
  page_number: number;
  artifact: PageArtifact;
  status: TimingEventStatus;
  duration_ms: number | null;
  sla_target_ms: number | null;
  sla_status: TimingSlaStatus;
  updated_at: string;
}

export interface SlowArtifactsResponse {
  artifacts: SlowArtifactSummary[];
}

export type SlaTargetKind = 'stage' | 'artifact';

export interface SlaTargetSetting {
  kind: SlaTargetKind;
  name: string;
  default_ms: number;
  override_ms: number | null;
  effective_ms: number;
  updated_at: string | null;
}

export interface SlaSettingsResponse {
  bounds: { min_ms: number; max_ms: number };
  stages: SlaTargetSetting[];
  artifacts: SlaTargetSetting[];
}

export interface PdfListItem {
  id: string;
  title: string | null;
  status: PdfStatus;
  page_count: number | null;
  progress_step: ProgressStep;
  progress_current: number | null;
  progress_total: number | null;
  cover_url: string | null;
  cover_thumbnail_url?: string | null;
  user_prompt: string | null;
  require_script_confirmation: boolean;
  category: string;
  owner_sub?: string | null;
  /** Best-effort human-readable name (or email) for `owner_sub`; null when the owner has never logged in since this field existed. */
  owner_name?: string | null;
  visibility?: 'private' | 'public' | 'public_editable';
  /**
   * 分享狀況彙總，只有簡報擁有者拿得到。因此 `undefined` 是「這不是我的簡報，
   * 看不到」，`0` 才是「確實沒有分享出去」——兩者在 UI 上的意思不同。
   */
  share_link_count?: number;
  /** 已過期但尚未刪除的分享連結數；不計入 `share_link_count`。 */
  share_expired_link_count?: number;
  share_user_count?: number;
  share_group_count?: number;
  tts_provider?: 'openai' | 'gemini' | 'cgu-air' | 'openrouter' | 'voai' | 'audiocpp';
  tts_voice?: string | null;
  tts_speed?: number | null;
  /** 這份簡報自訂的產生語言；null = 沿用帳號設定。 */
  content_language?: 'zh-TW' | 'en' | null;
  script_max_chars_per_page?: number | null;
  image_style_prompt?: string | null;
  total_audio_duration_seconds?: number | null;
  has_source_text?: boolean;
  github_sync_dirty?: boolean;
  github_synced_at?: string | null;
  tags?: string;
  last_played_at?: string | null;
  description?: string;
  play_count?: number;
  created_at: string;
  updated_at: string;
}

export type SlideRenderType = 'static-image' | 'gsap-image' | 'notebook' | 'react';

export type SlideAnimationEffectType =
  | 'fade-in'
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'pan-up'
  | 'pan-down'
  | 'highlight-box'
  | 'spotlight'
  | 'pointer'
  | 'text-callout'
  | 'shape'
  | 'step-list'
  | 'overlay-image'
  | 'formula'
  | 'pause-playback'
  | 'realtime-poll'
  | 'custom-script';

export type SlideAnimationEase = 'none' | 'power1.in' | 'power1.out' | 'power1.inOut' | 'power2.inOut' | 'elastic.out' | 'back.out';

/** SVG primitive shapes drawable by `shape` effects (design doc §12 V2 "SVG 圖元"). */
export type SlideAnimationShapeKind = 'circle' | 'rect' | 'ellipse' | 'arrow' | 'line' | 'triangle' | 'star' | 'hexagon';

/** Ties an effect's start time to a transcript sentence instead of a fixed offset. */
export interface SlideAnimationStartTrigger {
  type: 'transcript-line';
  /** 0-based index into the page script's sentence list. */
  line: number;
  /** Seconds to start before the referenced sentence's estimated playback time. */
  offsetSeconds?: number;
  /**
   * Whether the effect starts when the sentence begins or after it finishes.
   * Omitted means `'start'`, so specs written before this existed keep their behaviour.
   *
   * `'end'` is for effects that should play *after* the narration has said its piece —
   * the page then runs past the audio to finish the animation before advancing (see
   * `animationTimelineDurationSeconds` and PlayPage's `handleEnded`).
   */
  anchor?: 'start' | 'end';
}

export interface SlideAnimationEffect {
  id: string;
  target: 'slide';
  type: SlideAnimationEffectType;
  start: number;
  duration: number;
  ease: SlideAnimationEase;
  params?: Record<string, number>;
  /** When set, `start` is resolved at runtime from this transcript sentence's playback time. */
  startTrigger?: SlideAnimationStartTrigger;
  /**
   * Rotation angle in degrees for `pointer` effects (ignored by other effect types).
   * Defaults to `0` (pointing down-right) when omitted.
   */
  angle?: number;
  /** Arrow colour (CSS hex) for `pointer` effects. Defaults to `#f43f5e`. Ignored by other effect types. */
  pointerColor?: string;
  /** Arrow size in rem for `pointer` effects. Defaults to 2.5. Ignored by other effect types. */
  pointerSize?: number;
  /** Shape of the pointer. 'arrow' (default) = cursor SVG; 'dot' = filled circle. Ignored by other effect types. */
  pointerShape?: 'arrow' | 'dot' | 'cross';
  /** When `true`, the pointer pulses with a scale yoyo animation while visible. Ignored by other effect types. */
  pointerPulse?: boolean;
  /** Visible-state opacity (0–1) for `pointer` effects. Defaults to 1. Ignored by other effect types. */
  pointerOpacity?: number;
  /** Border colour (CSS hex) for `highlight-box` effects. Defaults to `#ef4444`. Ignored by other effect types. */
  highlightColor?: string;
  /** Border width (px) for `highlight-box` effects. Defaults to 4. Ignored by other effect types. */
  highlightBorderWidth?: number;
  /** Border radius (px) for `highlight-box` effects. Defaults to 8. Ignored by other effect types. */
  highlightBorderRadius?: number;
  /** Outer ring colour (CSS hex) for `highlight-box` effects. When set, adds a second outer border for contrast. Ignored by other effect types. */
  highlightOuterColor?: string;
  /** When `true`, the `highlight-box` border glow pulses periodically while visible. Ignored by other effect types. */
  highlightPulse?: boolean;
  /** Semi-transparent fill colour (CSS hex with optional alpha) for `highlight-box` effects. Default `'transparent'`. */
  highlightFillColor?: string;
  /** Border style for `highlight-box` effects. Defaults to `'solid'`. Ignored by other effect types. */
  highlightBorderStyle?: 'solid' | 'dashed' | 'dotted';
  /** When true, adds a drop shadow to the `highlight-box` overlay. Ignored by other effect types. */
  highlightShadow?: boolean;
  /** Caption text for `text-callout`, `pause-playback` and `realtime-poll` effects (ignored by other effect types). */
  text?: string;
  /** Font size in rem for `text-callout` effects. Defaults to 1.25. Ignored by other effect types. */
  textCalloutFontSize?: number;
  /** Background colour (CSS hex) for `text-callout` effects. Defaults to `#0f172a`. Ignored by other effect types. */
  textCalloutBgColor?: string;
  /** Text colour (CSS hex) for `text-callout` effects. Defaults to `#f8fafc`. Ignored by other effect types. */
  textCalloutTextColor?: string;
  /** Corner radius (px) for `text-callout` effects. Defaults to 8. Range 0-32. Ignored by other effect types. */
  textCalloutBorderRadius?: number;
  /** Text alignment for `text-callout` effects. Defaults to `'center'`. Ignored by other effect types. */
  textCalloutAlign?: 'left' | 'center' | 'right';
  /** Border colour (CSS hex) for `text-callout` effects. When set, adds a 2px solid border. Ignored by other effect types. */
  textCalloutBorderColor?: string;
  /** When true, adds a drop shadow to the `text-callout` box. Ignored by other effect types. */
  textCalloutShadow?: boolean;
  /** Maximum width in vw for `text-callout` effects. Range 10–80. Ignored by other effect types. */
  textCalloutMaxWidth?: number;
  /** Padding preset for `text-callout` effects. Defaults to `'md'`. Ignored by other effect types. */
  textCalloutPadding?: 'sm' | 'md' | 'lg';
  /** Mask colour (CSS hex) for `spotlight` effects. Defaults to `#000000`. Ignored by other effect types. */
  spotlightColor?: string;
  /** Mask opacity (0–1) for `spotlight` effects. Defaults to 0.6. Ignored by other effect types. */
  spotlightOpacity?: number;
  /** Soft-edge blur radius (px) for `spotlight` effects. 0 = hard edge. Ignored by other effect types. */
  spotlightSoftEdge?: number;
  /** Shape of the `spotlight` mask. `'circle'` (default) = elliptic; `'rect'` = rectangular. Ignored by other effect types. */
  spotlightShape?: 'circle' | 'rect';
  /** Corner radius (px) for rect-shaped `spotlight` effects. Defaults to 8. Range 0–32. Ignored by other effect types. */
  spotlightBorderRadius?: number;
  /** SVG primitive drawn by `shape` effects (ignored by other effect types). Defaults to `'circle'` when omitted. */
  shape?: SlideAnimationShapeKind;
  /**
   * Stroke colour (CSS hex, e.g. `#f43f5e`) for `shape` effects. Defaults to
   * `'#f43f5e'` when omitted. Ignored by other effect types.
   */
  color?: string;
  /** Fill colour (CSS hex) for `shape` effects. When absent the shape is hollow. Ignored by other effect types. */
  shapeFillColor?: string;
  /** Base opacity (0-1) for `shape` effects. Layered on top of GSAP fade-in/out. Defaults to 1. Ignored by other effect types. */
  shapeOpacity?: number;
  /** SVG stroke-dasharray value for `shape` effects. Empty string = solid. Format: space-separated numbers e.g. '8 4'. Ignored by other effect types. */
  shapeDashArray?: string;
  /** Corner radius (SVG rx units) for `rect` shape effects. Defaults to 6. Range 0–24. Ignored by other shape kinds and effect types. */
  shapeRectRadius?: number;
  /** When true, applies a stroke-colour glow to `shape` effects. Ignored by other effect types. */
  shapeGlow?: boolean;
  /**
   * Stroke width (SVG user units in a 100×100 viewBox) for `shape` effects.
   * Defaults to 5 when omitted. Ignored by other effect types.
   */
  strokeWidth?: number;
  /**
   * Bullet items for `step-list` effects (ignored by other effect types).
   * Each item is revealed in sequence (staggered fade-in) over `duration`.
   * Up to `MAX_STEP_LIST_ITEMS` items, each up to `MAX_STEP_LIST_ITEM_LENGTH` chars.
   */
  items?: string[];
  /** Background colour (CSS hex) for `step-list` effects. Defaults to `#1e293b`. Ignored by other effect types. */
  stepListBgColor?: string;
  /** Text colour (CSS hex) for `step-list` effects. Defaults to `#f1f5f9`. Ignored by other effect types. */
  stepListTextColor?: string;
  /** Font size in rem for `step-list` effects. Defaults to 1.1. Ignored by other effect types. */
  stepListFontSize?: number;
  /** Corner radius (px) for `step-list` effects. Defaults to 8. Range 0-32. Ignored by other effect types. */
  stepListBorderRadius?: number;
  /** Border colour (CSS hex) for `step-list` effects. When set, adds a 2px solid border. Ignored by other effect types. */
  stepListBorderColor?: string;
  /** List bullet/numbering style for `step-list` effects. Defaults to `'disc'`. Ignored by other effect types. */
  stepListBulletStyle?: 'disc' | 'decimal' | 'none';
  /** 0-based item index to highlight in `step-list` effects. Omitted means no highlighted item. Ignored by other effect types. */
  stepListHighlightIndex?: number;
  /**
   * Id of a figure extracted from the slide's source PDF (see
   * `fetchPageFigures`), shown as a positioned image overlay by
   * `overlay-image` effects (ignored by other effect types). Up to
   * `MAX_OVERLAY_IMAGE_FIGURE_ID_LENGTH` chars.
   */
  figureId?: string;
  /** Opacity (0–1) for `overlay-image` effects. Defaults to 1. Ignored by other effect types. */
  overlayImageOpacity?: number;
  /** Corner radius (px) for `overlay-image` effects. Defaults to 0. Range 0–48. Ignored by other effect types. */
  overlayImageBorderRadius?: number;
  /** When true, adds a drop shadow to the `overlay-image`. Ignored by other effect types. */
  overlayImageShadow?: boolean;
  /**
   * LaTeX source rendered as a math formula by `formula` effects (ignored by
   * other effect types), via KaTeX. Up to `MAX_FORMULA_LENGTH` chars.
   */
  formula?: string;
  /**
   * Font size in em units for `formula` effect rendering. Defaults to 1.5em.
   * Range: 0.5–4em. Ignored by other effect types.
   */
  formulaFontSize?: number;
  /** Background colour (CSS hex) for `formula` effects. Defaults to `#0f172a`. */
  formulaBgColor?: string;
  /** Text/symbol colour (CSS hex) for `formula` effects. Defaults to `#f8fafc`. */
  formulaTextColor?: string;
  /** Corner radius (px) for `formula` effects. Defaults to 8. Range 0-32. */
  formulaBorderRadius?: number;
  /** Border colour (CSS hex) for `formula` effects. When set, adds a 2px solid border. Ignored by other effect types. */
  formulaBorderColor?: string;
  /** When true, adds a drop shadow to the `formula` box. Ignored by other effect types. */
  formulaShadow?: boolean;
  /**
   * Id of a `PagePoll` already defined for this page (see `fetchPagePolls`),
   * shown by `realtime-poll` effects (ignored by other effect types).
   */
  pollId?: number;
  /**
   * Seconds to remain in the "entered" state after the entrance animation
   * completes before automatically reversing back to the original state
   * (same `duration`/`ease`, played in reverse). For overlay effect types
   * (`highlight-box`, `spotlight`, `pointer`, `text-callout`, `shape`, `step-list`, `overlay-image`, `formula`, `pause-playback`, `realtime-poll`, `custom-script`)
   * this fades the overlay back out; for whole-slide transform effect types
   * (`fade-in`, `zoom-in`, `zoom-out`, `pan-left`, `pan-right`, `pan-up`,
   * `pan-down`) this animates the slide back to its pre-effect state.
   */
  exitDuration?: number;
  /**
   * JavaScript source for `custom-script` effects, executed inside a
   * sandboxed `<iframe sandbox="allow-scripts">`. Ignored by other effect types.
   */
  code?: string;
  /** The prompt that produced `code`, kept so the user can iterate. Ignored by other effect types. */
  prompt?: string;
  /**
   * Multi-turn chat history with the AI custom-script generator, so each new
   * prompt can build on prior turns. Ignored by other effect types.
   */
  conversation?: ChatMessage[];
}

export interface SlideAnimationSpec {
  version: 1;
  enabled: boolean;
  effects: SlideAnimationEffect[];
  /**
   * Optional per-sentence animation guidance, keyed by 0-based transcript
   * line index (as a string). Free-text notes the user writes manually to
   * describe what animation they want for that sentence; reserved as
   * reference input for a future LLM-based animation generator.
   */
  hints?: Record<string, string>;
}

/** A figure (chart/image) extracted from the slide's source PDF page(s), for the figure-asset browser/picker. */
export interface PageFigure {
  id: string;
  caption: string | null;
  context: string | null;
  bbox: { xPct: number; yPct: number; widthPct: number; heightPct: number };
  source: 'raster' | 'vector' | 'uploaded' | 'cutout';
  image_url: string;
  /** Whether the user has excluded this figure from use as an image-generation reference. */
  excluded: boolean;
}

export interface PageFiguresResponse {
  page_number: number;
  source_pdf_pages: number[];
  figures: PageFigure[];
}

/**
 * One step of a step-built page: what is said, and the audio that says it. What the step *draws*
 * is in the page's React code, as elements tagged `data-ms-step-layer`.
 */
export interface PdfDetailPageStep {
  index: number;
  script: string;
  audio_url: string | null;
  audio_duration_seconds: number | null;
}

export interface PdfDetailPage {
  page_number: number;
  image_url: string | null;
  thumbnail_url?: string | null;
  text_url: string | null;
  script_url?: string | null;
  audio_url?: string | null;
  audio_duration_seconds?: number | null;
  render_type?: SlideRenderType;
  animation_spec_url?: string | null;
  /** URL to fetch this page's `.ipynb` (only set when render_type === 'notebook'). */
  notebook_url?: string | null;
  /** URL to fetch this page's React slide code + config (only set when render_type === 'react'). */
  react_slide_url?: string | null;
  /** Collection page: id of the source presentation this page links to (null for normal pages). */
  link_pdf_id?: string | null;
  /** Collection page: best-effort title of the linked source presentation. */
  link_pdf_title?: string | null;
  status: PageStatus;
  error_message?: string | null;
  timings?: PdfDetailPageTimings | null;
  page_notes?: string;
  /** Last-modified timestamp of this page's row; per-page cache-bust / live-update key. */
  updated_at?: string;
  /** True when this page has at least one poll defined (regardless of active/started state). */
  has_poll?: boolean;
  /** True when this page has at least one comment. */
  has_comment?: boolean;
  /** Page element layer (docs/page-elements.md); null when the page has none. */
  elements?: PageElement[] | null;
  /** The editable picture under the elements (same as image_url when there are none). */
  base_image_url?: string | null;
  /** True when regions were cut out of this page: the thumbnail shows the uncut picture, so
   *  playback must use the full image (the erased base under the reveal animation). */
  has_cutouts?: boolean;
  /** Steps of a step-built page (docs/pptx-animated-import-design.md §4); null for an ordinary one. */
  steps?: PdfDetailPageStep[] | null;
}

export interface PdfDetail {
  id: string;
  title: string | null;
  original_filename: string;
  status: PdfStatus;
  page_count: number | null;
  progress_step: ProgressStep;
  progress_current: number | null;
  progress_total: number | null;
  error_message: string | null;
  user_prompt: string | null;
  require_script_confirmation: boolean;
  category: string;
  owner_sub?: string | null;
  visibility?: 'private' | 'public' | 'public_editable';
  tts_provider?: 'openai' | 'gemini' | 'cgu-air' | 'openrouter' | 'voai' | 'audiocpp';
  tts_voice?: string | null;
  /** Dual-host voices for this deck; null = inherit the global speaker voice. */
  tts_speaker1_voice?: string | null;
  tts_speaker2_voice?: string | null;
  /** What "inherit the global voice" currently resolves to, for labelling the option. */
  global_tts_speaker1_voice?: string | null;
  global_tts_speaker2_voice?: string | null;
  tts_speed?: number | null;
  host_mode?: 'solo' | 'dual';
  /** 這份簡報自訂的產生語言；null = 沿用帳號設定（見 account_content_language）。 */
  content_language?: 'zh-TW' | 'en' | null;
  /** 沒自訂時實際會用到的語言，用來標示「沿用設定」的內容。 */
  account_content_language?: 'zh-TW' | 'en';
  script_max_chars_per_page?: number | null;
  /** Target characters for one step of an animated page; null = fall back to the per-page target. */
  script_chars_per_step?: number | null;
  image_style_prompt?: string | null;
  total_audio_duration_seconds?: number | null;
  share_mode?: 'read_only' | 'editable';
  /**
   * Whether the requester is this PDF's owner (or the PDF has no owner, i.e.
   * legacy/anonymous data), OR a delegated co-owner (see `is_co_owner`). The owner is always
   * read-write regardless of `visibility`/`share_mode`, which only restrict other visitors.
   */
  is_owner?: boolean;
  /**
   * True when `is_owner` comes from a delegated co-owner grant (ACL access `owner`) rather than
   * from being the uploader. Co-owners get every owner control except deleting the presentation.
   */
  is_co_owner?: boolean;
  /**
   * The requester's EFFECTIVE access level for this presentation — the higher of the two access
   * systems: identity-based (owner / read-write or read-only ACL / visibility default) and any
   * share-token capability. 'edit' (owner, read-write grant, or editable token), 'read'
   * (read-only grant/default or read-only token), or 'none'. Drives the read-only vs edit UI.
   */
  access_level?: 'none' | 'read' | 'edit';
  /** Whether the requester has an authenticated session (logged in). False for anonymous visitors. */
  is_authenticated?: boolean;
  has_source_text?: boolean;
  tags?: string;
  last_played_at?: string | null;
  description?: string;
  play_count?: number;
  created_at: string;
  updated_at: string;
  video_url?: string | null;
  pages: PdfDetailPage[];
  sources?: PdfSourceItem[];
}

export interface PdfSourceItem {
  id: number;
  pdf_id: string;
  source_kind: 'pdf' | 'txt' | 'youtube_caption' | 'youtube_audio';
  source_name: string | null;
  content_text: string;
  created_at: string;
  updated_at: string;
}

export interface PagePollOption {
  text: string;
  votes: number;
}

/** 單筆投票人記錄（老師專用名單）：voter_id 即投票者自設的 code（或匿名 voter-xxx）。 */
export interface PagePollVoter {
  voter_id: string;
  option_index: number;
  option_text: string;
  voted_at: string;
}

export interface PagePoll {
  id: number;
  pdf_id: string;
  page_number: number;
  question: string;
  options: PagePollOption[];
  total_votes: number;
  answered_count?: number;
  is_active: boolean;
  show_results: boolean;
  created_at: string;
  updated_at: string;
}

export type QuizQuestionType = 'single' | 'multiple' | 'essay';

export interface QuizOption {
  text: string;
}

export interface QuizQuestion {
  id: string;
  type: QuizQuestionType;
  question: string;
  options: QuizOption[];
  answer_indices: number[];
  explanation: string;
  score?: number | null;
  page_number?: number | null;
  /** 問答題（essay）的參考答案／評分重點，供 AI 閱卷用，不顯示給學生。 */
  reference_answer?: string;
}

export interface QuizSet {
  id: number;
  pdf_id: string;
  title: string;
  prompt: string;
  questions: QuizQuestion[];
  time_limit_seconds: number;
  /** 考試時間（分鐘，預設 120）：老師按「開始測驗」起算，時間到伺服器自動結束測驗（老師不在也會結束）。 */
  exam_duration_minutes?: number;
  shuffle_questions?: boolean;
  /** 是否公開：唯讀學生只看得到 public 的（或正在進行的）測驗。預設 false，老師可預先備題。 */
  is_public?: boolean;
  /** 考場驗證碼（預設 true）：開考後學生要輸入老師畫面上每 2 分鐘更換的六位數才能開始作答。 */
  require_access_code?: boolean;
  /** 作答時是否開相機錄影監考。預設 true；關閉則不請求相機、不錄影、不顯示錄影指示。 */
  record_camera?: boolean;
  /** 防弊鎖卷。預設 true；關閉時學生離開作答只警告、不自動交卷，老師端列出離開次數與時間。 */
  strict_proctor?: boolean;
  created_at: string;
  updated_at: string;
}

export interface UploadResponse {
  id: string;
  status: PdfStatus;
  title: string | null;
  original_filename: string;
  user_prompt: string | null;
  require_script_confirmation: boolean;
  category: string;
  has_source_text?: boolean;
  tts_provider?: 'openai' | 'gemini' | 'cgu-air' | 'openrouter' | 'voai' | 'audiocpp';
  host_mode?: 'solo' | 'dual';
  /** 這份簡報要用哪一種語言產生內容；建立當下寫入的系統語言，產生前還能改。 */
  content_language?: 'zh-TW' | 'en' | null;
  created_at: string;
  /**
   * Physical page count of an uploaded PDF (null for TXT/YouTube). Not the final slide count —
   * the pipeline paginates during generation — but a good-enough basis for the prompt modal's
   * pre-generation cost estimate.
   */
  source_page_count?: number | null;
}

export interface StartProcessingResponse {
  id: string;
  status: PdfStatus;
  user_prompt: string | null;
  require_script_confirmation: boolean;
  tts_voice?: string | null;
  tts_speed?: number | null;
  script_max_chars_per_page?: number | null;
  updated_at: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /**
   * UI-only: edits offered with this answer, pending the user's decision. Not sent back to the
   * server with the history — the model does not need to re-read its own proposals.
   */
  proposals?: TutorProposal[];
}

export interface ChatHistoryResponse {
  history: ChatMessage[];
}

/**
 * An edit the AI is offering, from a page-chat or tutor tool. Nothing has changed on the page —
 * see docs/tutor-edit-tools.md.
 */
export type TutorProposal =
  | { kind: 'image'; page: number; candidateId: string; imageUrl: string; instruction: string }
  | { kind: 'script'; page: number; original: string; proposed: string; instruction: string };

export interface PageChatResponse {
  answer: string;
  /**
   * Edits the assistant is offering with this answer. Nothing on the page has changed — the user
   * reviews each one and applies it (docs/tutor-edit-tools.md).
   */
  proposals?: TutorProposal[];
}

export type RegenStepName = 'script' | 'audio' | 'image' | 'animation' | 'cutout';

export type RegenStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export type RegenJobStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelling'
  | 'cancelled';

export interface RegenStepProgress {
  name: RegenStepName;
  status: RegenStepStatus;
  total: number;
  completed: number;
  eta_seconds: number | null;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface RegenJobState {
  job_id: string;
  pdf_id: string;
  steps: RegenStepProgress[];
  current_step: RegenStepName | null;
  step_index: number;
  status: RegenJobStatus;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
  error: string | null;
  message: string | null;
  cancel_requested: boolean;
  last_processed_page: number | null;
  last_generated_page: number | null;
  eta_seconds: number | null;
  estimated_completion_at: string | null;
  snapshot_id: string | null;
  rollback_available: boolean;
}

export interface RollbackRegenerateResponse {
  id: string;
  rolled_back_pages: number;
  asset_types: RegenStepName[];
  snapshot_id: string;
}

export type SyncRole = 'master' | 'follower';

export interface SyncFollowerQuestion {
  id: string;
  clientId: string;
  client_id?: string;
  code: string | null;
  /** Asker's account display name (Google name, falling back to email) when logged in; null for anonymous askers. */
  display_name?: string | null;
  question: string;
  show_on_screen?: boolean;
  createdAt: string;
  created_at?: string;
}

export interface SyncQuizProgress {
  client_id: string;
  code: string | null;
  /** 學員帳號顯示名稱（登入時），未登入為 null；code 為 null 時用來顯示。 */
  display_name?: string | null;
  quiz_id: number;
  answered_count: number;
  total_questions: number;
  submitted: boolean;
  reentry_allowed?: boolean;
  /** 作答中離開測驗畫面的紀錄；away_ms 為 null 表示尚未返回。舊後端不帶此欄。 */
  leaves?: SyncQuizLeave[];
  /** 問答題的 App 內相機打不開（瀏覽器不支援／被拒）；null 或未帶為正常。 */
  camera_error?: SyncCameraError | null;
  updated_at: string;
}

export type SyncCameraError = 'unsupported' | 'denied';

export interface SyncQuizLeave {
  left_at: string;
  away_ms: number | null;
}

export interface QuizAttempt {
  id: number;
  quiz_id: number;
  session_id: string;
  client_id: string;
  code: string | null;
  /** 學員帳號顯示名稱（登入時），未登入為 null；code 為 null 時用來顯示。 */
  display_name?: string | null;
  answers: Record<string, number[]>;
  score: number | null;
  submitted_at: string;
  created_at: string;
  updated_at: string;
  /** 測驗結束時由伺服器把作答草稿自動提交（學生沒有自己交卷）。 */
  auto_submitted?: boolean;
  /**
   * 「合併課後輔導」當下的快照。三者皆 null＝沒合併過（或未登入、無從比對）；
   * `tutor_answered` 為 0＝合併時查過但沒做過課後輔導。
   */
  tutor_answered?: number | null;
  tutor_level_estimate?: number | null;
  tutor_merged_at?: string | null;
  /** 同一份作答的問答題成績；學生要等測驗公開且沒有正在進行才有這個欄位。只交了問答題的列 id 為負、score 為 null。 */
  essay_answers?: HistoryEssayAnswerData[];
}

export interface QuizAttemptSession {
  session_id: string;
  submitted_at: string;
  attempts: QuizAttempt[];
}

export interface QuizAttemptsResponse {
  sessions: QuizAttemptSession[];
}

export interface SyncAiAnswer {
  id: string;
  answer: string;
  questionIds: string[];
  question_ids?: string[];
  createdAt: string;
  created_at?: string;
}

export interface SyncJoinResponse {
  pdf_id: string;
  role: SyncRole;
  user_code: string | null;
  master_client_id: string | null;
  page_number: number;
  is_playing: boolean;
  current_time: number;
  follower_audio_unlocked: boolean;
  realtime_poll_started: boolean;
  quiz_mode: boolean;
  active_quiz_id: number | null;
  quiz_session_id?: string | null;
  /** 進行中測驗的自動結束時間（ISO，依考試時間）；null 表示沒有進行中的測驗。 */
  quiz_ends_at?: string | null;
  /** 這場測驗要求考場驗證碼；quiz_access_verified 表示這位學生（client 或帳號）已驗證過。 */
  quiz_access_required?: boolean;
  quiz_access_verified?: boolean;
  quiz_show_answers: boolean;
  quiz_allow_reentry?: boolean;
  /** 伺服器上這位學生在進行中的場次已有有效的正式作答（換分頁、換瀏覽器也認得）。 */
  quiz_attempt_submitted?: boolean;
  follower_questions: SyncFollowerQuestion[];
  questions: SyncFollowerQuestion[];
  displayed_question_id: string | null;
  quiz_progress?: SyncQuizProgress[];
  ai_answer: SyncAiAnswer | null;
  updated_at: string;
  master_expires_at: string | null;
  online_count?: number;
  cursor_x?: number | null;
  cursor_y?: number | null;
  drawing_page_number?: number | null;
  drawing_json?: string | null;
}

export interface SyncStateResponse {
  pdf_id: string;
  role: SyncRole;
  user_code: string | null;
  master_client_id: string | null;
  page_number: number;
  is_playing: boolean;
  current_time: number;
  follower_audio_unlocked: boolean;
  realtime_poll_started: boolean;
  quiz_mode: boolean;
  active_quiz_id: number | null;
  quiz_session_id?: string | null;
  /** 進行中測驗的自動結束時間（ISO，依考試時間）；null 表示沒有進行中的測驗。 */
  quiz_ends_at?: string | null;
  /** 這場測驗要求考場驗證碼；quiz_access_verified 表示這位學生（client 或帳號）已驗證過。 */
  quiz_access_required?: boolean;
  quiz_access_verified?: boolean;
  quiz_show_answers: boolean;
  quiz_allow_reentry?: boolean;
  /** 伺服器上這位學生在進行中的場次已有有效的正式作答（換分頁、換瀏覽器也認得）。 */
  quiz_attempt_submitted?: boolean;
  follower_questions: SyncFollowerQuestion[];
  displayed_question_id: string | null;
  quiz_progress?: SyncQuizProgress[];
  ai_answer: SyncAiAnswer | null;
  updated_at: string;
  master_expires_at: string | null;
  online_count?: number;
  questions?: SyncFollowerQuestion[];
  cursor_x?: number | null;
  cursor_y?: number | null;
  drawing_page_number?: number | null;
  drawing_json?: string | null;
}
