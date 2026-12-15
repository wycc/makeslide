import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LAST_QUIZ_TTL_MS, forgetLastQuizPath, readLastQuizPath, rememberLastQuizPath } from './installedApp';
import { zhTW } from '../locales/zh-TW';
import { en } from '../locales/en';

function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}

test('the last quiz path is remembered for one class and then expires', () => {
  const s = memStorage();
  rememberLastQuizPath('/play/abc/quizzes?share=tok', 1000, s);
  assert.equal(readLastQuizPath(1000 + 60_000, s), '/play/abc/quizzes?share=tok');
  assert.equal(readLastQuizPath(1000 + LAST_QUIZ_TTL_MS + 1, s), null, 'gone after the TTL');
  forgetLastQuizPath(s);
  assert.equal(readLastQuizPath(1000, s), null);
});

test('only in-app route paths are remembered; junk reads back as null', () => {
  const s = memStorage();
  rememberLastQuizPath('https://evil.example/x', 1000, s);
  assert.equal(readLastQuizPath(1000, s), null);
  s.setItem('makeslide:lastQuizPath', '{not json');
  assert.equal(readLastQuizPath(1000, s), null);
  assert.equal(readLastQuizPath(1000, null), null);
});

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('installed app opens fullscreen and offers a way back to the quiz', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as { display: string; display_override?: string[] };
  assert.deepEqual(manifest.display_override, ['fullscreen', 'standalone'], 'no address bar to swipe out');
  assert.equal(manifest.display, 'standalone', 'fallback for browsers without display_override');
  const app = read('src/App.tsx');
  assert.match(app, /\{quizLock \? null : <InstalledAppQuizResume \/>\}/, 'resume banner is mounted, but not over a locked quiz');
  const resume = read('src/components/InstalledAppQuizResume.tsx');
  assert.match(resume, /if \(dismissed \|\| !isInstalledDisplayMode\(\)\) return null;/, 'only inside the installed app');
  const gate = read('src/components/QuizProctorGate.tsx');
  assert.match(gate, /if \(phase === 'rules'\) rememberLastQuizPath\(window\.location\.hash\.replace\(\/\^#\/, ''\)\);/);
  assert.match(gate, /forgetLastQuizPath\(\)/, 'cleared once the attempt ends');
  assert.match(gate, /isTouchPrimaryDevice\(\) && !isInstalledDisplayMode\(\) \?/, 'install hint only for touch devices still in the browser');
  for (const locale of [zhTW, en]) {
    for (const key of ['quiz.proctor.installAppHint', 'app.resumeQuiz', 'app.resumeQuizHint'] as const) assert.equal(typeof locale[key], 'string');
  }
});

test('desktop fullscreen locks Esc (long-press to exit) and unlocks when testing ends', () => {
  const gate = read('src/components/QuizProctorGate.tsx');
  assert.match(gate, /fullscreenOkRef\.current = true;[\s\S]{0,300}keyboardApi\(\)\?\.lock\?\.\(\['Escape'\]\)\.catch/, 'locked right after entering fullscreen');
  assert.match(gate, /if \(phase === 'testing'\) return;\s*try \{ keyboardApi\(\)\?\.unlock\?\.\(\); \}/, 'released outside testing');
});
