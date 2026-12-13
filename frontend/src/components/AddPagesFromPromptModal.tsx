import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadProgressPercent } from '../lib/uploadProgress';
import { interpolateTemplate as formatMessage } from '../lib/interpolateTemplate';
import {
  ApiError,
  cancelAddPagesJob,
  continueAddPagesOutlineChat,
  fetchAddPagesStatus,
  parseAddPagesOutline,
  startAddPagesFromPrompt,
  type AddPagesJobState,
  type AddPagesOutlineChatMessage,
  type ParsedOutlineSlide,
} from '../lib/api';
import { useI18n, type TranslationKey } from '../i18n';
import { useProviderStatus } from '../lib/providerStatus';
import { trimChatForApi } from '../lib/tutorAddPagesSeed';

interface Props {
  pdfId: string;
  insertAfterPage: number;
  onClose: () => void;
  onDone: (totalPagesAfter: number, info: { imagesOnly: boolean; addedCount: number }) => void;
  /**
   * 從「AI 導師問這一頁」開啟時帶入的第一則訊息：直接進入 AI 大綱對話並自動送出。
   * `content` 送給大綱 LLM（含導師對話記錄），`display` 是對話框裡顯示的精簡版本。
   */
  initialRequest?: { content: string; display: string };
}

type ChatEntry = AddPagesOutlineChatMessage & { display?: string };

type Phase = 'mode-select' | 'outline-input' | 'review' | 'generating';
type Mode = 'manual' | 'ai';

const STEP_LABEL_KEYS: Record<string, TranslationKey> = {
  generating_outline: 'play.addPages.step.generatingOutline',
  rendering_images: 'play.addPages.step.renderingImages',
  generating_scripts: 'play.addPages.step.generatingScripts',
  synthesizing_audio: 'play.addPages.step.synthesizingAudio',
};

const POLL_INTERVAL_MS = 2000;
const IMAGES_ONLY_PREF_KEY = 'makeslide.addPages.imagesOnly';

