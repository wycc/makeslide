import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, isAudioCppBackend } from '../config';
import { logger } from '../logger';
import { DEFAULT_ACCOUNT_ID, currentAccountId, sanitizeAccountId } from './accountContext';
import { currentContentLanguageOverride } from './contentLanguageContext';
import { timingSafeStringEqual } from '../timingSafe';
import { currentTtsModel, retiredTtsModelReplacement } from './ttsModelRetirement';

/**
 * 'chatgpt' runs on the account's ChatGPT plan (Plus/Pro…) through an OAuth sign-in instead of an
 * API key (services/chatgptOAuth.ts, services/chatgptCodex.ts). The codex backend it reaches has
 * no Images, audio or embeddings API; images can still be drawn there through its hosted
 * image_generation tool when the image provider is pinned to 'chatgpt' (services/chatgptImage.ts).
 */
export type LlmProvider = 'openai' | 'gemini' | 'cgu-air' | 'openrouter' | 'chatgpt';
/** Default model for the ChatGPT sign-in; the plan only serves Codex-eligible models. */
export const CHATGPT_DEFAULT_LLM_MODEL = 'gpt-6-luna';
/**
 * 'openrouter' 走 OpenRouter 的 OpenAI 相容 `/audio/speech`，用來取用 Google 的
 * Gemini TTS（預設 google/gemini-3.1-flash-tts-preview）——與直連 'gemini' 不同：
 * 直連走 generateContent + multiSpeakerVoiceConfig，這裡則比照 'openai' 逐段合成。
 */
/**
 * 'cgu-air' 走長庚 CGU Air 閘道的 OpenAI 相容 `/audio/speech`（gpt-4o-mini-tts 等）：
 * 請求格式、聲音名稱都與 'openai' 相同，只是換成 CGU Air 的 key 與 base URL。
 */
/**
 * 'voai' 走 VoAI ConnectAPI 的 `POST /TTS/Speech`（https://connect.voai.ai/docs/）：台灣口音的
 * 中文 TTS，自有 key（`x-api-key`）、自有講者名稱（佑希、子墨⋯），每個講者有幾種風格。沒有
 * instructions 欄位，所以人設與語氣只影響逐字稿的寫法，不影響念法。逐段合成，比照 'openai'。
 */
/**
 * 'audiocpp' 走本機的 audio.cpp（見 services/audiocpp.ts）：不需要 API key、不連外網、
 * 沒有每字成本，CPU 或 GPU 由設定決定。與上面三家的差別是它跑在這台機器上，因此
 * 「可不可用」看的是模型檔與執行檔在不在，而不是 key 有沒有填。
 */
export type TtsProvider = 'openai' | 'gemini' | 'cgu-air' | 'openrouter' | 'voai' | 'audiocpp';
/**
 * Which service generates and edits slide images. '' = automatic: follow the LLM provider the way
 * getImageClient always has (OpenAI and CGU Air serve the Images API; Gemini / OpenRouter for text
 * fall back to OpenAI for images). An explicit choice pins images to that service regardless of
 * the LLM provider: 'gemini' (Nano Banana, generateContent) and 'qwen' (Qwen-Image on DashScope)
 * are reached through adapters that present the OpenAI Images API shape (services/imageAdapters.ts).
 * 'chatgpt' draws on the account's ChatGPT plan through its OAuth sign-in (services/chatgptImage.ts);
 * it is only ever chosen explicitly — following a ChatGPT LLM keeps drawing where it always has.
 */
export type ImageProvider = 'openai' | 'gemini' | 'qwen' | 'openrouter' | 'chatgpt';
export const IMAGE_PROVIDERS: readonly ImageProvider[] = ['openai', 'gemini', 'qwen', 'openrouter', 'chatgpt'];
/**
 * Where images go when they would otherwise follow the LLM to CGU Air (no image provider pinned).
 *
 * CGU Air no longer serves gpt-image, so following the LLM there failed every slide image and only
 * a configured secondary LLM provider rescued the run. '' = automatic: the first of OpenRouter
 * (which serves openai/gpt-image-2), OpenAI, Gemini that has a key; CGU Air itself when none does.
 * 'cgu-air' keeps sending images to CGU Air (for when it serves images again).
 */
export type CguAirImageFallback = '' | 'cgu-air' | ImageProvider;
export const CGU_AIR_IMAGE_FALLBACK_AUTO_ORDER: readonly ImageProvider[] = ['openrouter', 'openai', 'gemini'];
/** Nano Banana 2. */
export const GEMINI_DEFAULT_IMAGE_MODEL = 'gemini-3.1-flash-image';
export const QWEN_DEFAULT_IMAGE_MODEL = 'qwen-image-2.1';
/**
 * How the Qwen image provider is reached:
 * - 'local': the open-weight Qwen-Image-2.1 served by scripts/qwen-image-server (this machine or
 *   any other with a GPU — the backend only needs its URL; docs/qwen-image-local.md).
 * - 'dashscope': Alibaba Cloud Model Studio's hosted API (qwen-image-3.0 etc.).
 */
export type QwenImageBackend = 'local' | 'dashscope';
export const QWEN_LOCAL_DEFAULT_BASE_URL = 'http://127.0.0.1:8765';
/** DashScope international endpoint root (the workspace-specific `…maas.aliyuncs.com/api/v1` form also works). */
export const QWEN_DASHSCOPE_DEFAULT_BASE_URL = 'https://dashscope-intl.aliyuncs.com/api/v1';
export type AiProvider = LlmProvider;
export type AppLanguage = 'zh-TW' | 'en';
/**
 * How a presentation's subtitle/animation playback timing is derived for each page:
 * - 'estimate': character-count heuristic scaled to the page's audio duration (fast, free, the
 *   long-standing default — see frontend/src/lib/subtitles.ts's buildSentenceTimeline()).
 * - 'whisper': transcribes the actual synthesized audio with Whisper's word-level timestamps and
 *   aligns sentences to them (services/subtitleAlignment.ts) — more accurate, but costs an extra
 *   OpenAI Whisper call (and therefore requires an OpenAI API key) per page synthesized.
 */
export type SubtitleSyncMode = 'estimate' | 'whisper';
export const CGU_AIR_DEFAULT_BASE_URL = 'https://air.cgu.edu.tw/cgullmapi/v1';
/**
 * Speech model a CGU Air account uses when it has not set CGU_AIR_TTS_MODEL. The gateway's
 * `/models` lists gpt-4o-mini-tts, tts-1 and tts-1-hd (checked 2026-10-01); gpt-4o-mini-tts is the
 * one that follows `instructions`, which is how tone and persona reach the delivery.
 */
export const CGU_AIR_DEFAULT_TTS_MODEL = 'gpt-4o-mini-tts';
/**
 * Image model a CGU Air account uses when it has not set CGU_AIR_IMAGE_MODEL. CGU Air serves a
 * narrower model list than OpenAI and lags behind it, so it cannot simply reuse OPENAI_IMAGE_MODEL:
 * gpt-image-2.5-flare, for one, fails there with "pricing is not configured".
 */
export const CGU_AIR_DEFAULT_IMAGE_MODEL = 'gpt-image-2';
/** VoAI ConnectAPI 的根網址（文件裡的 `{{BASE_URL}}`；不帶金鑰呼叫會回 401 JSON）。 */
export const VOAI_DEFAULT_BASE_URL = 'https://connect.voai.ai';
/** VoAI 的模型（API 的 `version`）：Classic／Neo／Sota+／Mosa。Sota+ 是 API 自己的預設。 */
export const VOAI_DEFAULT_TTS_MODEL = 'Sota+';
export const VOAI_TTS_MODELS = ['Classic', 'Neo', 'Sota+', 'Mosa'] as const;

