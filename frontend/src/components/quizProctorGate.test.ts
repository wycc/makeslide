import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { zhTW } from '../locales/zh-TW';
import { en } from '../locales/en';

/**
 * 測驗監考的離開倒數（使用者要求，2026-09-15）：偵測到離開但 10 秒內回來不算一次失敗，
 * 而且離開當下就要有畫面顯示倒數秒數與已記次數，而不是 10 秒後才突然跳警告。
 * 沒有渲染測試環境，以原始碼層級釘住接線；純邏輯在 lib/quizProctor.test.ts。
 */
const SRC = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'QuizProctorGate.tsx'), 'utf8');

test('leaving starts a visible countdown that a return within the grace window clears without counting', () => {
  const leave = /const handleLeave = useCallback\(\(leftAt\?: number\) => \{([\s\S]*?)\n  \}, \[/.exec(SRC)?.[1] ?? '';
  assert.match(leave, /setAwaySeconds\(remainingGraceSeconds\(at, now\)\)/, 'the countdown shows the moment the student leaves');
  assert.match(leave, /setInterval\(/, 'and keeps ticking');
  assert.match(leave, /remainingGraceSeconds\(since, Date\.now\(\)\)/, 'from the elapsed time, not a decrementing counter');
  const ret = /const handleReturn = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[/.exec(SRC)?.[1] ?? '';
  assert.match(ret, /stopAwayCountdown\(\);\s*if \(strict && shouldCountAfterReturn\(awayMs\)\) countViolationNow\(\);/, 'back in time → countdown gone, nothing counted');
  const count = /const countViolationNow = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[/.exec(SRC)?.[1] ?? '';
  assert.match(count, /stopAwayCountdown\(\)/, 'once counted, the countdown gives way to the warning');
  assert.match(count, /setViolationCount\(nextCount\)/, 'the displayed count follows the ref');
});

test('the countdown screen and the warning both show the seconds / the count, and the button is a return', () => {
  const away = /\{awaySeconds !== null && !showWarning \? \(([\s\S]*?)\) : null\}/.exec(SRC)?.[1] ?? '';
  assert.ok(away, 'the away screen exists and yields to the warning once a violation is counted');
  assert.match(away, /\{awaySeconds\}/, 'seconds remaining are on screen');
  assert.match(away, /quiz\.proctor\.violationCount/, 'so is the running count');
  assert.match(away, /onClick=\{\(\) => \{ handleReturn\(\); enterFullscreen\(\); \}\}/, 'the button is a return even where fullscreen is refused');
  const warning = /\{showWarning \? \(([\s\S]*?)\) : null\}/.exec(SRC)?.[1] ?? '';
  assert.match(warning, /quiz\.proctor\.violationCount/, 'the warning shows the count too');
  for (const locale of [zhTW, en]) {
    assert.match(locale['quiz.proctor.violationCount'], /\{count\}/);
    assert.match(locale['quiz.proctor.violationCount'], /\{max\}/);
    assert.equal(typeof locale['quiz.proctor.awayTitle'], 'string');
    assert.equal(typeof locale['quiz.proctor.secondsUnit'], 'string');
  }
});

/**
 * 防弊可關閉（使用者要求，2026-09-22）：防弊常誤判，老師可在測驗設定關掉。關閉時離開只警告、
 * 可隨時返回，不自動交卷、重整也不鎖；但每次離開都記下時間與長度，交給老師端列出。
 */
test('with strict off, leaving only warns — no countdown, no violation, no lock on reload', () => {
  const leave = /const handleLeave = useCallback\(\(leftAt\?: number\) => \{([\s\S]*?)\n  \}, \[/.exec(SRC)?.[1] ?? '';
  assert.match(leave, /if \(!strict\) \{ setShowWarning\(true\); return; \}/, 'lenient mode shows the warning and stops before the grace timer');
  assert.ok(leave.indexOf('if (!strict)') < leave.indexOf('RETURN_GRACE_MS'), 'the lock timer is never armed in lenient mode');
  assert.match(SRC, /\} else if \(strict && isQuizStarted\(sessionKey\)\) \{\s*setLockReason\('reentry'\);/, 'a reload only locks in strict mode');
  assert.match(SRC, /fetchMd\(strict \? 'quiz-rules' : 'quiz-rules-lenient'\)/, 'lenient mode loads rules that do not threaten auto-submit');
  const lenientRules = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../../public/quiz-rules-lenient.md'), 'utf8');
  assert.doesNotMatch(lenientRules, /自動交卷並/, 'the lenient rules do not claim a lockout');
  const warning = /\{showWarning \? \(([\s\S]*?)\) : null\}/.exec(SRC)?.[1] ?? '';
  assert.match(warning, /strict \? 'quiz\.proctor\.warningBody' : 'quiz\.proctor\.lenientWarningBody'/);
  assert.match(warning, /quiz\.proctor\.leaveCount/, 'the lenient warning shows how many leaves are on record');
  for (const locale of [zhTW, en]) {
    assert.match(locale['quiz.proctor.leaveCount'], /\{count\}/);
    assert.equal(typeof locale['quiz.proctor.lenientWarningBody'], 'string');
  }
});

test('every leave is recorded in both modes: added on leave, closed with its duration on return', () => {
  const leave = /const handleLeave = useCallback\(\(leftAt\?: number\) => \{([\s\S]*?)\n  \}, \[/.exec(SRC)?.[1] ?? '';
  assert.match(leave, /publishLeaves\(\[\.\.\.leavesRef\.current, \{ left_at: new Date\(at\)\.toISOString\(\), away_ms: null \}\]\)/);
  assert.ok(leave.indexOf('publishLeaves(') < leave.indexOf('if (!strict)'), 'recorded before the mode split');
  const ret = /const handleReturn = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[/.exec(SRC)?.[1] ?? '';
  assert.match(ret, /last\.away_ms === null\) publishLeaves\(\[\.\.\.leaves\.slice\(0, -1\), \{ \.\.\.last, away_ms: awayMs \}\]\)/);
  assert.match(SRC, /onLeavesChangeRef\.current\?\.\(next\)/, 'the page is told about every change');
});

test('the rules follow the interface language, and each English file matches its Chinese one', () => {
  assert.match(SRC, /language === 'en' \? `\$\{name\}\.en\.md` : `\$\{name\}\.md`/);
  assert.match(SRC, /\}, \[language, recording, strict\]\);/, 'switching language reloads the rules');
  const publicDir = path.join(path.dirname(new URL(import.meta.url).pathname), '../../public');
  const read = (name: string) => fs.readFileSync(path.join(publicDir, name), 'utf8');
  for (const name of ['quiz-rules', 'quiz-rules-lenient', 'quiz-rules-recording']) {
    const zh = read(`${name}.md`);
    const english = read(`${name}.en.md`);
    assert.doesNotMatch(english, /[一-鿿]/, `${name}.en.md has no Chinese left`);
    const shape = (md: string) => md.split('\n').filter((line) => /^(#|- )/.test(line)).map((line) => line.split(' ')[0]);
    assert.deepEqual(shape(english), shape(zh), `${name}: same headings and bullets as the Chinese rules`);
  }
  // The rules quote the agree button, so the quote has to be the button's real label.
  for (const name of ['quiz-rules', 'quiz-rules-lenient']) {
    assert.ok(read(`${name}.en.md`).includes(en['quiz.proctor.agreeButton']));
    assert.ok(read(`${name}.md`).includes(zhTW['quiz.proctor.agreeButton']));
  }
});

// docs/quiz-robustness-fixes.md #4：按「返回全螢幕」後 0.9 秒寬限內離開，原本整次離開都不計。
test('a leave during the fullscreen grace window is re-checked when the window ends, not dropped', () => {
  const leave = /const handleLeave = useCallback\(\(leftAt\?: number\) => \{([\s\S]*?)\n  \}, \[/.exec(SRC)?.[1] ?? '';
  assert.doesNotMatch(leave, /if \(now < graceUntilRef\.current\) return;/, 'the grace window no longer swallows the leave');
  assert.match(leave, /graceRecheckRef\.current = window\.setTimeout\(/, 'a recheck is scheduled for the end of the window');
  assert.match(leave, /if \(stillAway\) handleLeaveRef\.current\(firstAt\);/, 'still away → the leave counts from when it happened');
  assert.match(leave, /Math\.max\(0, RETURN_GRACE_MS - \(now - at\)\)/, 'the 10-second return grace is measured from the original leave');
  assert.match(leave, /fullscreenWantedRef\.current && fullscreenOkRef\.current && !currentFullscreenElement\(\)/, 'a rejected fullscreen request (mobile) is not treated as leaving');
});

// 壓力模擬（2026-11-14）：違規鎖卷→自動交卷→伺服器回報已交卷→finished，原本把鎖卷畫面蓋成「已完成」。
test('a violation lockout is never turned into the completed screen by a later finished flag', () => {
  assert.match(SRC, /if \(finished && phaseRef\.current !== 'completed' && phaseRef\.current !== 'locked'\) \{/);
  assert.match(SRC, /if \(isQuizLockedOut\(sessionKey\)\) \{\s*setLockReason\('violation'\);\s*setPhase\('locked'\);\s*\} else if \(isQuizFinished\(sessionKey\)\) \{/, 'on mount the lockout wins over finished');
});


test('a touch-device fullscreen exit that stays on the page only prompts a tap back, it is not a leave', () => {
  const fs = /const onFsChange = \(\) => \{([\s\S]*?)\n    \};/.exec(SRC)?.[1] ?? '';
  assert.match(fs, /if \(benignFullscreenExitNow\(\)\) \{ setFullscreenLost\(true\); return; \}\s*handleLeaveRef\.current\(\);/, 'benign exit returns before handleLeave');
  assert.match(fs, /setFullscreenLost\(false\); handleReturnRef\.current\(\)/, 'back in fullscreen clears the prompt');
  assert.match(SRC, /!currentFullscreenElement\(\) && !benignFullscreenExitNow\(\)/, 'the grace recheck does not count it either');
  assert.match(SRC, /coarsePointer: isTouchPrimaryDevice\(\)/, 'only touch-primary devices get the exemption');
  assert.match(SRC, /addEventListener\('pointerup', restore, true\)/, 'the next tap (a user gesture) re-enters fullscreen');
  for (const locale of [zhTW, en]) assert.equal(typeof locale['quiz.proctor.fullscreenLostHint'], 'string');
});
