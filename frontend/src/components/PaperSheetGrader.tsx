import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { ApiError, confirmPaperSheet, gradePaperSheet, matchPaperSheetStudent } from '../lib/api';
import type { PaperSheetGradeResult, PaperSheetMatch } from '../lib/api';
import { UploadProgressBar } from './QuizUploadProgress';

const MAX_PHOTOS = 10;
const MAX_EDGE = 2000;

/** 手機原圖常是 4000px、好幾 MB：先縮成長邊 2000px 的 JPEG 再上傳，字仍看得清楚，上傳快很多。 */
async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ?? file;
  } catch {
    // 解不開的格式（例如部分瀏覽器的 HEIC）原檔上傳，交給後端處理。
    return file;
  }
}

export interface PaperSheetGraderProps {
  pdfId: string;
  quizId: number;
  /** 存檔後通知外層重新載入問答題列表。 */
  onSaved: () => void;
}

/**
 * 老師端：用手機拍紙本答卷 → AI 找姓名學號、讀選擇題答案、評問答題 → 老師確認（可更正）後存成作答記錄。
 * 兩步是刻意的：學號讀錯時自動併入會蓋掉另一位學生的成績（見後端 quiz-paper-sheets.ts）。
 */
export function PaperSheetGrader({ pdfId, quizId, onSaved }: PaperSheetGraderProps) {
  const { t } = useI18n();
  const formatMessage = (key: Parameters<typeof t>[0], values: Record<string, string | number>) => interpolateTemplate(t(key), values);
  const inputRef = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<PaperSheetGradeResult | null>(null);
  const [studentId, setStudentId] = useState('');
  const [studentName, setStudentName] = useState('');
  const [match, setMatch] = useState<PaperSheetMatch | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    const urls = photos.map((p) => URL.createObjectURL(p));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  // 老師改學號時重新比對，讓畫面上的「將併入／將新建」跟著變。
  useEffect(() => {
    if (!result) return;
    if (studentId === result.student_id) { setMatch(result.match); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      matchPaperSheetStudent(pdfId, quizId, studentId).then((m) => { if (alive) setMatch(m); }).catch(() => undefined);
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [pdfId, quizId, result, studentId]);

  const reset = () => {
    setPhotos([]);
    setResult(null);
    setMatch(null);
    setStudentId('');
    setStudentName('');
    setError(null);
  };

  const grade = async () => {
    setError(null);
    setSavedMsg(null);
    setProgress(0);
    try {
      const blobs = await Promise.all(photos.map(shrinkPhoto));
      const res = await gradePaperSheet(pdfId, quizId, blobs, setProgress);
      setResult(res);
      setStudentId(res.student_id);
      setStudentName(res.student_name);
      setMatch(res.match);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.paperSheet.gradeFailed'));
    } finally {
      setProgress(null);
    }
  };

  const save = async () => {
    if (!result) return;
    setSaving(true);
    setError(null);
    try {
      const res = await confirmPaperSheet(pdfId, quizId, result.token, { student_id: studentId, student_name: studentName });
      setSavedMsg(formatMessage(res.merged_with_online ? 'quiz.paperSheet.savedMerged' : 'quiz.paperSheet.savedNew', {
        who: [studentId, studentName].filter(Boolean).join(' ') || t('quiz.essay.anonymous'),
        score: res.essay_total,
      }));
      reset();
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.paperSheet.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const busy = progress !== null;
  const essayTotal = result ? Math.round(result.essays.reduce((acc, e) => acc + e.score, 0) * 100) / 100 : 0;
  const essayMax = result ? result.essays.reduce((acc, e) => acc + e.max_score, 0) : 0;

  return (
    <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
      <h3 className="text-sm font-semibold text-amber-100">{t('quiz.paperSheet.title')}</h3>
      <p className="mt-0.5 text-[11px] text-slate-400">{t('quiz.paperSheet.hint')}</p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) setPhotos((prev) => [...prev, ...files].slice(0, MAX_PHOTOS));
        }}
      />
      {!result ? (
        <>
          {previews.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {previews.map((url, i) => (
                <div key={url} className="relative">
                  <img src={url} alt={`sheet-${i + 1}`} className="h-24 w-20 rounded border border-slate-700 object-cover" />
                  <button
                    type="button"
                    onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
                    disabled={busy}
                    aria-label={t('quiz.paperSheet.removePhoto')}
                    className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-slate-800 text-xs text-slate-200 hover:bg-rose-600"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy || photos.length >= MAX_PHOTOS}
              className="rounded border border-slate-600 bg-slate-800/70 px-3 py-1.5 text-sm text-slate-100 hover:bg-slate-700 disabled:opacity-50"
            >
              {photos.length === 0 ? t('quiz.paperSheet.takePhoto') : t('quiz.paperSheet.addPhoto')}
            </button>
            <button
              type="button"
              onClick={() => void grade()}
              disabled={busy || photos.length === 0}
              className="rounded border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-sm text-amber-100 hover:bg-amber-500/25 disabled:opacity-50"
            >
              {busy ? t('quiz.paperSheet.grading') : formatMessage('quiz.paperSheet.grade', { n: photos.length })}
            </button>
          </div>
          {busy && progress !== null && progress < 1 ? <UploadProgressBar fraction={progress} className="mt-2" /> : null}
        </>
      ) : (
        <div className="mt-2 space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs text-slate-400">
              {t('quiz.paperSheet.studentId')}
              <input
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-base text-slate-100"
              />
            </label>
            <label className="block text-xs text-slate-400">
              {t('quiz.paperSheet.studentName')}
              <input
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-base text-slate-100"
              />
            </label>
          </div>
          {!studentId.trim() ? <p className="text-xs text-rose-300">{t('quiz.paperSheet.noStudentId')}</p> : null}
          {match ? (
            <p className={`text-xs ${match.kind === 'new' ? 'text-slate-300' : 'text-amber-200'}`}>
              {match.kind === 'online'
                ? formatMessage('quiz.paperSheet.matchOnline', { name: match.display_name ?? '' })
                : match.kind === 'paper'
                  ? formatMessage('quiz.paperSheet.matchPaper', { name: match.display_name ?? '' })
                  : t('quiz.paperSheet.matchNew')}
            </p>
          ) : null}
          {result.choice_answers.length > 0 ? (
            <p className="text-xs text-slate-300">
              {t('quiz.paperSheet.choiceAnswers')}：{result.choice_answers.map((c) => `${c.number}.${c.letters}`).join('　')}
              {match?.kind === 'online' ? <span className="ml-1 text-slate-500">{t('quiz.paperSheet.choiceKeptOnline')}</span> : null}
            </p>
          ) : null}
          <ul className="space-y-1.5">
            {result.essays.map((e) => (
              <li key={e.question_id} className="rounded border border-slate-700 bg-slate-950/50 px-2 py-1.5 text-xs text-slate-300">
                <span className="font-medium text-slate-100">{formatMessage('quiz.paperSheet.questionNumber', { n: e.number })}</span>
                <span className="ml-2 font-mono">{e.score} / {e.max_score}</span>
                {e.feedback ? <p className="mt-0.5 text-slate-400">{e.feedback}</p> : null}
              </li>
            ))}
          </ul>
          <p className="text-sm text-slate-200">{formatMessage('quiz.paperSheet.essayTotal', { score: essayTotal, max: essayMax })}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="rounded border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-sm text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              {saving ? t('quiz.paperSheet.saving') : t('quiz.paperSheet.save')}
            </button>
            <button type="button" onClick={reset} disabled={saving} className="rounded border border-slate-600 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800">
              {t('quiz.paperSheet.discard')}
            </button>
          </div>
        </div>
      )}
      {error ? <p className="mt-2 text-xs text-rose-400">{error}</p> : null}
      {savedMsg ? <p className="mt-2 text-xs text-emerald-300">{savedMsg}</p> : null}
    </div>
  );
}
