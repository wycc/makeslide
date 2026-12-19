import type { PageStatus, PdfStatus, ProgressStep } from './statusMachine';

export type { PageStatus, PdfStatus, ProgressStep } from './statusMachine';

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

export interface PdfRow {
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
  require_script_confirmation: number;
  require_split_confirmation: number;
  category: string;
  owner_sub?: string | null;
  visibility?: 'private' | 'public' | 'public_editable';
  tts_voice: string | null;
  /** Dual-host voices for this deck; null = inherit the global speaker voice. */
  tts_speaker1_voice?: string | null;
  tts_speaker2_voice?: string | null;
  tts_speed: number | null;
  host_mode?: string | null;
  /**
   * 這份簡報產生內容要用的語言（'zh-TW' | 'en'）。null = 沿用帳號設定的
   * contentLanguage。見 services/deckContentLanguage.ts。
   */
  content_language?: string | null;
  script_max_chars_per_page: number | null;
  script_chars_per_step: number | null;
  image_style_prompt?: string | null;
  total_audio_duration_seconds?: number | null;
  source_type?: 'pdf' | 'youtube' | 'collection';
  source_url?: string | null;
  source_video_id?: string | null;
  source_caption_language?: string | null;
  github_synced_commit?: string | null;
  github_synced_at?: string | null;
  tags?: string;
  last_played_at?: string | null;
  description?: string;
  play_count?: number;
  created_at: string;
  updated_at: string;
}

export type SlideRenderType = 'static-image' | 'gsap-image' | 'notebook' | 'react';

export interface PageRow {
  pdf_id: string;
  page_number: number;
  page_uid: string;
  image_path: string | null;
  text_path: string | null;
  script_path: string | null;
  audio_path: string | null;
  audio_duration_seconds: number | null;
  status: PageStatus;
  error_message: string | null;
  // GSAP slide animation V1 — older SELECTs that don't need these cast rows
  // without them, so keep them optional at the type level.
  render_type?: SlideRenderType | null;
  animation_spec_path?: string | null;
  // Jupyter notebook page: relative path to the page's `.ipynb` asset.
  notebook_path?: string | null;
  // React slide page: relative path to the page's `.slide.jsx` source.
  react_slide_path?: string | null;
  // Collection presentation: id of the source pdf this page summarizes and links to.
  link_pdf_id?: string | null;
  // Page element layer: relative path to `<uid>.elements.json` (NULL = no elements).
  elements_path?: string | null;
  page_notes?: string;
  // The per-page instruction the user wrote for regenerating this page.
  page_prompt?: string | null;
  created_at: string;
  updated_at: string;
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
  require_split_confirmation: boolean;
  category: string;
  owner_sub?: string | null;
  /** Best-effort human-readable name (or email) for `owner_sub`, from the `accounts` table; null when the owner has never logged in since this field existed. Only set on list items, not on `PdfDetail`. */
  owner_name?: string | null;
  visibility?: 'private' | 'public' | 'public_editable';
  /**
   * 分享狀況彙總，只填給簡報擁有者——被授權讀取的人不該看到這份簡報還分享給了誰、
   * 分享出去幾條連結。非擁有者的項目這四個欄位一律是 undefined，因此 `undefined`
   * 表示「看不到」，`0` 表示「確實沒有分享」。
   */
  share_link_count?: number;
  /** 已過期、但還沒被刪掉的分享連結數；不計入 `share_link_count`。 */
  share_expired_link_count?: number;
  share_user_count?: number;
  share_group_count?: number;
  tts_provider?: 'openai' | 'gemini' | 'cgu-air' | 'openrouter' | 'voai' | 'audiocpp';
  tts_voice?: string | null;
  tts_speed?: number | null;
  host_mode?: 'solo' | 'dual';
  /** 這份簡報的產生語言；null = 沿用帳號設定。 */
  content_language?: 'zh-TW' | 'en' | null;
  script_max_chars_per_page?: number | null;
  script_chars_per_step?: number | null;
  image_style_prompt?: string | null;
  total_audio_duration_seconds?: number | null;
  source_type?: 'pdf' | 'youtube' | 'collection';
  source_url?: string | null;
  source_video_id?: string | null;
  source_caption_language?: string | null;
  github_sync_dirty?: boolean;
  github_synced_at?: string | null;
  tags?: string;
  last_played_at?: string | null;
  description?: string;
  play_count?: number;
  created_at: string;
  updated_at: string;
}

/**
 * One step of a step-built page (docs/pptx-animated-import-design.md §2).
 *
 * What the step *draws* is not here: it is in the page's React code, as elements tagged
 * `data-ms-step-layer`. This is what the player needs — what is said, and the audio that says it.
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
  script_url: string | null;
  audio_url: string | null;
  audio_duration_seconds: number | null;
  render_type: SlideRenderType;
  animation_spec_url: string | null;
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
  /** Last-modified timestamp of this page's row; used as a per-page cache-bust / live-update key. */
  updated_at?: string;
  /** True when this page has at least one poll defined (regardless of active/started state). */
  has_poll?: boolean;
  /** True when this page has at least one comment. */
  has_comment?: boolean;
  /** Page element layer (docs/page-elements.md); null when the page has none. Inlined so a page
   *  with elements never first paints its base image bare. */
  elements?: unknown[] | null;
  /** The editable base image the elements sit on (same as image_url when there are none). */
  base_image_url?: string | null;
  /** True when regions were cut out of this page: its thumbnail is the uncut picture, so the
   *  player must use the full image (the erased base) rather than the thumbnail. */
  has_cutouts?: boolean;
  /** Steps of a step-built page, in order; null for an ordinary page. */
  steps?: PdfDetailPageStep[] | null;
}

