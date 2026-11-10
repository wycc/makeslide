/**
 * ChatGPT plan sign-in (services/chatgptOAuth.ts): the device-code flow OpenCode uses for its
 * "Codex device code" method, token storage per account, and refresh.
 *
 * OpenAI is replaced by a scripted fetch; the request shapes asserted here are the ones verified
 * against auth.openai.com (usercode 200 → token 403 `deviceauth_authorization_pending` → code).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/config';
import {
  CHATGPT_OAUTH_CLIENT_ID,
  chatGptCredentialPath,
  disconnectChatGpt,
  getChatGptAccessToken,
  getChatGptOAuthStatus,
  readChatGptCredential,
  setChatGptOAuthFetchForTest,
  startChatGptDeviceLogin,
} from '../src/services/chatgptOAuth';
import { isApiKeyMissingError } from '../src/services/apiKeyErrors';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgpt-oauth-'));
const originalAccountsDir = config.accountsDir;
(config as { accountsDir: string }).accountsDir = tmpRoot;
test.after(() => {
  (config as { accountsDir: string }).accountsDir = originalAccountsDir;
  setChatGptOAuthFetchForTest(null);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function jwt(claims: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${enc({ alg: 'none' })}.${enc(claims)}.sig`;
}

const ID_TOKEN = jwt({
  email: 'teacher@example.com',
  'https://api.openai.com/auth': { chatgpt_account_id: 'acct-123', chatgpt_plan_type: 'plus' },
});

interface Call { url: string; body: string; contentType: string | null }

function scriptedFetch(handlers: Array<(call: Call) => Response>): { fetch: typeof globalThis.fetch; calls: Call[] } {
  const calls: Call[] = [];
  let i = 0;
  const f = (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      body: typeof init?.body === 'string' ? init.body : '',
      contentType: new Headers(init?.headers).get('content-type'),
    };
    calls.push(call);
    const handler = handlers[Math.min(i++, handlers.length - 1)]!;
    return handler(call);
  }) as typeof globalThis.fetch;
  return { fetch: f, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function waitFor(cond: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`timed out waiting for: ${label}`);
}

test('device sign-in: shows the code, waits through "pending", then stores the tokens for that account only', async () => {
  const { fetch, calls } = scriptedFetch([
    () => json(200, { device_auth_id: 'dev-1', user_code: 'ABCD-EFGH', interval: '5', expires_at: new Date(Date.now() + 600_000).toISOString() }),
    () => json(403, { error: { code: 'deviceauth_authorization_pending', message: 'pending' } }),
    () => json(200, { authorization_code: 'auth-code', code_verifier: 'verifier-xyz' }),
    () => json(200, { access_token: 'at-1', refresh_token: 'rt-1', id_token: ID_TOKEN, expires_in: 3600 }),
  ]);
  setChatGptOAuthFetchForTest(fetch, async () => undefined);

  const login = await startChatGptDeviceLogin('alice');
  assert.equal(login.user_code, 'ABCD-EFGH');
  assert.equal(login.verification_url, 'https://auth.openai.com/codex/device');
  assert.equal(JSON.parse(calls[0]!.body).client_id, CHATGPT_OAUTH_CLIENT_ID);

  await waitFor(() => readChatGptCredential('alice') !== null, 'credential saved');
  const saved = readChatGptCredential('alice')!;
  assert.equal(saved.access_token, 'at-1');
  assert.equal(saved.refresh_token, 'rt-1');
  assert.equal(saved.chatgpt_account_id, 'acct-123');
  assert.equal(saved.email, 'teacher@example.com');
  assert.equal(saved.plan, 'plus');

  // The token exchange is the ordinary authorization_code grant with the device's verifier.
  const exchange = calls[3]!;
  assert.equal(exchange.url, 'https://auth.openai.com/oauth/token');
  assert.equal(exchange.contentType, 'application/x-www-form-urlencoded');
  const form = new URLSearchParams(exchange.body);
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('code'), 'auth-code');
  assert.equal(form.get('code_verifier'), 'verifier-xyz');
  assert.equal(form.get('redirect_uri'), 'https://auth.openai.com/deviceauth/callback');

  // Secrets stay out of other accounts and out of settings.env.
  assert.equal(readChatGptCredential('bob'), null);
  assert.equal(fs.statSync(chatGptCredentialPath('alice')).mode & 0o777, 0o600);
  assert.ok(!fs.existsSync(path.join(tmpRoot, 'alice', 'settings.env')));

  const status = getChatGptOAuthStatus('alice');
  assert.equal(status.connected, true);
  assert.equal(status.pending, null);
  assert.equal(status.email, 'teacher@example.com');
  assert.equal(JSON.stringify(status).includes('at-1'), false, 'the status never carries a token');
});

test('a sign-in the user rejects is reported, not left pending forever', async () => {
  const { fetch } = scriptedFetch([
    () => json(200, { device_auth_id: 'dev-2', user_code: 'ZZZZ-1111', interval: '1' }),
    () => json(400, { error: { code: 'access_denied', message: 'The user denied the request' } }),
  ]);
  setChatGptOAuthFetchForTest(fetch, async () => undefined);
  await startChatGptDeviceLogin('carol');
  await waitFor(() => getChatGptOAuthStatus('carol').last_error !== null, 'error recorded');
  const status = getChatGptOAuthStatus('carol');
  assert.equal(status.connected, false);
  assert.equal(status.pending, null);
  assert.match(status.last_error ?? '', /denied/);
});

function seed(account: string, expiresInMs: number): void {
  const file = chatGptCredentialPath(account);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    access_token: 'old-at', refresh_token: 'old-rt', id_token: ID_TOKEN,
    expires_at: Date.now() + expiresInMs, chatgpt_account_id: 'acct-123', connected_at: new Date().toISOString(),
  }));
}

test('a fresh token is used as is; one close to expiry is refreshed once even under concurrency', async () => {
  seed('dave', 3_600_000);
  const fresh = scriptedFetch([() => assert.fail('no refresh expected')]);
  setChatGptOAuthFetchForTest(fresh.fetch);
  assert.deepEqual(await getChatGptAccessToken('dave'), { accessToken: 'old-at', chatgptAccountId: 'acct-123' });

  seed('dave', 60_000); // inside the 5-minute margin
  const refresh = scriptedFetch([() => json(200, { access_token: 'new-at', refresh_token: 'new-rt', expires_in: 3600 })]);
  setChatGptOAuthFetchForTest(refresh.fetch);
  const [a, b, c] = await Promise.all([getChatGptAccessToken('dave'), getChatGptAccessToken('dave'), getChatGptAccessToken('dave')]);
  assert.equal(refresh.calls.length, 1, 'refresh tokens rotate, so parallel callers must share one refresh');
  for (const r of [a, b, c]) assert.equal(r.accessToken, 'new-at');
  const form = new URLSearchParams(refresh.calls[0]!.body);
  assert.equal(form.get('grant_type'), 'refresh_token');
  assert.equal(form.get('refresh_token'), 'old-rt');
  const saved = readChatGptCredential('dave')!;
  assert.equal(saved.refresh_token, 'new-rt');
  assert.equal(saved.chatgpt_account_id, 'acct-123', 'labels survive a refresh that returns no id_token');
});

test('a dead refresh token surfaces as API_KEY_MISSING (so the run fails over), naming where to sign in again', async () => {
  seed('erin', 0);
  const { fetch } = scriptedFetch([() => json(400, { error: 'invalid_grant', error_description: 'Refresh token revoked' })]);
  setChatGptOAuthFetchForTest(fetch);
  await assert.rejects(getChatGptAccessToken('erin'), (err: unknown) => {
    assert.ok(isApiKeyMissingError(err));
    assert.match((err as Error).message, /重新以 ChatGPT 登入/);
    return true;
  });
  assert.match(getChatGptOAuthStatus('erin').last_error ?? '', /失效/);
});

test('without a sign-in, asking for a token is API_KEY_MISSING; signing out removes the credential', async () => {
  await assert.rejects(getChatGptAccessToken('frank'), (err: unknown) => isApiKeyMissingError(err));
  seed('frank', 3_600_000);
  assert.equal(getChatGptOAuthStatus('frank').connected, true);
  disconnectChatGpt('frank');
  assert.equal(getChatGptOAuthStatus('frank').connected, false);
  assert.equal(fs.existsSync(chatGptCredentialPath('frank')), false);
});
