import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { LlmUsageSummary } from '../types';
import type { LlmProvider, TtsProvider } from './aiSettings';
import { logger } from '../logger';

/**
 * JSONL log of every LLM request/response written by `services/openai.ts`
 * and `services/gemini.ts`. Shared here so both writers and the readers
 * (observability/run-history routes) agree on the file location and schema.
 */
export const LLM_REQUEST_LOG_FILE = path.join(process.cwd(), 'backend', 'data', 'llm-requests.log.jsonl');

export const MODEL_PRICE_PER_1M_TOKENS: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  // Gemini pricing (per 1M tokens, text-only tier as of 2025-06)
  'gemini-2.0-flash': { input: 0.075, output: 0.3 },
  'gemini-2.0-flash-lite': { input: 0.0375, output: 0.15 },
  'gemini-1.5-flash': { input: 0.075, output: 0.3 },
  'gemini-1.5-pro': { input: 1.25, output: 5.0 },
};

/** Best-effort dollar cost for one chat completion call; `undefined` when the model isn't priced above (unknown models are simply not counted, same as UsageAccumulator's existing behaviour). */
export function estimateLlmCostUsd(model: string, usage: { prompt_tokens: number; completion_tokens: number }): number | undefined {
  const price = MODEL_PRICE_PER_1M_TOKENS[model];
  if (!price) return undefined;
  return (usage.prompt_tokens / 1_000_000) * price.input + (usage.completion_tokens / 1_000_000) * price.output;
}

/**
 * Rate the shared-key weekly quota charges for an LLM model missing from the table above.
 *
 * estimateLlmCostUsd returns undefined for those, which is fine for reports but left the quota
 * counting nothing at all: the table only knows gpt-4o* and old Gemini, while the models actually
 * in use (gpt-5.6-luna, gpt-6-sol, …) are newer — so on the demo deployment the weekly quota had
 * never recorded a single cent of LLM use. A current flagship-class list price keeps the guard on
 * the safe side.
 */
export const LLM_QUOTA_FALLBACK_PRICE_PER_1M_TOKENS = { input: 1.25, output: 10 } as const;

/** estimateLlmCostUsd, falling back to LLM_QUOTA_FALLBACK_PRICE_PER_1M_TOKENS — for the quota only. */
export function estimateLlmCostForQuotaUsd(model: string, usage: { prompt_tokens: number; completion_tokens: number }): number {
  const known = estimateLlmCostUsd(model, usage);
  if (known !== undefined) return known;
  const p = LLM_QUOTA_FALLBACK_PRICE_PER_1M_TOKENS;
  return (usage.prompt_tokens / 1_000_000) * p.input + (usage.completion_tokens / 1_000_000) * p.output;
}

/**
 * Per-image price the quota charges when the service does not report a cost (OpenRouter does, in
 * `usage.cost`; OpenAI, CGU Air and Gemini do not): gpt-image list prices for a 1024×1024 image by
 * quality, scaled by pixel count. Approximate on purpose — like the TTS rates below it only guards
 * the shared budget, it is not billing.
 */
const IMAGE_PRICE_1024_BY_QUALITY: Record<string, number> = { low: 0.011, medium: 0.042, high: 0.167 };

export function estimateImageCostForQuotaUsd(params: { quality?: string | null; size?: string | null }): number {
  const base = IMAGE_PRICE_1024_BY_QUALITY[(params.quality ?? '').trim().toLowerCase()] ?? IMAGE_PRICE_1024_BY_QUALITY.medium!;
  const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec((params.size ?? '').trim());
  const scale = m ? Math.max(1, (Number(m[1]) * Number(m[2])) / (1024 * 1024)) : 1;
  return base * scale;
}

