import React, { useEffect, useState } from 'react';
import { fetchQuizAccessCode, type QuizAccessCodeResponse } from '../lib/api';
import { useI18n } from '../i18n';
import { usePollJoinQrCode } from '../pages/play/usePollJoinQrCode';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function clockText(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function hmText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * 開考後老師測驗頁右側的「考場畫面」，給投影用：考試連結的 QR code、每 2 分鐘更換的六位數考場
 * 驗證碼、現在時間（大字）。學生要輸入畫面上的驗證碼才能開始作答，不在考場的人看不到就進不來。
 * 驗證碼由伺服器產生，這裡在換碼時刻重新抓一次（另每 15 秒保險抓一次）。
 */
export function QuizExamAccessPanel({
  pdfId,
  quizTitle,
  endsAt,
  onShowEditor,
  extendButton,
}: {
  pdfId: string;
  quizTitle: string;
  endsAt: string | null;
  onShowEditor: () => void;
  /** 「延長 30 分鐘」按鈕；沒給就不顯示。 */
  extendButton?: React.ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const [access, setAccess] = useState<QuizAccessCodeResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const { pollJoinQrImageUrl: qrImageUrl, pollJoinShareUrl: shareUrl } = usePollJoinQrCode({ pdfId, active: true, eligible: true });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // 每次抓完都排下一次：換碼時刻（多等 0.5 秒避開邊界），最長 15 秒保險抓一次（電腦休眠、時鐘誤差）。
  // 不能把下一次排程綁在 expires_at 的變化上：同一時段內重抓拿到的 expires_at 一樣，排程就會停掉，
  // 畫面一直停在舊碼（e2e 換碼檢查抓到過）。
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      let nextMs = 5_000;
      try {
        const res = await fetchQuizAccessCode(pdfId);
        if (cancelled) return;
        setAccess(res);
        setLoadFailed(false);
        nextMs = Date.parse(res.expires_at) - Date.now() + 500;
      } catch {
        if (cancelled) return;
        setLoadFailed(true);
      }
      timer = window.setTimeout(() => void load(), Math.min(Math.max(nextMs, 500), 15_000));
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pdfId]);

  const expiresAtMs = access ? Date.parse(access.expires_at) : 0;
  const secondsLeft = expiresAtMs ? Math.max(0, Math.ceil((expiresAtMs - now.getTime()) / 1000)) : null;

  return (
    <section className="rounded-xl border border-fuchsia-500/40 bg-slate-900/80 p-5" aria-label={t('quiz.examPanel.title')}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-fuchsia-100">{t('quiz.examPanel.title')}・{quizTitle}</h2>
        <button
          type="button"
          onClick={onShowEditor}
          className="rounded border border-slate-600 bg-slate-800/60 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
        >
          {t('quiz.examPanel.showEditor')}
        </button>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center">
        <div className="flex flex-col items-center gap-2">
          {/* 白底：QR 掃描靠明暗對比，深色面板上掃不到。 */}
          <div className="rounded-lg bg-white p-3">
            {qrImageUrl ? (
              <img src={qrImageUrl} alt={t('quiz.examPanel.qrAlt')} className="h-64 w-64 max-w-full" />
            ) : (
              <div className="flex h-64 w-64 items-center justify-center text-sm text-slate-500">{t('quiz.examPanel.qrLoading')}</div>
            )}
          </div>
          {shareUrl ? <p className="max-w-full break-all text-center text-xs text-slate-400" data-testid="exam-link">{shareUrl}</p> : null}
        </div>
        <div className="flex flex-col items-center gap-6 text-center">
          {access?.required === false ? (
            <p className="text-sm text-slate-400">{t('quiz.examPanel.noCodeNeeded')}</p>
          ) : (
            <div>
              <p className="text-sm text-fuchsia-100/80">{t('quiz.examPanel.codeLabel')}</p>
              <p className="font-mono text-6xl font-bold tracking-[0.2em] text-amber-200 sm:text-7xl" aria-live="polite" data-testid="exam-access-code">
                {access?.code ?? (loadFailed ? '——' : '······')}
              </p>
              {secondsLeft !== null ? (
                <p className="mt-1 text-xs text-slate-400">{t('quiz.examPanel.codeChangesIn').replace('{seconds}', String(secondsLeft))}</p>
              ) : null}
            </div>
          )}
          <div>
            <p className="text-sm text-fuchsia-100/80">{t('quiz.examPanel.nowLabel')}</p>
            <p className="font-mono text-5xl font-bold tabular-nums text-slate-50 sm:text-6xl" data-testid="exam-clock">{clockText(now)}</p>
          </div>
          {endsAt ? (
            <div className="flex flex-wrap items-center justify-center gap-3">
              <p className="text-base text-amber-200" data-testid="exam-ends-at">{t('quiz.examPanel.endsAt').replace('{time}', hmText(endsAt))}</p>
              {extendButton}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
