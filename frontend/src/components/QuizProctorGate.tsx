import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { parseMarkdownLite } from '../lib/markdownLite';
import type { MdBlock, MdInline } from '../lib/markdownLite';
import type { SyncQuizLeave } from '../types';
import {
  DEFAULT_MAX_VIOLATIONS,
  RETURN_GRACE_MS,
  clearQuizProctorState,
  evaluateViolation,
  isBenignFullscreenExit,
  isQuizFinished,
  isQuizLockedOut,
  isQuizStarted,
  markQuizLockedOut,
  markQuizStarted,
  remainingGraceSeconds,
  shouldCountAfterReturn,
} from '../lib/quizProctor';
import { canRequestFullscreen, currentFullscreenElement, exitFullscreenCompat, onFullscreenChange, requestFullscreenCompat } from '../lib/fullscreenCompat';
import { isIosDevice } from '../lib/saveFileOnDevice';
import { forgetLastQuizPath, isInstalledDisplayMode, isTouchPrimaryDevice, rememberLastQuizPath } from '../lib/installedApp';
import { EXEMPTION_TAIL_MS, isProctorExempt, onProctorExemptionEnd } from '../lib/proctorExemption';

/** 進入全螢幕或返回作答後的寬限期：此期間內的失焦/可見性事件不計為違規，
 *  避免把「切換全螢幕」這個轉場本身誤判成離開測驗。 */
const GRACE_MS = 900;

type KeyboardLockApi = { lock?: (keys?: string[]) => Promise<void>; unlock?: () => void };
function keyboardApi(): KeyboardLockApi | undefined {
  return (navigator as Navigator & { keyboard?: KeyboardLockApi }).keyboard;
}

/** 目前這次退出全螢幕是否只是觸控裝置的誤觸（往下滑跑出網址列），見 isBenignFullscreenExit。 */
function benignFullscreenExitNow(): boolean {
  return isBenignFullscreenExit({
    coarsePointer: isTouchPrimaryDevice(),
    hidden: document.hidden,
    hasFocus: document.hasFocus(),
  });
}

export type QuizProctorPhase = 'rules' | 'testing' | 'locked' | 'completed';
type Phase = QuizProctorPhase;
/** 鎖卷原因：violation＝離開太多次而自動交卷；reentry＝嚴格模式下重新整理／重新開啟測驗頁（沒有交卷）。 */
type LockReason = 'violation' | 'reentry';

function renderInline(inline: MdInline[]): ReactNode {
  return inline.map((seg, i) =>
    seg.bold ? <strong key={i} className="font-semibold text-slate-50">{seg.text}</strong> : <span key={i}>{seg.text}</span>,
  );
}

function RulesMarkdown({ blocks }: { blocks: MdBlock[] }) {
  return (
    <div className="space-y-3 text-sm leading-relaxed text-slate-200">
      {blocks.map((block, i) => {
        if (block.type === 'heading') {
          const cls = block.level === 1
            ? 'text-lg font-bold text-fuchsia-100'
            : block.level === 2
              ? 'mt-4 text-base font-semibold text-fuchsia-100'
              : 'mt-3 text-sm font-semibold text-fuchsia-200';
          return <p key={i} className={cls}>{renderInline(block.inline)}</p>;
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag key={i} className={`ml-5 space-y-1 ${block.ordered ? 'list-decimal' : 'list-disc'}`}>
              {block.items.map((item, j) => <li key={j}>{renderInline(item)}</li>)}
            </ListTag>
          );
        }
        return <p key={i}>{renderInline(block.inline)}</p>;
      })}
    </div>
  );
}

