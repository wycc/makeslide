import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateViolation,
  isBenignFullscreenExit,
  shouldCountViolation,
  shouldCountAfterReturn,
  remainingGraceSeconds,
  RETURN_GRACE_MS,
  isQuizLockedOut,
  markQuizLockedOut,
  isQuizStarted,
  markQuizStarted,
  isQuizFinished,
  markQuizFinished,
  isQuizSessionEnded,
  clearQuizProctorState,
  DEFAULT_MAX_VIOLATIONS,
} from './quizProctor';

test('evaluateViolation warns within the allowance and locks once exceeded', () => {
  // 預設允許一次：第一次違規 → warn，第二次 → lock。
  assert.deepEqual(evaluateViolation(0), { nextCount: 1, action: 'warn' });
  assert.deepEqual(evaluateViolation(1), { nextCount: 2, action: 'lock' });
  assert.equal(DEFAULT_MAX_VIOLATIONS, 1);
});

test('evaluateViolation respects a custom allowance', () => {
  assert.equal(evaluateViolation(2, 2).action, 'lock');
  assert.equal(evaluateViolation(1, 2).action, 'warn');
});

test('shouldCountAfterReturn only counts once away for at least the grace window', () => {
  assert.equal(RETURN_GRACE_MS, 10_000);
  assert.equal(shouldCountAfterReturn(0), false); // returned instantly
  assert.equal(shouldCountAfterReturn(9_999), false); // within grace → not counted
  assert.equal(shouldCountAfterReturn(10_000), true); // exactly at threshold → counted
  assert.equal(shouldCountAfterReturn(30_000), true); // well past → counted
  assert.equal(shouldCountAfterReturn(3_000, 5_000), false); // custom grace
  assert.equal(shouldCountAfterReturn(5_000, 5_000), true);
});

test('shouldCountViolation debounces events within the window', () => {
  assert.equal(shouldCountViolation(null, 1000), true);
  assert.equal(shouldCountViolation(1000, 1500, 1200), false);
  assert.equal(shouldCountViolation(1000, 2200, 1200), true);
});

test('lockout state round-trips through a storage-like object', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
  const key = 'quiz-7:session-abc';
  assert.equal(isQuizLockedOut(key, storage), false);
  markQuizLockedOut(key, storage);
  assert.equal(isQuizLockedOut(key, storage), true);
  // 不同 session 不受影響。
  assert.equal(isQuizLockedOut('quiz-7:session-xyz', storage), false);
});

test('started flag round-trips and is independent from lockout', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
  const key = 'quiz-9:session-1';
  assert.equal(isQuizStarted(key, storage), false);
  markQuizStarted(key, storage);
  assert.equal(isQuizStarted(key, storage), true);
  // started 與 lockout 使用不同前綴、互不影響。
  assert.equal(isQuizLockedOut(key, storage), false);
});

test('finished flag round-trips and is independent from started/lockout', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
  const key = 'quiz-3:session-9';
  assert.equal(isQuizFinished(key, storage), false);
  markQuizFinished(key, storage);
  assert.equal(isQuizFinished(key, storage), true);
  // finished 使用獨立前綴，不影響 started / lockout 判斷。
  assert.equal(isQuizStarted(key, storage), false);
  assert.equal(isQuizLockedOut(key, storage), false);
  // 不同 session 不受影響。
  assert.equal(isQuizFinished('quiz-3:session-other', storage), false);
});

test('isQuizSessionEnded reflects lockout or finished, and clears on reentry', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
  const lockedKey = 'quiz-1:session-a';
  const finishedKey = 'quiz-1:session-b';
  assert.equal(isQuizSessionEnded(lockedKey, storage), false);
  // 違規鎖定 → 已結束。
  markQuizLockedOut(lockedKey, storage);
  assert.equal(isQuizSessionEnded(lockedKey, storage), true);
  // 主動完成離開 → 已結束。
  markQuizFinished(finishedKey, storage);
  assert.equal(isQuizSessionEnded(finishedKey, storage), true);
  // 老師允許重新進入（清除旗標）後恢復未結束，進度回報才會繼續。
  clearQuizProctorState(lockedKey, storage);
  assert.equal(isQuizSessionEnded(lockedKey, storage), false);
  // 不同 session 不受影響。
  assert.equal(isQuizSessionEnded('quiz-1:session-other', storage), false);
});

test('lockout helpers no-op safely with an empty session key', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
  markQuizLockedOut('', storage);
  assert.equal(map.size, 0);
  assert.equal(isQuizLockedOut('', storage), false);
});

test('remainingGraceSeconds counts the grace window down to zero, rounding up so 10 shows first', () => {
  assert.equal(remainingGraceSeconds(1_000, 1_000), 10);
  assert.equal(remainingGraceSeconds(1_000, 1_001), 10, 'a millisecond in still reads 10');
  assert.equal(remainingGraceSeconds(1_000, 4_500), 7, '3.5 s away → 6.5 s left, shown as 7');
  assert.equal(remainingGraceSeconds(1_000, 10_999), 1);
  assert.equal(remainingGraceSeconds(1_000, 11_000), 0);
  assert.equal(remainingGraceSeconds(1_000, 20_000), 0, 'never negative');
  assert.equal(remainingGraceSeconds(0, 2_000, 5_000), 3, 'custom grace');
});

test('exiting fullscreen on a touch device while still on the page is not a leave', () => {
  // 平板往下滑跑出網址列：頁面可見、沒失焦 → 不算離開。
  assert.equal(isBenignFullscreenExit({ coarsePointer: true, hidden: false, hasFocus: true }), true);
  // 真的切走（hidden 或失焦）照算。
  assert.equal(isBenignFullscreenExit({ coarsePointer: true, hidden: true, hasFocus: false }), false);
  assert.equal(isBenignFullscreenExit({ coarsePointer: true, hidden: false, hasFocus: false }), false);
  // 桌機退出全螢幕可並排看其他視窗，照舊算離開。
  assert.equal(isBenignFullscreenExit({ coarsePointer: false, hidden: false, hasFocus: true }), false);
});