/**
 * 語意搜尋一次最多掃描幾份簡報（見 routes/pdfs/search.ts）。教材知識庫成長後
 * 預設的 20 份可能太少，因此開放為每帳號可調設定。下限 1、上限 200 以避免
 * 0／負數讓查詢永遠空集合，或過大值造成單次語意搜尋的 embedding 成本失控。
 */
export const SEMANTIC_SEARCH_MAX_PDFS_DEFAULT = 20;
export const SEMANTIC_SEARCH_MAX_PDFS_MIN = 1;
export const SEMANTIC_SEARCH_MAX_PDFS_MAX = 200;

/** 將語意搜尋簡報上限夾在 [MIN, MAX] 並取整；非有限值回退為預設值。 */
export function clampSemanticSearchMaxPdfs(value: number): number {
  if (!Number.isFinite(value)) return SEMANTIC_SEARCH_MAX_PDFS_DEFAULT;
  const rounded = Math.round(value);
  return Math.max(SEMANTIC_SEARCH_MAX_PDFS_MIN, Math.min(SEMANTIC_SEARCH_MAX_PDFS_MAX, rounded));
}

/**
 * 帳號層級設定：每個使用者（以 Google sub 區分）各自擁有一份，存放在
 * accounts/<accountId>/settings.env，彼此完全獨立、不共用快取。
 */
export interface PerAccountAiSettings {
  openaiApiKey: string;
  openaiBaseUrl: string;
  geminiApiKey: string;
  cguAirApiKey: string;
  cguAirBaseUrl: string;
  openrouterApiKey: string;
  openrouterBaseUrl: string;
  voaiApiKey: string;
  /** '' = VOAI_DEFAULT_BASE_URL. */
  voaiBaseUrl: string;
  llmProvider: LlmProvider;
  ttsProvider: TtsProvider;
  /**
   * Fallback LLM/TTS provider to switch to for the rest of a generation run when the primary
   * provider above fails permanently (bad/missing key, suspended account, quota/billing cap —
   * see openai.ts's isPermanentProviderError), instead of every page in that run failing the
   * same way. Empty string = no fallback configured (today's behaviour). Reuses whichever
   * API key/base URL/model is already stored for that provider in this same settings object —
   * there is no separate "secondary key" to configure.
   */
  secondaryLlmProvider: LlmProvider | '';
  secondaryTtsProvider: TtsProvider | '';
  openaiLlmModel: string;
  geminiLlmModel: string;
  cguAirLlmModel: string;
  openrouterLlmModel: string;
  chatgptLlmModel: string;
  /**
   * Image-generation model names for the OpenAI-compatible providers. Image generation uses
   * the OpenAI Images API shape; when the account routes images through a non-OpenAI provider
   * (see getImageClient), that provider needs its own image model name (OpenAI's `gpt-image-2.5-flare`
   * is unlikely to exist there). Empty = CGU_AIR_DEFAULT_IMAGE_MODEL for CGU Air, the OpenAI
   * image model name for OpenRouter.
   */
  cguAirImageModel: string;
  openrouterImageModel: string;
  /** '' = follow the LLM provider (see ImageProvider). */
  imageProvider: ImageProvider | '';
  /** Image provider used instead of CGU Air when images would follow the LLM there (see CguAirImageFallback). */
  cguAirImageFallback: CguAirImageFallback;
  /** Per-account OpenAI image model; '' = OPENAI_IMAGE_MODEL from the environment (gpt-image-2.5-flare). */
  openaiImageModel: string;
  /** '' = GEMINI_DEFAULT_IMAGE_MODEL. */
  geminiImageModel: string;
  qwenImageBackend: QwenImageBackend;
  /** local: the service's `--token` (optional); dashscope: the DashScope API key. */
  qwenApiKey: string;
  /** local: service URL ('' = QWEN_LOCAL_DEFAULT_BASE_URL); dashscope: root ending in /api/v1 ('' = QWEN_DASHSCOPE_DEFAULT_BASE_URL). */
  qwenBaseUrl: string;
  /** '' = QWEN_DEFAULT_IMAGE_MODEL. */
  qwenImageModel: string;
  openaiTtsModel: string;
  geminiTtsModel: string;
  geminiTtsSpeaker1: string;
  geminiTtsSpeaker2: string;
  geminiTtsSpeaker1Voice: string;
  geminiTtsSpeaker2Voice: string;
  openaiTtsSpeaker1: string;
  openaiTtsSpeaker2: string;
  openaiTtsSpeaker1Voice: string;
  openaiTtsSpeaker2Voice: string;
  /** '' = CGU_AIR_DEFAULT_TTS_MODEL. */
  cguAirTtsModel: string;
  /** CGU Air speaks OpenAI's voices, so each empty box falls back to OpenAI's (see globalSpeakerVoicesFor). */
  cguAirTtsSpeaker1: string;
  cguAirTtsSpeaker2: string;
  cguAirTtsSpeaker1Voice: string;
  cguAirTtsSpeaker2Voice: string;
  openrouterTtsModel: string;
  openrouterTtsSpeaker1: string;
  openrouterTtsSpeaker2: string;
  openrouterTtsSpeaker1Voice: string;
  openrouterTtsSpeaker2Voice: string;
  /** '' = VOAI_DEFAULT_TTS_MODEL. */
  voaiTtsModel: string;
  /** 人設：VoAI 沒有 instructions，只影響逐字稿的寫法。 */
  voaiTtsSpeaker1: string;
  voaiTtsSpeaker2: string;
  /** VoAI 講者名稱，可帶風格：「佑希」或「佑希:聊天」（見 services/voai.ts parseVoaiVoice）。 */
  voaiTtsSpeaker1Voice: string;
  voaiTtsSpeaker2Voice: string;
  /** 'auto' | 'cli' | 'server'：見 config.ts 的 AUDIOCPP_TTS_MODE。 */
  audiocppTtsMode: string;
  /** audiocpp_server 的位址（server 模式）；空 = 用 CLI。 */
  audiocppTtsBaseUrl: string;
  /** audiocpp_cli 的路徑（CLI 模式）。 */
  audiocppTtsBinPath: string;
  /** CLI：本機模型目錄；server：server.json 裡的模型 id。 */
  audiocppTtsModel: string;
  /** 模型家族（pocket_tts、qwen3_tts…），只有 CLI 需要。 */
  audiocppTtsFamily: string;
  /** 'auto' | 'cpu' | 'cuda' | 'vulkan' | 'metal' | 'hip'——CPU/GPU 就是這個欄位在決定。 */
  audiocppTtsBackend: string;
  audiocppTtsSpeaker1: string;
  audiocppTtsSpeaker2: string;
  audiocppTtsSpeaker1Voice: string;
  audiocppTtsSpeaker2Voice: string;
  userCode: string;
  uiLanguage: AppLanguage;
  contentLanguage: AppLanguage;
  githubRepoUrl: string;
  githubToken: string;
  autoGenerateAnimation: boolean;
  /** Bearer token this account's MCP server config should send; lets MCP requests authenticate as this specific account instead of anonymously. */
  mcpAuthToken: string;
  subtitleSyncMode: SubtitleSyncMode;
  /** Monthly LLM+TTS cost budget in USD; null = no limit. */
  monthlyBudgetUsd: number | null;
  /** 語意搜尋一次最多掃描幾份簡報（[MIN, MAX] 之間，預設 20）。 */
  semanticSearchMaxPdfs: number;
}

/**
 * 系統層級設定：Google 登入是「進入帳號之前」就要用到的設定，因此整個服務
 * 只有一份，固定存放在 DEFAULT_ACCOUNT_ID（accounts/default/settings.env）
 * 之中，不隨登入者切換。
 */
