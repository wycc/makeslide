import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { zhTW } from '../locales/zh-TW';
import { en } from '../locales/en';

// 考場驗證碼：開考後老師右側顯示 QR code、六位數驗證碼與現在時間；學生輸入驗證碼才能按開始。
const here = path.dirname(new URL(import.meta.url).pathname);
const PAGE = fs.readFileSync(path.join(here, 'QuizBuilderPage.tsx'), 'utf8');
const GATE = fs.readFileSync(path.join(here, '../components/QuizProctorGate.tsx'), 'utf8');
const PANEL = fs.readFileSync(path.join(here, '../components/QuizExamAccessPanel.tsx'), 'utf8');

test('the start button stays disabled until six digits are entered, and the code is verified before starting', () => {
  assert.match(GATE, /const accessCodeReady = !accessCodeRequired \|\| \/\^\\d\{6\}\$\/\.test\(accessCodeInput\);/);
  assert.match(GATE, /\|\| !accessCodeReady\}/);
  const verifyAt = GATE.indexOf('await onVerifyAccessCode(accessCodeInput);');
  assert.ok(verifyAt > 0 && verifyAt < GATE.indexOf('markQuizStarted(sessionKey);\n                  enterFullscreen();'), 'verified before the quiz starts');
  assert.match(PAGE, /accessCodeRequired=\{syncQuizAccessRequired && !syncQuizAccessVerified\}/);
});

test('the teacher sees the exam room panel (QR of the exam link, code, clock) while the quiz runs', () => {
  assert.match(PAGE, /const examPanelActive = syncRole === 'master' && canEditQuiz && activeQuiz != null && !syncQuizShowAnswers;/);
  assert.match(PAGE, /<QuizExamAccessPanel /);
  assert.match(PANEL, /usePollJoinQrCode\(/, 'the QR encodes the read-only share link (the exam link)');
  assert.match(PANEL, /fetchQuizAccessCode\(/);
  assert.match(PANEL, /data-testid="exam-access-code"/);
  assert.match(PANEL, /data-testid="exam-clock"/);
});

test('access code strings exist in both languages', () => {
  for (const locale of [zhTW, en] as Array<Record<string, string>>) {
    for (const key of ['quiz.requireAccessCode', 'quiz.examPanel.codeLabel', 'quiz.examPanel.nowLabel', 'quiz.proctor.accessCodeLabel', 'quiz.proctor.accessCodeInvalid', 'quiz.proctor.accessCodeRateLimited']) {
      assert.equal(typeof locale[key], 'string', key);
    }
  }
});

test('the exam room panel keeps refreshing the code: the next fetch is scheduled after every fetch, not tied to expires_at changing', () => {
  assert.doesNotMatch(PANEL, /\[pdfId, expiresAtMs\]/, 'a deps-based schedule stops once a refetch returns the same expires_at');
  assert.match(PANEL, /timer = window\.setTimeout\(\(\) => void load\(\), Math\.min\(Math\.max\(nextMs, 500\), 15_000\)\);/);
});
