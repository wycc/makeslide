import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject, TouchEvent } from 'react';
import DrawingCanvas from '../../components/DrawingCanvas';
import { SlideRenderer } from '../../components/slide/SlideRenderer';
import { reactSlideWantsInput } from '../../lib/reactSlide';
import { PageElementsLayer } from '../../components/slide/PageElementsLayer';
import { slideStepBadgePosition } from '../../lib/animationSteps';
import { NarrationSlideOverlay } from './NarrationSlideOverlay';
import { useI18n } from '../../i18n';
import { useProviderStatus } from '../../lib/providerStatus';
import { pollOptionPercent } from '../../lib/pollPercent';
import { interpolateTemplate } from '../../lib/interpolateTemplate';
import type { TranslationKey } from '../../i18n';
import { figureImageUrl } from '../../lib/api';
import { getFocusEffectParams, OVERLAY_EFFECT_TYPES } from '../../lib/animationSpec';
import type { SlideAnimationEffect } from '../../types';
import { AnimationEditorTab } from './AnimationEditorTab';
import { SyncQuestionsPanel } from './SyncQuestionsPanel';
import { FullscreenCommentsPanel, useFullscreenPageComments } from './FullscreenCommentsPanel';
import { FullscreenPageNotePanel, usePageNoteEditor } from './PageNoteEditor';
import { ImageAlignedLayer } from '../../components/slide/ImageAlignedLayer';
import { canSaveScript } from '../../lib/scriptSaveState';
import { usePlayPageContext } from './PlayPageContext';
import { AudioProgress } from '../../components/AudioProgress';

/**
 * Draggable box rendered directly on top of the actual fullscreen slide image (as a
 * `SlideRenderer` child, so it shares the same percentage-based coordinate space as every
 * other overlay effect) for whichever effect the user picked via "🎯 在投影片上拖曳" in the
 * fullscreen animation editor. Move-only (no resize handles) — the small thumbnail in the
 * editor panel still supports full move + resize for fine-tuning size.
 */
function FullscreenEffectPositionOverlay({
  effect,
  imageRef,
  onParamsChange,
}: {
  effect: SlideAnimationEffect;
  imageRef: RefObject<HTMLImageElement>;
  onParamsChange: (params: { xPct: number; yPct: number; widthPct: number; heightPct: number }) => void;
}) {
  const dragRef = useRef<{ startMouseX: number; startMouseY: number; startXPct: number; startYPct: number } | null>(null);
  const isPointerOnly = effect.type === 'pointer';
  const { xPct, yPct, widthPct, heightPct } = getFocusEffectParams(effect);

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    dragRef.current = { startMouseX: e.clientX, startMouseY: e.clientY, startXPct: xPct, startYPct: yPct };
  }, [xPct, yPct]);

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const rect = imageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const dx = ((e.clientX - dragRef.current.startMouseX) / rect.width) * 100;
    const dy = ((e.clientY - dragRef.current.startMouseY) / rect.height) * 100;
    const maxX = isPointerOnly ? 100 : Math.max(0, 100 - widthPct);
    const maxY = isPointerOnly ? 100 : Math.max(0, 100 - heightPct);
    const newX = Math.min(maxX, Math.max(0, dragRef.current.startXPct + dx));
    const newY = Math.min(maxY, Math.max(0, dragRef.current.startYPct + dy));
    onParamsChange({
      xPct: Math.round(newX * 10) / 10,
      yPct: Math.round(newY * 10) / 10,
      widthPct,
      heightPct,
    });
  }, [imageRef, isPointerOnly, widthPct, heightPct, onParamsChange]);

  const onPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={(e) => e.stopPropagation()}
      style={
        isPointerOnly
          ? {
            position: 'absolute', left: `${xPct}%`, top: `${yPct}%`, width: 22, height: 22,
            transform: 'translate(-50%, -50%)', borderRadius: '50%', background: 'rgba(244, 63, 94, 0.85)',
            border: '2px solid #fff', boxShadow: '0 0 8px 3px rgba(244,63,94,0.7)', cursor: 'move', touchAction: 'none', zIndex: 20,
          }
          : {
            position: 'absolute', left: `${xPct}%`, top: `${yPct}%`, width: `${widthPct}%`, height: `${heightPct}%`,
            border: '3px solid #a855f7', background: 'rgba(168, 85, 247, 0.12)', boxSizing: 'border-box',
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.15)', cursor: 'move', touchAction: 'none', zIndex: 20,
          }
      }
    />
  );
}

/** 觸發換頁所需的最小水平滑動距離（px）。 */
const SWIPE_THRESHOLD_PX = 50;
/** 超過此垂直位移視為滾動/手寫而非換頁手勢（px）。 */
const SWIPE_VERTICAL_TOLERANCE_PX = 80;

const DRAWING_COLORS = [
  { value: '#ef4444', labelKey: 'play.fullscreen.drawing.color.red' },
  { value: '#3b82f6', labelKey: 'play.fullscreen.drawing.color.blue' },
  { value: '#1e293b', labelKey: 'play.fullscreen.drawing.color.black' },
  { value: '#fbbf24', labelKey: 'play.fullscreen.drawing.color.yellow' },
  { value: '#22c55e', labelKey: 'play.fullscreen.drawing.color.green' },
  { value: '#f8fafc', labelKey: 'play.fullscreen.drawing.color.white' },
] as const;

const DRAWING_WIDTHS = [
  { value: 3, labelKey: 'play.fullscreen.drawing.width.thin' },
  { value: 6, labelKey: 'play.fullscreen.drawing.width.medium' },
  { value: 12, labelKey: 'play.fullscreen.drawing.width.thick' },
] as const;

const FULLSCREEN_LAYOUTS = [
  { mode: 'image', labelKey: 'play.fullscreen.layout.image' },
  { mode: 'split', labelKey: 'play.fullscreen.layout.split' },
  { mode: 'edit', labelKey: 'play.fullscreen.layout.edit' },
  { mode: 'animation', labelKey: 'play.fullscreen.layout.animation' },
] as const;

