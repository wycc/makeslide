import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { extractImageFileFromDataTransfer, readImageFromClipboardApi } from '../../lib/clipboardImage';

type Props = {
  disabled: boolean;
  onApply: (file: File) => void;
  onCancel: () => void;
};

/**
 * "更換底圖" panel: the new base image comes from the clipboard (Ctrl+V into the focused box, the
 * 從剪貼簿貼上 button, or drag-and-drop), with a file picker only as a fallback. A preview is shown
 * before anything is replaced.
 */
export function ReplaceBasePastePanel({ disabled, onApply, onCancel }: Props) {
  const { t } = useI18n();
  const zoneRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    zoneRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const accept = (next: File | null) => {
    if (!next) {
      setError(t('play.elements.replaceBaseNoImage'));
      return;
    }
    setError(null);
    setFile(next);
  };

  const readClipboard = async () => {
    try {
      accept(await readImageFromClipboardApi());
    } catch {
      setError(t('play.elements.replaceBaseClipboardDenied'));
      zoneRef.current?.focus();
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-border bg-surface p-3">
      <div
        ref={zoneRef}
        tabIndex={0}
        // contentEditable gives the box a native "貼上" context-menu entry; typing is blocked below.
        contentEditable={!disabled}
        suppressContentEditableWarning
        role="textbox"
        aria-label={t('play.elements.replaceBasePasteZone')}
        onBeforeInput={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
          else if (e.key === 'Enter' && file) {
            e.preventDefault();
            onApply(file);
          }
        }}
        onPaste={(e) => {
          // Keep the page-level paste handler from also adding the image as an element.
          e.preventDefault();
          e.stopPropagation();
          void extractImageFileFromDataTransfer(e.clipboardData).then(accept);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          void extractImageFileFromDataTransfer(e.dataTransfer).then(accept);
        }}
        className={`flex min-h-[7rem] cursor-text items-center justify-center rounded-md border-2 border-dashed p-2 text-center text-xs outline-none focus:border-brand ${
          dragOver ? 'border-brand bg-brand/10' : 'border-border bg-surface-muted'
        } text-muted caret-transparent`}
      >
        {previewUrl ? (
          <img src={previewUrl} alt="" className="pointer-events-none max-h-48 max-w-full rounded object-contain" />
        ) : (
          <span className="pointer-events-none select-none">{t('play.elements.replaceBasePasteHint')}</span>
        )}
      </div>
      {error ? <p className="text-[11px] text-danger">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          className="rounded-md border border-brand bg-brand/10 px-2 py-1 text-brand disabled:opacity-40"
          disabled={disabled || !file}
          onClick={() => file && onApply(file)}
        >
          {t('play.elements.replaceBaseApply')}
        </button>
        <button
          type="button"
          className="rounded-md border border-border bg-surface px-2 py-1 text-text hover:bg-surface-muted disabled:opacity-40"
          disabled={disabled}
          onClick={() => void readClipboard()}
        >
          📋 {t('play.elements.replaceBaseFromClipboard')}
        </button>
        <button
          type="button"
          className="rounded-md border border-border bg-surface px-2 py-1 text-text hover:bg-surface-muted disabled:opacity-40"
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          📁 {t('play.elements.replaceBaseChooseFile')}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null;
            e.target.value = '';
            if (picked) accept(picked);
          }}
        />
        <button type="button" className="ml-auto px-2 py-1 text-muted hover:text-text" onClick={onCancel}>
          {t('play.elements.replaceBaseCancel')}
        </button>
      </div>
    </div>
  );
}
