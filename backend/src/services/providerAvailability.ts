import { currentAccountId } from './accountContext';
import { hasTestOpenAIClient } from './openai';
import { hasChatGptCredential } from './chatgptOAuth';
import {
  accountHasOwnProviderKey,
  getRuntimeAiSettings,
  type ImageProvider, type LlmProvider,
  type RuntimeAiSettings,
  type TtsProvider,
} from './aiSettings';

/**
 * 「這個 provider 的 API key 有沒有設定」的單一判斷來源。
 *
 * 每個 provider 各自對應一把 key，而且 LLM 與 TTS 共用同一批 key（TTS 選 'gemini' 用的就是
 * `geminiApiKey`）。以前這個對照表在 openai.ts（providerApiKey，只涵蓋 OpenAI 相容的三家）、
 * admin.ts 的 openai-key-status（手寫四個 `||` 條件）與 gemini.ts 各寫一份，新增 provider 時
 * 很容易漏掉其中一處，於是「畫面說可以用、實際打下去才 401」。
 */
export function providerApiKeyOf(settings: RuntimeAiSettings, provider: LlmProvider | TtsProvider | ImageProvider): string {
  if (provider === 'gemini') return settings.geminiApiKey;
  if (provider === 'qwen') return settings.qwenApiKey;
  if (provider === 'cgu-air') return settings.cguAirApiKey;
  if (provider === 'openrouter') return settings.openrouterApiKey;
  if (provider === 'voai') return settings.voaiApiKey;
  // 'audiocpp' has no key (see keylessProvider below); '' keeps this a total function.
  if (provider === 'audiocpp') return '';
  // 'chatgpt' signs in with OAuth; the token is per account, not in settings (hasProviderKey).
  if (provider === 'chatgpt') return '';
  return settings.openaiApiKey;
}

/**
 * Providers that authenticate with nothing because they run locally — audio.cpp is the whole
 * list today. 「有沒有 key」對它們永遠是否，所以若照一般規則判斷，選了本機引擎的帳號會看到
 * 整個 TTS 功能被關掉，而它其實隨時可以用。
 */
export function isKeylessProvider(provider: LlmProvider | TtsProvider | ImageProvider): boolean {
  return provider === 'audiocpp';
}

/**
 * `accountId` matters only for 'chatgpt', whose credential is the account's OAuth sign-in rather
 * than a key in its settings; without one, 'chatgpt' counts as not configured.
 */
export function hasProviderKey(
  settings: RuntimeAiSettings,
  provider: LlmProvider | TtsProvider | ImageProvider,
  accountId?: string,
): boolean {
  if (isKeylessProvider(provider)) return true;
  if (provider === 'chatgpt') return accountId ? hasChatGptCredential(accountId) : false;
  return providerApiKeyOf(settings, provider).trim().length > 0;
}

export interface ProviderAvailability<P extends LlmProvider | TtsProvider> {
  /** 這類功能現在能不能用：主要 provider 有 key，或設定了次要 provider 且它有 key。 */
  enabled: boolean;
  provider: P;
  hasPrimaryKey: boolean;
  /** '' 代表沒有設定次要 provider。 */
  secondaryProvider: P | '';
  hasSecondaryKey: boolean;
}

/**
 * 判斷 enabled 時把次要 provider 也算進來：沒有 key 會被 openai.ts 的 isPermanentProviderError
 * 判為「這個 provider 這一輪不會再成功」，於是流程本來就會自動切到次要 provider（見
 * callChatJSON／synthesizeAudio 的 failover）。只看主要 provider 的話，明明還有可用備援卻把
 * 功能整個關掉，反而比舊行為更糟。
 */
function availabilityOf<P extends LlmProvider | TtsProvider>(
  settings: RuntimeAiSettings,
  provider: P,
  secondaryProvider: P | '',
  accountId: string,
): ProviderAvailability<P> {
  const hasPrimaryKey = hasProviderKey(settings, provider, accountId) || hasTestOpenAIClient();
  const hasSecondaryKey = secondaryProvider !== '' && hasProviderKey(settings, secondaryProvider, accountId);
  return {
    enabled: hasPrimaryKey || hasSecondaryKey,
    provider,
    hasPrimaryKey,
    secondaryProvider,
    hasSecondaryKey,
  };
}

export function llmAvailability(accountId: string = currentAccountId()): ProviderAvailability<LlmProvider> {
  const settings = getRuntimeAiSettings(accountId);
  return availabilityOf(settings, settings.llmProvider, settings.secondaryLlmProvider, accountId);
}

