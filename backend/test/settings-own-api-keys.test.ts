/**
 * The settings page edits the account's *own* API keys only (2026-11-12 report: clearing the
 * OpenRouter key and saving did not stick).
 *
 * - GET/PATCH responses carry the account's own keys, never the server's system key — an account
 *   without a key of its own used to be shown (and sent) the system key as if it were its own.
 * - Saving a blank key removes the account's own key, and the account falls back to the system key
 *   right away (not only after a restart).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildApp } from '../src/server';
import { config } from '../src/config';
import { accountHasOwnProviderKey, getRuntimeAiSettings, setSystemAuthSettings } from '../src/services/aiSettings';

function testSessionCookie(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

setSystemAuthSettings({ googleAuthEnabled: false });

const ACCOUNT_SUB = 'settings-own-api-keys-01';
const HEADERS_JSON = {
  cookie: `makeslide_session=${encodeURIComponent(testSessionCookie(ACCOUNT_SUB))}`,
  'content-type': 'application/json',
};
const ACCOUNT_DIR = path.join(config.repoRoot, 'accounts', ACCOUNT_SUB);
const SYSTEM_KEY = 'sk-or-system-key-for-test';

test('own OpenRouter key: never shows the system key, and clearing it falls back to the system key', async () => {
  fs.rmSync(ACCOUNT_DIR, { recursive: true, force: true });
  const mutableConfig = config as { openrouterApiKey: string };
  const savedSystemKey = mutableConfig.openrouterApiKey;
  mutableConfig.openrouterApiKey = SYSTEM_KEY;
  const app = await buildApp();
  try {
    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: '/api/system/ai-settings', headers: HEADERS_JSON, payload });

    const initial = await app.inject({ method: 'GET', url: '/api/system/ai-settings', headers: HEADERS_JSON });
    assert.equal(initial.statusCode, 200);
    assert.equal(initial.json().openrouter_api_key, '', 'the system key is not the account\'s own');
    assert.equal(initial.json().has_openrouter_key, true, 'but the provider is usable through it');
    assert.ok(!initial.body.includes(SYSTEM_KEY), 'the system key never reaches the browser');

    const saved = await patch({ openrouter_api_key: 'sk-or-own-key' });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().openrouter_api_key, 'sk-or-own-key');
    assert.equal(accountHasOwnProviderKey(ACCOUNT_SUB, 'openrouter'), true);
    assert.equal(getRuntimeAiSettings(ACCOUNT_SUB).openrouterApiKey, 'sk-or-own-key');

    const cleared = await patch({ openrouter_api_key: '' });
    assert.equal(cleared.statusCode, 200);
    assert.equal(cleared.json().openrouter_api_key, '', 'the clear sticks');
    assert.equal(accountHasOwnProviderKey(ACCOUNT_SUB, 'openrouter'), false);
    assert.equal(getRuntimeAiSettings(ACCOUNT_SUB).openrouterApiKey, SYSTEM_KEY, 'back on the system key at once');
    assert.ok(!cleared.body.includes(SYSTEM_KEY));

    const reloaded = await app.inject({ method: 'GET', url: '/api/system/ai-settings', headers: HEADERS_JSON });
    assert.equal(reloaded.json().openrouter_api_key, '');
  } finally {
    await app.close();
    mutableConfig.openrouterApiKey = savedSystemKey;
    fs.rmSync(ACCOUNT_DIR, { recursive: true, force: true });
  }
});
