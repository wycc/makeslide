import test from 'node:test';
import assert from 'node:assert/strict';
import { APIError, APIUserAbortError } from 'openai';
import { config } from '../src/config';
import { CGU_AIR_DEFAULT_IMAGE_MODEL, GEMINI_DEFAULT_IMAGE_MODEL, QWEN_DEFAULT_IMAGE_MODEL, setRuntimeAiSettings } from '../src/services/aiSettings';
import { isApiKeyMissingError } from '../src/services/apiKeyErrors';
import { failOverImageTarget, getImageClient, openRouterDefaultImageModel, resolveCguAirImageFallback } from '../src/services/openai';
import { setLlmUsageContext, setStickyLlmProvider } from '../src/services/llmUsage';

test('getImageClient routes images through the selected CGU Air provider + its image model', () => {
  const accountId = 'image-client-cguair-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'cgu-air',
    cguAirApiKey: 'sk-cgu-air-test',
    cguAirBaseUrl: 'https://air.example.test/v1',
    cguAirImageModel: 'cgu-image-model-x',
    // Explicitly keep CGU Air: automatic mode would hand images to a substitute when one has a key.
    cguAirImageFallback: 'cgu-air',
  });

  const { provider, model } = getImageClient(accountId);
  assert.equal(provider, 'cgu-air', 'image provider should follow the selected LLM provider');
  assert.equal(model, 'cgu-image-model-x');
});

test('getImageClient falls back to the CGU Air default image model when the CGU Air image model is unset', () => {
  const accountId = 'image-client-cguair-fallback-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'cgu-air',
    cguAirApiKey: 'sk-cgu-air-test',
    cguAirBaseUrl: 'https://air.example.test/v1',
    cguAirImageModel: '',
    // Explicitly keep CGU Air: automatic mode would hand images to a substitute when one has a key.
    cguAirImageFallback: 'cgu-air',
  });

  const { provider, model } = getImageClient(accountId);
  assert.equal(provider, 'cgu-air');
  // Not the OpenAI image model: CGU Air does not serve every OpenAI model name (it rejects
  // gpt-image-2.5-flare), so reusing OPENAI_IMAGE_MODEL broke image generation there.
  assert.equal(model, CGU_AIR_DEFAULT_IMAGE_MODEL);
  assert.equal(model, 'gpt-image-2');
});

test('getImageClient uses OpenAI + the OpenAI image model when OpenAI is selected', () => {
  const accountId = 'image-client-openai-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'openai',
    openaiApiKey: 'sk-openai-test',
  });

  const { provider, model } = getImageClient(accountId);
  assert.equal(provider, 'openai');
  assert.equal(model, config.openaiImageModel);
});

test('getImageClient falls back to OpenAI for Gemini, which has no OpenAI-compatible Images API', () => {
  const accountId = 'image-client-gemini-fallback-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'gemini',
    openaiApiKey: 'sk-openai-test',
  });

  const { provider, model } = getImageClient(accountId);
  assert.equal(provider, 'openai', 'gemini cannot generate images here, so fall back to OpenAI');
  assert.equal(model, config.openaiImageModel);
});

test('getImageClient falls back to OpenAI for OpenRouter, which has no OpenAI-compatible Images API', () => {
  const accountId = 'image-client-openrouter-fallback-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'openrouter',
    openrouterApiKey: 'sk-openrouter-test',
    openrouterBaseUrl: 'https://openrouter.ai/api/v1',
    // Even with an OpenRouter image model configured, OpenRouter has no /v1/images/* endpoints,
    // so image generation/inpaint must be routed to OpenAI rather than sent to OpenRouter.
    openrouterImageModel: 'some/openrouter-image-model',
    openaiApiKey: 'sk-openai-test',
  });

  const { provider, model } = getImageClient(accountId);
  assert.equal(provider, 'openai', 'openrouter cannot serve the Images API here, so fall back to OpenAI');
  assert.equal(model, config.openaiImageModel, 'and it uses the OpenAI image model, not the OpenRouter one');
});

