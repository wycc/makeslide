import { z } from 'zod';
import type { AppLanguage } from './aiSettings';
import { formatEssayFeedback, restoreLatexEscapes, type EssayFeedbackParts } from './essayFeedback';

/**
 * 問答題評分的逐項明細（使用者需求，2026-12-24）：每一個得分或扣分的點各是一項，
 * 老師可以單獨修正（gradingCorrections.ts），批改影像也以項為單位（essayReport.ts）。
 * 評語欄位的 Markdown 仍由明細組成並一起存，舊的顯示與匯出不用改。
 */

/** 照片上的一塊區域；座標是佔照片寬、高的比例（0–1）。 */
export const RegionSchema = z
  .object({
    photo: z.number().int().min(0).max(50),
    left: z.number().min(0).max(1),
    top: z.number().min(0).max(1),
    right: z.number().min(0).max(1),
    bottom: z.number().min(0).max(1),
  })
  .refine((r) => r.right > r.left && r.bottom > r.top, 'empty region');
export type Region = z.infer<typeof RegionSchema>;

const ItemSchema = z.object({
  /** 同一份明細裡不重複：c0、c1…是得分，d0、d1…是扣分。 */
  id: z.string(),
  kind: z.enum(['credit', 'deduction']),
  point: z.string(),
  /** 正數；0 表示不給分／不扣分。 */
  points: z.number(),
  region: RegionSchema.nullable(),
  /** 目前生效的老師修正（quiz_grading_corrections.id）。 */
  correction_id: z.number().nullable().default(null),
});
export type BreakdownItem = z.infer<typeof ItemSchema>;

export const BreakdownSchema = z.object({ student_answer: z.string(), items: z.array(ItemSchema), comment: z.string() });
export type EssayBreakdown = z.infer<typeof BreakdownSchema>;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** 模型回的 photo（1 起算）與千分比 box → Region；張數不對、範圍是空的都當作沒有位置。 */
export function toRegion(photo: number | null | undefined, box: { left: number; top: number; right: number; bottom: number } | null | undefined, photoCount: number): Region | null {
  if (!box) return null;
  const index = photo == null && photoCount === 1 ? 0 : (photo ?? 0) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= photoCount) return null;
  const f = (n: number): number => Math.min(Math.max(n / 1000, 0), 1);
  const region = { photo: index, left: f(box.left), top: f(box.top), right: f(box.right), bottom: f(box.bottom) };
  const parsed = RegionSchema.safeParse(region);
  return parsed.success ? parsed.data : null;
}

export function buildBreakdown(parts: EssayFeedbackParts, photoCount: number): EssayBreakdown {
  const items = (kind: BreakdownItem['kind'], list: EssayFeedbackParts['credits']): BreakdownItem[] =>
    (list ?? [])
      .map((item) => ({
        // 每一項只佔一行、只用行內公式，與評語的清單一致。
        point: restoreLatexEscapes(item.point ?? '').replace(/\$\$/g, '$').replace(/\s*\n\s*/g, ' ').trim(),
        points: round2(Math.abs(item.points ?? 0)),
        region: toRegion(item.photo, item.box, photoCount),
      }))
      .filter((item) => item.point)
      .map((item, i) => ({ id: `${kind === 'credit' ? 'c' : 'd'}${i}`, kind, ...item, correction_id: null }));
  return {
    student_answer: restoreLatexEscapes(parts.student_answer ?? '').trim(),
    items: [...items('credit', parts.credits), ...items('deduction', parts.deductions)],
    comment: restoreLatexEscapes(parts.feedback ?? '').trim(),
  };
}

export function breakdownToFeedback(breakdown: EssayBreakdown, language: AppLanguage): string {
  return formatEssayFeedback(
    {
      student_answer: breakdown.student_answer,
      credits: breakdown.items.filter((i) => i.kind === 'credit'),
      deductions: breakdown.items.filter((i) => i.kind === 'deduction'),
      feedback: breakdown.comment,
    },
    language,
  );
}

const HEADINGS = {
  comment: ['**總評**', '**Comment**'],
  deductions: ['**扣分的點**', '**Points deducted**'],
  credits: ['**得分的點**', '**Points earned**'],
  answer: ['**學生的答案**', "**Student's answer**"],
};

/** 有明細以前存的評語（formatEssayFeedback 的輸出）拆回明細；不是那個格式就回 null。 */
export function parseFeedback(feedback: string): EssayBreakdown | null {
  let rest = feedback;
  // 從後面往前切：學生的答案是逐字抄錄，裡面寫什麼都有可能。
  const take = (names: string[]): string => {
    const at = Math.max(...names.map((n) => (rest.startsWith(`${n}\n\n`) ? 0 : -1)), ...names.map((n) => { const i = rest.lastIndexOf(`\n\n${n}\n\n`); return i < 0 ? -1 : i + 2; }));
    if (at < 0) return '';
    const body = rest.slice(rest.indexOf('\n\n', at) + 2);
    rest = rest.slice(0, Math.max(0, at - 2));
    return body.trim();
  };
  const comment = take(HEADINGS.comment);
  const deductions = take(HEADINGS.deductions);
  const credits = take(HEADINGS.credits);
  const answer = take(HEADINGS.answer);
  const items = (kind: BreakdownItem['kind'], body: string): BreakdownItem[] =>
    body
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line, i) => {
        const m = /^- (.*?)(?:（[+−](\d+(?:\.\d+)?) 分）| \([+−](\d+(?:\.\d+)?)\))?$/.exec(line)!;
        return { id: `${kind === 'credit' ? 'c' : 'd'}${i}`, kind, point: m[1]!.trim(), points: Number(m[2] ?? m[3] ?? 0), region: null, correction_id: null };
      });
  const all = [...items('credit', credits), ...items('deduction', deductions)];
  return all.length > 0 ? { student_answer: answer, items: all, comment } : null;
}

/** 一筆評分的明細：有存就用存的，舊資料從評語拆回來，都沒有就是 null。 */
export function readBreakdown(stored: unknown, feedback: string | null): EssayBreakdown | null {
  let raw = stored;
  if (typeof stored === 'string') {
    try { raw = JSON.parse(stored); } catch { raw = null; }
  }
  const parsed = BreakdownSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return feedback ? parseFeedback(feedback) : null;
}
