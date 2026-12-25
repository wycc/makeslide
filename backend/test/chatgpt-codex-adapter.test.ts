/**
 * The `chatgpt` provider runs every existing `client.chat.completions.create` call on the ChatGPT
 * codex backend (services/chatgptCodex.ts). These drive the real OpenAI SDK through the adapter
 * against a scripted codex stream, so what is pinned is what the call sites in openai.ts see:
 * a ChatCompletion for a plain call, chunks for `stream: true`, tool calls in both, and APIErrors
 * with statuses the failover logic understands.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import OpenAI, { APIError } from 'openai';
import { config } from '../src/config';
import { chatGptCredentialPath, setChatGptOAuthFetchForTest } from '../src/services/chatgptOAuth';
import {
  CHATGPT_CODEX_BASE_URL,
  createChatGptCodexFetch,
  setChatGptCodexFetchForTest,
  toResponsesRequest,
} from '../src/services/chatgptCodex';
import { getOpenAIClient, isPermanentProviderError } from '../src/services/openai';
import { isApiKeyMissingError } from '../src/services/apiKeyErrors';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgpt-codex-'));
const originalAccountsDir = config.accountsDir;
(config as { accountsDir: string }).accountsDir = tmpRoot;
test.after(() => {
  (config as { accountsDir: string }).accountsDir = originalAccountsDir;
  setChatGptCodexFetchForTest(null);
  setChatGptOAuthFetchForTest(null);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function seed(account: string, accessToken = 'at-1'): void {
  const file = chatGptCredentialPath(account);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    access_token: accessToken, refresh_token: 'rt-1', expires_at: Date.now() + 3_600_000,
    chatgpt_account_id: 'acct-123', connected_at: new Date().toISOString(),
  }));
}

function sse(events: unknown[]): Response {
  const body = events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  // Split mid-event to prove the reader does not assume one event per chunk.
  const bytes = new TextEncoder().encode(body);
  const cut = Math.floor(bytes.length / 2);
  const stream = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close(); },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const completed = (usage = { input_tokens: 11, output_tokens: 7, total_tokens: 18 }) =>
  ({ type: 'response.completed', response: { id: 'resp_1', model: 'gpt-6-luna', usage } });

interface Upstream { url: string; headers: Headers; body: Record<string, unknown>; rawBody: Uint8Array | string }

function upstream(responses: Array<() => Response>): { calls: Upstream[] } {
  const calls: Upstream[] = [];
  let i = 0;
  setChatGptCodexFetchForTest((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const raw = init?.body as Uint8Array | string;
    let text: string;
    if (typeof raw === 'string') text = raw;
    else if (headers.get('content-encoding') === 'gzip') text = zlib.gunzipSync(Buffer.from(raw)).toString('utf8');
    else text = Buffer.from(raw).toString('utf8');
    calls.push({ url: String(input), headers, body: JSON.parse(text) as Record<string, unknown>, rawBody: raw });
    return responses[Math.min(i++, responses.length - 1)]!();
  }) as typeof fetch);
  return { calls };
}

function client(account: string, maxRetries = 0): OpenAI {
  return new OpenAI({ apiKey: 'chatgpt-oauth', baseURL: CHATGPT_CODEX_BASE_URL, fetch: createChatGptCodexFetch(account), maxRetries });
}

test('request mapping: system → instructions, images, tool turns, JSON mode; output limit and sampling dropped', () => {
  const out = toResponsesRequest({
    model: 'gpt-6-luna',
    max_completion_tokens: 4000,
    temperature: 0.6,
    reasoning_effort: 'none',
    response_format: { type: 'json_object' },
    tools: [{ type: 'function', function: { name: 'read_page', description: 'Read a page', parameters: { type: 'object', properties: { n: { type: 'number' } } } } }],
    tool_choice: 'auto',
    messages: [
      { role: 'system', content: 'You write lecture scripts. Reply in JSON.' },
      { role: 'user', content: [{ type: 'text', text: 'Page 3' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA', detail: 'high' } }] },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_page', arguments: '{"n":2}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'page two text' },
    ],
  });
  assert.equal(out.instructions, 'You write lecture scripts. Reply in JSON.');
  assert.equal(out.stream, true);
  assert.equal(out.store, false);
  assert.deepEqual(out.text, { format: { type: 'json_object' } });
  for (const k of ['max_output_tokens', 'max_tokens', 'max_completion_tokens', 'temperature', 'reasoning']) {
    assert.equal(k in out, false, `${k} must not reach the codex backend`);
  }
  assert.deepEqual(out.input, [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Page 3' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,AAA', detail: 'high' }] },
    { type: 'function_call', call_id: 'call_1', name: 'read_page', arguments: '{"n":2}' },
    { type: 'function_call_output', call_id: 'call_1', output: 'page two text' },
    // JSON is named only in the system prompt, so it is restated where the Responses API looks.
    { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Respond with a single JSON object.' }] },
  ]);
  assert.deepEqual(out.tools, [{ type: 'function', name: 'read_page', description: 'Read a page', parameters: { type: 'object', properties: { n: { type: 'number' } } } }]);
  assert.equal(out.tool_choice, 'auto');
  assert.deepEqual(toResponsesRequest({ model: 'm', messages: [], reasoning_effort: 'high', tool_choice: { type: 'function', function: { name: 'x' } } }).reasoning, { effort: 'high' });
});

test('a plain call comes back as a ChatCompletion, sent with the account token and workspace headers', async () => {
  seed('u1');
  const { calls } = upstream([() => sse([
    { type: 'response.created', response: { id: 'resp_1' } },
    { type: 'response.output_text.delta', delta: '{"script":' },
    { type: 'response.output_text.delta', delta: '"你好"}' },
    completed(),
  ])]);
  const completion = await client('u1').chat.completions.create({
    model: 'gpt-6-luna',
    messages: [{ role: 'system', content: 'json please' }, { role: 'user', content: 'hi' }],
    response_format: { type: 'json_object' },
    max_completion_tokens: 4000,
  });
  assert.equal(completion.choices[0]!.message.content, '{"script":"你好"}');
  assert.equal(completion.choices[0]!.finish_reason, 'stop');
  assert.deepEqual(completion.usage, { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, 'https://chatgpt.com/backend-api/codex/responses');
  assert.equal(calls[0]!.headers.get('authorization'), 'Bearer at-1');
  assert.equal(calls[0]!.headers.get('chatgpt-account-id'), 'acct-123');
  assert.ok(calls[0]!.headers.get('originator'));
});

test('streaming: text arrives as chunks, tool calls assemble, usage comes last when asked for', async () => {
  seed('u2');
  upstream([() => sse([
    { type: 'response.output_text.delta', delta: 'Let me check. ' },
    { type: 'response.output_item.added', item: { type: 'function_call', call_id: 'call_9', name: 'read_page', arguments: '' } },
    { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call_9', name: 'read_page', arguments: '{"n":4}' } },
    completed({ input_tokens: 5, output_tokens: 3, total_tokens: 8 }),
  ])]);
  const stream = await client('u2').chat.completions.create({
    model: 'gpt-6-luna', stream: true, stream_options: { include_usage: true },
    messages: [{ role: 'user', content: 'go' }],
    tools: [{ type: 'function', function: { name: 'read_page', parameters: { type: 'object', properties: {} } } }],
  });
  let text = '';
  const tool = { id: '', name: '', args: '' };
  let finish: string | null = null;
  let usage: unknown = null;
  for await (const chunk of stream) {
    const d = chunk.choices[0]?.delta;
    if (d?.content) text += d.content;
    for (const tc of d?.tool_calls ?? []) {
      if (tc.id) tool.id = tc.id;
      if (tc.function?.name) tool.name = tc.function.name;
      if (tc.function?.arguments) tool.args += tc.function.arguments;
    }
    if (chunk.choices[0]?.finish_reason) finish = chunk.choices[0].finish_reason;
    if (chunk.usage) usage = chunk.usage;
  }
  assert.equal(text, 'Let me check. ');
  assert.deepEqual(tool, { id: 'call_9', name: 'read_page', args: '{"n":4}' });
  assert.equal(finish, 'tool_calls');
  assert.deepEqual(usage, { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 });
});

test('a non-streamed tool call is a message with tool_calls and finish_reason tool_calls', async () => {
  seed('u3');
  upstream([() => sse([
    { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call_2', name: 'search', arguments: '{"q":"cnn"}' } },
    completed(),
  ])]);
  const completion = await client('u3').chat.completions.create({
    model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }],
    tools: [{ type: 'function', function: { name: 'search', parameters: { type: 'object', properties: {} } } }],
  });
  const msg = completion.choices[0]!.message;
  assert.equal(completion.choices[0]!.finish_reason, 'tool_calls');
  assert.equal(msg.content, null);
  const call = msg.tool_calls?.[0];
  assert.ok(call && call.type === 'function');
  assert.equal(call.id, 'call_2');
  assert.equal(call.function.name, 'search');
  assert.equal(call.function.arguments, '{"q":"cnn"}');
});

test('a 401 from codex forces one token refresh and retries with the new token', async () => {
  seed('u4', 'revoked-at');
  setChatGptOAuthFetchForTest((async () => new Response(JSON.stringify({ access_token: 'fresh-at', refresh_token: 'rt-2', expires_in: 3600 }), { status: 200 })) as typeof fetch);
  const { calls } = upstream([
    () => new Response(JSON.stringify({ detail: 'token revoked' }), { status: 401 }),
    () => sse([{ type: 'response.output_text.delta', delta: 'ok' }, completed()]),
  ]);
  const completion = await client('u4').chat.completions.create({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(completion.choices[0]!.message.content, 'ok');
  assert.deepEqual(calls.map((c) => c.headers.get('authorization')), ['Bearer revoked-at', 'Bearer fresh-at']);
});

test('the plan usage limit is a permanent, non-retried error (so a run fails over instead of hammering)', async () => {
  seed('u5');
  const { calls } = upstream([() => new Response(
    JSON.stringify({ error: { type: 'usage_limit_reached', message: 'The usage limit has been reached', resets_in_seconds: 3600 } }),
    { status: 429, headers: { 'content-type': 'application/json' } },
  )]);
  await assert.rejects(
    client('u5', 2).chat.completions.create({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }] }),
    (err: unknown) => {
      assert.ok(err instanceof APIError);
      assert.equal(err.status, 429);
      assert.ok(isPermanentProviderError(err), 'quota exhaustion must trigger the secondary provider');
      return true;
    },
  );
  assert.equal(calls.length, 1, 'x-should-retry: false keeps the SDK from retrying a usage limit');
});

test('a failure reported inside the stream becomes an APIError for both call styles', async () => {
  seed('u6');
  const failed = () => sse([{ type: 'response.failed', response: { error: { code: 'server_error', message: 'boom' } } }]);
  upstream([failed]);
  await assert.rejects(
    client('u6').chat.completions.create({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }] }),
    (err: unknown) => err instanceof APIError && /boom/.test(err.message),
  );
  upstream([failed]);
  await assert.rejects(async () => {
    const s = await client('u6').chat.completions.create({ model: 'gpt-6-luna', stream: true, messages: [{ role: 'user', content: 'x' }] });
    for await (const _ of s) { /* drain */ }
  }, (err: unknown) => err instanceof APIError && /boom/.test(err.message));
});

