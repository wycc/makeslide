import test from 'node:test';
import assert from 'node:assert/strict';
import { uploadQuizRecording, uploadEssayAnswer } from './pdfs';

/**
 * 上傳改用 XMLHttpRequest 回報進度後，installShareTokenFetch（只包 fetch）補不到分享 token：
 * 私人簡報經分享連結進來的學生，錄影與問答題照片上傳全部 403（60 人模擬抓到）。
 */
class FakeXhr {
  static last: FakeXhr | null = null;
  headers: Record<string, string> = {};
  url = '';
  upload: { onprogress: ((e: unknown) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null };
  status = 201;
  statusText = 'Created';
  responseText = '{"ok":true,"size_bytes":3}';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  open(_method: string, url: string) { this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; }
  getResponseHeader() { return 'application/json'; }
  send() { FakeXhr.last = this; queueMicrotask(() => { this.upload.onload?.(); this.onload?.(); }); }
}

function withBrowser(tokens: Record<string, string>, fn: () => Promise<void>) {
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, XMLHttpRequest: g.XMLHttpRequest };
  const store = new Map(Object.entries(tokens).map(([id, t]) => [`makeslide.sync.shareToken.${id}`, t]));
  g.window = { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: () => undefined, removeItem: () => undefined } };
  g.XMLHttpRequest = FakeXhr;
  FakeXhr.last = null;
  return fn().finally(() => { g.window = saved.window; g.XMLHttpRequest = saved.XMLHttpRequest; });
}

test('recording upload over XHR carries the remembered share token', async () => {
  await withBrowser({ deck1: 'tok-abc' }, async () => {
    const progress: number[] = [];
    await uploadQuizRecording('deck1', 7, { client_id: 'c', session_id: 's', blob: new Blob(['abc']) }, (f) => progress.push(f));
    assert.equal(FakeXhr.last?.headers['x-makeslide-share-token'], 'tok-abc');
    assert.deepEqual(progress, [1]);
  });
});

test('essay photo upload over XHR carries the remembered share token', async () => {
  await withBrowser({ deck1: 'tok-abc' }, async () => {
    await uploadEssayAnswer('deck1', 7, { client_id: 'c', session_id: 's', question_id: 'q1', photos: [new Blob(['x'])] }, () => undefined);
    assert.equal(FakeXhr.last?.headers['x-makeslide-share-token'], 'tok-abc');
  });
});

test('no share token remembered: no header', async () => {
  await withBrowser({}, async () => {
    await uploadQuizRecording('deck1', 7, { client_id: 'c', session_id: 's', blob: new Blob(['abc']) }, () => undefined);
    assert.equal(FakeXhr.last?.headers['x-makeslide-share-token'], undefined);
  });
});
