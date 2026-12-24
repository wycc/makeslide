import { useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { ApiError, correctGradingItem, revokeGradingCorrection } from '../lib/api';
import type { GradingBreakdown, GradingItem, GradingRegion } from '../lib/api';
import { regionFromDrag } from '../lib/gradingRegion';
import { MarkdownMath } from './MarkdownMath';

export interface GradingItemsProps {
  pdfId: string;
  quizId: number;
  /** 待確認答卷（sheet_token）或已存檔的作答（answer_id）。 */
  target: { sheet_token: string } | { answer_id: number };
  questionId: string;
  maxScore: number;
  breakdown: GradingBreakdown;
  photoUrls: string[];
  /** 修正或撤銷成功後重新載入。 */
  onChanged: () => void | Promise<void>;
}

/** 逐項列出得分與扣分的點，每一項都可以修正分數與說明（使用者需求，2026-12-24）。 */
export function GradingItems({ pdfId, quizId, target, questionId, maxScore, breakdown, photoUrls, onChanged }: GradingItemsProps) {
  const { t } = useI18n();
  const format = (key: Parameters<typeof t>[0], values: Record<string, string | number>) => interpolateTemplate(t(key), values);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pointsText = (kind: GradingItem['kind'], points: number) =>
    points === 0 ? t(kind === 'credit' ? 'quiz.correction.noCredit' : 'quiz.correction.noDeduction') : `${kind === 'credit' ? '+' : '−'}${points}`;

  const revoke = async (item: GradingItem) => {
    if (!item.correction) return;
    setBusyId(item.id);
    setError(null);
    try {
      await revokeGradingCorrection(pdfId, quizId, item.correction.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.correction.failed'));
    } finally {
      setBusyId(null);
    }
  };

  const renderGroup = (kind: GradingItem['kind']) => {
    const items = breakdown.items.filter((i) => i.kind === kind);
    if (items.length === 0) return null;
    return (
      <div>
        <p className="font-medium text-slate-100">{t(kind === 'credit' ? 'quiz.correction.credits' : 'quiz.correction.deductions')}</p>
        <ul className="mt-1 space-y-1.5">
          {items.map((item) => (
            <li key={item.id}>
              <div className="flex items-start gap-2">
                <span className={`w-14 shrink-0 text-right font-mono ${kind === 'credit' ? 'text-emerald-300' : 'text-rose-300'}`}>{pointsText(kind, item.points)}</span>
                <MarkdownMath content={item.point} className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden [&_p]:my-0" />
                <button
                  type="button"
                  onClick={() => { setError(null); setEditingId(editingId === item.id ? null : item.id); }}
                  aria-expanded={editingId === item.id}
                  className="shrink-0 rounded border border-slate-600 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                >
                  {t('quiz.correction.edit')}
                </button>
              </div>
              {item.correction ? (
                <div className="ml-16 mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[11px] text-violet-300">
                  <span>{format('quiz.correction.was', { points: pointsText(kind, item.correction.original_points) })}</span>
                  {item.correction.reason ? <MarkdownMath content={item.correction.reason} className="[&_p]:my-0" /> : null}
                  <button type="button" onClick={() => void revoke(item)} disabled={busyId === item.id} className="text-slate-400 underline hover:text-slate-200 disabled:opacity-50">
                    {t('quiz.correction.revoke')}
                  </button>
                </div>
              ) : null}
              {editingId === item.id ? (
                <CorrectionForm
                  item={item}
                  maxScore={maxScore}
                  photoUrls={photoUrls}
                  onCancel={() => setEditingId(null)}
                  onSubmit={async (change) => {
                    await correctGradingItem(pdfId, quizId, {
                      ...target, question_id: questionId, item_id: item.id, expected_point: item.point, expected_points: item.points, ...change,
                    });
                    setEditingId(null);
                    await onChanged();
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    );
  };

  return (
    <div className="mt-1 space-y-2 rounded bg-slate-900 px-2 py-1.5 text-xs text-slate-300">
      {breakdown.student_answer ? (
        <div>
          <p className="font-medium text-slate-100">{t('quiz.correction.studentAnswer')}</p>
          <MarkdownMath content={breakdown.student_answer} className="mt-1 space-y-1 overflow-x-auto overflow-y-hidden pb-1" />
        </div>
      ) : null}
      {renderGroup('credit')}
      {renderGroup('deduction')}
      {breakdown.comment ? (
        <div>
          <p className="font-medium text-slate-100">{t('quiz.correction.comment')}</p>
          <MarkdownMath content={breakdown.comment} className="mt-1 space-y-1 overflow-x-auto overflow-y-hidden pb-1" />
        </div>
      ) : null}
      {error ? <p className="text-rose-400">{error}</p> : null}
    </div>
  );
}

interface CorrectionChange { point: string; points: number; reason: string; region: GradingRegion | null }

function CorrectionForm({ item, maxScore, photoUrls, onCancel, onSubmit }: {
  item: GradingItem;
  maxScore: number;
  photoUrls: string[];
  onCancel: () => void;
  onSubmit: (change: CorrectionChange) => Promise<void>;
}) {
  const { t } = useI18n();
  const [point, setPoint] = useState(item.point);
  const [points, setPoints] = useState(String(item.points));
  const [reason, setReason] = useState('');
  const [region, setRegion] = useState<GradingRegion | null>(item.region);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(points);
  const valid = points.trim() !== '' && Number.isFinite(value) && value >= 0 && value <= maxScore && point.trim() !== '';

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ point: point.trim(), points: value, reason: reason.trim(), region });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.correction.failed'));
      setBusy(false);
    }
  };

  const fieldClass = 'mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100';
  return (
    <div className="mt-1.5 space-y-2 rounded border border-violet-500/40 bg-slate-950 p-2.5">
      <label className="block text-slate-400">
        {t(item.kind === 'credit' ? 'quiz.correction.pointsCredit' : 'quiz.correction.pointsDeduction')}
        <input type="number" min={0} max={maxScore} step="0.5" value={points} onChange={(e) => setPoints(e.target.value)} className={`${fieldClass} block !w-24 font-mono`} />
      </label>
      <label className="block text-slate-400">
        {t('quiz.correction.point')}
        <textarea value={point} onChange={(e) => setPoint(e.target.value)} rows={2} maxLength={2000} className={fieldClass} />
      </label>
      {point.includes('$') ? <MarkdownMath content={point} className="overflow-x-auto overflow-y-hidden text-slate-300 [&_p]:my-0" /> : null}
      <label className="block text-slate-400">
        {t('quiz.correction.reason')}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={1000} placeholder={t('quiz.correction.reasonPlaceholder')} className={fieldClass} />
      </label>
      {photoUrls.length > 0 ? <RegionPicker photoUrls={photoUrls} region={region} onChange={setRegion} /> : null}
      <p className="text-[11px] text-slate-500">{t('quiz.correction.hint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void submit()} disabled={busy || !valid} className="rounded border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-emerald-100 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? t('quiz.essay.saving') : t('quiz.correction.save')}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="rounded border border-slate-600 px-3 py-1 text-slate-300 hover:bg-slate-800">{t('quiz.results.cancel')}</button>
        {error ? <span className="text-rose-400">{error}</span> : null}
      </div>
    </div>
  );
}

/** 在作答照片上拖曳框出依據；AI 標的位置不準時也在這裡重框。 */
function RegionPicker({ photoUrls, region, onChange }: { photoUrls: string[]; region: GradingRegion | null; onChange: (region: GradingRegion) => void }) {
  const { t } = useI18n();
  const [page, setPage] = useState(region?.photo ?? 0);
  const [draft, setDraft] = useState<GradingRegion | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const shown = draft ?? (region?.photo === page ? region : null);

  const locate = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };

  return (
    <div>
      <p className="text-slate-400">{t('quiz.correction.region')}</p>
      {photoUrls.length > 1 ? (
        <div className="mt-1 flex flex-wrap gap-1">
          {photoUrls.map((_, i) => (
            <button key={i} type="button" onClick={() => setPage(i)} aria-pressed={page === i} className={`rounded border px-2 py-0.5 ${page === i ? 'border-violet-400 text-violet-200' : 'border-slate-700 text-slate-400'}`}>
              {i + 1}
            </button>
          ))}
        </div>
      ) : null}
      <div className="mt-1 max-h-[60vh] overflow-auto rounded border border-slate-700">
        <div
          className="relative cursor-crosshair touch-none select-none"
          onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); start.current = locate(e); setDraft(null); }}
          onPointerMove={(e) => { if (start.current) setDraft(regionFromDrag(page, start.current, locate(e))); }}
          onPointerUp={(e) => {
            if (!start.current) return;
            const next = regionFromDrag(page, start.current, locate(e));
            start.current = null;
            setDraft(null);
            if (next) onChange(next);
          }}
          onPointerCancel={() => { start.current = null; setDraft(null); }}
        >
          <img src={photoUrls[page]} alt="" draggable={false} className="block w-full" />
          {shown ? (
            <div
              className="pointer-events-none absolute border-2 border-rose-600 bg-rose-500/10"
              style={{ left: `${shown.left * 100}%`, top: `${shown.top * 100}%`, width: `${(shown.right - shown.left) * 100}%`, height: `${(shown.bottom - shown.top) * 100}%` }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
