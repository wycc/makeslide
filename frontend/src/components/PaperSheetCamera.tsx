import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { listCameras, loadPreferredCamera, openCamera, savePreferredCamera } from '../lib/paperSheetCamera';

export interface PaperSheetCameraProps {
  /** 不能再拍（上傳中或已達張數上限）。 */
  disabled: boolean;
  onCapture: (photo: File) => void;
  onClose: () => void;
}

/**
 * 電腦上拍紙本答卷：在頁面內即時預覽攝影機並拍照。電腦版瀏覽器會忽略 `<input capture>`、只開選檔
 * 視窗，所以要自己用 getUserMedia。拍完不關閉，方便翻面或換下一頁連續拍。
 */
export function PaperSheetCamera({ disabled, onCapture, onClose }: PaperSheetCameraProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraId, setCameraId] = useState(loadPreferredCamera);
  const [activeId, setActiveId] = useState('');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<'unsupported' | 'denied' | 'notFound' | 'failed' | null>(null);

  useEffect(() => {
    // 切換攝影機或關閉時，還在等權限的舊請求也要把拿到的串流關掉，否則攝影機燈會一直亮。
    let cancelled = false;
    let stream: MediaStream | null = null;
    setReady(false);
    setError(null);
    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('unsupported');
        return;
      }
      try {
        const opened = await openCamera(cameraId);
        if (cancelled) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
        const track = opened.getVideoTracks()[0];
        track?.addEventListener('ended', () => {
          if (cancelled) return;
          setReady(false);
          setError('failed');
        });
        setActiveId(track?.getSettings().deviceId ?? '');
        if (videoRef.current) {
          videoRef.current.srcObject = opened;
          void videoRef.current.play().catch(() => {});
        }
        // 取得權限之後才看得到攝影機名稱。
        const found = await listCameras();
        if (!cancelled) setCameras(found);
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : '';
        setError(name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' ? 'notFound' : 'failed');
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [cameraId]);

  const capture = useCallback(() => {
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) onCapture(new File([blob], `sheet-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.92,
    );
  }, [onCapture]);

  return (
    <div className="mt-2 space-y-2">
      {cameras.length > 1 ? (
        <label className="flex items-center gap-2 text-xs text-slate-300">
          {t('quiz.paperSheet.camera')}
          <select
            value={activeId}
            onChange={(e) => {
              savePreferredCamera(e.target.value);
              setCameraId(e.target.value);
            }}
            className="min-w-0 max-w-xs rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100"
          >
            {cameras.map((camera, i) => (
              <option key={camera.deviceId} value={camera.deviceId}>
                {camera.label || `${t('quiz.paperSheet.camera')} ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-rose-400">
          {t(`quiz.paperSheet.camera_${error}`)}
        </p>
      ) : null}
      <video
        ref={videoRef}
        playsInline
        muted
        onLoadedData={() => setReady(true)}
        className={`max-h-[70vh] max-w-full rounded border border-slate-700 bg-black ${error ? 'hidden' : ''}`}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={capture}
          disabled={disabled || !ready}
          className="rounded border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-sm text-amber-100 hover:bg-amber-500/25 disabled:opacity-50"
        >
          {t('quiz.paperSheet.capture')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded border border-slate-600 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
        >
          {t('quiz.paperSheet.closeCamera')}
        </button>
      </div>
    </div>
  );
}
