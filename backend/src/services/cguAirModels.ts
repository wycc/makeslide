import { currentAccountId } from './accountContext';
import { getOpenAIClient } from './openai';
import { sanitizeLlmErrorMessage } from './llmFailureMessage';

export type CguAirModel = { id: string; owned_by: string };

export type CguAirModelList = {
  models: CguAirModel[];
  /** 'live' = read from CGU Air's /models just now (or within the cache window); 'fallback' = the built-in list. */
  source: 'live' | 'fallback';
  /** Why the live list could not be read (no key, network, …); only set with source 'fallback'. */
  error?: string;
};

/**
 * The chat models CGU Air listed on 2026-11-12, shown when the live list cannot be read (no key yet,
 * CGU Air unreachable) so the settings menu is never empty.
 */
export const CGU_AIR_FALLBACK_LLM_MODELS: readonly CguAirModel[] = [
  { id: 'gpt-5.6-luna', owned_by: 'openai' },
  { id: 'gpt-5.6-sol', owned_by: 'openai' },
  { id: 'gpt-5.6-terra', owned_by: 'openai' },
  { id: 'gpt-6-luna', owned_by: 'openai' },
  { id: 'gpt-6-sol', owned_by: 'openai' },
  { id: 'gpt-6.1-sol', owned_by: 'openai' },
  { id: 'gpt-6.1-terra', owned_by: 'openai' },
  { id: 'codex-auto-review', owned_by: 'openai' },
  { id: 'gemma-4-26b-a4b-it', owned_by: 'local' },
  { id: 'gemma-4-e4b', owned_by: 'local' },
  { id: 'gpt-oss-120b', owned_by: 'local' },
  { id: 'nemotron-3-super-120b-a12b', owned_by: 'local' },
  { id: 'nemotron-3.5-bolt-74b-a9b', owned_by: 'local' },
];

/**
 * Whether a model CGU Air lists can be used as the LLM. /models also lists embedding models
 * (bge-m3) and could list speech/image/rerank ones; picking one of those fails every request.
 */
export function isCguAirChatModel(id: string): boolean {
  return !/embed|^bge-|rerank|whisper|transcribe|tts|dall-e|image|moderation/i.test(id);
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; list: CguAirModelList }>();

/** Drop the cached list, e.g. after the account changed its CGU Air key or base URL. */
export function invalidateCguAirModelCache(accountId: string = currentAccountId()): void {
  cache.delete(accountId);
}

/**
 * CGU Air's chat models, read live from its OpenAI-compatible /models with the account's current
 * key (its own or the system one), cached per account for 10 minutes. Falls back to the built-in
 * list — never throws — so the settings page always has something to offer.
 */
export async function listCguAirLlmModels(accountId: string = currentAccountId()): Promise<CguAirModelList> {
  const hit = cache.get(accountId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.list;
  let list: CguAirModelList;
  try {
    const page = await getOpenAIClient(accountId, 'cgu-air').models.list();
    const seen = new Set<string>();
    const models: CguAirModel[] = [];
    for (const m of page.data) {
      const id = String(m.id ?? '').trim();
      if (!id || seen.has(id) || !isCguAirChatModel(id)) continue;
      seen.add(id);
      models.push({ id, owned_by: String((m as { owned_by?: unknown }).owned_by ?? '').trim() });
    }
    if (models.length === 0) throw new Error('CGU Air /models returned no chat models');
    list = { models, source: 'live' };
  } catch (err) {
    // Not cached: the next open of the settings page (e.g. right after adding a key) retries.
    return {
      models: [...CGU_AIR_FALLBACK_LLM_MODELS],
      source: 'fallback',
      error: sanitizeLlmErrorMessage(err),
    };
  }
  cache.set(accountId, { at: Date.now(), list });
  return list;
}
