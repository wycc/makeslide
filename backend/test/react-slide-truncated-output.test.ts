/**
 * 2026-12-13 (IKXBCnJ4pf p15): OpenRouter gpt-5.5 filled the old 4000-token budget on both attempts
 * (finish_reason "length"), so the JSX was cut off before `window.SlideComponent = Slide;` and the
 * page always failed with a misleading "must assign window.SlideComponent". The budget is raised,
 * and a truncated attempt is retried as "write it shorter" and reported as truncation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { config } from '../src/config';
import { setRuntimeAiSettings } from '../src/services/aiSettings';
import { runWithAccountId } from '../src/services/accountContext';
import { resetLlmProviderCooldownForTest } from '../src/services/openai';
import {
  REACT_SLIDE_MAX_TOKENS,
  ReactSlideTruncatedError,
  defaultSlideTheme,
  generateReactSlideCode,
} from '../src/services/reactSlide';

type MutableKeys = { openaiApiKey: string; geminiApiKey: string; openrouterApiKey: string; cguAirApiKey: string };
const mutable = config as unknown as MutableKeys;

const COMPLETE = '```jsx\nfunction Slide() {\n  return <div style={{ width: \'100%\', height: \'100%\' }}>ok</div>;\n}\n\nwindow.SlideComponent = Slide;\n```';
const TRUNCATED = '```jsx\nfunction Slide() {\n  return (\n    <div style={{ width: \'100%\'';

function sse(content: string, finishReason: string): string {
  const chunks = [
    { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] },
    { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: finishReason }] },
    { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
  ];
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
}

async function withFakeLlm(
  replies: Array<{ content: string; finish: string }>,
  fn: (bodies: Array<Record<string, unknown>>) => Promise<void>,
): Promise<void> {
  const bodies: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      bodies.push(JSON.parse(raw) as Record<string, unknown>);
      const reply = replies[Math.min(bodies.length - 1, replies.length - 1)]!;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(reply.content, reply.finish));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const saved: MutableKeys = { ...mutable };
  Object.assign(mutable, { openaiApiKey: '', geminiApiKey: '', openrouterApiKey: '', cguAirApiKey: '' });
  try {
    resetLlmProviderCooldownForTest();
    const account = `react-slide-truncated-${Math.random().toString(36).slice(2, 8)}`;
    setRuntimeAiSettings(account, {
      llmProvider: 'openrouter', secondaryLlmProvider: '',
      openrouterApiKey: 'own-or', openrouterBaseUrl: `${base}/v1`, openrouterLlmModel: 'or-model',
    });
    await runWithAccountId(account, () => fn(bodies));
  } finally {
    Object.assign(mutable, saved);
    resetLlmProviderCooldownForTest();
    server.close();
  }
}

const input = { prompt: '畫一頁 SVD 的四個子空間', theme: defaultSlideTheme() };

test('a truncated first attempt is retried as "write it shorter" and the complete second one is used', async () => {
  await withFakeLlm([{ content: TRUNCATED, finish: 'length' }, { content: COMPLETE, finish: 'stop' }], async (bodies) => {
    const result = await generateReactSlideCode(input);
    assert.match(result.code, /window\.SlideComponent = Slide;/);
    assert.equal(bodies.length, 2);
    const budget = bodies[0]!.max_completion_tokens ?? bodies[0]!.max_tokens;
    assert.equal(budget, REACT_SLIDE_MAX_TOKENS);
    assert.ok(REACT_SLIDE_MAX_TOKENS >= 12000);
    const retry = JSON.stringify(bodies[1]!.messages);
    assert.match(retry, /超過長度上限/);
    assert.doesNotMatch(retry, /must assign the component/);
  });
});

test('every attempt truncated: fails with ReactSlideTruncatedError', async () => {
  await withFakeLlm([{ content: TRUNCATED, finish: 'length' }], async (bodies) => {
    await assert.rejects(generateReactSlideCode(input), (err) => err instanceof ReactSlideTruncatedError);
    assert.equal(bodies.length, 2);
  });
});

test('a non-truncated validation failure keeps the original retry feedback and error', async () => {
  const noExport = '```jsx\nfunction Slide() { return <div>x</div>; }\n```';
  await withFakeLlm([{ content: noExport, finish: 'stop' }], async (bodies) => {
    await assert.rejects(
      generateReactSlideCode(input),
      (err) => !(err instanceof ReactSlideTruncatedError) && /window\.SlideComponent/.test((err as Error).message),
    );
    assert.match(JSON.stringify(bodies[1]!.messages), /must assign the component/);
  });
});
