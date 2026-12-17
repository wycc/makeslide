/**
 * Chat Completions → ChatGPT Codex backend, as a `fetch` the OpenAI SDK can be handed.
 *
 * A ChatGPT sign-in (chatgptOAuth.ts) does not authorize api.openai.com; it authorizes
 * `https://chatgpt.com/backend-api/codex/responses`, which speaks only the Responses API, only
 * streamed, and only with `store: false`. Every LLM call in this codebase goes through
 * `client.chat.completions.create` (services/openai.ts), with JSON mode, function tools, images
 * and streaming. Rather than teach each call site a second API, the SDK client for the `chatgpt`
 * provider gets this fetch: it rewrites the request into a Responses request, reads the SSE
 * reply, and answers in Chat Completions shape — a JSON body for a plain call, a
 * `chat.completion.chunk` stream for `stream: true`. The callers cannot tell the difference.
 *
 * Mirrors what OpenCode sends on the same login (packages/core/src/plugin/provider/openai.ts):
 * the codex base URL, `originator`, `chatgpt-account-id`, no output-token limit (the backend
 * rejects one), and a compressed body when it is large (uncompressed bodies over ~1 MiB are
 * refused).
 */
import { randomUUID } from 'node:crypto';
import zlib from 'node:zlib';
import { logger } from '../logger';
import { getChatGptAccessToken } from './chatgptOAuth';

export const CHATGPT_CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex';
const ORIGINATOR = 'codex_cli_rs';
/** Bodies above this are compressed; the backend refuses uncompressed ones past ~1 MiB. */
const COMPRESS_THRESHOLD_BYTES = 900 * 1024;
const DEFAULT_INSTRUCTIONS = 'You are a helpful assistant.';

// ---------------------------------------------------------------------------------------------
// Request: Chat Completions → Responses

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: string } }
  | { type: string; [k: string]: unknown };

interface ChatToolCall {
  id: string;
  type?: string;
  function: { name: string; arguments: string };
}

interface ChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool' | string;
  content?: string | ChatContentPart[] | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

interface ChatTool {
  type: 'function';
  function: { name: string; description?: string; parameters?: unknown; strict?: boolean };
}

export interface ChatCompletionRequestBody {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
  tools?: ChatTool[];
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
  response_format?: { type: 'text' | 'json_object' } | { type: 'json_schema'; json_schema: { name: string; schema?: unknown; strict?: boolean } };
  reasoning_effort?: string;
  // Accepted and dropped: the codex backend rejects an output limit and ignores sampling knobs.
  max_tokens?: number;
  max_completion_tokens?: number;
  temperature?: number;
  [k: string]: unknown;
}

function textOf(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text' && typeof (p as { text?: unknown }).text === 'string')
    .map((p) => p.text)
    .join('\n');
}

function userContent(content: ChatMessage['content']): Array<Record<string, unknown>> {
  if (typeof content === 'string') return [{ type: 'input_text', text: content }];
  if (!Array.isArray(content)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const part of content) {
    if (part.type === 'text') out.push({ type: 'input_text', text: String((part as { text?: unknown }).text ?? '') });
    else if (part.type === 'image_url') {
      const img = (part as { image_url?: { url?: string; detail?: string } }).image_url;
      if (img?.url) out.push({ type: 'input_image', image_url: img.url, detail: img.detail ?? 'auto' });
    }
  }
  return out;
}