/**
 * Rough TTS pricing, per 1M input characters — used only to gate the shared default-source
 * weekly quota (services/defaultSourceQuota.ts), not for billing/accounting, so approximate
 * public list prices are fine. Unknown models fall back to a provider-level default rate rather
 * than `undefined`, unlike estimateLlmCostUsd — a quota guard silently counting nothing for an
 * unrecognised TTS model would let usage bypass it entirely, whereas an LLM cost that's merely
 * absent from LlmUsageSummary is just a reporting gap.
 */
const TTS_PRICE_PER_1M_CHARS: Record<string, number> = {
  'tts-1': 15,
  'tts-1-hd': 30,
  'gpt-4o-mini-tts': 12,
};
const TTS_PRICE_PER_1M_CHARS_DEFAULT: Record<TtsProvider, number> = {
  openai: 15,
  gemini: 15,
  // OpenRouter bills per token rather than per character; this per-character figure is only
  // the fallback used for the rough in-app cost estimate, kept in line with the others.
  openrouter: 15,
  // CGU Air forwards to OpenAI's TTS; the model table above usually decides the rate anyway.
  'cgu-air': 15,
  // audio.cpp runs on the operator's own hardware: no per-character price exists, and counting a
  // notional one would eat into a quota that is there to bound spending on a shared API key.
  audiocpp: 0,
};

export function estimateTtsCostUsd(provider: TtsProvider, model: string, chars: number): number {
  const rate = TTS_PRICE_PER_1M_CHARS[model] ?? TTS_PRICE_PER_1M_CHARS_DEFAULT[provider];
  return (chars / 1_000_000) * rate;
}

