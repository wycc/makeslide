import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zhTW } from '../locales/zh-TW';
import { en } from '../locales/en';

/**
 * 上傳進度與「請勿關閉」（60 人壓力模擬：完成畫面 8 秒就關頁的 13 人監考錄影遺失）。
 * 沒有渲染測試環境，以原始碼層級釘住接線。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string) => fs.readFileSync(path.join(here, p), 'utf8');
const API = read('../lib/api/pdfs.ts');
const RECORDER = read('../hooks/useQuizRecorder.ts');
const ESSAY = read('EssayAnswerUploader.tsx');
const PAGE = read('../pages/QuizBuilderPage.tsx');

test('uploads report progress through XMLHttpRequest', () => {
  assert.match(API, /xhr\.upload\.onprogress/);
  assert.match(API, /postFormWithProgress\(`api\/pdfs\/\$\{encodeURIComponent\(id\)\}\/quizzes\/\$\{quizId\}\/recordings`, form, onProgress\)/);
  assert.match(API, /postFormWithProgress\(`api\/pdfs\/\$\{encodeURIComponent\(id\)\}\/quizzes\/\$\{quizId\}\/essay-answers`, form, onProgress\)/);
});

test('recording upload: progress state, leave confirmation, banner on the quiz page', () => {
  assert.match(RECORDER, /uploadQuizRecording\([^)]*\}, setUploadProgress\)/);
  assert.match(RECORDER, /if \(status !== 'uploading'\) return;\s*const onBeforeUnload/);
  assert.match(PAGE, /<RecordingUploadBanner status=\{quizRecorder\.status\}/);
  assert.match(PAGE, /quizRecorder\.status === 'done'/);
});

test('essay photo upload: progress bar, keep-open hint, leave confirmation, pending hint', () => {
  assert.match(ESSAY, /uploadEssayAnswer\([^;]*setProgress\)/);
  assert.match(ESSAY, /<UploadProgressBar fraction=\{progress\}/);
  assert.match(ESSAY, /quiz\.essay\.pendingHint/);
  assert.match(ESSAY, /if \(status !== 'uploading'\) return;\s*const onBeforeUnload/);
});

test('new strings exist in both locales with their placeholders', () => {
  const keys: Array<[string, string | null]> = [
    ['quiz.essay.uploadingProgress', '{percent}'], ['quiz.essay.processing', null], ['quiz.essay.pendingHint', '{count}'],
    ['quiz.recordingUpload.uploading', '{percent}'], ['quiz.recordingUpload.processing', null], ['quiz.recordingUpload.retrying', '{seconds}'],
    ['quiz.recordingUpload.failed', null], ['quiz.recordingUpload.done', null],
  ];
  for (const locale of [zhTW, en] as Record<string, string>[]) {
    for (const [key, placeholder] of keys) {
      assert.ok(locale[key], key);
      if (placeholder) assert.ok(locale[key]!.includes(placeholder), `${key} has ${placeholder}`);
    }
  }
});
