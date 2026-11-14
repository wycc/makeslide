/**
 * 作答內容的判斷工具。本機暫存已統一由 quizAnswersStorage 負責（docs/quiz-robustness-fixes.md #17）；
 * 原本這裡另有一套 `makeslide.quiz_answer_draft.` 暫存，與它存同樣的內容、清除時機不同，已移除。
 */

/** 這份作答是不是一題都沒答（用來判斷「不要寫入空白卷」）。 */
export function isBlankAnswerSheet(answers: Record<string, number[]>): boolean {
  return Object.values(answers).every((selected) => !selected || selected.length === 0);
}
