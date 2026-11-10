import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { zhTW } from '../../locales/zh-TW';
import { en } from '../../locales/en';
import { providerFieldVisibility } from './providerFieldVisibility';

// ChatGPT 方案登入（使用者要求，2026-11-10）：LLM 供應商多一個「ChatGPT」，選了才露出登入欄位與
// 模型欄位；登入走裝置碼，不經過表單存檔。原始碼層級守門。
const DIR = path.dirname(new URL(import.meta.url).pathname);
const SRC = fs.readFileSync(path.join(DIR, '..', 'SettingsPage.tsx'), 'utf8');
const FIELD = fs.readFileSync(path.join(DIR, 'ChatGptLoginField.tsx'), 'utf8');

test('ChatGPT is a choice for both the primary and the secondary LLM provider, never for TTS', () => {
  const options = SRC.match(/<option value="chatgpt">/g) ?? [];
  assert.equal(options.length, 2, 'primary + secondary LLM selects');
  const ttsSelect = SRC.slice(SRC.indexOf('<select value={ttsProvider}'), SRC.indexOf('</select>', SRC.indexOf('<select value={ttsProvider}')));
  assert.doesNotMatch(ttsSelect, /chatgpt/, 'a ChatGPT sign-in has no speech API');
});

test('the sign-in field and model only show while ChatGPT is picked, and the model is saved', () => {
  assert.match(SRC, /visibleFields\.llm\('chatgpt'\) \? \(\s*<>\s*<ChatGptLoginField/);
  assert.ok(SRC.includes('chatgpt_llm_model: chatgptLlmModel.trim()'));
  assert.ok(SRC.includes("setChatgptLlmModel(s.chatgpt_llm_model || 'gpt-6-luna')"));
  assert.match(SRC, /chatgpt: Boolean\(s\.has_chatgpt_login\)/, 'the missing-key suffix follows the sign-in');
  const vis = providerFieldVisibility({ llmProvider: 'openai', ttsProvider: 'openai', secondaryLlmProvider: 'chatgpt', secondaryTtsProvider: '' });
  assert.equal(vis.llm('chatgpt'), true);
  assert.equal(providerFieldVisibility({ llmProvider: 'openai', ttsProvider: 'openai', secondaryLlmProvider: '', secondaryTtsProvider: '' }).llm('chatgpt'), false);
});

test('the field drives the device-code endpoints and polls only while a code is waiting', () => {
  for (const fn of ['startChatGptDeviceLogin', 'cancelChatGptDeviceLogin', 'disconnectChatGpt', 'fetchChatGptOAuthStatus']) {
    assert.ok(FIELD.includes(fn), fn);
  }
  assert.match(FIELD, /if \(!waiting\) return undefined;/);
  assert.match(FIELD, /pending\.user_code/);
  assert.match(FIELD, /target="_blank"/);
});

test('every ChatGPT string exists in both languages', () => {
  const keys = Object.keys(zhTW).filter((k) => k.startsWith('settings.chatgpt'));
  assert.ok(keys.length >= 14, `found ${keys.length}`);
  for (const k of keys) assert.ok(k in en, `en is missing ${k}`);
  for (const m of SRC.matchAll(/t\('(settings\.chatgpt[^']*)'\)/g)) assert.ok(m[1]! in zhTW, `zh-TW is missing ${m[1]}`);
  for (const m of FIELD.matchAll(/t\('(settings\.chatgpt[^']*)'\)/g)) assert.ok(m[1]! in zhTW, `zh-TW is missing ${m[1]}`);
});
