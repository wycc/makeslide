import type { QuizQuestion } from '../types';

/**
 * 從試卷 PDF 匯入的題目要怎麼配分（使用者需求，2026-11-16）：
 * - original：照原卷配分，不做任何更改——每題都有分數時測驗滿分就是加總，可以超過 100。
 * - scale：按比例換算成滿分 100（各題的相對比重不變）。
 * - even：不用原卷配分，交給系統平均分配 100 分。
 */
export type ImportedScoreMode = 'original' | 'scale' | 'even';

export function applyImportedScoreMode(questions: QuizQuestion[], mode: ImportedScoreMode): QuizQuestion[] {
  if (mode === 'original') return questions;
  if (mode === 'even') return questions.map((q) => ({ ...q, score: null }));
  const scored = questions.filter((q) => typeof q.score === 'number' && q.score > 0);
  const sum = scored.reduce((acc, q) => acc + (q.score ?? 0), 0);
  // 原卷只有部分題目標分數時沒有可依循的比例，改為平均分配。
  if (scored.length !== questions.length || sum <= 0) return questions.map((q) => ({ ...q, score: null }));
  // 無條件捨去到小數兩位，換算後的加總才不會因為四捨五入超過 100。
  return questions.map((q) => ({ ...q, score: Math.floor(((q.score ?? 0) * 100 * 100) / sum) / 100 }));
}

/** 編輯器裡還沒填任何內容的題目（新測驗預設的那一題空白題），匯入時直接取代掉。 */
function isBlankQuestion(q: QuizQuestion): boolean {
  return !q.question.trim() && q.options.every((o) => !o.text.trim());
}

/**
 * 把匯入的題目接在目前題目後面。現有題目都有分數、匯入的題目卻沒有時（或反過來），
 * 兩邊的配分規則混在一起會讓滿分變得難以預期——這不在這裡處理，存檔前的分數檢查會提示老師。
 */
export function appendImportedQuestions(current: QuizQuestion[], imported: QuizQuestion[]): QuizQuestion[] {
  const kept = current.filter((q) => !isBlankQuestion(q));
  const used = new Set(kept.map((q) => q.id));
  const renamed = imported.map((q) => {
    let id = q.id;
    for (let n = 2; used.has(id); n += 1) id = `${q.id}-${n}`;
    used.add(id);
    return id === q.id ? q : { ...q, id };
  });
  return [...kept, ...renamed];
}

/**
 * 依原卷配分時，原卷有標配分、卻有題目沒有配分的題號（1 起算，以合併後的題目列表為準）。
 * 這時測驗算「部分題目有分數」，滿分回到 100、已標的分數加總常常超過 100 而存不了檔，
 * 所以要請老師補上（2026-11-16：期中考第 10 題漏標 5%）。整份都沒標配分則不用提醒。
 */
export function unscoredImportedNumbers(merged: QuizQuestion[], importedIds: string[]): number[] {
  const ids = new Set(importedIds);
  const imported = merged.filter((q) => ids.has(q.id));
  const hasScore = (q: QuizQuestion) => typeof q.score === 'number' && Number.isFinite(q.score) && q.score >= 0;
  if (!imported.some(hasScore)) return [];
  return merged.flatMap((q, idx) => (ids.has(q.id) && !hasScore(q) ? [idx + 1] : []));
}