interface LlmResponseLogEvent {
  kind?: string;
  model?: string;
  latencyMs?: number;
  pdf_id?: string;
  run_id?: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/** 目前執行情境（哪個 PDF／pipeline run）正在發出 LLM 請求，供 log 寫入時附帶關聯欄位。 */
export interface LlmCallContext {
  pdfId?: string;
  runId?: string;
  /**
   * Once a run has permanently failed over to its configured secondary LLM/TTS provider
   * (see openai.ts's isPermanentProviderError / synthesizeAudio.ts), this is set so every
   * subsequent call within the same run keeps using the secondary instead of retrying — and
   * failing over again from — the primary. Mutated in place on the object AsyncLocalStorage
   * already holds for this run (see setLlmUsageContext), so it's visible to every nested async
   * call without needing to re-enter the store.
   */
  activeLlmProvider?: LlmProvider;
  activeTtsProvider?: TtsProvider;
}

const llmContextStorage = new AsyncLocalStorage<LlmCallContext>();

/**
 * Test-only escape hatch for the *other* half of `logFilePath` isolation: `appendLlmRequestLog`/
 * `appendLlmResponseLog`/`summarizeLlmUsage`/`summarizeLlmUsageByRunIds` already accept an
 * explicit `logFilePath` override, but some tests (e.g. `pipeline-runs.test.ts`) only observe
 * these functions indirectly through a route handler hit via `app.inject()` — there's no
 * production signature to thread a test-only path through without polluting route logic. Wrap
 * such a test in `withLlmLogFileOverride(tmpPath, async () => { ... })` and every call within
 * that async continuation that doesn't pass an explicit `logFilePath` resolves to `tmpPath`
 * instead of the one real shared `LLM_REQUEST_LOG_FILE` — scoped via `AsyncLocalStorage` so
 * concurrently-running test files (the full suite runs many `.test.ts` files in the same
 * process) never see or clobber each other's override. Production call sites never call this,
 * so real requests always keep using `LLM_REQUEST_LOG_FILE`.
 */
const llmLogFileOverrideStorage = new AsyncLocalStorage<string>();

export function withLlmLogFileOverride<T>(logFilePath: string, fn: () => Promise<T>): Promise<T> {
  return llmLogFileOverrideStorage.run(logFilePath, fn);
}

function resolveLogFilePath(explicit?: string): string {
  return explicit ?? llmLogFileOverrideStorage.getStore() ?? LLM_REQUEST_LOG_FILE;
}

/**
 * 設定「目前」非同步情境的 LLM 呼叫關聯資訊（pdf_id/run_id）。供 pipeline/regenerate
 * worker 在 startRun() 之後呼叫一次即可；之後該情境下（含其觸發的非同步操作）所有
 * callChatJSON/streamChatText 寫入的 log 都會自動帶上這些欄位。
 */
export function setLlmUsageContext(ctx: LlmCallContext): void {
  llmContextStorage.enterWith(ctx);
}

/** 取得目前情境的 LLM 呼叫關聯資訊；情境外回傳 undefined。 */
export function currentLlmUsageContext(): LlmCallContext | undefined {
  return llmContextStorage.getStore();
}

/** 這次 run 是否已經永久切到次要 LLM provider；情境外（無 run context）一律回傳 undefined。 */
export function getStickyLlmProvider(): LlmProvider | undefined {
  return llmContextStorage.getStore()?.activeLlmProvider;
}

/** 記住這次 run 之後都改用次要 LLM provider。情境外（無 run context）為 no-op。 */
export function setStickyLlmProvider(provider: LlmProvider): void {
  const store = llmContextStorage.getStore();
  if (store) store.activeLlmProvider = provider;
}

/** 這次 run 是否已經永久切到次要 TTS provider；情境外（無 run context）一律回傳 undefined。 */
export function getStickyTtsProvider(): TtsProvider | undefined {
  return llmContextStorage.getStore()?.activeTtsProvider;
}

/** 記住這次 run 之後都改用次要 TTS provider。情境外（無 run context）為 no-op。 */
export function setStickyTtsProvider(provider: TtsProvider): void {
  const store = llmContextStorage.getStore();
  if (store) store.activeTtsProvider = provider;
}

function llmLogContextFields(): { pdf_id?: string; run_id?: string } {
  const ctx = currentLlmUsageContext();
  const fields: { pdf_id?: string; run_id?: string } = {};
  if (ctx?.pdfId) fields.pdf_id = ctx.pdfId;
  if (ctx?.runId) fields.run_id = ctx.runId;
  return fields;
}

/** Append a request-kind entry to the LLM JSONL log. Used by openai.ts and gemini.ts.
 *  `logFilePath` is only ever overridden by tests (explicitly, or via `withLlmLogFileOverride`),
 *  so each test file can use its own throwaway file instead of racing other concurrently-running
 *  test files on the one real shared log. */
export async function appendLlmRequestLog(entry: object, logFilePath?: string): Promise<void> {
  const resolvedPath = resolveLogFilePath(logFilePath);
  try {
    await fs.promises.mkdir(path.dirname(resolvedPath), { recursive: true });
    await fs.promises.appendFile(
      resolvedPath,
      `${JSON.stringify({ ...llmLogContextFields(), ...(entry ?? {}) })}\n`,
      'utf8',
    );
  } catch (err) {
    logger.warn(
      { error: err instanceof Error ? err.message : String(err) },
      'Failed to write llm request log file',
    );
  }
}

/** Append a response-kind entry (with `kind: 'response'`) to the LLM JSONL log. Same test-only
 *  `logFilePath` resolution as `appendLlmRequestLog`. */
export async function appendLlmResponseLog(entry: object, logFilePath?: string): Promise<void> {
  const resolvedPath = resolveLogFilePath(logFilePath);
  try {
    await fs.promises.mkdir(path.dirname(resolvedPath), { recursive: true });
    await fs.promises.appendFile(
      resolvedPath,
      `${JSON.stringify({ kind: 'response', ...llmLogContextFields(), ...(entry ?? {}) })}\n`,
      'utf8',
    );
  } catch (err) {
    logger.warn(
      { error: err instanceof Error ? err.message : String(err) },
      'Failed to write llm response log file',
    );
  }
}

export function emptyLlmUsageSummary(): LlmUsageSummary {
  return {
    requests: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    total_latency_ms: 0,
    estimated_cost_usd: null,
  };
}

class UsageAccumulator {
  summary = emptyLlmUsageSummary();
  private estimatedCost = 0;
  private hasPrice = false;