export function toResponsesRequest(body: ChatCompletionRequestBody): Record<string, unknown> {
  const instructions: string[] = [];
  const input: Array<Record<string, unknown>> = [];
  for (const m of body.messages ?? []) {
    if (m.role === 'system' || m.role === 'developer') {
      const t = textOf(m.content);
      if (t.trim()) instructions.push(t);
    } else if (m.role === 'user') {
      input.push({ type: 'message', role: 'user', content: userContent(m.content) });
    } else if (m.role === 'assistant') {
      const t = textOf(m.content);
      if (t) input.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: t }] });
      for (const call of m.tool_calls ?? []) {
        input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments ?? '' });
      }
    } else if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: m.tool_call_id ?? '', output: textOf(m.content) });
    }
  }

  const out: Record<string, unknown> = {
    model: body.model,
    instructions: instructions.join('\n\n') || DEFAULT_INSTRUCTIONS,
    input,
    stream: true,
    store: false,
  };
  if (body.tools?.length) {
    out.tools = body.tools.map((t) => ({
      type: 'function',
      name: t.function.name,
      ...(t.function.description ? { description: t.function.description } : {}),
      parameters: t.function.parameters ?? { type: 'object', properties: {} },
      ...(typeof t.function.strict === 'boolean' ? { strict: t.function.strict } : {}),
    }));
    out.parallel_tool_calls = true;
  }
  if (body.tool_choice) {
    out.tool_choice = typeof body.tool_choice === 'string'
      ? body.tool_choice
      : { type: 'function', name: body.tool_choice.function.name };
  }
  const rf = body.response_format;
  if (rf?.type === 'json_object') {
    out.text = { format: { type: 'json_object' } };
    // Chat Completions accepts JSON mode when "json" appears in any message, the system prompt
    // included — and that is where this codebase says it. The Responses API only looks at the
    // input messages, not `instructions`, and refuses the request otherwise ("Response input
    // messages must contain the word 'json'…"). Restate it as a developer message so the system
    // prompt keeps its place and the user's words stay untouched.
    const inputText = JSON.stringify(input);
    if (!/json/i.test(inputText)) {
      input.push({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Respond with a single JSON object.' }] });
    }
  }
  else if (rf?.type === 'json_schema') {
    const js = (rf as { json_schema: { name: string; schema?: unknown; strict?: boolean } }).json_schema;
    out.text = { format: { type: 'json_schema', name: js.name, schema: js.schema ?? {}, ...(typeof js.strict === 'boolean' ? { strict: js.strict } : {}) } };
  }
  // 'none' is a Chat Completions escape hatch for "tools + reasoning" (openai.ts); the Responses
  // API runs tools with reasoning on, so the model's default is the right reading of it.
  if (body.reasoning_effort && body.reasoning_effort !== 'none') out.reasoning = { effort: body.reasoning_effort };
  return out;
}

// ---------------------------------------------------------------------------------------------
// Response: Responses SSE → Chat Completions

interface CodexUsage { input_tokens?: number; output_tokens?: number; total_tokens?: number }

export interface CodexEvent {
  type?: string;
  delta?: string;
  item?: { type?: string; call_id?: string; id?: string; name?: string; arguments?: string };
  response?: {
    id?: string;
    model?: string;
    usage?: CodexUsage;
    incomplete_details?: { reason?: string } | null;
    error?: { code?: string; message?: string } | null;
  };
  code?: string;
  message?: string;
  /** The codex `error` event nests its details here: `{ type: 'error', error: { message, code } }`. */
  error?: { code?: string | null; message?: string; type?: string };
}

/** Split an SSE byte stream into the JSON payloads of its `data:` lines. */
export async function* readSseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<CodexEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = function* (block: string): Generator<CodexEvent> {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (!data || data === '[DONE]') return;
    try { yield JSON.parse(data) as CodexEvent; } catch { /* keep-alive or partial noise */ }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx).replace(/^\r?\n\r?\n/, '');
      yield* flush(block);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield* flush(buffer);
}

export class CodexStreamError extends Error {
  constructor(readonly code: string | null, message: string) {
    super(message);
    this.name = 'CodexStreamError';
  }
}

function usageOf(u: CodexUsage | undefined) {
  const prompt = u?.input_tokens ?? 0;
  const completion = u?.output_tokens ?? 0;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: u?.total_tokens ?? prompt + completion };
}

interface Translated {
  id: string;
  model: string;
  created: number;
}

/**
 * Drive one Codex event stream, calling `onText` / `onToolCall` as things arrive. Resolves with
 * the finish reason and usage; rejects with CodexStreamError when the backend reports a failure.
 */