export interface SystemAuthSettings {
  googleAuthEnabled: boolean;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  adminAccountIds: string[];
}

export interface RuntimeAiSettings extends PerAccountAiSettings, SystemAuthSettings {}

export interface AccountSettingsLocation {
  accountId: string;
  accountDir: string;
  envPath: string;
}

export function getAccountSettingsLocation(accountId: string = DEFAULT_ACCOUNT_ID): AccountSettingsLocation {
  const safeAccountId = sanitizeAccountId(accountId);
  const accountDir = path.join(config.accountsDir, safeAccountId);
  return {
    accountId: safeAccountId,
    accountDir,
    envPath: path.join(accountDir, 'settings.env'),
  };
}

/** Every account that has ever had a settings.env written (including DEFAULT_ACCOUNT_ID). */
export function listAllAccountIds(): string[] {
  const accountsRoot = config.accountsDir;
  if (!fs.existsSync(accountsRoot)) return [];
  return fs.readdirSync(accountsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function parseEnvContent(content: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) values[key] = value;
  }
  return values;
}

function readEnvFile(accountId: string): Record<string, string> {
  const { envPath } = getAccountSettingsLocation(accountId);
  if (!fs.existsSync(envPath)) return {};
  return parseEnvContent(fs.readFileSync(envPath, 'utf8'));
}

function asLlmProvider(value: string | undefined): LlmProvider | undefined {
  return value === 'gemini' || value === 'openai' || value === 'cgu-air' || value === 'openrouter' || value === 'chatgpt' ? value : undefined;
}

function asTtsProvider(value: string | undefined): TtsProvider | undefined {
  return value === 'gemini' || value === 'openai' || value === 'cgu-air' || value === 'openrouter' || value === 'voai' || value === 'audiocpp'
    ? value
    : undefined;
}

/**
 * 這兩個是列舉而不是自由文字：寫進 settings.env 的怪值若原封不動流到
 * `audiocpp_cli --backend`，會變成一句看不懂的 CLI 錯誤，而不是「這個設定不對」。
 * 不認得就當作沒設定，回退到 config 的預設。
 */
function asAudioCppMode(value: string | undefined): string | undefined {
  return value === 'auto' || value === 'cli' || value === 'server' ? value : undefined;
}

function asAudioCppBackend(value: string | undefined): string | undefined {
  return value === 'auto' || isAudioCppBackend(value ?? '') ? value : undefined;
}

function asQwenImageBackend(value: string | undefined): QwenImageBackend | undefined {
  return value === 'local' || value === 'dashscope' ? value : undefined;
}

function asOptionalImageProvider(value: string | undefined): ImageProvider | '' | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  if (v === '') return '';
  return (IMAGE_PROVIDERS as readonly string[]).includes(v) ? (v as ImageProvider) : undefined;
}

function asCguAirImageFallback(value: string | undefined): CguAirImageFallback | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  if (v === '' || v === 'cgu-air') return v;
  return (IMAGE_PROVIDERS as readonly string[]).includes(v) ? (v as ImageProvider) : undefined;
}

function asOptionalLlmProvider(value: string | undefined): LlmProvider | '' | undefined {
  if (value === undefined) return undefined;
  if (value.trim() === '') return '';
  return asLlmProvider(value);
}

function asOptionalTtsProvider(value: string | undefined): TtsProvider | '' | undefined {
  if (value === undefined) return undefined;
  if (value.trim() === '') return '';
  return asTtsProvider(value);
}

function asLanguage(value: string | undefined): AppLanguage | undefined {
  return value === 'en' ? 'en' : value === 'zh-TW' ? 'zh-TW' : undefined;
}

function asSubtitleSyncMode(value: string | undefined): SubtitleSyncMode | undefined {
  return value === 'whisper' ? 'whisper' : value === 'estimate' ? 'estimate' : undefined;
}

function asBoolean(value: string | undefined): boolean | undefined {
  return value === 'true' ? true : value === 'false' ? false : undefined;
}

function parseAdminAccountIds(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const ids = value
    .split(',')
    .map((id) => sanitizeAccountId(id))
    .filter((id) => id.length > 0 && id !== DEFAULT_ACCOUNT_ID);
  return Array.from(new Set(ids));
}

function definedEntries<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => {
      if (typeof value === 'string') return value.trim().length > 0;
      return value !== undefined;
    }),
  ) as Partial<T>;
}

// ---------------------------------------------------------------------------
// 帳號層級設定（AI provider、模型、語音、語言、GitHub 同步……）
// ---------------------------------------------------------------------------

