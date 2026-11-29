import test from 'node:test';
import assert from 'node:assert/strict';
import type OpenAI from 'openai';
import { setOpenAIClientForTest } from '../src/services/openai';
import {
  CGU_AIR_FALLBACK_LLM_MODELS,
  invalidateCguAirModelCache,
  isCguAirChatModel,
  listCguAirLlmModels,
} from '../src/services/cguAirModels';

function stubModels(ids: Array<[string, string]>): { calls: () => number } {
  let calls = 0;
  setOpenAIClientForTest({
    models: {
      list: async () => {
        calls += 1;
        return { data: ids.map(([id, owned_by]) => ({ id, owned_by, object: 'model', created: 0 })) };
      },
    },
  } as unknown as OpenAI);
  return { calls: () => calls };
}

test('embedding and other non-chat models are left out of the menu', () => {
  assert.equal(isCguAirChatModel('bge-m3'), false);
  assert.equal(isCguAirChatModel('text-embedding-3-small'), false);
  assert.equal(isCguAirChatModel('gpt-6-sol'), true);
  assert.equal(isCguAirChatModel('nemotron-3.5-bolt-74b-a9b'), true);
});

test('lists CGU Air /models live, without non-chat models or duplicates, and caches per account', async () => {
  const account = 'cgu-air-models-live-01';
  invalidateCguAirModelCache(account);
  const stub = stubModels([['gpt-6-sol', 'openai'], ['bge-m3', 'local'], ['gpt-oss-120b', 'local'], ['gpt-6-sol', 'openai']]);
  try {
    const list = await listCguAirLlmModels(account);
    assert.equal(list.source, 'live');
    assert.deepEqual(list.models, [{ id: 'gpt-6-sol', owned_by: 'openai' }, { id: 'gpt-oss-120b', owned_by: 'local' }]);
    await listCguAirLlmModels(account);
    assert.equal(stub.calls(), 1, 'second read served from the cache');
    invalidateCguAirModelCache(account);
    await listCguAirLlmModels(account);
    assert.equal(stub.calls(), 2, 'a key change (invalidate) reads again');
  } finally {
    setOpenAIClientForTest(null);
    invalidateCguAirModelCache(account);
  }
});

test('falls back to the built-in list when CGU Air cannot be read, and does not cache the failure', async () => {
  const account = 'cgu-air-models-fallback-01';
  invalidateCguAirModelCache(account);
  setOpenAIClientForTest({
    models: { list: async () => { throw new Error('401 invalid key sk-secret123456789'); } },
  } as unknown as OpenAI);
  try {
    const list = await listCguAirLlmModels(account);
    assert.equal(list.source, 'fallback');
    assert.deepEqual(list.models, [...CGU_AIR_FALLBACK_LLM_MODELS]);
    assert.ok(list.error && !list.error.includes('sk-secret123456789'), 'keys are masked in the error');
    stubModels([['gpt-6-sol', 'openai']]);
    assert.equal((await listCguAirLlmModels(account)).source, 'live', 'next read retries');
  } finally {
    setOpenAIClientForTest(null);
    invalidateCguAirModelCache(account);
  }
});
