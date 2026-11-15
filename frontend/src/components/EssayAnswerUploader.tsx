import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { uploadEssayAnswer } from '../lib/api';
import { withProctorExemption } from '../lib/proctorExemption';
import { UploadProgressBar } from './QuizUploadProgress';
import type { SyncCameraError } from '../types';

export interface EssayAnswerUploaderProps {
  pdfId: string | undefined;
  quizId: number;
  questionId: string;
  clientId: string;
  sessionId: string | null;
  resolveCode: () => Promise<string | null>;
  disabled?: boolean;
  /** 上傳成功後回報這題目前已上傳的照片（交卷前檢查未作答、作答證明 PDF 嵌入照片用）。 */
  onUploaded?: (photos: File[]) => void;
  /** App 內相機打不開時回報原因（隨進度送給老師，名單上標「相機無法使用」）。 */
  onCameraError?: (reason: SyncCameraError) => void;
}

type Status = 'idle' | 'uploading' | 'done' | 'error';
/** 單題問答題一次最多上傳幾張照片，需與後端 quizzes.ts 的 MAX_ESSAY_PHOTOS 一致。 */
const MAX_ESSAY_PHOTOS = 10;
/** 拍照/選檔累積的一張作答照片，url 為對應的 object URL（釋放用）。 */
interface Photo {
  file: File;
  url: string;
}

/**
 * 問答題（essay）作答：學生在紙上寫完後拍照上傳。只能用「開啟相機」——以 getUserMedia 在
 * App 內即時預覽並拍照（手機優先後鏡頭）；刻意不提供選檔，避免上傳事先準備或別人傳來的圖。
 * App 內相機打不開時（LINE／IG 內建瀏覽器不支援 getUserMedia、或權限被拒；2026-11-03 一堂課有
 * 6 位學生因此交了沒照片的卷）才退回帶 `capture="environment"` 的原生相機輸入：手機會直接開相機
 * App 現場拍，不是相簿，仍擋得住事先準備的圖。失敗原因同時回報給老師。
 * 拍下的照片累積到同一份清單，可逐張移除，最後一起上傳；伺服器 AI 閱卷
 *（分數不回傳給學生，僅供老師檢視）。
 */