function basePerAccountSettings(): PerAccountAiSettings {
  return {
    openaiApiKey: config.openaiApiKey,
    openaiBaseUrl: process.env.OPENAI_BASE_URL?.trim() || '',
    geminiApiKey: config.geminiApiKey,
    cguAirApiKey: config.cguAirApiKey,
    cguAirBaseUrl: config.cguAirBaseUrl || CGU_AIR_DEFAULT_BASE_URL,
    openrouterApiKey: config.openrouterApiKey,
    openrouterBaseUrl: config.openrouterBaseUrl || 'https://openrouter.ai/api/v1',
    voaiApiKey: process.env.VOAI_API_KEY?.trim() || '',
    voaiBaseUrl: process.env.VOAI_BASE_URL?.trim() || '',
    llmProvider: config.llmProvider,
    ttsProvider: config.ttsProvider,
    secondaryLlmProvider: '',
    secondaryTtsProvider: '',
    openaiLlmModel: config.openaiLlmModel,
    geminiLlmModel: config.geminiLlmModel,
    cguAirLlmModel: config.cguAirLlmModel,
    openrouterLlmModel: config.openrouterLlmModel,
    chatgptLlmModel: process.env.CHATGPT_LLM_MODEL?.trim() || CHATGPT_DEFAULT_LLM_MODEL,
    cguAirImageModel: process.env.CGU_AIR_IMAGE_MODEL?.trim() || '',
    openrouterImageModel: process.env.OPENROUTER_IMAGE_MODEL?.trim() || '',
    imageProvider: asOptionalImageProvider(process.env.IMAGE_PROVIDER) ?? '',
    cguAirImageFallback: asCguAirImageFallback(process.env.CGU_AIR_IMAGE_FALLBACK) ?? '',
    openaiImageModel: '',
    geminiImageModel: process.env.GEMINI_IMAGE_MODEL?.trim() || '',
    qwenImageBackend: asQwenImageBackend(process.env.QWEN_IMAGE_BACKEND?.trim()) ?? 'local',
    qwenApiKey: process.env.QWEN_API_KEY?.trim() || '',
    qwenBaseUrl: process.env.QWEN_BASE_URL?.trim() || '',
    qwenImageModel: process.env.QWEN_IMAGE_MODEL?.trim() || '',
    openaiTtsModel: config.openaiTtsModel,
    geminiTtsModel: config.geminiTtsModel,
    geminiTtsSpeaker1: process.env.GEMINI_TTS_SPEAKER1?.trim() || '',
    geminiTtsSpeaker2: process.env.GEMINI_TTS_SPEAKER2?.trim() || '',
    geminiTtsSpeaker1Voice: process.env.GEMINI_TTS_SPEAKER1_VOICE?.trim() || '',
    geminiTtsSpeaker2Voice: process.env.GEMINI_TTS_SPEAKER2_VOICE?.trim() || '',
    openaiTtsSpeaker1: process.env.OPENAI_TTS_SPEAKER1?.trim() || '',
    openaiTtsSpeaker2: process.env.OPENAI_TTS_SPEAKER2?.trim() || '',
    openaiTtsSpeaker1Voice: process.env.OPENAI_TTS_SPEAKER1_VOICE?.trim() || '',
    openaiTtsSpeaker2Voice: process.env.OPENAI_TTS_SPEAKER2_VOICE?.trim() || '',
    // 環境變數裡也可能存著已被下架的模型名（見 ttsModelRetirement）。
    cguAirTtsModel: process.env.CGU_AIR_TTS_MODEL?.trim() || '',
    cguAirTtsSpeaker1: process.env.CGU_AIR_TTS_SPEAKER1?.trim() || '',
    cguAirTtsSpeaker2: process.env.CGU_AIR_TTS_SPEAKER2?.trim() || '',
    cguAirTtsSpeaker1Voice: process.env.CGU_AIR_TTS_SPEAKER1_VOICE?.trim() || '',
    cguAirTtsSpeaker2Voice: process.env.CGU_AIR_TTS_SPEAKER2_VOICE?.trim() || '',
    openrouterTtsModel: usableTtsModel(process.env.OPENROUTER_TTS_MODEL) || config.openrouterTtsModel,
    openrouterTtsSpeaker1: process.env.OPENROUTER_TTS_SPEAKER1?.trim() || '',
    openrouterTtsSpeaker2: process.env.OPENROUTER_TTS_SPEAKER2?.trim() || '',
    openrouterTtsSpeaker1Voice: process.env.OPENROUTER_TTS_SPEAKER1_VOICE?.trim() || '',
    openrouterTtsSpeaker2Voice: process.env.OPENROUTER_TTS_SPEAKER2_VOICE?.trim() || '',
    voaiTtsModel: process.env.VOAI_TTS_MODEL?.trim() || '',
    voaiTtsSpeaker1: process.env.VOAI_TTS_SPEAKER1?.trim() || '',
    voaiTtsSpeaker2: process.env.VOAI_TTS_SPEAKER2?.trim() || '',
    voaiTtsSpeaker1Voice: process.env.VOAI_TTS_SPEAKER1_VOICE?.trim() || '',
    voaiTtsSpeaker2Voice: process.env.VOAI_TTS_SPEAKER2_VOICE?.trim() || '',
    audiocppTtsMode: config.audiocppTtsMode,
    audiocppTtsBaseUrl: config.audiocppTtsBaseUrl,
    audiocppTtsBinPath: config.audiocppTtsBinPath,
    audiocppTtsModel: config.audiocppTtsModel,
    audiocppTtsFamily: config.audiocppTtsFamily,
    audiocppTtsBackend: config.audiocppTtsBackend,
    audiocppTtsSpeaker1: process.env.AUDIOCPP_TTS_SPEAKER1?.trim() || '',
    audiocppTtsSpeaker2: process.env.AUDIOCPP_TTS_SPEAKER2?.trim() || '',
    audiocppTtsSpeaker1Voice: process.env.AUDIOCPP_TTS_SPEAKER1_VOICE?.trim() || '',
    audiocppTtsSpeaker2Voice: process.env.AUDIOCPP_TTS_SPEAKER2_VOICE?.trim() || '',
    userCode: process.env.USER_CODE?.trim() || '',
    uiLanguage: process.env.UI_LANGUAGE === 'en' ? 'en' : 'zh-TW',
    contentLanguage: process.env.CONTENT_LANGUAGE === 'en' ? 'en' : 'zh-TW',
    githubRepoUrl: process.env.GITHUB_REPO_URL?.trim() || '',
    githubToken: process.env.GITHUB_TOKEN?.trim() || '',
    autoGenerateAnimation: asBoolean(process.env.AUTO_GENERATE_ANIMATION) ?? false,
    // No env-level default: a shared default would make every account's token
    // identical, breaking findAccountIdByMcpAuthToken()'s ability to tell accounts
    // apart. Each account must explicitly generate its own.
    mcpAuthToken: '',
    subtitleSyncMode: asSubtitleSyncMode(process.env.SUBTITLE_SYNC_MODE) ?? 'estimate',
    monthlyBudgetUsd: null,
    semanticSearchMaxPdfs: (() => {
      const raw = process.env.SEMANTIC_SEARCH_MAX_PDFS?.trim();
      if (!raw) return SEMANTIC_SEARCH_MAX_PDFS_DEFAULT;
      const n = Number(raw);
      return Number.isFinite(n) ? clampSemanticSearchMaxPdfs(n) : SEMANTIC_SEARCH_MAX_PDFS_DEFAULT;
    })(),
  };
}

