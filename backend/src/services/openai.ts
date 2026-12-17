import OpenAI, { APIError, APIUserAbortError } from 'openai';
import { toFile } from 'openai/uploads';
import { brotliDecompress as brotliDecompressRaw } from 'node:zlib';
import { promisify } from 'node:util';

const brotliDecompressAsync = promisify(brotliDecompressRaw);
import type { ChatCompletion, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { ImagesResponse } from 'openai/resources/images';
import {
  toOpenAiTools,
  executeAiTool,
  type AiTool,
  type AiToolContext,
  type AiToolProposal,
} from './aiTools';
import { z } from 'zod';
import { config } from '../config';
import { logger } from '../logger';
import { callGeminiJson, callGeminiTextStream } from './gemini';
import { getRuntimeAiSettings, accountHasOwnProviderKey, CGU_AIR_DEFAULT_IMAGE_MODEL, CHATGPT_DEFAULT_LLM_MODEL, CGU_AIR_IMAGE_FALLBACK_AUTO_ORDER, type ImageProvider, GEMINI_DEFAULT_IMAGE_MODEL, QWEN_DASHSCOPE_DEFAULT_BASE_URL, QWEN_LOCAL_DEFAULT_BASE_URL, QWEN_DEFAULT_IMAGE_MODEL, type LlmProvider, type RuntimeAiSettings } from './aiSettings';
import { geminiImageClient, openRouterImageClient, qwenImageClient, qwenLocalImageClient, type ImageApiClient } from './imageAdapters';
export type { ImageApiClient, ImageRequestOptions } from './imageAdapters';
import { currentAccountId, sanitizeAccountId } from './accountContext';
import { createChatGptCodexFetch, CHATGPT_CODEX_BASE_URL } from './chatgptCodex';
import { hasChatGptCredential, CHATGPT_PROVIDER_LABEL } from './chatgptOAuth';
import { chatGptImageClient } from './chatgptImage';
import { appendLlmRequestLog, appendLlmResponseLog, getStickyLlmProvider, setStickyLlmProvider, getStickyImageProvider, setStickyImageProvider, estimateImageCostForQuotaUsd, estimateLlmCostForQuotaUsd } from './llmUsage';
import { redactLogObject, redactTextForLog } from './logSanitizer';
import { ApiKeyMissingError, isApiKeyMissingError } from './apiKeyErrors';
import {
  getAccountWeeklyUsage,
  recordDefaultSourceCost,
  DefaultSourceQuotaExceededError,
  isDefaultSourceQuotaExceededError,
  defaultSourceQuotaExceededMessage,
} from './defaultSourceQuota';

type OpenAiCompatibleProvider = Exclude<LlmProvider, 'gemini'>;

interface AccountOpenAiState {
  client: OpenAI | null;
  apiKeyOverride: string | null;
  baseUrlOverride: string | null;
}

// 每個帳號各自快取自己的 OpenAI client / API key 覆寫值，避免使用者 A 變更
// API key 時意外影響到使用者 B 正在進行中或稍後才執行的請求。
const accountStates = new Map<string, AccountOpenAiState>();

function getAccountState(accountId: string, provider: OpenAiCompatibleProvider = 'openai'): AccountOpenAiState {
  const safeAccountId = `${sanitizeAccountId(accountId)}:${provider}`;
  let state = accountStates.get(safeAccountId);
  if (!state) {
    state = { client: null, apiKeyOverride: null, baseUrlOverride: null };
    accountStates.set(safeAccountId, state);
  }
  return state;
}

// 僅供測試使用：強制所有帳號回傳同一顆 stub client。
let testClientOverride: OpenAI | null | undefined;

function extractImageFileName(url: string): string {
  if (!url) return 'unknown-image';
  if (url.startsWith('data:')) return 'inline-image.jpg';
  try {
    const u = new URL(url);
    const raw = u.pathname.split('/').pop() ?? '';
    return raw || 'unknown-image';
  } catch {
    const raw = url.split(/[\\/]/).pop() ?? '';
    return raw || 'unknown-image';
  }
}

function sanitizeMessagesForLog(messages: ChatCompletionMessageParam[]): unknown[] {
  return messages.map((m) => {
    const msg = m as { role?: unknown; content?: unknown };
    const role = typeof msg.role === 'string' ? msg.role : 'unknown';
    if (!Array.isArray(msg.content)) {
      return { role, content: msg.content ?? null };
    }
    const content = msg.content.map((part) => {
      const p = part as { type?: unknown; text?: unknown; image_url?: { url?: string; detail?: unknown } };
      if (p.type === 'text') {
        return { type: 'text', text: typeof p.text === 'string' ? p.text : '' };
      }
      if (p.type === 'image_url') {
        const file = extractImageFileName(p.image_url?.url ?? '');
        return {
          type: 'image_url',
          image_url: { file, detail: p.image_url?.detail ?? 'auto' },
        };
      }
      return { type: typeof p.type === 'string' ? p.type : 'unknown' };
    });
    return { role, content };
  });
}

function summarizeMessagesForRuntimeLog(messages: ChatCompletionMessageParam[]): unknown[] {
  return messages.map((m) => {
    const msg = m as { role?: unknown; content?: unknown };
    const role = typeof msg.role === 'string' ? msg.role : 'unknown';
    if (typeof msg.content === 'string') {
      return { role, content: redactTextForLog(msg.content) };
    }
    if (!Array.isArray(msg.content)) return { role, contentType: typeof msg.content };
    return {
      role,
      content: msg.content.map((part) => {
        const p = part as { type?: unknown; text?: unknown; image_url?: { url?: string; detail?: unknown } };
        if (p.type === 'text') return { type: 'text', text: redactTextForLog(typeof p.text === 'string' ? p.text : '') };
        if (p.type === 'image_url') {
          return {
            type: 'image_url',
            image_url: {
              file: extractImageFileName(p.image_url?.url ?? ''),
              detail: p.image_url?.detail ?? 'auto',
            },
          };
        }
        return { type: typeof p.type === 'string' ? p.type : 'unknown' };
      }),
    };
  });
}

/** 取得目前情境的 pdf_id/run_id（若有），供 log 寫入時附帶 pipeline run 關聯資訊。 */

/**
 * Lazily instantiated OpenAI client. Throws a clear error if the API key is
 * missing so the server can still start (and serve M2 endpoints) when the
 * operator has not configured M3 yet.
 */
export function getOpenAIClient(accountId: string = currentAccountId(), provider: OpenAiCompatibleProvider = 'openai'): OpenAI {
  if (testClientOverride !== undefined) return testClientOverride as OpenAI;

  const state = getAccountState(accountId, provider);
  if (state.client) return state.client;

  if (provider === 'chatgpt') {
    // No API key: every request carries the account's ChatGPT OAuth token, fetched (and refreshed)
    // per request by the codex fetch, so a cached client never holds a stale token.
    if (!hasChatGptCredential(accountId)) {
      throw new ApiKeyMissingError(CHATGPT_PROVIDER_LABEL, '尚未以 ChatGPT 登入，無法使用 ChatGPT 供應商。請到「設定 → AI 設定」按「以 ChatGPT 登入」。');
    }
    state.client = new OpenAI({
      apiKey: 'chatgpt-oauth',
      baseURL: CHATGPT_CODEX_BASE_URL,
      fetch: createChatGptCodexFetch(sanitizeAccountId(accountId)),
      timeout: config.openaiRequestTimeoutMs,
      maxRetries: config.openaiMaxRetries,
    });
    logger.info({ accountId: sanitizeAccountId(accountId), provider }, 'ChatGPT (OAuth) client initialised');
    return state.client;
  }

  const settings = getRuntimeAiSettings(accountId);
  const apiKey = (state.apiKeyOverride ?? providerApiKey(settings, provider) ?? '').trim();
  if (!apiKey) {
    throw new ApiKeyMissingError(providerLabel(provider), `${providerEnvPrefix(provider)}_API_KEY is not set — cannot call ${providerLabel(provider)}. Update settings and retry.`);
  }
  const baseURL = (state.baseUrlOverride ?? providerBaseUrl(settings, provider) ?? '').trim() || undefined;

  const debugFetch: typeof globalThis.fetch = async (url, init) => {
    const resp = await globalThis.fetch(url as Parameters<typeof globalThis.fetch>[0], init);

    // Streaming responses (SSE) MUST pass through untouched. Cloning + draining the
    // body below (`await clone.arrayBuffer()`) reads the entire stream to completion
    // before returning `resp` to the OpenAI SDK, which collapses token-by-token
    // streaming into one burst at the end (defeats `/ask` and animation streaming).
    // For these we only log headers and hand the live stream straight back.
    const contentType = resp.headers.get('content-type') ?? '';
    if (contentType.includes('text/event-stream')) {
      logger.debug(
        redactLogObject({ status: resp.status, url: url.toString(), contentType }),
        'OpenAI streaming response (passthrough, body not buffered)',
      );
      return resp;
    }

    const clone = resp.clone();
    const buf = Buffer.from(await clone.arrayBuffer());

    const respHeaders: Record<string, string> = {};
    resp.headers.forEach((v, k) => { respHeaders[k] = v; });
    logger.debug(
      redactLogObject({
        status: resp.status,
        url: url.toString(),
        headers: respHeaders,
        bytes: buf.byteLength,
        bodyPreview: buf.toString('utf8', 0, Math.min(buf.byteLength, 256)),
      }),
      'OpenAI raw response received',
    );

    // Auto-fix: if server sent brotli without Content-Encoding header, decompress manually.
    // `fetch` already decodes whatever Content-Encoding it understands while leaving the header
    // in place, so a response can say `br` and hand us plain JSON — decompressing that fails on
    // every single call and logged a warning each time. Skip when the body already reads as text.
    const contentEncoding = resp.headers.get('content-encoding') ?? '';
    // Every response that reaches here is JSON (the SSE ones returned above), so `{` or `[` means
    // it is already decoded.
    const alreadyDecoded = buf.byteLength > 0 && (buf[0] === 0x7b || buf[0] === 0x5b);
    if (!alreadyDecoded && (contentEncoding.includes('br') || (!contentEncoding && buf[0] === 0x1b))) {
      try {
        const decompressed = await brotliDecompressAsync(buf);
        logger.debug(
          redactLogObject({ bytes: decompressed.byteLength, bodyPreview: decompressed.toString('utf8', 0, Math.min(decompressed.byteLength, 256)) }),
          'OpenAI brotli response decompressed',
        );
        const fixedHeaders = new Headers(resp.headers);
        fixedHeaders.delete('content-encoding');
        fixedHeaders.delete('content-length');
        return new Response(decompressed, {
          status: resp.status,
          statusText: resp.statusText,
          headers: fixedHeaders,
        });
      } catch (e) {
        logger.warn({ error: e instanceof Error ? e.message : String(e) }, 'OpenAI brotli decompress failed');
      }
    }

    return resp;
  };

  state.client = new OpenAI({
    apiKey,
    baseURL,
    fetch: debugFetch,
    timeout: config.openaiRequestTimeoutMs,
    maxRetries: config.openaiMaxRetries,
  });
  logger.info(
    {
      accountId: sanitizeAccountId(accountId),
      provider,
      model: providerModel(settings, provider),
      baseURL: baseURL ?? '(default)',
      timeoutMs: config.openaiRequestTimeoutMs,
      maxRetries: config.openaiMaxRetries,
      maxPages: config.openaiMaxPages,
    },
    'OpenAI client initialised',
  );
  return state.client;
}

export function setOpenAIApiKeyRuntime(accountId: string, apiKey: string): void {
  const state = getAccountState(accountId, 'openai');
  // Blank = the account dropped its own key: back to the configured (system) key, not "no key".
  state.apiKeyOverride = apiKey.trim() || null;
  state.client = null;
}

export function setOpenAIBaseUrlRuntime(accountId: string, baseUrl: string): void {
  const state = getAccountState(accountId, 'openai');
  state.baseUrlOverride = baseUrl.trim() || null;
  state.client = null;
}

/**
 * Forces the next getOpenAIClient() call for this account/provider to build a fresh client.
 * Unlike 'openai' (which has its own apiKeyOverride/baseUrlOverride setters above that also
 * clear the cache), 'cgu-air' and 'openrouter' read their key/baseURL straight from
 * getRuntimeAiSettings() with no override layer — admin.ts should call this whenever it updates
 * either provider's settings, otherwise an account that already cached a client keeps using the
 * old credentials until the server restarts.
 */
export function invalidateOpenAIClientCache(accountId: string, provider: OpenAiCompatibleProvider): void {
  getAccountState(accountId, provider).client = null;
}

export function setOpenAIClientForTest(client: OpenAI | null): void {
  testClientOverride = client;
}

/**
 * True while a test has injected a stub client (setOpenAIClientForTest). providerAvailability.ts
 * treats that as "this provider is usable" — the stub *is* the provider, so requiring a real API
 * key on top of it would make every route guard reject the very tests that exercise the routes.
 * Always false in production, where nothing ever calls setOpenAIClientForTest.
 */
export function hasTestOpenAIClient(): boolean {
  return testClientOverride != null;
}

function providerApiKey(settings: ReturnType<typeof getRuntimeAiSettings>, provider: OpenAiCompatibleProvider): string {
  if (provider === 'chatgpt') return '';
  if (provider === 'cgu-air') return settings.cguAirApiKey;
  if (provider === 'openrouter') return settings.openrouterApiKey;
  return settings.openaiApiKey;
}

function providerBaseUrl(settings: ReturnType<typeof getRuntimeAiSettings>, provider: OpenAiCompatibleProvider): string {
  if (provider === 'chatgpt') return CHATGPT_CODEX_BASE_URL;
  if (provider === 'cgu-air') return settings.cguAirBaseUrl;
  if (provider === 'openrouter') return settings.openrouterBaseUrl;
  return settings.openaiBaseUrl;
}

function providerModel(settings: ReturnType<typeof getRuntimeAiSettings>, provider: OpenAiCompatibleProvider): string {
  if (provider === 'chatgpt') return settings.chatgptLlmModel;
  if (provider === 'cgu-air') return settings.cguAirLlmModel;
  if (provider === 'openrouter') return settings.openrouterLlmModel;
  return settings.openaiLlmModel;
}

function providerEnvPrefix(provider: OpenAiCompatibleProvider): string {
  if (provider === 'chatgpt') return 'CHATGPT';
  if (provider === 'cgu-air') return 'CGU_AIR';
  if (provider === 'openrouter') return 'OPENROUTER';
  return 'OPENAI';
}

function providerImageModel(
  settings: ReturnType<typeof getRuntimeAiSettings>,
  provider: OpenAiCompatibleProvider,
): string {
  // Non-OpenAI providers need their own image model name. CGU Air falls back to a model it is
  // known to serve; OpenRouter falls back to the OpenAI image model (lets it work out of the box
  // if the provider happens to accept it).
  if (provider === 'cgu-air') return settings.cguAirImageModel.trim() || CGU_AIR_DEFAULT_IMAGE_MODEL;
  if (provider === 'openrouter') return settings.openrouterImageModel.trim() || openRouterDefaultImageModel();
  return settings.openaiImageModel.trim() || config.openaiImageModel;
}

/**
 * OpenRouter's name for the OpenAI image model this app is configured with (`gpt-image-2` →
 * `openai/gpt-image-2`): the same model the prompts were written for, served through OpenRouter's
 * Images API. Already-qualified names are left alone.
 */
export function openRouterDefaultImageModel(openaiModel: string = config.openaiImageModel): string {
  const m = openaiModel.trim() || 'gpt-image-2';
  return m.includes('/') ? m : `openai/${m}`;
}

/** Every service getImageClient can hand back: the OpenAI-compatible ones plus the two adapters. */
export type ImageTargetProvider = OpenAiCompatibleProvider | 'gemini' | 'qwen';

export interface ImageGenerationTarget {
  /** Same `images.generate` / `images.edit` shape whichever service is behind it (see imageAdapters.ts). */
  client: ImageApiClient;
  /** Image model name to send for this account's selected image provider. */
  model: string;
  provider: ImageTargetProvider;
}

/** The SDK client seen through the narrow interface the call sites use. */
function openAiImagesClient(client: OpenAI): ImageApiClient {
  return {
    images: {
      generate: (params, options) => client.images.generate(params, options),
      edit: (params, options) => client.images.edit(params, options),
    },
  };
}

/**
 * Resolve which OpenAI-compatible client + image model to use for image generation.
 *
 * Image generation uses the OpenAI Images API shape (`images.generate` / `images.edit`).
 * Historically every image call hard-coded the default OpenAI client + `config.openaiImageModel`,
 * so an account that selected e.g. CGU Air for its LLM still had its images sent to OpenAI —
 * and failed with a 401 when no valid OpenAI key was configured. This routes images through
 * whichever OpenAI-compatible provider the account picked (so CGU Air for text also means
 * CGU Air for images, using that provider's key/base URL), falling back to OpenAI for
 * providers that don't speak the Images API.
 *
 * Only `openai` and `cgu-air` actually implement the OpenAI Images API shape
 * (`/v1/images/generations` + `/v1/images/edits`). Providers that don't are routed to OpenAI:
 *   - `gemini`: no OpenAI-compatible Images API at all.
 *   - `openrouter`: a pure chat-completions gateway — it has no `/v1/images/*` endpoints (its
 *     image-output models are driven through chat `modalities`, and there is no mask-based edit
 *     endpoint at all), so `images.generate`/`images.edit` 404 there. Without this fallback,
 *     selecting OpenRouter for the LLM silently broke slide generation, regenerate and inpaint.
 *
 * Best-effort: whether the routed provider actually implements the Images API is ultimately up to
 * that provider; if it doesn't, the call will surface that provider's error instead of a
 * misleading OpenAI 401.
 *
 * Uses effectiveLlmProvider (sticky-aware) rather than the raw account setting, so once a run has
 * failed over its LLM/TTS calls to a secondary provider (see setStickyLlmProvider), image calls
 * resolved afterward automatically follow — and, symmetrically, if image generation is the first
 * thing to hit a permanent error in a run, resolveImageProviderFailover below can trigger the same
 * sticky failover for the LLM/TTS calls that come after it.
 */
export function getImageClient(accountId: string = currentAccountId()): ImageGenerationTarget {
  const settings = getRuntimeAiSettings(accountId);
  // A run whose images already failed over automatically (failOverImageTarget) stays there.
  const sticky = getStickyImageProvider();
  const target = sticky ? imageTargetFor(sticky, settings, accountId) : resolveImageTarget(settings, accountId);
  return withImageQuota(target, accountId, settings);
}

function resolveImageTarget(
  settings: RuntimeAiSettings,
  accountId: string,
  selected: LlmProvider = effectiveLlmProvider(settings),
): ImageGenerationTarget {
  // An explicit image provider (settings page "圖片供應商") pins images to that service; it does
  // not follow the LLM provider or its sticky failover (see failOverImageTarget).
  if (settings.imageProvider) return imageTargetFor(settings.imageProvider, settings, accountId);
  // CGU Air no longer serves gpt-image: images that would follow the LLM there go to the
  // configured (or first usable) substitute instead — see resolveCguAirImageFallback.
  if (selected === 'cgu-air') {
    const substitute = resolveCguAirImageFallback(settings, (p) => accountHasOwnProviderKey(accountId, p));
    if (substitute) return imageTargetFor(substitute, settings, accountId);
  }
  const provider: OpenAiCompatibleProvider = selected === 'openai' || selected === 'cgu-air' ? selected : 'openai';
  // Gemini / OpenRouter text has always drawn with OpenAI. With no OpenAI key anywhere that cannot
  // work, so draw with OpenRouter (it serves the same openai/gpt-image-2) when it has a key.
  // 2026-11-12: CGU Air was down, the run's LLM failed over to the system OpenRouter key, and the
  // images that followed it were sent to OpenAI — ApiKeyMissingError, and the upload (qaRqxrGaaF)
  // failed right after its outline had been written.
  if (provider === 'openai' && selected !== 'openai' && !settings.openaiApiKey.trim() && settings.openrouterApiKey.trim()) {
    return imageTargetFor('openrouter', settings, accountId);
  }
  return {
    client: openAiImagesClient(getOpenAIClient(accountId, provider)),
    model: providerImageModel(settings, provider),
    provider,
  };
}

/**
 * The image provider to use instead of CGU Air, or null to keep CGU Air.
 *
 * An explicit CGU_AIR_IMAGE_FALLBACK wins (its missing key then surfaces as that provider's
 * ApiKeyMissingError, which names what to fix). Automatic picks the first of
 * CGU_AIR_IMAGE_FALLBACK_AUTO_ORDER with a key — OpenRouter first because it serves the very model
 * (openai/gpt-image-2) the prompts are tuned for — and keeps CGU Air when none has one, i.e. exactly
 * the old behaviour for accounts that only ever configured CGU Air.
 */
export function resolveCguAirImageFallback(
  settings: Pick<RuntimeAiSettings, 'cguAirImageFallback' | 'openrouterApiKey' | 'openaiApiKey' | 'geminiApiKey'>,
  ownsKey: (provider: ImageProvider) => boolean = () => true,
): ImageProvider | null {
  const choice = settings.cguAirImageFallback;
  if (choice === 'cgu-air') return null;
  if (choice) return choice;
  const hasKey: Record<string, string> = {
    openrouter: settings.openrouterApiKey,
    openai: settings.openaiApiKey,
    gemini: settings.geminiApiKey,
  };
  const usable = CGU_AIR_IMAGE_FALLBACK_AUTO_ORDER.filter((p) => (hasKey[p] ?? '').trim());
  // The account's own keys first; only then a server default — in practice the system OpenRouter
  // key, which counts against the account's shared weekly quota (see meteredDefaultSourceImages).
  return usable.find((p) => ownsKey(p)) ?? usable[0] ?? null;
}

/**
 * Wraps an image client that runs on a *system* key with the shared weekly quota — the same budget
 * LLM and TTS use on system keys (defaultSourceQuota.ts): refuses up front once the week is spent,
 * and charges each image afterwards. The charge is the cost the service reports when it reports one
 * (OpenRouter's `usage.cost`), else estimateImageCostForQuotaUsd. Failed calls are not charged.
 *
 * Before this, images were the one kind of system-key use the quota never saw — and the costliest.
 */
export function meteredDefaultSourceImages(client: ImageApiClient, accountId: string): ImageApiClient {
  const guard = () => {
    const usage = getAccountWeeklyUsage(accountId);
    if (usage.remainingUsd <= 0) throw new DefaultSourceQuotaExceededError(defaultSourceQuotaExceededMessage(usage));
  };
  const charge = (res: ImagesResponse, params: { quality?: string | null; size?: string | null; n?: number | null }) => {
    const reported = Number((res.usage as { cost?: unknown } | undefined)?.cost);
    const images = Math.max(1, res.data?.length ?? params.n ?? 1);
    recordDefaultSourceCost(
      accountId,
      Number.isFinite(reported) && reported > 0 ? reported : images * estimateImageCostForQuotaUsd(params),
    );
    return res;
  };
  return {
    images: {
      generate: async (params, options) => { guard(); return charge(await client.images.generate(params, options), params); },
      edit: async (params, options) => { guard(); return charge(await client.images.edit(params, options), params); },
    },
  };
}

/**
 * Whether image calls to `provider` run on a system key for this account (and so count against the
 * shared quota). A local Qwen-Image service has no key and costs nothing to the operator's budget.
 */
function imagesUseSystemKey(accountId: string, provider: ImageTargetProvider, settings: RuntimeAiSettings): boolean {
  if (provider === 'qwen' && settings.qwenImageBackend !== 'dashscope') return false;
  return !accountHasOwnProviderKey(accountId, provider);
}

/** `target` with its client metered when it runs on a system key. */
function withImageQuota(target: ImageGenerationTarget, accountId: string, settings: RuntimeAiSettings): ImageGenerationTarget {
  if (!imagesUseSystemKey(accountId, target.provider, settings)) return target;
  return { ...target, client: meteredDefaultSourceImages(target.client, accountId) };
}

/** The client + model for one explicitly chosen image provider. */
function imageTargetFor(provider: ImageProvider, settings: RuntimeAiSettings, accountId: string): ImageGenerationTarget {
  if (provider === 'gemini') {
    const apiKey = settings.geminiApiKey.trim();
    if (!apiKey) throw new ApiKeyMissingError('Gemini', 'GEMINI_API_KEY is not set — cannot generate images with Gemini. Update settings and retry.');
    return {
      client: geminiImageClient({ apiKey, timeoutMs: config.openaiRequestTimeoutMs }),
      model: settings.geminiImageModel.trim() || GEMINI_DEFAULT_IMAGE_MODEL,
      provider: 'gemini',
    };
  }
  if (provider === 'qwen') {
    const apiKey = settings.qwenApiKey.trim();
    const model = settings.qwenImageModel.trim() || QWEN_DEFAULT_IMAGE_MODEL;
    if (settings.qwenImageBackend === 'dashscope') {
      if (!apiKey) throw new ApiKeyMissingError('Qwen', 'QWEN_API_KEY is not set — cannot generate images with Qwen on DashScope. Update settings and retry.');
      return {
        client: qwenImageClient({ apiKey, baseUrl: settings.qwenBaseUrl.trim() || QWEN_DASHSCOPE_DEFAULT_BASE_URL, timeoutMs: config.openaiRequestTimeoutMs }),
        model,
        provider: 'qwen',
      };
    }
    // Local / remote Qwen-Image-2.1 service: no key needed unless the service was started with --token.
    return {
      client: qwenLocalImageClient({ baseUrl: settings.qwenBaseUrl.trim() || QWEN_LOCAL_DEFAULT_BASE_URL, token: apiKey || undefined, timeoutMs: config.qwenLocalImageTimeoutMs }),
      model,
      provider: 'qwen',
    };
  }
  if (provider === 'chatgpt') {
    if (!hasChatGptCredential(accountId)) {
      throw new ApiKeyMissingError(CHATGPT_PROVIDER_LABEL, '尚未以 ChatGPT 登入，無法用 ChatGPT 方案產生圖片。請到「設定 → AI 設定」按「以 ChatGPT 登入」。');
    }
    return {
      client: chatGptImageClient({ accountId, timeoutMs: config.openaiRequestTimeoutMs }),
      // The chat model that drives the image_generation tool (chatgptImage.ts), not an image model.
      model: settings.chatgptLlmModel.trim() || CHATGPT_DEFAULT_LLM_MODEL,
      provider: 'chatgpt',
    };
  }
  if (provider === 'openrouter') {
    const apiKey = settings.openrouterApiKey.trim();
    if (!apiKey) throw new ApiKeyMissingError('OpenRouter', 'OPENROUTER_API_KEY is not set — cannot generate images with OpenRouter. Update settings and retry.');
    const client = openRouterImageClient({ apiKey, baseUrl: settings.openrouterBaseUrl, timeoutMs: config.openaiRequestTimeoutMs });
    return {
      client,
      model: providerImageModel(settings, 'openrouter'),
      provider: 'openrouter',
    };
  }
  return { client: openAiImagesClient(getOpenAIClient(accountId, 'openai')), model: providerImageModel(settings, 'openai'), provider: 'openai' };
}

export function providerLabel(provider: ImageTargetProvider): string {
  if (provider === 'chatgpt') return CHATGPT_PROVIDER_LABEL;
  if (provider === 'cgu-air') return 'CGU Air';
  if (provider === 'openrouter') return 'OpenRouter';
  if (provider === 'gemini') return 'Gemini';
  if (provider === 'qwen') return 'Qwen';
  return 'OpenAI';
}

/**
 * Human-readable name of the LLM provider the current account's chat calls actually use
 * (the sticky failover choice when a run has failed over, otherwise the configured primary).
 * For error messages shown to users: "額度已用盡" without naming *which* provider ran out reads
 * as "OpenAI is broken" to someone who just switched providers — being told the provider by
 * name is what makes the message actionable.
 */
export function currentLlmProviderLabel(): string {
  const provider = effectiveLlmProvider(getRuntimeAiSettings());
  return provider === 'gemini' ? 'Gemini' : providerLabel(provider);
}

// 目前帳號設定的 LLM provider（gemini 不支援 OpenAI 相容音訊轉錄，退回 openai）。
// 供語音轉文字選用與 chat 相同的 OpenAI 相容端點（例如 cgu-air），這樣只設了該 provider 的
// 金鑰也能用 Whisper STT。
export function resolveTranscriptionProvider(accountId: string = currentAccountId()): OpenAiCompatibleProvider {
  const selected = getRuntimeAiSettings(accountId).llmProvider;
  // Neither Gemini nor a ChatGPT sign-in serves the OpenAI audio API.
  return selected === 'gemini' || selected === 'chatgpt' ? 'openai' : selected;
}

export async function transcribeAudioBuffer(
  audio: Buffer,
  filename: string,
  mimeType: string,
  provider: OpenAiCompatibleProvider = 'openai',
): Promise<string> {
  const client = getOpenAIClient(currentAccountId(), provider);
  const file = await toFile(audio, filename, { type: mimeType });
  const startedAt = Date.now();
  const transcription = await client.audio.transcriptions.create({
    file,
    model: 'whisper-1',
  });
  logger.info(
    { filename, mimeType, bytes: audio.length, latencyMs: Date.now() - startedAt },
    'OpenAI audio transcription completed',
  );
  return transcription.text.trim();
}

export interface TranscribedWordTimestamp {
  word: string;
  start: number;
  end: number;
}

/**
 * Transcribes audio with Whisper's per-word timestamps (`response_format: 'verbose_json'`,
 * `timestamp_granularities: ['word']`), used by the "Whisper 精準對齊" subtitle sync mode to
 * ground each sentence's playback time in what was actually spoken instead of a character-count
 * estimate. Costs more latency than the plain-text transcription above (word timestamps aren't
 * free), so this is only called when that mode is explicitly enabled.
 */
export async function transcribeAudioBufferWithWordTimestamps(
  audio: Buffer,
  filename: string,
  mimeType: string,
  provider: OpenAiCompatibleProvider = 'openai',
): Promise<TranscribedWordTimestamp[]> {
  const client = getOpenAIClient(currentAccountId(), provider);
  const file = await toFile(audio, filename, { type: mimeType });
  const startedAt = Date.now();
  const transcription = await client.audio.transcriptions.create({
    file,
    model: 'whisper-1',
    response_format: 'verbose_json',
    timestamp_granularities: ['word'],
  });
  const words = transcription.words ?? [];
  logger.info(
    { filename, mimeType, bytes: audio.length, words: words.length, latencyMs: Date.now() - startedAt },
    'OpenAI audio transcription (word timestamps) completed',
  );
  return words.map((w) => ({ word: w.word, start: w.start, end: w.end }));
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  /** What the service itself says the call cost, in USD — OpenRouter reports it as `usage.cost`. */
  cost_usd?: number;
}

/**
 * The USD cost a response reports for itself (OpenRouter's `usage.cost`, in both plain and
 * streamed responses), or undefined when there is none. Only a positive finite number counts.
 */
export function reportedUsageCostUsd(usage: unknown): number | undefined {
  const cost = Number((usage as { cost?: unknown } | null | undefined)?.cost);
  return Number.isFinite(cost) && cost > 0 ? cost : undefined;
}

/** TokenUsage from an OpenAI-compatible `usage` object, keeping a reported cost when present. */
function tokenUsageOf(usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null | undefined): TokenUsage {
  const cost = reportedUsageCostUsd(usage);
  return {
    prompt_tokens: usage?.prompt_tokens ?? 0,
    completion_tokens: usage?.completion_tokens ?? 0,
    total_tokens: usage?.total_tokens ?? 0,
    ...(cost !== undefined ? { cost_usd: cost } : {}),
  };
}

export interface ChatJSONResult<T> {
  data: T;
  usage: TokenUsage;
  latencyMs: number;
  rawContent: string;
}

export interface ChatJSONParams<T> {
  model?: string;
  messages: ChatCompletionMessageParam[];
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** Enforce a sensible cap; defaults to 800 which is plenty for a ~150-char script. */
  maxTokens?: number;
  temperature?: number;
  /** Optional label for logs to locate slow / failing calls. */
  label?: string;
  /** Read-only tools to offer the model (function-calling). Requires `toolContext`. */
  tools?: AiTool[];
  /** Called when a tool returns something for the user to act on (see AiToolProposal). */
  onToolResult?: (result: { name: string; proposal: AiToolProposal }) => void;
  /**
   * Called just before each tool runs, so a caller can report progress.
   *
   * Image proposals take ten seconds or more; without this the UI has nothing to show between the
   * question and the answer, and the panel looks stuck.
   */
  onToolCall?: (call: { name: string; args: Record<string, unknown> }) => void;
  /** Account/deck scope for tool execution (see aiTools.ts). */
  toolContext?: AiToolContext;
}

/**
 * The GPT-5 family and the o-series reasoning models, which take `max_completion_tokens` instead
 * of `max_tokens` and reject `temperature` outright.
 *
 * Matched by family rather than by exact version: this used to read `startsWith('gpt-5.5')`, so
 * the day an account moved to `gpt-5.6` every LLM call in the app failed with
 * `Unsupported parameter: 'max_tokens' is not supported with this model` — a 400 on a request
 * that never had a chance of succeeding. A provider prefix (`openai/gpt-5…`, as OpenRouter names
 * them) is stripped first so routed models are recognised too.
 */
function isNewGenerationOpenAiModel(model: string): boolean {
  const normalized = model.trim().toLowerCase().replace(/^[a-z0-9_-]+\//, '');
  return /^gpt-[5-9]/.test(normalized) || /^o[1-9]($|[-.])/.test(normalized);
}

/**
 * What this model was *observed* to accept, when that differs from the guess above.
 *
 * The list of families will go out of date again — this bug is what that looks like — so the
 * first request that gets a 400 naming the parameter teaches the right shape, and the retry
 * succeeds. Cached per model so the cost is one extra call per process, not per request.
 */
const LEARNED_PARAM_SHAPE = new Map<string, Partial<ChatParamShape>>();

export interface ChatParamShape {
  /** `max_completion_tokens` (true) or `max_tokens` (false). */
  maxCompletionTokens: boolean;
  /** Whether `temperature` may be sent at all. */
  temperature: boolean;
}

export function chatParamShape(model: string): ChatParamShape {
  const isNewGeneration = isNewGenerationOpenAiModel(model);
  return {
    maxCompletionTokens: isNewGeneration,
    temperature: !isNewGeneration,
    ...LEARNED_PARAM_SHAPE.get(model.trim().toLowerCase()),
  };
}

/**
 * Read a 400 that rejects one of these two parameters and remember the opposite shape.
 *
 * Returns true when something was learned — i.e. when retrying the same request is worth it.
 * Anything else (a real bad request, a rate limit, a network error) returns false and propagates.
 */
export function learnChatParamShape(model: string, err: unknown): boolean {
  const apiErr = err instanceof APIError ? err : null;
  if (!apiErr || apiErr.status !== 400) return false;
  const param = (apiErr as { param?: unknown }).param;
  const key = model.trim().toLowerCase();
  const known = LEARNED_PARAM_SHAPE.get(key) ?? {};
  if (param === 'max_tokens' && known.maxCompletionTokens !== true) {
    LEARNED_PARAM_SHAPE.set(key, { ...known, maxCompletionTokens: true });
    return true;
  }
  if (param === 'max_completion_tokens' && known.maxCompletionTokens !== false) {
    LEARNED_PARAM_SHAPE.set(key, { ...known, maxCompletionTokens: false });
    return true;
  }
  if (param === 'temperature' && known.temperature !== false) {
    LEARNED_PARAM_SHAPE.set(key, { ...known, temperature: false });
    return true;
  }
  return false;
}

/** Test seam: the learned shapes are process-global, so a test that teaches one has to undo it. */
export function resetLearnedChatParamShapes(): void {
  LEARNED_PARAM_SHAPE.clear();
}

function isRetryable(err: unknown): boolean {
  if (err instanceof APIError) {
    if (err.status === 429) return true;
    if (err.status !== undefined && err.status >= 500 && err.status < 600) return true;
  }
  return false;
}

const PERMANENT_PROVIDER_ERROR_PATTERN = /HTTP\s*40[13]\b|quota|insufficient.?quota|billing/i;

/**
 * Distinguishes errors that mean "this provider won't work again for the rest of this run" (bad/
 * missing key, suspended account, spending cap hit, this account's shared default-source weekly
 * quota exhausted) from transient ones (429 rate limit, 5xx — already retried by the SDK /
 * logged by isRetryable). Used by callChatJSON/streamChatText to decide whether to fail over to
 * the account's configured secondary provider instead of just surfacing the error. Gemini errors
 * (gemini.ts) are plain `Error`s with an `HTTP <status>` message rather than APIError, hence the
 * message-pattern fallback below.
 *
 * Exported for unit testing only; call sites within this file use it directly.
 */
export function isPermanentProviderError(err: unknown): boolean {
  if (isApiKeyMissingError(err)) return true;
  if (isDefaultSourceQuotaExceededError(err)) return true;
  if (err instanceof APIError) {
    if (err.status === 401 || err.status === 403) return true;
    // Quota/billing exhaustion is reported under a wide range of statuses depending on the
    // provider/gateway (429 "insufficient_quota", 400 "Billing hard limit has been reached", …) —
    // rather than gate this on a specific status, check the structured code/type plus the message
    // for every status once 401/403 are already handled above.
    const code = typeof err.code === 'string' ? err.code : '';
    const errType = typeof (err as { type?: unknown }).type === 'string' ? String((err as { type?: unknown }).type) : '';
    return /quota|insufficient|billing/i.test(code)
      || /quota|insufficient|billing/i.test(errType)
      || PERMANENT_PROVIDER_ERROR_PATTERN.test(err.message ?? '');
  }
  return err instanceof Error && PERMANENT_PROVIDER_ERROR_PATTERN.test(err.message);
}

/**
 * Errors that mean "this provider is not answering right now" (as opposed to "this request is
 * wrong"): 5xx and 429 left over after the SDK's own retries, connection failures and timeouts,
 * and a model the provider no longer serves. 2026-11-12: CGU Air's gateway answered every model
 * with `503 Service Unavailable` and the prompt outline chat just stopped, although the system
 * OpenRouter key was there to take over. A cancelled request (the caller aborted) is not one.
 *
 * Exported for unit testing only.
 */
export function isProviderUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  if (err instanceof APIUserAbortError || name === 'AbortError') return false;
  if (err instanceof APIError) {
    const status = err.status;
    if (status === undefined) return true; // APIConnectionError / APIConnectionTimeoutError
    if (status === 429 || (status >= 500 && status < 600)) return true;
    if (status === 404 && /model/i.test(err.message ?? '')) return true;
    return false;
  }
  const message = err instanceof Error ? err.message : '';
  return /HTTP\s*(?:429|5\d\d)\b|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|socket hang up|timed? ?out/i.test(message);
}

/**
 * Whether a failed LLM call should be retried with the next provider in the failover chain: any
 * error the provider itself returned (2026-11-13: fail over after every provider failure, not only
 * bad keys and outages — a 400/404 from one gateway says nothing about the next), plus connection
 * failures. Not a cancel, and not our own output validation (that is not the provider failing).
 */
export function shouldFailOverLlm(err: unknown): boolean {
  if (err instanceof APIUserAbortError) return false;
  if (err instanceof APIError) return true;
  return isPermanentProviderError(err) || isProviderUnavailableError(err);
}

/**
 * The last resort after the selected provider and the configured secondary: OpenRouter, which the
 * system provides by default under the shared weekly quota (assertDefaultSourceQuotaAvailable
 * meters it; when the quota is spent the call fails with DEFAULT_SOURCE_QUOTA_EXCEEDED). Other
 * providers are never picked automatically — only the ones the account chose. This is what lets an
 * account that never set a secondary provider keep working when its provider goes down.
 */
export const LLM_AUTO_FALLBACK_PROVIDER: LlmProvider = 'openrouter';

/** How long a provider that just failed is tried last instead of first (per account). */
const LLM_PROVIDER_COOLDOWN_MS = 2 * 60 * 1000;
const llmProviderCooldown = new Map<string, number>();

function markLlmProviderFailed(accountId: string, provider: LlmProvider): void {
  llmProviderCooldown.set(`${accountId}:${provider}`, Date.now() + LLM_PROVIDER_COOLDOWN_MS);
}

function isLlmProviderCoolingDown(accountId: string, provider: LlmProvider): boolean {
  const until = llmProviderCooldown.get(`${accountId}:${provider}`);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  llmProviderCooldown.delete(`${accountId}:${provider}`);
  return false;
}

/** Test seam: forget which providers recently failed. */
export function resetLlmProviderCooldownForTest(): void {
  llmProviderCooldown.clear();
}

function llmProviderHasKey(settings: RuntimeAiSettings, provider: LlmProvider): boolean {
  if (provider === 'gemini') return settings.geminiApiKey.trim().length > 0;
  return providerApiKey(settings, provider).trim().length > 0;
}

/**
 * The providers an LLM call tries, in order: `first` (the run's sticky choice or the selected
 * provider), the configured secondary, then LLM_AUTO_FALLBACK_PROVIDER (OpenRouter) when it has a
 * key. A provider that failed within the last two minutes moves to the back, so while CGU Air is
 * down each request does not wait for it to fail again before reaching the one that works. With a
 * test stub client injected only `first` and the secondary are tried — the stub stands for every
 * provider, so an automatic chain would just call it again.
 *
 * Exported for unit testing only.
 */
export function llmFailoverChain(
  settings: RuntimeAiSettings,
  first: LlmProvider,
  accountId: string = currentAccountId(),
): LlmProvider[] {
  const chain: LlmProvider[] = [first];
  const add = (p: LlmProvider | '' | undefined) => {
    if (p && !chain.includes(p)) chain.push(p);
  };
  add(settings.secondaryLlmProvider);
  if (!hasTestOpenAIClient() && llmProviderHasKey(settings, LLM_AUTO_FALLBACK_PROVIDER)) {
    add(LLM_AUTO_FALLBACK_PROVIDER);
  }
  const ready = chain.filter((p) => !isLlmProviderCoolingDown(accountId, p));
  const cooling = chain.filter((p) => isLlmProviderCoolingDown(accountId, p));
  return [...ready, ...cooling];
}

/**
 * Runs `attempt` with each provider of llmFailoverChain until one succeeds. A provider is left
 * for the next only on shouldFailOverLlm errors (and when `canFailOver` still allows it, e.g. a
 * stream that has not emitted anything yet); the provider that works becomes the run's sticky
 * choice. If every provider fails, the error lists each attempt so the user can see the fallback
 * really happened.
 */
async function withLlmFailover<R>(
  label: string | undefined,
  attempt: (provider: LlmProvider, isFallback: boolean) => Promise<R>,
  canFailOver: () => boolean = () => true,
): Promise<R> {
  const runtime = getRuntimeAiSettings();
  const accountId = currentAccountId();
  const first = effectiveLlmProvider(runtime);
  const chain = llmFailoverChain(runtime, first, accountId);
  const failures: Array<{ provider: LlmProvider; err: unknown }> = [];
  for (let i = 0; i < chain.length; i += 1) {
    const provider = chain[i]!;
    try {
      const result = await attempt(provider, i > 0);
      // Also when the cooldown put another provider first: once it answered, later calls of this
      // run (the next page's script) should not wait on the failing one again.
      if (provider !== first) setStickyLlmProvider(provider);
      return result;
    } catch (err) {
      const next = chain[i + 1];
      if (!shouldFailOverLlm(err) || !canFailOver()) {
        if (failures.length === 0) throw err;
        failures.push({ provider, err });
        throw describeFailoverChainExhausted(failures);
      }
      markLlmProviderFailed(accountId, provider);
      failures.push({ provider, err });
      if (!next) break;
      logger.warn(
        { label, from: provider, to: next, err: errorMessageOf(err) },
        'LLM provider failed — failing over to the next provider for the rest of this run',
      );
    }
  }
  if (failures.length === 1) throw failures[0]!.err;
  throw describeFailoverChainExhausted(failures);
}

export function describeFailoverChainExhausted(failures: ReadonlyArray<{ provider: string; err: unknown }>): Error {
  if (failures.length === 2) {
    return describeFailoverExhausted(failures[0]!.provider, failures[0]!.err, failures[1]!.provider, failures[1]!.err);
  }
  const [first, ...rest] = failures;
  return new Error(
    `主要供應商（${first!.provider}）失敗：${errorMessageOf(first!.err)}；已依序自動切換至 ${rest
      .map((f) => `${f.provider}（${errorMessageOf(f.err)}）`)
      .join('、')}，但都失敗了`,
  );
}

/**
 * Which LLM provider a call should actually use: the run's sticky failover choice if this run
 * already failed over (see setStickyLlmProvider), otherwise the account's configured primary.
 */
function effectiveLlmProvider(runtime: RuntimeAiSettings): LlmProvider {
  return getStickyLlmProvider() ?? runtime.llmProvider;
}

/**
 * Whether a failed image call should move to another provider: every failure except a cancel. A
 * student who left the default OpenAI provider with a CGU Air key (or an MCP URL) in the OpenAI box
 * got `401 Incorrect API key` and the whole deck failed (2026-11-13: M99utPJbLn, JKJlqSzKF5 and a
 * dozen more), and an OpenAI account out of credits answers `429 You have no credits remaining`,
 * which no amount of waiting fixes — while the system OpenRouter key was there all along.
 */
export function shouldFailOverImage(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown };
  if (err instanceof APIUserAbortError || e.name === 'AbortError' || e.code === 'CANCELLED') return false;
  return true;
}

