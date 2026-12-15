import { Route, Routes } from 'react-router-dom';
import HomePage from './pages/HomePage';
import ImportTextPage from './pages/ImportTextPage';
import PlayPage from './pages/PlayPage';
import { AnimationPreviewPage } from './pages/AnimationPreviewPage';
import QuizBuilderPage from './pages/QuizBuilderPage';
import SettingsPage from './pages/SettingsPage';
import SystemDataPage from './pages/SystemDataPage';
import RemoteControllerPage from './pages/RemoteControllerPage';
import TemplatesPage from './pages/TemplatesPage';
import { useEffect, useState } from 'react';
import { getAuthStatus, getOpenAIKeyStatus } from './lib/api';
import { useI18n } from './i18n';
import { useLocation, useNavigate } from 'react-router-dom';
import CreditExhaustedDialog from './components/CreditExhaustedDialog';
import ApiKeyRequiredDialog, { shouldShowApiKeyOnboardingPrompt } from './components/ApiKeyRequiredDialog';
import { isAtLockedPath, useQuizNavigationLock } from './lib/quizNavigationLock';
import InstalledAppQuizResume from './components/InstalledAppQuizResume';

const PUBLIC_AUTH_PATHS = new Set(['/settings']);

function hasShareToken(search: string): boolean {
  const token = new URLSearchParams(search).get('share');
  return Boolean(token && token.trim());
}

export default function App() {
  const { t } = useI18n();
  const [checked, setChecked] = useState(false);
  const [apiKeyOnboardingOpen, setApiKeyOnboardingOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  // 作答鎖（docs/quiz-robustness-fixes.md #9）：學生作答中，網址被「上一頁」手勢或連結改掉時，路由仍渲染
  // 同一個測驗頁（不卸載、不重新掛載），並立刻把網址換回測驗頁。
  const quizLock = useQuizNavigationLock();
  const quizLockRedirect = quizLock && !isAtLockedPath(quizLock, location.pathname, location.search) ? quizLock.path : null;
  useEffect(() => {
    if (quizLockRedirect) navigate(quizLockRedirect, { replace: true });
  }, [quizLockRedirect, navigate]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const auth = await getAuthStatus();
        if (!alive) return;
        const sharedAccess = hasShareToken(location.search);
        if (auth.google_enabled && !auth.authenticated && !PUBLIC_AUTH_PATHS.has(location.pathname) && !sharedAccess) {
          navigate('/settings', { replace: true });
          return;
        }

        const status = await getOpenAIKeyStatus();
        if (!alive) return;
        if (!status.has_key && !sharedAccess) {
          setApiKeyOnboardingOpen(shouldShowApiKeyOnboardingPrompt(status.has_key));
        }
      } finally {
        if (alive) setChecked(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [location.pathname, location.search, navigate]);

  if (!checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-100">
        <p className="text-sm text-slate-400">{t('app.loadingSettings')}</p>
      </div>
    );
  }

  const isBarePreview = location.pathname.startsWith('/preview/');

  return (
    <>
      <Routes location={quizLockRedirect ?? location}>
        <Route path="/" element={<HomePage />} />
        <Route path="/import-text" element={<ImportTextPage />} />
        <Route path="/play/:id" element={<PlayPage />} />
        {/* 只顯示一頁的動畫，沒有頁首/面板/控制列——給 Playwright、VSCode 內建瀏覽器等除錯用。 */}
        <Route path="/preview/:id" element={<AnimationPreviewPage />} />
        <Route path="/play/:id/quizzes" element={<QuizBuilderPage />} />
        <Route path="/remote/:id" element={<RemoteControllerPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/system" element={<SystemDataPage />} />
        <Route
          path="*"
          element={
            <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-100">
              <p>404 Not Found</p>
            </div>
          }
        />
      </Routes>
      {quizLock ? null : <InstalledAppQuizResume />}
      {/* 這些全域對話框會整個蓋住畫面。在「只顯示動畫」的預覽進入點上，那等於截圖裡拍到的是
          對話框而不是動畫——而這個頁面存在的唯一理由就是被截圖/被自動化觀察。 */}
      {isBarePreview ? null : (
        <>
          <CreditExhaustedDialog />
          <ApiKeyRequiredDialog onboardingOpen={apiKeyOnboardingOpen} onOnboardingClose={() => setApiKeyOnboardingOpen(false)} />
        </>
      )}
    </>
  );
}
