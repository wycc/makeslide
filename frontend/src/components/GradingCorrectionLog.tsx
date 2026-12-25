import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { ApiError, fetchGradingCorrections, gradingEvidenceUrl, revokeGradingCorrection } from '../lib/api';
import type { GradingCorrection } from '../lib/api';
import type { QuizQuestion } from '../types';
import { MarkdownMath } from './MarkdownMath';

/** 這份試卷的評分修正紀錄：誰在什麼時候把什麼改成什麼、理由與圈選的影像；有效的會用在之後的評分。 */
export function GradingCorrectionLog({ pdfId, quizId, questions, refreshKey, onRevoked }: {
  pdfId: string;
  quizId: number;
  questions: QuizQuestion[];
  refreshKey: number;
  onRevoked: () => void;
}) {
  const { t } = useI18n();
  const format = (key: Parameters<typeof t>[0], values: Record<string, string | number>) => interpolateTemplate(t(key), values);
  const [corrections, setCorrections] = useState<GradingCorrection[]>([]);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCorrections(await fetchGradingCorrections(pdfId, quizId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.correction.failed'));
    }
  }, [pdfId, quizId, t]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const revoke = async (id: number) => {
    setBusyId(id);
    setError(null);
    try {
      await revokeGradingCorrection(pdfId, quizId, id);
      await load();
      onRevoked();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.correction.failed'));
    } finally {
      setBusyId(null);
    }
  };

  if (corrections.length === 0) return error ? <p className="mt-2 text-xs text-rose-400">{error}</p> : null;
  const active = corrections.filter((c) => !c.revoked_at).length;
  const amount = (c: GradingCorrection, points: number) =>
    points === 0 ? t(c.kind === 'credit' ? 'quiz.correction.noCredit' : 'quiz.correction.noDeduction') : `${c.kind === 'credit' ? '+' : '−'}${points}`;
  return (
    <div className="mt-2 border-t border-slate-800 pt-2 text-xs text-slate-300">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="text-left text-slate-200 hover:text-white">
        {open ? '▾' : '▸'} {format('quiz.correction.logTitle', { n: active })}
      </button>
      <p className="text-[11px] text-slate-500">{t('quiz.correction.logHint')}</p>
      {error ? <p className="text-rose-400">{error}</p> : null}
      {open ? (
        <ul className="mt-2 divide-y divide-slate-800">
          {corrections.map((c) => {
            const number = questions.findIndex((q) => q.id === c.question_id) + 1;
            return (
              <li key={c.id} className={`flex flex-wrap gap-3 py-2 ${c.revoked_at ? 'opacity-60' : ''}`}>
                {c.has_evidence ? (
                  <a href={gradingEvidenceUrl(pdfId, quizId, c.id)} target="_blank" rel="noopener noreferrer" className="shrink-0">
                    <img src={gradingEvidenceUrl(pdfId, quizId, c.id)} alt={t('quiz.correction.evidence')} loading="lazy" className="h-24 w-20 rounded border border-slate-700 object-contain hover:opacity-80" />
                  </a>
                ) : null}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p>
                    {number > 0 ? <span className="mr-2 font-medium text-slate-100">{format('quiz.paperSheet.questionNumber', { n: number })}</span> : null}
                    <span className="font-mono">{amount(c, c.original_points)} → {amount(c, c.new_points)}</span>
                    <span className="ml-2 text-slate-500">{format('quiz.correction.scoreChange', { before: c.score_before, after: c.score_after })}</span>
                  </p>
                  <MarkdownMath content={c.original_point} className={`overflow-x-auto overflow-y-hidden [&_p]:my-0 ${c.new_point === c.original_point ? '' : 'text-slate-500 line-through'}`} />
                  {c.new_point === c.original_point ? null : <MarkdownMath content={c.new_point} className="overflow-x-auto overflow-y-hidden [&_p]:my-0" />}
                  {c.reason ? <MarkdownMath content={c.reason} className="text-violet-300 [&_p]:my-0" /> : null}
                  <p className="text-[11px] text-slate-500">
                    {[c.created_by, new Date(c.created_at).toLocaleString()].filter(Boolean).join('　')}
                    {c.revoked_at ? `　${format('quiz.correction.revokedAt', { time: new Date(c.revoked_at).toLocaleString() })}` : (
                      <button type="button" onClick={() => void revoke(c.id)} disabled={busyId === c.id} className="ml-3 underline hover:text-slate-200 disabled:opacity-50">{t('quiz.correction.revoke')}</button>
                    )}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
