/**
 * VoAI ConnectAPI as a TTS provider (https://connect.voai.ai/docs/).
 *
 * `POST {base}/TTS/Speech` with `x-api-key`, JSON {version, text, speaker, style, speed}, audio bytes
 * back. A voice is 「名字」 or 「名字:風格」; empty boxes fall back to 佑希／子墨, not to another
 * provider's names; text over 1000 characters is split and the WAV pieces joined.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import { globalSpeakerVoicesFor, setRuntimeAiSettings, speakerPersonasFor, VOAI_DEFAULT_TTS_MODEL } from '../src/services/aiSettings';
import { runWithAccountId } from '../src/services/accountContext';
import { estimateTtsCostUsd } from '../src/services/llmUsage';
import { providerApiKeyOf } from '../src/services/providerAvailability';
import { isSupportedVoiceByProvider, TtsPreviewBodySchema, UpdateSystemAiSettingsBodySchema } from '../src/routes/pdfs/shared';
import { synthesizeScriptToFile, ttsModelLabelFor } from '../src/worker/steps/synthesizeAudio';
import {
  clampVoaiSpeed,
  isVoaiVoiceUsable,
  listVoaiSpeakers,
  parseVoaiVoice,
  splitVoaiText,
  synthesizeVoaiSpeech,
  VOAI_TEXT_MAX_CHARS,
  voaiToneDelivery,
} from '../src/services/voai';
import { parseWavPcmChunk } from '../src/services/wav';

test('voai voice strings carry an optional style', () => {
  assert.deepEqual(parseVoaiVoice('佑希'), { speaker: '佑希', style: '預設' });
  assert.deepEqual(parseVoaiVoice(' 佑希:聊天 '), { speaker: '佑希', style: '聊天' });
  assert.deepEqual(parseVoaiVoice('子墨：沉穩'), { speaker: '子墨', style: '沉穩' });
  assert.deepEqual(parseVoaiVoice('子墨:'), { speaker: '子墨', style: '預設' });
});

test('voai refuses OpenAI/Gemini leftovers but lets unknown names through', () => {
  assert.equal(isVoaiVoiceUsable('佑希'), true);
  assert.equal(isVoaiVoiceUsable('佑希:聊天'), true);
  assert.equal(isVoaiVoiceUsable('nova'), false);
  assert.equal(isVoaiVoiceUsable('Kore'), false);
  assert.equal(isVoaiVoiceUsable(''), false);
  assert.equal(isSupportedVoiceByProvider('voai', '子墨'), true);
  assert.equal(isSupportedVoiceByProvider('voai', 'alloy'), false);
});

test('voai speed is clamped to 0.5–1.5 and long text split under the cap', () => {
  assert.equal(clampVoaiSpeed(2), 1.5);
  assert.equal(clampVoaiSpeed(0.25), 0.5);
  assert.equal(clampVoaiSpeed(1.1), 1.1);
  assert.equal(clampVoaiSpeed(undefined), 1);
  const sentence = '光合作用把光能轉成化學能。';
  const long = sentence.repeat(200);
  const pieces = splitVoaiText(long);
  assert.ok(pieces.length >= 3);
  for (const p of pieces) {
    assert.ok(p.length <= VOAI_TEXT_MAX_CHARS);
    assert.ok(p.endsWith('。'), '在句號切開，不在句中');
  }
  assert.equal(pieces.join(''), long);
  assert.deepEqual(splitVoaiText('短句。'), ['短句。']);
});

test('voai settings: own voices and personas, no inheritance; model defaults to Sota+', () => {
  const settings = {
    geminiTtsSpeaker1Voice: 'Kore', geminiTtsSpeaker2Voice: 'Puck',
    openaiTtsSpeaker1Voice: 'nova', openaiTtsSpeaker2Voice: 'onyx',
    openrouterTtsSpeaker1Voice: '', openrouterTtsSpeaker2Voice: '',
    cguAirTtsSpeaker1Voice: '', cguAirTtsSpeaker2Voice: '',
    voaiTtsSpeaker1Voice: '', voaiTtsSpeaker2Voice: '子墨',
    audiocppTtsSpeaker1Voice: '', audiocppTtsSpeaker2Voice: '',
    geminiTtsSpeaker1: 'g1', geminiTtsSpeaker2: 'g2',
    openaiTtsSpeaker1: 'o1', openaiTtsSpeaker2: 'o2',
    openrouterTtsSpeaker1: '', openrouterTtsSpeaker2: '',
    cguAirTtsSpeaker1: '', cguAirTtsSpeaker2: '',
    voaiTtsSpeaker1: '老師', voaiTtsSpeaker2: '',
    audiocppTtsSpeaker1: '', audiocppTtsSpeaker2: '',
  };
  assert.deepEqual(globalSpeakerVoicesFor('voai', settings), { speaker1Voice: '', speaker2Voice: '子墨' });
  assert.deepEqual(speakerPersonasFor('voai', settings), { speaker1Persona: '老師', speaker2Persona: '' });
  const runtime = { geminiTtsModel: 'g', openaiTtsModel: 'tts-1', cguAirTtsModel: '', openrouterTtsModel: 'o', voaiTtsModel: '', audiocppTtsModel: '', audiocppTtsFamily: '' };
  assert.equal(ttsModelLabelFor('voai', runtime), VOAI_DEFAULT_TTS_MODEL);
  assert.equal(ttsModelLabelFor('voai', { ...runtime, voaiTtsModel: 'Neo' }), 'Neo');
});

test('voai is accepted wherever a TTS provider is chosen', () => {
  assert.equal(UpdateSystemAiSettingsBodySchema.safeParse({
    tts_provider: 'voai', secondary_tts_provider: 'voai', voai_api_key: 'k', voai_base_url: '', voai_tts_model: 'Neo',
    voai_tts_speaker1_voice: '佑希', voai_tts_speaker2_voice: '子墨:沉穩',
  }).success, true);
  assert.equal(TtsPreviewBodySchema.safeParse({ provider: 'voai' }).success, true);
  assert.equal(estimateTtsCostUsd('voai', 'Sota+', 1_000_000), 312.5);
  assert.equal(providerApiKeyOf({ voaiApiKey: 'abc' } as Parameters<typeof providerApiKeyOf>[0], 'voai'), 'abc');
});

/** A short, valid 16-bit mono WAV the fake VoAI answers with. */
function toneWav(dir: string): Buffer {
  const out = path.join(dir, 'tone.wav');
  const r = spawnSync(ffmpegStatic as unknown as string, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000', '-t', '0.3', '-c:a', 'pcm_s16le', out]);
  assert.equal(r.status, 0, r.stderr?.toString());
  return fs.readFileSync(out);
}

interface Captured { method: string; url: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }

async function fakeVoai(handler: (req: Captured, res: http.ServerResponse) => void): Promise<{ base: string; requests: Captured[]; close: () => Promise<void> }> {
  const requests: Captured[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const captured = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : {} };
      requests.push(captured);
      handler(captured, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return { base: `http://127.0.0.1:${port}`, requests, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

test('voai: long text becomes several requests joined into one WAV; errors carry VoAI\'s msg', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voai-tts-'));
  const wav = toneWav(dir);
  let fail: number | null = null;
  const fake = await fakeVoai((_req, res) => {
    if (fail) {
      res.writeHead(fail, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ msg: '並發數已達上限' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'audio/wav' });
    res.end(wav);
  });
  try {
    const settings = { voaiApiKey: 'voai-key', voaiBaseUrl: `${fake.base}/`, voaiTtsModel: '' };
    const audio = await synthesizeVoaiSpeech({ settings, text: '一句話。'.repeat(400), voice: '佑希:聊天', speed: 3 });
    assert.equal(fake.requests.length, 2, '1600 字分兩次送');
    const one = parseWavPcmChunk(wav)!;
    const joined = parseWavPcmChunk(audio)!;
    assert.equal(joined.data.length, one.data.length * 2);
    assert.equal(joined.sampleRate, one.sampleRate);
    for (const r of fake.requests) {
      assert.equal(r.url, '/TTS/Speech');
      assert.equal(r.headers['x-api-key'], 'voai-key');
      assert.equal(r.headers['x-output-format'], 'wav');
      assert.equal(r.body.version, 'Sota+');
      assert.equal(r.body.speaker, '佑希');
      assert.equal(r.body.style, '聊天');
      assert.equal(r.body.speed, 1.5);
      assert.ok(String(r.body.text).length <= VOAI_TEXT_MAX_CHARS);
      assert.equal('language' in r.body, false, '只有 Mosa 才送 language');
    }

    fail = 529;
    await assert.rejects(
      synthesizeVoaiSpeech({ settings, text: '你好', voice: '佑希' }),
      (err: Error & { status?: number }) => err.status === 429 && /並發數已達上限/.test(err.message),
      '529 當成可重試的 429，訊息帶 VoAI 的 msg',
    );
    fail = 400;
    await assert.rejects(
      synthesizeVoaiSpeech({ settings: { ...settings, voaiTtsModel: 'Mosa' }, text: '你好', voice: '佑希', language: 'zh-TW' }),
      (err: Error & { status?: number }) => err.status === 400,
    );
    assert.equal(fake.requests.at(-1)!.body.language, 'zh-TW');
  } finally {
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('voai speaker list is read from GET /TTS/GetSpeaker', async () => {
  const fake = await fakeVoai((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: { models: [{ info: { version: 'Neo' }, speakers: [{ name: '佑希', styles: ['預設', '聊天'], age: 25, gender: '女', category: '溫柔' }, { bogus: true }] }] } }));
  });
  try {
    const models = await listVoaiSpeakers({ settings: { voaiApiKey: 'k', voaiBaseUrl: fake.base } });
    assert.equal(fake.requests[0]!.method, 'GET');
    assert.equal(fake.requests[0]!.url, '/TTS/GetSpeaker');
    assert.equal(fake.requests[0]!.headers['x-api-key'], 'k');
    assert.deepEqual(models, [{ version: 'Neo', speakers: [{ name: '佑希', styles: ['預設', '聊天'], gender: '女', age: 25, category: '溫柔' }] }]);
  } finally {
    await fake.close();
  }
});

test('a dual-host page on voai: one request per speaker, labels and tone markers stripped, own defaults', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voai-page-'));
  const wav = toneWav(dir);
  const fake = await fakeVoai((_req, res) => {
    res.writeHead(200, { 'content-type': 'audio/wav' });
    res.end(wav);
  });
  const accountId = 'voai-tts-test-01';
  try {
    setRuntimeAiSettings(accountId, {
      ttsProvider: 'voai',
      secondaryTtsProvider: '',
      voaiApiKey: 'voai-key',
      voaiBaseUrl: fake.base,
      voaiTtsModel: 'Neo',
      voaiTtsSpeaker1Voice: '',
      voaiTtsSpeaker2Voice: '子墨:沉穩',
      openaiApiKey: 'sk-openai-must-not-be-used',
      openaiTtsSpeaker1Voice: 'nova',
      openaiTtsSpeaker2Voice: 'onyx',
    });
    const target = path.join(dir, 'out.m4a');
    const result = await runWithAccountId(accountId, () => synthesizeScriptToFile({
      pdfId: 'voai-tts-test',
      pageNumber: 1,
      pageUid: 'voai-tts-test-page',
      script: '[[ 溫和、平穩 ]]Speaker 1: 大家好，今天來談光合作用。\n[[ 好奇、上揚 ]]Speaker 2: 聽起來很有趣！',
      targetPath: target,
      // An OpenAI leftover on the deck must not reach VoAI.
      voice: 'alloy',
      speed: 1.2,
    }));
    assert.equal(result.skipped, false, result.error ?? '');
    assert.ok(fs.statSync(target).size > 0);
    const speech = fake.requests.filter((r) => r.url === '/TTS/Speech');
    assert.equal(speech.length, 2, '兩位講者各一段');
    // The fake answers GetSpeaker with audio, so no style list: tones fall back to the configured style.
    assert.deepEqual(speech.map((r) => [r.body.speaker, r.body.style]), [['佑希', '預設'], ['子墨', '沉穩']], 'Speaker 1 空白用預設佑希，不借 OpenAI 的 nova');
    for (const r of speech) {
      assert.equal(r.headers['x-api-key'], 'voai-key');
      assert.equal(r.body.version, 'Neo');
      assert.equal(r.body.speed, 1.2);
      assert.ok(!/Speaker|\[\[/.test(String(r.body.text)), '講者標籤與語氣標記不能被唸出來');
    }
  } finally {
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('voai tone: a [[ 語氣 ]] picks a style the speaker has and nudges the speed', () => {
  const styles = ['預設', '開心', '沉穩', '聊天'];
  assert.deepEqual(voaiToneDelivery('興奮、語速稍快', styles), { style: '開心', speedFactor: 1.1 });
  assert.deepEqual(voaiToneDelivery('嚴肅、放慢強調', styles), { style: '沉穩', speedFactor: 0.9 });
  assert.deepEqual(voaiToneDelivery('像朋友聊天一樣', styles), { style: '聊天', speedFactor: 1 }, '語氣直接寫出 style 名稱');
  assert.deepEqual(voaiToneDelivery('悲傷', styles), { style: null, speedFactor: 0.9 }, '講者沒有悲傷 style：只調速度');
  assert.deepEqual(voaiToneDelivery('平穩敘述', styles), { style: null, speedFactor: 1 }, '預設語氣不改任何東西');
  assert.deepEqual(voaiToneDelivery('興奮', null), { style: null, speedFactor: 1.1 }, '讀不到 style 清單仍可調速度');
  assert.deepEqual(voaiToneDelivery('', styles), { style: null, speedFactor: 1 });
});

test('voai tone in a request: style from the cached GetSpeaker list, speed scaled and clamped', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voai-tone-'));
  const wav = toneWav(dir);
  const fake = await fakeVoai((req, res) => {
    if (req.url === '/TTS/GetSpeaker') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: { models: [
        { info: { version: 'Neo' }, speakers: [{ name: '佑希', styles: ['預設', '開心'] }] },
        { info: { version: 'Sota+' }, speakers: [{ name: '佑希', styles: ['預設', '沉穩', '開心'] }] },
      ] } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'audio/wav' });
    res.end(wav);
  });
  try {
    const settings = { voaiApiKey: 'voai-key', voaiBaseUrl: fake.base, voaiTtsModel: 'Sota+' };
    await synthesizeVoaiSpeech({ settings, text: '好消息！', voice: '佑希:聊天', speed: 1, tone: '興奮、語速快' });
    await synthesizeVoaiSpeech({ settings, text: '請注意。', voice: '佑希', speed: 0.5, tone: '嚴肅、放慢' });
    await synthesizeVoaiSpeech({ settings, text: '接著看。', voice: '佑希:聊天', speed: 1.2, tone: '平穩敘述' });
    const speech = fake.requests.filter((r) => r.url === '/TTS/Speech').map((r) => [r.body.style, r.body.speed]);
    assert.deepEqual(speech, [['開心', 1.1], ['沉穩', 0.5], ['聊天', 1.2]], '沉穩取自 Sota+ 的清單；速度夾在 0.5–1.5；預設語氣保留設定的 style');
    assert.equal(fake.requests.filter((r) => r.url === '/TTS/GetSpeaker').length, 1, '講者清單只查一次');
  } finally {
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
