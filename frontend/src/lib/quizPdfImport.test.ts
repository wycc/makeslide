import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { QuizQuestion } from '../types';
import { appendImportedQuestions, applyImportedScoreMode, unscoredImportedNumbers } from './quizPdfImport';
import { quizFullMark, scoreSumExceedingTotal } from './quizScoring';

function q(id: string, score: number | null, question = id): QuizQuestion {
  return { id, type: 'single', question, options: [{ text: 'x' }, { text: 'y' }], answer_indices: [0], explanation: '', score };
}

// 2026_mid_term：10 題選擇各 5 分、計算／證明題 15+10+10+10+10+10，加總 115。
const paper = [...Array.from({ length: 10 }, (_, i) => q(`c${i + 1}`, 5)), q('e11', 15), q('e12', 10), q('e13', 10), q('e14', 10), q('e15', 10), q('e16', 10)];

test('original: the paper\'s scores are kept as they are, and the full mark is their 115-point sum', () => {
  const kept = applyImportedScoreMode(paper, 'original');
  assert.deepEqual(kept.map((x) => x.score), paper.map((x) => x.score));
  assert.equal(quizFullMark(kept), 115);
  assert.equal(scoreSumExceedingTotal(kept), null, 'saving is allowed');
});

test('scale: scores are converted to a 100-point total keeping their weights', () => {
  const scaled = applyImportedScoreMode(paper, 'scale');
  const sum = scaled.reduce((acc, x) => acc + (x.score ?? 0), 0);
  assert.ok(sum <= 100 && sum > 99.8, `sum ${sum}`);
  assert.equal(scaled[0]!.score, 4.34);
  assert.equal(scaled[10]!.score, 13.04);
});

test('even (and scale with only some scores): the system splits 100 points evenly', () => {
  assert.ok(applyImportedScoreMode(paper, 'even').every((x) => x.score === null));
  assert.ok(applyImportedScoreMode([q('a', 5), q('b', null)], 'scale').every((x) => x.score === null));
  assert.equal(quizFullMark(applyImportedScoreMode(paper, 'even')), 100);
});

test('a partly scored quiz still may not go above 100', () => {
  assert.equal(scoreSumExceedingTotal([q('a', 80), q('b', 80), q('c', null)]), 160);
});

test('appendImportedQuestions replaces the blank starter question and never reuses an id', () => {
  const blank: QuizQuestion = { ...q('q1', null, ''), options: [{ text: '' }, { text: '' }] };
  assert.deepEqual(appendImportedQuestions([blank], [q('p1', 5)]).map((x) => x.id), ['p1']);
  const merged = appendImportedQuestions([q('p1', 5)], [q('p1', 5), q('p2', 5)]);
  assert.deepEqual(merged.map((x) => x.id), ['p1', 'p1-2', 'p2']);
});

test('unscoredImportedNumbers points at imported questions the paper forgot to score', () => {
  const merged = appendImportedQuestions([q('old', null, 'kept')], [q('p1', 5), q('p2', null), q('p3', 10)]);
  assert.deepEqual(unscoredImportedNumbers(merged, ['p1', 'p2', 'p3']), [3], 'numbers follow the merged list');
  assert.deepEqual(unscoredImportedNumbers(merged, ['p2']), [], 'a paper with no scores at all needs no reminder');
});
