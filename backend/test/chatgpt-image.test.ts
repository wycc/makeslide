/**
 * The `chatgpt` image provider (services/chatgptImage.ts): one image = one Codex Responses request
 * forcing a single image_generation call. Driven against a scripted codex stream through
 * getImageClient, so what is pinned is what the image call sites see.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toFile } from 'openai';
import { config } from '../src/config';
import { CHATGPT_DEFAULT_LLM_MODEL, setRuntimeAiSettings } from '../src/services/aiSettings';
import { chatGptCredentialPath, setChatGptOAuthFetchForTest } from '../src/services/chatgptOAuth';
import { setChatGptCodexFetchForTest } from '../src/services/chatgptCodex';
import sharp from 'sharp';
import { CHATGPT_IMAGE_INSTRUCTIONS, chatGptToolSize, flattenTransparency } from '../src/services/chatgptImage';
import { getImageClient } from '../src/services/openai';
import { MASK_HINT } from '../src/services/imageAdapters';
import { isApiKeyMissingError } from '../src/services/apiKeyErrors';
import { setLlmUsageContext } from '../src/services/llmUsage';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgpt-image-'));
const originalAccountsDir = config.accountsDir;
(config as { accountsDir: string }).accountsDir = tmpRoot;
test.after(() => {
  (config as { accountsDir: string }).accountsDir = originalAccountsDir;
  setChatGptCodexFetchForTest(null);
  setChatGptOAuthFetchForTest(null);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function seed(account: string): void {
  const file = chatGptCredentialPath(account);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    access_token: 'at-1', refresh_token: 'rt-1', expires_at: Date.now() + 3_600_000,
    chatgpt_account_id: 'acct-123', connected_at: new Date().toISOString(),
  }));
}

function sse(events: unknown[]): Response {
  const body = events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

// A real 1x1 opaque PNG: results are inspected for transparency (flattenTransparency).
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVR4nGPgEpEDAABoAD1UCKP3AAAAAElFTkSuQmCC';
const imageDone = { type: 'response.output_item.done', item: { type: 'image_generation_call', status: 'completed', result: PNG_B64 } };
const completed = { type: 'response.completed', response: { id: 'resp_1' } };

function upstream(responses: Array<() => Response>): { calls: Array<{ url: string; headers: Headers; body: Record<string, any> }> } {
  const calls: Array<{ url: string; headers: Headers; body: Record<string, any> }> = [];
  let i = 0;
  setChatGptCodexFetchForTest((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    return responses[Math.min(i++, responses.length - 1)]!();
  }) as typeof fetch);
  return { calls };
}

function pinChatGpt(account: string, model = ''): void {
  setLlmUsageContext({ accountId: account });
  setRuntimeAiSettings(account, { llmProvider: 'openai', openaiApiKey: 'sk-test', imageProvider: 'chatgpt', chatgptLlmModel: model });
}

test('chatGptToolSize maps any size to the closest size the image_generation tool takes', () => {
  assert.equal(chatGptToolSize('1536x1024'), '1536x1024');
  assert.equal(chatGptToolSize('1920x1080'), '1536x1024');
  assert.equal(chatGptToolSize('1024x1792'), '1024x1536');
  assert.equal(chatGptToolSize('800x800'), '1024x1024');
  assert.equal(chatGptToolSize('auto'), undefined);
  assert.equal(chatGptToolSize(undefined), undefined);
});

test('a pinned chatgpt image provider generates through one forced image_generation call', async () => {
  const account = 'img-gen';
  seed(account);
  pinChatGpt(account);
  const { calls } = upstream([() => sse([{ type: 'response.created' }, imageDone, completed])]);

  const target = getImageClient(account);
  assert.equal(target.provider, 'chatgpt');
  assert.equal(target.model, CHATGPT_DEFAULT_LLM_MODEL, 'drives the tool with the ChatGPT LLM model');
  const res = await target.client.images.generate({ model: target.model, prompt: 'A slide about cats', size: '1536x1024', quality: 'low' });

  assert.equal(res.data?.[0]?.b64_json, PNG_B64);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /\/backend-api\/codex\/responses$/);
  assert.equal(calls[0]!.headers.get('authorization'), 'Bearer at-1');
  assert.equal(calls[0]!.headers.get('chatgpt-account-id'), 'acct-123');
  const body = calls[0]!.body;
  assert.equal(body.model, CHATGPT_DEFAULT_LLM_MODEL);
  assert.equal(body.instructions, CHATGPT_IMAGE_INSTRUCTIONS);
  assert.deepEqual(body.tool_choice, { type: 'image_generation' });
  assert.deepEqual(body.tools, [{ type: 'image_generation', output_format: 'png', background: 'opaque', size: '1536x1024', quality: 'low' }]);
  assert.deepEqual(body.input[0].content, [{ type: 'input_text', text: 'A slide about cats' }], 'the prompt goes through untouched');
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
});

test('edit sends the reference images as input_image, and the mask as one more image plus a hint', async () => {
  const account = 'img-edit';
  seed(account);
  pinChatGpt(account, 'gpt-6.1-sol');
  const { calls } = upstream([() => sse([imageDone, completed])]);

  const target = getImageClient(account);
  assert.equal(target.model, 'gpt-6.1-sol');
  const image = await toFile(Buffer.from('page'), 'page.png', { type: 'image/png' });
  const mask = await toFile(Buffer.from('mask'), 'mask.png', { type: 'image/png' });
  const res = await target.client.images.edit({ model: target.model, prompt: 'Add a red hat', image, mask });

  assert.equal(res.data?.[0]?.b64_json, PNG_B64);
  const body = calls[0]!.body;
  const dataUrl = (text: string) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`;
  assert.deepEqual(body.input[0].content, [
    { type: 'input_image', image_url: dataUrl('page') },
    { type: 'input_image', image_url: dataUrl('mask') },
    { type: 'input_text', text: `Add a red hat${MASK_HINT}` },
  ]);
  // On a real account input_image_mask came back with the unmasked area transparent — black once
  // the inpaint route stores it as JPEG.
  assert.equal(body.tools[0].input_image_mask, undefined);
});

test('no sign-in is a missing-key error up front, so failover and the settings hint can name it', () => {
  const account = 'img-nologin';
  pinChatGpt(account);
  assert.throws(() => getImageClient(account), (err) => isApiKeyMissingError(err));
});

test('a spent plan quota and a reply without an image both fail with a readable error', async () => {
  const account = 'img-errors';
  seed(account);
  pinChatGpt(account);

  upstream([() => new Response(JSON.stringify({ error: { code: 'usage_limit_reached', message: 'You have hit your limit' } }), { status: 429 })]);
  await assert.rejects(
    getImageClient(account).client.images.generate({ model: 'x', prompt: 'p' }),
    (err: Error & { status?: number; code?: string }) => {
      assert.equal(err.status, 429);
      assert.equal(err.code, 'insufficient_quota');
      assert.match(err.message, /額度已用完/);
      return true;
    },
  );

  upstream([() => sse([{ type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'output_text', text: 'I cannot draw that.' }] } }, completed])]);
  await assert.rejects(getImageClient(account).client.images.generate({ model: 'x', prompt: 'p' }), /no image \(I cannot draw that\.\)/);

  upstream([() => sse([{ type: 'response.failed', response: { error: { code: 'moderation_blocked', message: 'blocked' } } }])]);
  await assert.rejects(
    getImageClient(account).client.images.generate({ model: 'x', prompt: 'p' }),
    (err: Error & { code?: string }) => err.code === 'moderation_blocked' && /blocked/.test(err.message),
  );
});

test('a 401 forces one token refresh and retries', async () => {
  const account = 'img-401';
  seed(account);
  pinChatGpt(account);
  setChatGptOAuthFetchForTest((async () => new Response(JSON.stringify({
    access_token: 'at-2', refresh_token: 'rt-2', expires_in: 3600,
  }), { status: 200 })) as typeof fetch);
  const { calls } = upstream([() => new Response('{}', { status: 401 }), () => sse([imageDone, completed])]);

  const res = await getImageClient(account).client.images.generate({ model: 'x', prompt: 'p' });
  assert.equal(res.data?.[0]?.b64_json, PNG_B64);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.headers.get('authorization'), 'Bearer at-2');
});

// A real masked edit of a 1536x1024 slide came back with transparent bands top and bottom; the
// callers store JPEG, where those turn into black bars.
test('transparent areas are filled from the original image on an edit, with white otherwise', async () => {
  const rgba = (r: number, g: number, b: number, alpha: number) =>
    sharp({ create: { width: 4, height: 4, channels: 4, background: { r, g, b, alpha } } }).png().toBuffer();
  const transparent = (await rgba(0, 0, 0, 0)).toString('base64');
  const red = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 255, g: 0, b: 0 } } }).png().toBuffer();
  const pixel = async (b64: string) => {
    const { data, info } = await sharp(Buffer.from(b64, 'base64')).raw().toBuffer({ resolveWithObject: true });
    return { rgb: [data[0], data[1], data[2]], channels: info.channels, width: info.width };
  };

  const overOriginal = await pixel(await flattenTransparency(transparent, `data:image/png;base64,${red.toString('base64')}`));
  assert.deepEqual(overOriginal.rgb, [255, 0, 0], 'the original shows through');
  assert.equal(overOriginal.width, 4, 'keeps the generated size');
  assert.equal(overOriginal.channels, 3);
  assert.deepEqual((await pixel(await flattenTransparency(transparent))).rgb, [255, 255, 255]);

  const opaque = (await rgba(0, 128, 0, 1)).toString('base64');
  assert.equal(await flattenTransparency(opaque), opaque, 'an opaque image is passed through untouched');
});