/**
 * The image target to retry with after `failed` (the providers already tried) and `err`, or null
 * when there is nothing left — the caller then propagates the error. Image generation has its own
 * retry loop per call site for transient errors; callers reach for this once that loop gives up.
 *
 * In order: the account's secondary LLM provider, as images follow it (not when an image provider
 * is pinned; becomes the run's sticky LLM choice too, as before), then the first of
 * CGU_AIR_IMAGE_FALLBACK_AUTO_ORDER with a key that has not been tried — the account's own keys
 * first, then a system key metered by the shared weekly quota. That one becomes the run's sticky
 * image provider, so later pages do not wait on the failing one again.
 */
export function failOverImageTarget(
  accountId: string,
  err: unknown,
  failed: readonly ImageTargetProvider[],
): ImageGenerationTarget | null {
  if (!shouldFailOverImage(err)) return null;
  const settings = getRuntimeAiSettings(accountId);
  const secondary = settings.secondaryLlmProvider;
  if (!settings.imageProvider && secondary && secondary !== effectiveLlmProvider(settings) && getStickyLlmProvider() !== secondary) {
    try {
      const target = resolveImageTarget(settings, accountId, secondary);
      if (!failed.includes(target.provider)) {
        setStickyLlmProvider(secondary);
        return withImageQuota(target, accountId, settings);
      }
    } catch {
      // The secondary cannot draw (no key) — fall through to the automatic substitutes.
    }
  }
  if (hasTestOpenAIClient()) return null;
  const hasKey: Record<string, string> = {
    openrouter: settings.openrouterApiKey,
    openai: settings.openaiApiKey,
    gemini: settings.geminiApiKey,
  };
  const usable = CGU_AIR_IMAGE_FALLBACK_AUTO_ORDER.filter((p) => !failed.includes(p) && (hasKey[p] ?? '').trim());
  const next = usable.find((p) => accountHasOwnProviderKey(accountId, p)) ?? usable[0];
  if (!next) return null;
  setStickyImageProvider(next);
  return withImageQuota(imageTargetFor(next, settings, accountId), accountId, settings);
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * When a failover retry with the secondary provider *also* fails, surfacing just that second
 * error (as the naive "retry once and propagate whatever it throws" flow would) makes it
 * impossible for a user reading error_message to tell failover was even attempted — from the UI
 * it looks identical to "failover never triggered", which was reported as "I set a secondary
 * source and it still doesn't work" even when the secondary genuinely was tried and genuinely
 * also failed (e.g. the account's own key for it has separately hit a billing cap). Call this
 * instead of throwing/returning the raw secondary error so both attempts are visible.
 */
export function describeFailoverExhausted(
  primaryProvider: string,
  primaryErr: unknown,
  secondaryProvider: string,
  secondaryErr: unknown,
): Error {
  return new Error(
    `主要供應商（${primaryProvider}）失敗：${errorMessageOf(primaryErr)}；已自動切換至次要供應商（${secondaryProvider}），但也失敗：${errorMessageOf(secondaryErr)}`,
  );
}

/**
 * Throws if this call would use the shared server-wide default key for `provider` (i.e. the
 * account never configured its own — see aiSettings.ts's accountHasOwnProviderKey) AND this
 * account has already spent its weekly default-source quota. Accounts with their own key for
 * `provider` are never gated. Called per attempted provider (including a failover retry with the
 * secondary provider), so an account whose secondary provider uses its own key still gets through
 * even after its shared-source quota is exhausted on the primary.
 */
function assertDefaultSourceQuotaAvailable(accountId: string, provider: LlmProvider): void {
  if (accountHasOwnProviderKey(accountId, provider)) return;
  const usage = getAccountWeeklyUsage(accountId);
  if (usage.remainingUsd <= 0) {
    throw new DefaultSourceQuotaExceededError(defaultSourceQuotaExceededMessage(usage));
  }
}

/**
 * Records this call's cost against the account's weekly quota, only when it actually used the
 * shared default key for `provider` (own-key usage is never metered). The cost the service reported
 * (OpenRouter's `usage.cost`) wins over the token estimate: models missing from the price table
 * are estimated at a flagship-class fallback rate, which charged OpenRouter `openai/gpt-5.6-luna`
 * ($0.20/$1.20 per 1M) about seven times what it cost (2026-11-12, deck BGwrwes5_N).
 *
 * Exported for unit testing only.
 */
export function defaultSourceLlmCostUsd(model: string, usage: TokenUsage): number {
  return usage.cost_usd !== undefined && usage.cost_usd > 0 ? usage.cost_usd : estimateLlmCostForQuotaUsd(model, usage);
}

function recordDefaultSourceLlmUsage(accountId: string, provider: LlmProvider, model: string, usage: TokenUsage): void {
  if (accountHasOwnProviderKey(accountId, provider)) return;
  recordDefaultSourceCost(accountId, defaultSourceLlmCostUsd(model, usage));
}

// ── AI tool-calling (function-calling) support ──────────────────────────────────
// See docs/mcp-tools-in-ai-design.md. When a call site passes read-only tools and
// the feature flag is on (OpenAI-compatible providers only), the model may call
// tools to fetch more presentation context before answering.

const MAX_TOOL_ROUNDS = 5;

/**
 * A `role:'tool'` message can only carry text, so when a tool returns images we
 * attach them as a follow-up vision `user` message the model can actually see.
 */
function appendToolImages(messages: ChatCompletionMessageParam[], images: string[] | undefined): void {
  if (!images || images.length === 0) return;
  messages.push({
    role: 'user',
    content: [
      { type: 'text', text: '（以下為上一個工具附上的頁面圖片，請直接依圖片內容作答。）' },
      ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
    ],
  });
}

interface ResolvedToolset {
  aiTools: AiTool[];
  openAiTools: ReturnType<typeof toOpenAiTools>;
  toolContext: AiToolContext;
}


/**
 * Whether a provider error is the "tools and reasoning cannot be combined" refusal.
 *
 * Matched on the message because the providers that send it use different status codes and no
 * machine-readable code — and the alternative, dropping tools silently, is what hid this for as
 * long as it was hidden.
 */
export function mentionsReasoningEffort(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /reasoning_effort/i.test(message) && /tool/i.test(message);
}

/** Decide whether tools should be offered for this call (flag on, provider ok, tools given). */
function resolveToolset(
  provider: LlmProvider,
  tools: AiTool[] | undefined,
  toolContext: AiToolContext | undefined,
  label?: string,
): ResolvedToolset | null {
  if (!tools || tools.length === 0) return null;
  if (!config.aiMcpToolsEnabled) return null;
  if (!toolContext) return null;
  if (provider === 'gemini') {
    // Phase 1 supports OpenAI-compatible providers only; degrade gracefully.
    logger.debug({ label }, 'AI tools requested but provider is gemini — skipping tools (Phase 1)');
    return null;
  }
  return { aiTools: tools, openAiTools: toOpenAiTools(tools), toolContext };
}

/**
 * Runs non-streaming tool-calling rounds, mutating `messages` in place (appending
 * the assistant tool_call turns and each tool result). Returns the final completion
 * whose message no longer requests tools (the model's actual answer). `createOnce`
 * performs a single chat.completions.create with the given tool_choice.
 */
async function runToolRounds(opts: {
  messages: ChatCompletionMessageParam[];
  toolset: ResolvedToolset;
  label?: string;
  onToolResult?: (result: { name: string; proposal: AiToolProposal }) => void;
  onToolCall?: (call: { name: string; args: Record<string, unknown> }) => void;
  createOnce: (toolChoice: 'auto' | 'none') => Promise<ChatCompletion>;
}): Promise<ChatCompletion> {
  for (let round = 1; round <= MAX_TOOL_ROUNDS; round++) {
    const completion = await opts.createOnce(round < MAX_TOOL_ROUNDS ? 'auto' : 'none');
    const msg = completion.choices[0]?.message;
    const toolCalls = msg?.tool_calls ?? [];
    if (!toolCalls.length) return completion;
    opts.messages.push({ role: 'assistant', content: msg?.content ?? '', tool_calls: toolCalls });
    for (const tc of toolCalls) {
      if (tc.type !== 'function') continue;
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>; } catch { args = {}; }
      opts.onToolCall?.({ name: tc.function.name, args });
      const result = await executeAiTool(opts.toolset.aiTools, tc.function.name, args, opts.toolset.toolContext);
      logger.debug({ label: opts.label, tool: tc.function.name, round, images: result.images?.length ?? 0 }, 'AI tool executed');
      // A proposal is the tool's output for the *user*; the model only gets `text`. Non-streaming
      // callers collect these and return them with the answer.
      if (result.proposal) opts.onToolResult?.({ name: tc.function.name, proposal: result.proposal });
      opts.messages.push({ role: 'tool', tool_call_id: tc.id, content: result.text });
      appendToolImages(opts.messages, result.images);
    }
  }
  return opts.createOnce('none');
}

/**
 * Call Chat Completions with `response_format=json_object` and validate the
 * returned JSON against `schema`. Performs one manual retry on schema-
 * validation failures (separate from the SDK's transport-level retries).
 *
 * Fails over to the account's configured secondary LLM provider (if any) when the primary
 * provider fails permanently (see isPermanentProviderError) — e.g. a suspended key or a
 * quota/billing cap hit mid-run — and keeps using it for the rest of this run (see
 * setStickyLlmProvider). A transient error (rate limit, 5xx) is not failed over; those are
 * already retried by the SDK / surfaced as-is.
 */
/** How much of a rejected response to quote back on retry — enough for the model to see what it
 *  wrote, bounded so a runaway answer cannot double the prompt. */
const VALIDATION_FEEDBACK_MAX_CHARS = 8000;

/**
 * Build the retry conversation after a JSON parse/validation failure: the original messages, then
 * the model's rejected answer as its own turn, then a user turn quoting the validator's complaint
 * and asking for a corrected, complete JSON document. Exported for tests.
 */
export function withValidationFeedback(
  messages: ChatCompletionMessageParam[],
  rejectedContent: string,
  validationError: unknown,
): ChatCompletionMessageParam[] {
  const reason = validationError instanceof Error ? validationError.message : String(validationError);
  const quoted =
    rejectedContent.length > VALIDATION_FEEDBACK_MAX_CHARS
      ? `${rejectedContent.slice(0, VALIDATION_FEEDBACK_MAX_CHARS)}…（以下省略）`
      : rejectedContent;
  return [
    ...messages,
    { role: 'assistant', content: quoted || '（空白回應）' },
    {
      role: 'user',
      content:
        '你上一次的輸出未通過格式驗證，錯誤如下：\n' +
        `${reason}\n\n` +
        '請依照 system 指示的欄位名稱與格式修正，並重新輸出「完整」的 JSON（不要只輸出缺少的部分，也不要加任何說明文字）。',
    },
  ];
}

export async function callChatJSON<T>(
  params: ChatJSONParams<T>,
): Promise<ChatJSONResult<T>> {
  const runtime = getRuntimeAiSettings();
  // A model named by the caller belongs to the first provider; the others use their own.
  return withLlmFailover(params.label, (provider, isFallback) =>
    callChatJSONWithProvider(isFallback ? { ...params, model: undefined } : params, runtime, provider),
  );
}

async function callChatJSONWithProvider<T>(
  params: ChatJSONParams<T>,
  runtime: RuntimeAiSettings,
  provider: LlmProvider,
): Promise<ChatJSONResult<T>> {
  const accountId = currentAccountId();
  assertDefaultSourceQuotaAvailable(accountId, provider);

  if (provider === 'gemini') {
    const model = params.model ?? runtime.geminiLlmModel;
    const startedAt = Date.now();
    const result = await callGeminiJson({
      model,
      messages: params.messages,
      schema: params.schema,
      maxTokens: params.maxTokens,
      temperature: params.temperature,
    });
    recordDefaultSourceLlmUsage(accountId, provider, model, result.usage);
    return {
      data: result.data,
      usage: result.usage,
      latencyMs: Date.now() - startedAt,
      rawContent: result.rawContent,
    };
  }
  const client = getOpenAIClient(currentAccountId(), provider);
  const model = params.model ?? providerModel(runtime, provider);
  const toolset = resolveToolset(provider, params.tools, params.toolContext, params.label);
  const maxAttempts = 2; // parse/validate retries (on top of SDK retries)
  let lastErr: unknown;
  // Messages for the current attempt. After a parse/validation failure the retry is NOT a verbatim
  // resend: it carries the model's rejected output plus the validator's complaint, so the model
  // can fix what was wrong instead of repeating the same omission (which is what a blind resend
  // did — e.g. quiz questions missing their `question` field twice in a row).
  let attemptMessages: ChatCompletionMessageParam[] = params.messages;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = Date.now();
    let completion: ChatCompletion;
    const requestedMaxTokens = params.maxTokens ?? 800;
    // Keep generation ceilings generous to avoid finish_reason=length truncation.
    // Content length constraints should be enforced primarily by prompt/schema.
    const generousBaseMaxTokens = Math.max(requestedMaxTokens, 4000);
    const maxTokens = attempt === 1
      ? generousBaseMaxTokens
      : Math.min(16000, Math.max(generousBaseMaxTokens, Math.ceil(generousBaseMaxTokens * 1.8)));
    const temperature = params.temperature ?? 0.6;
    const shape = chatParamShape(model);
    const tokenLimitField = shape.maxCompletionTokens ? 'max_completion_tokens' : 'max_tokens';
    const useTemperature = shape.temperature;
    try {
      await appendLlmRequestLog({
        ts: new Date().toISOString(),
        label: params.label ?? null,
        provider,
        model,
        attempt,
        [tokenLimitField]: maxTokens,
        ...(useTemperature ? { temperature } : {}),
        messages: sanitizeMessagesForLog(attemptMessages),
      });
      // A per-attempt working copy so tool-call turns don't leak across retries.
      const workingMessages: ChatCompletionMessageParam[] = toolset ? [...attemptMessages] : attemptMessages;
      const createOnce = (extra: Record<string, unknown>, withShape: ChatParamShape) =>
        client.chat.completions.create({
          model,
          messages: workingMessages,
          response_format: { type: 'json_object' },
          ...(withShape.temperature ? { temperature } : {}),
          ...(withShape.maxCompletionTokens
            ? { max_completion_tokens: maxTokens }
            : { max_tokens: maxTokens }),
          ...extra,
        });
      // One repair pass: a 400 that names max_tokens/max_completion_tokens/temperature says the
      // model's parameter shape is not what we guessed, and the corrected call is the same call.
      const baseCreate = async (extra: Record<string, unknown>) => {
        try {
          return await createOnce(extra, chatParamShape(model));
        } catch (err) {
          if (!learnChatParamShape(model, err)) throw err;
          const repaired = chatParamShape(model);
          logger.warn({ label: params.label, model, shape: repaired }, 'OpenAI rejected a parameter — retrying with the shape it asked for');
          return await createOnce(extra, repaired);
        }
      };
      if (toolset) {
        try {
          completion = await runToolRounds({
            messages: workingMessages,
            toolset,
            label: params.label,
            onToolResult: params.onToolResult,
            onToolCall: params.onToolCall,
            createOnce: (toolChoice) => baseCreate({ tools: toolset.openAiTools, tool_choice: toolChoice }),
          });
        } catch (toolErr) {
          // Some models refuse function tools while reasoning is on, and say so:
          //   "Function tools with reasoning_effort are not supported for gpt-5.6 in
          //    /v1/chat/completions … or set reasoning_effort to 'none'."
          // Retry once with reasoning off rather than dropping straight to the no-tools path. That
          // path is silent: every tool call in the product had been failing this way, visible only
          // as one warn line, with the model answering in prose instead of looking anything up.
          const retried = mentionsReasoningEffort(toolErr)
            ? await runToolRounds({
                messages: (workingMessages.length = 0, workingMessages.push(...attemptMessages), workingMessages),
                toolset,
                label: params.label,
                onToolResult: params.onToolResult,
                onToolCall: params.onToolCall,
                createOnce: (toolChoice) =>
                  baseCreate({ tools: toolset.openAiTools, tool_choice: toolChoice, reasoning_effort: 'none' }),
              }).catch((retryErr: unknown) => {
                logger.warn(
                  { label: params.label, model, err: retryErr instanceof Error ? retryErr.message : String(retryErr) },
                  'retry with reasoning_effort=none also failed',
                );
                return null;
              })
            : null;
          if (retried) {
            logger.warn({ label: params.label, model }, 'tools ran with reasoning_effort=none');
            completion = retried;
          } else {
            // Some OpenAI-compatible gateways reject the tools/response_format combo; fall back to
            // a plain no-tools generation so the feature cannot break AI calls outright.
            logger.warn(
              { label: params.label, model, err: toolErr instanceof Error ? toolErr.message : String(toolErr) },
              'AI tool rounds failed — falling back to no-tools generation',
            );
            workingMessages.length = 0;
            workingMessages.push(...attemptMessages);
            completion = await baseCreate({});
          }
        }
      } else {
        completion = await baseCreate({});
      }
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const apiErr = err instanceof APIError ? err : null;
      logger.warn(
        {
          label: params.label,
          model,
          attempt,
          latencyMs,
          status: apiErr?.status,
          code: apiErr?.code,
          message: apiErr?.message ?? (err instanceof Error ? err.message : String(err)),
        },
        'OpenAI chat.completions.create failed',
      );
      // SDK already retried 429/5xx maxRetries times; don't double-retry here.
      if (isRetryable(err)) {
        logger.error(
          { label: params.label, status: apiErr?.status },
          'OpenAI request exhausted retries (retryable status)',
        );
      }
      throw err;
    }

    const latencyMs = Date.now() - startedAt;
    const rawContent = completion.choices[0]?.message?.content ?? '';
    const finishReason = completion.choices[0]?.finish_reason ?? null;
    const usage: TokenUsage = tokenUsageOf(completion.usage);
    logger.debug(
      {
        label: params.label,
        model,
        attempt,
        latencyMs,
        usage,
        finishReason,
        requestMessages: summarizeMessagesForRuntimeLog(attemptMessages),
        rawContent: redactTextForLog(rawContent),
      },
      'OpenAI chat JSON response received',
    );
    await appendLlmResponseLog({
      ts: new Date().toISOString(),
      label: params.label ?? null,
      provider,
      model,
      attempt,
      latencyMs,
      usage,
      finish_reason: finishReason,
      refusal: (completion.choices[0]?.message as { refusal?: unknown } | undefined)?.refusal ?? null,
      raw_content: rawContent,
      raw_content_length: rawContent.length,
    });

    if (finishReason === 'length' && attempt < maxAttempts) {
      logger.warn(
        {
          label: params.label,
          model,
          attempt,
          latencyMs,
          usage,
          requestedMaxTokens,
          generousBaseMaxTokens,
          nextMaxTokens: Math.min(16000, Math.max(generousBaseMaxTokens, Math.ceil(generousBaseMaxTokens * 1.8))),
        },
        'OpenAI response hit max token limit (finish_reason=length) — retrying with larger maxTokens',
      );
      continue;
    }

    try {
      const parsed = JSON.parse(rawContent) as unknown;
      const validated = params.schema.parse(parsed);
      logger.debug(
        {
          label: params.label,
          model,
          attempt,
          latencyMs,
          usage,
        },
        'OpenAI chat JSON ok',
      );
      recordDefaultSourceLlmUsage(accountId, provider, model, usage);
      return { data: validated, usage, latencyMs, rawContent };
    } catch (err) {
      lastErr = err;
      logger.warn(
        {
          label: params.label,
          model,
          attempt,
          latencyMs,
          usage,
          rawContent: redactTextForLog(rawContent),
          error: err instanceof Error ? err.message : String(err),
        },
        attempt < maxAttempts
          ? 'OpenAI JSON parse/validation failed — retrying with the validation error fed back'
          : 'OpenAI JSON parse/validation failed — giving up',
      );
      if (attempt < maxAttempts) {
        attemptMessages = withValidationFeedback(params.messages, rawContent, err);
      }
    }
  }

  throw new Error(
    `OpenAI returned invalid JSON after ${maxAttempts} attempts: ${
      lastErr instanceof Error ? lastErr.message : String(lastErr)
    }`,
  );
}

