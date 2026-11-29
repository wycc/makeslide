/**
 * When the selected TTS provider has no key at all (and no secondary with a key is configured),
 * speech automatically uses a provider that has one — the account's own keys first, then a system
 * key (in practice OpenRouter's, metered by the shared weekly quota). 2026-11-12: an account on
 * TTS "openai" with no OpenAI key anywhere got no audio although the system OpenRouter key was set.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config';
import { persistEnvSettings, setRuntimeAiSettings, getRuntimeAiSettings } from '../src/services/aiSettings';
import {
  effectiveTtsProvider,
  getTtsRuntimeAiSettings,
  ttsAutoFallbackProvider,
  ttsAvailability,
  ttsRuntimeFallbackProvider,
} from '../src/services/providerAvailability';

type MutableKeys = { openaiApiKey: string; geminiApiKey: string; openrouterApiKey: string; cguAirApiKey: string };
const mutable = config as unknown as MutableKeys;

/** Runs `fn` with the given system keys; per-account caches are created inside, so they see them. */
async function withSystemKeys(keys: Partial<MutableKeys>, fn: () => Promise<void> | void): Promise<void> {
  const saved: MutableKeys = { openaiApiKey: mutable.openaiApiKey, geminiApiKey: mutable.geminiApiKey, openrouterApiKey: mutable.openrouterApiKey, cguAirApiKey: mutable.cguAirApiKey };
  Object.assign(mutable, { openaiApiKey: '', geminiApiKey: '', openrouterApiKey: '', cguAirApiKey: '' }, keys);
  try { await fn(); } finally { Object.assign(mutable, saved); }
}

test('no key for the selected TTS provider: speech moves to the system OpenRouter key and stays enabled', async () => {
  await withSystemKeys({ openrouterApiKey: 'sys-or' }, () => {
    const account = 'tts-fallback-system-01';
    setRuntimeAiSettings(account, { ttsProvider: 'openai', secondaryTtsProvider: '' });
    const settings = getRuntimeAiSettings(account);
    assert.equal(ttsAutoFallbackProvider(settings, account), 'openrouter');
    assert.equal(effectiveTtsProvider(settings, account), 'openrouter');
    assert.equal(getTtsRuntimeAiSettings(account).ttsProvider, 'openrouter', 'synthesis, voices and script style all see it');
    assert.equal(getRuntimeAiSettings(account).ttsProvider, 'openai', 'the saved choice is untouched');
    const availability = ttsAvailability(account);
    assert.equal(availability.enabled, true);
    assert.equal(availability.fallbackProvider, 'openrouter');
  });
});

test('no substitute when the selected provider has a key, or a secondary with a key is configured', async () => {
  await withSystemKeys({ openrouterApiKey: 'sys-or', geminiApiKey: 'sys-gemini' }, () => {
    const own = 'tts-fallback-has-key-01';
    setRuntimeAiSettings(own, { ttsProvider: 'gemini', secondaryTtsProvider: '' });
    assert.equal(ttsAutoFallbackProvider(getRuntimeAiSettings(own), own), null);

    const secondary = 'tts-fallback-secondary-01';
    setRuntimeAiSettings(secondary, { ttsProvider: 'openai', secondaryTtsProvider: 'gemini' });
    assert.equal(ttsAutoFallbackProvider(getRuntimeAiSettings(secondary), secondary), null, 'the regular failover handles it');
  });
});

test('the account\'s own key wins over the system OpenRouter key', async () => {
  const account = 'tts-fallback-own-01';
  const dir = path.join(config.repoRoot, 'accounts', account);
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    await withSystemKeys({ openrouterApiKey: 'sys-or' }, async () => {
      await persistEnvSettings(account, { geminiApiKey: 'own-gemini' });
      setRuntimeAiSettings(account, { ttsProvider: 'cgu-air', secondaryTtsProvider: '', geminiApiKey: 'own-gemini' });
      assert.equal(ttsAutoFallbackProvider(getRuntimeAiSettings(account), account), 'gemini');
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nothing usable anywhere: speech stays disabled, as before', async () => {
  await withSystemKeys({}, () => {
    const account = 'tts-fallback-none-01';
    setRuntimeAiSettings(account, { ttsProvider: 'openai', secondaryTtsProvider: '' });
    const availability = ttsAvailability(account);
    assert.equal(availability.fallbackProvider, null);
    assert.equal(availability.enabled, false);
  });
});

test('a selected provider that has a key but fails at run time still falls back to OpenRouter', async () => {
  // 2026-11-13: TTS "cgu-air" with a CGU Air key answered 404 for /v1/audio/speech on every page.
  await withSystemKeys({ openrouterApiKey: 'sys-or', cguAirApiKey: 'sys-cgu' }, () => {
    const account = 'tts-runtime-fallback-01';
    setRuntimeAiSettings(account, { ttsProvider: 'cgu-air', secondaryTtsProvider: '' });
    const settings = getRuntimeAiSettings(account);
    assert.equal(ttsAutoFallbackProvider(settings, account), null, 'has a key, so no up-front substitute');
    assert.equal(ttsRuntimeFallbackProvider(settings, ['cgu-air'], account), 'openrouter');
    assert.equal(ttsRuntimeFallbackProvider(settings, ['cgu-air', 'openrouter'], account), null, 'nothing left to try');
  });
});

test('run-time fallback skips providers already tried and prefers the account\'s own key', async () => {
  const account = 'tts-runtime-fallback-own-01';
  const dir = path.join(config.repoRoot, 'accounts', account);
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    await withSystemKeys({ openrouterApiKey: 'sys-or', openaiApiKey: 'sys-openai' }, async () => {
      await persistEnvSettings(account, { geminiApiKey: 'own-gemini' });
      setRuntimeAiSettings(account, { ttsProvider: 'cgu-air', secondaryTtsProvider: 'openai', cguAirApiKey: 'own-cgu', geminiApiKey: 'own-gemini' });
      const settings = getRuntimeAiSettings(account);
      assert.equal(ttsRuntimeFallbackProvider(settings, ['cgu-air', 'openai'], account), 'gemini');
      assert.equal(ttsRuntimeFallbackProvider(settings, ['cgu-air', 'openai', 'gemini'], account), 'openrouter');
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