export interface PagePollOption {
  text: string;
  votes: number;
}

export interface PagePoll {
  id: number;
  pdf_id: string;
  page_number: number;
  question: string;
  options: PagePollOption[];
  total_votes: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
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
  require_split_confirmation: boolean;
  category: string;
  owner_sub?: string | null;
  visibility?: 'private' | 'public' | 'public_editable';
  tts_provider?: 'openai' | 'gemini' | 'cgu-air' | 'openrouter' | 'voai' | 'audiocpp';
  tts_voice?: string | null;
  /** Dual-host voices for this deck; null = inherit the global speaker voice. */
  tts_speaker1_voice?: string | null;
  tts_speaker2_voice?: string | null;
  /** The global speaker voices in effect, so the UI can show what "inherit" resolves to. */
  global_tts_speaker1_voice?: string | null;
  global_tts_speaker2_voice?: string | null;
  tts_speed?: number | null;
  host_mode?: 'solo' | 'dual';
  /** 這份簡報的產生語言；null = 沿用帳號設定。 */
  content_language?: 'zh-TW' | 'en' | null;
  /** 帳號設定的產生語言，讓 UI 能標示「沿用設定」實際會是哪一種。 */
  account_content_language?: 'zh-TW' | 'en';
  script_max_chars_per_page?: number | null;
  script_chars_per_step?: number | null;
  image_style_prompt?: string | null;
  total_audio_duration_seconds?: number | null;
  source_type?: 'pdf' | 'youtube' | 'collection';
  source_url?: string | null;
  source_video_id?: string | null;
  source_caption_language?: string | null;
  outline_url?: string | null;
  tags?: string;
  last_played_at?: string | null;
  description?: string;
  play_count?: number;
  created_at: string;
  updated_at: string;
  share_mode?: 'read_only' | 'editable';
  /**
   * Whether the requester is this PDF's owner (or the PDF has no owner, i.e.
   * legacy/anonymous data). Lets the frontend always treat the owner as
   * read-write, even when `visibility`/`share_mode` mark the PDF read-only
   * for a public read-only share link.
   */
  is_owner?: boolean;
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

export interface PdfMetadataPage {
  page_number: number;
  image: string | null;
  text: string | null;
  script?: string | null;
  audio?: string | null;
  status: PageStatus;
  text_empty?: boolean;
  script_chars?: number;
  script_generated_at?: string;
  audio_chars?: number;
  audio_generated_at?: string;
  audio_duration_seconds?: number | null;
  render_type?: SlideRenderType | null;
  // Jupyter notebook page: relative path to the page's `.ipynb` asset.
  notebook_path?: string | null;
  // React slide page: relative path to the page's `.slide.jsx` source.
  react_slide_path?: string | null;
}

export interface PdfMetadataModels {
  llm?: string;
  tts?: string;
  voice?: string;
  format?: string;
  speed?: number;
}

export interface PdfMetadataUsage {
  llm_tokens_total?: number;
  llm_prompt_tokens_total?: number;
  llm_completion_tokens_total?: number;
  tts_chars_total?: number;
}

export interface PdfMetadata {
  id: string;
  title: string | null;
  original_filename: string;
  status: PdfStatus;
  progress_step: ProgressStep;
  progress_current: number | null;
  progress_total: number | null;
  page_count: number | null;
  error_message: string | null;
  user_prompt?: string | null;
  require_script_confirmation?: boolean;
  require_split_confirmation?: boolean;
  category?: string | null;
  owner_sub?: string | null;
  visibility?: 'private' | 'public' | 'public_editable';
  tts_voice?: string | null;
  /** Dual-host voices for this deck; null = inherit the global speaker voice. */
  tts_speaker1_voice?: string | null;
  tts_speaker2_voice?: string | null;
  tts_speed?: number | null;
  /** 這份簡報的產生語言；null／缺席 = 沿用帳號設定。 */
  content_language?: 'zh-TW' | 'en' | null;
  script_max_chars_per_page?: number | null;
  script_chars_per_step?: number | null;
  image_style_prompt?: string | null;
  total_audio_duration_seconds?: number | null;
  source_type?: 'pdf' | 'youtube' | 'collection';
  source_url?: string | null;
  source_video_id?: string | null;
  source_caption_language?: string | null;
  captions_raw?: string | null;
  captions_normalized?: string | null;
  source_audio?: string | null;
  outline?: string | null;
  created_at: string;
  updated_at: string;
  video?: string | null;
  pages: PdfMetadataPage[];
  notes?: string;
  models?: PdfMetadataModels;
  usage?: PdfMetadataUsage;
}

export interface ApiError {
  error: {
    code: string;
    message: string;
  };
}