export interface ChatTextStreamResult {
  text: string;
  finishReason: string | null;
  usage: TokenUsage;
  latencyMs: number;
}

export interface ChatTextStreamParams {
  model?: string;
  messages: ChatCompletionMessageParam[];
  /** Enforce a sensible cap on the LLM's output. */
  maxTokens?: number;
  temperature?: number;
  /** Optional label for logs to locate slow / failing calls. */
  label?: string;
  /** Called once per chunk of generated text, in order, as it arrives. */
  onDelta: (delta: string) => void;
  /** Read-only tools to offer the model (function-calling). Requires `toolContext`. */
  tools?: AiTool[];
  /** Account/deck scope for tool execution (see aiTools.ts). */
  toolContext?: AiToolContext;
  /** Called just before each tool is executed, so callers can surface progress (e.g. via SSE). */
  onToolCall?: (call: { name: string; args: Record<string, unknown> }) => void;
  /** Aborts the upstream LLM request when the caller cancels (e.g. the client disconnected). */
  signal?: AbortSignal;
}

/**
 * Streams a plain-text completion, invoking `onDelta` for each chunk of text
 * as it's generated. Unlike `callChatJSON`, this does not parse/validate the
 * result against a schema — callers receive the raw accumulated text.
 *
 * Fails over to the account's configured secondary LLM provider the same way callChatJSON does
 * (see isPermanentProviderError / setStickyLlmProvider), but only when the primary provider
 * fails before it has streamed any content back to the caller — once `onDelta` has fired at
 * least once, switching providers mid-stream would mix two different completions together, so a
 * later permanent failure is just surfaced as-is instead.
 */
