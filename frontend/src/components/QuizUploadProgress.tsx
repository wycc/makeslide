import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import type { QuizRecorderStatus } from '../hooks/useQuizRecorder';

/** 上傳進度條（fraction 0～1）。 */
export function UploadProgressBar({ fraction, className = '' }: { fraction: number; className?: string }): JSX.Element {
  const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={`h-2 w-full overflow-hidden rounded-full bg-slate-800 ${className}`}
    >
      <div className="h-full rounded-full bg-sky-400 transition-[width] duration-200" style={{ width: `${percent}%` }} />
    </div>
  );
}

/**
 * 交卷後監考錄影上傳中的提示（固定在畫面頂端）：進度百分比、重試倒數、「請勿關閉此頁面」。
 * 錄影只在記憶體裡，上傳完成前關掉分頁就沒了（60 人壓力模擬：完成畫面停 8 秒就關頁的 13 人錄影遺失）。
 */
export function RecordingUploadBanner({ status, error, uploadProgress, retryAt }: {
  status: QuizRecorderStatus;
  error: string | null;
  uploadProgress: number | null;
  retryAt: number | null;
}): JSX.Element | null {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (retryAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  if (status !== 'uploading' && status !== 'error') return null;
  const failed = status === 'error';
  let text: string;
  if (failed) {
    text = t('quiz.recordingUpload.failed');
  } else if (retryAt !== null || error === 'upload_retrying') {
    const seconds = retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000));
    text = t('quiz.recordingUpload.retrying').replace('{seconds}', String(seconds));
  } else if (uploadProgress !== null && uploadProgress >= 1) {
    text = t('quiz.recordingUpload.processing');
  } else {
    text = t('quiz.recordingUpload.uploading').replace('{percent}', String(Math.round((uploadProgress ?? 0) * 100)));
  }
  return (
    <div
      role="status"
      data-testid="recording-upload-banner"
      className={`fixed inset-x-0 top-0 z-[300] border-b px-4 py-3 text-center text-sm font-semibold shadow-lg ${failed ? 'border-rose-400/60 bg-rose-700/95 text-rose-50' : 'border-amber-300/60 bg-amber-600/95 text-amber-50'}`}
    >
      <p>{text}</p>
      {!failed && retryAt === null ? <UploadProgressBar fraction={uploadProgress ?? 0} className="mx-auto mt-2 max-w-md bg-amber-900/60" /> : null}
    </div>
  );
}
