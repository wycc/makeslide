import { isVoaiVoiceUsable } from '../../services/voai';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { db } from '../../db';
import { AUDIOCPP_BACKENDS, config, OPENAI_TTS_VOICES } from '../../config';
import { normalizeErrorCode } from '../../errors';
import {
  coverImagePath,
  coverThumbnailPath,
  createPdfDir,
  readMetadata,
  removePdfDir,
  safeJoinPdfPath,
  videoPath,
  youtubeOutlinePath,
  writeMetadata,
  writeSourcePdf,
  writeSourceText,
} from '../../services/storage';
import { callChatJSON, getOpenAIClient, setOpenAIApiKeyRuntime } from '../../services/openai';
import { getAccountContentLanguage, getRuntimeAiSettings, globalSpeakerVoicesFor, persistEnvSettings, setRuntimeAiSettings, type TtsProvider } from '../../services/aiSettings';
import { normalizeContentLanguage } from '../../services/deckContentLanguage';
import { accountIdFromOwnerSub } from '../../services/accountContext';
import { readPageElementsSync } from '../../services/pageElements';
import { readPageSteps } from '../../services/pageSteps';
import { cutoutPreviewSourcePath } from '../../services/cutoutHistory';
import { effectiveTtsProvider, llmAvailability, missingKeyMessage, ttsAvailability } from '../../services/providerAvailability';
import { synthesizeGeminiSpeech } from '../../services/gemini';
import { loadPromptTemplate } from '../../services/promptTemplates';
import { buildImagePrompt, IMAGE_PROMPT_TEMPLATES } from '../../services/imagePromptTemplates';
import { enqueuePdfProcessing, enqueueYoutubeProcessing } from '../../worker/pipeline';
import { generateVideo } from '../../worker/steps/generateVideo';
import {
  getRegenerateJob,
  requestCancelRegenerateJob,
  rollbackRegenerate,
  startRegenerateJob,
} from '../../worker/regenerate';
import type {
  ApiError,
  PageRow,
  PdfDetail,
  PdfDetailPage,
  PdfDetailPageStep,
  PdfDetailPageTimingItem,
  PdfDetailPageTimings,
  PdfListItem,
  PdfMetadata,
  PdfMetadataPage,
  PdfRow,
  PdfStatus,
} from '../../types';
import type { ChatCompletionContentPart } from 'openai/resources/chat/completions';

export const PDF_ID_SIZE = 10;
export const DEFAULT_PDF_CATEGORY = 'general';
export const MAX_UPLOAD_FILENAME_CHARS = 180;
export const MAX_PDF_CATEGORY_CHARS = 80;

/**
 * Category to store for a newly created presentation. Creation endpoints let the
 * client pass the category it is currently browsing so the new item lands in that
 * bucket instead of always falling into the default one; anything blank, oversized
 * or a reserved home-page view filter (`__all__`, `__recent__`, …) degrades to the
 * default category rather than failing the upload.
 */
export function normalizeNewPdfCategory(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_PDF_CATEGORY;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('__')) return DEFAULT_PDF_CATEGORY;
  if (trimmed.length > MAX_PDF_CATEGORY_CHARS) return DEFAULT_PDF_CATEGORY;
  return trimmed;
}

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/g;
const WINDOWS_RESERVED_FILENAME_CHARS_RE = /[<>:"/\\|?*]/g;
const SAFE_FALLBACK_FILENAME = 'upload';

// pdf_id: nanoid alphanumeric + _ - only; our ids are 10-chars.
// Accept a slightly wider window (8-32) for forward compat but enforce charset.
const PDF_ID_RE = /^[A-Za-z0-9_-]{8,32}$/;

export const IdParamSchema = z.object({
  id: z.string().regex(PDF_ID_RE, 'Invalid pdf id'),
});

// Shared email validation for ACL/group member management: trimmed, lowercased,
// RFC-ish via zod's .email(), bounded to 320 chars. Used by pdfPermissions/groups.
export const EmailSchema = z.string().trim().toLowerCase().email().max(320);

// Group id format (`grp-` + 8–64 url-safe chars). Shared by pdfPermissions/groups,
// which wrap it differently (bare string vs. { groupId } object param).
export const GROUP_ID_RE = /^grp-[A-Za-z0-9_-]{8,64}$/;

// Body for POST /api/pdfs/:id/start — optional freeform style hint from
// the user. We cap length to avoid embedding megabytes of prompt into the
// DB or the per-page LLM call.
const MAX_USER_PROMPT_CHARS = 2000;
const GEMINI_TTS_VOICES = [
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
] as const;

export function isSupportedVoiceByProvider(provider: TtsProvider, voice: string): boolean {
  // audio.cpp voices are free text — a packaged speaker id, a reference-clip path, or the Voice
  // Design sentinel — and which speaker ids are valid depends on whichever model family is
  // installed on the server, so no static allowlist can reject one here.
  if (provider === 'audiocpp') return true;
  // VoAI speakers depend on the account and model (GET /TTS/GetSpeaker), so no static allowlist
  // either; only the OpenAI/Gemini names it can never accept are refused.
  if (provider === 'voai') return isVoaiVoiceUsable(voice);
  // 'openrouter' reaches Gemini TTS, so it takes the Gemini voice names; 'cgu-air' reaches
  // OpenAI's TTS, so it takes OpenAI's.
  const pool = provider === 'openai' || provider === 'cgu-air' ? OPENAI_TTS_VOICES : GEMINI_TTS_VOICES;
  return (pool as readonly string[]).includes(voice);
}

/**
 * 這份簡報要用哪一種語言產生內容。省略 = 沿用簡報現有的設定（建立時已寫入
 * 當下的帳號設定語言）。見 services/deckContentLanguage.ts。
 */
export const ContentLanguageSchema = z.enum(['zh-TW', 'en']);

export const StartBodySchema = z.object({
  prompt: z
    .string()
    .max(MAX_USER_PROMPT_CHARS, `提示詞不可超過 ${MAX_USER_PROMPT_CHARS} 字`)
    .optional()
    .default(''),
  require_script_confirmation: z.boolean().optional().default(false),
  require_split_confirmation: z.boolean().optional().default(false),
  // Empty and omitted are both "no override" (see upload.ts's `|| null` when reading this back) —
  // min(1) would reject the empty string a deck sends to explicitly inherit the family default.
  tts_voice: z.string().trim().optional(),
  tts_speed: z.number().min(0.25).max(4).optional(),
  script_max_chars_per_page: z.number().int().min(80).max(2000).optional(),
  tone_prompt: z.string().max(1000, 'tone_prompt 不可超過 1000 字').optional(),
  // Solo narration vs two-host dialogue. Omitted = keep whatever the deck already has
  // (set at upload time), since this decides the script format the pipeline generates.
  host_mode: z.enum(['solo', 'dual']).optional(),
  // 產生語言的最後一次機會：上傳畫面已寫入一個預設值，這裡讓使用者在真正開始
  // 產生之前改掉。省略 = 沿用簡報既有的設定。
  content_language: ContentLanguageSchema.optional(),
  image_style_prompt: z.string().max(8000, 'image_style_prompt 不可超過 8000 字').optional(),
  // 用自己 key 的帳號上傳超過 OPENAI_MAX_PAGES 頁的 PDF 時，/start 會先回 409
  // PAGE_COUNT_CONFIRMATION_REQUIRED；使用者確認後帶 true 重送才開始產生（見 services/pageCap.ts）。
  confirm_page_count: z.boolean().optional().default(false),
});

export const PageParamSchema = z.object({
  id: z.string().regex(PDF_ID_RE, 'Invalid pdf id'),
  n: z
    .string()
    .regex(/^[1-9]\d{0,4}$/, 'Invalid page number')
    .transform((v) => Number(v))
    .pipe(z.number().int().positive().max(99999)),
});

export const RegenerateAudioBodySchema = z.object({
  script: z.string().min(1, 'script 不可為空').max(4096, 'script 不可超過 4096 字'),
});

const TTS_TONE_MARKER_RE = /\[\[\s*([^\]]+)\s*\]\]/g;

