import { useCallback, useEffect, useRef, useState } from 'react';

import { useI18n } from '../../i18n';
import {
  cancelChatGptDeviceLogin,
  disconnectChatGpt,
  fetchChatGptOAuthStatus,
  startChatGptDeviceLogin,
  type ChatGptOAuthStatus,
} from '../../lib/api/system';

const BUTTON_CLASS = 'rounded-md border border-border px-3 py-1.5 text-sm text-text hover:bg-border disabled:opacity-50';
const POLL_MS = 3000;

/**
 * Sign in with a ChatGPT plan instead of an API key.
 *
 * Device code, not a redirect: this server is usually reached remotely, and OpenAI only redirects
 * this client to a loopback address. So the user opens OpenAI's page on any device, types the
 * code shown here, and the backend — which is polling OpenAI — saves the sign-in. This field only
 * shows the code and polls the backend until the state changes.
 */
export function ChatGptLoginField(props: { onConnectedChange?: (connected: boolean) => void }) {
  const { t } = useI18n();
  const { onConnectedChange } = props;
  const [status, setStatus] = useState<ChatGptOAuthStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  const apply = useCallback((next: ChatGptOAuthStatus) => {
    setStatus(next);
    onConnectedChange?.(next.connected);
  }, [onConnectedChange]);

  const refresh = useCallback(async () => {
    try {
      apply(await fetchChatGptOAuthStatus());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [apply]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Poll only while a code is waiting to be entered.
  const waiting = status?.pending != null;
  useEffect(() => {
    if (!waiting) return undefined;
    timer.current = window.setInterval(() => { void refresh(); }, POLL_MS);
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
    };
  }, [waiting, refresh]);

  const run = async (action: () => Promise<ChatGptOAuthStatus>) => {
    setBusy(true);
    setError(null);
    try {
      apply(await action());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const pending = status?.pending ?? null;
  const shownError = error ?? status?.last_error ?? null;

  return (
    <div className="space-y-2 rounded-md border border-border bg-bg/60 p-3 text-sm text-text sm:col-span-2">
      <div className="font-medium">{t('settings.chatgptLogin.title')}</div>
      {status?.connected ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-emerald-600 dark:text-emerald-400">
            {t('settings.chatgptLogin.connected')}
            {status.email ? ` · ${status.email}` : ''}
            {status.plan ? ` · ${status.plan}` : ''}
          </span>
          <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={() => void run(startChatGptDeviceLogin)}>
            {t('settings.chatgptLogin.reconnect')}
          </button>
          <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={() => void run(disconnectChatGpt)}>
            {t('settings.chatgptLogin.disconnect')}
          </button>
        </div>
      ) : (
        <div className="text-muted">{t('settings.chatgptLogin.notConnected')}</div>
      )}

      {pending ? (
        <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3">
          <div>{t('settings.chatgptLogin.step1')}{' '}
            <a href={pending.verification_url} target="_blank" rel="noreferrer" className="text-primary underline">{pending.verification_url}</a>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('settings.chatgptLogin.step2')}</span>
            <code className="rounded bg-border/60 px-2 py-1 font-mono text-base tracking-widest">{pending.user_code}</code>
            <button
              type="button"
              className={BUTTON_CLASS}
              onClick={() => { void navigator.clipboard?.writeText(pending.user_code).catch(() => undefined); }}
            >
              {t('settings.chatgptLogin.copyCode')}
            </button>
          </div>
          <div className="text-xs text-muted">
            {t('settings.chatgptLogin.waiting').replace('{time}', new Date(pending.expires_at).toLocaleTimeString())}
          </div>
          <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={() => void run(cancelChatGptDeviceLogin)}>
            {t('settings.chatgptLogin.cancel')}
          </button>
        </div>
      ) : status && !status.connected ? (
        <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={() => void run(startChatGptDeviceLogin)}>
          {t('settings.chatgptLogin.signIn')}
        </button>
      ) : null}

      {shownError ? <div className="text-xs text-red-600 dark:text-red-400">{shownError}</div> : null}
      <div className="text-xs text-muted">{t('settings.chatgptLogin.hint')}</div>
    </div>
  );
}
