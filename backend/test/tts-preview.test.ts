import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildApp } from '../src/server';
import { config } from '../src/config';
import { setSystemAuthSettings, persistEnvSettings, setRuntimeAiSettings } from '../src/services/aiSettings';

function testSessionCookie(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

setSystemAuthSettings({ googleAuthEnabled: false });

const ACCOUNT_SUB = 'tts-preview-test-01';
const HEADERS_JSON = {
  cookie: `makeslide_session=${encodeURIComponent(testSessionCookie(ACCOUNT_SUB))}`,
  'content-type': 'application/json',
};
const ACCOUNT_DIR = path.join(config.repoRoot, 'accounts', ACCOUNT_SUB);

function cleanupAccountDir(): void {
  fs.rmSync(ACCOUNT_DIR, { recursive: true, force: true });
}

test('POST /api/system/tts-preview rejects an unknown provider', async () => {
  cleanupAccountDir();
  const app = await buildApp();
  try {
    const resp = await app.inject({
      method: 'POST',
      url: '/api/system/tts-preview',
      headers: HEADERS_JSON,
      payload: { provider: 'elevenlabs', voice: 'Kore', persona: '沉穩' },
    });
    assert.equal(resp.statusCode, 400);
    assert.equal(resp.json().error.code, 'INVALID_REQUEST');
  } finally {
    await app.close();
    cleanupAccountDir();
  }
});

test('POST /api/system/tts-preview reports a missing key instead of attempting synthesis', async () => {
  // Without this the button would surface a raw SDK error; the account just has no key yet,
  // which is a setup problem the settings page can state plainly.
  cleanupAccountDir();
  await persistEnvSettings(ACCOUNT_SUB, { geminiApiKey: '' });
  const app = await buildApp();
  try {
    const resp = await app.inject({
      method: 'POST',
      url: '/api/system/tts-preview',
      headers: HEADERS_JSON,
      payload: { provider: 'gemini', voice: 'Kore', persona: '沉穩' },
    });
    assert.equal(resp.statusCode, 422);
    assert.equal(resp.json().error.code, 'API_KEY_MISSING');
  } finally {
    await app.close();
    cleanupAccountDir();
  }
});

test('POST /api/system/tts-preview defaults voice and persona so the body can be minimal', async () => {
  // Both are optional: an empty persona box is a legitimate thing to preview (it is what the
  // provider sounds like with no steering at all).
  cleanupAccountDir();
  await persistEnvSettings(ACCOUNT_SUB, { geminiApiKey: '' });
  const app = await buildApp();
  try {
    const resp = await app.inject({
      method: 'POST',
      url: '/api/system/tts-preview',
      headers: HEADERS_JSON,
      payload: { provider: 'gemini' },
    });
    // Reaches the key check rather than failing validation — proving the defaults applied.
    assert.equal(resp.statusCode, 422);
    assert.equal(resp.json().error.code, 'API_KEY_MISSING');
  } finally {
    await app.close();
    cleanupAccountDir();
  }
});

test('POST /api/system/tts-preview works with a non-ASCII voice name (VoAI 佑希)', async () => {
  // VoAI voices are Chinese names; putting one raw in the x-preview-voice header made Node throw
  // ERR_INVALID_CHAR after synthesis had succeeded, so every VoAI preview answered 500.
  const http = await import('node:http');
  const wav = Buffer.concat([
    Buffer.from('RIFF'), Buffer.from([36 + 4, 0, 0, 0]), Buffer.from('WAVEfmt '),
    Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 0xc0, 0x5d, 0, 0, 0x80, 0xbb, 0, 0, 2, 0, 16, 0]),
    Buffer.from('data'), Buffer.from([4, 0, 0, 0, 0, 0, 0, 0]),
  ]);
  const bodies: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.url === '/TTS/Speech') bodies.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'audio/wav' });
      res.end(wav);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  cleanupAccountDir();
  // In memory, not persistEnvSettings: an earlier test has already loaded this account's settings.
  setRuntimeAiSettings(ACCOUNT_SUB, { voaiApiKey: 'voai-key', voaiBaseUrl: `http://127.0.0.1:${port}` });
  const app = await buildApp();
  try {
    const resp = await app.inject({
      method: 'POST',
      url: '/api/system/tts-preview',
      headers: HEADERS_JSON,
      payload: { provider: 'voai', voice: '佑希:聊天' },
    });
    assert.equal(resp.statusCode, 200, resp.body.slice(0, 300));
    assert.equal(decodeURIComponent(String(resp.headers['x-preview-voice'])), '佑希:聊天');
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0]!.speaker, '佑希');
  } finally {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setRuntimeAiSettings(ACCOUNT_SUB, { voaiApiKey: '', voaiBaseUrl: '' });
    cleanupAccountDir();
  }
});
