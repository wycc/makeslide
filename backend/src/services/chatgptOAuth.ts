/**
 * Sign in with a ChatGPT plan (Plus / Pro / Team …) instead of an API key.
 *
 * Follows OpenCode's "Codex device code" method (packages/core/src/plugin/provider/openai.ts,
 * `headless`): the Codex CLI's public OAuth client, a device code the user types in on
 * auth.openai.com, then the ordinary token endpoint. Device code rather than a browser redirect
 * because this server is reached remotely: OpenAI only accepts loopback redirect URIs for this
 * client, and `http://localhost:1455/auth/callback` on the user's machine is not this server.
 *
 * Tokens are per account (a subscription belongs to one person) and live next to the account's
 * settings in `accounts/<id>/chatgpt-oauth.json`, mode 0600. They are never written into
 * settings.env, so the settings page — which round-trips that file — never sees or echoes them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { logger } from '../logger';
import { sanitizeAccountId } from './accountContext';
import { ApiKeyMissingError } from './apiKeyErrors';

export const CHATGPT_OAUTH_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
export const CHATGPT_OAUTH_ISSUER = 'https://auth.openai.com';
export const CHATGPT_DEVICE_VERIFICATION_URL = `${CHATGPT_OAUTH_ISSUER}/codex/device`;
const DEVICE_REDIRECT_URI = `${CHATGPT_OAUTH_ISSUER}/deviceauth/callback`;
/** Refresh this long before the access token runs out, so a long request never starts on a dying token. */
const REFRESH_MARGIN_MS = 5 * 60_000;
/** OpenAI's device codes last 15 minutes; used only when the response does not say. */
const DEFAULT_DEVICE_TTL_MS = 15 * 60_000;
/** OpenCode adds this to the advertised interval; polling exactly on it gets `slow_down`. */
const POLL_SAFETY_MARGIN_MS = 3_000;

export const CHATGPT_PROVIDER_LABEL = 'ChatGPT';

export interface ChatGptCredential {
  access_token: string;
  refresh_token: string;
  id_token?: string;
  /** Epoch ms. */
  expires_at: number;
  /** `chatgpt-account-id` header value; the workspace the requests are billed to. */
  chatgpt_account_id?: string;
  email?: string;
  plan?: string;
  connected_at: string;
  refreshed_at?: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
}

export interface ChatGptDeviceLogin {
  user_code: string;
  verification_url: string;
  /** ISO time the code stops working. */
  expires_at: string;
  interval_seconds: number;
}

type PendingState =
  | { status: 'pending'; login: ChatGptDeviceLogin; cancelled: boolean }
  | { status: 'failed'; error: string; at: string };

export interface ChatGptOAuthStatus {
  connected: boolean;
  email: string | null;
  plan: string | null;
  chatgpt_account_id: string | null;
  /** ISO; when the current access token expires (it refreshes itself before then). */
  expires_at: string | null;
  connected_at: string | null;
  /** A sign-in that is waiting for the user to enter the code. */
  pending: ChatGptDeviceLogin | null;
  /** Why the last sign-in or refresh failed, until the next success clears it. */
  last_error: string | null;
}

// ---------------------------------------------------------------------------------------------
// Injection points for tests.

let fetchImpl: typeof globalThis.fetch = (...args) => globalThis.fetch(...args);
let sleepImpl: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

export function setChatGptOAuthFetchForTest(f: typeof globalThis.fetch | null, sleep?: (ms: number) => Promise<void>): void {
  fetchImpl = f ?? ((...args) => globalThis.fetch(...args));
  sleepImpl = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
}

// ---------------------------------------------------------------------------------------------
// Storage

export function chatGptCredentialPath(accountId: string): string {
  return path.join(config.accountsDir, sanitizeAccountId(accountId), 'chatgpt-oauth.json');
}