async function consume(
  events: AsyncIterable<CodexEvent>,
  handlers: { onText: (delta: string) => void; onToolCall: (call: ChatToolCall) => void },
): Promise<{ finishReason: 'stop' | 'length' | 'tool_calls'; usage: ReturnType<typeof usageOf>; model: string | null }> {
  let sawToolCall = false;
  for await (const ev of events) {
    switch (ev.type) {
      case 'response.output_text.delta':
        if (ev.delta) handlers.onText(ev.delta);
        break;
      case 'response.output_item.done':
        if (ev.item?.type === 'function_call') {
          sawToolCall = true;
          handlers.onToolCall({
            id: ev.item.call_id ?? ev.item.id ?? `call_${randomUUID()}`,
            type: 'function',
            function: { name: ev.item.name ?? '', arguments: ev.item.arguments ?? '' },
          });
        }
        break;
      case 'response.completed':
        return { finishReason: sawToolCall ? 'tool_calls' : 'stop', usage: usageOf(ev.response?.usage), model: ev.response?.model ?? null };
      case 'response.incomplete':
        return {
          finishReason: sawToolCall ? 'tool_calls' : 'length',
          usage: usageOf(ev.response?.usage),
          model: ev.response?.model ?? null,
        };
      case 'response.failed': {
        const e = ev.response?.error;
        throw new CodexStreamError(e?.code ?? null, e?.message ?? 'ChatGPT response failed');
      }
      case 'error':
        throw new CodexStreamError(ev.error?.code ?? ev.code ?? ev.error?.type ?? null, ev.error?.message ?? ev.message ?? 'ChatGPT stream error');
      default:
        break;
    }
  }
  throw new CodexStreamError(null, 'ChatGPT stream ended before the response completed');
}

function jsonResponse(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...extraHeaders } });
}

function statusForCode(code: string | null): number {
  if (!code) return 500;
  if (/usage_limit|rate_limit/.test(code)) return 429;
  if (/context_length|invalid|unsupported/.test(code)) return 400;
  return 500;
}

async function toChatCompletion(events: AsyncIterable<CodexEvent>, meta: Translated): Promise<Response> {
  let text = '';
  const toolCalls: ChatToolCall[] = [];
  try {
    const done = await consume(events, { onText: (d) => { text += d; }, onToolCall: (c) => toolCalls.push(c) });
    return jsonResponse(200, {
      id: meta.id,
      object: 'chat.completion',
      created: meta.created,
      model: done.model ?? meta.model,
      choices: [{
        index: 0,
        message: { role: 'assistant', content: text || (toolCalls.length ? null : ''), ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
        finish_reason: done.finishReason,
        logprobs: null,
      }],
      usage: done.usage,
    });
  } catch (err) {
    const code = err instanceof CodexStreamError ? err.code : null;
    return jsonResponse(statusForCode(code), {
      error: { message: err instanceof Error ? err.message : String(err), type: 'chatgpt_error', code },
    }, { 'x-should-retry': 'false' });
  }
}

function toChatChunkStream(events: AsyncIterable<CodexEvent>, meta: Translated, includeUsage: boolean): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      const chunk = (delta: Record<string, unknown>, finish: string | null = null, usage?: unknown) => ({
        id: meta.id,
        object: 'chat.completion.chunk',
        created: meta.created,
        model: meta.model,
        choices: [{ index: 0, delta, finish_reason: finish, logprobs: null }],
        ...(usage ? { usage } : {}),
      });
      let toolIndex = 0;
      try {
        send(chunk({ role: 'assistant', content: '' }));
        const done = await consume(events, {
          onText: (d) => send(chunk({ content: d })),
          onToolCall: (c) => send(chunk({ tool_calls: [{ index: toolIndex++, id: c.id, type: 'function', function: c.function }] })),
        });
        send(chunk({}, done.finishReason));
        if (includeUsage) send({ id: meta.id, object: 'chat.completion.chunk', created: meta.created, model: meta.model, choices: [], usage: done.usage });
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      } catch (err) {
        // The SDK turns a `data: {"error": …}` event into an APIError on the caller's side.
        const code = err instanceof CodexStreamError ? err.code : null;
        send({ error: { message: err instanceof Error ? err.message : String(err), type: 'chatgpt_error', code } });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

// ---------------------------------------------------------------------------------------------
// The fetch

let upstreamFetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args);
export function setChatGptCodexFetchForTest(f: typeof globalThis.fetch | null): void {
  upstreamFetch = f ?? ((...args) => globalThis.fetch(...args));
}

function compressBody(json: string): { body: Uint8Array | string; encoding: string | null } {
  const raw = Buffer.from(json, 'utf8');
  if (raw.byteLength <= COMPRESS_THRESHOLD_BYTES) return { body: json, encoding: null };
  const z = zlib as unknown as { zstdCompressSync?: (b: Buffer) => Buffer };
  if (typeof z.zstdCompressSync === 'function') return { body: new Uint8Array(z.zstdCompressSync(raw)), encoding: 'zstd' };
  return { body: new Uint8Array(zlib.gzipSync(raw)), encoding: 'gzip' };
}

/**
 * What a failed Codex response says, with the two cases callers act on spelled out: a dead
 * sign-in (401) and a spent plan quota (429 `usage_limit…`, never worth retrying).
 */
export async function describeCodexError(resp: Response): Promise<{ status: number; message: string; code: string | null; usageLimit: boolean }> {
  const text = await resp.text().catch(() => '');
  let message = text.slice(0, 2000) || `HTTP ${resp.status}`;
  let code: string | null = null;
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; code?: string; type?: string }; detail?: unknown };
    message = parsed.error?.message ?? (typeof parsed.detail === 'string' ? parsed.detail : message);
    code = parsed.error?.code ?? parsed.error?.type ?? null;
  } catch { /* plain text */ }
  if (resp.status === 401) message = `ChatGPT 登入已失效或沒有權限（${message}），請到「設定 → AI 設定」重新以 ChatGPT 登入。`;
  const usageLimit = resp.status === 429 && /usage_limit/.test(`${code ?? ''} ${message}`);
  if (usageLimit) {
    code = 'insufficient_quota';
    message = `ChatGPT 方案的使用額度已用完（${message}）`;
  }
  return { status: resp.status, message, code, usageLimit };
}