function loadPerAccountOverrides(accountId: string): Partial<PerAccountAiSettings> {
  const values = readEnvFile(accountId);
  return definedEntries({
    openaiApiKey: values.OPENAI_API_KEY,
    openaiBaseUrl: values.OPENAI_BASE_URL,
    geminiApiKey: values.GEMINI_API_KEY,
    cguAirApiKey: values.CGU_AIR_API_KEY,
    cguAirBaseUrl: values.CGU_AIR_BASE_URL,
    openrouterApiKey: values.OPENROUTER_API_KEY,
    openrouterBaseUrl: values.OPENROUTER_BASE_URL,
    voaiApiKey: values.VOAI_API_KEY,
    voaiBaseUrl: values.VOAI_BASE_URL,
    llmProvider: asLlmProvider(values.LLM_PROVIDER),
    ttsProvider: asTtsProvider(values.TTS_PROVIDER),
    secondaryLlmProvider: asOptionalLlmProvider(values.SECONDARY_LLM_PROVIDER),
    secondaryTtsProvider: asOptionalTtsProvider(values.SECONDARY_TTS_PROVIDER),
    openaiLlmModel: values.OPENAI_LLM_MODEL,
    geminiLlmModel: values.GEMINI_LLM_MODEL,
    cguAirLlmModel: values.CGU_AIR_LLM_MODEL,
    openrouterLlmModel: values.OPENROUTER_LLM_MODEL,
    chatgptLlmModel: values.CHATGPT_LLM_MODEL,
    cguAirImageModel: values.CGU_AIR_IMAGE_MODEL,
    openrouterImageModel: values.OPENROUTER_IMAGE_MODEL,
    imageProvider: asOptionalImageProvider(values.IMAGE_PROVIDER),
    cguAirImageFallback: asCguAirImageFallback(values.CGU_AIR_IMAGE_FALLBACK),
    openaiImageModel: values.OPENAI_IMAGE_MODEL,
    geminiImageModel: values.GEMINI_IMAGE_MODEL,
    qwenImageBackend: asQwenImageBackend(values.QWEN_IMAGE_BACKEND),
    qwenApiKey: values.QWEN_API_KEY,
    qwenBaseUrl: values.QWEN_BASE_URL,
    qwenImageModel: values.QWEN_IMAGE_MODEL,
    openaiTtsModel: values.OPENAI_TTS_MODEL,
    geminiTtsModel: values.GEMINI_TTS_MODEL,
    geminiTtsSpeaker1: values.GEMINI_TTS_SPEAKER1,
    geminiTtsSpeaker2: values.GEMINI_TTS_SPEAKER2,
    geminiTtsSpeaker1Voice: values.GEMINI_TTS_SPEAKER1_VOICE,
    geminiTtsSpeaker2Voice: values.GEMINI_TTS_SPEAKER2_VOICE,
    openaiTtsSpeaker1: values.OPENAI_TTS_SPEAKER1,
    openaiTtsSpeaker2: values.OPENAI_TTS_SPEAKER2,
    openaiTtsSpeaker1Voice: values.OPENAI_TTS_SPEAKER1_VOICE,
    openaiTtsSpeaker2Voice: values.OPENAI_TTS_SPEAKER2_VOICE,
    // 帳號設定裡存著的舊模型名同樣換掉——欄位有值就不會用到預設，改預設救不了這些帳號。
    cguAirTtsModel: values.CGU_AIR_TTS_MODEL,
    cguAirTtsSpeaker1: values.CGU_AIR_TTS_SPEAKER1,
    cguAirTtsSpeaker2: values.CGU_AIR_TTS_SPEAKER2,
    cguAirTtsSpeaker1Voice: values.CGU_AIR_TTS_SPEAKER1_VOICE,
    cguAirTtsSpeaker2Voice: values.CGU_AIR_TTS_SPEAKER2_VOICE,
    openrouterTtsModel: usableTtsModel(values.OPENROUTER_TTS_MODEL),
    openrouterTtsSpeaker1: values.OPENROUTER_TTS_SPEAKER1,
    openrouterTtsSpeaker2: values.OPENROUTER_TTS_SPEAKER2,
    openrouterTtsSpeaker1Voice: values.OPENROUTER_TTS_SPEAKER1_VOICE,
    openrouterTtsSpeaker2Voice: values.OPENROUTER_TTS_SPEAKER2_VOICE,
    voaiTtsModel: values.VOAI_TTS_MODEL,
    voaiTtsSpeaker1: values.VOAI_TTS_SPEAKER1,
    voaiTtsSpeaker2: values.VOAI_TTS_SPEAKER2,
    voaiTtsSpeaker1Voice: values.VOAI_TTS_SPEAKER1_VOICE,
    voaiTtsSpeaker2Voice: values.VOAI_TTS_SPEAKER2_VOICE,
    audiocppTtsMode: asAudioCppMode(values.AUDIOCPP_TTS_MODE),
    audiocppTtsBaseUrl: values.AUDIOCPP_TTS_BASE_URL,
    audiocppTtsBinPath: values.AUDIOCPP_TTS_BIN,
    audiocppTtsModel: values.AUDIOCPP_TTS_MODEL,
    audiocppTtsFamily: values.AUDIOCPP_TTS_FAMILY,
    audiocppTtsBackend: asAudioCppBackend(values.AUDIOCPP_TTS_BACKEND),
    audiocppTtsSpeaker1: values.AUDIOCPP_TTS_SPEAKER1,
    audiocppTtsSpeaker2: values.AUDIOCPP_TTS_SPEAKER2,
    audiocppTtsSpeaker1Voice: values.AUDIOCPP_TTS_SPEAKER1_VOICE,
    audiocppTtsSpeaker2Voice: values.AUDIOCPP_TTS_SPEAKER2_VOICE,
    userCode: values.USER_CODE,
    uiLanguage: asLanguage(values.UI_LANGUAGE),
    contentLanguage: asLanguage(values.CONTENT_LANGUAGE),
    githubRepoUrl: values.GITHUB_REPO_URL,
    githubToken: values.GITHUB_TOKEN,
    autoGenerateAnimation: asBoolean(values.AUTO_GENERATE_ANIMATION),
    mcpAuthToken: values.MCP_AUTH_TOKEN,
    subtitleSyncMode: asSubtitleSyncMode(values.SUBTITLE_SYNC_MODE),
    monthlyBudgetUsd: (() => {
      const raw = values.MONTHLY_BUDGET_USD?.trim();
      if (!raw) return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    })(),
    semanticSearchMaxPdfs: (() => {
      const raw = values.SEMANTIC_SEARCH_MAX_PDFS?.trim();
      if (!raw) return undefined;
      const n = Number(raw);
      return Number.isFinite(n) ? clampSemanticSearchMaxPdfs(n) : undefined;
    })(),
  });
}

// 每個帳號各自一份快取，彼此獨立；絕不互相讀取或回退到別人的設定。
const perAccountCache = new Map<string, PerAccountAiSettings>();

function loadPerAccountSettings(accountId: string): PerAccountAiSettings {
  const safeAccountId = sanitizeAccountId(accountId);
  const cached = perAccountCache.get(safeAccountId);
  if (cached) return cached;
  const merged: PerAccountAiSettings = { ...basePerAccountSettings(), ...loadPerAccountOverrides(safeAccountId) };
  if (merged.openaiBaseUrl.trim() === CGU_AIR_DEFAULT_BASE_URL) {
    if (!merged.cguAirApiKey.trim()) merged.cguAirApiKey = merged.openaiApiKey;
    if (!merged.cguAirBaseUrl.trim()) merged.cguAirBaseUrl = merged.openaiBaseUrl;
    if (!merged.cguAirLlmModel.trim()) merged.cguAirLlmModel = merged.openaiLlmModel;
    if (merged.llmProvider === 'openai') merged.llmProvider = 'cgu-air';
  }
  perAccountCache.set(safeAccountId, merged);
  return merged;
}

