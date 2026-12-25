import test from 'node:test';
import assert from 'node:assert/strict';
import type { QuizAttempt, QuizAttemptSession, QuizQuestion } from '../types';
import type { QuizEssayAnswer } from './api/pdfs';
import { historyAttemptScores, quizPartMax, withoutEssayOnlyAttempts } from './quizHistory';

const questions = [
  { id: 'c1', type: 'single', score: 20 },
  { id: 'e1', type: 'essay', score: 15 },
  { id: 'e2', type: 'essay', score: 10 },
] as QuizQuestion[];
const essay = (question_id: string, effective_score: number | null) => ({ question_id, effective_score }) as QuizEssayAnswer;

test('historyAttemptScores adds the essay scores to the choice score', () => {
  assert.deepEqual(historyAttemptScores({ score: 20, essay_answers: [essay('e1', 12), essay('e2', 4.5)] }, questions), { choice: 20, essay: 16.5, total: 36.5, ungraded: false });
  assert.deepEqual(historyAttemptScores({ score: null, essay_answers: [essay('e1', 12), essay('e2', 0)] }, questions), { choice: null, essay: 12, total: 12, ungraded: false });
});

test('historyAttemptScores flags essays that are missing or not graded yet, and ignores removed questions', () => {
  assert.deepEqual(historyAttemptScores({ score: 20, essay_answers: [essay('e1', null), essay('gone', 9)] }, questions), { choice: 20, essay: null, total: 20, ungraded: true });
});

test('historyAttemptScores leaves the choice score alone for students and for quizzes without essays', () => {
  assert.deepEqual(historyAttemptScores({ score: 20 }, questions), { choice: 20, essay: null, total: 20, ungraded: false });
  assert.deepEqual(historyAttemptScores({ score: 80, essay_answers: [] }, questions.slice(0, 1)), { choice: 80, essay: null, total: 80, ungraded: false });
});

test('quizPartMax splits the full mark; withoutEssayOnlyAttempts drops rows that never submitted choices', () => {
  assert.deepEqual(quizPartMax(questions), { choice: 20, essay: 25 });
  const sessions = [
    { session_id: 'a', submitted_at: '', attempts: [{ id: 1 }, { id: -5 }] as QuizAttempt[] },
    { session_id: 'b', submitted_at: '', attempts: [{ id: -6 }] as QuizAttempt[] },
  ] as QuizAttemptSession[];
  assert.deepEqual(withoutEssayOnlyAttempts(sessions).map((s) => [s.session_id, s.attempts.map((a) => a.id)]), [['a', [1]]]);
});