export function ttsAvailability(accountId: string = currentAccountId()): ProviderAvailability<TtsProvider> & { fallbackProvider: TtsProvider | null } {
  const settings = getRuntimeAiSettings(accountId);
  const availability = availabilityOf(settings, settings.ttsProvider, settings.secondaryTtsProvider, accountId);
  // An automatic substitute (ttsAutoFallbackProvider) keeps speech enabled without any key for
  // the selected provider.
  const fallbackProvider = ttsAutoFallbackProvider(settings, accountId);
  return { ...availability, enabled: availability.enabled || fallbackProvider !== null, fallbackProvider };
}

export function isLlmEnabled(accountId: string = currentAccountId()): boolean {
  return llmAvailability(accountId).enabled;
}

export function isTtsEnabled(accountId: string = currentAccountId()): boolean {
  return ttsAvailability(accountId).enabled;
}

/** 給 API_KEY_MISSING 錯誤用的訊息，明講是哪個 provider 缺 key、該去哪裡補。 */
export function missingKeyMessage(kind: 'LLM' | 'TTS', provider: LlmProvider | TtsProvider): string {
  return `尚未設定 ${provider} 的 API key，${kind} 功能已停用。請到「設定 → AI 設定」填入 API key 後再試。`;
}

/**
 * TTS providers tried, in this order, when the selected one has no key at all. CGU Air is not in
 * the list (it no longer serves TTS), nor is audio.cpp (only used when chosen explicitly).
 */
export const TTS_AUTO_FALLBACK_ORDER: readonly TtsProvider[] = ['openrouter', 'openai', 'gemini'];

/**
 * The TTS provider to use instead of the selected one, or null when none is needed or possible.
 *
 * Needed only when the selected provider has no key (neither the account's own nor a system one)
 * and no secondary provider with a key is configured — otherwise speech used to be skipped for the
 * whole deck (2026-11-12: an account on TTS "openai" with no OpenAI key anywhere got no audio,
 * although the system OpenRouter key was there). The account's own keys come first; then a system
 * key — in practice OpenRouter's, which counts against the shared weekly quota.
 */
export function ttsAutoFallbackProvider(
  settings: RuntimeAiSettings,
  accountId: string = currentAccountId(),
): TtsProvider | null {
  if (hasTestOpenAIClient()) return null;
  if (hasProviderKey(settings, settings.ttsProvider)) return null;
  const secondary = settings.secondaryTtsProvider;
  if (secondary && hasProviderKey(settings, secondary)) return null; // the normal failover covers it
  const usable = TTS_AUTO_FALLBACK_ORDER.filter((p) => p !== settings.ttsProvider && hasProviderKey(settings, p));
  return usable.find((p) => accountHasOwnProviderKey(accountId, p)) ?? usable[0] ?? null;
}

/**
 * The TTS provider to try after every configured one (`tried`) has failed at run time, or null.
 *
 * ttsAutoFallbackProvider only covers a provider with no key. 2026-11-13: an account on TTS
 * "cgu-air" with its own CGU Air key got `404 … 不支援 POST /v1/audio/speech` on every page, no
 * secondary was set, and the deck came out silent although its own OpenRouter key was there.
 * Same order and preference as ttsAutoFallbackProvider: the account's own keys first, then a
 * system key (counted against the shared weekly quota).
 */
export function ttsRuntimeFallbackProvider(
  settings: RuntimeAiSettings,
  tried: readonly TtsProvider[],
  accountId: string = currentAccountId(),
): TtsProvider | null {
  if (hasTestOpenAIClient()) return null;
  const usable = TTS_AUTO_FALLBACK_ORDER.filter((p) => !tried.includes(p) && hasProviderKey(settings, p));
  return usable.find((p) => accountHasOwnProviderKey(accountId, p)) ?? usable[0] ?? null;
}

/** The TTS provider speech is actually made with: the selected one, or its automatic substitute. */
export function effectiveTtsProvider(settings: RuntimeAiSettings, accountId: string = currentAccountId()): TtsProvider {
  return ttsAutoFallbackProvider(settings, accountId) ?? settings.ttsProvider;
}

/**
 * The runtime settings as speech generation should see them: `ttsProvider` is the effective one.
 * Everything that depends on the TTS provider — the provider called, its voices and model, the
 * script style written for it — must agree, so they all read it from here.
 */
export function getTtsRuntimeAiSettings(accountId: string = currentAccountId()): RuntimeAiSettings {
  const settings = getRuntimeAiSettings(accountId);
  const provider = effectiveTtsProvider(settings, accountId);
  return provider === settings.ttsProvider ? settings : { ...settings, ttsProvider: provider };
}