const PER_ACCOUNT_ENV_PAIRS: Array<[string, keyof PerAccountAiSettings]> = [
  ['OPENAI_API_KEY', 'openaiApiKey'],
  ['OPENAI_BASE_URL', 'openaiBaseUrl'],
  ['GEMINI_API_KEY', 'geminiApiKey'],
  ['CGU_AIR_API_KEY', 'cguAirApiKey'],
  ['CGU_AIR_BASE_URL', 'cguAirBaseUrl'],
  ['OPENROUTER_API_KEY', 'openrouterApiKey'],
  ['OPENROUTER_BASE_URL', 'openrouterBaseUrl'],
  ['VOAI_API_KEY', 'voaiApiKey'],
  ['VOAI_BASE_URL', 'voaiBaseUrl'],
  ['LLM_PROVIDER', 'llmProvider'],
  ['TTS_PROVIDER', 'ttsProvider'],
  ['SECONDARY_LLM_PROVIDER', 'secondaryLlmProvider'],
  ['SECONDARY_TTS_PROVIDER', 'secondaryTtsProvider'],
  ['OPENAI_LLM_MODEL', 'openaiLlmModel'],
  ['GEMINI_LLM_MODEL', 'geminiLlmModel'],
  ['CGU_AIR_LLM_MODEL', 'cguAirLlmModel'],
  ['OPENROUTER_LLM_MODEL', 'openrouterLlmModel'],
  ['CHATGPT_LLM_MODEL', 'chatgptLlmModel'],
  ['CGU_AIR_IMAGE_MODEL', 'cguAirImageModel'],
  ['OPENROUTER_IMAGE_MODEL', 'openrouterImageModel'],
  ['IMAGE_PROVIDER', 'imageProvider'],
  ['CGU_AIR_IMAGE_FALLBACK', 'cguAirImageFallback'],
  ['OPENAI_IMAGE_MODEL', 'openaiImageModel'],
  ['GEMINI_IMAGE_MODEL', 'geminiImageModel'],
  ['QWEN_IMAGE_BACKEND', 'qwenImageBackend'],
  ['QWEN_API_KEY', 'qwenApiKey'],
  ['QWEN_BASE_URL', 'qwenBaseUrl'],
  ['QWEN_IMAGE_MODEL', 'qwenImageModel'],
  ['OPENAI_TTS_MODEL', 'openaiTtsModel'],
  ['GEMINI_TTS_MODEL', 'geminiTtsModel'],
  ['GEMINI_TTS_SPEAKER1', 'geminiTtsSpeaker1'],
  ['GEMINI_TTS_SPEAKER2', 'geminiTtsSpeaker2'],
  ['GEMINI_TTS_SPEAKER1_VOICE', 'geminiTtsSpeaker1Voice'],
  ['GEMINI_TTS_SPEAKER2_VOICE', 'geminiTtsSpeaker2Voice'],
  ['OPENAI_TTS_SPEAKER1', 'openaiTtsSpeaker1'],
  ['OPENAI_TTS_SPEAKER2', 'openaiTtsSpeaker2'],
  ['OPENAI_TTS_SPEAKER1_VOICE', 'openaiTtsSpeaker1Voice'],
  ['OPENAI_TTS_SPEAKER2_VOICE', 'openaiTtsSpeaker2Voice'],
  ['CGU_AIR_TTS_MODEL', 'cguAirTtsModel'],
  ['CGU_AIR_TTS_SPEAKER1', 'cguAirTtsSpeaker1'],
  ['CGU_AIR_TTS_SPEAKER2', 'cguAirTtsSpeaker2'],
  ['CGU_AIR_TTS_SPEAKER1_VOICE', 'cguAirTtsSpeaker1Voice'],
  ['CGU_AIR_TTS_SPEAKER2_VOICE', 'cguAirTtsSpeaker2Voice'],
  ['OPENROUTER_TTS_MODEL', 'openrouterTtsModel'],
  ['OPENROUTER_TTS_SPEAKER1', 'openrouterTtsSpeaker1'],
  ['OPENROUTER_TTS_SPEAKER2', 'openrouterTtsSpeaker2'],
  ['OPENROUTER_TTS_SPEAKER1_VOICE', 'openrouterTtsSpeaker1Voice'],
  ['OPENROUTER_TTS_SPEAKER2_VOICE', 'openrouterTtsSpeaker2Voice'],
  ['VOAI_TTS_MODEL', 'voaiTtsModel'],
  ['VOAI_TTS_SPEAKER1', 'voaiTtsSpeaker1'],
  ['VOAI_TTS_SPEAKER2', 'voaiTtsSpeaker2'],
  ['VOAI_TTS_SPEAKER1_VOICE', 'voaiTtsSpeaker1Voice'],
  ['VOAI_TTS_SPEAKER2_VOICE', 'voaiTtsSpeaker2Voice'],
  ['AUDIOCPP_TTS_MODE', 'audiocppTtsMode'],
  ['AUDIOCPP_TTS_BASE_URL', 'audiocppTtsBaseUrl'],
  ['AUDIOCPP_TTS_BIN', 'audiocppTtsBinPath'],
  ['AUDIOCPP_TTS_MODEL', 'audiocppTtsModel'],
  ['AUDIOCPP_TTS_FAMILY', 'audiocppTtsFamily'],
  ['AUDIOCPP_TTS_BACKEND', 'audiocppTtsBackend'],
  ['AUDIOCPP_TTS_SPEAKER1', 'audiocppTtsSpeaker1'],
  ['AUDIOCPP_TTS_SPEAKER2', 'audiocppTtsSpeaker2'],
  ['AUDIOCPP_TTS_SPEAKER1_VOICE', 'audiocppTtsSpeaker1Voice'],
  ['AUDIOCPP_TTS_SPEAKER2_VOICE', 'audiocppTtsSpeaker2Voice'],
  ['USER_CODE', 'userCode'],
  ['UI_LANGUAGE', 'uiLanguage'],
  ['CONTENT_LANGUAGE', 'contentLanguage'],
  ['GITHUB_REPO_URL', 'githubRepoUrl'],
  ['GITHUB_TOKEN', 'githubToken'],
  ['AUTO_GENERATE_ANIMATION', 'autoGenerateAnimation'],
  ['MCP_AUTH_TOKEN', 'mcpAuthToken'],
  ['SUBTITLE_SYNC_MODE', 'subtitleSyncMode'],
  ['MONTHLY_BUDGET_USD', 'monthlyBudgetUsd'],
  ['SEMANTIC_SEARCH_MAX_PDFS', 'semanticSearchMaxPdfs'],
];

/** Constant-time string equality (avoids a JS `===` timing side-channel comparing MCP tokens). */

/**
 * Whether this account explicitly configured its own API key for `provider`, as opposed to
 * silently inheriting the shared server-wide default key (`basePerAccountSettings()` falls back
 * to `config.<provider>ApiKey`, the operator's own env var, for any key an account never set —
 * see loadPerAccountSettings). Used by services/defaultSourceQuota.ts to decide whether an
 * account's LLM/TTS usage should count against its weekly default-source quota: an account using
 * its own key pays/rate-limits through that key directly and is never gated by our quota.
 */
/**
 * The global per-speaker voices belonging to a TTS provider.
 *
 * Each provider keeps its own pair (the voice names are not interchangeable — Gemini's
 * `Kore` means nothing to OpenAI), and 'openrouter' reaches Gemini TTS but stores its own
 * settings. Reading them through here keeps callers from falling back to OpenAI's pair
 * whenever the provider simply isn't 'gemini'.
 */
export function globalSpeakerVoicesFor(
  provider: TtsProvider,
  settings: Pick<
    RuntimeAiSettings,
    | 'geminiTtsSpeaker1Voice' | 'geminiTtsSpeaker2Voice'
    | 'openaiTtsSpeaker1Voice' | 'openaiTtsSpeaker2Voice'
    | 'openrouterTtsSpeaker1Voice' | 'openrouterTtsSpeaker2Voice'
    | 'cguAirTtsSpeaker1Voice' | 'cguAirTtsSpeaker2Voice'
    | 'voaiTtsSpeaker1Voice' | 'voaiTtsSpeaker2Voice'
    | 'audiocppTtsSpeaker1Voice' | 'audiocppTtsSpeaker2Voice'
  >,
): { speaker1Voice: string; speaker2Voice: string } {
  if (provider === 'audiocpp') {
    // No inheritance from anyone: an audio.cpp voice is a family-specific id (or a path to a
    // reference clip), so a Gemini/OpenAI name here would be meaningless rather than merely
    // different.
    return { speaker1Voice: settings.audiocppTtsSpeaker1Voice, speaker2Voice: settings.audiocppTtsSpeaker2Voice };
  }
  if (provider === 'voai') {
    // VoAI 的講者名稱（佑希、子墨⋯）與任何一家都不相通，不繼承別人的；空的由合成端補預設。
    return { speaker1Voice: settings.voaiTtsSpeaker1Voice, speaker2Voice: settings.voaiTtsSpeaker2Voice };
  }
  if (provider === 'gemini') {
    return { speaker1Voice: settings.geminiTtsSpeaker1Voice, speaker2Voice: settings.geminiTtsSpeaker2Voice };
  }
  if (provider === 'openrouter') {
    // Per speaker, not per provider: leaving just one of OpenRouter's two boxes empty must not
    // drag the other back to Gemini's.
    return {
      speaker1Voice: settings.openrouterTtsSpeaker1Voice.trim() || settings.geminiTtsSpeaker1Voice,
      speaker2Voice: settings.openrouterTtsSpeaker2Voice.trim() || settings.geminiTtsSpeaker2Voice,
    };
  }
  if (provider === 'cgu-air') {
    // Same voice names as OpenAI (the gateway forwards to OpenAI's TTS), so an empty box inherits
    // OpenAI's, per speaker — the same rule OpenRouter follows against Gemini.
    return {
      speaker1Voice: settings.cguAirTtsSpeaker1Voice.trim() || settings.openaiTtsSpeaker1Voice,
      speaker2Voice: settings.cguAirTtsSpeaker2Voice.trim() || settings.openaiTtsSpeaker2Voice,
    };
  }
  return { speaker1Voice: settings.openaiTtsSpeaker1Voice, speaker2Voice: settings.openaiTtsSpeaker2Voice };
}

/**
 * The two host personas that go with `provider`, same inheritance as the voices above:
 * OpenRouter falls back to Gemini's, since the persona text is written for the very engine
 * OpenRouter is reaching.
 * CGU Air falls back to OpenAI's, for the same reason.
 */