test('large bodies (page images) are compressed; small ones are sent as is', async () => {
  seed('u7');
  const { calls } = upstream([() => sse([completed()])]);
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(1_200_000);
  await client('u7').chat.completions.create({ model: 'gpt-6-luna', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: big } }] }] });
  await client('u7').chat.completions.create({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'small' }] });
  assert.ok(['gzip', 'zstd'].includes(calls[0]!.headers.get('content-encoding') ?? ''));
  assert.ok(Buffer.byteLength(calls[0]!.rawBody as Uint8Array) < 200_000);
  assert.equal(calls[1]!.headers.get('content-encoding'), null);
});

test('endpoints a ChatGPT sign-in cannot serve answer 404 instead of reaching codex', async () => {
  seed('u8');
  const { calls } = upstream([() => assert.fail('must not reach codex')]);
  await assert.rejects(client('u8').embeddings.create({ model: 'text-embedding-3-small', input: 'x' }), (err: unknown) => err instanceof APIError && err.status === 404);
  assert.equal(calls.length, 0);
});

test('getOpenAIClient for chatgpt without a sign-in fails as API_KEY_MISSING, like a provider with no key', () => {
  assert.throws(() => getOpenAIClient('nobody', 'chatgpt'), (err: unknown) => isApiKeyMissingError(err));
});