function splitTtsSegments(script: string): Array<{ instruction: string; text: string }> {
  const out: Array<{ instruction: string; text: string }> = [];
  let currentInstruction = '平穩敘述';
  let lastIdx = 0;
  TTS_TONE_MARKER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TTS_TONE_MARKER_RE.exec(script)) !== null) {
    const seg = script.slice(lastIdx, m.index).trim();
    if (seg) out.push({ instruction: currentInstruction, text: seg });
    currentInstruction = (m[1] ?? '').trim() || '平穩敘述';
    lastIdx = m.index + m[0].length;
  }
  const tail = script.slice(lastIdx).trim();
  if (tail) out.push({ instruction: currentInstruction, text: tail });
  if (out.length === 0 && script.trim()) {
    out.push({ instruction: '平穩敘述', text: script.trim() });
  }
  return out;
}

export const RewriteScriptBodySchema = z.object({
  prompt: z.string().max(2000, 'prompt 不可超過 2000 字'),
  /**
   * Target length for *this* rewrite only.
   *
   * Deliberately not stored: the deck's `script_max_chars_per_page` is the standing instruction
   * that every later regeneration follows, while this is "make this one longer, just now". Mixing
   * the two would turn a one-off experiment into the deck's new normal.
   */
  target_chars: z.number().int().min(40).max(2000).optional(),
  script: z.string().max(4096, 'script 不可超過 4096 字'),
  previous_script: z.string().max(4096, 'previous_script 不可超過 4096 字').optional().default(''),
  current_script: z.string().max(4096, 'current_script 不可超過 4096 字').optional().default(''),
  next_script: z.string().max(4096, 'next_script 不可超過 4096 字').optional().default(''),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(4000),
      }),
    )
    .max(20)
    .optional()
    .default([]),
});

const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(4000),
});

export const RegenerateImageBodySchema = z.object({
  prompt: z.string().min(1, 'prompt 不可為空').max(2000, 'prompt 不可超過 2000 字'),
  history: z.array(ChatMessageSchema).max(20).optional().default([]),
});

const ChatHistorySchema = z.array(ChatMessageSchema);

const PageChatBodySchema = z.object({
  question: z.string().min(1, 'question 不可為空').max(4000, 'question 不可超過 4000 字'),
  history: z.array(ChatMessageSchema).max(20).optional().default([]),
});

export const AddPageBodySchema = z.object({
  after_page_number: z.number().int().min(0).optional().default(0),
});

export const MovePageBodySchema = z.object({
  from_page_number: z.number().int().positive(),
  to_page_number: z.number().int().positive(),
});

const UpdateTtsSettingsBodySchema = z.object({
  tts_voice: z.string().trim().min(1, '不支援的 tts_voice'),
  tts_speed: z.number().min(0.25, 'tts_speed 過小').max(4, 'tts_speed 過大'),
});

const UpdateImageStyleSettingsBodySchema = z.object({
  image_style_prompt: z
    .string()
    .max(8000, 'image_style_prompt 不可超過 8000 字')
    .optional()
    .default(''),
});

export const UpdateTitleBodySchema = z.object({
  title: z.string().min(1, 'title 不可為空').max(200, 'title 過長'),
});

export const UpdateCategoryBodySchema = z.object({
  category: z.string().trim().min(1, 'category 不可為空').max(80, 'category 過長'),
});

export const UpdateVisibilityBodySchema = z.object({
  visibility: z.enum(['private', 'public', 'public_editable']),
});

export const UpdatePromptBodySchema = z.object({
  prompt: z.string().max(MAX_USER_PROMPT_CHARS, `提示詞不可超過 ${MAX_USER_PROMPT_CHARS} 字`),
});

