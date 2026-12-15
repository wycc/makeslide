import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { forgetLastQuizPath, isInstalledDisplayMode, readLastQuizPath } from '../lib/installedApp';

/**
 * 從主畫面安裝的 App 開啟時（主畫面圖示一律從首頁開啟），若剛才在瀏覽器開過測驗，
 * 在畫面下方顯示「回到測驗」。瀏覽器分頁裡不顯示；已在測驗頁也不顯示。
 */
export default function InstalledAppQuizResume() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed || !isInstalledDisplayMode()) return null;
  const path = readLastQuizPath();
  if (!path) return null;
  const here = `${location.pathname}${location.search}`;
  if (here === path || location.pathname.endsWith('/quizzes')) return null;
  return (
    <div className="fixed inset-x-0 bottom-4 z-[300] flex justify-center px-4">
      <div className="flex w-full max-w-md items-center gap-3 rounded-xl border border-sky-400/60 bg-slate-900/95 p-3 shadow-2xl">
        <p className="min-w-0 flex-1 text-xs text-slate-300">{t('app.resumeQuizHint')}</p>
        <button
          type="button"
          onClick={() => navigate(path)}
          className="rounded-md border border-emerald-500/50 bg-emerald-500/20 px-4 py-2 text-sm font-semibold text-emerald-100"
        >
          {t('app.resumeQuiz')}
        </button>
        <button
          type="button"
          aria-label="×"
          onClick={() => { forgetLastQuizPath(); setDismissed(true); }}
          className="px-1 text-lg leading-none text-slate-400"
        >
          ×
        </button>
      </div>
    </div>
  );
}
