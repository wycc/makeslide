import { db } from '../db';
import type { BreakdownItem, EssayBreakdown, Region } from './essayBreakdown';

/**
 * 老師對單一得分／扣分項目的修正（使用者需求，2026-12-24）。每一筆都留下修正前後的說明與分數、
 * 理由、圈選的照片區域、是誰在什麼時候改的；撤銷只做記號、不刪除，之後才能拿出來對證。
 *
 * 有效的修正同時是這份試卷評分標準的一部分：之後的拍照批改、學生上傳與重新閱卷都會帶進提示詞。
 */

export interface CorrectionRow {
  id: number;
  pdf_id: string;
  quiz_id: number;
  question_id: string;
  /** 修正時的對象：待確認答卷（存檔後也會補上 answer_id）或已存檔的作答。 */
  sheet_token: string | null;
  answer_id: number | null;
  item_id: string;
  kind: 'credit' | 'deduction';
  original_point: string;
  original_points: number;
  original_region: string | null;
  new_point: string;
  new_points: number;
  region: string | null;
  reason: string;
  evidence_file: string | null;
  score_before: number;
  score_after: number;
  created_by: string | null;
  created_at: string;
  revoked_by: string | null;
  revoked_at: string | null;
}

export type CorrectionLesson = Pick<CorrectionRow, 'question_id' | 'kind' | 'original_point' | 'original_points' | 'new_point' | 'new_points' | 'reason'>;

/** 提示詞最多帶幾筆（取最新的），避免修正很多時把題目與作答擠掉。 */
const MAX_LESSONS = 60;

export function correctionLessons(quizId: number, questionId?: string): CorrectionLesson[] {
  const rows = db
    .prepare(
      `SELECT question_id, kind, original_point, original_points, new_point, new_points, reason
         FROM quiz_grading_corrections
        WHERE quiz_id = ? AND revoked_at IS NULL ${questionId ? 'AND question_id = ?' : ''}
        ORDER BY id DESC LIMIT ${MAX_LESSONS}`,
    )
    .all(...(questionId ? [quizId, questionId] : [quizId])) as CorrectionLesson[];
  return rows.reverse();
}

/** 老師的評分指示加上這份試卷的修正；numberOf 有給時標出題號（一次評整份答卷時）。 */
export function withCorrections(instruction: string, lessons: CorrectionLesson[], numberOf?: Map<string, number>): string {
  const lines = lessons
    .filter((l) => !numberOf || numberOf.has(l.question_id))
    .map((l) => {
      const amount = (points: number): string =>
        l.kind === 'credit' ? (points > 0 ? `給 ${points} 分` : '不給分') : points > 0 ? `扣 ${points} 分` : '不扣分';
      const where = numberOf ? `第 ${numberOf.get(l.question_id)} 題，` : '';
      const point = l.new_point === l.original_point ? '' : `，說明改為「${l.new_point}」`;
      return `- ${where}${l.kind === 'credit' ? '得分項' : '扣分項'}「${l.original_point}」：原本${amount(l.original_points)}，老師改為${amount(l.new_points)}${point}。${l.reason ? `理由：${l.reason}` : ''}`;
    });
  if (lines.length === 0) return instruction;
  return [
    instruction.trim(),
    [
      '老師批改這份試卷時做過下列修正，這些修正也是評分標準。學生的作答在同一題出現相同或相近的情形時，一律比照修正後的分數與說明；情形不同就不要套用。修正彼此衝突時以後面的為準。',
      ...lines,
    ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export class CorrectionConflictError extends Error {}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const signed = (kind: BreakdownItem['kind'], points: number): number => (kind === 'credit' ? points : -points);

/** 改一項之後的總分：差額直接加到目前的分數上，不超出 0 到滿分。 */
export function scoreAfter(score: number, maxScore: number, kind: BreakdownItem['kind'], from: number, to: number): number {
  return round1(Math.min(Math.max(score + signed(kind, to) - signed(kind, from), 0), maxScore));
}

export function replaceItem(breakdown: EssayBreakdown, itemId: string, patch: Partial<BreakdownItem>): EssayBreakdown {
  return { ...breakdown, items: breakdown.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) };
}

export function parseRegion(json: string | null): Region | null {
  try { return json ? (JSON.parse(json) as Region) : null; } catch { return null; }
}

/** 明細裡各項目前生效的修正，給畫面與批改影像顯示「原本是什麼、為什麼改」。 */
export function correctionsForItems(breakdown: EssayBreakdown | null): Map<number, CorrectionRow> {
  const ids = (breakdown?.items ?? []).map((i) => i.correction_id).filter((id): id is number => id != null);
  if (ids.length === 0) return new Map();
  const rows = db.prepare(`SELECT * FROM quiz_grading_corrections WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as CorrectionRow[];
  return new Map(rows.map((r) => [r.id, r]));
}

/** 給前端的明細：生效中的修正附上修正前的內容與理由。 */
export function breakdownView(breakdown: EssayBreakdown | null) {
  if (!breakdown) return null;
  const corrections = correctionsForItems(breakdown);
  return {
    ...breakdown,
    items: breakdown.items.map((item) => {
      const c = item.correction_id == null ? undefined : corrections.get(item.correction_id);
      return {
        ...item,
        correction: c ? { id: c.id, original_point: c.original_point, original_points: c.original_points, reason: c.reason, created_at: c.created_at } : null,
      };
    }),
  };
}

/** 這筆作答被新的照片或答卷取代：舊的修正仍是評分標準，但不再對應到現在的明細。 */
export function detachCorrections(answerId: number, exceptSheetToken: string | null): void {
  db.prepare(`UPDATE quiz_grading_corrections SET answer_id = NULL WHERE answer_id = ? AND (? IS NULL OR sheet_token IS NOT ?)`).run(answerId, exceptSheetToken, exceptSheetToken);
}