export function speakerPersonasFor(
  provider: TtsProvider,
  settings: Pick<
    RuntimeAiSettings,
    | 'geminiTtsSpeaker1' | 'geminiTtsSpeaker2'
    | 'openaiTtsSpeaker1' | 'openaiTtsSpeaker2'
    | 'openrouterTtsSpeaker1' | 'openrouterTtsSpeaker2'
    | 'cguAirTtsSpeaker1' | 'cguAirTtsSpeaker2'
    | 'voaiTtsSpeaker1' | 'voaiTtsSpeaker2'
    | 'audiocppTtsSpeaker1' | 'audiocppTtsSpeaker2'
  >,
): { speaker1Persona: string; speaker2Persona: string } {
  if (provider === 'audiocpp') {
    return { speaker1Persona: settings.audiocppTtsSpeaker1, speaker2Persona: settings.audiocppTtsSpeaker2 };
  }
  if (provider === 'voai') {
    return { speaker1Persona: settings.voaiTtsSpeaker1, speaker2Persona: settings.voaiTtsSpeaker2 };
  }
  if (provider === 'gemini') {
    return { speaker1Persona: settings.geminiTtsSpeaker1, speaker2Persona: settings.geminiTtsSpeaker2 };
  }
  if (provider === 'openrouter') {
    return {
      speaker1Persona: settings.openrouterTtsSpeaker1.trim() || settings.geminiTtsSpeaker1,
      speaker2Persona: settings.openrouterTtsSpeaker2.trim() || settings.geminiTtsSpeaker2,
    };
  }
  if (provider === 'cgu-air') {
    return {
      speaker1Persona: settings.cguAirTtsSpeaker1.trim() || settings.openaiTtsSpeaker1,
      speaker2Persona: settings.cguAirTtsSpeaker2.trim() || settings.openaiTtsSpeaker2,
    };
  }
  return { speaker1Persona: settings.openaiTtsSpeaker1, speaker2Persona: settings.openaiTtsSpeaker2 };
}

/** The provider API-key fields of an account's settings. */
const API_KEY_FIELDS = ['openaiApiKey', 'geminiApiKey', 'cguAirApiKey', 'openrouterApiKey', 'qwenApiKey', 'voaiApiKey'] as const;
type ApiKeyField = (typeof API_KEY_FIELDS)[number];

/**
 * The API keys this account saved itself — never the server's defaults.
 *
 * The settings page shows and edits these. It used to get the merged runtime values instead, so an
 * account without its own key was shown (and sent to its browser) the operator's system key — and
 * since that looked like the account's own key, there was no way to tell "my key" from "the
 * shared one", nor to drop one's own key and go back to the shared, quota-limited one.
 */
export function getAccountOwnApiKeys(accountId: string = currentAccountId()): Record<ApiKeyField, string> {
  const overrides = loadPerAccountOverrides(sanitizeAccountId(accountId));
  return Object.fromEntries(API_KEY_FIELDS.map((field) => [field, (overrides[field] ?? '').trim()])) as Record<ApiKeyField, string>;
}

export function accountHasOwnProviderKey(accountId: string, provider: LlmProvider | TtsProvider | ImageProvider): boolean {
  // audio.cpp runs on this machine and has no key at all, so there is no shared default source to
  // meter: treat it as "the account brings its own", which is what keeps the weekly quota (whose
  // purpose is to bound spending on the operator's key) from gating a local, free engine.
  if (provider === 'audiocpp') return true;
  // A ChatGPT sign-in is always the account's own subscription — there is no operator default.
  if (provider === 'chatgpt') return true;
  const overrides = loadPerAccountOverrides(sanitizeAccountId(accountId));
  const key = provider === 'gemini'
    ? overrides.geminiApiKey
    : provider === 'cgu-air'
      ? overrides.cguAirApiKey
      : provider === 'openrouter'
        ? overrides.openrouterApiKey
        : provider === 'qwen'
          ? overrides.qwenApiKey
          : provider === 'voai'
            ? overrides.voaiApiKey
            : overrides.openaiApiKey;
  return typeof key === 'string' && key.trim().length > 0;
}

/**
 * Resolves which account a bearer token belongs to, so an MCP request can be treated as that
 * specific account instead of anonymously. Each account's token is checked individually with a
 * constant-time comparison; scans every account since tokens are no longer a single shared secret.
 */
