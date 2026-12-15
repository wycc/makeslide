import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canRequestFullscreen, currentFullscreenElement, onFullscreenChange, requestFullscreenCompat } from './fullscreenCompat';
import { zhTW } from '../locales/zh-TW';
import { en } from '../locales/en';

test('falls back to the webkit-prefixed API (older iPadOS Safari)', async () => {
  const el = {} as HTMLElement;
  const doc = { fullscreenElement: undefined, webkitFullscreenElement: el } as unknown as Document;
  assert.equal(currentFullscreenElement(doc), el);
  let called = 0;
  const webkitOnly = { webkitRequestFullscreen: () => { called += 1; return Promise.resolve(); } } as unknown as HTMLElement;
  assert.equal(canRequestFullscreen(webkitOnly), true);
  await requestFullscreenCompat(webkitOnly);
  assert.equal(called, 1);
});

test('no fullscreen API at all (iPhone Safari) is reported as unsupported', async () => {
  assert.equal(canRequestFullscreen({} as HTMLElement), false);
  assert.equal(canRequestFullscreen(null), false);
  await assert.rejects(requestFullscreenCompat({} as HTMLElement));
  assert.equal(currentFullscreenElement({ fullscreenElement: null } as unknown as Document), null);
});

test('listens to both the standard and the webkit change event', () => {
  const added: string[] = [];
  const removed: string[] = [];
  const doc = { addEventListener: (n: string) => added.push(n), removeEventListener: (n: string) => removed.push(n) } as unknown as Document;
  const off = onFullscreenChange(() => {}, doc);
  assert.deepEqual(added, ['fullscreenchange', 'webkitfullscreenchange']);
  off();
  assert.deepEqual(removed, ['fullscreenchange', 'webkitfullscreenchange']);
});

const GATE = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'components', 'QuizProctorGate.tsx'), 'utf8');

test('the proctor gate only uses the compat layer for fullscreen', () => {
  assert.doesNotMatch(GATE, /document\.fullscreenElement|\.requestFullscreen\(|'fullscreenchange'|document\.exitFullscreen/);
  assert.match(GATE, /const offFsChange = onFullscreenChange\(onFsChange\);/);
  assert.match(GATE, /\[&:-webkit-full-screen\]:h-screen/, 'the prefixed fullscreen pseudo-class also gets a scrollable full-height box');
});

test('on iOS the quiz page drops the manifest so Add to Home Screen keeps the quiz URL', () => {
  const effect = /if \(!active \|\| !isIosDevice\(\) \|\| isInstalledDisplayMode\(\)\) return;([\s\S]*?)\}, \[active\]\);/.exec(GATE)?.[1] ?? '';
  assert.match(effect, /querySelectorAll<HTMLLinkElement>\('link\[rel="manifest"\]'\)/);
  assert.match(effect, /link\.remove\(\)/);
  assert.match(effect, /parent\.insertBefore\(link/, 'put back when leaving the quiz page');
  assert.match(GATE, /t\(isIosDevice\(\) \? 'quiz\.proctor\.installAppHintIos' : 'quiz\.proctor\.installAppHint'\)/);
  for (const locale of [zhTW, en]) assert.equal(typeof locale['quiz.proctor.installAppHintIos'], 'string');
  const html = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'index.html'), 'utf8');
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/, 'opens without Safari UI');
});
