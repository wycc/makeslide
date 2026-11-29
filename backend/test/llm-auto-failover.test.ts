/**
 * When the selected LLM provider is down (5xx / connection error after the SDK's retries) or
 * refuses for good (key, quota), the call moves on instead of stopping — the configured secondary
 * first, then the system's default OpenRouter (metered by the shared weekly quota), nothing else. 2026-11-12: CGU Air's
 * gateway answered every model with 503 and the prompt outline chat simply failed, although the
 * system OpenRouter key was set.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { APIError, APIConnectionError, APIUserAbortError } from 'openai';
import { config } from '../src/config';
import { setRuntimeAiSettings, getRuntimeAiSettings } from '../src/services/aiSettings';
import { runWithAccountId } from '../src/services/accountContext';
import {
  callChatJSON,
  isProviderUnavailableError,
  llmFailoverChain,
  resetLlmProviderCooldownForTest,
  shouldFailOverLlm,
} from '../src/services/openai';

type MutableKeys = { openaiApiKey: string; geminiApiKey: string; openrouterApiKey: string; cguAirApiKey: string };
const mutable = config as unknown as MutableKeys;

async function withSystemKeys(keys: Partial<MutableKeys>, fn: () => Promise<void> | void): Promise<void> {
  const saved: MutableKeys = { openaiApiKey: mutable.openaiApiKey, geminiApiKey: mutable.geminiApiKey, openrouterApiKey: mutable.openrouterApiKey, cguAirApiKey: mutable.cguAirApiKey };
  Object.assign(mutable, { openaiApiKey: '', geminiApiKey: '', openrouterApiKey: '', cguAirApiKey: '' }, keys);
  try { await fn(); } finally { Object.assign(mutable, saved); }
}

test('isProviderUnavailableError: 5xx, 429, connection errors and gone models — not bad requests or cancels', () => {
  assert.equal(isProviderUnavailableError(new APIError(503, {}, 'Service Unavailable', undefined)), true);
  assert.equal(isProviderUnavailableError(new APIError(502, {}, 'Bad gateway', undefined)), true);
  assert.equal(isProviderUnavailableError(new APIError(429, { code: 'rate_limit_exceeded' }, 'Rate limit', undefined)), true);
  assert.equal(isProviderUnavailableError(new APIConnectionError({ message: 'Connection error.' })), true);
  assert.equal(isProviderUnavailableError(new APIError(404, { message: 'The model `gpt-x` does not exist' }, undefined, undefined)), true);
  assert.equal(isProviderUnavailableError(new Error('Gemini request failed: HTTP 503')), true);
  assert.equal(isProviderUnavailableError(new Error('fetch failed')), true);
  assert.equal(isProviderUnavailableError(new APIError(400, { code: 'invalid_request_error' }, 'Missing parameter', undefined)), false);
  assert.equal(isProviderUnavailableError(new APIUserAbortError()), false);
  assert.equal(isProviderUnavailableError(new Error('OpenAI returned invalid JSON after 2 attempts: x')), false);
  assert.equal(shouldFailOverLlm(new APIError(401, {}, 'Incorrect API key', undefined)), true);
  // Any error the provider returned fails over (2026-11-13); a cancel and our own validation do not.
  assert.equal(shouldFailOverLlm(new APIError(400, { code: 'invalid_request_error' }, 'Missing parameter', undefined)), true);
  assert.equal(shouldFailOverLlm(new APIError(404, {}, '不支援 POST /v1/chat/completions', undefined)), true);
  assert.equal(shouldFailOverLlm(new APIUserAbortError()), false);
  assert.equal(shouldFailOverLlm(new Error('OpenAI returned invalid JSON after 2 attempts: x')), false);
});

test('failover chain: selected, secondary, then only OpenRouter — other keyed providers are not picked', async () => {
  await withSystemKeys({ openrouterApiKey: 'sys-or', geminiApiKey: 'sys-gemini' }, () => {
    resetLlmProviderCooldownForTest();
    const account = 'llm-auto-failover-chain-01';
    setRuntimeAiSettings(account, { llmProvider: 'cgu-air', secondaryLlmProvider: '', cguAirApiKey: 'own-cgu', openaiApiKey: 'own-openai' });
    const settings = getRuntimeAiSettings(account);
    assert.deepEqual(llmFailoverChain(settings, 'cgu-air', account), ['cgu-air', 'openrouter']);

    const withSecondary = 'llm-auto-failover-chain-02';
    setRuntimeAiSettings(withSecondary, { llmProvider: 'cgu-air', secondaryLlmProvider: 'gemini', cguAirApiKey: 'own-cgu' });
    assert.deepEqual(llmFailoverChain(getRuntimeAiSettings(withSecondary), 'cgu-air', withSecondary), ['cgu-air', 'gemini', 'openrouter']);
  });
  await withSystemKeys({ geminiApiKey: 'sys-gemini' }, () => {
    const noOpenRouter = 'llm-auto-failover-chain-03';
    setRuntimeAiSettings(noOpenRouter, { llmProvider: 'cgu-air', secondaryLlmProvider: '', cguAirApiKey: 'own-cgu', openrouterApiKey: '' });
    assert.deepEqual(llmFailoverChain(getRuntimeAiSettings(noOpenRouter), 'cgu-air', noOpenRouter), ['cgu-air'], 'no OpenRouter key anywhere: nothing to fall back to');
  });
});

test('CGU Air answering 503: the call is answered by OpenRouter, and CGU Air is tried last for a while', async () => {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    req.resume();
    req.on('end', () => {
      if (req.url?.startsWith('/cgu/')) {
        res.writeHead(503, { 'content-type': 'text/html', 'x-should-retry': 'false' });
        res.end('<h1>Service Unavailable</h1>');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'or-model',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"answer":"ok"}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await withSystemKeys({}, async () => {
      resetLlmProviderCooldownForTest();
      const account = 'llm-auto-failover-e2e-01';
      setRuntimeAiSettings(account, {
        llmProvider: 'cgu-air', secondaryLlmProvider: '',
        cguAirApiKey: 'own-cgu', cguAirBaseUrl: `${base}/cgu/v1`, cguAirLlmModel: 'gpt-6-luna',
        openrouterApiKey: 'own-or', openrouterBaseUrl: `${base}/or/v1`, openrouterLlmModel: 'or-model',
      });
      const schema = z.object({ answer: z.string() });
      const result = await runWithAccountId(account, () =>
        callChatJSON({ label: 'test', messages: [{ role: 'user', content: 'hi' }], schema }));
      assert.equal(result.data.answer, 'ok');
      assert.ok(hits.some((u) => u.startsWith('/cgu/')), 'CGU Air was tried first');
      assert.ok(hits.some((u) => u.startsWith('/or/')), 'then OpenRouter');

      // Within the cooldown CGU Air goes to the back of the chain, so the next call does not wait on it.
      assert.deepEqual(llmFailoverChain(getRuntimeAiSettings(account), 'cgu-air', account), ['openrouter', 'cgu-air']);
    });
  } finally {
    resetLlmProviderCooldownForTest();
    server.close();
  }
});
