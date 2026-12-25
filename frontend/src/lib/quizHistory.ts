import type { QuizAttempt, QuizAttemptSession, QuizQuestion } from '../types';
import { normalizeQuestionScores } from './quizScoring';

export interface HistoryAttemptScores {
  /** 選擇題得分；null＝選擇題未作答。 */
  choice: number | null;
  /** 問答題得分；null＝這份測驗沒有問答題，或這位檢視者看不到問答題成績（學生）。 */
  essay: number | null;
  /** 兩部分加總；兩部分都沒有分數時為 null。 */
  total: number | null;
  /** 還有問答題沒評分，總分是暫時的。 */
  ungraded: boolean;
}

/**
 * 歷史紀錄一筆作答的分數（使用者回報，2026-12-25：只看得到選擇題）。
 * `attempt.score` 只含選擇題，問答題成績在 `essay_answers`，老師改過的分數優先。
 */
export function historyAttemptScores(
  attempt: Pick<QuizAttempt, 'score' | 'essay_answers'>,
  questions: ReadonlyArray<Pick<QuizQuestion, 'id' | 'type'>>,
): HistoryAttemptScores {
  const choice = attempt.score;
  const essays = questions.filter((q) => q.type === 'essay');
  if (!attempt.essay_answers || essays.length === 0) return { choice, essay: null, total: choice, ungraded: false };
  const scores = essays.map((q) => attempt.essay_answers?.find((a) => a.question_id === q.id)?.effective_score ?? null);
  const graded = scores.filter((s): s is number => s != null);
  const essay = graded.length > 0 ? graded.reduce((sum, s) => sum + s, 0) : null;
  return {
    choice,
    essay,
    total: choice == null && essay == null ? null : (choice ?? 0) + (essay ?? 0),
    ungraded: graded.length < scores.length,
  };
}

/** 選擇題、問答題各自的滿分。 */
export function quizPartMax(questions: QuizQuestion[]): { choice: number; essay: number } {
  const max = normalizeQuestionScores(questions);
  const sum = (essay: boolean) => questions.reduce((acc, q, i) => acc + ((q.type === 'essay') === essay ? max[i] ?? 0 : 0), 0);
  return { choice: sum(false), essay: sum(true) };
}

/** 選項統計只看真的有交卷的作答：拿掉只有問答題的列（id 為負），沒有剩下作答的場次也拿掉。 */
export function withoutEssayOnlyAttempts(sessions: QuizAttemptSession[]): QuizAttemptSession[] {
  return sessions
    .map((s) => ({ ...s, attempts: s.attempts.filter((a) => a.id > 0) }))
    .filter((s) => s.attempts.length > 0);
}