export function PlayPageFullscreen() {
  const {
    fullscreenContainerRef,
    fullscreenImageRef,
    drawingCanvasFullscreenRef,
    drawingCanvasSplitRef,
    getActiveDrawingCanvas,
    pageElements, elementsAssetUrl,
    setImageOnlyFullscreen,
    fullscreenLayout, setFullscreenLayout,
    animationDraft, setAnimationDraft,
    positioningEffectId,
    slideAnimationPlaying,
    playbackIndicatorActive,
    playPause,
    goPrev, goNext,
    currentPage, currentIdx, totalPages,
    detail,
    displayedImageSrc,
    fullscreenImageSrc,
    withImageBust,
    withShareToken,
    currentShareToken,
    drawingMode, setDrawingMode,
    drawingTool, setDrawingTool,
    drawingColor, setDrawingColor,
    drawingLineWidth, setDrawingLineWidth,
    imageEditSelectMode,
    pdfId,
    isSyncFollower, canUseDrawingTools,
    remoteDrawingData, pushLocalDrawingChange,
    narrationCapture, narrationPlaying,
    syncEnabled, syncRole,
    syncDisplayedQuestionId,
    syncFollowerQuestions,
    syncAiAnswer,
    fullscreenQuestionDialogOpen, setFullscreenQuestionDialogOpen,
    fullscreenPollControlOpen, setFullscreenPollControlOpen,
    syncQuestionInput, setSyncQuestionInput,
    syncQuestionBusy,
    activePoll, activePollQuestion,
    pollVotes, pollBusy,
    handleVotePoll,
    syncPollShowResults, setSyncPollShowResults,
    pollStarted,
    pollJoinQrImageUrl, pollJoinShareUrl,
    pagePolls,
    handleSelectDisplayedPoll, syncDisplayedPollId,
    classroomMode, classroomAwaitingNext,
    handleStartPoll, handleStopPoll,
    handleSubmitFollowerQuestion,
    pageSentences, currentSentence, activeSentenceIdx, activeSentenceRef,
    editingScript, setEditingScript,
    editorBusy, editorError,
    handleRegenerateAudio,
    isReadOnlyProcessing,
    isLockedFullscreen,
    remoteCursor,
    showSubtitle, subtitleSize, subtitlePosition,
    hasScriptChanges,
    scriptAudioOutdated,
    playQrCodeUrl,
    currentTime,
    playbackRate,
    currentAnimationSpec, sentenceTimeline,
    reactCompiled, reactConfig, slideTheme, reactBackgroundUrl, reactAssets, reactCanvas,
    reactInspect, setReactSelection, handleReactElementMove,
    setAnimationWarning,
    gotoPageOpen, setGotoPageOpen, gotoPageInput, setGotoPageInput, gotoPageInputRef,
    deckPages, setCurrentIdx,
    currentPageStep,
    stepCount,
    reactStage,
    handleReactFramePainted,
  } = usePlayPageContext();

  const { t } = useI18n();
  // TTS 停用時「儲存並重新生成語音」只會儲存逐字稿（見 PlayPage 的 handleRegenerateAudio）。
  const providerStatus = useProviderStatus();
  const ttsDisabled = providerStatus.loaded && !providerStatus.ttsEnabled;

  // 旁白錄製：投影片外框的指標移動記游標（正規化到外框＝畫筆同座標系，故重播一致），不攔截原生畫筆。
  // 直接呼叫 recorder 提供的 onCursorMove（其內部自我把關，非錄音期間為 no-op），不看 active 旗標以免不同步。
  const handleNarrationCursor = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const onMove = narrationCapture.onCursorMove;
    if (!onMove) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    onMove(x, y);
  }, [narrationCapture]);

  // 原生畫筆每次變化：既推給同步頻道，也記進旁白快照（onDrawSnapshot 內部自我把關）。
  // A pptx-imported page builds in steps instead of carrying an animation spec, and those pages
  // used to show no badge at all here — the count now covers both kinds (see slideStepBadgePosition).
  // The first sentence's start is what decides whether the bare page is a step of its own; the
  // arrow keys use the same rule, so the badge cannot disagree with them.
  const stepBadgePosition = slideStepBadgePosition({ spec: currentAnimationSpec, currentTime, stepCount, currentPageStep, firstSentenceStart: sentenceTimeline[0]?.start });
  const animationStepBadge = stepBadgePosition
    ? interpolateTemplate(t('play.fullscreen.animationStepBadge'), {
        current: stepBadgePosition.current,
        total: stepBadgePosition.total,
      })
    : null;
  const animationStepBadgeHint = stepBadgePosition?.kind === 'build'
    ? t('play.slidePanel.buildStepHint')
    : t('play.fullscreen.animationStepHint');

  const handleFullscreenDrawChange = useCallback((data: import('../../components/DrawingCanvas').DrawingData) => {
    pushLocalDrawingChange(data);
    narrationCapture.onDrawSnapshot?.(data);
  }, [pushLocalDrawingChange, narrationCapture]);

  // Fullscreen poll voting overlay (so viewers can vote without leaving fullscreen).
  // 非分割版面的投影片外框：圖片頁用 <img> 的範圍貼齊畫筆層，React／notebook 頁沒有 <img> 就用它。
  const fullscreenSlideBoxRef = useRef<HTMLDivElement>(null);
  const [fullscreenPollOpen, setFullscreenPollOpen] = useState(false);
  // 點左上角 💬 訊息徽章時開關的提問面板（內容與編輯模式共用 SyncQuestionsPanel）。
  const [fullscreenQuestionsOpen, setFullscreenQuestionsOpen] = useState(false);
  // 問題全部被清除後，開關面板的 💬 徽章會消失，這裡自動把面板收掉，避免空面板卡在畫面上。
  useEffect(() => {
    if (syncFollowerQuestions.length === 0) setFullscreenQuestionsOpen(false);
  }, [syncFollowerQuestions.length]);
  // 點頂端 💬 留言徽章開關的本頁留言面板（唯讀，見 FullscreenCommentsPanel）。
  const [fullscreenCommentsOpen, setFullscreenCommentsOpen] = useState(false);
  const hasPageComments = !!currentPage?.has_comment;
  // 徽章要顯示則數，故有留言時就先載入；面板打開後與徽章共用同一份資料，不重抓。
  const pageCommentsState = useFullscreenPageComments(
    pdfId,
    currentPage?.page_number ?? null,
    hasPageComments,
    currentShareToken,
  );
  // 換到沒有留言的頁面時自動收掉面板（比照上面的提問面板），避免空面板卡在畫面上。
  useEffect(() => {
    if (!hasPageComments) setFullscreenCommentsOpen(false);
  }, [hasPageComments]);
  // 點頂端 📝 徽章開關的本頁備註面板：備註是一份 Markdown 文件，面板裡看渲染結果、
  // 按「編輯」就地改並即時預覽（見 PageNoteEditor）。編輯狀態與側邊欄共用同一個 hook。
  const [fullscreenNotesOpen, setFullscreenNotesOpen] = useState(false);
  const pageNoteEditor = usePageNoteEditor();
  const hasPageNote = !!pageNoteEditor.note;
  // 備註被清空（且不在編輯中）時徽章會消失，面板跟著收掉，避免空面板卡在畫面上。
  useEffect(() => {
    if (!hasPageNote && !pageNoteEditor.editing) setFullscreenNotesOpen(false);
  }, [hasPageNote, pageNoteEditor.editing]);
  const commentBadgeLabel = pageCommentsState.comments.length > 0
    ? interpolateTemplate(t('play.fullscreen.commentsBadge'), { count: pageCommentsState.comments.length })
    : t('play.slidePanel.commentDefinedBadge');
  const activePagePolls = pagePolls.filter((poll) => poll.is_active);

  // 掃碼加入的聽眾（follower）一有進行中的投票就自動展開投票面板，直接落在投票畫面，
  // 不必自己去找右上角的 🗳 小按鈕。投票結束（沒有進行中的投票）時收合。
  const hasActivePoll = activePagePolls.length > 0;
  useEffect(() => {
    if (activePollQuestion) {
      // master 已經把投票推到畫面正中央了，那個大對話框本身就是完整的投票畫面（含結果）。
      // 右上角這個小面板再開一次，等於同一個題目在 follower 上出現兩個框——正是回報的症狀。
      setFullscreenPollOpen(false);
      return;
    }
    if (syncEnabled && syncRole === 'follower' && hasActivePoll) {
      setFullscreenPollOpen(true);
    } else if (!hasActivePoll) {
      setFullscreenPollOpen(false);
    }
  }, [syncEnabled, syncRole, hasActivePoll, activePollQuestion]);

  const syncDisplayedQuestion = syncDisplayedQuestionId
    ? syncFollowerQuestions.find((q) => q.id === syncDisplayedQuestionId) ?? null
    : null;
  const syncOverlayText = syncAiAnswer?.answer || syncDisplayedQuestion?.question || '';
  const syncOverlayIsAiAnswer = Boolean(syncAiAnswer?.answer);
  const pageNumberLabel = currentPage?.page_number ? String(currentPage.page_number) : '-';

  // 動畫版面下，使用者選擇要直接在投影片上拖曳定位的效果（透過 AnimationEditorTab 的「🎯 在投影片上拖曳」按鈕）。
  const positioningEffect =
    fullscreenLayout === 'animation' && positioningEffectId
      ? animationDraft?.effects.find(
        (effect) => effect.id === positioningEffectId && OVERLAY_EFFECT_TYPES.includes(effect.type) && effect.type !== 'custom-script',
      ) ?? null
      : null;
  const handlePositioningEffectParamsChange = useCallback((params: { xPct: number; yPct: number; widthPct: number; heightPct: number }) => {
    if (!positioningEffectId) return;
    setAnimationDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        effects: prev.effects.map((effect) => (effect.id === positioningEffectId ? { ...effect, params } : effect)),
      };
    });
  }, [positioningEffectId, setAnimationDraft]);

  const formatMessage = (key: TranslationKey, replacements: Record<string, string | number>) =>
    interpolateTemplate(t(key), replacements);

  const formatPageStatusMessage = () => {
    if (currentPage?.status === 'failed') {
      const message = currentPage.error_message ? `：${currentPage.error_message}` : '';
      return `${t('play.slidePanel.pageGenerationFailed')}${message}`;
    }
    if (detail?.status === 'awaiting_script_confirmation') {
      return t('play.slidePanel.awaitingSplitConfirmation');
    }
    // A finished deck with no picture is not mid-generation — most likely it was cleared.
    if (detail?.status === 'ready') {
      return t('play.slidePanel.noImage');
    }
    return t('play.slidePanel.imageGenerating');
  };

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipeHandledRef = useRef(false);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (drawingMode && drawingTool !== 'cursor') return;
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    swipeHandledRef.current = false;
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dy) > SWIPE_VERTICAL_TOLERANCE_PX) return;
    swipeHandledRef.current = true;
    if (dx < 0) {
      goNext();
    } else {
      goPrev();
    }
  };

  // A slide whose code listens for clicks or keys gets them, unless something else wants the pointer.
  const reactSlideInteractive =
    !reactInspect
    && !imageEditSelectMode
    && !(drawingMode && drawingTool !== 'cursor')
    && reactSlideWantsInput(reactCompiled);

  return (
    <div
      ref={fullscreenContainerRef}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black"
      style={{
        cursor:
          "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='56' height='56' viewBox='0 0 56 56'%3E%3Ccircle cx='28' cy='28' r='8' fill='none' stroke='%23ef4444' stroke-width='2.5'/%3E%3Cline x1='28' y1='2' x2='28' y2='20' stroke='%23ef4444' stroke-width='2.5' stroke-linecap='round'/%3E%3Cline x1='28' y1='36' x2='28' y2='54' stroke='%23ef4444' stroke-width='2.5' stroke-linecap='round'/%3E%3Cline x1='2' y1='28' x2='20' y2='28' stroke='%23ef4444' stroke-width='2.5' stroke-linecap='round'/%3E%3Cline x1='36' y1='28' x2='54' y2='28' stroke='%23ef4444' stroke-width='2.5' stroke-linecap='round'/%3E%3Ccircle cx='28' cy='28' r='1.5' fill='%23ef4444'/%3E%3C/svg%3E\") 28 28, crosshair",
      }}
      onClick={() => {
        if (swipeHandledRef.current) {
          swipeHandledRef.current = false;
          return;
        }
        if (!imageEditSelectMode && (!drawingMode || drawingTool === 'cursor')) playPause();
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      role="button"
      tabIndex={-1}
      aria-label={playbackIndicatorActive ? t('play.slidePanel.pauseAudioOverlay') : t('play.slidePanel.resumeAudioOverlay')}
    >
      {/* 「已暫停」指示要看 playbackIndicatorActive：語音播完後的動畫延長期間、以及互動動畫
          用自己的時鐘繼續跑的期間，isPlaying 都已經是 false，但畫面仍在動。 */}
      {!playbackIndicatorActive ? (
        <div className="pointer-events-none absolute right-4 top-16 z-[46] flex h-12 w-12 items-center justify-center rounded-full border border-white/35 bg-black/55 text-white shadow-lg backdrop-blur-sm">
          <span className="sr-only">{t('play.fullscreen.audioPaused')}</span>
          <span className="h-6 w-2 rounded-sm bg-current" aria-hidden="true" />
          <span className="ml-2 h-6 w-2 rounded-sm bg-current" aria-hidden="true" />
        </div>
      ) : null}
      {/* 全螢幕頂端的疊層統一由這一條三欄格線（左｜中｜右）排版。先前中央的指示徽章列、右上的
          🗳 投票鈕與版面工具列各自用 absolute 釘在同一條水平線上，視窗一窄（或工具列一長）就會
          互相壓住——使用者回報「投票和頁面評論的圖示會重疊」。改成 grid 之後三欄互相推擠而不是
          互相覆蓋，中欄維持置中、左右欄各自靠邊。容器本身 pointer-events-none，才不會擋住底下
          全高的上一頁／下一頁點擊區與投影片的播放／暫停切換；可互動的元素各自開 pointer-events-auto。 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[46] grid grid-cols-[1fr_auto_1fr] items-center gap-2 p-4">
        <div className="flex min-w-0 items-center gap-2 justify-self-start">
          {syncEnabled && syncRole === 'follower' ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setFullscreenQuestionDialogOpen(true);
              }}
              className="pointer-events-auto rounded-md border border-cyan-400/60 bg-cyan-500/20 px-4 py-2 text-sm font-medium text-cyan-50 shadow-lg hover:bg-cyan-500/30"
            >
              {t('play.fullscreen.askQuestion')}
            </button>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 justify-self-center">
          {currentPage?.has_poll && !hasActivePoll ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); handleStartPoll(); setFullscreenPollControlOpen(true); }}
              className="pointer-events-auto flex items-center gap-1 rounded-full border border-fuchsia-300/50 bg-fuchsia-500/85 px-3 py-1 text-sm font-semibold text-white shadow-lg backdrop-blur-sm hover:bg-fuchsia-500"
              aria-label={t('play.fullscreen.startPoll')}
              title={t('play.fullscreen.startPoll')}
            >
              <span aria-hidden="true">🗳</span>
            </button>
          ) : null}
          {hasPageNote ? (
            // 比照旁邊的 💬 留言徽章：靜態標記改為可點按鈕，全螢幕授課時能直接讀／改本頁備註。
            // 兩個面板都停在頂端置中的同一個位置，故開一個就把另一個收起來。
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setFullscreenNotesOpen((o) => {
                  if (!o) setFullscreenCommentsOpen(false);
                  return !o;
                });
              }}
              aria-pressed={fullscreenNotesOpen}
              className="pointer-events-auto flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-500/85 px-3 py-1 text-sm font-semibold text-white shadow-lg backdrop-blur-sm hover:bg-amber-500"
              aria-label={t('play.fullscreen.notesBadge')}
              title={t('play.fullscreen.notesBadge')}
            >
              <span aria-hidden="true">📝</span>
            </button>
          ) : null}
          {animationStepBadge ? (
            // Presenter-remote position on this page's animation: in fullscreen the arrows step
            // through the effects and only turn the page after the last one (PageUp/PageDown turn it directly).
            <span
              className="pointer-events-none flex items-center gap-1 rounded-full border border-fuchsia-300/50 bg-fuchsia-500/85 px-3 py-1 text-sm font-semibold text-white shadow-lg backdrop-blur-sm"
              aria-label={animationStepBadge}
              title={animationStepBadgeHint}
            >
              <span aria-hidden="true">▶</span>
              <span>{animationStepBadge}</span>
            </span>
          ) : null}
          {currentPage?.has_comment ? (
            // 靜態標記改為可點按鈕：全螢幕授課時能直接展開本頁留言，不必離開全螢幕去側邊欄。
            // 有未解決留言時加脈動外環，讓「這頁有人留了東西還沒處理」更顯眼。
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setFullscreenCommentsOpen((o) => {
                  if (!o) setFullscreenNotesOpen(false);
                  return !o;
                });
              }}
              aria-pressed={fullscreenCommentsOpen}
              className={`pointer-events-auto flex items-center gap-1 rounded-full border border-sky-300/50 bg-sky-500/85 px-3 py-1 text-sm font-semibold text-white shadow-lg backdrop-blur-sm hover:bg-sky-500 ${pageCommentsState.unresolvedCount > 0 ? 'ring-2 ring-sky-200/70 animate-pulse' : ''}`}
              aria-label={commentBadgeLabel}
              title={commentBadgeLabel}
            >
              <span aria-hidden="true">💬</span>
              {pageCommentsState.comments.length > 0 ? (
                <span className="tabular-nums">{pageCommentsState.comments.length}</span>
              ) : null}
            </button>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2 justify-self-end">
          {activePagePolls.length > 0 ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setFullscreenPollOpen((o) => !o); }}
              className="pointer-events-auto flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-fuchsia-300/40 bg-black/60 text-2xl shadow-lg backdrop-blur-sm hover:bg-black/75"
              aria-label={t('play.fullscreen.pollButton')}
              aria-pressed={fullscreenPollOpen}
              title={t('play.fullscreen.pollButton')}
            >
              🗳
            </button>
          ) : null}
          <div className="pointer-events-auto flex items-center overflow-hidden rounded-md border border-slate-500 bg-slate-900/70 text-sm">
            {FULLSCREEN_LAYOUTS.map(({ mode, labelKey }) => (
              isLockedFullscreen && (mode === 'edit' || mode === 'animation') ? null : (
              <button
                key={mode}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFullscreenLayout(mode);
                }}
                aria-pressed={fullscreenLayout === mode}
                className={`px-3 py-1.5 ${
                  fullscreenLayout === mode
                    ? 'bg-cyan-500/25 font-medium text-cyan-100'
                    : 'text-slate-200 hover:bg-slate-800'
                }`}
                title={formatMessage('play.fullscreen.layout.title', { layout: t(labelKey) })}
              >
                {t(labelKey)}
              </button>
              )
            ))}
          </div>
          {!isLockedFullscreen ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setImageOnlyFullscreen(false);
              }}
              title="Esc"
              className="pointer-events-auto shrink-0 rounded-md border border-slate-500 bg-slate-900/70 px-3 py-1.5 text-sm text-slate-100"
            >
              {t('play.fullscreen.exit')} <span className="ml-1 text-[11px] text-slate-400">(Esc)</span>
            </button>
          ) : null}
        </div>
      </div>
      {syncEnabled && syncRole === 'master'
        && (syncFollowerQuestions.length > 0 || (pagePolls.length > 0 && !fullscreenPollOpen)) ? (
        // 這些狀態徽章疊在左緣全高的「上一頁」點擊區之上：若維持 pointer-events-none，
        // 點徽章會穿透觸發上一頁。改為自行吃掉點擊（z-30 蓋過 z-20 的上一頁區），並
        // stopPropagation 以免冒泡到根容器的播放／暫停切換。
        <div
          className="absolute left-4 top-32 z-[46] flex flex-col items-start gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          {syncFollowerQuestions.length > 0 ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setFullscreenQuestionsOpen((o) => !o); }}
              aria-pressed={fullscreenQuestionsOpen}
              title={t('play.fullscreen.pendingQuestions')}
              className="flex items-center gap-1 rounded-full border border-amber-300/40 bg-black/55 px-3 py-1 text-amber-100 shadow-lg backdrop-blur-sm hover:bg-black/75"
            >
              <span aria-hidden="true">💬</span>
              <span className="text-sm font-semibold">{syncFollowerQuestions.length}</span>
              <span className="sr-only">{t('play.fullscreen.pendingQuestions')}</span>
            </button>
          ) : null}
          {pagePolls.length > 0 && !fullscreenPollOpen
            ? pagePolls.map((poll) => (
                <span
                  key={poll.id}
                  className="rounded-full border border-fuchsia-300/40 bg-black/55 px-3 py-1 text-sm text-fuchsia-100 shadow-lg backdrop-blur-sm"
                >
                  🗳 {t('play.slidePanel.liveVotesCount').replace('{count}', String(poll.total_votes))}
                </span>
              ))
            : null}
        </div>
      ) : null}
      {fullscreenQuestionsOpen && syncEnabled && syncRole === 'master' ? (
        <div
          className="absolute left-4 top-44 z-40 max-h-[70vh] w-[min(28rem,90vw)] overflow-y-auto rounded-xl border border-amber-400/40 bg-surface-muted p-4 text-xs text-text shadow-2xl backdrop-blur dark:bg-slate-900/95 dark:text-slate-100"
          onClick={(e) => e.stopPropagation()}
        >
          <SyncQuestionsPanel />
        </div>
      ) : null}
      {fullscreenNotesOpen && currentPage ? (
        <FullscreenPageNotePanel
          pageNumber={currentPage.page_number}
          editor={pageNoteEditor}
          onClose={() => setFullscreenNotesOpen(false)}
        />
      ) : null}
      {fullscreenCommentsOpen && currentPage ? (
        <FullscreenCommentsPanel
          pageNumber={currentPage.page_number}
          state={pageCommentsState}
          onClose={() => setFullscreenCommentsOpen(false)}
        />
      ) : null}
      {fullscreenPollOpen && !activePollQuestion && activePagePolls.length > 0 ? (
        <div
          className="absolute right-4 top-20 z-40 max-h-[70vh] w-80 max-w-[90vw] overflow-y-auto rounded-xl border border-fuchsia-400/40 bg-slate-950/95 p-4 shadow-2xl backdrop-blur"
          onClick={(e) => e.stopPropagation()}
        >
          {activePagePolls.map((poll) => (
            <div key={poll.id} className="mb-3 last:mb-0">
              <p className="mb-2 text-sm font-semibold text-fuchsia-100">{poll.question}</p>
              <div className="space-y-1.5">
                {poll.options.map((option, idx) => {
                  const ratio = pollOptionPercent(option.votes, poll.total_votes);
                  const selected = pollVotes[poll.id] === idx;
                  return (
                    <button
                      key={`${poll.id}-${idx}`}
                      type="button"
                      onClick={() => void handleVotePoll(poll.id, idx)}
                      disabled={pollBusy || !poll.is_active}
                      className={`w-full rounded-md border px-2 py-1.5 text-left text-sm transition ${selected ? 'border-emerald-400 bg-emerald-500/15 text-emerald-100' : 'border-slate-700 bg-slate-900/70 text-slate-200 hover:bg-slate-800'} disabled:cursor-not-allowed disabled:opacity-60`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate">{option.text}</span>
                        <span className="font-mono text-[10px] text-slate-400">{option.votes} · {ratio}%</span>
                      </div>
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-800">
                        <div className="h-full rounded-full bg-cyan-400" style={{ width: `${ratio}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {pollJoinQrImageUrl ? (
        <div
          className="absolute bottom-4 left-4 z-40 flex flex-col items-center gap-1.5 rounded-xl border border-fuchsia-400/40 bg-slate-950/90 p-3 shadow-2xl backdrop-blur"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-xs font-semibold text-fuchsia-100">{t('play.fullscreen.pollJoinQrTitle')}</p>
          <img
            src={pollJoinQrImageUrl}
            alt={t('play.fullscreen.pollJoinQrAlt')}
            className="h-36 w-36 rounded-md border border-slate-700 bg-white p-1.5"
          />
          <p className="max-w-[9.5rem] text-center text-[10px] leading-tight text-slate-400">
            {t('play.fullscreen.pollJoinQrHint')}
          </p>
          {pollJoinShareUrl ? (
            <p className="max-w-[9.5rem] break-all text-center text-[9px] text-slate-500">{pollJoinShareUrl}</p>
          ) : null}
        </div>
      ) : null}
      {/* Notebook 頁不放隱形換頁帶：面板滿版時左右緣正好是工具列「執行」鈕與頁腳 ↑↓，
          透明的全高點擊帶會攔走這些點擊（按「執行」變成翻到上一頁）。鍵盤 ←/→ 與觸控滑動仍可換頁。 */}
      {fullscreenLayout === 'image' && !drawingMode && currentPage?.render_type !== 'notebook' ? (
        <>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); goPrev(); }}
            disabled={currentIdx === 0}
            className="absolute left-0 top-0 z-20 flex h-full w-14 items-center justify-start pl-1.5 opacity-0 transition-opacity duration-200 hover:opacity-100 disabled:pointer-events-none"
            aria-label={t('play.slidePanel.prevPage')}
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/50 text-lg text-white backdrop-blur-sm">◀</span>
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); goNext(); }}
            disabled={currentIdx >= totalPages - 1}
            className="absolute right-0 top-0 z-20 flex h-full w-14 items-center justify-end pr-1.5 opacity-0 transition-opacity duration-200 hover:opacity-100 disabled:pointer-events-none"
            aria-label={t('play.slidePanel.nextPage')}
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/50 text-lg text-white backdrop-blur-sm">▶</span>
          </button>
        </>
      ) : null}
      {fullscreenLayout === 'split' || fullscreenLayout === 'edit' || fullscreenLayout === 'animation' ? (
        <div className="flex h-full w-full items-stretch">
          <div className="flex h-full w-1/2 shrink-0 flex-col p-2">
            <div className="flex min-h-0 flex-1 items-center justify-center">
              {currentPage?.render_type === 'react' || currentPage?.image_url || currentPage?.thumbnail_url || displayedImageSrc ? (
                <SlideRenderer
                  pollUiActive={Boolean(activePollQuestion)}
                  renderType={currentPage?.render_type}
                  spec={currentAnimationSpec}
                  pageKey={`${pdfId ?? ''}:${currentPage?.page_number ?? 0}`}
                  currentTime={currentTime}
                  isPlaying={slideAnimationPlaying}
                  playbackRate={playbackRate}
                  pdfId={pdfId ?? undefined}
                  pageNumber={currentPage?.page_number}
                  reactSlide={
                    currentPage?.render_type === 'react' && reactStage.useReactContent
                      ? {
                          posterSrc: reactStage.posterSrc,
                          onPainted: handleReactFramePainted,
                          compiled: reactCompiled,
                          theme: slideTheme,
                          config: reactConfig,
                          backgroundUrl: reactBackgroundUrl,
                          assetDataUrls: reactAssets,
                          canvas: reactCanvas,
                          // Fullscreen has the React editor beside the slide in the 'edit'/'animation'
                          // layouts, so click-to-select has to work here too — otherwise turning it on
                          // shows the panel but clicking the slide does nothing.
                          inspect: reactInspect,
                          // Fullscreen is where a step-built page is actually presented.
                          step: currentPageStep,
                          interactive: reactSlideInteractive,
                          onSelect: setReactSelection,
                          onMove: handleReactElementMove,
                        }
                      : undefined
                  }
                  resolveFigureImageUrl={
                    pdfId
                      ? (figureId) => withShareToken(figureImageUrl(pdfId, figureId)) ?? figureImageUrl(pdfId, figureId)
                      : undefined
                  }
                  onAnimationError={() => setAnimationWarning(t('play.animation.runtimeWarning'))}
                  onWrapperPointerMove={handleNarrationCursor}
                  wrapperClassName="relative"
                  wrapperStyle={{ lineHeight: 0 }}
                  src={reactStage.holdImageSrc ?? displayedImageSrc ?? fullscreenImageSrc ?? (withImageBust(currentPage?.image_url) ?? currentPage?.image_url ?? '')}
                  alt={formatMessage('play.slidePanel.pageImageAlt', { page: pageNumberLabel })}
                  imgClassName="max-h-full max-w-full object-contain"
                  imgRef={fullscreenImageRef}
                >
                  {pageElements.length > 0 ? <PageElementsLayer elements={pageElements} assetUrl={elementsAssetUrl} /> : null}
                  {pdfId && currentPage && !narrationPlaying && (
                    <DrawingCanvas
                      ref={drawingCanvasSplitRef}
                      pdfId={pdfId}
                      pageNumber={currentPage.page_number}
                      enabled={canUseDrawingTools && drawingMode && drawingTool !== 'cursor'}
                      color={drawingColor}
                      lineWidth={drawingTool === 'eraser' ? drawingLineWidth * 3 : drawingLineWidth}
                      eraser={drawingTool === 'eraser'}
                      remoteData={isSyncFollower ? remoteDrawingData : undefined}
                      onLocalChange={handleFullscreenDrawChange}
                      onBaseline={narrationCapture.onDrawBaseline ?? undefined}
                      baselineSignal={narrationCapture.active}
                    />
                  )}
                  {positioningEffect && (
                    <FullscreenEffectPositionOverlay
                      effect={positioningEffect}
                      imageRef={fullscreenImageRef}
                      onParamsChange={handlePositioningEffectParamsChange}
                    />
                  )}
                  <NarrationSlideOverlay />
                </SlideRenderer>
              ) : (
                <div className="text-slate-300">
                  {formatPageStatusMessage()}
                </div>
              )}
            </div>
            {fullscreenLayout === 'edit' ? (
              <div
                className="mt-2 flex shrink-0 cursor-default items-center justify-center gap-3"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goPrev();
                  }}
                  disabled={currentIdx === 0}
                  className="rounded-md border border-slate-600 bg-slate-900/70 px-4 py-2 text-sm text-slate-100 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                  title={t('play.slidePanel.prevPage')}
                  aria-label={t('play.slidePanel.prevPage')}
                >
                  ◀ {t('play.slidePanel.prevPage')}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    playPause();
                  }}
                  className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-5 py-2 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25"
                  title={playbackIndicatorActive ? t('play.slidePanel.pause') : t('play.slidePanel.play')}
                  aria-label={playbackIndicatorActive ? t('play.slidePanel.pause') : t('play.slidePanel.play')}
                >
                  {playbackIndicatorActive ? `⏸ ${t('play.slidePanel.pause')}` : `▶ ${t('play.slidePanel.play')}`}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goNext();
                  }}
                  disabled={currentIdx >= totalPages - 1}
                  className="rounded-md border border-slate-600 bg-slate-900/70 px-4 py-2 text-sm text-slate-100 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                  title={t('play.slidePanel.nextPage')}
                  aria-label={t('play.slidePanel.nextPage')}
                >
                  {t('play.slidePanel.nextPage')} ▶
                </button>
                <span className="ml-1 text-sm tabular-nums text-slate-400">
                  {currentIdx + 1}/{totalPages}
                </span>
              </div>
            ) : null}
          </div>
          {fullscreenLayout === 'split' ? (
            <div className="h-full w-1/2 overflow-y-auto px-6 py-10 md:px-10 md:py-14">
              {pageSentences.length > 0 ? (
                <div className="mx-auto max-w-2xl space-y-3">
                  {pageSentences.map((sentence, idx) => {
                    const isActive = idx === activeSentenceIdx;
                    return (
                      <p
                        key={idx}
                        ref={isActive ? activeSentenceRef : undefined}
                        className={`whitespace-pre-wrap rounded-md px-3 py-1.5 text-xl leading-relaxed transition-colors md:text-2xl lg:text-3xl ${
                          isActive
                            ? 'bg-cyan-500/15 font-bold text-cyan-300 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]'
                            : 'text-slate-500'
                        }`}
                      >
                        {sentence}
                      </p>
                    );
                  })}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-slate-500">{t('play.fullscreen.noSubtitle')}</div>
              )}
            </div>
          ) : fullscreenLayout === 'animation' ? (
            // 全螢幕動畫編輯：右側為動畫效果編輯面板，跟字幕/編輯版面一樣切成左右兩半顯示。
            <div
              className="flex h-full w-1/2 cursor-default flex-col overflow-y-auto px-6 py-10 md:px-10 md:py-12"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              <h2 className="mb-1 shrink-0 text-base font-semibold text-slate-200 md:text-lg">
                {t('play.fullscreen.animation.heading')}
              </h2>
              <p className="mb-3 shrink-0 text-xs text-slate-400">{t('play.fullscreen.animation.description')}</p>
              <AnimationEditorTab mode="fullscreen" />
            </div>
          ) : (
            // 全螢幕編輯：右側為可編輯的逐字稿。stopPropagation 避免點擊/觸控時觸發播放切換或滑動換頁。
            <div
              className="flex h-full w-1/2 cursor-default flex-col px-6 py-10 md:px-10 md:py-12"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              <h2 className="mb-3 shrink-0 text-base font-semibold text-slate-200 md:text-lg">
                {formatMessage('play.fullscreen.editTranscriptHeading', { page: pageNumberLabel })}
              </h2>
              {/*
                A step-built page narrates from its manifest, one clip per step; this box edits the
                page-level script, which such a page never speaks. Read-only rather than hidden —
                the words are still worth reading here — and it says where the editable version is.
              */}
              {stepCount > 0 ? (
                <p className="mb-2 shrink-0 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {t('play.fullscreen.stepTranscriptReadOnly')}
                </p>
              ) : null}
              <textarea
                value={editingScript}
                onChange={(e) => setEditingScript(e.target.value)}
                disabled={isReadOnlyProcessing || stepCount > 0}
                readOnly={stepCount > 0}
                className="w-full flex-1 cursor-text resize-none rounded-md border border-slate-700 bg-slate-900/70 p-4 text-base leading-relaxed text-slate-100 outline-none ring-emerald-500/40 placeholder:text-slate-500 focus:ring disabled:opacity-70 md:text-lg"
                placeholder={t('play.slidePanel.transcript.placeholder')}
              />
              <div className="mt-3 flex shrink-0 items-center justify-between gap-3">
                <div className="text-xs text-slate-400">
                  {editorError ? <span className="text-rose-300">{editorError}</span> : t('play.slidePanel.transcript.saveHint')}
                </div>
                <button
                  type="button"
                  onClick={() => void handleRegenerateAudio()}
                  disabled={!canSaveScript({ hasScriptChanges, audioOutdated: scriptAudioOutdated, busy: editorBusy, readOnly: isReadOnlyProcessing })}
                  className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {editorBusy
                    ? t(ttsDisabled ? 'play.slidePanel.transcript.saving' : 'play.slidePanel.transcript.regenerating')
                    : t(ttsDisabled ? 'play.slidePanel.transcript.saveOnly' : 'play.slidePanel.transcript.saveAndRegenerate')}
                </button>
              </div>
              <AudioProgress
                pdfId={pdfId}
                active={editorBusy && !ttsDisabled}
                page={currentPage?.page_number}
                step={null}
                className="mt-2 shrink-0 text-slate-200"
              />
            </div>
          )}
        </div>
      ) : currentPage?.render_type === 'react' || currentPage?.image_url || currentPage?.thumbnail_url || displayedImageSrc ? (
        <SlideRenderer
                  pollUiActive={Boolean(activePollQuestion)}
          renderType={currentPage?.render_type}
          spec={currentAnimationSpec}
          pageKey={`${pdfId ?? ''}:${currentPage?.page_number ?? 0}`}
          currentTime={currentTime}
          isPlaying={slideAnimationPlaying}
          playbackRate={playbackRate}
          pdfId={pdfId ?? undefined}
          pageNumber={currentPage?.page_number}
          reactSlide={
            currentPage?.render_type === 'react' && reactStage.useReactContent
              ? {
                  posterSrc: reactStage.posterSrc,
                  onPainted: handleReactFramePainted,
                  compiled: reactCompiled,
                  theme: slideTheme,
                  config: reactConfig,
                  backgroundUrl: reactBackgroundUrl,
                  assetDataUrls: reactAssets,
                  canvas: reactCanvas,
                  inspect: reactInspect,
                  step: currentPageStep,
                  // Without this the frame is pointer-events: none and the slide's own click and
                  // key handlers never run — fullscreen is exactly where an interactive slide is shown.
                  interactive: reactSlideInteractive,
                  onSelect: setReactSelection,
                  onMove: handleReactElementMove,
                }
              : undefined
          }
          resolveFigureImageUrl={
            pdfId
              ? (figureId) => withShareToken(figureImageUrl(pdfId, figureId)) ?? figureImageUrl(pdfId, figureId)
              : undefined
          }
          onAnimationError={() => setAnimationWarning(t('play.animation.runtimeWarning'))}
          onWrapperPointerMove={handleNarrationCursor}
          wrapperClassName="relative"
          wrapperStyle={{ lineHeight: 0 }}
          src={reactStage.holdImageSrc ?? displayedImageSrc ?? fullscreenImageSrc ?? (withImageBust(currentPage?.image_url) ?? currentPage?.image_url ?? '')}
          alt={formatMessage('play.slidePanel.pageImageAlt', { page: pageNumberLabel })}
          imgClassName="max-h-screen max-w-screen object-contain"
          imgRef={fullscreenImageRef}
          wrapperRef={fullscreenSlideBoxRef}
        >
          {pageElements.length > 0 ? <PageElementsLayer elements={pageElements} assetUrl={elementsAssetUrl} /> : null}
          <NarrationSlideOverlay />
        </SlideRenderer>
      ) : (
        <div className="text-slate-300">
          {formatPageStatusMessage()}
        </div>
      )}
      {/* 畫筆層：放在容器層而不是投影片的 stage 裡，貼齊圖片的實際範圍（縮放動畫時跟著走）。
          stage 有 will-change: transform、自成堆疊層，畫布留在裡面永遠壓不過留言／備註等
          z-40 的面板；放到這裡並給 z-[45]，筆跡就能畫在面板上（使用者要標注備註與 AI 回答）。
          UI 按鈕（頂端徽章列、畫筆工具列、提問徽章）在 z-[46]，畫筆開著時仍按得到。 */}
      {fullscreenLayout !== 'split' && fullscreenLayout !== 'edit' && fullscreenLayout !== 'animation'
        && pdfId && currentPage && !narrationPlaying
        && (currentPage.render_type === 'react' || currentPage.image_url || currentPage.thumbnail_url || displayedImageSrc) ? (
        <ImageAlignedLayer
          imageRef={fullscreenImageRef}
          fallbackRef={fullscreenSlideBoxRef}
          containerRef={fullscreenContainerRef}
          className="z-[45]"
          style={{ pointerEvents: 'none' }}
        >
          <DrawingCanvas
            ref={drawingCanvasFullscreenRef}
            pdfId={pdfId}
            pageNumber={currentPage.page_number}
            enabled={canUseDrawingTools && drawingMode && drawingTool !== 'cursor'}
            color={drawingColor}
            lineWidth={drawingTool === 'eraser' ? drawingLineWidth * 3 : drawingLineWidth}
            eraser={drawingTool === 'eraser'}
            remoteData={isSyncFollower ? remoteDrawingData : undefined}
            onLocalChange={handleFullscreenDrawChange}
            onBaseline={narrationCapture.onDrawBaseline ?? undefined}
            baselineSignal={narrationCapture.active}
          />
        </ImageAlignedLayer>
      ) : null}
      {/* Drawing toolbar inside fullscreen */}
      {drawingMode && pdfId && currentPage && !playQrCodeUrl && (
        <div
          className="absolute left-2 top-2 z-[46] flex flex-col gap-1.5 rounded-lg border border-slate-600 bg-slate-900/95 p-1.5 shadow-xl backdrop-blur-sm"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-1">
            <button type="button" title={t('play.fullscreen.drawing.pen')} aria-label={t('play.fullscreen.drawing.penMode')}
              className={`flex h-7 w-7 items-center justify-center rounded border text-sm ${drawingTool === 'pen' ? 'border-slate-300 bg-slate-700 text-white' : 'border-slate-600 text-slate-400 hover:bg-slate-800'}`}
              onClick={() => setDrawingTool('pen')}>✏️</button>
            <button type="button" title={t('play.fullscreen.drawing.cursor')} aria-label={t('play.fullscreen.drawing.cursorMode')}
              className={`flex h-7 w-7 items-center justify-center rounded border text-sm ${drawingTool === 'cursor' ? 'border-slate-300 bg-slate-700 text-white' : 'border-slate-600 text-slate-400 hover:bg-slate-800'}`}
              onClick={() => setDrawingTool('cursor')}>🖱️</button>
            <button type="button" title={t('play.fullscreen.drawing.eraser')} aria-label={t('play.fullscreen.drawing.eraserMode')}
              className={`flex h-7 w-7 items-center justify-center rounded border text-sm ${drawingTool === 'eraser' ? 'border-slate-300 bg-slate-700 text-white' : 'border-slate-600 text-slate-400 hover:bg-slate-800'}`}
              onClick={() => setDrawingTool('eraser')}>⬜</button>
            <button type="button" title={t('play.fullscreen.drawing.clearAll')} aria-label={t('play.fullscreen.drawing.clear')}
              className="flex h-7 w-7 items-center justify-center rounded border border-rose-600/50 bg-rose-600/20 text-sm text-rose-300 hover:bg-rose-600/30"
              onClick={() => getActiveDrawingCanvas()?.clearAll()}>🗑️</button>
            <button type="button" title={t('play.fullscreen.drawing.closeWithShortcut')} aria-label={t('play.fullscreen.drawing.close')}
              className="flex h-7 w-7 items-center justify-center rounded border border-slate-600 text-xs text-slate-400 hover:bg-slate-800"
              onClick={() => { setDrawingMode(false); setDrawingTool('pen'); }}>✕</button>
          </div>
          {drawingTool !== 'cursor' && (
            <div className="flex flex-wrap gap-1">
              {DRAWING_COLORS.map(({ value, labelKey }) => (
                <button key={value} type="button" title={t(labelKey)}
                  className={`h-5 w-5 rounded-full border-2 transition-transform ${drawingColor === value ? 'scale-110 border-white' : 'border-transparent hover:border-slate-400'}`}
                  style={{ background: value }}
                  onClick={() => setDrawingColor(value)} aria-label={t(labelKey)} />
              ))}
            </div>
          )}
          {drawingTool !== 'cursor' && (
            <div className="flex gap-1">
              {DRAWING_WIDTHS.map(({ value, labelKey }) => (
                <button key={value} type="button" title={t(labelKey)}
                  className={`flex h-7 w-7 items-center justify-center rounded border ${drawingLineWidth === value ? 'border-slate-300 bg-slate-700' : 'border-slate-600 hover:bg-slate-800'}`}
                  onClick={() => setDrawingLineWidth(value)} aria-label={t(labelKey)}>
                  <span className="block rounded-full" style={{ width: `${Math.min(value * 2, 14)}px`, height: `${Math.min(value * 2, 14)}px`, background: drawingTool === 'eraser' ? '#94a3b8' : drawingColor }} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {syncOverlayText ? (
        <div
          className={`pointer-events-none absolute left-1/2 w-[min(94vw,1100px)] -translate-x-1/2 px-3 ${
            syncOverlayIsAiAnswer
              ? 'bottom-6 max-h-[70vh] pb-[max(0.5rem,env(safe-area-inset-bottom))]'
              : 'bottom-4 pb-[max(0.5rem,env(safe-area-inset-bottom))]'
          }`}
        >
          <div
            className={`mx-auto overflow-y-auto rounded-md bg-cyan-950/90 px-4 text-center font-medium leading-relaxed text-cyan-50 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] ${
              syncOverlayIsAiAnswer ? 'max-h-[70vh] py-4 text-sm md:text-base' : 'py-3 text-base md:text-lg'
            }`}
          >
            <p className={`${syncOverlayIsAiAnswer ? '' : 'line-clamp-5'} whitespace-pre-wrap`}>{syncOverlayText}</p>
          </div>
        </div>
      ) : null}
      {syncEnabled && syncRole === 'follower' && remoteCursor ? (
        <div
          className="pointer-events-none absolute z-[130]"
          style={(() => {
            const rootRect = fullscreenContainerRef.current?.getBoundingClientRect();
            const imageRect = (fullscreenImageRef.current ?? fullscreenContainerRef.current)?.getBoundingClientRect();
            if (!rootRect || !imageRect || rootRect.width <= 0 || rootRect.height <= 0) {
              return {
                left: `${remoteCursor.x * 100}%`,
                top: `${remoteCursor.y * 100}%`,
                transform: 'translate(-50%, -50%)',
              } as const;
            }
            const leftPx = imageRect.left - rootRect.left + remoteCursor.x * imageRect.width;
            const topPx = imageRect.top - rootRect.top + remoteCursor.y * imageRect.height;
            return {
              left: `${(leftPx / rootRect.width) * 100}%`,
              top: `${(topPx / rootRect.height) * 100}%`,
              transform: 'translate(-50%, -50%)',
            } as const;
          })()}
        >
          <div className="h-8 w-8 rounded-full border-2 border-red-500/90 shadow-[0_0_10px_rgba(239,68,68,0.75)]" />
          <div className="absolute left-1/2 top-1/2 h-12 w-[2px] -translate-x-1/2 -translate-y-1/2 bg-red-500/85" />
          <div className="absolute left-1/2 top-1/2 h-[2px] w-12 -translate-x-1/2 -translate-y-1/2 bg-red-500/85" />
        </div>
      ) : null}
      {syncEnabled && syncRole === 'follower' && fullscreenQuestionDialogOpen ? (
        <div
          className="absolute inset-0 z-[120] flex cursor-default items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-lg rounded-xl border border-cyan-400/40 bg-slate-950 p-4 text-slate-100 shadow-2xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-cyan-100">{t('play.fullscreen.questionDialogTitle')}</h2>
                <p className="mt-1 text-xs text-slate-400">{t('play.fullscreen.questionDialogDescription')}</p>
              </div>
              <button
                type="button"
                onClick={() => setFullscreenQuestionDialogOpen(false)}
                className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t('play.fullscreen.close')}
              </button>
            </div>
            <textarea
              value={syncQuestionInput}
              onChange={(e) => setSyncQuestionInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmitFollowerQuestion();
                }
              }}
              maxLength={500}
              rows={4}
              autoFocus
              placeholder={t('play.fullscreen.questionPlaceholder')}
              className="w-full resize-none rounded-lg border border-cyan-500/40 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-cyan-300"
            />
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-slate-500">
                {formatMessage('play.fullscreen.questionCountHint', { count: syncQuestionInput.length })}
              </div>
              <button
                type="button"
                onClick={() => void handleSubmitFollowerQuestion()}
                disabled={syncQuestionBusy || !syncQuestionInput.trim()}
                className="rounded-md border border-cyan-400/60 bg-cyan-500/20 px-4 py-2 text-sm font-medium text-cyan-50 hover:bg-cyan-500/30 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {syncQuestionBusy ? t('play.fullscreen.submittingQuestion') : t('play.fullscreen.submitQuestion')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {/*
        條件必須與「誰有權控制投票」一致，而不是「有沒有開同步」：realtime-poll 動畫在
        `!syncEnabled || syncRole === 'master'` 時就會觸發並暫停播放，但這個面板原本要求
        `syncEnabled`——於是單機播放（沒開同步）被動畫叫出投票後，畫面停住卻沒有任何
        「結束投票」的入口，只能重新整理。
      */}
      {(!syncEnabled || syncRole === 'master') && fullscreenPollControlOpen ? (
        <div
          className="absolute inset-0 z-[121] flex cursor-default items-start justify-end p-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-md rounded-xl border border-cyan-400/40 bg-slate-950/95 p-4 text-slate-100 shadow-2xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-cyan-100">{t('play.fullscreen.pollControlTitle')}</h2>
                <p className="mt-1 text-xs text-slate-400">{t('play.fullscreen.pollControlDescription')}</p>
              </div>
              <button
                type="button"
                onClick={() => setFullscreenPollControlOpen(false)}
                className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t('play.fullscreen.close')}
              </button>
            </div>

            <div className="mb-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleStartPoll()}
                disabled={pollStarted}
                className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-100 disabled:opacity-40"
              >
                {t('play.fullscreen.startPoll')}
              </button>
              <button
                type="button"
                onClick={() => handleStopPoll()}
                disabled={!pollStarted}
                className="rounded-md border border-rose-500/50 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-100 disabled:opacity-40"
              >
                {t('play.fullscreen.stopPoll')}
              </button>
              <button
                type="button"
                onClick={() => setSyncPollShowResults((prev) => !prev)}
                disabled={!pollStarted}
                className="rounded-md border border-cyan-500/50 bg-cyan-500/15 px-3 py-1.5 text-xs text-cyan-100 disabled:opacity-40"
              >
                {syncPollShowResults ? t('play.fullscreen.hidePollResults') : t('play.fullscreen.showPollResults')}
              </button>
            </div>

            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {pagePolls.length === 0 ? (
                <div className="rounded-md border border-slate-800 bg-slate-950/40 px-2 py-1.5 text-xs text-slate-500">
                  {t('play.fullscreen.noPolls')}
                </div>
              ) : (
                pagePolls.map((poll) => (
                  <button
                    key={poll.id}
                    type="button"
                    onClick={() => void handleSelectDisplayedPoll(poll.id)}
                    className={`w-full rounded-md border px-3 py-2 text-left text-xs ${
                      syncDisplayedPollId === poll.id
                        ? 'border-cyan-300/80 bg-cyan-500/20 text-cyan-50'
                        : 'border-slate-700 bg-slate-900/70 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-medium">{poll.question}</div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
      {(classroomMode && classroomAwaitingNext) ? (
        <div className="pointer-events-none absolute bottom-4 left-1/2 w-[min(92vw,1000px)] -translate-x-1/2 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto rounded-md bg-cyan-950/90 px-4 py-3 text-center text-base font-medium leading-relaxed text-cyan-50 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] md:text-lg">
            <p className="whitespace-pre-wrap">{t('play.fullscreen.waitingNextPage')}</p>
          </div>
        </div>
      ) : activePollQuestion ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black/35 px-4">
          <div className="w-[min(92vw,1100px)] rounded-xl border border-cyan-200/70 bg-slate-950/95 px-5 py-5 text-center text-white shadow-[0_18px_50px_rgba(0,0,0,0.78)] backdrop-blur-md md:px-8 md:py-7">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-200">Realtime Poll</p>
            <p className="mt-3 whitespace-pre-wrap text-2xl font-extrabold leading-relaxed text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)] md:text-4xl">
              {activePollQuestion}
            </p>
            {activePoll?.options?.length ? (
              <div className="mt-5 grid grid-cols-1 gap-2 text-left md:grid-cols-2 md:gap-3">
                {activePoll.options.map((option, idx) => {
                  const ratio = pollOptionPercent(option.votes, activePoll.total_votes);
                  return (
                    <button
                      key={`${activePoll.id}-${idx}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleVotePoll(activePoll.id, idx);
                      }}
                      disabled={pollBusy || !activePoll.is_active}
                      className={`rounded-lg border px-4 py-3 text-left text-base font-semibold shadow-[0_2px_10px_rgba(0,0,0,0.35)] md:text-lg ${
                        pollVotes[activePoll.id] === idx
                          ? 'border-emerald-300/90 bg-emerald-600/45 text-white'
                          : 'border-cyan-200/65 bg-slate-900/88 text-white hover:bg-slate-800/95'
                      } disabled:cursor-not-allowed disabled:opacity-55`}
                    >
                      <span className="mr-2 text-cyan-200">{idx + 1}.</span>
                      <span className="whitespace-pre-wrap">{option.text}</span>
                      {syncPollShowResults ? (
                        <>
                          <span className="mt-2 block text-xs text-cyan-100/90">
                            {formatMessage('play.fullscreen.pollVotes', { count: option.votes })}
                            {` · ${ratio}%`}
                          </span>
                          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-800">
                            <span className="block h-full rounded-full bg-cyan-400 transition-[width] duration-300" style={{ width: `${ratio}%` }} />
                          </span>
                        </>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {syncPollShowResults ? (
              <p className="mt-3 text-xs text-cyan-100/90">
                {formatMessage('play.fullscreen.pollTotalVotes', { count: activePoll?.total_votes ?? 0 })}
              </p>
            ) : null}
          </div>
        </div>
      ) : showSubtitle && currentSentence && fullscreenLayout === 'image' ? (
        <div className={`pointer-events-none absolute left-1/2 w-[min(92vw,1000px)] -translate-x-1/2 px-3 ${subtitlePosition === 'top' ? 'top-4 pt-[max(0.5rem,env(safe-area-inset-top))]' : 'bottom-4 pb-[max(0.5rem,env(safe-area-inset-bottom))]'}`}>
          <div className={`mx-auto rounded-md bg-black/65 px-4 py-2 text-center font-medium leading-relaxed text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] ${subtitleSize === 'sm' ? 'text-xs md:text-sm' : subtitleSize === 'lg' ? 'text-base md:text-xl' : 'text-sm md:text-base'}`}>
            <p className="line-clamp-2 whitespace-pre-wrap">{currentSentence}</p>
          </div>
        </div>
      ) : null}

      {/* 跳頁對話框（全螢幕模式內渲染，確保出現在 native fullscreen 中） */}
      {gotoPageOpen && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setGotoPageOpen(false)}
        >
          <div
            className="w-72 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="mb-3 text-sm font-semibold text-slate-200">{t('play.gotoPageDialog')}</p>
            <input
              ref={gotoPageInputRef}
              type="number"
              min={1}
              max={deckPages.length}
              value={gotoPageInput}
              onChange={(e) => setGotoPageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const n = Math.floor(Number(gotoPageInput));
                  if (n >= 1 && n <= deckPages.length) {
                    setCurrentIdx(n - 1);
                    setGotoPageOpen(false);
                  }
                } else if (e.key === 'Escape') {
                  setGotoPageOpen(false);
                }
              }}
              placeholder={t('play.gotoPagePlaceholder')}
              className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-slate-500">1 – {deckPages.length}</p>
          </div>
        </div>
      )}
    </div>
  );
}