// Max number of options a page poll may have. The valid `option_index` range
// (0..MAX_POLL_OPTIONS-1) is derived from this in VotePollBodySchema, so raising
// the option cap automatically widens the accepted vote indices — keep them
// linked here rather than as two independent magic numbers.
export const MAX_POLL_OPTIONS = 6;

export const CreatePollBodySchema = z.object({
  question: z.string().trim().min(1, 'question 不可為空').max(300, 'question 不可超過 300 字'),
  options: z
    .array(z.string().trim().min(1, '選項不可為空').max(120, '選項不可超過 120 字'))
    .min(2, '至少需要 2 個選項')
    .max(MAX_POLL_OPTIONS, `最多 ${MAX_POLL_OPTIONS} 個選項`),
  show_results: z.boolean().optional().default(true),
});

export const PollParamSchema = z.object({
  id: z.string().regex(PDF_ID_RE, 'Invalid pdf id'),
  pollId: z
    .string()
    .regex(/^[1-9]\d{0,9}$/, 'Invalid poll id')
    .transform((v) => Number(v))
    .pipe(z.number().int().positive()),
});

export const VotePollBodySchema = z.object({
  voter_id: z.string().trim().min(1, 'voter_id 太短').max(128, 'voter_id 過長'),
  option_index: z.number().int().min(0).max(MAX_POLL_OPTIONS - 1),
});

export const YoutubeCreateBodySchema = z.object({
  youtube_url: z
    .string()
    .trim()
    .url('youtube_url 格式錯誤')
    .max(2048, 'youtube_url 過長')
    .refine((value) => {
      try {
        const host = new URL(value).hostname.toLowerCase();
        return host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
      } catch {
        return false;
      }
    }, '僅支援 YouTube 網址'),
  language: z.string().trim().regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,3}$/, 'language 格式錯誤').optional(),
  host_mode: z.enum(['solo', 'dual']).optional(),
  // 注意與上面的 `language` 不同：那是要抓哪一種字幕，這是產生出來的簡報要用哪一種語言。
  content_language: ContentLanguageSchema.optional(),
  // Category the client is currently browsing; normalized via normalizeNewPdfCategory.
  category: z.string().optional(),
});

const RegenerateAllImagesBodySchema = z.object({
  prompt: z.string().min(1, 'prompt 不可為空').max(4000, 'prompt 不可超過 4000 字'),
});

const RegenerateBatchBodySchema = z.object({
  scripts: z
    .object({
      prompt: z
        .string()
        .max(2000, 'prompt 不可超過 2000 字')
        .optional()
        .default(''),
      script_max_chars_per_page: z
        .number()
        .int()
        .min(80, 'script_max_chars_per_page 不可小於 80')
        .max(2000, 'script_max_chars_per_page 不可大於 2000')
        .optional(),
    })
    .optional(),
  audio: z
        .object({
          voice: z.string().trim().min(1).optional(),
          speed: z.number().min(0.25).max(4).optional(),
        })
    .optional(),
  images: z
    .object({
      prompt: z
        .string()
        .min(1, 'images.prompt 不可為空')
        .max(4000, 'images.prompt 不可超過 4000 字'),
    })
    .optional(),
  animations: z.object({}).optional(),
  // Auto-detect regions on each page, cut them out, erase them and add reveal animations
  // (docs/page-elements.md §9.7).
  cutouts: z
    .object({
      prompt: z.string().max(2000).optional(),
      animate: z.boolean().optional(),
    })
    .optional(),
  page_numbers: z
    .array(z.number().int().min(1))
    .optional(),
});

/**
 * Body for the speaker preview. `voice`/`persona` are the *unsaved* values from the settings
 * form, so they are optional — omitting one means "use whatever is stored", the same fallback
 * the real pipeline applies.
 */
export const TtsPreviewBodySchema = z.object({
  provider: z.enum(['openai', 'gemini', 'cgu-air', 'openrouter', 'voai', 'audiocpp']),
  /**
   * Which of the two hosts is being auditioned. Needed because an empty `voice` means 「沿用設定」,
   * and which global voice that inherits depends on the speaker — without it the preview cannot
   * reproduce the voice the deck would actually use.
   */
  speaker: z.enum(['1', '2']).optional().default('1'),
  // Long enough for a path: an audio.cpp voice can be an uploaded reference clip, and the value
  // stored for one is its absolute path — 64 characters is a voice id's budget, not a path's.
  voice: z.string().max(512).optional().default(''),
  persona: z.string().max(2000).optional().default(''),
});

export const FreezeDesignedVoiceBodySchema = z.object({
  /** The 人設 currently in the form — the voice is generated from it, so it cannot be empty. */
  persona: z.string().max(2000),
});

export const VoiceRefTranscriptBodySchema = z.object({
  path: z.string().trim().min(1).max(512),
  transcript: z.string().max(2000),
});

