import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { zhTW } from '../../locales/zh-TW';
import { en } from '../../locales/en';

// 圖片供應商設定（使用者要求，2026-09-22）：設定頁多一個「圖片供應商」選單（跟著 LLM／OpenAI／
// Gemini／Qwen），各自的圖片模型欄位與 Qwen 金鑰跟著露出，存檔時全部送回。原始碼層級守門。
const SRC = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'SettingsPage.tsx'), 'utf8');

test('the settings page has the image provider select with all its choices and saves every image field', () => {
  assert.match(SRC, /<select value=\{imageProvider\}/);
  for (const v of ['""', '"openai"', '"gemini"', '"qwen"', '"openrouter"']) assert.match(SRC, new RegExp(`<option value=${v}>`), `option ${v}`);
  for (const key of ['image_provider: imageProvider', 'openai_image_model: openaiImageModel.trim()', 'gemini_image_model: geminiImageModel.trim()', 'qwen_api_key: qwenApiKey.trim()', 'qwen_base_url: qwenBaseUrl.trim()', 'qwen_image_model: qwenImageModel.trim()']) {
    assert.ok(SRC.includes(key), `saved: ${key}`);
  }
  for (const key of ["setImageProvider(s.image_provider ?? '')", "setQwenApiKey(s.qwen_api_key ?? '')", "setGeminiImageModel(s.gemini_image_model ?? '')"]) assert.ok(SRC.includes(key), `loaded: ${key}`);
  assert.match(SRC, /visibleFields\.image\('openai'\)/);
  assert.match(SRC, /visibleFields\.image\('gemini'\)/);
  assert.match(SRC, /visibleFields\.image\('qwen'\)/);
  assert.match(SRC, /visibleFields\.credentials\('qwen'\)/);
  assert.match(SRC, /qwen: Boolean\(s\.has_qwen_key\)/, 'the missing-key suffix works for Qwen too');
  assert.match(SRC, /imageProvider,\s*cguAirImageSubstitute:[^\n]+\n\s*showAll: showAllProviderFields/, 'visibility knows the pinned image provider and the CGU Air substitute');
  // Qwen runs as a separate service by default (this or another machine); DashScope is the alternative.
  assert.match(SRC, /<select value=\{qwenImageBackend\}/);
  assert.match(SRC, /<option value="local">/);
  assert.match(SRC, /<option value="dashscope">/);
  assert.ok(SRC.includes('qwen_image_backend: qwenImageBackend'), 'saved');
  assert.match(SRC, /provider === 'qwen' && qwenImageBackend === 'local'\) return label/, 'no 「缺 key」 suffix for the keyless local service');
  for (const locale of [zhTW, en]) {
    for (const k of ['settings.imageProvider', 'settings.imageProviderAuto', 'settings.imageProviderHint', 'settings.openaiImageModelLabel', 'settings.geminiImageModelLabel', 'settings.qwenImageModelLabel', 'settings.qwenApiKeyHint', 'settings.qwenImageBackend', 'settings.qwenLocalHint', 'settings.qwenApiKeyHintLocal'] as const) {
      assert.equal(typeof locale[k], 'string', k);
    }
  }
});

// CGU Air has no gpt-image: with CGU Air as the LLM and no pinned image provider, the page offers
// where its images go instead, and saves that choice and the OpenRouter image model.
test('the settings page offers the CGU Air image substitute and saves it with the OpenRouter image model', () => {
  assert.match(SRC, /<select value=\{cguAirImageFallback\}/);
  for (const v of ['""', '"openrouter"', '"openai"', '"gemini"', '"qwen"', '"cgu-air"']) {
    assert.ok(new RegExp(`<option value=${v}>`).test(SRC), `substitute option ${v}`);
  }
  assert.ok(SRC.includes('cgu_air_image_fallback: cguAirImageFallback'), 'substitute saved');
  assert.ok(SRC.includes('openrouter_image_model: openrouterImageModel.trim()'), 'OpenRouter image model saved');
  assert.ok(SRC.includes("setCguAirImageFallback(s.cgu_air_image_fallback ?? '')"), 'substitute loaded');
  assert.match(SRC, /imageProvider === '' && \(llmProvider === 'cgu-air' \|\| secondaryLlmProvider === 'cgu-air'\)/, 'shown only when CGU Air is an LLM role and images are not pinned');
});

test('the shared weekly quota block shows what was actually used, with a bar', () => {
  assert.ok(SRC.includes(".replace('{used}', defaultSourceUsage.costUsd.toFixed(2))"));
  assert.match(SRC, /defaultSourceUsage\.costUsd \/ defaultSourceUsage\.quotaUsd/);
});

// ChatGPT 方案登入作為圖片供應商（使用者要求，2026-12-17）：選單有這個選項，選了它時登入欄位與
// 驅動產圖的模型欄位要露出——即使 LLM 不是 ChatGPT，否則選了卻沒地方登入。
test('the image provider select offers the ChatGPT plan sign-in and reveals its login when picked', () => {
  assert.match(SRC, /<option value="chatgpt">\{providerOptionLabel\('chatgpt', t\('settings\.imageProviderChatgpt'\)\)\}<\/option>/);
  assert.ok(SRC.includes("visibleFields.llm('chatgpt') || visibleFields.image('chatgpt')"), 'login shows for the image role too');
  for (const locale of [zhTW, en]) assert.equal(typeof locale['settings.imageProviderChatgpt'], 'string');
});
