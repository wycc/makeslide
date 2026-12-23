import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperSheetChoice } from './api';
import { gradeSheetChoices, indicesToLetters, lettersToIndices } from './paperSheetScoring';

const c1: PaperSheetChoice = { question_id: 'c1', number: 1, type: 'single', option_count: 4, answer_indices: [1], max_score: 10, selected: [] };
const c2: PaperSheetChoice = { question_id: 'c2', number: 2, type: 'multiple', option_count: 5, answer_indices: [0, 2], max_score: 10, selected: [] };

test('letters and indices convert both ways and drop options that do not exist', () => {
  assert.equal(indicesToLetters([2, 0]), 'AC');
  assert.deepEqual(lettersToIndices('c, a z', c2), [0, 2]);
  assert.deepEqual(lettersToIndices('DB', c1), [1], 'single keeps one');
  assert.deepEqual(lettersToIndices('E', c1), []);
});

test('grades each choice question with the same rules as a saved attempt', () => {
  const r = gradeSheetChoices([c1, c2], { c1: 'b', c2: 'AB' });
  assert.deepEqual(r.grades, { c1: { score: 10, status: 'correct' }, c2: { score: 6, status: 'partial' } });
  assert.equal(r.total, 16);
  assert.equal(r.max, 20);
  assert.deepEqual(gradeSheetChoices([c1], { c1: 'A' }).grades.c1, { score: 0, status: 'wrong' });
});

test('a sheet without any choice answer is not scored, like a saved attempt', () => {
  const r = gradeSheetChoices([c1, c2], { c2: ' ' });
  assert.equal(r.total, null);
  assert.deepEqual(r.grades.c2, { score: 0, status: 'blank' });
});