test('getImageClient follows the run-sticky failover provider once a run has failed over', () => {
  const accountId = 'image-client-sticky-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'openai',
    openaiApiKey: 'sk-openai-test',
    secondaryLlmProvider: 'cgu-air',
    cguAirApiKey: 'sk-cgu-air-test',
    cguAirImageModel: 'cgu-image-model-sticky',
    cguAirImageFallback: 'cgu-air',
  });
  // Reset to a clean context before and after so this test's sticky state can't leak into
  // sibling tests (setLlmUsageContext uses AsyncLocalStorage#enterWith, which — unlike #run —
  // has no automatic scoping back out once this synchronous test body returns).
  setLlmUsageContext({});
  try {
    assert.equal(getImageClient(accountId).provider, 'openai', 'no failover yet — uses the primary provider');
    setStickyLlmProvider('cgu-air');
    const { provider, model } = getImageClient(accountId);
    assert.equal(provider, 'cgu-air', 'once sticky, image generation should follow the failover choice');
    assert.equal(model, 'cgu-image-model-sticky');
  } finally {
    setLlmUsageContext({});
  }
});

test('failOverImageTarget: the secondary first, then any provider with a key, then nothing — never after a cancel', () => {
  // 2026-11-13: students left the default OpenAI provider with a CGU Air key in the OpenAI box —
  // `401 Incorrect API key` — and whole decks failed although an OpenRouter key was there.
  const accountId = 'image-client-failover-chain-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'openai',
    openaiApiKey: 'sk-mercury-in-the-wrong-box',
    secondaryLlmProvider: 'cgu-air',
    cguAirApiKey: 'sk-cgu-air-test',
    cguAirImageFallback: 'cgu-air',
    openrouterApiKey: 'sk-or-test',
    imageProvider: '',
  });
  setLlmUsageContext({});
  try {
    const badKey = new APIError(401, {}, 'Incorrect API key provided', undefined);
    assert.equal(failOverImageTarget(accountId, new APIUserAbortError(), ['openai']), null, 'a cancel stays a cancel');

    const second = failOverImageTarget(accountId, badKey, ['openai']);
    assert.equal(second?.provider, 'cgu-air', 'the configured secondary first');

    const noCredits = new APIError(429, {}, 'You have no credits remaining', undefined);
    const third = failOverImageTarget(accountId, noCredits, ['openai', 'cgu-air']);
    assert.equal(third?.provider, 'openrouter', 'then a provider with a key, whatever the error');
    assert.equal(getImageClient(accountId).provider, 'openrouter', 'and the rest of the run stays there');

    assert.equal(failOverImageTarget(accountId, badKey, ['openai', 'cgu-air', 'openrouter', 'gemini']), null, 'nothing left to try');
  } finally {
    setLlmUsageContext({});
  }
});

// ── Image provider setting (user request, 2026-09-22): OpenAI / Gemini (Nano Banana 2) / Qwen-Image ──

test('an explicit image provider pins images to that service, whatever the LLM provider is', () => {
  const accountId = 'image-client-pinned-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'cgu-air',
    cguAirApiKey: 'sk-cgu-air-test',
    geminiApiKey: 'AIza-test',
    qwenApiKey: 'sk-qwen-test',
    openaiApiKey: 'sk-openai-test',
    imageProvider: 'gemini',
  });
  let target = getImageClient(accountId);
  assert.equal(target.provider, 'gemini');
  assert.equal(target.model, GEMINI_DEFAULT_IMAGE_MODEL, 'Nano Banana 2 by default');
  assert.equal(typeof target.client.images.generate, 'function');
  assert.equal(typeof target.client.images.edit, 'function');

  setRuntimeAiSettings(accountId, { imageProvider: 'qwen', qwenImageModel: '' });
  target = getImageClient(accountId);
  assert.equal(target.provider, 'qwen');
  assert.equal(target.model, QWEN_DEFAULT_IMAGE_MODEL);

  setRuntimeAiSettings(accountId, { imageProvider: 'qwen', qwenImageModel: 'qwen-image-3.0-pro' });
  assert.equal(getImageClient(accountId).model, 'qwen-image-3.0-pro', 'the configured model wins');

  setRuntimeAiSettings(accountId, { imageProvider: 'openai', openaiImageModel: '' });
  target = getImageClient(accountId);
  assert.equal(target.provider, 'openai', 'pinned to OpenAI even though the LLM is CGU Air');
  assert.equal(target.model, config.openaiImageModel);

  setRuntimeAiSettings(accountId, { imageProvider: 'openai', openaiImageModel: 'gpt-image-2.5' });
  assert.equal(getImageClient(accountId).model, 'gpt-image-2.5', 'per-account OpenAI image model');

  setRuntimeAiSettings(accountId, { imageProvider: '', cguAirImageFallback: 'cgu-air' });
  assert.equal(getImageClient(accountId).provider, 'cgu-air', "'' = follow the LLM provider, as before");
  setRuntimeAiSettings(accountId, { cguAirImageFallback: '' });
  assert.equal(getImageClient(accountId).provider, 'openai', 'automatic CGU Air substitute: first provider with a key');
});

