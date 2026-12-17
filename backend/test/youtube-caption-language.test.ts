/**
 * youtube-caption-extractor falls back to the video's first caption track when the requested
 * language is missing (an English talk asked for zh-TW returned Arabic). fetchYoutubeCaptions
 * reads the language off the track URL and rejects a mismatch with these two helpers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionLanguageMatches, captionUrlLanguage } from '../src/services/youtubeCaptions';

test('captionUrlLanguage reads the track language off a timedtext URL', () => {
  const base = 'https://www.youtube.com/api/timedtext?v=izOzs9c1HL0&caps=asr&kind=asr&lang=ar&variant=timing-optimized&fmt=json3';
  assert.equal(captionUrlLanguage(base), 'ar');
  assert.equal(captionUrlLanguage(`${base}&tlang=zh-Hant`), 'zh-Hant', 'a translated track is in its target language');
  assert.equal(captionUrlLanguage('https://www.youtube.com/api/timedtext?v=x'), null);
  assert.equal(captionUrlLanguage('not a url'), null);
});

test('captionLanguageMatches accepts the language, its regional variants and both names of Traditional Chinese', () => {
  assert.equal(captionLanguageMatches('zh-TW', 'ar'), false, 'the fallback that started this');
  assert.equal(captionLanguageMatches('zh-TW', 'zh-TW'), true);
  assert.equal(captionLanguageMatches('zh-TW', 'zh-Hant'), true);
  assert.equal(captionLanguageMatches('zh-Hant', 'zh-TW'), true);
  assert.equal(captionLanguageMatches('zh-TW', 'zh-CN'), false, 'Simplified is not what zh-TW asked for');
  assert.equal(captionLanguageMatches('zh', 'zh-CN'), true);
  assert.equal(captionLanguageMatches('en', 'en-US'), true);
  assert.equal(captionLanguageMatches('en-US', 'en'), false);
  assert.equal(captionLanguageMatches('ja', 'JA'), true);
});
