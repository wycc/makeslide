import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTutorAddPagesSeed, trimChatForApi } from './tutorAddPagesSeed';

const labels = {
  conversationIntro: 'INTRO',
  user: '你',
  tutor: 'AI 導師',
  requestLabel: '我的需求：',
  defaultRequest: 'DEFAULT',
  omitted: 'OMITTED',
};

test('includes conversation and the typed request', () => {
  const seed = buildTutorAddPagesSeed(
    [
      { role: 'user', content: '為什麼 A^T A 和輸入端有關' },
      { role: 'assistant', content: '因為 A^T A 先做 A 再拉回輸入端' },
    ],
    '  做兩頁說明 SVD 幾何意義 ',
    labels,
  );
  assert.equal(seed.includedMessages, 2);
  assert.equal(seed.request, '做兩頁說明 SVD 幾何意義');
  assert.match(seed.content, /^INTRO/);
  assert.match(seed.content, /【你】為什麼 A\^T A/);
  assert.match(seed.content, /【AI 導師】因為/);
  assert.match(seed.content, /我的需求：\n做兩頁說明 SVD 幾何意義$/);
  assert.doesNotMatch(seed.content, /OMITTED/);
});

test('uses default request when input is empty and skips empty placeholders', () => {
  const seed = buildTutorAddPagesSeed(
    [{ role: 'user', content: 'Q' }, { role: 'assistant', content: '' }],
    '',
    labels,
  );
  assert.equal(seed.includedMessages, 1);
  assert.equal(seed.request, 'DEFAULT');
});

test('no conversation: only the request is sent', () => {
  const seed = buildTutorAddPagesSeed([], '加一頁例題', labels);
  assert.equal(seed.content, '我的需求：\n加一頁例題');
  assert.equal(seed.includedMessages, 0);
});

test('drops oldest messages to stay under the limit and clips long ones', () => {
  const messages = Array.from({ length: 10 }, (_, i) => ({
    role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
    content: `${i}:${'x'.repeat(5000)}`,
  }));
  const seed = buildTutorAddPagesSeed(messages, 'REQ', labels, { maxChars: 7000, perMessageMaxChars: 3000 });
  assert.ok(seed.content.length <= 7000);
  assert.equal(seed.includedMessages, 2);
  assert.match(seed.content, /OMITTED/);
  assert.match(seed.content, /【AI 導師】9:/);
  assert.match(seed.content, /REQ$/);
});

test('trimChatForApi keeps first message and the most recent ones', () => {
  const msgs = Array.from({ length: 25 }, (_, i) => i);
  const trimmed = trimChatForApi(msgs);
  assert.equal(trimmed.length, 20);
  assert.equal(trimmed[0], 0);
  assert.equal(trimmed[1], 6);
  assert.equal(trimmed[19], 24);
  assert.deepEqual(trimChatForApi([1, 2]), [1, 2]);
});