export const UpdateSystemAiSettingsBodySchema = z.object({
  openai_api_key: z.string().optional(),
  openai_base_url: z.string().optional(),
  gemini_api_key: z.string().optional(),
  cgu_air_api_key: z.string().optional(),
  cgu_air_base_url: z.string().optional(),
  openrouter_api_key: z.string().optional(),
  openrouter_base_url: z.string().optional(),
  voai_api_key: z.string().optional(),
  voai_base_url: z.string().optional(),
  llm_provider: z.enum(['openai', 'gemini', 'cgu-air', 'openrouter', 'chatgpt']).optional(),
  tts_provider: z.enum(['openai', 'gemini', 'cgu-air', 'openrouter', 'voai', 'audiocpp']).optional(),
  // '' = no secondary/fallback provider configured (default).
  secondary_llm_provider: z.enum(['openai', 'gemini', 'cgu-air', 'openrouter', 'chatgpt', '']).optional(),
  secondary_tts_provider: z.enum(['openai', 'gemini', 'cgu-air', 'openrouter', 'voai', 'audiocpp', '']).optional(),
  openai_llm_model: z.string().optional(),
  gemini_llm_model: z.string().optional(),
  cgu_air_llm_model: z.string().optional(),
  openrouter_llm_model: z.string().optional(),
  chatgpt_llm_model: z.string().optional(),
  cgu_air_image_model: z.string().optional(),
  openrouter_image_model: z.string().optional(),
  image_provider: z.enum(['openai', 'gemini', 'qwen', 'openrouter', 'chatgpt', '']).optional(),
  cgu_air_image_fallback: z.enum(['', 'cgu-air', 'openai', 'gemini', 'qwen', 'openrouter', 'chatgpt']).optional(),
  openai_image_model: z.string().optional(),
  gemini_image_model: z.string().optional(),
  qwen_image_backend: z.enum(['local', 'dashscope']).optional(),
  qwen_api_key: z.string().optional(),
  qwen_base_url: z.string().optional(),
  qwen_image_model: z.string().optional(),
  openai_tts_model: z.string().optional(),
  gemini_tts_model: z.string().optional(),
  gemini_tts_speaker1: z.string().optional(),
  gemini_tts_speaker2: z.string().optional(),
  gemini_tts_speaker1_voice: z.string().optional(),
  gemini_tts_speaker2_voice: z.string().optional(),
  openai_tts_speaker1: z.string().optional(),
  openai_tts_speaker2: z.string().optional(),
  openai_tts_speaker1_voice: z.string().optional(),
  openai_tts_speaker2_voice: z.string().optional(),
  cgu_air_tts_model: z.string().optional(),
  cgu_air_tts_speaker1: z.string().optional(),
  cgu_air_tts_speaker2: z.string().optional(),
  cgu_air_tts_speaker1_voice: z.string().optional(),
  cgu_air_tts_speaker2_voice: z.string().optional(),
  voai_tts_model: z.string().optional(),
  voai_tts_speaker1: z.string().optional(),
  voai_tts_speaker2: z.string().optional(),
  voai_tts_speaker1_voice: z.string().optional(),
  voai_tts_speaker2_voice: z.string().optional(),
  openrouter_tts_model: z.string().optional(),
  openrouter_tts_speaker1: z.string().optional(),
  openrouter_tts_speaker2: z.string().optional(),
  openrouter_tts_speaker1_voice: z.string().optional(),
  openrouter_tts_speaker2_voice: z.string().optional(),
  // audio.cpp (local engine). Mode/backend are enums so an unusable value is rejected here
  // rather than surfacing as a cryptic CLI error mid-synthesis.
  audiocpp_tts_mode: z.enum(['auto', 'cli', 'server']).optional(),
  audiocpp_tts_base_url: z.string().optional(),
  audiocpp_tts_bin: z.string().optional(),
  audiocpp_tts_model: z.string().optional(),
  audiocpp_tts_family: z.string().optional(),
  audiocpp_tts_backend: z.enum(['auto', ...AUDIOCPP_BACKENDS]).optional(),
  audiocpp_tts_speaker1: z.string().optional(),
  audiocpp_tts_speaker2: z.string().optional(),
  audiocpp_tts_speaker1_voice: z.string().optional(),
  audiocpp_tts_speaker2_voice: z.string().optional(),
  user_code: z.string().max(128).optional(),
  ui_language: z.enum(['zh-TW', 'en']).optional(),
  content_language: z.enum(['zh-TW', 'en']).optional(),
  google_auth_enabled: z.boolean().optional(),
  google_client_id: z.string().optional(),
  google_client_secret: z.string().optional(),
  google_redirect_uri: z.string().optional(),
  github_repo_url: z.string().optional(),
  github_token: z.string().optional(),
  auto_generate_animation: z.boolean().optional(),
  subtitle_sync_mode: z.enum(['estimate', 'whisper']).optional(),
  monthly_budget_usd: z.number().min(0).nullable().optional(),
  semantic_search_max_pdfs: z.number().int().min(1).max(200).optional(),
});

export { RegenerateBatchBodySchema };

export function errorResponse(code: string, message: string): ApiError {
  return { error: { code: normalizeErrorCode(code), message } };
}

/**
 * 沒有設定對應 API key 時，在真的開工之前就把請求擋下來，回 400 API_KEY_MISSING
 * （前端 common.ts 的 isApiKeyMissingError 認得這個 code，會跳「請先設定 API key」對話框）。
 *
 * 為什麼要提前擋而不是等呼叫 provider 時丟 ApiKeyMissingError：會啟動背景工作的入口（上傳
 * 處理、regenerate、依提示加頁、notebook 生成）會先建 job、改 pdf 狀態、寫檔，跑到第一次
 * LLM 呼叫才失敗的話，使用者看到的是一份卡在 failed 的簡報，而不是一句「你還沒設定 key」。
 *
 * 用法：`if (replyIfLlmDisabled(reply)) return reply;`
 */
export function replyIfLlmDisabled(reply: FastifyReply): boolean {
  const availability = llmAvailability();
  if (availability.enabled) return false;
  reply.code(400).send(errorResponse('API_KEY_MISSING', missingKeyMessage('LLM', availability.provider)));
  return true;
}

