import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ApiError, isPageCountConfirmationRequired } from './common';
import { startProcessing } from './pdfs';

// /start 對「用自己 key、PDF 超過頁數門檻」的簡報先回 409 PAGE_COUNT_CONFIRMATION_REQUIRED，
// 使用者在設定對話框確認後帶 confirm_page_count 重送；用系統額度的帳號則直接 PAGE_LIMIT_EXCEEDED。

test('isPageCountConfirmationRequired only matches the confirmation code', () => {
  assert.equal(isPageCountConfirmationRequired(new ApiError('m', 'PAGE_COUNT_CONFIRMATION_REQUIRED', 409)), true);
  assert.equal(isPageCountConfirmationRequired(new ApiError('m', 'PAGE_LIMIT_EXCEEDED', 400)), false);
  assert.equal(isPageCountConfirmationRequired(new ApiError('m', 'INVALID_STATE', 409)), false);
  assert.equal(isPageCountConfirmationRequired(new Error('x')), false);
});

test('startProcessing sends confirm_page_count only once the user confirmed', async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    return new Response(JSON.stringify({ id: 'x', status: 'uploaded' }), { status: 202 });
  }) as typeof fetch;
  try {
    await startProcessing('x', '', false);
    await startProcessing('x', '', false, { confirmPageCount: true });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal('confirm_page_count' in (bodies[0] ?? {}), false);
  assert.equal(bodies[1]?.confirm_page_count, true);
});

test('the prompt modal resends the same prompt with confirmPageCount from its confirm box', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../../components/PromptModal.tsx'), 'utf8');
  assert.match(src, /isPageCountConfirmationRequired\(err\)[\s\S]{0,400}setPageConfirm\(\{ prompt, message \}\)/);
  assert.match(src, /onClick=\{\(\) => void handleSubmit\(pageConfirm\.prompt, true\)\}/);
  assert.match(src, /confirmPageCount: confirmPageCount \|\| undefined/);
});
