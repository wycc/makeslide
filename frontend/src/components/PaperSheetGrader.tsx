import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { ApiError, gradePaperSheet } from '../lib/api';
import { usesNativeCamera } from '../lib/paperSheetCamera';
import { PaperSheetCamera } from './PaperSheetCamera';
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
  /** AI 評完、成為一份待確認答卷後通知外層重新載入待確認列表。 */
  onUploaded: () => void;
}

/**
 * 老師端拍照：用手機相機或電腦攝影機拍一位學生的紙本答卷（可多張）上傳，AI 找姓名學號、讀選擇題答案、評問答題。
 * 結果不在這裡確認——它會出現在「待確認答卷」（PendingPaperSheets），手機和其他電腦都看得到，
 * 老師可以一邊用手機繼續拍下一份，一邊在電腦上訂正、存檔。
 */
export function PaperSheetGrader({ pdfId, quizId, onUploaded }: PaperSheetGraderProps) {
  const { t } = useI18n();
  const formatMessage = (key: Parameters<typeof t>[0], values: Record<string, string | number>) => interpolateTemplate(t(key), values);
  const inputRef = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [nativeCamera] = useState(usesNativeCamera);
  const [cameraOpen, setCameraOpen] = useState(false);
  const addPhotos = useCallback((files: File[]) => setPhotos((prev) => [...prev, ...files].slice(0, MAX_PHOTOS)), []);
  const addCaptured = useCallback((photo: File) => addPhotos([photo]), [addPhotos]);

  useEffect(() => {
    const urls = photos.map((p) => URL.createObjectURL(p));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  const grade = async () => {
    setError(null);
    setDoneMsg(null);
    setProgress(0);
    try {
      const blobs = await Promise.all(photos.map(shrinkPhoto));
      const res = await gradePaperSheet(pdfId, quizId, blobs, setProgress);
      setDoneMsg(formatMessage('quiz.paperSheet.uploaded', { who: [res.student_id, res.student_name].filter(Boolean).join(' ') || t('quiz.essay.anonymous') }));
      setPhotos([]);
      onUploaded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.paperSheet.gradeFailed'));
    } finally {
      setProgress(null);
    }
  };

  const busy = progress !== null;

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
          if (files.length > 0) addPhotos(files);
        }}
      />
      {cameraOpen ? (
        <PaperSheetCamera disabled={busy || photos.length >= MAX_PHOTOS} onCapture={addCaptured} onClose={() => setCameraOpen(false)} />
      ) : null}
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
        {cameraOpen ? null : (
          <button
            type="button"
            onClick={() => (nativeCamera ? inputRef.current?.click() : setCameraOpen(true))}
            disabled={busy || photos.length >= MAX_PHOTOS}
            className="rounded border border-slate-600 bg-slate-800/70 px-3 py-1.5 text-sm text-slate-100 hover:bg-slate-700 disabled:opacity-50"
          >
            {photos.length === 0 ? t('quiz.paperSheet.takePhoto') : t('quiz.paperSheet.addPhoto')}
          </button>
        )}
        {nativeCamera ? null : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy || photos.length >= MAX_PHOTOS}
            className="rounded border border-slate-600 bg-slate-800/70 px-3 py-1.5 text-sm text-slate-100 hover:bg-slate-700 disabled:opacity-50"
          >
            {t('quiz.paperSheet.pickFiles')}
          </button>
        )}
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
      {error ? <p className="mt-2 text-xs text-rose-400">{error}</p> : null}
      {doneMsg ? <p className="mt-2 text-xs text-emerald-300">{doneMsg}</p> : null}
    </div>
  );
}
