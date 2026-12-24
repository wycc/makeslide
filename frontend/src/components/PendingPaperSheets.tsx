import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { MarkdownMath } from './MarkdownMath';
import { GradingItems } from './GradingItems';
import { ApiError, confirmPaperSheet, discardPaperSheet, fetchPendingPaperSheets, matchPaperSheetStudent, paperSheetPhotoUrl } from '../lib/api';
import type { PaperSheetGradeResult, PaperSheetMatch } from '../lib/api';
import { gradeSheetChoices, indicesToLetters } from '../lib/paperSheetScoring';

/** 其他裝置拍的答卷要多久內出現在這台：老師一邊用手機拍、一邊在電腦上訂正。 */
const POLL_MS = 5000;

export interface PendingPaperSheetsProps {
  pdfId: string;
  quizId: number;
  /** 父層在這台裝置剛拍完一份時遞增，立刻重抓而不等下一次輪詢。 */
  refreshKey: number;
  /** 存檔後通知外層重新載入成績。 */
  onSaved: () => void;
  /** 逐項修正後通知外層更新修正紀錄。 */
  onCorrected: () => void;
}

/**
 * 待確認的紙本答卷（任何裝置拍的都在這裡）：看照片、訂正學號姓名、選擇題答案與各題分數，確認後才存成作答記錄。
 * 兩台裝置同時處理同一份時，後到的會被後端拒絕（見 quiz-paper-sheets.ts），列表下一次輪詢就會更新。
 */
export function PendingPaperSheets({ pdfId, quizId, refreshKey, onSaved, onCorrected }: PendingPaperSheetsProps) {
  const { t } = useI18n();
  const [sheets, setSheets] = useState<PaperSheetGradeResult[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSheets(await fetchPendingPaperSheets(pdfId, quizId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.paperSheet.loadFailed'));
    }
  }, [pdfId, quizId, t]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, refreshKey]);

  if (sheets.length === 0 && !error) return null;
  return (
    <div className="mt-3 rounded-lg border border-amber-500/30 bg-slate-950/40 p-3">
      <h3 className="text-sm font-semibold text-amber-100">{interpolateTemplate(t('quiz.paperSheet.pendingTitle'), { n: sheets.length })}</h3>
      <p className="mt-0.5 text-[11px] text-slate-500">{t('quiz.paperSheet.pendingHint')}</p>
      {error ? <p className="mt-1 text-xs text-rose-400">{error}</p> : null}
      <ul className="mt-2 space-y-3">
        {sheets.map((sheet) => (
          <PendingSheetCard
            key={sheet.token}
            pdfId={pdfId}
            quizId={quizId}
            sheet={sheet}
            onCorrected={async () => { await load(); onCorrected(); }}
            onDone={(saved) => {
              setSheets((prev) => prev.filter((s) => s.token !== sheet.token));
              if (saved) onSaved();
            }}
          />
        ))}
      </ul>
    </div>
  );
}