export function findAccountIdByMcpAuthToken(token: string): string | null {
  if (!token) return null;
  for (const accountId of listAllAccountIds()) {
    const candidate = loadPerAccountSettings(accountId).mcpAuthToken;
    if (candidate && timingSafeStringEqual(candidate, token)) return accountId;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 系統層級設定（Google 登入）：全服務只有一份，固定存在 DEFAULT_ACCOUNT_ID 下
// ---------------------------------------------------------------------------

function baseSystemAuthSettings(): SystemAuthSettings {
  return {
    googleAuthEnabled: config.googleAuthEnabled,
    googleClientId: config.googleClientId,
    googleClientSecret: config.googleClientSecret,
    googleRedirectUri: config.googleRedirectUri,
    adminAccountIds: parseAdminAccountIds(process.env.ADMIN_ACCOUNT_IDS) ?? [],
  };
}

function loadSystemAuthOverrides(): Partial<SystemAuthSettings> {
  const values = readEnvFile(DEFAULT_ACCOUNT_ID);
  return definedEntries({
    googleAuthEnabled: asBoolean(values.GOOGLE_AUTH_ENABLED),
    googleClientId: values.GOOGLE_CLIENT_ID,
    googleClientSecret: values.GOOGLE_CLIENT_SECRET,
    googleRedirectUri: values.GOOGLE_REDIRECT_URI,
    adminAccountIds: parseAdminAccountIds(values.ADMIN_ACCOUNT_IDS),
  });
}

let systemAuthCache: SystemAuthSettings | null = null;

function loadSystemAuthSettings(): SystemAuthSettings {
  if (systemAuthCache) return systemAuthCache;
  systemAuthCache = { ...baseSystemAuthSettings(), ...loadSystemAuthOverrides() };
  return systemAuthCache;
}

const SYSTEM_ENV_PAIRS: Array<[string, keyof SystemAuthSettings]> = [
  ['GOOGLE_AUTH_ENABLED', 'googleAuthEnabled'],
  ['GOOGLE_CLIENT_ID', 'googleClientId'],
  ['GOOGLE_CLIENT_SECRET', 'googleClientSecret'],
  ['GOOGLE_REDIRECT_URI', 'googleRedirectUri'],
  ['ADMIN_ACCOUNT_IDS', 'adminAccountIds'],
];

export function getSystemAuthSettings(): SystemAuthSettings {
  return { ...loadSystemAuthSettings() };
}

export function setSystemAuthSettings(next: Partial<SystemAuthSettings>): SystemAuthSettings {
  const current = loadSystemAuthSettings();
  systemAuthCache = { ...current, ...next };
  return { ...systemAuthCache };
}

export async function persistSystemAuthSettings(next: Partial<SystemAuthSettings>): Promise<void> {
  await writeEnvOverrides(DEFAULT_ACCOUNT_ID, SYSTEM_ENV_PAIRS, next);
}

export function getAdminAccountIds(): string[] {
  return [...loadSystemAuthSettings().adminAccountIds];
}

export function isAdminAccount(accountId: string = currentAccountId()): boolean {
  const safeAccountId = sanitizeAccountId(accountId);
  return loadSystemAuthSettings().adminAccountIds.includes(safeAccountId);
}

export async function ensureAdminAccount(accountId: string): Promise<boolean> {
  const safeAccountId = sanitizeAccountId(accountId);
  if (safeAccountId === DEFAULT_ACCOUNT_ID) return false;
  const current = loadSystemAuthSettings();
  if (current.adminAccountIds.length > 0) return false;
  setSystemAuthSettings({ adminAccountIds: [safeAccountId] });
  await persistSystemAuthSettings({ adminAccountIds: [safeAccountId] });
  return true;
}

export async function transferAdminAccount(accountId: string): Promise<string[]> {
  const safeAccountId = sanitizeAccountId(accountId);
  if (safeAccountId === DEFAULT_ACCOUNT_ID) {
    throw new Error('Cannot transfer admin to the default account');
  }
  setSystemAuthSettings({ adminAccountIds: [safeAccountId] });
  await persistSystemAuthSettings({ adminAccountIds: [safeAccountId] });
  return getAdminAccountIds();
}

// ---------------------------------------------------------------------------
// 對外介面：依「目前帳號情境」（見 accountContext）讀寫設定
// ---------------------------------------------------------------------------

/**
 * 取得指定帳號（預設為目前情境帳號）的有效設定（帳號層級設定 + 系統層級登入設定）。
 * 不同帳號各自快取、各自讀取自己的 settings.env，不會互相影響。
 */
/**
 * 換掉一個已被 provider 下架的 TTS 模型名，並且對每個舊名只提醒一次。
 *
 * 設定會被反覆讀取（每次合成、每次預覽），沒有去重的話同一行警告會洗版。
 */
const warnedRetiredTtsModels = new Set<string>();
function usableTtsModel(configured: string | null | undefined): string {
  const replacement = retiredTtsModelReplacement(configured);
  if (replacement && !warnedRetiredTtsModels.has(configured!.trim())) {
    warnedRetiredTtsModels.add(configured!.trim());
    logger.warn(
      { configured: configured!.trim(), using: replacement },
      'aiSettings: the configured TTS model has been retired by the provider — using the current one instead',
    );
  }
  return currentTtsModel(configured);
}

/**
 * 這個帳號**自己**設定的學生代碼；沒設就是空字串。刻意不走 getRuntimeAiSettings()：那會退回
 * 全域 `.env` 的 USER_CODE，拿來標示「這筆記錄是誰的」就會把沒填代碼的人全部標成同一個人。
 */
export function getAccountOwnUserCode(accountId: string): string {
  return (readEnvFile(sanitizeAccountId(accountId)).USER_CODE ?? '').trim();
}

export function getRuntimeAiSettings(accountId: string = currentAccountId()): RuntimeAiSettings {
  const merged = { ...loadPerAccountSettings(accountId), ...loadSystemAuthSettings() };
  // 每份簡報可以自己指定產生語言；在該簡報的情境中（管線／重生／帶 :id 的請求）
  // 這個覆蓋值優先於帳號設定。見 services/contentLanguageContext.ts。
  const contentLanguageOverride = currentContentLanguageOverride();
  if (contentLanguageOverride) merged.contentLanguage = contentLanguageOverride;
  return merged;
}

/**
 * 帳號設定的產生語言，**不**套用簡報層級的覆蓋值。用在兩個地方：新簡報建立時
 * 要寫入的預設語言，以及後台設定頁要顯示／存回的那一份帳號設定——這兩者都不該
 * 被「目前正在處理哪份簡報」影響。
 */
export function getAccountContentLanguage(accountId: string = currentAccountId()): AppLanguage {
  return loadPerAccountSettings(accountId).contentLanguage;
}

/**
 * 更新指定帳號（預設為目前情境帳號）的記憶體快取。Google 登入相關欄位永遠
 * 寫入系統層級快取（與帳號無關），其餘欄位只影響該帳號自己的快取。
 *
 * 注意：刻意不寫入 process.env —— 那是跨帳號共用的全域狀態，寫入會讓不同
 * 使用者的設定互相覆蓋，正是多帳號設計要避免的「後台混用」問題。
 */
export function setRuntimeAiSettings(
  accountId: string = currentAccountId(),
  next: Partial<RuntimeAiSettings> = {},
): RuntimeAiSettings {
  const safeAccountId = sanitizeAccountId(accountId);
  const { systemPart, accountPart } = splitSettingsUpdate(next);

  if (Object.keys(systemPart).length > 0) {
    setSystemAuthSettings(systemPart);
  }
  if (Object.keys(accountPart).length > 0) {
    // A blank API key means "no key of my own": fall back to the server default, exactly as a
    // reload from disk would (loadPerAccountOverrides drops blank values). Caching the blank
    // instead hid the system key from this account until the next restart.
    const base = basePerAccountSettings();
    for (const field of API_KEY_FIELDS) {
      const value = accountPart[field];
      if (typeof value === 'string' && !value.trim()) accountPart[field] = base[field];
    }
    const current = loadPerAccountSettings(safeAccountId);
    perAccountCache.set(safeAccountId, { ...current, ...accountPart });
  }
  return getRuntimeAiSettings(safeAccountId);
}

function splitSettingsUpdate(next: Partial<RuntimeAiSettings>): {
  systemPart: Partial<SystemAuthSettings>;
  accountPart: Partial<PerAccountAiSettings>;
} {
  const systemKeys: Array<keyof SystemAuthSettings> = [
    'googleAuthEnabled',
    'googleClientId',
    'googleClientSecret',
    'googleRedirectUri',
    'adminAccountIds',
  ];
  const systemPart: Partial<SystemAuthSettings> = {};
  const accountPart: Partial<PerAccountAiSettings> = {};
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue;
    if ((systemKeys as string[]).includes(key)) {
      (systemPart as Record<string, unknown>)[key] = value;
    } else {
      (accountPart as Record<string, unknown>)[key] = value;
    }
  }
  return { systemPart, accountPart };
}

async function writeEnvOverrides<K extends string>(
  accountId: string,
  pairs: Array<[string, K]>,
  next: Partial<Record<K, string | boolean | number | null | string[] | LlmProvider | TtsProvider | AppLanguage | undefined>>,
): Promise<void> {
  const { accountDir, envPath } = getAccountSettingsLocation(accountId);
  let content = '';
  if (fs.existsSync(envPath)) content = await fs.promises.readFile(envPath, 'utf8');

  for (const [envKey, settingKey] of pairs) {
    const raw = next[settingKey];
    if (raw === undefined) continue;
    const value = Array.isArray(raw)
      ? raw.map((item) => sanitizeAccountId(item)).filter((item) => item.length > 0).join(',')
      : typeof raw === 'boolean'
        ? (raw ? 'true' : 'false')
        : raw === null
          ? ''
          : String(raw).trim();
    const line = `${envKey}=${value}`;
    const re = new RegExp(`^${envKey}=.*`, 'm');
    if (re.test(content)) content = content.replace(re, line);
    else content = `${content.trimEnd()}\n${line}\n`;
  }

  await fs.promises.mkdir(accountDir, { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(envPath, content, { encoding: 'utf8', mode: 0o600 });
}

/**
 * 將設定寫入磁碟。系統層級欄位（Google 登入）寫進 DEFAULT_ACCOUNT_ID 的設定檔，
 * 其餘欄位寫進指定帳號（預設為目前情境帳號）自己的設定檔，兩者互不交叉。
 */
export async function persistEnvSettings(
  accountId: string = currentAccountId(),
  next: Partial<RuntimeAiSettings> = {},
): Promise<void> {
  const { systemPart, accountPart } = splitSettingsUpdate(next);
  if (Object.keys(systemPart).length > 0) {
    await writeEnvOverrides(DEFAULT_ACCOUNT_ID, SYSTEM_ENV_PAIRS, systemPart);
  }
  if (Object.keys(accountPart).length > 0) {
    await writeEnvOverrides(sanitizeAccountId(accountId), PER_ACCOUNT_ENV_PAIRS, accountPart);
  }
}