export function EssayAnswerUploader({ pdfId, quizId, questionId, clientId, sessionId, resolveCode, disabled, onUploaded, onCameraError }: EssayAnswerUploaderProps) {
  const { t } = useI18n();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  // 上傳進度 0～1；傳完（1）之後伺服器還要處理與 AI 閱卷，畫面改說「處理中」。
  const [progress, setProgress] = useState(0);
  // 上傳中關掉分頁照片就沒送到：讓瀏覽器跳出確認。
  useEffect(() => {
    if (status !== 'uploading') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [status]);

  // 即時相機狀態。
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<SyncCameraError | null>(null);
  const onCameraErrorRef = useRef(onCameraError);
  onCameraErrorRef.current = onCameraError;
  const reportCameraError = useCallback((reason: SyncCameraError) => {
    setCameraError(reason);
    onCameraErrorRef.current?.(reason);
  }, []);

  // 卸載時釋放所有 object URL 與相機串流，避免記憶體外洩與相機燈長亮。
  const photosRef = useRef<Photo[]>([]);
  photosRef.current = photos;
  useEffect(() => () => {
    photosRef.current.forEach((p) => URL.revokeObjectURL(p.url));
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const addFiles = useCallback((list: File[]) => {
    const images = list.filter((f) => f.type.startsWith('image/'));
    if (images.length === 0) return;
    setPhotos((prev) => {
      // Keep at most MAX_ESSAY_PHOTOS per answer, matching the server's per-request files limit, so
      // we never build an upload the backend would reject; extra picks are simply ignored.
      const accepted = images.slice(0, Math.max(0, MAX_ESSAY_PHOTOS - prev.length));
      return [...prev, ...accepted.map((file) => ({ file, url: URL.createObjectURL(file) }))];
    });
    setStatus('idle');
  }, []);

  const removeAt = useCallback((index: number) => {
    setPhotos((prev) => {
      const target = prev[index];
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((_, i) => i !== index);
    });
    setStatus('idle');
  }, []);

  const closeCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
  }, []);

  const openCamera = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      reportCameraError('unsupported');
      return;
    }
    try {
      // 手機優先用後鏡頭拍紙本（ideal 而非 exact，桌機沒有後鏡頭時仍可退回可用相機）。
      // 權限提示會讓視窗失焦、Android 還會退出全螢幕：包在監考豁免裡，不算學生離開作答頁。
      const stream = await withProctorExemption(() =>
        navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }),
      );
      streamRef.current = stream;
      setCameraError(null);
      setCameraOn(true);
    } catch {
      reportCameraError('denied');
    }
  }, [reportCameraError]);

  // <video> 只在 cameraOn 時渲染，故串流要在渲染後才綁上去。
  useEffect(() => {
    if (cameraOn && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.muted = true;
      void videoRef.current.play().catch(() => {});
    }
  }, [cameraOn]);

  const capture = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return; // 串流尚未就緒
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        addFiles([new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' })]);
      },
      'image/jpeg',
      0.9,
    );
  }, [addFiles]);

  const onUpload = useCallback(async () => {
    if (!pdfId || !sessionId || photos.length === 0) return;
    setStatus('uploading');
    setProgress(0);
    try {
      const code = await resolveCode();
      await uploadEssayAnswer(pdfId, quizId, { client_id: clientId, session_id: sessionId, code, question_id: questionId, photos: photos.map((p) => p.file) }, setProgress);
      setStatus('done');
      onUploaded?.(photos.map((p) => p.file));
    } catch {
      setStatus('error');
    }
  }, [pdfId, sessionId, photos, resolveCode, quizId, clientId, questionId, onUploaded]);

  const busy = disabled || status === 'uploading';

  return (
    <div className="mt-3 rounded-lg border border-slate-700 bg-slate-900/60 p-3">
      <p className="mb-2 text-xs text-slate-400">{t('quiz.essay.uploadHint')}</p>

      <div className="flex flex-wrap items-center gap-2">
        {!cameraOn ? (
          <button
            type="button"
            onClick={() => void openCamera()}
            disabled={busy}
            className="rounded border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-100 hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            📷 {t('quiz.essay.cameraOpen')}
          </button>
        ) : null}
      </div>

      {cameraError ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-rose-300">
            {cameraError === 'unsupported' ? t('quiz.essay.cameraUnsupported') : t('quiz.essay.cameraDenied')}
          </p>
          {/* 退回原生相機：capture="environment" 讓手機直接開相機 App（不是相簿），一次一張、可重複拍。 */}
          <label className={`inline-flex cursor-pointer items-center rounded border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-100 hover:bg-sky-500/25 ${busy ? 'pointer-events-none opacity-50' : ''}`}>
            📷 {t('quiz.essay.nativeCamera')}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              disabled={busy}
              className="sr-only"
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
          </label>
        </div>
      ) : null}

      {cameraOn ? (
        <div className="mt-2 space-y-2">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video ref={videoRef} playsInline muted className="w-full max-w-sm rounded border border-slate-700 bg-black" />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={capture}
              disabled={busy}
              className="rounded-md border border-sky-500/50 bg-sky-500/20 px-4 py-1.5 text-sm text-sky-100 hover:bg-sky-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              📸 {t('quiz.essay.cameraCapture')}
            </button>
            <button
              type="button"
              onClick={closeCamera}
              className="rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-700"
            >
              {t('quiz.essay.cameraClose')}
            </button>
          </div>
        </div>
      ) : null}

      {photos.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <div key={p.url} className="relative">
              <img src={p.url} alt={`answer-${i}`} className="h-20 w-20 rounded border border-slate-700 object-cover" />
              {!busy && status !== 'done' ? (
                <button
                  type="button"
                  onClick={() => removeAt(i)}
                  title={t('quiz.essay.removePhoto')}
                  aria-label={t('quiz.essay.removePhoto')}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-slate-600 bg-slate-900 text-xs text-slate-200 hover:bg-rose-600 hover:text-white"
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void onUpload()}
          disabled={busy || photos.length === 0 || status === 'done'}
          className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-4 py-1.5 text-sm text-emerald-100 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {status === 'uploading'
            ? t('quiz.essay.uploading')
            : status === 'done'
              ? t('quiz.essay.uploaded')
              : photos.length > 0
                ? `${t('quiz.essay.uploadButton')}（${photos.length}）`
                : t('quiz.essay.uploadButton')}
        </button>
        {status === 'done' ? <span className="text-xs text-emerald-300">{t('quiz.essay.uploadedHint')}</span> : null}
        {status === 'error' ? <span className="text-xs text-rose-300">{t('quiz.essay.uploadFailed')}</span> : null}
      </div>
      {status === 'uploading' ? (
        <div className="mt-2 space-y-1" role="status" data-testid="essay-upload-progress">
          <UploadProgressBar fraction={progress} className="max-w-sm" />
          <p className="text-xs font-semibold text-amber-200">
            {progress >= 1
              ? t('quiz.essay.processing')
              : t('quiz.essay.uploadingProgress').replace('{percent}', String(Math.round(progress * 100)))}
          </p>
        </div>
      ) : photos.length > 0 && status !== 'done' ? (
        // 拍好了但還沒上傳：提醒要按上傳、完成前別關頁（拍了沒上傳的照片只在這支手機的記憶體裡）。
        <p className="mt-2 text-xs font-semibold text-amber-200" data-testid="essay-pending-hint">
          {t('quiz.essay.pendingHint').replace('{count}', String(photos.length))}
        </p>
      ) : null}
    </div>
  );
}
