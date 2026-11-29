/**
 * What the shared weekly quota charges for speech (2026-11-12 review: a 4-page run was charged
 * $0.035 while OpenRouter billed $0.073 for it).
 *
 * - Gemini TTS (direct or through OpenRouter) is billed by audio output tokens, ~25 per second;
 *   the flat $15 per 1M characters it was charged at was about a fifth of the real price.
 * - A TTS preview on a system key used to be neither gated nor charged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type OpenAI from 'openai';
import { db } from '../src/db';
import { estimateTtsCostUsd } from '../src/services/llmUsage';
import { getAccountWeeklyUsage, isDefaultSourceQuotaExceededError, recordDefaultSourceCost } from '../src/services/defaultSourceQuota';
import { runWithAccountId as runWithAccount } from '../src/services/accountContext';
import { setOpenAIClientForTest } from '../src/services/openai';
import { synthesizeTtsPreview } from '../src/services/ttsPreview';

const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) < tol;

test('Gemini TTS via OpenRouter is priced by its audio, matching the real bill', () => {
  // The 2026-11-12 run: 587 characters, 92.8 s of audio; OpenRouter billed ~$0.0467 for it.
  const cost = estimateTtsCostUsd('openrouter', 'google/gemini-3.1-flash-tts-preview', 587, 92.785);
  assert.ok(near(cost, 587e-6 * 1 + 92.785 * 25 * 20e-6), `got ${cost}`);
  assert.ok(cost > 0.045 && cost < 0.05, 'within a few percent of the bill');
});

test('direct Gemini uses the same token pricing; unknown Gemini TTS models are charged conservatively', () => {
  assert.ok(near(estimateTtsCostUsd('gemini', 'gemini-3.1-flash-tts-preview', 100, 10), 100e-6 + 250 * 20e-6));
  assert.ok(near(estimateTtsCostUsd('gemini', 'gemini-9-tts', 100, 10), 100e-6 + 250 * 20e-6));
});

test('without a known duration the audio length is estimated from the text, never priced at zero', () => {
  const cost = estimateTtsCostUsd('openrouter', 'google/gemini-3.1-flash-tts-preview', 500, null);
  assert.ok(near(cost, 500e-6 + (500 / 5) * 25 * 20e-6));
});

test('OpenAI models keep their own pricing; audio.cpp stays free', () => {
  assert.ok(near(estimateTtsCostUsd('openai', 'tts-1', 1_000_000), 15));
  assert.ok(near(estimateTtsCostUsd('openai', 'tts-1-hd', 1_000_000), 30));
  assert.ok(near(estimateTtsCostUsd('cgu-air', 'gpt-4o-mini-tts', 1000, 60), 1000 * 0.6e-6 + 0.015));
  assert.ok(near(estimateTtsCostUsd('openrouter', 'minimax/speech-2.8-turbo', 1_000_000), 15), 'per-character OpenRouter models');
  assert.equal(estimateTtsCostUsd('audiocpp', 'audiocpp:qwen3', 1_000_000, 600), 0);
});

function stubOpenRouterSpeech(): { calls: () => number } {
  let calls = 0;
  setOpenAIClientForTest({
    audio: {
      speech: {
        create: async () => {
          calls += 1;
          return { headers: new Headers({ 'content-type': 'audio/pcm;rate=24000' }), arrayBuffer: async () => new ArrayBuffer(4800) };
        },
      },
    },
  } as unknown as OpenAI);
  return { calls: () => calls };
}

test('a TTS preview on a system key is charged to the shared quota, and refused once it is spent', async () => {
  const account = 'tts-preview-quota-01';
  db.prepare(`DELETE FROM account_weekly_usage WHERE account_id = ?`).run(account);
  const stub = stubOpenRouterSpeech();
  try {
    await runWithAccount(account, () => synthesizeTtsPreview({ provider: 'openrouter', speaker: '1', voice: '', persona: '' }));
    assert.equal(stub.calls(), 1);
    assert.ok(getAccountWeeklyUsage(account).costUsd > 0, 'the preview was charged');

    recordDefaultSourceCost(account, 100);
    await assert.rejects(
      runWithAccount(account, () => synthesizeTtsPreview({ provider: 'openrouter', speaker: '1', voice: '', persona: '' })),
      (err: unknown) => isDefaultSourceQuotaExceededError(err),
    );
    assert.equal(stub.calls(), 1, 'no request once the budget is spent');
  } finally {
    setOpenAIClientForTest(null);
    db.prepare(`DELETE FROM account_weekly_usage WHERE account_id = ?`).run(account);
  }
});
