import test from 'node:test';
import assert from 'node:assert/strict';
import { isBlankAnswerSheet } from './quizAnswerDraft';

test('isBlankAnswerSheet spots the sheets that must never be recorded', () => {
  assert.equal(isBlankAnswerSheet({}), true, 'nothing answered at all');
  assert.equal(isBlankAnswerSheet({ q1: [], q2: [] }), true, 'touched but every pick cleared');
  assert.equal(isBlankAnswerSheet({ q1: [], q2: [3] }), false, 'one real answer is a real attempt');
});
