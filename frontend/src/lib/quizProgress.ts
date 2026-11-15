import type { SyncQuizProgress } from '../types';

export interface QuizProgressSummary {
  /** Total students with any tracked progress for the active quiz. */
  total: number;
  /** How many have submitted. */
  submitted: number;
  /** How many are still answering (not yet submitted). */
  inProgress: number;
}

/**
 * Aggregates per-student sync quiz progress into class-level counts for the
 * master's overview. Pure so it can be unit-tested without rendering.
 */
export function summarizeQuizProgress(progress: SyncQuizProgress[]): QuizProgressSummary {
  const total = progress.length;
  const submitted = progress.filter((p) => p.submitted).length;
  return { total, submitted, inProgress: total - submitted };
}

/**
 * 學生目前是否離開了測驗畫面：最後一筆離開紀錄還沒補上 away_ms（尚未返回），且尚未交卷。
 * 老師端學員名單用它把該列換成醒目的底色。
 */
export function isStudentAway(progress: SyncQuizProgress): boolean {
  if (progress.submitted) return false;
  const last = progress.leaves?.[progress.leaves.length - 1];
  return Boolean(last && last.away_ms === null);
}
