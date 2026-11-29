import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { applyThemePreference, watchSystemThemeChange } from './lib/theme';
import { installShareTokenFetch } from './lib/shareTokenFetch';
import 'katex/dist/katex.min.css';
import './index.css';

// The inline script in index.html already applied the stored theme before first
// paint; re-apply here so the result stays consistent if the bundle's theme
// logic ever diverges, and keep following OS changes while in `system` mode.
applyThemePreference();
watchSystemThemeChange();
// 分享連結進來的分頁：對該簡報的所有 API 請求補上分享 token（私人簡報的測驗頁才讀得到題目）。
installShareTokenFetch();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>,
);