function readImagesOnlyPref(): boolean {
  try {
    return window.localStorage.getItem(IMAGES_ONLY_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export default function AddPagesFromPromptModal({
  pdfId,
  insertAfterPage,
  onClose,
  onDone,
  initialRequest,
}: Props) {
  const { t } = useI18n();
  // 大綱對話與實際加頁都是 LLM 工作，後端沒有 key 會直接回 API_KEY_MISSING。
  const providerStatus = useProviderStatus();
  const llmDisabled = providerStatus.loaded && !providerStatus.llmEnabled;
  const [phase, setPhase] = useState<Phase>(initialRequest ? 'outline-input' : 'mode-select');
  const [mode, setMode] = useState<Mode>('ai');

  // Manual mode
  const [manualText, setManualText] = useState('');

  // AI mode
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);

  // Review phase
  const [outlineText, setOutlineText] = useState('');
  // 只新增頁面與圖片，逐字稿與語音之後在投影片管理一次產生（記住上次的選擇）。
  const [imagesOnly, setImagesOnly] = useState<boolean>(readImagesOnlyPref);
  const changeImagesOnly = (value: boolean) => {
    setImagesOnly(value);
    try {
      window.localStorage.setItem(IMAGES_ONLY_PREF_KEY, value ? '1' : '0');
    } catch {
      // 無法存偏好（隱私模式等）時只影響這次
    }
  };

  // How the backend will split the outline into pages (null = not parsed yet / parse failed).
  const [parsedSlides, setParsedSlides] = useState<ParsedOutlineSlide[] | null>(null);
  useEffect(() => {
    if (phase !== 'review') return;
    const text = outlineText.trim();
    if (!text) {
      setParsedSlides([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      parseAddPagesOutline(pdfId, text, controller.signal)
        .then(setParsedSlides)
        .catch(() => {
          if (!controller.signal.aborted) setParsedSlides(null);
        });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [phase, outlineText, pdfId]);

  // Generation phase
  const [jobState, setJobState] = useState<AddPagesJobState | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);

  // Common
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const pollStatus = useCallback(async () => {
    try {
      const state = await fetchAddPagesStatus(pdfId);
      setJobState(state);
      if (state.status === 'done') {
        stopPolling();
        onDone(state.totalPagesAfter ?? 0, {
          imagesOnly: state.imagesOnly === true,
          addedCount: state.addedPageNumbers.length,
        });
      } else if (state.status === 'failed') {
        stopPolling();
        setError(state.error ?? t('play.addPages.error.addFailed'));
      } else if (state.status === 'cancelled') {
        stopPolling();
      }
    } catch {
      // ignore transient poll errors
    }
  }, [pdfId, stopPolling, onDone, t]);

  useEffect(() => {
    return () => stopPolling();
  }, [stopPolling]);

  useEffect(() => {
    if (chatBottomRef.current) {
      chatBottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages]);

  const sendChat = async (history: ChatEntry[], entry: ChatEntry) => {
    const nextMessages: ChatEntry[] = [...history, entry];
    setChatMessages(nextMessages);
    setIsChatting(true);
    setError(null);
    try {
      const resp = await continueAddPagesOutlineChat(
        pdfId,
        // 後端最多收 20 則；保留第一則（可能是導師對話）與最近的訊息。
        trimChatForApi(nextMessages).map(({ role, content }) => ({ role, content })),
        insertAfterPage,
      );
      setOutlineText(resp.outline_text);
      setChatMessages([...nextMessages, { role: 'assistant', content: resp.assistant_message }]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('play.addPages.error.aiFailed'));
    } finally {
      setIsChatting(false);
    }
  };

  const handleSendChat = async () => {
    const content = chatInput.trim();
    if (!content || isChatting) return;
    setChatInput('');
    await sendChat(chatMessages, { role: 'user', content });
  };

  // 從 AI 導師開啟：自動送出帶入的訊息（ref 防止 StrictMode 重複送出）。
  const initialSentRef = useRef(false);
  useEffect(() => {
    if (!initialRequest || initialSentRef.current || llmDisabled) return;
    initialSentRef.current = true;
    void sendChat([], { role: 'user', content: initialRequest.content, display: initialRequest.display });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRequest, llmDisabled]);

  const handleConfirmOutline = () => {
    const text = mode === 'manual' ? manualText.trim() : outlineText.trim();
    if (!text) {
      setError(t('play.addPages.error.outlineRequired'));
      return;
    }
    setOutlineText(text);
    setError(null);
    setPhase('review');
  };

  const handleStartGeneration = async () => {
    const text = outlineText.trim();
    if (!text) {
      setError(t('play.addPages.error.outlineEmpty'));
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const state = await startAddPagesFromPrompt(pdfId, {
        prompt: '',
        outlineText: text,
        insertAfterPage,
        imagesOnly,
      });
      setJobState(state);
      setPhase('generating');
      pollRef.current = window.setInterval(() => void pollStatus(), POLL_INTERVAL_MS);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('play.addPages.error.startFailed'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (isCancelling) return;
    setIsCancelling(true);
    try {
      await cancelAddPagesJob(pdfId);
      stopPolling();
      const state = await fetchAddPagesStatus(pdfId).catch(() => null);
      if (state) setJobState(state);
    } catch {
      // already cancelled or error — refetch state
      try {
        const state = await fetchAddPagesStatus(pdfId);
        setJobState(state);
      } catch {}
    } finally {
      setIsCancelling(false);
    }
  };

  const isRunning = jobState?.status === 'pending' || jobState?.status === 'running';
  const isDone = jobState?.status === 'done';
  const isFailed = jobState?.status === 'failed';
  const isCancelled = jobState?.status === 'cancelled';

  const stepLabelKey = jobState?.step ? STEP_LABEL_KEYS[jobState.step] : undefined;
  const stepLabel = jobState?.step
    ? (stepLabelKey ? t(stepLabelKey) : jobState.step)
    : null;
  const progress = jobState?.progress;
  const progressPct =
    progress && progress.total > 0
      ? uploadProgressPercent(progress.current, progress.total)
      : null;

  const pageResults = jobState?.pageResults ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div
        className="mx-4 flex w-full max-w-2xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
        style={{ maxHeight: '90vh' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-100">{t('play.addPages.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isRunning}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
            aria-label={t('play.addPages.close')}
          >
            ✕
          </button>
        </div>

        {llmDisabled ? (
          <div className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-2 text-xs text-amber-200">
            {t('providerDisabled.llmHint')}
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto px-5 py-4">

          {/* Phase: mode-select */}
          {phase === 'mode-select' && (
            <>
              <p className="mb-4 text-xs text-slate-400">
                {formatMessage(t('play.addPages.modeSelectDescription'), { page: insertAfterPage })}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => { setMode('manual'); setPhase('outline-input'); }}
                  className="rounded-lg border border-slate-700 bg-slate-950/60 px-4 py-3 text-left hover:border-slate-500 hover:bg-slate-800/60 transition"
                >
                  <span className="block text-sm font-medium text-slate-100">✏️ {t('play.addPages.manualModeTitle')}</span>
                  <span className="mt-1 block text-xs text-slate-400">
                    {t('play.addPages.manualModeDescription')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('ai'); setPhase('outline-input'); }}
                  className="rounded-lg border border-indigo-500/50 bg-indigo-500/10 px-4 py-3 text-left hover:bg-indigo-500/20 transition"
                >
                  <span className="block text-sm font-medium text-indigo-100">✨ {t('play.addPages.aiModeTitle')}</span>
                  <span className="mt-1 block text-xs text-slate-400">
                    {t('play.addPages.aiModeDescription')}
                  </span>
                </button>
              </div>
            </>
          )}

          {/* Phase: outline-input (manual) */}
          {phase === 'outline-input' && mode === 'manual' && (
            <>
              <p className="mb-3 text-xs text-slate-400">
                {t('play.addPages.manualInstructionsPrefix')} <code className="rounded bg-slate-800 px-1">-</code> {t('play.addPages.manualInstructionsSuffix')}
              </p>
              <div className="mb-2 rounded bg-slate-800/60 px-3 py-2 text-xs text-slate-400 font-mono leading-5">
                {t('play.addPages.manualExampleTitle1')}<br />
                - {t('play.addPages.manualExampleBullet1')}<br />
                - {t('play.addPages.manualExampleBullet2')}<br />
                <br />
                {t('play.addPages.manualExampleTitle2')}<br />
                - {t('play.addPages.manualExampleBullet3')}<br />
                - {t('play.addPages.manualExampleBullet4')}
              </div>
              <textarea
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder={t('play.addPages.manualPlaceholder')}
                rows={10}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm leading-6 text-slate-100 outline-none focus:border-indigo-400"
              />
              {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
            </>
          )}

          {/* Phase: outline-input (ai - chat) */}
          {phase === 'outline-input' && mode === 'ai' && (
            <>
              <p className="mb-3 text-xs text-slate-400">
                {t('play.addPages.aiInstructions')}
              </p>
              {chatMessages.length > 0 && (
                <div className="mb-3 max-h-64 space-y-2 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-3">
                  {chatMessages.map((msg, i) => (
                    <div
                      key={i}
                      className={`text-xs leading-5 ${msg.role === 'user' ? 'text-slate-100' : 'text-indigo-200'}`}
                    >
                      <span className="font-semibold">{msg.role === 'user' ? t('play.addPages.chatRoleUser') : t('play.addPages.chatRoleAi')}：</span>
                      <span className="whitespace-pre-wrap">{msg.display ?? msg.content}</span>
                    </div>
                  ))}
                  {isChatting && <p className="text-xs text-slate-500">{t('play.addPages.aiThinking')}</p>}
                  <div ref={chatBottomRef} />
                </div>
              )}
              {outlineText && (
                <div className="mb-3">
                  <p className="mb-1 text-xs text-slate-500">{t('play.addPages.outlinePreview')}</p>
                  <pre className="max-h-40 overflow-y-auto rounded border border-slate-800 bg-slate-950 p-2 text-xs text-slate-300 leading-5 whitespace-pre-wrap">
                    {outlineText}
                  </pre>
                </div>
              )}
              <div className="flex gap-2">
                <textarea
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendChat();
                    }
                  }}
                  placeholder={t('play.addPages.aiPlaceholder')}
                  rows={3}
                  disabled={isChatting}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-slate-100 outline-none focus:border-indigo-400 disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => void handleSendChat()}
                  disabled={isChatting || !chatInput.trim() || llmDisabled}
                  className="self-end rounded-md bg-indigo-500 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
                >
                  {t('play.addPages.send')}
                </button>
              </div>
              {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
            </>
          )}

          {/* Phase: review */}
          {phase === 'review' && (
            <>
              <p className="mb-2 text-xs text-slate-400">
                {formatMessage(t('play.addPages.reviewDescription'), { page: insertAfterPage })}
              </p>
              <textarea
                value={outlineText}
                onChange={(e) => setOutlineText(e.target.value)}
                rows={14}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm leading-6 text-slate-100 outline-none focus:border-indigo-400"
              />
              {parsedSlides && (
                <div
                  className={`mt-2 rounded-lg border px-3 py-2 text-xs ${
                    parsedSlides.length === 0 ? 'border-rose-500/50 text-rose-300' : 'border-slate-700 text-slate-300'
                  }`}
                >
                  {parsedSlides.length === 0 ? (
                    t('play.addPages.parsedNone')
                  ) : (
                    <>
                      <p className="font-medium text-slate-100">
                        {formatMessage(t('play.addPages.parsedCount'), { count: parsedSlides.length })}
                      </p>
                      <ol className="mt-1 max-h-32 list-decimal overflow-y-auto pl-5 text-slate-400">
                        {parsedSlides.map((slide, i) => (
                          <li key={i}>
                            {slide.title}
                            <span className="text-slate-500">
                              {' '}
                              {formatMessage(t('play.addPages.parsedLines'), { count: slide.line_count })}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                </div>
              )}
              <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2">
                <input
                  type="checkbox"
                  checked={imagesOnly}
                  onChange={(e) => changeImagesOnly(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-indigo-500"
                />
                <span>
                  <span className="block text-sm text-slate-100">{t('play.addPages.imagesOnly')}</span>
                  <span className="mt-0.5 block text-xs text-slate-400">{t('play.addPages.imagesOnlyHint')}</span>
                </span>
              </label>
              {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
            </>
          )}

          {/* Phase: generating */}
          {phase === 'generating' && (
            <div className="space-y-4">
              {/* Step + progress bar */}
              {(isRunning || isCancelling) && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-sm text-slate-300">
                    <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-indigo-400 border-t-transparent" />
                    <span>{isCancelling ? t('play.addPages.cancelling') : (stepLabel ?? t('play.addPages.processing'))}</span>
                  </div>
                  {progressPct !== null && !isCancelling && (
                    <div>
                      <div className="mb-1 flex justify-between text-xs text-slate-400">
                        <span>{progress?.current} / {progress?.total}</span>
                        <span>{progressPct}%</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-indigo-400 transition-all duration-300"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Per-page preview grid */}
              {pageResults.length > 0 && (
                <div>
                  <p className="mb-2 text-xs text-slate-400">{t('play.addPages.generatingPreview')}</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {pageResults.map((pr) => (
                      <div
                        key={pr.pageNumber}
                        className="overflow-hidden rounded-lg border border-slate-700 bg-slate-950"
                      >
                        {/* Image area */}
                        <div className="relative aspect-[3/2] w-full bg-slate-800">
                          {pr.imageDone ? (
                            <img
                              src={`api/pdfs/${encodeURIComponent(pdfId)}/pages/${pr.pageNumber}/thumbnail`}
                              alt={formatMessage(t('play.addPages.pageAlt'), { page: pr.pageNumber })}
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center">
                              <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-slate-500 border-t-transparent" />
                            </div>
                          )}
                          <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 text-xs text-slate-300">
                            {formatMessage(t('play.addPages.pageBadge'), { page: pr.pageNumber })}
                          </span>
                        </div>
                        {/* Script preview */}
                        <div className="px-2 py-1.5">
                          {pr.scriptPreview ? (
                            <p className="line-clamp-3 text-xs leading-4 text-slate-400">
                              {pr.scriptPreview}
                            </p>
                          ) : (
                            <p className="text-xs text-slate-600">
                              {jobState?.imagesOnly ? t('play.addPages.scriptLater') : t('play.addPages.scriptGenerating')}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {isDone && (
                <p className="text-sm text-emerald-300">
                  {formatMessage(t(jobState.imagesOnly ? 'play.addPages.successImagesOnly' : 'play.addPages.success'), {
                    count: jobState.addedPageNumbers.length,
                    total: jobState.totalPagesAfter ?? 0,
                  })}
                </p>
              )}

              {isCancelled && (
                <p className="text-sm text-amber-300">{t('play.addPages.cancelled')}</p>
              )}

              {isFailed && (
                <p className="text-sm text-rose-400">
                  {formatMessage(t('play.addPages.failed'), { error: jobState?.error ?? t('play.addPages.unknownError') })}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-800 px-5 py-3">
          {phase === 'mode-select' && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
              >
                {t('play.addPages.cancel')}
              </button>
            </div>
          )}

          {phase === 'outline-input' && (
            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => { setPhase('mode-select'); setError(null); }}
                className="rounded-md border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
              >
                ← {t('play.addPages.back')}
              </button>
              <button
                type="button"
                onClick={handleConfirmOutline}
                disabled={mode === 'manual' ? !manualText.trim() : !outlineText.trim()}
                className="rounded-md bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                {t('play.addPages.previewOutline')} →
              </button>
            </div>
          )}

          {phase === 'review' && (
            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => { setPhase('outline-input'); setError(null); }}
                className="rounded-md border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
              >
                ← {t('play.addPages.backToEdit')}
              </button>
              <button
                type="button"
                onClick={() => void handleStartGeneration()}
                disabled={isSubmitting || !outlineText.trim() || llmDisabled || parsedSlides?.length === 0}
                className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {isSubmitting
                  ? t('play.addPages.starting')
                  : parsedSlides && parsedSlides.length > 0
                    ? formatMessage(t('play.addPages.startGenerationCount'), { count: parsedSlides.length })
                    : t('play.addPages.startGeneration')}
              </button>
            </div>
          )}

          {phase === 'generating' && (
            <div className="flex justify-between">
              {isRunning && (
                <button
                  type="button"
                  onClick={() => void handleCancel()}
                  disabled={isCancelling}
                  className="rounded-md border border-rose-500/50 bg-rose-500/10 px-4 py-2 text-sm text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                >
                  {isCancelling ? t('play.addPages.cancelingButton') : t('play.addPages.abortGeneration')}
                </button>
              )}
              {(isDone || isCancelled || isFailed) && (
                <button
                  type="button"
                  onClick={onClose}
                  className={`rounded-md px-4 py-2 text-sm font-medium text-white ${isDone ? 'bg-emerald-600 hover:bg-emerald-500' : 'border border-slate-600 text-slate-200 hover:bg-slate-800'}`}
                >
                  {isDone ? t('play.addPages.done') : t('play.addPages.close')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