test('a pinned Gemini / Qwen image provider without its key fails as a missing-key error, not a 401 later', () => {
  const accountId = 'image-client-pinned-nokey-01';
  setRuntimeAiSettings(accountId, { llmProvider: 'openai', openaiApiKey: 'sk-openai-test', imageProvider: 'gemini', geminiApiKey: '' });
  assert.throws(() => getImageClient(accountId), (err: unknown) => isApiKeyMissingError(err) && /GEMINI_API_KEY/.test((err as Error).message));
  setRuntimeAiSettings(accountId, { imageProvider: 'qwen', qwenImageBackend: 'dashscope', qwenApiKey: '' });
  assert.throws(() => getImageClient(accountId), (err: unknown) => isApiKeyMissingError(err) && /QWEN_API_KEY/.test((err as Error).message));
  // The local / remote service needs no key (a --token is optional), so it resolves without one.
  setRuntimeAiSettings(accountId, { imageProvider: 'qwen', qwenImageBackend: 'local', qwenApiKey: '' });
  assert.equal(getImageClient(accountId).provider, 'qwen');
});

test('a pinned image provider skips the LLM secondary but still falls back to a provider with a key', () => {
  const accountId = 'image-client-pinned-failover-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'openai',
    openaiApiKey: 'sk-openai-test',
    secondaryLlmProvider: 'cgu-air',
    cguAirApiKey: 'sk-cgu-air-test',
    imageProvider: 'gemini',
    geminiApiKey: 'AIza-test',
    openrouterApiKey: 'sk-or-test',
  });
  setLlmUsageContext({});
  try {
    setStickyLlmProvider('cgu-air');
    assert.equal(getImageClient(accountId).provider, 'gemini', 'a sticky LLM failover does not move pinned images');
    const permanentErr = new APIError(403, { code: 'account_deactivated' }, 'nope', undefined);
    assert.equal(failOverImageTarget(accountId, permanentErr, ['gemini'])?.provider, 'openrouter');
  } finally {
    setLlmUsageContext({});
  }
});

// CGU Air no longer serves gpt-image (2026-11-11): with CGU Air as the LLM and no pinned image
// provider, images go to a substitute instead of failing every slide.

test('resolveCguAirImageFallback: explicit choice wins, automatic takes the first provider with a key', () => {
  const keys = { openrouterApiKey: '', openaiApiKey: '', geminiApiKey: '' };
  assert.equal(resolveCguAirImageFallback({ ...keys, cguAirImageFallback: 'cgu-air', openrouterApiKey: 'k' }), null);
  assert.equal(resolveCguAirImageFallback({ ...keys, cguAirImageFallback: 'qwen' }), 'qwen');
  assert.equal(resolveCguAirImageFallback({ ...keys, cguAirImageFallback: '', openrouterApiKey: 'k', openaiApiKey: 'k' }), 'openrouter');
  assert.equal(resolveCguAirImageFallback({ ...keys, cguAirImageFallback: '', openaiApiKey: 'k', geminiApiKey: 'k' }), 'openai');
  assert.equal(resolveCguAirImageFallback({ ...keys, cguAirImageFallback: '', geminiApiKey: 'k' }), 'gemini');
  assert.equal(resolveCguAirImageFallback({ ...keys, cguAirImageFallback: '' }), null, 'no key anywhere keeps the old CGU Air route');
});