function PendingSheetCard({ pdfId, quizId, sheet, onDone, onCorrected }: { pdfId: string; quizId: number; sheet: PaperSheetGradeResult; onDone: (saved: boolean) => void; onCorrected: () => Promise<void> }) {
  const { t } = useI18n();
  const formatMessage = (key: Parameters<typeof t>[0], values: Record<string, string | number>) => interpolateTemplate(t(key), values);
  const [studentId, setStudentId] = useState(sheet.student_id);
  const [studentName, setStudentName] = useState(sheet.student_name);
  const [scores, setScores] = useState<Record<string, string>>(() => Object.fromEntries(sheet.essays.map((e) => [e.question_id, String(e.current_score)])));
  // 逐項修正（這台或別台）讓分數變動時，把差額加到欄位上，老師自己改到一半的分數不會被蓋掉。
  const knownScores = useRef<Record<string, number>>(Object.fromEntries(sheet.essays.map((e) => [e.question_id, e.current_score])));
  useEffect(() => {
    const changed = sheet.essays.filter((e) => knownScores.current[e.question_id] !== e.current_score);
    if (changed.length === 0) return;
    const deltas = changed.map((e) => ({ e, delta: e.current_score - (knownScores.current[e.question_id] ?? e.current_score) }));
    for (const e of changed) knownScores.current[e.question_id] = e.current_score;
    setScores((prev) => {
      const next = { ...prev };
      for (const { e, delta } of deltas) {
        const now = (next[e.question_id] ?? '').trim() === '' ? NaN : Number(next[e.question_id]);
        next[e.question_id] = String(Number.isFinite(now) ? Math.round(Math.min(Math.max(now + delta, 0), e.max_score) * 100) / 100 : e.current_score);
      }
      return next;
    });
  }, [sheet.essays]);
  const [letters, setLetters] = useState<Record<string, string>>(() => Object.fromEntries(sheet.choices.map((c) => [c.question_id, indicesToLetters(c.selected)])));
  const [match, setMatch] = useState<PaperSheetMatch>(sheet.match);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 放棄會連照片一起刪掉，按兩下才算數。
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // 老師改學號時重新比對，讓「將併入／將新建」跟著變。
  useEffect(() => {
    if (studentId === sheet.student_id) { setMatch(sheet.match); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      matchPaperSheetStudent(pdfId, quizId, studentId).then((m) => { if (alive) setMatch(m); }).catch(() => undefined);
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [pdfId, quizId, sheet.match, sheet.student_id, studentId]);

  const parsedScores = Object.fromEntries(
    sheet.essays.map((e) => {
      const n = Number(scores[e.question_id]);
      return [e.question_id, Number.isFinite(n) ? Math.min(Math.max(n, 0), e.max_score) : e.current_score];
    }),
  );
  const total = Math.round(sheet.essays.reduce((acc, e) => acc + parsedScores[e.question_id]!, 0) * 100) / 100;
  const max = sheet.essays.reduce((acc, e) => acc + e.max_score, 0);
  const choice = gradeSheetChoices(sheet.choices, letters);
  // 併入線上作答時以線上的選擇題為準，卷上的只供參考、不計入總分。
  const countChoice = choice.total !== null && match.kind !== 'online';
  const statusClass = { correct: 'text-emerald-300', partial: 'text-amber-300', wrong: 'text-rose-300', blank: 'text-slate-500' };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await confirmPaperSheet(pdfId, quizId, sheet.token, { student_id: studentId, student_name: studentName, essay_scores: parsedScores, choice_answers: letters });
      onDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.paperSheet.saveFailed'));
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!confirmDiscard) { setConfirmDiscard(true); return; }
    setBusy(true);
    setError(null);
    try {
      await discardPaperSheet(pdfId, quizId, sheet.token);
      onDone(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.paperSheet.saveFailed'));
      setBusy(false);
    }
  };

  return (
    <li className="rounded border border-slate-700 bg-slate-900/60 p-3">
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: sheet.photo_count }).map((_, i) => (
          <a key={i} href={paperSheetPhotoUrl(pdfId, quizId, sheet.token, i)} target="_blank" rel="noopener noreferrer">
            <img src={paperSheetPhotoUrl(pdfId, quizId, sheet.token, i)} alt={`sheet-${i + 1}`} className="h-28 w-24 rounded border border-slate-700 object-cover hover:opacity-80" />
          </a>
        ))}
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="block text-xs text-slate-400">
          {t('quiz.paperSheet.studentId')}
          <input value={studentId} onChange={(e) => setStudentId(e.target.value)} className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-base text-slate-100" />
        </label>
        <label className="block text-xs text-slate-400">
          {t('quiz.paperSheet.studentName')}
          <input value={studentName} onChange={(e) => setStudentName(e.target.value)} className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-base text-slate-100" />
        </label>
      </div>
      {!studentId.trim() ? <p className="mt-1 text-xs text-rose-300">{t('quiz.paperSheet.noStudentId')}</p> : null}
      <p className={`mt-1 text-xs ${match.kind === 'new' ? 'text-slate-300' : 'text-amber-200'}`}>
        {match.kind === 'online'
          ? formatMessage('quiz.paperSheet.matchOnline', { name: match.display_name ?? '' })
          : match.kind === 'paper'
            ? formatMessage('quiz.paperSheet.matchPaper', { name: match.display_name ?? '' })
            : t('quiz.paperSheet.matchNew')}
      </p>
      {sheet.choices.length > 0 ? (
        <div className="mt-2 rounded border border-slate-700 bg-slate-950/50 px-2 py-1.5 text-xs text-slate-300">
          <p className="font-medium text-slate-100">
            {t('quiz.paperSheet.choiceAnswers')}
            {match.kind === 'online' ? <span className="ml-1 font-normal text-slate-500">{t('quiz.paperSheet.choiceKeptOnline')}</span> : null}
          </p>
          <ul className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {sheet.choices.map((c) => {
              const grade = choice.grades[c.question_id]!;
              return (
                <li key={c.question_id} className="flex flex-wrap items-center gap-2">
                  <span className="w-14 shrink-0">{formatMessage('quiz.paperSheet.questionNumber', { n: c.number })}</span>
                  <input
                    value={letters[c.question_id] ?? ''}
                    onChange={(ev) => setLetters((prev) => ({ ...prev, [c.question_id]: ev.target.value.toUpperCase() }))}
                    disabled={match.kind === 'online'}
                    maxLength={16}
                    autoComplete="off"
                    aria-label={formatMessage('quiz.paperSheet.questionNumber', { n: c.number })}
                    className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-sm text-slate-100 disabled:opacity-60"
                  />
                  <span className={`font-mono ${statusClass[grade.status]}`}>
                    {t(`quiz.paperSheet.choice_${grade.status}`)} {grade.score} / {Math.round(c.max_score * 100) / 100}
                  </span>
                  {grade.status === 'correct' ? null : (
                    <span className="text-slate-400">{formatMessage('quiz.paperSheet.correctAnswer', { letters: indicesToLetters(c.answer_indices) })}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <ul className="mt-2 space-y-1.5">
        {sheet.essays.map((e) => (
          <li key={e.question_id} className="rounded border border-slate-700 bg-slate-950/50 px-2 py-1.5 text-xs text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-100">{formatMessage('quiz.paperSheet.questionNumber', { n: e.number })}</span>
              <input
                type="number"
                min={0}
                max={e.max_score}
                step="0.5"
                value={scores[e.question_id] ?? ''}
                onChange={(ev) => setScores((prev) => ({ ...prev, [e.question_id]: ev.target.value }))}
                aria-label={formatMessage('quiz.paperSheet.questionNumber', { n: e.number })}
                className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-sm text-slate-100"
              />
              <span className="font-mono text-slate-500">/ {e.max_score}</span>
              {parsedScores[e.question_id] !== e.score ? <span className="text-amber-300">{formatMessage('quiz.paperSheet.aiScoreWas', { score: e.score })}</span> : null}
            </div>
            {e.breakdown ? (
              <GradingItems
                pdfId={pdfId}
                quizId={quizId}
                target={{ sheet_token: sheet.token }}
                questionId={e.question_id}
                maxScore={e.max_score}
                breakdown={e.breakdown}
                photoUrls={Array.from({ length: sheet.photo_count }, (_, i) => paperSheetPhotoUrl(pdfId, quizId, sheet.token, i))}
                onChanged={onCorrected}
              />
            ) : e.feedback ? <MarkdownMath content={e.feedback} className="mt-1 space-y-1 overflow-x-auto overflow-y-hidden pb-1 text-slate-300" /> : null}
          </li>
        ))}
      </ul>
      {sheet.choices.length > 0 ? (
        <p className="mt-2 text-sm text-slate-200">
          {choice.total === null ? t('quiz.paperSheet.choiceNone') : formatMessage('quiz.paperSheet.choiceTotal', { score: choice.total, max: choice.max })}
        </p>
      ) : null}
      <p className="mt-1 text-sm text-slate-200">{formatMessage('quiz.paperSheet.essayTotal', { score: total, max })}</p>
      {countChoice ? (
        <p className="mt-1 text-base font-semibold text-slate-50">
          {formatMessage('quiz.paperSheet.grandTotal', { score: Math.round((choice.total! + total) * 100) / 100, max: Math.round((choice.max + max) * 100) / 100 })}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => void save()} disabled={busy} className="rounded border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-sm text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50">
          {busy ? t('quiz.paperSheet.saving') : t('quiz.paperSheet.save')}
        </button>
        <button type="button" onClick={() => void discard()} disabled={busy} className="rounded border border-slate-600 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800">
          {confirmDiscard ? t('quiz.paperSheet.discardConfirm') : t('quiz.paperSheet.discard')}
        </button>
      </div>
      {error ? <p className="mt-1 text-xs text-rose-400">{error}</p> : null}
    </li>
  );
}