/** LLM 版的 TTS 對應（見 replyIfLlmDisabled）。 */
export function replyIfTtsDisabled(reply: FastifyReply): boolean {
  const availability = ttsAvailability();
  if (availability.enabled) return false;
  reply.code(400).send(errorResponse('API_KEY_MISSING', missingKeyMessage('TTS', availability.provider)));
  return true;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function stripControlChars(value: string): string {
  return value.replace(CONTROL_CHARS_RE, '');
}

export function sanitizeUploadFilename(filename: string | undefined | null, fallbackExt = ''): string {
  const base = path.basename(stripControlChars(filename?.trim() || SAFE_FALLBACK_FILENAME));
  const sanitized = base
    .replace(WINDOWS_RESERVED_FILENAME_CHARS_RE, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, MAX_UPLOAD_FILENAME_CHARS);
  const fallback = `${SAFE_FALLBACK_FILENAME}${fallbackExt}`;
  return sanitized || fallback;
}

export function titleFromUploadFilename(filename: string): string {
  const parsed = path.parse(filename);
  return stripControlChars(parsed.name).trim().slice(0, 200) || filename;
}

export function looksLikePdf(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

export function looksLikeUtf8Text(buffer: Buffer): boolean {
  if (buffer.includes(0)) return false;
  const decoded = buffer.toString('utf8');
  return Buffer.from(decoded, 'utf8').equals(buffer);
}

export function detectAudioMimeFromBuffer(buf: Buffer): 'audio/mpeg' | 'audio/wav' | 'application/octet-stream' {
  if (buf.length >= 12) {
    const riff = buf.toString('ascii', 0, 4);
    const wave = buf.toString('ascii', 8, 12);
    if (riff === 'RIFF' && wave === 'WAVE') return 'audio/wav';
  }
  if (buf.length >= 3) {
    const id3 = buf.toString('ascii', 0, 3);
    if (id3 === 'ID3') return 'audio/mpeg';
  }
  if (buf.length >= 2) {
    const b0 = buf[0] ?? 0;
    const b1 = buf[1] ?? 0;
    // MP3 frame sync: 0xFFEx
    if (b0 === 0xff && (b1 & 0xe0) === 0xe0) return 'audio/mpeg';
  }
  return 'application/octet-stream';
}

/**
 * Per-page user content that should follow its page when pages are renumbered
 * (inserted / deleted / moved): interactive polls, comments and hand-drawn
 * annotations. Analytics/observability tables (watch progress, artifact timings/
 * events) are intentionally NOT realigned — they record what happened at the
 * time. Embeddings are keyed by page_uid, so they are unaffected by renumbering.
 */
const PAGE_CONTENT_CHILD_TABLES = ['page_polls', 'page_comments', 'page_drawings'] as const;

/**
 * Shift page_number by `delta` in the per-page content child tables, so they
 * stay aligned with their page across renumbering. Must be called inside the
 * same transaction as the corresponding pages UPDATE (with foreign_keys deferred
 * where applicable). Use `filter` to limit which pages are shifted:
 *   - 'all'      → every page of this PDF
 *   - { gt: N }  → only page_number > N
 */
export function shiftChildPageNumbers(
  pdfId: string,
  delta: number,
  filter: 'all' | { gt: number },
): void {
  for (const table of PAGE_CONTENT_CHILD_TABLES) {
    if (filter === 'all') {
      db.prepare(`UPDATE ${table} SET page_number = page_number + ? WHERE pdf_id = ?`).run(delta, pdfId);
    } else {
      db.prepare(
        `UPDATE ${table} SET page_number = page_number + ? WHERE pdf_id = ? AND page_number > ?`,
      ).run(delta, pdfId, filter.gt);
    }
  }
}

function coverCacheKey(row: PdfRow): string {
  return encodeURIComponent(row.updated_at || row.created_at || row.id);
}

function withCoverCacheKey(url: string, row: PdfRow): string {
  return `${url}?t=${coverCacheKey(row)}`;
}

function coverUrl(row: PdfRow): string | null {
  // Cover exists iff cover.jpg/cover.png is on disk. For efficiency, probe once here
  // instead of stat-ing for every list row; M2 ensures cover is written as
  // soon as page 1 is rendered.
  try {
    const coverJpg = coverImagePath(row.id);
    const coverPng = path.join(config.storageRoot, row.id, 'cover.png');
    return (fs.existsSync(coverJpg) || fs.existsSync(coverPng))
      ? withCoverCacheKey(`api/pdfs/${row.id}/cover`, row)
      : null;
  } catch {
    return null;
  }
}

function coverThumbnailUrl(row: PdfRow): string | null {
  try {
    const coverThumb = coverThumbnailPath(row.id);
    const coverJpg = coverImagePath(row.id);
    const coverPng = path.join(config.storageRoot, row.id, 'cover.png');
    return (fs.existsSync(coverThumb) || fs.existsSync(coverJpg) || fs.existsSync(coverPng))
      ? withCoverCacheKey(`api/pdfs/${row.id}/cover/thumbnail`, row)
      : null;
  } catch {
    return null;
  }
}

export interface PdfShareSummary {
  /** 尚未過期的分享連結數。 */
  linkCount: number;
  /** 已過期但還留在 `pdf_shares` 裡的連結數。 */
  expiredLinkCount: number;
  /** 被個別授權的使用者數（`pdf_permissions.principal_type = 'user'`）。 */
  userCount: number;
  /** 被授權的群組數（`principal_type = 'group'`）。 */
  groupCount: number;
}

/**
 * 一次撈出所有簡報的分享彙總。列表要顯示每份簡報的分享狀況，逐筆查詢會變成
 * N+1；`pdf_shares` 與 `pdf_permissions` 都是小表，兩個 GROUP BY 掃完更省。
 * 回傳的 Map 只包含真的有分享紀錄的簡報，呼叫端用 `?? 0` 補齊。
 */
export function getPdfShareSummaries(): Map<string, PdfShareSummary> {
  const out = new Map<string, PdfShareSummary>();
  const ensure = (pdfId: string): PdfShareSummary => {
    let entry = out.get(pdfId);
    if (!entry) {
      entry = { linkCount: 0, expiredLinkCount: 0, userCount: 0, groupCount: 0 };
      out.set(pdfId, entry);
    }
    return entry;
  };

  // Same expiry comparison the share-token check uses, so a link counted as
  // live here is exactly one that would still open.
  const now = new Date().toISOString();
  const shareRows = db
    .prepare(
      `SELECT pdf_id,
              COUNT(*) AS total,
              SUM(CASE WHEN expires_at IS NOT NULL AND expires_at < ? THEN 1 ELSE 0 END) AS expired
         FROM pdf_shares
        GROUP BY pdf_id`,
    )
    .all(now) as Array<{ pdf_id: string; total: number; expired: number }>;
  for (const r of shareRows) {
    const entry = ensure(r.pdf_id);
    entry.expiredLinkCount = r.expired ?? 0;
    entry.linkCount = (r.total ?? 0) - entry.expiredLinkCount;
  }

  const permRows = db
    .prepare(
      `SELECT pdf_id, principal_type, COUNT(*) AS n
         FROM pdf_permissions
        GROUP BY pdf_id, principal_type`,
    )
    .all() as Array<{ pdf_id: string; principal_type: string; n: number }>;
  for (const r of permRows) {
    const entry = ensure(r.pdf_id);
    if (r.principal_type === 'user') entry.userCount = r.n ?? 0;
    else if (r.principal_type === 'group') entry.groupCount = r.n ?? 0;
  }

  return out;
}

export function rowToListItem(row: PdfRow): PdfListItem {
  const runtime = getRuntimeAiSettings(accountIdFromOwnerSub(row.owner_sub));
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    page_count: row.page_count,
    progress_step: row.progress_step,
    progress_current: row.progress_current,
    progress_total: row.progress_total,
    cover_url: coverUrl(row),
    cover_thumbnail_url: coverThumbnailUrl(row),
    user_prompt: row.user_prompt,
    require_script_confirmation: row.require_script_confirmation === 1,
    require_split_confirmation: row.require_split_confirmation === 1,
    category: row.category?.trim() || DEFAULT_PDF_CATEGORY,
    owner_sub: row.owner_sub ?? null,
    visibility: row.visibility ?? 'private',
    // The provider speech is really made with (an automatic substitute when the selected one has
    // no key), so the voice dialog offers voices that provider has.
    tts_provider: effectiveTtsProvider(runtime, accountIdFromOwnerSub(row.owner_sub)),
    tts_voice: row.tts_voice,
    tts_speed: row.tts_speed,
    host_mode: row.host_mode === 'dual' ? 'dual' : 'solo',
    content_language: normalizeContentLanguage(row.content_language),
    script_max_chars_per_page: row.script_max_chars_per_page,
    script_chars_per_step: row.script_chars_per_step ?? null,
    image_style_prompt: row.image_style_prompt ?? null,
    total_audio_duration_seconds: row.total_audio_duration_seconds ?? null,
    source_type: row.source_type ?? 'pdf',
    source_url: row.source_url ?? null,
    source_video_id: row.source_video_id ?? null,
    source_caption_language: row.source_caption_language ?? null,
    github_synced_at: row.github_synced_at ?? null,
    tags: row.tags ?? '',
    last_played_at: row.last_played_at ?? null,
    description: row.description ?? '',
    play_count: row.play_count ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export type PageTimingsByPage = Map<number, PdfDetailPageTimings>;

const emptyPageTimings = (): PdfDetailPageTimings => ({ image: null, text: null, script: null, audio: null });

export function timingRowsToPageMap(rows: Array<{
  page_number: number;
  artifact: PdfDetailPageTimingItem['artifact'];
  status: PdfDetailPageTimingItem['status'];
  duration_ms: number | null;
  started_at: string | null;
  ended_at: string | null;
  sla_target_ms: number | null;
  sla_status: PdfDetailPageTimingItem['sla_status'];
  run_id: string | null;
  attempt: number | null;
  reason: PdfDetailPageTimingItem['reason'];
  error_code: string | null;
  error_message: string | null;
}>): PageTimingsByPage {
  const map: PageTimingsByPage = new Map();
  for (const r of rows) {
    const timings = map.get(r.page_number) ?? emptyPageTimings();
    timings[r.artifact] = {
      artifact: r.artifact,
      status: r.status,
      duration_ms: r.duration_ms,
      started_at: r.started_at,
      ended_at: r.ended_at,
      sla_target_ms: r.sla_target_ms,
      sla_status: r.sla_status,
      run_id: r.run_id,
      attempt: r.attempt,
      reason: r.reason,
      error_code: r.error_code,
      error_message: r.error_message,
    };
    map.set(r.page_number, timings);
  }
  return map;
}


/**
 * Whether a page's narration file is really there. `audio_path` is assigned when a page is created
 * (a blank slide gets `pages/<uid>.m4a` up front) and stays set when narration was never made or
 * TTS was skipped. Advertising that as `audio_url` made the player fetch a 404 and retry every
 * ~0.8 s; each retry reset the media element's time to 0, which dragged a no-audio animation back
 * to its first frame (2026-11-12, deck XWa9U7auJD).
 */
function pageAudioExists(pdfId: string, audioPath: string | null | undefined): boolean {
  if (!audioPath) return false;
  try {
    return fs.statSync(safeJoinPdfPath(pdfId, audioPath)).size > 0;
  } catch {
    return false;
  }
}

export function rowToDetail(
  row: PdfRow,
  pages: PageRow[],
  timingsByPage: PageTimingsByPage = new Map(),
  pollPageNumbers: ReadonlySet<number> = new Set(),
  commentPageNumbers: ReadonlySet<number> = new Set(),
): PdfDetail {
  const runtime = getRuntimeAiSettings(accountIdFromOwnerSub(row.owner_sub));
  const ttsProvider = effectiveTtsProvider(runtime, accountIdFromOwnerSub(row.owner_sub));
  // Collection pages link to a source presentation; resolve each linked title once (the source
  // may since have been deleted, in which case the title is simply omitted).
  const linkTitles = new Map<string, string | null>();
  const linkIds = [...new Set(pages.map((p) => p.link_pdf_id).filter((v): v is string => !!v))];
  for (const linkId of linkIds) {
    const linked = db.prepare(`SELECT title FROM pdfs WHERE id = ?`).get(linkId) as { title: string | null } | undefined;
    linkTitles.set(linkId, linked?.title ?? null);
  }
  /** Playback data for a step-built page; `null` for an ordinary one. */
  const buildDetailSteps = (pdfId: string, page: PageRow): PdfDetailPageStep[] | null => {
    const manifest = page.page_uid ? readPageSteps(pdfId, page.page_uid) : null;
    if (!manifest || manifest.steps.length === 0) return null;
    return manifest.steps.map((step) => ({
      index: step.index,
      script: step.script,
      audio_url: step.audio
        ? `api/pdfs/${pdfId}/pages/${page.page_number}/steps/${step.index}/audio`
        : null,
      audio_duration_seconds: step.audioDurationSeconds ?? null,
    }));
  };

  const detailPages: PdfDetailPage[] = pages.map((p) => ({
    page_number: p.page_number,
    image_url: p.image_path ? `api/pdfs/${row.id}/pages/${p.page_number}/image` : null,
    thumbnail_url: p.image_path ? `api/pdfs/${row.id}/pages/${p.page_number}/thumbnail` : null,
    text_url: p.text_path ? `api/pdfs/${row.id}/pages/${p.page_number}/text` : null,
    script_url: p.script_path ? `api/pdfs/${row.id}/pages/${p.page_number}/script` : null,
    audio_url: pageAudioExists(row.id, p.audio_path) ? `api/pdfs/${row.id}/pages/${p.page_number}/audio` : null,
    audio_duration_seconds: p.audio_duration_seconds,
    render_type:
      p.render_type === 'gsap-image' || p.render_type === 'notebook' || p.render_type === 'react'
        ? p.render_type
        : 'static-image',
    animation_spec_url: p.animation_spec_path
      ? `api/pdfs/${row.id}/pages/${p.page_number}/animation/spec`
      : null,
    notebook_url: p.notebook_path
      ? `api/pdfs/${row.id}/pages/${p.page_number}/notebook`
      : null,
    react_slide_url: p.render_type === 'react'
      ? `api/pdfs/${row.id}/pages/${p.page_number}/react-slide`
      : null,
    // A step-built page (services/pageSteps.ts). The player needs the count and each step's own
    // narration audio; what each step *draws* is inside the React code, not here.
    steps: buildDetailSteps(row.id, p),
    link_pdf_id: p.link_pdf_id ?? null,
    link_pdf_title: p.link_pdf_id ? linkTitles.get(p.link_pdf_id) ?? null : null,
    status: p.status,
    error_message: p.error_message,
    timings: timingsByPage.get(p.page_number) ?? emptyPageTimings(),
    page_notes: p.page_notes ?? '',
    updated_at: p.updated_at,
    has_poll: pollPageNumbers.has(p.page_number),
    has_comment: commentPageNumbers.has(p.page_number),
    elements: p.elements_path ? readPageElementsSync(row.id, p.page_uid) : null,
    base_image_url: p.image_path ? `api/pdfs/${row.id}/pages/${p.page_number}/base-image` : null,
    has_cutouts: cutoutPreviewSourcePath(row.id, p.page_uid) !== null,
  }));
  return {
    id: row.id,
    title: row.title,
    original_filename: row.original_filename,
    status: row.status,
    page_count: row.page_count,
    progress_step: row.progress_step,
    progress_current: row.progress_current,
    progress_total: row.progress_total,
    error_message: row.error_message,
    user_prompt: row.user_prompt,
    require_script_confirmation: row.require_script_confirmation === 1,
    require_split_confirmation: row.require_split_confirmation === 1,
    category: row.category?.trim() || DEFAULT_PDF_CATEGORY,
    owner_sub: row.owner_sub ?? null,
    visibility: row.visibility ?? 'private',
    // The provider speech is really made with (an automatic substitute when the selected one has
    // no key), so the voice dialog offers voices that provider has.
    tts_provider: ttsProvider,
    tts_voice: row.tts_voice,
    tts_speaker1_voice: row.tts_speaker1_voice ?? null,
    tts_speaker2_voice: row.tts_speaker2_voice ?? null,
    // What "use the global voice" currently resolves to, so the dialog can label the option.
    global_tts_speaker1_voice: globalSpeakerVoicesFor(ttsProvider, runtime).speaker1Voice || null,
    global_tts_speaker2_voice: globalSpeakerVoicesFor(ttsProvider, runtime).speaker2Voice || null,
    tts_speed: row.tts_speed,
    host_mode: row.host_mode === 'dual' ? 'dual' : 'solo',
    content_language: normalizeContentLanguage(row.content_language),
    // 這份簡報沒自訂語言時實際會用到的語言。刻意不讀上面的 `runtime`：讀簡報詳情的
    // 請求本身已經進入這份簡報的語言情境，runtime.contentLanguage 會是覆蓋後的值。
    account_content_language: getAccountContentLanguage(accountIdFromOwnerSub(row.owner_sub)),
    script_max_chars_per_page: row.script_max_chars_per_page,
    script_chars_per_step: row.script_chars_per_step ?? null,
    image_style_prompt: row.image_style_prompt ?? null,
    total_audio_duration_seconds: row.total_audio_duration_seconds ?? null,
    source_type: row.source_type ?? 'pdf',
    source_url: row.source_url ?? null,
    source_video_id: row.source_video_id ?? null,
    source_caption_language: row.source_caption_language ?? null,
    outline_url: fs.existsSync(youtubeOutlinePath(row.id)) ? `api/pdfs/${row.id}/outline` : null,
    tags: row.tags ?? '',
    last_played_at: row.last_played_at ?? null,
    description: row.description ?? '',
    play_count: row.play_count ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    video_url: fs.existsSync(videoPath(row.id)) ? `api/pdfs/${row.id}/video` : null,
    pages: detailPages,
  };
}

/**
 * Reconstruct a `metadata.json` document straight from the DB (pdfs + pages rows). The pipeline
 * normally writes metadata.json as it generates a deck, but some creation paths (collection /
 * "review" decks assembled from existing pages) only write DB rows + page files. This lets those
 * paths produce a consistent metadata.json, and lets the duplicate route fall back to synthesising
 * one when the source has none — the DB is the source of truth, metadata.json a derived snapshot.
 * Returns null only when the pdf row itself is missing.
 */
export function buildMetadataFromDb(pdfId: string): PdfMetadata | null {
  const row = db
    .prepare(
      `SELECT id, title, original_filename, status, page_count, progress_step,
              progress_current, progress_total, error_message, user_prompt,
              require_script_confirmation, require_split_confirmation, category,
              owner_sub, visibility, tts_voice, tts_speaker1_voice, tts_speaker2_voice,
              tts_speed, content_language, script_max_chars_per_page,
              image_style_prompt, total_audio_duration_seconds, source_type,
              created_at, updated_at
         FROM pdfs WHERE id = ?`,
    )
    .get(pdfId) as PdfRow | undefined;
  if (!row) return null;
  const pageRows = db
    .prepare(
      `SELECT page_number, image_path, text_path, script_path, audio_path,
              audio_duration_seconds, status, render_type, notebook_path, react_slide_path
         FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`,
    )
    .all(pdfId) as Array<
      Pick<
        PageRow,
        'page_number' | 'image_path' | 'text_path' | 'script_path' | 'audio_path' | 'audio_duration_seconds' | 'status' | 'render_type' | 'notebook_path' | 'react_slide_path'
      >
    >;
  const pages: PdfMetadataPage[] = pageRows.map((p) => ({
    page_number: p.page_number,
    image: p.image_path ?? null,
    text: p.text_path ?? null,
    script: p.script_path ?? null,
    audio: p.audio_path ?? null,
    status: p.status,
    audio_duration_seconds: p.audio_duration_seconds ?? null,
    render_type: p.render_type ?? null,
    notebook_path: p.notebook_path ?? null,
    react_slide_path: p.react_slide_path ?? null,
  }));
  return {
    id: row.id,
    title: row.title,
    original_filename: row.original_filename,
    status: row.status,
    progress_step: row.progress_step,
    progress_current: row.progress_current,
    progress_total: row.progress_total,
    page_count: row.page_count,
    error_message: row.error_message,
    user_prompt: row.user_prompt,
    require_script_confirmation: row.require_script_confirmation === 1,
    require_split_confirmation: row.require_split_confirmation === 1,
    category: row.category,
    owner_sub: row.owner_sub ?? null,
    visibility: row.visibility ?? 'private',
    tts_voice: row.tts_voice,
    tts_speaker1_voice: row.tts_speaker1_voice ?? null,
    tts_speaker2_voice: row.tts_speaker2_voice ?? null,
    tts_speed: row.tts_speed,
    content_language: normalizeContentLanguage(row.content_language),
    script_max_chars_per_page: row.script_max_chars_per_page,
    script_chars_per_step: row.script_chars_per_step ?? null,
    image_style_prompt: row.image_style_prompt ?? null,
    total_audio_duration_seconds: row.total_audio_duration_seconds ?? null,
    source_type: row.source_type ?? 'pdf',
    created_at: row.created_at,
    updated_at: row.updated_at,
    pages,
  };
}

export function extractYoutubeVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return id && id.length >= 6 ? id : null;
    }
    if (u.hostname.includes('youtube.com')) {
      const id = u.searchParams.get('v');
      if (id && id.length >= 6) return id;
      const parts = u.pathname.split('/').filter(Boolean);
      const embedIdx = parts.findIndex((p) => p === 'embed' || p === 'shorts');
      if (embedIdx >= 0 && parts[embedIdx + 1]) return parts[embedIdx + 1] ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

export function streamFile(
  reply: FastifyReply,
  filePath: string,
  contentType: string,
  cacheControl = 'private, max-age=60',
): FastifyReply {
  const stat = fs.statSync(filePath);
  reply.header('content-type', contentType);
  reply.header('content-length', String(stat.size));
  reply.header('cache-control', cacheControl);
  return reply.send(fs.createReadStream(filePath));
}

// Serve an audio file with HTTP Range support so <audio> elements can seek.
// Callers are responsible for checking the file exists / mapping 404s before
// invoking this — it assumes `absPath` points at a readable file.
export function sendAudioFile(request: FastifyRequest, reply: FastifyReply, absPath: string): FastifyReply {
  const stat = fs.statSync(absPath);
  const size = stat.size;
  const rangeHeader = request.headers.range;
  reply.header('accept-ranges', 'bytes');
  let contentType: string = 'audio/mpeg';
  try {
    const head = Buffer.alloc(16);
    const fd = fs.openSync(absPath, 'r');
    try {
      fs.readSync(fd, head, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }
    contentType = detectAudioMimeFromBuffer(head);
  } catch {
    contentType = 'audio/mpeg';
  }
  reply.header('content-type', contentType);
  reply.header('cache-control', 'public, max-age=3600');

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      reply.header('content-range', `bytes */${size}`);
      return reply.code(416).send();
    }
    const startRaw = match[1];
    const endRaw = match[2];
    let start: number;
    let end: number;
    if (startRaw === '' && endRaw !== '') {
      const suffixLen = Number(endRaw);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
        reply.header('content-range', `bytes */${size}`);
        return reply.code(416).send();
      }
      start = Math.max(0, size - suffixLen);
      end = size - 1;
    } else {
      start = startRaw === '' ? 0 : Number(startRaw);
      end = endRaw === '' ? size - 1 : Number(endRaw);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || end >= size) {
      reply.header('content-range', `bytes */${size}`);
      return reply.code(416).send();
    }
    const chunk = end - start + 1;
    reply.header('content-range', `bytes ${start}-${end}/${size}`);
    reply.header('content-length', String(chunk));
    reply.code(206);
    return reply.send(fs.createReadStream(absPath, { start, end }));
  }

  reply.header('content-length', String(size));
  return reply.send(fs.createReadStream(absPath));
}
