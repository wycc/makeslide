import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getQuizNavigationLock, isAtLockedPath, setQuizNavigationLock } from './quizNavigationLock';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const APP = fs.readFileSync(path.join(DIR, '../App.tsx'), 'utf8');
const PAGE = fs.readFileSync(path.join(DIR, '../pages/QuizBuilderPage.tsx'), 'utf8');
const GATE = fs.readFileSync(path.join(DIR, '../components/QuizProctorGate.tsx'), 'utf8');

test('the lock compares pathname and search, and can be cleared', () => {
  setQuizNavigationLock({ path: '/play/abc/quizzes?share=tok' });
  const lock = getQuizNavigationLock();
  assert.ok(lock);
  assert.equal(isAtLockedPath(lock, '/play/abc/quizzes', '?share=tok'), true);
  assert.equal(isAtLockedPath(lock, '/play/abc', ''), false);
  setQuizNavigationLock(null);
  assert.equal(getQuizNavigationLock(), null);
});

test('#9 App keeps rendering the quiz page while locked and puts the URL back', () => {
  assert.match(APP, /<Routes location=\{quizLockRedirect \?\? location\}>/);
  assert.match(APP, /if \(quizLockRedirect\) navigate\(quizLockRedirect, \{ replace: true \}\);/);
});

test('#9 the quiz page locks only while the proctor phase is testing, and releases on cleanup', () => {
  assert.match(PAGE, /gatePhase\?\.key === gateSessionKey && gatePhase\.phase === 'testing'/);
  assert.match(PAGE, /const navLockActive = isFollowerTesting && !syncQuizShowAnswers/);
  assert.match(PAGE, /setQuizNavigationLock\(null\);\s*\};\s*\}, \[navLockActive\]\);/);
});

test('#10/#11 testing disables pull-to-refresh, and the re-entry lock has its own message', () => {
  assert.match(GATE, /html\.style\.overscrollBehaviorY = 'contain';/);
  assert.match(GATE, /lockReason === 'reentry' \? 'quiz\.proctor\.lockedReentryBody' : 'quiz\.proctor\.lockedBody'/);
  assert.match(GATE, /setLockReason\('reentry'\);\s*setPhase\('locked'\);/);
});