export interface QuizProctorGateProps {
  /** 是否需要監考（例如：學生正在作答且老師尚未公布答案）。false 時直接顯示 children、不監控。 */
  active: boolean;
  /** 唯一標示本次測驗的鍵；用於鎖定「同一次測驗結束後不允許再進入」。 */
  sessionKey: string;
  /** 第二次違規時觸發自動交卷。 */
  onForceSubmit: () => void;
  /** 作答畫面。 */
  children: ReactNode;
  /** 允許的違規次數上限（預設 1）。 */
  maxViolations?: number;
  /** 按下同意後、進入測驗前執行（例如請求相機並開始錄影）。reject 則不進入測驗、顯示錯誤。 */
  onBeforeStart?: () => Promise<void>;
  /** 測驗結束（自動交卷、老師公布答案或離開）時執行（例如停止錄影並上傳）。 */
  onEnd?: () => void;
  /** 學生已按「完成作答並離開」：切到「已完成」畫面並停留（停止監控、退出全螢幕、結束錄影）。 */
  finished?: boolean;
  /** 老師允許本次測驗重新進入；會清除本機已完成／離開鎖定旗標並回到規則頁。 */
  allowReentry?: boolean;
  /** 作答者的使用者代碼：null＝還在讀取，空字串＝沒設定，此時規則頁會要求先輸入。 */
  takerCode: string | null;
  /** 存下規則頁輸入的代碼；開始測驗前會等它完成。 */
  onSaveTakerCode: (code: string) => Promise<void>;
  /** 本測驗是否開相機錄影：為 true 時額外載入並附加 public/quiz-rules-recording.md 的錄影規則。 */
  recording?: boolean;
  /** 防弊鎖卷（預設 true）：離開超過寬限計違規、超過上限自動交卷並鎖定，重整也不能再進入。
   *  false 時離開只顯示警告、隨時可返回作答，不自動交卷也不鎖定；離開一律記錄（見 onLeavesChange）。 */
  strict?: boolean;
  /** 離開紀錄變動時回呼（離開當下新增一筆 away_ms 為 null 的紀錄，返回時補上離開毫秒數），給老師端顯示。 */
  onLeavesChange?: (leaves: SyncQuizLeave[]) => void;
  /** 「已完成」與「已鎖定」畫面下方額外顯示的內容（例如重新下載作答證明 PDF 的按鈕）。 */
  endedExtra?: ReactNode;
  /** 固定顯示在監考區塊最上方的狀態列（例如離線、交卷等待上傳）；放在這裡全螢幕作答時才看得到。 */
  statusBanner?: ReactNode;
  /** 監考階段改變時回呼（規則、作答中、已完成、已鎖定）：測驗頁據此決定要不要鎖住導覽。 */
  onPhaseChange?: (phase: QuizProctorPhase) => void;
  /** 考場驗證碼：true 時規則頁要求輸入老師畫面上的六位數，驗證通過才能開始（防止遠端作答）。 */
  accessCodeRequired?: boolean;
  /** 驗證考場驗證碼；失敗時 reject 一個 Error，其 message 直接顯示給學生。 */
  onVerifyAccessCode?: (code: string) => Promise<void>;
}

/**
 * 測驗監考門檻元件：作答前先顯示規則（載自 public/quiz-rules.md，方便客製化），
 * 學生同意後進入全螢幕並開始監控「離開全螢幕／切換視窗或分頁」。最多允許一次違規，
 * 超過即自動交卷並鎖定本次測驗，重整或重新進入都會被擋下。老師關閉防弊（strict=false）時
 * 改為只警告、可隨時返回，規則改載 public/quiz-rules-lenient.md。兩種模式都會記錄每次離開。
 *
 * 全螢幕採 best-effort：在不支援 Element.requestFullscreen 的行動瀏覽器上，仍以
 * visibilitychange/blur 監控切換 App 的行為。
 */
