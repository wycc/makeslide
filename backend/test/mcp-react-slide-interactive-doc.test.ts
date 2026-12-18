/**
 * The interactive-slide section of `set_page_react_slide`'s description.
 *
 * An agent writes an interactive page from this text alone, so the example in it is held to what
 * the backend will actually accept: if the safety check or the compiler ever starts refusing it,
 * every agent copying it would get REACT_SLIDE_INVALID with no idea why.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../src/mcp-server';
import { validateAndCompileReactSlide } from '../src/services/reactSlide';

function description(name: string): string {
  const tool = TOOLS.find((item) => item.name === name);
  assert.ok(tool, `${name} 應該存在`);
  return tool.description;
}

test('set_page_react_slide explains how a slide receives clicks and keys', () => {
  const text = description('set_page_react_slide');
  assert.match(text, /MS_CAPTURE_KEYS/);
  assert.match(text, /MS_RELEASE_KEYS/);
  assert.match(text, /onClick/);
  assert.match(text, /Escape/);
  assert.match(text, /初次渲染/, '要說明匯出看到的是初始畫面');
});

test('the example in the description passes the backend check and compiles', async () => {
  const text = description('set_page_react_slide');
  const example = /```jsx\n([\s\S]*?)```/.exec(text)?.[1];
  assert.ok(example, '說明裡應該有一段 jsx 範例');
  const result = await validateAndCompileReactSlide(example);
  assert.equal(result.ok, true, result.ok ? '' : result.message);
});

test('generate_page_react_slide points interactive pages at set_page_react_slide', () => {
  assert.match(description('generate_page_react_slide'), /互動頁面.*set_page_react_slide/s);
});