test('getImageClient sends CGU Air images to OpenRouter with the OpenAI image model under its OpenRouter name', () => {
  const accountId = 'image-client-cguair-substitute-01';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'cgu-air',
    cguAirApiKey: 'sk-cgu-air-test',
    openrouterApiKey: 'sk-or-test',
    cguAirImageFallback: 'openrouter',
    openrouterImageModel: '',
  });
  const target = getImageClient(accountId);
  assert.equal(target.provider, 'openrouter');
  assert.equal(target.model, openRouterDefaultImageModel());
  assert.match(target.model, /^openai\//);

  setRuntimeAiSettings(accountId, { openrouterImageModel: 'qwen/qwen-image-3' });
  assert.equal(getImageClient(accountId).model, 'qwen/qwen-image-3');
});

test('the CGU Air substitute does not apply once the run has failed over off CGU Air, nor to a pinned provider', () => {
  const accountId = 'image-client-cguair-substitute-02';
  setRuntimeAiSettings(accountId, {
    llmProvider: 'cgu-air',
    secondaryLlmProvider: 'openai',
    openaiApiKey: 'sk-openai-test',
    openrouterApiKey: 'sk-or-test',
    cguAirImageFallback: 'openrouter',
    imageProvider: '',
  });
  setLlmUsageContext({});
  try {
    setStickyLlmProvider('openai');
    assert.equal(getImageClient(accountId).provider, 'openai', 'after failover images follow the sticky provider');
  } finally {
    setLlmUsageContext({});
  }
  setRuntimeAiSettings(accountId, { imageProvider: 'openai' });
  assert.equal(getImageClient(accountId).provider, 'openai', 'a pinned provider ignores the CGU Air substitute');
});

test('an OpenRouter image target without a key is a missing-key error naming OpenRouter', () => {
  const accountId = 'image-client-openrouter-nokey-01';
  setRuntimeAiSettings(accountId, { llmProvider: 'cgu-air', openrouterApiKey: '', imageProvider: 'openrouter' });
  assert.throws(() => getImageClient(accountId), (err: unknown) => isApiKeyMissingError(err) && /OpenRouter/.test(String((err as Error).message)));
});

test('openRouterDefaultImageModel qualifies a bare OpenAI model name and leaves a qualified one alone', () => {
  assert.equal(openRouterDefaultImageModel('gpt-image-2'), 'openai/gpt-image-2');
  assert.equal(openRouterDefaultImageModel('qwen/qwen-image-3'), 'qwen/qwen-image-3');
});

test('after the LLM fails over from CGU Air to OpenRouter with no OpenAI key anywhere, images go to OpenRouter, not OpenAI', () => {
  // 2026-11-12: upload qaRqxrGaaF — CGU Air answered 503, the run moved to the system OpenRouter
  // key, and the page images that followed were sent to OpenAI: ApiKeyMissingError.
  const mutable = config as unknown as { openaiApiKey: string };
  const savedOpenAi = mutable.openaiApiKey;
  mutable.openaiApiKey = '';
  const accountId = 'image-client-or-failover-no-openai-01';
  try {
    setRuntimeAiSettings(accountId, {
      llmProvider: 'cgu-air', secondaryLlmProvider: '', imageProvider: '',
      cguAirApiKey: 'sk-cgu-test', openaiApiKey: '', openrouterApiKey: 'sk-or-test',
    });
    setLlmUsageContext({});
    setStickyLlmProvider('openrouter');
    const { provider, model } = getImageClient(accountId);
    assert.equal(provider, 'openrouter');
    assert.equal(model, openRouterDefaultImageModel());

    // With an OpenAI key the long-standing rule (OpenRouter text draws with OpenAI) still holds.
    setRuntimeAiSettings(accountId, { openaiApiKey: 'sk-openai-test' });
    assert.equal(getImageClient(accountId).provider, 'openai');
  } finally {
    setLlmUsageContext({});
    mutable.openaiApiKey = savedOpenAi;
  }
});