export function readChatGptCredential(accountId: string): ChatGptCredential | null {
  try {
    const raw = fs.readFileSync(chatGptCredentialPath(accountId), 'utf8');
    const parsed = JSON.parse(raw) as Partial<ChatGptCredential>;
    if (typeof parsed.access_token !== 'string' || typeof parsed.refresh_token !== 'string') return null;
    return {
      ...parsed,
      access_token: parsed.access_token,
      refresh_token: parsed.refresh_token,
      expires_at: typeof parsed.expires_at === 'number' ? parsed.expires_at : 0,
      connected_at: typeof parsed.connected_at === 'string' ? parsed.connected_at : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

function writeChatGptCredential(accountId: string, credential: ChatGptCredential): void {
  const file = chatGptCredentialPath(accountId);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Write-then-rename so a crash mid-write never leaves a half file that reads as "signed out".
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(credential, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function hasChatGptCredential(accountId: string): boolean {
  return readChatGptCredential(accountId) !== null;
}

// ---------------------------------------------------------------------------------------------
// JWT claims (read only — the token came straight from OpenAI over TLS; we only want labels).

interface Claims {
  email?: string;
  chatgpt_account_id?: string;
  organizations?: Array<{ id?: string }>;
  'https://api.openai.com/auth'?: { chatgpt_account_id?: string; chatgpt_plan_type?: string };
  'https://api.openai.com/profile'?: { email?: string };
}

export function decodeJwtClaims(token: string | undefined): Claims | null {
  const part = token?.split('.')[1];
  if (!part) return null;
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Claims) : null;
  } catch {
    return null;
  }
}

function describeTokens(tokens: TokenResponse): Pick<ChatGptCredential, 'chatgpt_account_id' | 'email' | 'plan'> {
  const id = decodeJwtClaims(tokens.id_token);
  const access = decodeJwtClaims(tokens.access_token);
  const accountId =
    id?.chatgpt_account_id
    ?? id?.['https://api.openai.com/auth']?.chatgpt_account_id
    ?? access?.chatgpt_account_id
    ?? access?.['https://api.openai.com/auth']?.chatgpt_account_id
    ?? id?.organizations?.[0]?.id;
  const email = id?.email ?? access?.['https://api.openai.com/profile']?.email;
  const plan = id?.['https://api.openai.com/auth']?.chatgpt_plan_type ?? access?.['https://api.openai.com/auth']?.chatgpt_plan_type;
  return {
    ...(accountId ? { chatgpt_account_id: accountId } : {}),
    ...(email ? { email } : {}),
    ...(plan ? { plan } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// HTTP

class OAuthHttpError extends Error {
  constructor(readonly status: number, readonly code: string | null, message: string) {
    super(message);
    this.name = 'OAuthHttpError';
  }
}

async function postJson<T>(url: string, body: unknown, contentType: 'json' | 'form'): Promise<T> {
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': contentType === 'json' ? 'application/json' : 'application/x-www-form-urlencoded' },
    body: contentType === 'json' ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString(),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await resp.text();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!resp.ok) {
    const err = (parsed as { error?: unknown } | null)?.error;
    const code = typeof err === 'string' ? err : typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : null;
    const message =
      typeof (err as { message?: unknown })?.message === 'string' ? (err as { message: string }).message
      : typeof (parsed as { error_description?: unknown } | null)?.error_description === 'string' ? (parsed as { error_description: string }).error_description
      : `HTTP ${resp.status}`;
    throw new OAuthHttpError(resp.status, code, message);
  }
  return parsed as T;
}

async function exchangeCode(code: string, verifier: string): Promise<TokenResponse> {
  return postJson<TokenResponse>(`${CHATGPT_OAUTH_ISSUER}/oauth/token`, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: DEVICE_REDIRECT_URI,
    client_id: CHATGPT_OAUTH_CLIENT_ID,
    code_verifier: verifier,
  }, 'form');
}

// ---------------------------------------------------------------------------------------------
// Device sign-in

const pendingLogins = new Map<string, PendingState>();
const lastErrors = new Map<string, string>();

/**
 * Start a sign-in. Returns the code to show the user; the polling runs in the background and
 * saves the credential when the user approves. Starting again cancels a sign-in still waiting.
 */
export async function startChatGptDeviceLogin(accountId: string): Promise<ChatGptDeviceLogin> {
  const key = sanitizeAccountId(accountId);
  const previous = pendingLogins.get(key);
  if (previous?.status === 'pending') previous.cancelled = true;

  const device = await postJson<{ device_auth_id: string; user_code: string; interval?: string | number; expires_at?: string }>(
    `${CHATGPT_OAUTH_ISSUER}/api/accounts/deviceauth/usercode`,
    { client_id: CHATGPT_OAUTH_CLIENT_ID },
    'json',
  );
  const intervalSeconds = Math.max(Number.parseInt(String(device.interval ?? '5'), 10) || 5, 1);
  const expiresAtMs = device.expires_at && Number.isFinite(Date.parse(device.expires_at))
    ? Date.parse(device.expires_at)
    : Date.now() + DEFAULT_DEVICE_TTL_MS;
  const login: ChatGptDeviceLogin = {
    user_code: device.user_code,
    verification_url: CHATGPT_DEVICE_VERIFICATION_URL,
    expires_at: new Date(expiresAtMs).toISOString(),
    interval_seconds: intervalSeconds,
  };
  const state: PendingState = { status: 'pending', login, cancelled: false };
  pendingLogins.set(key, state);
  lastErrors.delete(key);
  void pollDeviceLogin(key, device.device_auth_id, device.user_code, intervalSeconds * 1000, expiresAtMs, state);
  return login;
}

async function pollDeviceLogin(
  key: string,
  deviceAuthId: string,
  userCode: string,
  intervalMs: number,
  expiresAtMs: number,
  state: Extract<PendingState, { status: 'pending' }>,
): Promise<void> {
  const fail = (error: string) => {
    if (pendingLogins.get(key) === state) pendingLogins.set(key, { status: 'failed', error, at: new Date().toISOString() });
    lastErrors.set(key, error);
    logger.warn({ accountId: key, error }, 'ChatGPT device sign-in failed');
  };
  try {
    while (!state.cancelled) {
      if (Date.now() > expiresAtMs) {
        fail('登入代碼已過期，請重新按「以 ChatGPT 登入」。');
        return;
      }
      await sleepImpl(intervalMs + POLL_SAFETY_MARGIN_MS);
      if (state.cancelled) return;
      let approved: { authorization_code: string; code_verifier: string } | null = null;
      try {
        approved = await postJson<{ authorization_code: string; code_verifier: string }>(
          `${CHATGPT_OAUTH_ISSUER}/api/accounts/deviceauth/token`,
          { device_auth_id: deviceAuthId, user_code: userCode },
          'json',
        );
      } catch (err) {
        // 403/404 = "not approved yet" (deviceauth_authorization_pending). Anything else is final.
        if (err instanceof OAuthHttpError && (err.status === 403 || err.status === 404)) continue;
        fail(`ChatGPT 登入失敗：${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      if (state.cancelled) return;
      const tokens = await exchangeCode(approved.authorization_code, approved.code_verifier);
      if (!tokens.refresh_token) {
        fail('ChatGPT 沒有回傳 refresh token，無法長期使用，請重新登入。');
        return;
      }
      writeChatGptCredential(key, {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        ...(tokens.id_token ? { id_token: tokens.id_token } : {}),
        expires_at: Date.now() + (tokens.expires_in ?? 3600) * 1000,
        ...describeTokens(tokens),
        connected_at: new Date().toISOString(),
      });
      if (pendingLogins.get(key) === state) pendingLogins.delete(key);
      lastErrors.delete(key);
      logger.info({ accountId: key }, 'ChatGPT sign-in completed');
      return;
    }
  } catch (err) {
    fail(`ChatGPT 登入失敗：${err instanceof Error ? err.message : String(err)}`);
  }
}

export function cancelChatGptDeviceLogin(accountId: string): void {
  const key = sanitizeAccountId(accountId);
  const state = pendingLogins.get(key);
  if (state?.status === 'pending') state.cancelled = true;
  pendingLogins.delete(key);
}

export function disconnectChatGpt(accountId: string): void {
  cancelChatGptDeviceLogin(accountId);
  const key = sanitizeAccountId(accountId);
  lastErrors.delete(key);
  try { fs.rmSync(chatGptCredentialPath(key), { force: true }); } catch { /* already gone */ }
}

export function getChatGptOAuthStatus(accountId: string): ChatGptOAuthStatus {
  const key = sanitizeAccountId(accountId);
  const credential = readChatGptCredential(key);
  const pending = pendingLogins.get(key);
  const pendingLogin = pending?.status === 'pending' && Date.parse(pending.login.expires_at) > Date.now() ? pending.login : null;
  return {
    connected: credential !== null,
    email: credential?.email ?? null,
    plan: credential?.plan ?? null,
    chatgpt_account_id: credential?.chatgpt_account_id ?? null,
    expires_at: credential ? new Date(credential.expires_at).toISOString() : null,
    connected_at: credential?.connected_at ?? null,
    pending: pendingLogin,
    last_error: pending?.status === 'failed' ? pending.error : lastErrors.get(key) ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// Access tokens for requests

const refreshing = new Map<string, Promise<ChatGptCredential>>();

async function refreshCredential(key: string, current: ChatGptCredential): Promise<ChatGptCredential> {
  let tokens: TokenResponse;
  try {
    tokens = await postJson<TokenResponse>(`${CHATGPT_OAUTH_ISSUER}/oauth/token`, {
      grant_type: 'refresh_token',
      refresh_token: current.refresh_token,
      client_id: CHATGPT_OAUTH_CLIENT_ID,
    }, 'form');
  } catch (err) {
    if (err instanceof OAuthHttpError && err.status >= 400 && err.status < 500) {
      // The refresh token is dead (revoked, signed out elsewhere, rotated by another server):
      // only a new sign-in recovers. Say so in the words the settings page uses.
      const message = `ChatGPT 登入已失效（${err.message}），請到「設定 → AI 設定」重新以 ChatGPT 登入。`;
      lastErrors.set(key, message);
      throw new ApiKeyMissingError(CHATGPT_PROVIDER_LABEL, message);
    }
    throw err;
  }
  const next: ChatGptCredential = {
    ...current,
    access_token: tokens.access_token,
    // OpenAI rotates refresh tokens; keep the old one only if a new one was not issued.
    refresh_token: tokens.refresh_token ?? current.refresh_token,
    ...(tokens.id_token ? { id_token: tokens.id_token } : {}),
    expires_at: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    ...describeTokens({ ...tokens, id_token: tokens.id_token ?? current.id_token }),
    refreshed_at: new Date().toISOString(),
  };
  writeChatGptCredential(key, next);
  lastErrors.delete(key);
  return next;
}

/**
 * A usable access token for this account, refreshing it first when it is close to expiring.
 * Concurrent callers share one refresh: refresh tokens rotate, so two parallel refreshes would
 * leave one of them holding a token OpenAI has already invalidated.
 */
export async function getChatGptAccessToken(
  accountId: string,
  opts: { forceRefresh?: boolean } = {},
): Promise<{ accessToken: string; chatgptAccountId: string | null }> {
  const key = sanitizeAccountId(accountId);
  const current = readChatGptCredential(key);
  if (!current) {
    throw new ApiKeyMissingError(
      CHATGPT_PROVIDER_LABEL,
      '尚未以 ChatGPT 登入，無法使用 ChatGPT 供應商。請到「設定 → AI 設定」按「以 ChatGPT 登入」。',
    );
  }
  let credential = current;
  if (opts.forceRefresh || current.expires_at - Date.now() < REFRESH_MARGIN_MS) {
    let inflight = refreshing.get(key);
    if (!inflight) {
      inflight = refreshCredential(key, current).finally(() => refreshing.delete(key));
      refreshing.set(key, inflight);
    }
    credential = await inflight;
  }
  return { accessToken: credential.access_token, chatgptAccountId: credential.chatgpt_account_id ?? null };
}