  add(event: LlmResponseLogEvent): void {
    const promptTokens = Number(event.usage?.prompt_tokens ?? 0);
    const completionTokens = Number(event.usage?.completion_tokens ?? 0);
    this.summary.requests += 1;
    this.summary.prompt_tokens += promptTokens;
    this.summary.completion_tokens += completionTokens;
    this.summary.total_tokens += Number(event.usage?.total_tokens ?? promptTokens + completionTokens);
    this.summary.total_latency_ms += Number(event.latencyMs ?? 0);

    const cost = event.model ? estimateLlmCostUsd(event.model, { prompt_tokens: promptTokens, completion_tokens: completionTokens }) : undefined;
    if (cost !== undefined) {
      this.hasPrice = true;
      this.estimatedCost += cost;
    }
  }

  finalize(): LlmUsageSummary {
    this.summary.estimated_cost_usd = this.hasPrice ? Math.round(this.estimatedCost * 1_000_000) / 1_000_000 : null;
    return this.summary;
  }
}

export interface LlmUsageFilter {
  pdfId?: string;
  runId?: string;
}

function matchesFilter(event: LlmResponseLogEvent, filter?: LlmUsageFilter): boolean {
  if (!filter) return true;
  if (filter.pdfId && event.pdf_id !== filter.pdfId) return false;
  if (filter.runId && event.run_id !== filter.runId) return false;
  return true;
}

/** 彙總 LLM 用量／成本，可選擇依 pdf_id 或 run_id 篩選；未提供 filter 時回傳全域總計。
 *  `logFilePath` is a test-only override — see `appendLlmRequestLog`'s doc comment. */
export async function summarizeLlmUsage(filter?: LlmUsageFilter, logFilePath?: string): Promise<LlmUsageSummary> {
  const resolvedPath = resolveLogFilePath(logFilePath);
  const acc = new UsageAccumulator();
  if (!fs.existsSync(resolvedPath)) return acc.finalize();

  const stream = fs.createReadStream(resolvedPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as LlmResponseLogEvent;
      if (event.kind !== 'response' || !event.usage) continue;
      if (!matchesFilter(event, filter)) continue;
      acc.add(event);
    } catch {
      // Ignore malformed historical log lines.
    }
  }

  return acc.finalize();
}

/**
 * 單次讀取 log 檔，依 run_id 分組彙總 LLM 用量／成本。供 run history API 一次
 * 取得多個 pipeline run 的成本資訊，避免每個 run 各自掃描整個檔案。沒有對應
 * log 紀錄的 run（例如此功能上線前的舊 run）不會出現在回傳的 Map 中。
 * `logFilePath` is a test-only override — see `appendLlmRequestLog`'s doc comment.
 */
export async function summarizeLlmUsageByRunIds(runIds: readonly string[], logFilePath?: string): Promise<Map<string, LlmUsageSummary>> {
  const resolvedPath = resolveLogFilePath(logFilePath);
  const result = new Map<string, LlmUsageSummary>();
  if (runIds.length === 0 || !fs.existsSync(resolvedPath)) return result;

  const wantedRunIds = new Set(runIds);
  const accumulators = new Map<string, UsageAccumulator>();

  const stream = fs.createReadStream(resolvedPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as LlmResponseLogEvent;
      if (event.kind !== 'response' || !event.usage) continue;
      if (!event.run_id || !wantedRunIds.has(event.run_id)) continue;
      let acc = accumulators.get(event.run_id);
      if (!acc) {
        acc = new UsageAccumulator();
        accumulators.set(event.run_id, acc);
      }
      acc.add(event);
    } catch {
      // Ignore malformed historical log lines.
    }
  }

  for (const [runId, acc] of accumulators) {
    result.set(runId, acc.finalize());
  }
  return result;
}
