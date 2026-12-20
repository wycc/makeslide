import { useEffect, useRef } from 'react';
import { useI18n } from '../../i18n';

/**
 * Shown after the settings are saved. Saving used to send the user back to the home page, which
 * threw away their place when they only meant to save and keep adjusting; the page now stays put
 * and this confirms the save instead (the inline banner sits at the top and is easy to miss once
 * the form is scrolled).
 */
export default function SettingsSavedDialog({ message, onClose }: { message: string; onClose: () => void }) {
  const { t } = useI18n();
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="settings-saved-title"
        className="w-full max-w-sm rounded-xl border border-border bg-surface p-5 text-center shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/15 text-xl text-emerald-600 dark:text-emerald-300">
          ✓
        </div>
        <h2 id="settings-saved-title" className="text-base font-semibold text-text">{message}</h2>
        <button
          ref={okRef}
          type="button"
          onClick={onClose}
          className="mt-4 rounded-md bg-text px-6 py-2 text-sm font-medium text-bg"
        >
          {t('settings.savedOk')}
        </button>
      </div>
    </div>
  );
}
