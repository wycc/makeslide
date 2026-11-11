/**
 * One shared weekly quota covers every use of a system key — LLM, TTS and images, including the
 * OpenRouter images that stand in for CGU Air's missing gpt-image. Default $5 per account per week.
 *
 * Review that motivated this (2026-11-11): the quota only priced gpt-4o* and old Gemini models, so
 * LLM calls on the models actually in use recorded $0, and images on system keys were never
 * metered at all — on demo16 `account_weekly_usage` had not a single row.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ImagesResponse } from 'openai/resources/images';
import { db } from '../src/db';
import {
  getAccountWeeklyUsage,
  getDefaultSourceWeeklyQuotaUsd,
  isDefaultSourceQuotaExceededError,
  recordDefaultSourceCost,
  weekStartIso,
} from '../src/services/defaultSourceQuota';
import {
  LLM_QUOTA_FALLBACK_PRICE_PER_1M_TOKENS,
  estimateImageCostForQuotaUsd,
  estimateLlmCostForQuotaUsd,
} from '../src/services/llmUsage';
import { getImageClient, meteredDefaultSourceImages, resolveCguAirImageFallback } from '../src/services/openai';
import { setRuntimeAiSettings } from '../src/services/aiSettings';
import type { ImageApiClient } from '../src/services/imageAdapters';

function clear(accountId: string): void {
  db.prepare(`DELETE FROM account_weekly_usage WHERE account_id = ?`).run(accountId);
}

function fakeClient(cost: number | undefined): { client: ImageApiClient; calls: () => number } {
  let calls = 0;
  const respond = async (): Promise<ImagesResponse> => {
    calls += 1;
    return { created: 0, data: [{ b64_json: 'QQ==' }], ...(cost === undefined ? {} : { usage: { cost } as never }) };
  };
  return { client: { images: { generate: respond, edit: respond } }, calls: () => calls };
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test('the shared weekly quota defaults to $5', () => {
  assert.equal(getDefaultSourceWeeklyQuotaUsd(), 5);
});

test('LLM models missing from the price table are still charged (at the fallback rate), not $0', () => {
  const usage = { prompt_tokens: 1_000_000, completion_tokens: 100_000 };
  const p = LLM_QUOTA_FALLBACK_PRICE_PER_1M_TOKENS;
  assert.ok(near(estimateLlmCostForQuotaUsd('gpt-6-sol', usage), p.input + 0.1 * p.output));
  assert.ok(near(estimateLlmCostForQuotaUsd('gpt-4o-mini', usage), 0.15 + 0.06), 'known models keep their price');
});

test('image estimate: by quality, scaled by pixels, medium when unspecified', () => {
  assert.ok(near(estimateImageCostForQuotaUsd({ quality: 'low', size: '1024x1024' }), 0.011));
  assert.ok(near(estimateImageCostForQuotaUsd({ quality: 'low', size: '1536x1024' }), 0.011 * 1.5));
  assert.ok(near(estimateImageCostForQuotaUsd({}), 0.042));
});

test('metered images charge the shared quota: the reported cost when present, else the estimate', async () => {
  const accountId = 'image-quota-metered-01';
  clear(accountId);
  await meteredDefaultSourceImages(fakeClient(0.00507).client, accountId).images.generate({ model: 'openai/gpt-image-2', prompt: 'p' } as never);
  assert.ok(near(getAccountWeeklyUsage(accountId).costUsd, 0.00507));
  await meteredDefaultSourceImages(fakeClient(undefined).client, accountId).images.edit({ model: 'gpt-image-2', prompt: 'p', image: [], quality: 'low', size: '1024x1024' } as never);
  assert.ok(near(getAccountWeeklyUsage(accountId).costUsd, 0.00507 + 0.011));
  clear(accountId);
});

test('LLM/TTS spending and image spending share one budget: once it is spent, images are refused too', async () => {
  const accountId = 'image-quota-shared-01';
  clear(accountId);
  recordDefaultSourceCost(accountId, 5); // e.g. a week of LLM + TTS on system keys
  const fake = fakeClient(0.01);
  await assert.rejects(
    meteredDefaultSourceImages(fake.client, accountId).images.generate({ model: 'openai/gpt-image-2', prompt: 'p' } as never),
    (err: Error) => isDefaultSourceQuotaExceededError(err) && /\$5\.00 \/ \$5\.00/.test(err.message),
  );
  assert.equal(fake.calls(), 0, 'no request once the budget is spent');
  const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  assert.notEqual(weekStartIso(nextWeek), weekStartIso(new Date()));
  assert.equal(getAccountWeeklyUsage(accountId, nextWeek).remainingUsd, 5);
  clear(accountId);
});

test('getImageClient meters a system key but not the account\'s own key or a local Qwen service', async () => {
  const accountId = 'image-quota-routing-01';
  clear(accountId);
  // Runtime settings set here count as the account's own (setRuntimeAiSettings writes overrides),
  // so an own OpenRouter key: the client is used as is, nothing is charged.
  setRuntimeAiSettings(accountId, { llmProvider: 'cgu-air', imageProvider: 'qwen', qwenImageBackend: 'local', qwenApiKey: '' });
  const local = getImageClient(accountId);
  assert.equal(local.provider, 'qwen');
  assert.equal(getAccountWeeklyUsage(accountId).costUsd, 0);
  clear(accountId);
});

test('automatic CGU Air substitute prefers the account\'s own keys over the system OpenRouter key', () => {
  const settings = { cguAirImageFallback: '' as const, openrouterApiKey: 'sys-or', openaiApiKey: 'own-openai', geminiApiKey: '' };
  assert.equal(resolveCguAirImageFallback(settings, (p) => p === 'openai'), 'openai');
  assert.equal(resolveCguAirImageFallback(settings, () => false), 'openrouter');
});