test('JSON mode: "json" only in the system prompt is restated in the input, which is all the Responses API checks', () => {
  // Live codex (2026-11-10): `instructions` saying JSON is not enough —
  // "Response input messages must contain the word 'json' in some form to use 'text.format' of type 'json_object'."
  const systemOnly = toResponsesRequest({
    model: 'm', response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: 'Reply in JSON: {"answer": string}' }, { role: 'user', content: 'What is 2+3?' }],
  });
  const input = systemOnly.input as Array<{ role?: string; content?: Array<{ text?: string }> }>;
  assert.equal(input.at(-1)!.role, 'developer');
  assert.match(input.at(-1)!.content![0]!.text!, /json/i);
  assert.deepEqual(input[0], { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'What is 2+3?' }] }, 'the user turn is untouched');

  const userSays = toResponsesRequest({
    model: 'm', response_format: { type: 'json_object' },
    messages: [{ role: 'user', content: 'Answer in JSON please.' }],
  });
  assert.equal((userSays.input as unknown[]).length, 1, 'nothing added when the input already says json');
  const noJsonMode = toResponsesRequest({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });
  assert.equal((noJsonMode.input as unknown[]).length, 1);
});

test('a codex `error` event carries its own message and code to the caller, not a generic one', async () => {
  seed('u9');
  const { calls } = upstream([() => sse([{ type: 'error', error: { message: 'Response input messages must contain the word json', type: 'invalid_request_error', code: null } }])]);
  await assert.rejects(
    client('u9', 2).chat.completions.create({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }] }),
    (err: unknown) => {
      assert.ok(err instanceof APIError);
      assert.equal(err.status, 400, 'an invalid request is not worth retrying');
      assert.match(err.message, /must contain the word json/);
      return true;
    },
  );
  assert.equal(calls.length, 1);
});
