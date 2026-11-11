import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// 「設定生成風格」對話框比手機／矮視窗還高時，下半部（含「開始生成」）以前完全看不到也捲不到：
// 對話框沒有高度上限、外層 fixed 容器又不能捲動。改成對話框限制在視窗內，標題與底部按鈕固定，
// 中間的設定區自己捲動。
const SRC = fs.readFileSync(path.join(import.meta.dirname, 'PromptModal.tsx'), 'utf8');

test('the dialog is capped to the viewport and lays out as a column', () => {
  assert.match(SRC, /role="dialog"[\s\S]{0,200}className="flex max-h-\[calc\(100dvh-1\.5rem\)\] w-full max-w-xl flex-col overflow-hidden/);
});

test('only the settings area scrolls; header, warning and action buttons stay put', () => {
  assert.match(SRC, /className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3"/);
  assert.match(SRC, /className="shrink-0 border-b border-slate-800[^"]*px-4 py-3"/, 'header');
  assert.match(SRC, /className="flex shrink-0 gap-2 border-t/, 'action buttons, one row even on phones');
  assert.match(SRC, /className="shrink-0 border-t border-amber-500\/30/, 'provider-disabled warning');
});

test('the prompt box starts at three rows to keep the dialog short', () => {
  assert.match(SRC, /id="prompt-textarea"[\s\S]{0,300}rows=\{3\}/);
});
