import type { PaperSheetChoice } from './api';
import { calcQuestionScore, isCorrectAnswer } from './quizScoring';

const LETTERS = 'ABCDEFGH';

export function indicesToLetters(indices: number[]): string {
  return [...indices].sort((a, b) => a - b).map((i) => LETTERS[i] ?? '').join('');
}

/** 「bd」「B, D」→ [1, 3]；超出選項數的代號丟掉，單選題只留第一個（同後端 lettersToIndices）。 */
export function lettersToIndices(letters: string, question: Pick<PaperSheetChoice, 'type' | 'option_count'>): number[] {
  const picked = Array.from(new Set(Array.from(letters.toUpperCase()).map((ch) => LETTERS.indexOf(ch))))
    .filter((i) => i >= 0 && i < question.option_count)
    .sort((a, b) => a - b);
  return question.type === 'single' ? picked.slice(0, 1) : picked;
}

export interface ChoiceGrade {
  score: number;
  status: 'correct' | 'partial' | 'wrong' | 'blank';
}

const round = (n: number): number => Math.round(n * 100) / 100;

/** 逐題評選擇題。一題都沒答時整份視為沒有選擇題（total 為 null、不計分），和存檔後的成績一致。 */
export function gradeSheetChoices(choices: PaperSheetChoice[], letters: Record<string, string>): { grades: Record<string, ChoiceGrade>; total: number | null; max: number } {
  const selected = choices.map((q) => lettersToIndices(letters[q.question_id] ?? '', q));
  const answered = selected.some((s) => s.length > 0);
  let sum = 0;
  const grades: Record<string, ChoiceGrade> = {};
  choices.forEach((q, i) => {
    const picked = selected[i]!;
    const score = answered ? calcQuestionScore({ type: q.type, answer_indices: q.answer_indices, options: { length: q.option_count } }, picked, q.max_score) : 0;
    sum += score;
    const status = picked.length === 0 ? 'blank' : isCorrectAnswer(q, picked) ? 'correct' : score > 0 ? 'partial' : 'wrong';
    grades[q.question_id] = { score: round(score), status };
  });
  return { grades, total: answered ? round(sum) : null, max: round(choices.reduce((acc, q) => acc + q.max_score, 0)) };
}