export function QuizProctorGate({ active, sessionKey, onForceSubmit, children, maxViolations = DEFAULT_MAX_VIOLATIONS, onBeforeStart, onEnd, finished = false, allowReentry = false, recording = false, strict = true, onLeavesChange, endedExtra, statusBanner, onPhaseChange, takerCode, onSaveTakerCode, accessCodeRequired = false, onVerifyAccessCode }: QuizProctorGateProps) {
  const { t, language } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>('rules');
  const [lockReason, setLockReason] = useState<LockReason>('violation');
  const onPhaseChangeRef = useRef(onPhaseChange);
  onPhaseChangeRef.current = onPhaseChange;
  useEffect(() => { onPhaseChangeRef.current?.(phase); }, [phase]);
  const [rulesBlocks, setRulesBlocks] = useState<MdBlock[] | null>(null);
  const [rulesFailed, setRulesFailed] = useState(false);
  const [showWarning, setShowWarning] = useState(false);
  // 離開作答中的寬限倒數秒數（null＝人在作答畫面）；退出全螢幕但還看得到頁面時，讓學生看見
  // 「N 秒內回來不算」而不是一片正常的作答畫面然後 10 秒後突然被警告。
  const [awaySeconds, setAwaySeconds] = useState<number | null>(null);
  // 觸控裝置誤觸退出全螢幕（還在作答頁）：不算離開，顯示提示並在下一次點畫面時回到全螢幕。
  const [fullscreenLost, setFullscreenLost] = useState(false);
  // violationCountRef 的顯示用副本（ref 改了不會重繪）。
  const [violationCount, setViolationCount] = useState(0);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [accessCodeInput, setAccessCodeInput] = useState('');
  const [accessCodeError, setAccessCodeError] = useState<string | null>(null);
  const accessCodeReady = !accessCodeRequired || /^\d{6}$/.test(accessCodeInput);
  const needsCode = takerCode === '';
  const violationCountRef = useRef(0);
  const graceUntilRef = useRef(0);
  // 目前「離開作答」的起始時間（null 表示人在作答畫面）；返回時用它算離開了多久。
  const awaySinceRef = useRef<number | null>(null);
  // 本次離開是否已計入違規，避免計時器與返回檢查重複計數。
  const episodeCountedRef = useRef(false);
  // 「離開超過寬限就計違規」的背景計時器 id（桌機用；手機被凍結時改由返回時的時間差判定）。
  const graceTimerRef = useRef<number | null>(null);
  // 離開倒數畫面的更新計時器。
  const awayTickRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>('rules');
  phaseRef.current = phase;
  // 讓 unmount cleanup 取用最新的 onEnd，而不必納入 effect 依賴。
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  // 本次測驗的離開紀錄（兩種模式都記）；leaveCount 為顯示用副本。
  const leavesRef = useRef<SyncQuizLeave[]>([]);
  const [leaveCount, setLeaveCount] = useState(0);
  const onLeavesChangeRef = useRef(onLeavesChange);
  onLeavesChangeRef.current = onLeavesChange;

  // 依 sessionKey 決定初始 phase：已鎖定或先前已由其他頁面實例開始過（重整後重新進入）
  // 直接進入 locked，否則從規則畫面開始。
  useEffect(() => {
    violationCountRef.current = 0;
    setViolationCount(0);
    leavesRef.current = [];
    setLeaveCount(0);
    awaySinceRef.current = null;
    episodeCountedRef.current = false;
    if (graceTimerRef.current) { clearTimeout(graceTimerRef.current); graceTimerRef.current = null; }
    if (awayTickRef.current) { clearInterval(awayTickRef.current); awayTickRef.current = null; }
    setAwaySeconds(null);
    setShowWarning(false);
    if (allowReentry) {
      clearQuizProctorState(sessionKey);
      setPhase('rules');
      return;
    }
    // 非防弊模式不因「重整後重新進入」而鎖定；只有先前真的被鎖卷（例如老師中途改了設定）才擋。
    // 兩種鎖卷分開顯示（#11）：違規鎖卷是真的自動交卷了；重新進入而鎖定則沒有交卷，答案仍保留。
    // 鎖卷優先於已完成：違規鎖卷會自動交卷，伺服器隨後也會回報「已交卷」而設上完成旗標。
    if (isQuizLockedOut(sessionKey)) {
      setLockReason('violation');
      setPhase('locked');
    } else if (isQuizFinished(sessionKey)) {
      setPhase('completed');
    } else if (strict && isQuizStarted(sessionKey)) {
      setLockReason('reentry');
      setPhase('locked');
    } else {
      setPhase('rules');
    }
  }, [sessionKey, allowReentry, strict]);

  // 同一位學生開了兩個分頁（docs/quiz-robustness-fixes.md #2）：另一個分頁交卷或被鎖卷時，localStorage
  // 的 storage 事件會通知這個分頁，立刻切到已完成／鎖卷，不能停在規則畫面再按「開始測驗」重考一次。
  useEffect(() => {
    const onStorage = () => {
      if (allowReentry) return;
      const current = phaseRef.current;
      if (current !== 'rules' && current !== 'testing') return;
      if (isQuizLockedOut(sessionKey)) {
        setShowWarning(false);
        setLockReason('violation');
        setPhase('locked');
      } else if (isQuizFinished(sessionKey)) {
        setShowWarning(false);
        setPhase('completed');
      } else {
        return;
      }
      exitFullscreenCompat();
      onEndRef.current?.();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [sessionKey, allowReentry]);

  // 載入可客製化的規則 markdown（相對 document.baseURI，兼容子路徑與 Electron file://）。
  // 主規則永遠載入；本測驗有開錄影時，額外載入並附加 quiz-rules-recording.md 的相機規則。
  // 英文介面改讀同名的 .en.md，語言切換時重新載入。
  useEffect(() => {
    let alive = true;
    const fetchMd = (name: string) =>
      fetch(new URL(language === 'en' ? `${name}.en.md` : `${name}.md`, document.baseURI).href).then((res) =>
        res.ok ? res.text() : Promise.reject(new Error(String(res.status))),
      );
    (async () => {
      try {
        const baseText = await fetchMd(strict ? 'quiz-rules' : 'quiz-rules-lenient');
        let blocks = parseMarkdownLite(baseText);
        if (recording) {
          try {
            const recText = await fetchMd('quiz-rules-recording');
            blocks = blocks.concat(parseMarkdownLite(recText));
          } catch {
            /* 錄影規則載入失敗不阻斷主規則顯示 */
          }
        }
        if (alive) { setRulesBlocks(blocks); setRulesFailed(false); }
      } catch {
        if (alive) { setRulesBlocks([]); setRulesFailed(true); }
      }
    })();
    return () => { alive = false; };
  }, [language, recording, strict]);

  // 本次作答是否用了全螢幕（瀏覽器支援才會進入）；相機等預期中斷結束後據此決定要不要回到全螢幕。
  const fullscreenWantedRef = useRef(false);
  // 最近一次進入全螢幕是否成功；行動瀏覽器常拒絕，那時「沒有全螢幕」不代表學生離開了。
  const fullscreenOkRef = useRef(false);
  const enterFullscreen = useCallback(() => {
    graceUntilRef.current = Date.now() + GRACE_MS;
    const el = containerRef.current;
    if (canRequestFullscreen(el)) {
      fullscreenWantedRef.current = true;
      requestFullscreenCompat(el)
        .then(() => {
          fullscreenOkRef.current = true;
          // 桌機 Chrome／Edge：鎖住 Esc，按一下不會退出全螢幕，要長按才會（防誤觸；擋不住刻意離開）。
          // 只在 requestFullscreen 進入的全螢幕有效；不支援的瀏覽器略過。
          keyboardApi()?.lock?.(['Escape']).catch(() => {});
        })
        .catch(() => { fullscreenOkRef.current = false; /* 行動瀏覽器可能拒絕：退回僅可見性監控 */ });
    }
  }, []);

  // 真正計入一次違規（第一次警告、超過上限則鎖卷交卷）。以 episodeCountedRef 確保同一次離開
  // 只計一次（背景計時器與返回時的時間差判定不會重複計數）。
  const stopAwayCountdown = useCallback(() => {
    if (awayTickRef.current) { clearInterval(awayTickRef.current); awayTickRef.current = null; }
    setAwaySeconds(null);
  }, []);

  const countViolationNow = useCallback(() => {
    if (phaseRef.current !== 'testing') return;
    if (episodeCountedRef.current) return;
    episodeCountedRef.current = true;
    stopAwayCountdown();
    const { nextCount, action } = evaluateViolation(violationCountRef.current, maxViolations);
    violationCountRef.current = nextCount;
    setViolationCount(nextCount);
    if (action === 'lock') {
      markQuizLockedOut(sessionKey);
      setShowWarning(false);
      setLockReason('violation');
      setPhase('locked');
      exitFullscreenCompat();
      onForceSubmit();
      onEndRef.current?.();
    } else {
      setShowWarning(true);
    }
  }, [maxViolations, onForceSubmit, sessionKey, stopAwayCountdown]);

  const publishLeaves = useCallback((next: SyncQuizLeave[]) => {
    leavesRef.current = next;
    setLeaveCount(next.length);
    onLeavesChangeRef.current?.(next);
  }, []);

  // 學生離開作答（切換視窗/分頁、失焦或離開全螢幕）：先不計違規，開始計時。桌機分頁被背景時
  // setTimeout 仍會（受限地）觸發，故一直沒回來也能在寬限後計入；手機被完全凍結時計時器不會跑，
  // 改由 handleReturn 於返回時用時間差補判。同一動作連帶觸發的多個事件由 awaySinceRef 併為一次。
  // 寬限期內收到離開事件時排定的重新檢查（見 handleLeave）。
  const graceRecheckRef = useRef<number | null>(null);
  const handleLeaveRef = useRef<(leftAt?: number) => void>(() => {});
  const handleLeave = useCallback((leftAt?: number) => {
    if (phaseRef.current !== 'testing') return;
    const now = Date.now();
    if (leftAt === undefined && now < graceUntilRef.current) {
      // 全螢幕轉場的短暫寬限：轉場本身會觸發 blur／fullscreenchange，不能算離開。但原本這裡直接
      // return，寬限內真的離開（例如按「返回全螢幕」後 0.9 秒內切走）之後離開多久都不會被記錄
      //（docs/quiz-robustness-fixes.md #4）。改為寬限結束時再看一次：仍在外面，就從這一刻起算離開。
      if (graceRecheckRef.current === null) {
        const firstAt = now;
        graceRecheckRef.current = window.setTimeout(() => {
          graceRecheckRef.current = null;
          if (phaseRef.current !== 'testing') return;
          const stillAway = document.hidden
            || !document.hasFocus()
            || (fullscreenWantedRef.current && fullscreenOkRef.current && !currentFullscreenElement() && !benignFullscreenExitNow());
          if (stillAway) handleLeaveRef.current(firstAt);
        }, graceUntilRef.current - now + 50);
      }
      return;
    }
    const at = leftAt ?? now;
    if (isProctorExempt(at)) return; // 作答頁自己發起的中斷（開相機的權限提示），學生沒有離開
    if (awaySinceRef.current !== null) return; // 已在離開狀態，忽略後續事件
    awaySinceRef.current = at;
    episodeCountedRef.current = false;
    publishLeaves([...leavesRef.current, { left_at: new Date(at).toISOString(), away_ms: null }]);
    // 非防弊模式：只警告、不倒數也不計違規，按返回即可繼續作答。
    if (!strict) { setShowWarning(true); return; }
    if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
    graceTimerRef.current = window.setTimeout(() => {
      graceTimerRef.current = null;
      if (awaySinceRef.current !== null) countViolationNow();
    }, Math.max(0, RETURN_GRACE_MS - (now - at)));
    // 倒數畫面：每 250ms 依離開時間重算剩餘秒數（用時間差而非遞減，分頁被節流也不會跑偏）。
    setAwaySeconds(remainingGraceSeconds(at, now));
    if (awayTickRef.current) clearInterval(awayTickRef.current);
    awayTickRef.current = window.setInterval(() => {
      const since = awaySinceRef.current;
      if (since === null) return;
      setAwaySeconds(remainingGraceSeconds(since, Date.now()));
    }, 250);
  }, [countViolationNow, publishLeaves, strict]);
  handleLeaveRef.current = handleLeave;

  // 學生返回作答：若離開未達寬限（10 秒內回來）就不計違規；達到寬限才計入。
  const handleReturn = useCallback(() => {
    if (awaySinceRef.current === null) return;
    const awayMs = Date.now() - awaySinceRef.current;
    awaySinceRef.current = null;
    const leaves = leavesRef.current;
    const last = leaves[leaves.length - 1];
    if (last && last.away_ms === null) publishLeaves([...leaves.slice(0, -1), { ...last, away_ms: awayMs }]);
    if (graceTimerRef.current) { clearTimeout(graceTimerRef.current); graceTimerRef.current = null; }
    stopAwayCountdown();
    if (strict && shouldCountAfterReturn(awayMs)) countViolationNow();
  }, [countViolationNow, publishLeaves, stopAwayCountdown, strict]);

  const handleReturnRef = useRef(handleReturn);
  handleReturnRef.current = handleReturn;
  // 監控：僅在 testing 階段掛載事件。離開類事件 → handleLeave，返回類事件 → handleReturn。
  // 透過 ref 呼叫、effect 只依 phase：handleLeave／handleReturn 會隨測驗頁傳入的 callback 變新，原本依它們
  // 重掛事件時 cleanup 會把 awaySinceRef 清掉——學生離開期間頁面一重繪，回來時 handleReturn 就直接略過，
  // 離開紀錄永遠是「尚未返回」，寬限計時器也被清掉而不計違規。
  useEffect(() => {
    if (phase !== 'testing') return;
    const onVisibility = () => { if (document.hidden) handleLeaveRef.current(); else handleReturnRef.current(); };
    const onBlur = () => handleLeaveRef.current();
    const onFocus = () => handleReturnRef.current();
    const onFsChange = () => {
      if (currentFullscreenElement()) { setFullscreenLost(false); handleReturnRef.current(); return; }
      // 平板往下滑跑出網址列：人還在作答頁，只提示回到全螢幕，不算離開（真的切走另有 blur／hidden）。
      if (benignFullscreenExitNow()) { setFullscreenLost(true); return; }
      handleLeaveRef.current();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    const offFsChange = onFullscreenChange(onFsChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      offFsChange();
      if (graceTimerRef.current) { clearTimeout(graceTimerRef.current); graceTimerRef.current = null; }
      if (awayTickRef.current) { clearInterval(awayTickRef.current); awayTickRef.current = null; }
      if (graceRecheckRef.current) { clearTimeout(graceRecheckRef.current); graceRecheckRef.current = null; }
      episodeCountedRef.current = false;
      // 不清 awaySinceRef：離開期間被鎖卷時，學生回來仍要補上返回時間（見下一個 effect）。
    };
  }, [phase]);

  // 離開作答中途就結束作答階段（例如離開期間被鎖卷）：學生回到頁面時仍把那次離開補上返回時間，
  // 老師端才不會一直顯示「尚未返回」。只記錄，不再計違規。
  useEffect(() => {
    if (phase === 'testing') return;
    const close = () => {
      if (awaySinceRef.current === null || document.hidden || !document.hasFocus()) return;
      const awayMs = Date.now() - awaySinceRef.current;
      awaySinceRef.current = null;
      const leaves = leavesRef.current;
      const last = leaves[leaves.length - 1];
      if (last && last.away_ms === null) publishLeaves([...leaves.slice(0, -1), { ...last, away_ms: awayMs }]);
    };
    close();
    document.addEventListener('visibilitychange', close);
    window.addEventListener('focus', close);
    return () => {
      document.removeEventListener('visibilitychange', close);
      window.removeEventListener('focus', close);
    };
  }, [phase, publishLeaves]);

  // 預期中斷（開相機）結束後重新檢查：等提示關閉後的事件都到齊，頁面真的被切走就照常開始計算離開；
  // 只是被退出全螢幕（Android Chrome 顯示權限提示時會這樣）就試著回到全螢幕——此時通常已沒有使用者
  // 手勢而被拒，改在學生下一次點畫面（例如按「拍照」）時回去，不計為離開。
  useEffect(() => {
    if (phase !== 'testing') return;
    let timer: number | null = null;
    let restoreOnTap: (() => void) | null = null;
    const clearRestore = () => {
      if (restoreOnTap) document.removeEventListener('pointerup', restoreOnTap, true);
      restoreOnTap = null;
    };
    const recheck = () => {
      timer = null;
      if (phaseRef.current !== 'testing' || isProctorExempt()) return;
      if (document.hidden || !document.hasFocus()) { handleLeave(); return; }
      if (!fullscreenWantedRef.current || currentFullscreenElement()) return;
      const el = containerRef.current;
      if (!canRequestFullscreen(el)) return;
      graceUntilRef.current = Date.now() + GRACE_MS;
      requestFullscreenCompat(el).catch(() => {
        clearRestore();
        restoreOnTap = () => {
          clearRestore();
          if (phaseRef.current === 'testing' && !currentFullscreenElement()) enterFullscreen();
        };
        document.addEventListener('pointerup', restoreOnTap, true);
      });
    };
    const unsubscribe = onProctorExemptionEnd(() => {
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(recheck, EXEMPTION_TAIL_MS + 100);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
      clearRestore();
    };
  }, [phase, handleLeave, enterFullscreen]);

  // 誤觸退出全螢幕後，學生下一次點畫面就回到全螢幕（requestFullscreen 需要使用者手勢；觸控的
  // pointerdown 不算手勢，要用 pointerup）。離開作答階段時收起提示。
  useEffect(() => {
    if (phase !== 'testing') { setFullscreenLost(false); return; }
    if (!fullscreenLost) return;
    const restore = () => {
      if (phaseRef.current === 'testing' && !currentFullscreenElement()) enterFullscreen();
    };
    document.addEventListener('pointerup', restore, true);
    return () => document.removeEventListener('pointerup', restore, true);
  }, [phase, fullscreenLost, enterFullscreen]);

  // 離開作答階段就解除 Esc 鎖定。
  useEffect(() => {
    if (phase === 'testing') return;
    try { keyboardApi()?.unlock?.(); } catch { /* ignore */ }
  }, [phase]);

  // 記下測驗網址：學生之後改從主畫面安裝的 App 開啟（沒有網址列）時，App 會顯示「回到測驗」。
  // 作答結束（已完成／鎖卷）就清掉。
  useEffect(() => {
    if (!active) return;
    if (phase === 'rules') rememberLastQuizPath(window.location.hash.replace(/^#/, ''));
    else if (phase === 'completed' || phase === 'locked') forgetLastQuizPath();
  }, [active, phase]);

  // iPad／iPhone：Safari「加入主畫面」有 manifest 時用它的 start_url（首頁），而且主畫面 App 的儲存與
  // Safari 分開，讀不到記下的測驗網址。測驗頁暫時拿掉 manifest，加入主畫面就記下目前網址（含分享
  // token），從圖示開啟直接進到這份測驗；apple-mobile-web-app-capable 讓它以沒有網址列的 App 開啟。
  useEffect(() => {
    if (!active || !isIosDevice() || isInstalledDisplayMode()) return;
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]'));
    const placements = links.map((link) => ({ link, parent: link.parentNode, next: link.nextSibling }));
    for (const link of links) link.remove();
    return () => {
      for (const { link, parent, next } of placements) {
        if (parent && !link.isConnected) parent.insertBefore(link, next && next.parentNode === parent ? next : null);
      }
    };
  }, [active]);

  // 作答期間的誤觸保護（docs/quiz-robustness-fixes.md #10）：
  // - 關掉手機的「下拉重新整理」：重新載入在嚴格模式下會鎖卷，而這個手勢太容易在捲動到頂端時誤觸。
  // - 重新整理／關閉分頁前讓瀏覽器跳出確認（桌機有效；手機瀏覽器多半不顯示，但不影響其他保護）。
  useEffect(() => {
    if (phase !== 'testing') return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overscrollBehaviorY;
    const prevBody = body.style.overscrollBehaviorY;
    html.style.overscrollBehaviorY = 'contain';
    body.style.overscrollBehaviorY = 'contain';
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      html.style.overscrollBehaviorY = prevHtml;
      body.style.overscrollBehaviorY = prevBody;
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [phase]);

  // 作答期間保持螢幕常亮（Screen Wake Lock），避免螢幕逾時自動休眠→鎖屏，導致頁面被判 hidden
  // 而誤觸違規。這只降低「意外」離開，擋不了使用者主動切 App（純網頁無法阻止背景）。系統會在
  // 頁面隱藏時自動釋放鎖，故返回可見時重新取得；不支援的瀏覽器（如 iOS 舊版）靜默略過。
  useEffect(() => {
    if (phase !== 'testing') return;
    const wakeLock = (navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    }).wakeLock;
    if (!wakeLock) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    let disposed = false;
    const acquire = async () => {
      try {
        const s = await wakeLock.request('screen');
        if (disposed) { void s.release().catch(() => {}); return; }
        sentinel = s;
      } catch {
        /* 使用者未授權或系統拒絕：忽略，監控仍照常運作 */
      }
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') void acquire(); };
    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void sentinel?.release().catch(() => {});
      sentinel = null;
    };
  }, [phase]);

  // 老師公布答案或測驗結束（active 轉 false）時，退出全螢幕並結束錄影上傳。
  const endedForInactiveRef = useRef(false);
  useEffect(() => {
    if (!active) {
      exitFullscreenCompat();
      if (!endedForInactiveRef.current) {
        endedForInactiveRef.current = true;
        onEndRef.current?.();
      }
    } else {
      endedForInactiveRef.current = false;
    }
  }, [active]);

  // 元件卸載（例如老師直接結束測驗使作答畫面消失）時，仍結束錄影並上傳。
  useEffect(() => () => { onEndRef.current?.(); }, []);

  // 學生按「完成作答並離開」：切到「已完成」畫面並停留（不離開作答頁）。停止監控（phase 非
  // testing 即卸載事件）、退出全螢幕、結束錄影上傳。之後老師若公布答案，active 轉 false 會直接
  // 顯示答案（見下方 !active 分支）。
  useEffect(() => {
    // 已鎖卷的不改成「已完成」：違規鎖卷時自動交卷，伺服器接著回報已交卷，測驗頁會傳 finished 進來。
    if (finished && phaseRef.current !== 'completed' && phaseRef.current !== 'locked') {
      setShowWarning(false);
      setPhase('completed');
      exitFullscreenCompat();
      onEndRef.current?.();
    }
  }, [finished]);

  // 不需監考時直接顯示作答內容（例如老師已公布答案的檢視——包含已完成作答者也看得到答案）。
  if (!active) return <>{children}</>;

  return (
    <div ref={containerRef} className="bg-slate-950 [&:fullscreen]:h-screen [&:fullscreen]:overflow-y-auto [&:-webkit-full-screen]:h-screen [&:-webkit-full-screen]:overflow-y-auto">
      {statusBanner}
      {phase === 'completed' ? (
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-8 text-center">
          <div className="text-4xl">✅</div>
          <h2 className="text-lg font-bold text-emerald-100">{t('quiz.proctor.completedTitle')}</h2>
          <p className="max-w-md text-sm text-emerald-100/80">{t('quiz.proctor.completedBody')}</p>
          {endedExtra}
        </div>
      ) : phase === 'locked' ? (
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-8 text-center">
          <div className="text-4xl">🔒</div>
          <h2 className="text-lg font-bold text-rose-100">{t('quiz.proctor.lockedTitle')}</h2>
          <p className="max-w-md text-sm text-rose-100/80">{t(lockReason === 'reentry' ? 'quiz.proctor.lockedReentryBody' : 'quiz.proctor.lockedBody')}</p>
          {endedExtra}
        </div>
      ) : phase === 'rules' ? (
        <div className="mx-auto max-w-2xl rounded-xl border border-fuchsia-500/30 bg-slate-900/80 p-6">
          <h2 className="mb-1 text-lg font-bold text-fuchsia-100">{t('quiz.proctor.rulesHeading')}</h2>
          <p className="mb-4 text-xs text-fuchsia-100/70">{t('quiz.proctor.fullscreenHint')}</p>
          {isTouchPrimaryDevice() && !isInstalledDisplayMode() ? (
            // 平板／手機在瀏覽器裡作答：往下滑會跑出網址列並退出全螢幕，建議改用主畫面安裝的 App。
            <p className="mb-4 rounded-md border border-sky-400/40 bg-sky-500/10 p-2 text-xs text-sky-100">{t(isIosDevice() ? 'quiz.proctor.installAppHintIos' : 'quiz.proctor.installAppHint')}</p>
          ) : null}
          <div className="mb-5 max-h-[55vh] overflow-y-auto rounded-lg border border-slate-700 bg-slate-950/60 p-4">
            {rulesBlocks === null ? (
              <p className="text-sm text-slate-400">{t('quiz.proctor.loadingRules')}</p>
            ) : rulesFailed ? (
              <p className="text-sm text-amber-300">{t('quiz.proctor.rulesLoadFailed')}</p>
            ) : (
              <RulesMarkdown blocks={rulesBlocks} />
            )}
          </div>
          {needsCode ? (
            <label className="mb-4 block text-sm text-fuchsia-100">
              {t('quiz.proctor.codeLabel')}
              <input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                maxLength={128}
                placeholder={t('settings.userCodePlaceholder')}
                className="mt-1 w-full rounded border border-amber-400/50 bg-slate-950/60 px-3 py-2 text-slate-100"
              />
              <span className="mt-1 block text-xs text-amber-200/80">{t('quiz.proctor.codeHint')}</span>
            </label>
          ) : null}
          {accessCodeRequired ? (
            <label className="mb-4 block text-sm text-fuchsia-100">
              {t('quiz.proctor.accessCodeLabel')}
              <input
                value={accessCodeInput}
                onChange={(e) => { setAccessCodeInput(e.target.value.replace(/\D+/g, '').slice(0, 6)); setAccessCodeError(null); }}
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                placeholder="000000"
                className="mt-1 block w-48 rounded border border-fuchsia-400/60 bg-slate-950/60 px-3 py-2 text-center font-mono text-3xl tracking-[0.3em] text-slate-100"
              />
              <span className="mt-1 block text-xs text-fuchsia-100/70">{t('quiz.proctor.accessCodeHint')}</span>
              {accessCodeError ? <span className="mt-1 block text-sm text-rose-300" role="alert">{accessCodeError}</span> : null}
            </label>
          ) : null}
          {startError ? <p className="mb-2 text-sm text-rose-300">{t('quiz.proctor.cameraError')}</p> : null}
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-400">{t('quiz.proctor.agreeHint')}</p>
            <button
              type="button"
              onClick={async () => {
                setStartError(null);
                // 按下前再查一次：另一個分頁可能剛交卷或被鎖卷（storage 事件在部分瀏覽器會延遲）。
                if (!allowReentry && isQuizFinished(sessionKey)) { setPhase('completed'); return; }
                if (!allowReentry && isQuizLockedOut(sessionKey)) { setLockReason('violation'); setPhase('locked'); return; }
                setStarting(true);
                try {
                  if (accessCodeRequired && onVerifyAccessCode) {
                    try {
                      await onVerifyAccessCode(accessCodeInput);
                    } catch (err) {
                      setAccessCodeError(err instanceof Error && err.message ? err.message : t('quiz.proctor.accessCodeInvalid'));
                      return;
                    }
                  }
                  if (needsCode) await onSaveTakerCode(codeInput.trim());
                  if (onBeforeStart) await onBeforeStart();
                  markQuizStarted(sessionKey);
                  enterFullscreen();
                  setPhase('testing');
                } catch {
                  setStartError('start_failed');
                } finally {
                  setStarting(false);
                }
              }}
              disabled={rulesBlocks === null || starting || takerCode === null || (needsCode && !codeInput.trim()) || !accessCodeReady}
              className="shrink-0 rounded-md border border-emerald-500/50 bg-emerald-500/20 px-5 py-2.5 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {starting ? t('quiz.proctor.starting') : t('quiz.proctor.agreeButton')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {fullscreenLost && phase === 'testing' ? (
            // 平板誤觸退出全螢幕的提示：不遮住作答，點這裡或畫面任一處都會回到全螢幕。
            <button
              type="button"
              onClick={enterFullscreen}
              className="fixed left-1/2 top-2 z-[150] -translate-x-1/2 rounded-full border border-sky-400/60 bg-slate-900/95 px-4 py-2 text-sm font-semibold text-sky-100 shadow-lg"
            >
              {t('quiz.proctor.fullscreenLostHint')}
            </button>
          ) : null}
          {children}
          {awaySeconds !== null && !showWarning ? (
            // 離開中、還在寬限內：倒數畫面。10 秒內回來（按鈕、或重新進入全螢幕／回到分頁）不計違規。
            <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
              <div className="w-full max-w-md rounded-xl border border-amber-400/60 bg-slate-900 p-6 text-center shadow-2xl">
                <div className="mb-2 text-4xl">⏱️</div>
                <h2 className="mb-2 text-lg font-bold text-amber-100">{t('quiz.proctor.awayTitle')}</h2>
                <div className="mb-2 font-mono text-5xl font-bold tabular-nums text-amber-200" aria-live="polite">
                  {awaySeconds}
                  <span className="ml-1 text-base font-normal text-amber-100/80">{t('quiz.proctor.secondsUnit')}</span>
                </div>
                <p className="mb-2 text-sm text-amber-100/90">{t('quiz.proctor.awayBody')}</p>
                <p className="mb-5 text-xs text-amber-100/70">
                  {interpolateTemplate(t('quiz.proctor.violationCount'), { count: violationCount, max: maxViolations })}
                </p>
                <button
                  type="button"
                  onClick={() => { handleReturn(); enterFullscreen(); }}
                  className="w-full rounded-md border border-emerald-500/50 bg-emerald-500/20 px-4 py-2.5 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/30"
                >
                  {t('quiz.proctor.returnButton')}
                </button>
              </div>
            </div>
          ) : null}
          {showWarning ? (
            <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
              <div className="w-full max-w-md rounded-xl border border-amber-400/60 bg-slate-900 p-6 text-center shadow-2xl">
                <div className="mb-2 text-4xl">⚠️</div>
                <h2 className="mb-2 text-lg font-bold text-amber-100">{t('quiz.proctor.warningTitle')}</h2>
                <p className="mb-2 text-sm text-amber-100/90">{t(strict ? 'quiz.proctor.warningBody' : 'quiz.proctor.lenientWarningBody')}</p>
                <p className="mb-5 text-xs text-amber-100/70">
                  {strict
                    ? interpolateTemplate(t('quiz.proctor.violationCount'), { count: violationCount, max: maxViolations })
                    : interpolateTemplate(t('quiz.proctor.leaveCount'), { count: leaveCount })}
                </p>
                <button
                  type="button"
                  onClick={() => { handleReturn(); setShowWarning(false); enterFullscreen(); }}
                  className="w-full rounded-md border border-emerald-500/50 bg-emerald-500/20 px-4 py-2.5 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/30"
                >
                  {t('quiz.proctor.returnButton')}
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