export async function streamChatText(params: ChatTextStreamParams): Promise<ChatTextStreamResult> {
  const runtime = getRuntimeAiSettings();
  let emittedAny = false;
  const trackedParams: ChatTextStreamParams = {
    ...params,
    onDelta: (delta) => {
      emittedAny = true;
      params.onDelta(delta);
    },
  };
  return withLlmFailover(
    params.label,
    (provider, isFallback) =>
      streamChatTextWithProvider(isFallback ? { ...trackedParams, model: undefined } : trackedParams, runtime, provider),
    // Once text has reached the caller, a second provider would append a different answer to it.
    () => !emittedAny && !params.signal?.aborted,
  );
}

async function streamChatTextWithProvider(
  params: ChatTextStreamParams,
  runtime: RuntimeAiSettings,
  provider: LlmProvider,
): Promise<ChatTextStreamResult> {
  const accountId = currentAccountId();
  assertDefaultSourceQuotaAvailable(accountId, provider);
  const startedAt = Date.now();

  if (provider === 'gemini') {
    const model = params.model ?? runtime.geminiLlmModel;
    const result = await callGeminiTextStream({
      model,
      messages: params.messages,
      maxTokens: params.maxTokens,
      temperature: params.temperature,
      onDelta: params.onDelta,
      signal: params.signal,
    });
    recordDefaultSourceLlmUsage(accountId, provider, model, result.usage);
    return {
      text: result.text,
      finishReason: 'stop',
      usage: result.usage,
      latencyMs: Date.now() - startedAt,
    };
  }

  const client = getOpenAIClient(currentAccountId(), provider);
  const model = params.model ?? providerModel(runtime, provider);
  const maxTokens = Math.max(params.maxTokens ?? 4000, 1);
  const temperature = params.temperature ?? 0.6;
  const useTemperature = chatParamShape(model).temperature;
  const toolset = resolveToolset(provider, params.tools, params.toolContext, params.label);

  await appendLlmRequestLog({
    ts: new Date().toISOString(),
    label: params.label ?? null,
    provider,
    model,
    stream: true,
    ...(chatParamShape(model).maxCompletionTokens
      ? { max_completion_tokens: maxTokens }
      : { max_tokens: maxTokens }),
    ...(useTemperature ? { temperature } : {}),
    messages: sanitizeMessagesForLog(params.messages),
  });

  let text = '';
  let finishReason: string | null = null;
  let usage: TokenUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  // Tool-call rounds run on a working copy so appended tool turns don't mutate the caller's array.
  const workingMessages: ChatCompletionMessageParam[] = toolset ? [...params.messages] : params.messages;

  interface AssembledToolCall { id: string; name: string; args: string }

  // Stream one round; forwards content deltas via onDelta and assembles any tool_call deltas.
  const streamRound = async (
    withTools: boolean,
    toolChoice: 'auto' | 'none',
  ): Promise<{ content: string; toolCalls: AssembledToolCall[]; finishReason: string | null }> => {
    let stream: AsyncIterable<{
      choices?: Array<{
        delta?: {
          content?: string | null;
          tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
        };
        finish_reason?: string | null;
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
    }>;
    const openStream = (withShape: ChatParamShape) => client.chat.completions.create(
      {
        model,
        messages: workingMessages,
        stream: true,
        stream_options: { include_usage: true },
        ...(withShape.temperature ? { temperature } : {}),
        ...(withShape.maxCompletionTokens ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
        ...(withTools && toolset ? { tools: toolset.openAiTools, tool_choice: toolChoice } : {}),
      },
      { signal: params.signal },
    );
    try {
      try {
        stream = await openStream(chatParamShape(model));
      } catch (err) {
        // Same one-shot repair as the JSON path; nothing has been streamed yet, so a retry here
        // is invisible to the caller.
        if (!learnChatParamShape(model, err)) throw err;
        const repaired = chatParamShape(model);
        logger.warn({ label: params.label, model, shape: repaired }, 'OpenAI rejected a parameter — retrying the stream with the shape it asked for');
        stream = await openStream(repaired);
      }
    } catch (err) {
      const apiErr = err instanceof APIError ? err : null;
      logger.warn(
        {
          label: params.label,
          model,
          latencyMs: Date.now() - startedAt,
          status: apiErr?.status,
          code: apiErr?.code,
          message: apiErr?.message ?? (err instanceof Error ? err.message : String(err)),
        },
        'OpenAI chat.completions.create (stream) failed',
      );
      throw err;
    }
    let content = '';
    let finish: string | null = null;
    const calls = new Map<number, AssembledToolCall>();
    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      const d = choice?.delta;
      if (d?.content) {
        content += d.content;
        params.onDelta(d.content);
      }
      if (d?.tool_calls) {
        for (const tc of d.tool_calls) {
          const idx = tc.index ?? 0;
          const cur = calls.get(idx) ?? { id: '', name: '', args: '' };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name = tc.function.name;
          if (tc.function?.arguments) cur.args += tc.function.arguments;
          calls.set(idx, cur);
        }
      }
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (chunk.usage) usage = tokenUsageOf(chunk.usage);
    }
    return { content, toolCalls: [...calls.values()], finishReason: finish };
  };

  const runStreamingToolRounds = async (): Promise<void> => {
    for (let round = 1; round <= MAX_TOOL_ROUNDS; round++) {
      const r = await streamRound(true, round < MAX_TOOL_ROUNDS ? 'auto' : 'none');
      finishReason = r.finishReason;
      if (r.finishReason === 'tool_calls' && r.toolCalls.length) {
        workingMessages.push({
          role: 'assistant',
          content: r.content || '',
          tool_calls: r.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })),
        });
        for (const c of r.toolCalls) {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(c.args || '{}') as Record<string, unknown>; } catch { args = {}; }
          params.onToolCall?.({ name: c.name, args });
          const result = await executeAiTool(toolset!.aiTools, c.name, args, toolset!.toolContext);
          logger.debug({ label: params.label, tool: c.name, round, images: result.images?.length ?? 0 }, 'AI tool executed (stream)');
          workingMessages.push({ role: 'tool', tool_call_id: c.id, content: result.text });
          appendToolImages(workingMessages, result.images);
        }
        continue;
      }
      text = r.content; // final answer round (already streamed via onDelta)
      return;
    }
    // Rounds exhausted: force a final tool-free answer.
    const r = await streamRound(false, 'none');
    text = r.content;
    finishReason = r.finishReason;
  };

  if (toolset) {
    try {
      await runStreamingToolRounds();
    } catch (err) {
      logger.warn(
        { label: params.label, model, err: err instanceof Error ? err.message : String(err) },
        'AI tool streaming failed — falling back to no-tools generation',
      );
      workingMessages.length = 0;
      workingMessages.push(...params.messages);
      const r = await streamRound(false, 'none');
      text = r.content;
      finishReason = r.finishReason;
    }
  } else {
    const r = await streamRound(false, 'none');
    text = r.content;
    finishReason = r.finishReason;
  }

  const latencyMs = Date.now() - startedAt;
  await appendLlmResponseLog({
    ts: new Date().toISOString(),
    label: params.label ?? null,
    provider,
    model,
    latencyMs,
    usage,
    finish_reason: finishReason,
    raw_content: text,
    raw_content_length: text.length,
  });

  recordDefaultSourceLlmUsage(accountId, provider, model, usage);
  return { text, finishReason, usage, latencyMs };
}