async function upstreamError(resp: Response): Promise<Response> {
  const { status, message, code, usageLimit } = await describeCodexError(resp);
  return jsonResponse(status, { error: { message, type: 'chatgpt_error', code } }, usageLimit ? { 'x-should-retry': 'false' } : {});
}

/**
 * POST one Responses request to the Codex backend on this account's ChatGPT sign-in: the headers
 * OpenCode sends, a compressed body when it is large, and one forced token refresh on a 401 (an
 * access token can be revoked before it expires — signed out elsewhere — and that has to be told
 * apart from a dead sign-in). The caller reads the SSE body or the error.
 */
export async function postCodexResponses(
  accountId: string,
  request: Record<string, unknown>,
  signal?: AbortSignal | null,
): Promise<Response> {
  const { body, encoding } = compressBody(JSON.stringify(request));
  const send = async (forceRefresh: boolean) => {
    const { accessToken, chatgptAccountId } = await getChatGptAccessToken(accountId, { forceRefresh });
    return upstreamFetch(`${CHATGPT_CODEX_BASE_URL}/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: `Bearer ${accessToken}`,
        originator: ORIGINATOR,
        'session_id': randomUUID(),
        ...(chatgptAccountId ? { 'chatgpt-account-id': chatgptAccountId } : {}),
        ...(encoding ? { 'content-encoding': encoding } : {}),
      },
      body,
      signal: signal ?? undefined,
    });
  };
  const resp = await send(false);
  if (resp.status !== 401) return resp;
  await resp.body?.cancel().catch(() => undefined);
  return send(true);
}

/**
 * The fetch for an OpenAI SDK client whose calls should run on this account's ChatGPT sign-in.
 * Only `POST …/chat/completions` is served; anything else (images, audio, embeddings) answers
 * 404 so the caller's own provider fallback takes over instead of a silent wrong answer.
 */
export function createChatGptCodexFetch(accountId: string): typeof globalThis.fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'POST' || !/\/chat\/completions\/?(\?|$)/.test(url)) {
      return jsonResponse(404, {
        error: { message: 'ChatGPT 登入只能用於文字生成（Chat Completions），不支援這個 API。', type: 'chatgpt_error', code: 'unsupported_endpoint' },
      }, { 'x-should-retry': 'false' });
    }
    const rawBody = typeof init?.body === 'string' ? init.body : init?.body ? await new Response(init.body).text() : '{}';
    const chatBody = JSON.parse(rawBody) as ChatCompletionRequestBody;
    const resp = await postCodexResponses(accountId, toResponsesRequest(chatBody), init?.signal);
    if (!resp.ok || !resp.body) {
      logger.warn({ status: resp.status, model: chatBody.model }, 'ChatGPT codex request failed');
      return upstreamError(resp);
    }
    const meta: Translated = { id: `chatcmpl-${randomUUID()}`, model: chatBody.model, created: Math.floor(Date.now() / 1000) };
    const events = readSseEvents(resp.body);
    return chatBody.stream
      ? toChatChunkStream(events, meta, chatBody.stream_options?.include_usage === true)
      : toChatCompletion(events, meta);
  };
}
