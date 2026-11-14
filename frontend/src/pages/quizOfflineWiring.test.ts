import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * docs/quiz-robustness-fixes.md B 組（斷網與送出可靠性）的接線守門（無渲染環境，原始碼層級）。
 */
const DIR = path.dirname(new URL(import.meta.url).pathname);
const PAGE = fs.readFileSync(path.join(DIR, 'QuizBuilderPage.tsx'), 'utf8');
const GATE = fs.readFileSync(path.join(DIR, '../components/QuizProctorGate.tsx'), 'utf8');
const RECORDER = fs.readFileSync(path.join(DIR, '../hooks/useQuizRecorder.ts'), 'utf8');

test('#5/#6 an attempt is queued before sending and only dequeued on success or a permanent error', () => {
  const submit = /const submitFollowerAttempt = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[/.exec(PAGE)?.[1] ?? '';
  assert.ok(submit.length > 0);
  assert.ok(submit.indexOf('enqueuePendingAttempt(') < submit.indexOf('submitQuizAttempt('), 'queued before the first send');
  assert.match(submit, /\(saved\) => \{\s*dequeue\(\);/, 'dequeued on success');
  assert.doesNotMatch(submit.slice(submit.indexOf("setAttemptUploadState('pending')")), /dequeue\(\)/, 'a final network failure keeps it queued');
  assert.match(PAGE, /useEffect\(\(\) => \{\s*void flushPendingAttempts\(\);\s*\}, \[flushPendingAttempts, reconnectTick\]\);/, 'flushed on load and on reconnect');
});

test('#14 the offline / pending-upload banner is rendered inside the proctor container (visible in fullscreen)', () => {
  assert.match(GATE, /<div ref=\{containerRef\}[^>]*>\s*\{statusBanner\}/);
  assert.match(PAGE, /statusBanner=\{networkDown \|\| attemptUploadState === 'pending'/);
});

test('#15 reconnecting resets the last reported progress so it is sent again right away', () => {
  assert.match(PAGE, /lastReportedProgressRef\.current = null;\s*setReconnectTick\(\(n\) => n \+ 1\);/);
  assert.match(PAGE, /if \(!cancelled && !\(err instanceof ApiError\)\) markNetwork\(false\);/, 'a failed sync fetch marks the network down');
});

test('#7 a failed recording upload is retried, including when the browser comes back online', () => {
  assert.match(RECORDER, /window\.addEventListener\('online', onOnline\);/);
  assert.match(RECORDER, /timer = window\.setTimeout\(\(\) => \{ void tryUpload\(\); \}, delay\);/);
});
