import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useI18n } from '../i18n';
import { MarkdownMath } from '../components/MarkdownMath';
import { hasMarkdownOrMath } from '../lib/quizMarkdown';
import { QuizExamAccessPanel } from '../components/QuizExamAccessPanel';
import { RecordingUploadBanner } from '../components/QuizUploadProgress';
import { QuizProctorGate } from '../components/QuizProctorGate';
import type { QuizProctorPhase } from '../components/QuizProctorGate';
import { setQuizNavigationLock } from '../lib/quizNavigationLock';
import { clearQuizProctorState, isQuizFinished, isQuizSessionEnded, markQuizFinished } from '../lib/quizProctor';
import { clearStoredQuizAnswers, quizAnswersKey, readStoredQuizAnswers, writeStoredQuizAnswers } from '../lib/quizAnswersStorage';
import { useQuizRecorder } from '../hooks/useQuizRecorder';
import { AutoGrowTextarea } from '../components/AutoGrowTextarea';
import { EssayAnswerUploader } from '../components/EssayAnswerUploader';
import { QuizReviewFullscreen } from '../components/QuizReviewFullscreen';
import { analyzeQuiz, attemptsForAnalysis, correctPercent } from '../lib/quizAnalysis';
import { isBlankAnswerSheet } from '../lib/quizAnswerDraft';
import { enqueuePendingAttempt, hasPendingAttempt, listPendingAttempts, removePendingAttempt } from '../lib/quizPendingAttempts';
import { EssayAnswersPanel } from '../components/EssayAnswersPanel';
import { EssayPhotos, HistoryEssayAnswer } from '../components/HistoryEssayAnswer';
import { formatRelativeTime, buildRelativeTimeLabels } from '../lib/relativeTime';
import { isStudentAway, summarizeQuizProgress } from '../lib/quizProgress';
import { toggleAnswerIndex } from '../lib/toggleAnswerIndex';
import { countAnsweredQuestions } from '../lib/countAnsweredQuestions';
import { allQuestionsComplete } from '../lib/quizValidation';
import { downloadBlob } from '../lib/download';
import { canAutoDownload, saveFileOnDevice } from '../lib/saveFileOnDevice';
import { buildReceiptLines, findUnansweredQuestionNumbers, receiptFilename, receiptFingerprint, renderReceiptPdf } from '../lib/quizReceiptPdf';
import { resolveConfiguredUserCode, saveUserCode } from './play/utils';
import { getAuthStatus } from '../lib/api/system';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { clamp } from '../lib/clamp';
import {
  ApiError,
  copyQuizSetTo,
  deleteQuizSet,
  fetchPdfDetail,
  fetchPdfs,
  fetchPlaybackSyncState,
  fetchQuizAttempts,
  fetchQuizDraft,
  fetchQuizRecordings,
  fetchQuizSets,
  quizRecordingFileUrl,
  quizScoresCsvUrl,
  downloadQuizPaperPdf,
  mergeTutorIntoQuiz,
  generateAiQuizQuestion,
  editQuizQuestion,
  generateQuizSet,
  importQuizFromPdf,
  joinPlaybackSync,
  joinSharedPlaybackSync,
  saveQuizDraft,
  saveQuizSet,
  submitQuizAttempt,
  submitSyncQuizProgress,
  updatePlaybackSyncState,
  verifyQuizAccessCode,
  extendQuizExam,
} from '../lib/api';
import type { QuizRecording } from '../lib/api';
import { shuffleArray } from './play/utils';
import { copyTextToClipboard } from '../lib/clipboard';
import { formatQuizQuestionsText } from '../lib/quizQuestionsText';
import { parseQuizImportJson } from '../lib/quizImport';
import { formatMmSs } from '../lib/formatMmSs';
import { addReviewItems } from '../lib/reviewList';
import type {
  PdfDetail,
  PdfListItem,
  QuizAttempt,
  QuizAttemptSession,
  QuizQuestion,
  QuizQuestionType,
  QuizSet,
  SyncQuizLeave,
  SyncQuizProgress,
  SyncCameraError,
} from '../types';
import { appendImportedQuestions, applyImportedScoreMode, unscoredImportedNumbers, type ImportedScoreMode } from '../lib/quizPdfImport';
import { quizFullMark, scoreSumExceedingTotal, normalizeQuestionScores, calcQuestionScore, calcAttemptScore, maxAttemptScore, averageAttemptScore } from '../lib/quizScoring';
import { latestTutorMerge } from '../lib/quizTutorMerge';
import { historyAttemptScores, quizPartMax, withoutEssayOnlyAttempts } from '../lib/quizHistory';
import { roundToTwoDecimals } from '../lib/roundTo';



function emptyQuestion(index: number): QuizQuestion {
  return {
    id: `q${index + 1}`,
    type: 'single',
    question: '',
    options: [{ text: '' }, { text: '' }, { text: '' }, { text: '' }],
    answer_indices: [0],
    explanation: '',
    score: null,
  };
}

/** 交卷 POST 失敗時自動重試的次數與間隔。 */
const ATTEMPT_SUBMIT_RETRIES = 3;
const ATTEMPT_SUBMIT_RETRY_MS = 1500;

/** 老師端離開紀錄顯示用：只顯示本地時刻（測驗都在同一堂課內，日期是多餘的）。 */
function formatLeaveClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/** 考試時間（分鐘）預設值與上限，與後端 sync.ts 相同。 */
const DEFAULT_EXAM_DURATION_MINUTES = 120;
const MAX_EXAM_DURATION_MINUTES = 24 * 60;

/** 考試自動結束時刻：只顯示時:分。 */
function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function QuizBuilderPage() {
  const { id: pdfId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { t, language } = useI18n();
  const relativeTimeLabels = buildRelativeTimeLabels(t);
  const formatMessage = useCallback(
    (key: Parameters<typeof t>[0], replacements: Record<string, string | number>) =>
      interpolateTemplate(t(key), replacements),
    [t],
  );
  /** 老師端離開紀錄：「10:27:03（5 秒）、10:30:12（尚未返回）」。 */
  const formatLeaveDetail = useCallback(
    (leaves: SyncQuizLeave[]) => leaves.map((leave) => (
      `${formatLeaveClock(leave.left_at)}（${leave.away_ms === null
        ? t('quiz.leaveStillAway')
        : formatMessage('quiz.leaveAwaySeconds', { seconds: Math.round(leave.away_ms / 1000) })}）`
    )).join('、'),
    [t, formatMessage],
  );
  const [detail, setDetail] = useState<PdfDetail | null>(null);
  const [savedQuizzes, setSavedQuizzes] = useState<QuizSet[]>([]);
  const [savedQuizzesSearch, setSavedQuizzesSearch] = useState('');
  const [allPdfs, setAllPdfs] = useState<PdfListItem[]>([]);
  const [copyingQuizId, setCopyingQuizId] = useState<number | null>(null);
  const [selectedQuizId, setSelectedQuizId] = useState<number | null>(null);
  const [title, setTitle] = useState(() => t('quiz.defaultTitle'));
  const [prompt, setPrompt] = useState(() => t('quiz.defaultPrompt'));
  const [questions, setQuestions] = useState<QuizQuestion[]>([emptyQuestion(0)]);
  const [timeLimitSeconds, setTimeLimitSeconds] = useState(0);
  const [examDurationMinutes, setExamDurationMinutes] = useState(DEFAULT_EXAM_DURATION_MINUTES);
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [requireAccessCode, setRequireAccessCode] = useState(true);
  const [recordCamera, setRecordCamera] = useState(true);
  const [strictProctor, setStrictProctor] = useState(true);
  // 學生複習檢視是否顯示正解與解析（可隱藏答案自我測驗，再顯示）。
  const [reviewShowAnswers, setReviewShowAnswers] = useState(true);
  const [shuffledQuestionsForTaking, setShuffledQuestionsForTaking] = useState<QuizQuestion[] | null>(null);
  const [quizCountdown, setQuizCountdown] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [paperBusy, setPaperBusy] = useState<{ quizId: number; variant: 'paper' | 'answers' } | null>(null);
  const [paperError, setPaperError] = useState<string | null>(null);
  const [copyQuestionsStatus, setCopyQuestionsStatus] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncRole, setSyncRole] = useState<'master' | 'follower'>('follower');
  const [syncActiveQuizId, setSyncActiveQuizId] = useState<number | null>(null);
  const [syncQuizSessionId, setSyncQuizSessionId] = useState<string | null>(null);
  const [syncQuizEndsAt, setSyncQuizEndsAt] = useState<string | null>(null);
  const [syncQuizAccessRequired, setSyncQuizAccessRequired] = useState(false);
  const [syncQuizAccessVerified, setSyncQuizAccessVerified] = useState(false);
  /** 測驗進行中老師端右側預設顯示考場畫面（QR、驗證碼、時間）；按「顯示題目編輯」才切回編輯區。 */
  const [showEditorDuringExam, setShowEditorDuringExam] = useState(false);
  const [syncQuizShowAnswers, setSyncQuizShowAnswers] = useState(false);
  const [syncQuizAllowReentry, setSyncQuizAllowReentry] = useState(false);
  // 伺服器上這位學生本場已有有效的正式作答（第二個分頁、清掉資料、換瀏覽器也認得）。
  const [syncQuizAttemptSubmitted, setSyncQuizAttemptSubmitted] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [deletingQuizId, setDeletingQuizId] = useState<number | null>(null);
  const [studentAnswers, setStudentAnswers] = useState<Record<string, number[]>>({});
  const [resetStudentAnswersBusy, setResetStudentAnswersBusy] = useState(false);
  const [showEditorAnswers, setShowEditorAnswers] = useState(false);
  // 小考分析：把這份測驗的作答統計疊在「答案與解析」上。預設看最近一場，可切換場次或全部合計。
  const [analysisSessions, setAnalysisSessions] = useState<QuizAttemptSession[]>([]);
  const [analysisSessionId, setAnalysisSessionId] = useState<string | null>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [reviewFullscreen, setReviewFullscreen] = useState(false);
  const [syncQuizProgress, setSyncQuizProgress] = useState<SyncQuizProgress[]>([]);
  // 「測驗中的學員」搜尋：依學號或名字篩選（不分大小寫），學生多時好找人。
  const [studentSearch, setStudentSearch] = useState('');
  const [studentsExpanded, setStudentsExpanded] = useState(false);
  const studentsPanelRef = useRef<HTMLDivElement | null>(null);
  const [historyQuizId, setHistoryQuizId] = useState<number | null>(null);
  const [historySessions, setHistorySessions] = useState<QuizAttemptSession[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [mergeTutorBusy, setMergeTutorBusy] = useState(false);
  const [mergeTutorMessage, setMergeTutorMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [historyShowAll, setHistoryShowAll] = useState(false);
  const [recordingsQuizId, setRecordingsQuizId] = useState<number | null>(null);
  const [recordings, setRecordings] = useState<QuizRecording[]>([]);
  const [recordingsBusy, setRecordingsBusy] = useState(false);
  const [recordingsError, setRecordingsError] = useState<string | null>(null);
  const [essayQuizId, setEssayQuizId] = useState<number | null>(null);
  const [finishConfirmOpen, setFinishConfirmOpen] = useState(false);
  // 記下學生按「完成作答」時的 sessionKey；與目前作答的 sessionKey 相同時 gate 顯示「已完成」。
  // 換題／新測驗（sessionKey 改變）時自然不再相符，無需手動重置。
  const [finishedSessionKey, setFinishedSessionKey] = useState<string | null>(null);
  const [viewingAttemptId, setViewingAttemptId] = useState<number | null>(null);
  const [draggingQIdx, setDraggingQIdx] = useState<number | null>(null);
  const [aiQuizPageNumber, setAiQuizPageNumber] = useState(1);
  const [aiQuizBusy, setAiQuizBusy] = useState(false);
  // 單題 AI 修改：同時只開一題的輸入區。undo 留著改之前的題目，因為 AI 是整題覆蓋。
  const [aiEditQuestionId, setAiEditQuestionId] = useState<string | null>(null);
  const [aiEditPrompt, setAiEditPrompt] = useState('');
  const [aiEditBusy, setAiEditBusy] = useState(false);
  const [aiEditFailed, setAiEditFailed] = useState(false);
  const [aiEditUndo, setAiEditUndo] = useState<QuizQuestion | null>(null);
  const aiEditQuizRef = useRef<number | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const handleImportFile = async (file: File) => {
    const text = await file.text();
    const outcome = parseQuizImportJson(text);
    if (!outcome.ok) {
      setImportMsg(t('quiz.importFailed'));
      window.setTimeout(() => setImportMsg(null), 2500);
      return;
    }
    if (outcome.value.title.trim()) setTitle(outcome.value.title);
    setQuestions(outcome.value.questions);
    setImportMsg(t('quiz.importDone').replace('{n}', String(outcome.value.questions.length)));
    window.setTimeout(() => setImportMsg(null), 2500);
  };
  // 從試卷 PDF 匯入題目：依原卷分題後接在現有題目後面，配分方式由老師選（預設照原卷）。
  const pdfImportFileRef = useRef<HTMLInputElement>(null);
  const [pdfImportBusy, setPdfImportBusy] = useState(false);
  const [pdfImportScoreMode, setPdfImportScoreMode] = useState<ImportedScoreMode>('original');
  const syncClientIdRef = useRef('');
  const lastReportedProgressRef = useRef<{ quizId: number; answeredCount: number; submitted: boolean } | null>(null);
  const submittedAttemptRef = useRef<string | null>(null);
  const latestAttemptSnapshotRef = useRef<{
    pdfId: string;
    quizId: number;
    sessionId: string;
    code: string | null;
    answers: Record<string, number[]>;
  } | null>(null);
  /** 交卷快照的代碼已經查過的場次（每場只查一次，見下方快照 effect）。 */
  const snapshotCodeLookupRef = useRef<string | null>(null);
  const previousActiveQuizIdRef = useRef<number | null>(null);
  // 連線狀態（docs/quiz-robustness-fixes.md #14、#15）：瀏覽器的 offline 事件或同步輪詢的網路錯誤都算斷線；
  // 恢復時 reconnectTick 加一，讓進度、草稿、交卷佇列立刻補送，不必等學生再改一次答案。
  const [networkDown, setNetworkDown] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const networkDownRef = useRef(networkDown);
  const [reconnectTick, setReconnectTick] = useState(0);
  const markNetwork = useCallback((up: boolean) => {
    if (up) {
      if (!networkDownRef.current) return;
      networkDownRef.current = false;
      setNetworkDown(false);
      lastReportedProgressRef.current = null;
      setReconnectTick((n) => n + 1);
    } else {
      if (networkDownRef.current) return;
      networkDownRef.current = true;
      setNetworkDown(true);
    }
  }, []);
  useEffect(() => {
    const onOnline = () => markNetwork(true);
    const onOffline = () => markNetwork(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [markNetwork]);
  // 目前場次的交卷上傳狀態：pending＝已交卷但還在佇列裡等網路。
  const [attemptUploadState, setAttemptUploadState] = useState<'idle' | 'sending' | 'pending' | 'saved'>('idle');
  // 問答題已上傳的照片數（題目 id → 張數）：交卷前檢查未作答、作答證明 PDF 都要用。
  // ref 給交卷的 callback 讀最新值，state 給確認框渲染。
  const [essayPhotoCounts, setEssayPhotoCounts] = useState<Record<string, number>>({});
  const essayPhotoCountsRef = useRef<Record<string, number>>({});
  const essayPhotosRef = useRef<Record<string, File[]>>({});
  // 最近一次產生的作答證明 PDF（已完成畫面可重新下載），或產生失敗的原因。
  const [answerReceipt, setAnswerReceipt] = useState<{ url: string; blob: Blob; filename: string; autoDownloaded: boolean } | { error: string } | null>(null);
  // 是否有資格取得 master（編輯權限）：owner 或 public_editable。null = detail 尚未載入。
  // 唯讀學生（false）加入同步要走 follower 的 share-join，否則 /sync/join 會回 403。
  const canBeMasterRef = useRef<boolean | null>(null);
  canBeMasterRef.current = detail ? Boolean(detail.is_owner || detail.visibility === 'public_editable') : null;

  useEffect(() => {
    if (!pdfId) return;
    let alive = true;
    void (async () => {
      try {
        const [nextDetail, nextQuizzes] = await Promise.all([fetchPdfDetail(pdfId), fetchQuizSets(pdfId)]);
        if (!alive) return;
        setDetail(nextDetail);
        setSavedQuizzes(nextQuizzes);
        if (nextQuizzes[0]) {
          setSelectedQuizId(nextQuizzes[0].id);
          setTitle(nextQuizzes[0].title);
          setPrompt(nextQuizzes[0].prompt);
          setQuestions(nextQuizzes[0].questions);
          setTimeLimitSeconds(nextQuizzes[0].time_limit_seconds ?? 0);
          setExamDurationMinutes(nextQuizzes[0].exam_duration_minutes ?? DEFAULT_EXAM_DURATION_MINUTES);
          setShuffleQuestions(nextQuizzes[0].shuffle_questions ?? false);
          setIsPublic(nextQuizzes[0].is_public ?? false);
          setRequireAccessCode(nextQuizzes[0].require_access_code ?? true);
          setRecordCamera(nextQuizzes[0].record_camera ?? true);
          setStrictProctor(nextQuizzes[0].strict_proctor ?? true);
        }
      } catch (err) {
        if (alive) setError(err instanceof ApiError ? err.message : t('quiz.loadFailed'));
      }
    })();
    return () => {
      alive = false;
    };
  }, [pdfId]);

  // 老師發布／新增測驗後，已開著的學生頁面不會自動更新。分頁重新取得焦點時重抓一次清單，
  // 讓剛被設為 public 的測驗不用手動重整就會出現。
  useEffect(() => {
    if (!pdfId) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void fetchQuizSets(pdfId).then(setSavedQuizzes).catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [pdfId]);

  const scoreSumExceeded = useMemo(() => scoreSumExceedingTotal(questions), [questions]);

  const canSave = useMemo(
    () =>
      Boolean(title.trim()) &&
      questions.length > 0 &&
      allQuestionsComplete(questions) &&
      scoreSumExceeded == null,
    [questions, scoreSumExceeded, title],
  );

  const activeQuiz = useMemo(
    () => savedQuizzes.find((quiz) => quiz.id === syncActiveQuizId) ?? null,
    [savedQuizzes, syncActiveQuizId],
  );

  // 老師開始的測驗若不在目前清單裡（唯讀學生先前看不到的非公開題，開始後才可見），重抓一次取得題目。
  const refetchedForQuizRef = useRef<number | null>(null);
  useEffect(() => {
    if (!pdfId || syncActiveQuizId == null) return;
    if (savedQuizzes.some((quiz) => quiz.id === syncActiveQuizId)) return;
    if (refetchedForQuizRef.current === syncActiveQuizId) return;
    refetchedForQuizRef.current = syncActiveQuizId;
    let cancelled = false;
    void fetchQuizSets(pdfId).then((qs) => { if (!cancelled) setSavedQuizzes(qs); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [pdfId, syncActiveQuizId, savedQuizzes]);

  const isFollowerTesting = syncRole === 'follower' && activeQuiz != null;

  // 作答鎖（docs/quiz-robustness-fixes.md #9）：學生進入作答（監考階段 testing）後，「上一頁」手勢或任何
  // 導覽都不能把測驗頁換掉。三層：(1) App 的路由固定渲染這一頁並把網址改回來，測驗頁不卸載，監考、
  // 錄影、作答都不中斷；(2) 放一筆守門歷史紀錄，按上一頁時補回去，盡量讓返回根本不發生；(3) 支援
  // Navigation API 的瀏覽器直接取消返回。交卷、鎖卷、公布答案、老師結束測驗時自動解除，老師端不套用。
  // 以場次鍵記下監考階段：換一場測驗時上一場殘留的 testing 不會讓鎖短暫誤啟動。
  const gateSessionKey = activeQuiz ? `${activeQuiz.id}:${syncQuizSessionId ?? ''}` : '';
  const [gatePhase, setGatePhase] = useState<{ key: string; phase: QuizProctorPhase } | null>(null);
  const handleGatePhaseChange = useCallback((phase: QuizProctorPhase) => {
    setGatePhase({ key: gateSessionKey, phase });
  }, [gateSessionKey]);
  const navLockActive = isFollowerTesting && !syncQuizShowAnswers
    && gatePhase?.key === gateSessionKey && gatePhase.phase === 'testing';
  const lockedPathRef = useRef('');
  lockedPathRef.current = `${location.pathname}${location.search}`;
  useEffect(() => {
    if (!navLockActive) return;
    setQuizNavigationLock({ path: lockedPathRef.current });
    const pushGuard = () => {
      try {
        // 沿用目前的 history.state（含 react-router 的 idx），路由不會把它當成一次換頁。
        window.history.pushState(window.history.state, '', window.location.href);
      } catch {
        /* 某些內嵌瀏覽器不允許：仍有路由層的保護 */
      }
    };
    pushGuard();
    const onPopState = () => pushGuard();
    window.addEventListener('popstate', onPopState);
    type NavigateEventLike = Event & { navigationType?: string; cancelable: boolean };
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    const onNavigate = (event: Event) => {
      const e = event as NavigateEventLike;
      if (e.navigationType === 'traverse' && e.cancelable) e.preventDefault();
    };
    navigation?.addEventListener('navigate', onNavigate);
    return () => {
      window.removeEventListener('popstate', onPopState);
      navigation?.removeEventListener('navigate', onNavigate);
      setQuizNavigationLock(null);
    };
  }, [navLockActive]);

  // 作答內容暫存到 localStorage（鍵 quizId:quizSessionId），切 App、鎖屏、重整、分頁被回收或重開連結後
  // 還原，不必整份重做。先還原再開始寫入，避免剛載入時的空白作答把暫存蓋掉。原本另有一套
  // quizAnswerDraft 存同樣的內容、清除時機不同（docs/quiz-robustness-fixes.md #17），已合併到這一套。
  const studentAnswersKey = isFollowerTesting && activeQuiz ? quizAnswersKey(activeQuiz.id, syncQuizSessionId) : null;
  const restoredAnswersKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!studentAnswersKey || restoredAnswersKeyRef.current === studentAnswersKey) return;
    restoredAnswersKeyRef.current = studentAnswersKey;
    const stored = readStoredQuizAnswers(studentAnswersKey);
    if (stored && Object.keys(stored).length > 0) {
      setStudentAnswers(stored);
      return;
    }
    // 本機沒有（換瀏覽器、清掉資料、從 LINE 重開）：從伺服器的作答草稿接回來（docs/quiz-robustness-fixes.md #16）。
    const clientId = syncClientIdRef.current;
    if (!pdfId || !activeQuiz || !syncQuizSessionId || !clientId) return;
    void fetchQuizDraft(pdfId, activeQuiz.id, clientId, syncQuizSessionId)
      .then((answers) => {
        if (!answers || isBlankAnswerSheet(answers)) return;
        setStudentAnswers((prev) => (isBlankAnswerSheet(prev) ? answers : prev));
      })
      .catch(() => undefined);
  }, [studentAnswersKey]);
  useEffect(() => {
    if (!studentAnswersKey || restoredAnswersKeyRef.current !== studentAnswersKey) return;
    writeStoredQuizAnswers(studentAnswersKey, studentAnswers);
  }, [studentAnswersKey, studentAnswers]);

  // 學生自己的進度回報一律附上使用者代碼：follower 是走 share-join 加入的，代碼沒有其他機會
  // 登記到同步 session，老師端「測驗中的學員」就只能顯示 Google 名稱。老師代學生按「允許重進」
  // 的那一筆不經此處（那是老師的瀏覽器，附上去會蓋掉學生的代碼）。
  // 這個作答頁打開的時刻，隨每次進度回報送出：學生離開後重新載入／關掉重開時，舊頁面留下的「尚未返回」
  // 由伺服器以這個時刻補上返回時間（舊頁面已經不在，不會自己補），老師端才不會一直顯示未返回。
  const pageLoadedAtRef = useRef(new Date().toISOString());
  // 進度回報依呼叫順序一筆一筆送：原本每筆都先 await 代碼查詢（兩個網路請求）再送，回應慢時亂序抵達，
  // 交卷前「答 3 題、未交卷」那筆晚到就把老師名單翻回作答中（60 人同時作答模擬）。代碼每頁只查一次
  //（handleSaveTakerCode 改代碼時重查）；前一筆最多等 8 秒，網路卡住時不會讓後面的回報一直排隊。
  const progressCodeRef = useRef<Promise<string> | null>(null);
  const progressChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const reportOwnProgress = useCallback(
    (targetPdfId: string, clientId: string, payload: Parameters<typeof submitSyncQuizProgress>[2]) => {
      const previous = progressChainRef.current;
      const run = async () => {
        await Promise.race([previous, new Promise((resolve) => window.setTimeout(resolve, 8_000))]);
        progressCodeRef.current ??= resolveConfiguredUserCode();
        const code = await progressCodeRef.current;
        return submitSyncQuizProgress(targetPdfId, clientId, { ...payload, user_code: code || undefined, page_loaded_at: pageLoadedAtRef.current });
      };
      const sent = run();
      progressChainRef.current = sent.catch(() => undefined);
      return sent;
    },
    [],
  );

  // 作答畫面顯示作答者身分（使用者代碼＋登入名稱），讓學生確認自己是以哪個代碼作答、老師
  // 從螢幕或錄影就能識別；沒有代碼時提醒去設定頁填，因為閱卷與報表都靠代碼認人。
  const [takerIdentity, setTakerIdentity] = useState<{ code: string; name: string } | null>(null);
  useEffect(() => {
    if (!isFollowerTesting) { setTakerIdentity(null); return; }
    let alive = true;
    void (async () => {
      const code = await resolveConfiguredUserCode();
      let name = '';
      try {
        const auth = await getAuthStatus();
        name = auth.user?.name || auth.user?.email || '';
      } catch { /* 未登入或舊後端：只顯示代碼 */ }
      if (alive) setTakerIdentity({ code, name });
    })();
    return () => { alive = false; };
  }, [isFollowerTesting]);
  const [extendBusy, setExtendBusy] = useState(false);
  const handleExtendExam = useCallback(async () => {
    if (!pdfId) return;
    setExtendBusy(true);
    try {
      const res = await extendQuizExam(pdfId, 30);
      setSyncQuizEndsAt(res.quiz_ends_at);
      setMessage(formatMessage('quiz.extendExamDone', { time: formatClockTime(res.quiz_ends_at) }));
    } catch (err) {
      setSyncError(err instanceof ApiError ? err.message : t('quiz.extendExamFailed'));
    } finally {
      setExtendBusy(false);
    }
  }, [pdfId, t, formatMessage]);
  const extendExamButton = (
    <button
      type="button"
      onClick={() => void handleExtendExam()}
      disabled={extendBusy}
      className="shrink-0 rounded border border-amber-400/60 bg-amber-500/15 px-2 py-1 text-xs text-amber-100 hover:bg-amber-500/25 disabled:opacity-50"
      title={t('quiz.extendExamTitle')}
    >
      {t('quiz.extendExam')}
    </button>
  );

  const handleVerifyAccessCode = useCallback(async (code: string) => {
    if (!pdfId) return;
    try {
      await verifyQuizAccessCode(pdfId, syncClientIdRef.current, code, takerIdentity?.code || undefined);
      setSyncQuizAccessVerified(true);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      throw new Error(t(status === 429 ? 'quiz.proctor.accessCodeRateLimited' : status === 409 ? 'quiz.proctor.accessCodeQuizEnded' : status === 403 ? 'quiz.proctor.accessCodeInvalid' : 'quiz.proctor.accessCodeFailed'));
    }
  }, [pdfId, takerIdentity, t]);

  const handleSaveTakerCode = useCallback(async (code: string) => {
    await saveUserCode(code);
    setTakerIdentity((prev) => (prev ? { ...prev, code } : prev));
    progressCodeRef.current = Promise.resolve(code);
    // 規則頁才輸入的代碼：交卷快照也要用這個（快照的代碼每場只查一次，可能查到的是空的）。
    if (latestAttemptSnapshotRef.current) latestAttemptSnapshotRef.current = { ...latestAttemptSnapshotRef.current, code: code || null };
  }, []);
  // 是否有編輯權限（老師/協作者）。唯讀學生只能複習：移除所有編輯/控制功能，只看題目/解答與自己的歷史。
  const canEditQuiz = Boolean(detail?.is_owner || detail?.visibility === 'public_editable');
  // 老師開考後（還沒公布答案）右側顯示考場畫面。
  const examPanelActive = syncRole === 'master' && canEditQuiz && activeQuiz != null && !syncQuizShowAnswers;
  const showStudentsPanel = syncRole === 'master' && syncActiveQuizId != null;

  // 測驗結束時面板會消失，放大狀態不能留到下一場。
  useEffect(() => {
    if (!showStudentsPanel) setStudentsExpanded(false);
  }, [showStudentsPanel]);

  // 「測驗中的學員」放大：優先用瀏覽器全螢幕；被拒絕時仍是鋪滿視窗的畫面，Esc 一樣能離開。
  useEffect(() => {
    if (!studentsExpanded) return undefined;
    void studentsPanelRef.current?.requestFullscreen?.().catch(() => undefined);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStudentsExpanded(false);
    };
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setStudentsExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [studentsExpanded]);
  const selectedQuiz = savedQuizzes.find((q) => q.id === selectedQuizId) ?? null;

  // 監考錄影：學生同意規則時開相機錄影，交卷/結束時上傳。
  const quizRecorder = useQuizRecorder({
    pdfId,
    quizId: activeQuiz?.id,
    sessionId: syncQuizSessionId,
    clientId: syncClientIdRef.current,
    resolveCode: async () => (await resolveConfiguredUserCode()) || null,
  });

  useEffect(() => {
    if (!activeQuiz || !activeQuiz.shuffle_questions) {
      setShuffledQuestionsForTaking(null);
      return;
    }
    setShuffledQuestionsForTaking(shuffleArray([...activeQuiz.questions]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeQuiz?.id, activeQuiz?.shuffle_questions]);

  // 監考記下的最新離開紀錄（見 handleQuizLeavesChange）；一般進度回報也一起帶上。
  const latestLeavesRef = useRef<{ sessionKey: string; leaves: SyncQuizLeave[]; seq: number } | null>(null);

  useEffect(() => {
    if (!pdfId || !isFollowerTesting || !activeQuiz) return;
    // 本次測驗對這位學生已結束（違規被鎖定或已完成離開）：仍回報，但一律以 submitted:true 回報。
    // 不回報的話，換了 client（關掉瀏覽器、從 LINE 重開連結）回來的學生不會出現在老師名單上，
    // 老師按不到「允許重新進入」（使用者回報，2026-10-20）；而以未答完重算 submitted:false 回報
    // 又會把 master 端翻回「作答中」，所以已結束就固定回報已完成。
    const ended = isQuizSessionEnded(`${activeQuiz.id}:${syncQuizSessionId ?? ''}`);
    const clientId = syncClientIdRef.current;
    if (!clientId) return;
    const totalQuestions = activeQuiz.questions.length;
    const answeredCount = countAnsweredQuestions(activeQuiz.questions, studentAnswers);
    const submitted = ended || (totalQuestions > 0 && answeredCount >= totalQuestions);
    const last = lastReportedProgressRef.current;
    if (last && last.quizId === activeQuiz.id && last.answeredCount === answeredCount && last.submitted === submitted) {
      return;
    }
    const timer = window.setTimeout(() => {
      lastReportedProgressRef.current = { quizId: activeQuiz.id, answeredCount, submitted };
      const latestLeaves = latestLeavesRef.current;
      void reportOwnProgress(pdfId, clientId, {
        quiz_id: activeQuiz.id,
        answered_count: answeredCount,
        total_questions: totalQuestions,
        submitted,
        ...(latestLeaves && latestLeaves.sessionKey === `${activeQuiz.id}:${syncQuizSessionId ?? ''}` && latestLeaves.leaves.length > 0
          ? { leaves: latestLeaves.leaves }
          : {}),
      }).catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [pdfId, isFollowerTesting, activeQuiz, studentAnswers, syncQuizSessionId, reconnectTick]);

  // 交卷用的快照：答案必須「同步」寫進去。原本先 await resolveConfiguredUserCode()（兩個網路請求）
  // 才寫入，每次改答案都開一個非同步更新，回應慢時會亂序完成，較舊的答案蓋掉較新的；交卷讀到的就是
  // 舊快照，伺服器收到的作答少了最後幾題（60 人同時作答模擬：60 份中 33 份缺 1～4 題，學生畫面卻全部
  // 答完）。代碼每場只查一次，查到後補進「目前的」快照，不會連帶把答案換回舊的。
  useEffect(() => {
    if (!pdfId || syncRole !== 'follower' || !activeQuiz || !syncQuizSessionId) return;
    const prev = latestAttemptSnapshotRef.current;
    const sameSession = prev?.quizId === activeQuiz.id && prev.sessionId === syncQuizSessionId;
    latestAttemptSnapshotRef.current = {
      pdfId,
      quizId: activeQuiz.id,
      sessionId: syncQuizSessionId,
      code: sameSession ? prev.code : null,
      answers: studentAnswers,
    };
    const sessionKey = `${activeQuiz.id}:${syncQuizSessionId}`;
    if (sameSession && snapshotCodeLookupRef.current === sessionKey) return;
    snapshotCodeLookupRef.current = sessionKey;
    const quizId = activeQuiz.id;
    const sessionId = syncQuizSessionId;
    void (async () => {
      const code = (await resolveConfiguredUserCode()) || null;
      const current = latestAttemptSnapshotRef.current;
      if (current?.quizId === quizId && current.sessionId === sessionId && current.code === null && code) {
        latestAttemptSnapshotRef.current = { ...current, code };
      }
    })();
  }, [pdfId, syncRole, activeQuiz, syncQuizSessionId, studentAnswers]);

  useEffect(() => {
    essayPhotoCountsRef.current = {};
    essayPhotosRef.current = {};
    setEssayPhotoCounts({});
  }, [activeQuiz?.id, syncQuizSessionId]);

  // 問答題相機失敗：立刻隨進度回報原因，老師名單上標「相機無法使用」，課堂上就能處理；
  // 之後照片上傳成功就回報 null 清掉。
  const cameraErrorReportedRef = useRef(false);
  const reportCameraErrorToTeacher = useCallback((reason: SyncCameraError | null) => {
    if (!pdfId || !activeQuiz) return;
    const clientId = syncClientIdRef.current;
    if (!clientId) return;
    const totalQuestions = activeQuiz.questions.length;
    const answeredCount = countAnsweredQuestions(activeQuiz.questions, studentAnswers);
    void reportOwnProgress(pdfId, clientId, {
      quiz_id: activeQuiz.id,
      answered_count: answeredCount,
      total_questions: totalQuestions,
      submitted: totalQuestions > 0 && answeredCount >= totalQuestions,
      camera_error: reason,
    }).catch(() => {});
  }, [activeQuiz, pdfId, studentAnswers, reportOwnProgress]);
  const handleEssayCameraError = useCallback((reason: SyncCameraError) => {
    cameraErrorReportedRef.current = true;
    reportCameraErrorToTeacher(reason);
  }, [reportCameraErrorToTeacher]);

  const handleEssayUploaded = useCallback((questionId: string, photos: File[]) => {
    if (cameraErrorReportedRef.current) {
      cameraErrorReportedRef.current = false;
      reportCameraErrorToTeacher(null);
    }
    essayPhotosRef.current = { ...essayPhotosRef.current, [questionId]: photos };
    setEssayPhotoCounts((prev) => {
      const next = { ...prev, [questionId]: photos.length };
      essayPhotoCountsRef.current = next;
      return next;
    });
  }, []);

  const answerReceiptUrlRef = useRef<string | null>(null);
  // iOS 儲存按鈕的結果：分享失敗後下一次改走下載；訊息顯示在按鈕下方，方便學生與老師判斷。
  const [receiptSaveNote, setReceiptSaveNote] = useState<{ preferShare: boolean; text: string | null }>({ preferShare: true, text: null });
  useEffect(() => () => {
    if (answerReceiptUrlRef.current) URL.revokeObjectURL(answerReceiptUrlRef.current);
  }, []);

  // 交卷後自動下載的作答證明 PDF（使用者要求，2026-10-07）：學生拿來當「已上傳」的證據。
  // attempt 為 null 代表上傳最後仍失敗——照樣產生，但 PDF 上標明「未確認」，讓學生有東西交給老師。
  const receiptContextRef = useRef<{ deckTitle: string | null; name: string | null }>({ deckTitle: null, name: null });
  receiptContextRef.current = { deckTitle: detail?.title ?? null, name: takerIdentity?.name || null };
  const downloadAnswerReceipt = useCallback(async (
    snapshot: { quizId: number; sessionId: string; code: string | null; answers: Record<string, number[]> },
    quiz: QuizSet,
    clientId: string,
    attempt: QuizAttempt | null,
  ) => {
    try {
      const generatedAt = new Date();
      const fingerprint = await receiptFingerprint({ quizId: quiz.id, sessionId: snapshot.sessionId, clientId, answers: snapshot.answers });
      const lines = buildReceiptLines(
        {
          quizTitle: quiz.title,
          deckTitle: receiptContextRef.current.deckTitle,
          code: snapshot.code,
          name: receiptContextRef.current.name,
          clientId,
          sessionId: snapshot.sessionId,
          questions: quiz.questions,
          answers: snapshot.answers,
          essayPhotoCounts: essayPhotoCountsRef.current,
          essayPhotos: essayPhotosRef.current,
          generatedAt,
          receipt: attempt ? { attemptId: attempt.id, submittedAt: attempt.submitted_at } : null,
          fingerprint,
        },
        (key, vars) => interpolateTemplate(t(key as Parameters<typeof t>[0]), vars ?? {}),
      );
      const blob = await renderReceiptPdf(lines, (page, total) => interpolateTemplate(t('quiz.receipt.page'), { page, total }));
      const filename = receiptFilename(quiz.title, snapshot.code, generatedAt);
      const url = URL.createObjectURL(blob);
      if (answerReceiptUrlRef.current) URL.revokeObjectURL(answerReceiptUrlRef.current);
      answerReceiptUrlRef.current = url;
      // iOS 不能自動下載（會把 PDF 開在目前分頁、蓋掉作答頁），改由學生按按鈕儲存。
      const autoDownloaded = canAutoDownload();
      setAnswerReceipt({ url, blob, filename, autoDownloaded });
      setReceiptSaveNote({ preferShare: true, text: null });
      if (autoDownloaded) void saveFileOnDevice(blob, url, filename);
    } catch (err) {
      setAnswerReceipt({ error: err instanceof Error ? err.message : String(err) });
    }
  }, [t]);

  // 交卷：這是學生作答唯一會留下紀錄的地方，失敗不能無聲。沒有學號時送 undefined（不是 null，
  // 後端 schema 兩者現在都收，但 JSON 裡乾脆不要有這個欄位）；失敗時提示學生並自動重試幾次，
  // 仍失敗就讓下一個觸發點（交卷、公布答案、結束測驗）再送一次。
  const submitFollowerAttempt = useCallback(() => {
    const snapshot = latestAttemptSnapshotRef.current;
    const clientId = syncClientIdRef.current;
    if (!snapshot || !clientId) return;
    // 一題都沒答就不要留紀錄。這些空白卷不是學生交的，是「被交的」：場次被重設或測驗被結束時
    // 每個還開著的頁面都會走到這裡，而重新進入的學生答案在記憶體裡已經沒了。多選題對「正確地
    // 沒有勾選」也給部分分，所以空白卷還會拿到分數，在成績單上看起來就像一次真的低分作答。
    if (isBlankAnswerSheet(snapshot.answers)) return;
    const key = `${snapshot.sessionId}:${clientId}`;
    if (submittedAttemptRef.current === key) return;
    submittedAttemptRef.current = key;
    const quiz = savedQuizzes.find((q) => q.id === snapshot.quizId);
    let score: number | undefined;
    if (quiz) {
      score = roundToTwoDecimals(calcAttemptScore(quiz.questions, snapshot.answers));
    }
    const payload = {
      client_id: clientId,
      session_id: snapshot.sessionId,
      code: snapshot.code ?? undefined,
      answers: snapshot.answers,
      score,
    };
    // 先放進交卷佇列（localStorage），送成功才移除：斷線、關分頁再開都還補送得到（#5、#6）。
    enqueuePendingAttempt({
      pdfId: snapshot.pdfId,
      quizId: snapshot.quizId,
      payload: { client_id: clientId, session_id: snapshot.sessionId, code: snapshot.code ?? null, answers: snapshot.answers },
    });
    const dequeue = () => removePendingAttempt(snapshot.pdfId, snapshot.quizId, snapshot.sessionId, clientId);
    setAttemptUploadState('sending');
    const attempt = (remaining: number) => {
      void submitQuizAttempt(snapshot.pdfId, snapshot.quizId, payload).then(
        (saved) => {
          dequeue();
          setAttemptUploadState('saved');
          setMessage(null);
          if (quiz) void downloadAnswerReceipt(snapshot, quiz, clientId, saved);
        },
        (err: unknown) => {
          // 伺服器說這位學生本場已經交過（另一個分頁或裝置）：不重試、不當成失敗，直接顯示已完成。
          if (err instanceof ApiError && err.code === 'QUIZ_ALREADY_SUBMITTED') {
            dequeue();
            setAttemptUploadState('saved');
            const sessionKey = `${snapshot.quizId}:${snapshot.sessionId}`;
            markQuizFinished(sessionKey);
            setFinishedSessionKey(sessionKey);
            setMessage(t('quiz.alreadySubmitted'));
            return;
          }
          if (remaining > 0) {
            window.setTimeout(() => attempt(remaining - 1), ATTEMPT_SUBMIT_RETRY_MS);
            return;
          }
          // 仍留在佇列：連線恢復、每 10 秒、或下次打開測驗頁都會補送（見 flushPendingAttempts）。
          submittedAttemptRef.current = null;
          setAttemptUploadState('pending');
          const detail = err instanceof ApiError ? err.message : '';
          setMessage(interpolateTemplate(t('quiz.attemptSubmitFailed'), { detail }));
          if (quiz) void downloadAnswerReceipt(snapshot, quiz, clientId, null);
        },
      );
    };
    attempt(ATTEMPT_SUBMIT_RETRIES);
  }, [savedQuizzes, t, downloadAnswerReceipt]);

  const reportFollowerSubmittedProgress = useCallback(() => {
    if (!pdfId || !activeQuiz) return;
    const clientId = syncClientIdRef.current;
    if (!clientId) return;
    const totalQuestions = activeQuiz.questions.length;
    const answeredCount = countAnsweredQuestions(activeQuiz.questions, studentAnswers);
    lastReportedProgressRef.current = { quizId: activeQuiz.id, answeredCount, submitted: true };
    void reportOwnProgress(pdfId, clientId, {
      quiz_id: activeQuiz.id,
      answered_count: answeredCount,
      total_questions: totalQuestions,
      submitted: true,
    }).catch(() => {
      lastReportedProgressRef.current = null;
    });
  }, [activeQuiz, pdfId, studentAnswers]);

  // 學生主動「完成作答並離開」：交卷後停留在「已完成」畫面（不跳回簡報頁）。標記本次 session
  // 已完成並記下該 sessionKey，QuizProctorGate 收到 finished 後切到已完成畫面、停止監控與錄影；
  // 之後老師若公布答案，仍會在同一頁顯示答案（見 gate 的 !active 分支）。
  const handleFinishQuiz = useCallback(() => {
    if (!pdfId || !activeQuiz) return;
    markQuizFinished(`${activeQuiz.id}:${syncQuizSessionId ?? ''}`);
    reportFollowerSubmittedProgress();
    submitFollowerAttempt();
    setFinishedSessionKey(`${activeQuiz.id}:${syncQuizSessionId ?? ''}`);
  }, [pdfId, activeQuiz, syncQuizSessionId, reportFollowerSubmittedProgress, submitFollowerAttempt]);

  // 伺服器說這位學生本場已交卷（docs/quiz-robustness-fixes.md #2、#3）：第二個分頁、清掉 localStorage、
  // 換瀏覽器的學生本機沒有完成旗標，原本會從規則畫面重新開始再考一次。改為直接顯示已完成。
  useEffect(() => {
    if (syncRole !== 'follower' || !activeQuiz || !syncQuizSessionId) return;
    if (!syncQuizAttemptSubmitted || syncQuizAllowReentry) return;
    const sessionKey = `${activeQuiz.id}:${syncQuizSessionId}`;
    if (!isQuizFinished(sessionKey)) markQuizFinished(sessionKey);
    setFinishedSessionKey((prev) => (prev === sessionKey ? prev : sessionKey));
  }, [syncRole, activeQuiz, syncQuizSessionId, syncQuizAttemptSubmitted, syncQuizAllowReentry]);

  // 作答草稿同步到伺服器（docs/quiz-robustness-fixes.md #16）：改答案後 1.5 秒送一次。沒交卷就斷線、
  // 關分頁、被鎖卷時，伺服器仍有最後一份草稿，測驗結束時自動提交。還原完成前不送，避免空白蓋掉。
  const lastUploadedDraftRef = useRef<{ key: string; answers: string } | null>(null);
  useEffect(() => {
    if (!pdfId || syncRole !== 'follower' || !activeQuiz || !syncQuizSessionId || !studentAnswersKey) return;
    if (restoredAnswersKeyRef.current !== studentAnswersKey) return;
    const sessionKey = `${activeQuiz.id}:${syncQuizSessionId}`;
    if (finishedSessionKey === sessionKey || isQuizSessionEnded(sessionKey)) return;
    const serialized = JSON.stringify(studentAnswers);
    const last = lastUploadedDraftRef.current;
    if (last?.key === sessionKey && last.answers === serialized) return;
    if (last?.key !== sessionKey && isBlankAnswerSheet(studentAnswers)) return;
    const quizId = activeQuiz.id;
    const sessionId = syncQuizSessionId;
    const answers = studentAnswers;
    const timer = window.setTimeout(() => {
      const clientId = syncClientIdRef.current;
      if (!clientId) return;
      void (async () => {
        const code = (await resolveConfiguredUserCode()) || null;
        try {
          await saveQuizDraft(pdfId, quizId, { client_id: clientId, session_id: sessionId, code, answers });
          lastUploadedDraftRef.current = { key: sessionKey, answers: serialized };
        } catch {
          // 斷線或場次剛結束：下一次改答案、或連線恢復時（reconnectTick）再送。已交卷（409）由狀態輪詢處理。
        }
      })();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [pdfId, syncRole, activeQuiz, syncQuizSessionId, studentAnswersKey, studentAnswers, finishedSessionKey, reconnectTick]);

  // 交卷佇列補送：打開頁面、連線恢復時，以及佇列不空時每 10 秒。永久性錯誤（已交過、測驗不存在、
  // 沒權限、格式錯）就移出佇列，其餘（網路、5xx）留著下次再送。
  const flushingPendingRef = useRef(false);
  const flushPendingAttempts = useCallback(async () => {
    if (!pdfId || flushingPendingRef.current) return;
    const pending = listPendingAttempts(pdfId);
    if (pending.length === 0) return;
    flushingPendingRef.current = true;
    try {
      for (const item of pending) {
        const { client_id: clientId, session_id: sessionId } = item.payload;
        const isCurrent = clientId === syncClientIdRef.current;
        try {
          await submitQuizAttempt(item.pdfId, item.quizId, { ...item.payload, code: item.payload.code ?? undefined });
          removePendingAttempt(item.pdfId, item.quizId, sessionId, clientId);
          if (isCurrent) { setAttemptUploadState('saved'); setMessage(null); }
          markNetwork(true);
        } catch (err) {
          if (err instanceof ApiError && (err.code === 'QUIZ_ALREADY_SUBMITTED' || [400, 403, 404].includes(err.status))) {
            removePendingAttempt(item.pdfId, item.quizId, sessionId, clientId);
            if (isCurrent) setAttemptUploadState('saved');
            continue;
          }
          break;
        }
      }
    } finally {
      flushingPendingRef.current = false;
    }
  }, [pdfId, markNetwork]);
  useEffect(() => {
    void flushPendingAttempts();
  }, [flushPendingAttempts, reconnectTick]);
  useEffect(() => {
    if (!pdfId) return;
    const timer = window.setInterval(() => {
      if (listPendingAttempts(pdfId).length > 0) void flushPendingAttempts();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [pdfId, flushPendingAttempts]);
  // 換場次或重開頁面：依佇列決定目前場次是不是「已交卷、等待上傳」。
  useEffect(() => {
    const clientId = syncClientIdRef.current;
    if (!pdfId || !activeQuiz || !syncQuizSessionId || !clientId) return;
    setAttemptUploadState(hasPendingAttempt(pdfId, activeQuiz.id, syncQuizSessionId, clientId) ? 'pending' : 'idle');
  }, [pdfId, activeQuiz, syncQuizSessionId]);

  // 監考記下的離開紀錄：立刻連同目前進度回報，老師端「測驗中的學員」即時看到離開次數與時間。
  // 後端以離開時間合併，所以每次送完整清單即可（重整後的新清單也不會洗掉先前的紀錄）。
  // 送失敗要重送：手機從背景切回來時網路常常還沒恢復，「已返回」那一次回報最容易失敗；原本失敗就丟掉，
  // 之後的進度回報又不帶離開紀錄，老師端就永遠顯示「尚未返回」（使用者回報，2026-11-15）。
  // 最新清單另記在 ref，一般的進度回報也一起帶上，當作第二道保險。
  const leavesRetryTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (leavesRetryTimerRef.current) window.clearTimeout(leavesRetryTimerRef.current); }, []);
  const handleQuizLeavesChange = useCallback((leaves: SyncQuizLeave[]) => {
    if (!pdfId || !activeQuiz) return;
    const sessionKey = `${activeQuiz.id}:${syncQuizSessionId ?? ''}`;
    if (isQuizSessionEnded(sessionKey)) return;
    const clientId = syncClientIdRef.current;
    if (!clientId) return;
    const seq = (latestLeavesRef.current?.seq ?? 0) + 1;
    latestLeavesRef.current = { sessionKey, leaves, seq };
    if (leavesRetryTimerRef.current) { window.clearTimeout(leavesRetryTimerRef.current); leavesRetryTimerRef.current = null; }
    const totalQuestions = activeQuiz.questions.length;
    const answeredCount = countAnsweredQuestions(activeQuiz.questions, studentAnswers);
    const quizId = activeQuiz.id;
    const send = (attempt: number) => {
      void reportOwnProgress(pdfId, clientId, {
        quiz_id: quizId,
        answered_count: answeredCount,
        total_questions: totalQuestions,
        submitted: totalQuestions > 0 && answeredCount >= totalQuestions,
        leaves,
      }).catch(() => {
        // 已有更新的清單（它會自己送）、場次已結束或重試太多次就停。
        if (latestLeavesRef.current?.seq !== seq || isQuizSessionEnded(sessionKey) || attempt >= 12) return;
        leavesRetryTimerRef.current = window.setTimeout(() => {
          leavesRetryTimerRef.current = null;
          send(attempt + 1);
        }, Math.min(2_000 * 2 ** attempt, 30_000));
      });
    };
    send(0);
  }, [activeQuiz, pdfId, studentAnswers, syncQuizSessionId, reportOwnProgress]);

  const handleForceSubmitQuiz = useCallback(() => {
    reportFollowerSubmittedProgress();
    submitFollowerAttempt();
  }, [reportFollowerSubmittedProgress, submitFollowerAttempt]);

  useEffect(() => {
    if (!activeQuiz || !syncQuizSessionId || !syncQuizAllowReentry) return;
    const sessionKey = `${activeQuiz.id}:${syncQuizSessionId}`;
    clearQuizProctorState(sessionKey);
    setFinishedSessionKey((prev) => (prev === sessionKey ? null : prev));
    submittedAttemptRef.current = null;
    const clientId = syncClientIdRef.current;
    if (!pdfId || !clientId) return;
    const totalQuestions = activeQuiz.questions.length;
    const answeredCount = countAnsweredQuestions(activeQuiz.questions, studentAnswers);
    lastReportedProgressRef.current = { quizId: activeQuiz.id, answeredCount, submitted: false };
    setSyncQuizAllowReentry(false);
    void reportOwnProgress(pdfId, clientId, {
      quiz_id: activeQuiz.id,
      answered_count: answeredCount,
      total_questions: totalQuestions,
      submitted: false,
      reentry_allowed: false,
    }).catch(() => {
      lastReportedProgressRef.current = null;
    });
  }, [activeQuiz, pdfId, studentAnswers, syncQuizSessionId, syncQuizAllowReentry]);

  useEffect(() => {
    if (syncRole !== 'follower' || !syncQuizShowAnswers) return;
    submitFollowerAttempt();
  }, [syncRole, syncQuizShowAnswers, submitFollowerAttempt]);

  useEffect(() => {
    if (!syncQuizShowAnswers || !activeQuiz || !pdfId) return;
    const scoreTable = normalizeQuestionScores(activeQuiz.questions);
    const wrongWithPage = activeQuiz.questions.filter(
      (q, idx) =>
        typeof q.page_number === 'number' &&
        calcQuestionScore(q, studentAnswers[q.id] ?? [], scoreTable[idx] ?? 0) === 0,
    );
    if (wrongWithPage.length === 0) return;
    addReviewItems(
      wrongWithPage.map((q) => ({
        pdfId,
        pdfTitle: detail?.title ?? '',
        pageNumber: q.page_number as number,
        questionText: q.question,
        addedAt: new Date().toISOString(),
      })),
    );
  }, [syncQuizShowAnswers, activeQuiz, pdfId, detail, studentAnswers]);

  useEffect(() => {
    if (quizCountdown === 0 && isFollowerTesting && !syncQuizShowAnswers) {
      submitFollowerAttempt();
    }
  }, [quizCountdown, isFollowerTesting, syncQuizShowAnswers, submitFollowerAttempt]);

  useEffect(() => {
    if (syncRole !== 'follower' || !activeQuiz || syncQuizShowAnswers) {
      setQuizCountdown(null);
      return;
    }
    const limit = activeQuiz.time_limit_seconds ?? 0;
    if (limit <= 0) {
      setQuizCountdown(null);
      return;
    }
    setQuizCountdown(limit);
    const interval = window.setInterval(() => {
      setQuizCountdown((prev) => {
        if (prev === null || prev <= 1) {
          window.clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [syncRole, activeQuiz, syncQuizShowAnswers]);

  useEffect(() => {
    const previous = previousActiveQuizIdRef.current;
    previousActiveQuizIdRef.current = syncActiveQuizId;
    if (syncRole === 'follower' && previous != null && syncActiveQuizId == null && pdfId) {
      submitFollowerAttempt();
      if (restoredAnswersKeyRef.current) clearStoredQuizAnswers(restoredAnswersKeyRef.current);
      navigate(`/play/${encodeURIComponent(pdfId)}?fullscreen=1`);
    }
  }, [syncRole, syncActiveQuizId, pdfId, navigate, submitFollowerAttempt]);

  useEffect(() => {
    if (!pdfId) return;
    const storageKey = `makeslide.sync.client.${pdfId}`;
    const roleKey = `makeslide.sync.role.${pdfId}`;
    const existing = window.sessionStorage.getItem(storageKey);
    const preferredRole = window.localStorage.getItem(roleKey) === 'master' ? 'master' : 'follower';
    const next = (existing && existing.trim()) || `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.sessionStorage.setItem(storageKey, next);
    syncClientIdRef.current = next;
    if (preferredRole === 'master') setSyncRole('master');
    let cancelled = false;
    let joinedOnce = false;

    const resolveRole = (incomingRole: 'master' | 'follower'): 'master' | 'follower' => {
      const localPreferred = window.localStorage.getItem(roleKey) === 'master';
      if (incomingRole === 'master' || localPreferred) return 'master';
      return 'follower';
    };

    const refresh = async () => {
      let clientId = syncClientIdRef.current.trim();
      const userCode = (await resolveConfiguredUserCode()) || undefined;
      if (!clientId) {
        clientId = `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        syncClientIdRef.current = clientId;
        window.sessionStorage.setItem(storageKey, clientId);
      }
      // 等 detail 載入後才知道能否當 master；唯讀學生（canMaster=false）走 follower 的
      // share-join，避免以 master 身分呼叫 /sync/join 而吃 403。
      const canMaster = canBeMasterRef.current;
      const doJoin = (cid: string) =>
        canMaster ? joinPlaybackSync(pdfId, cid, userCode) : joinSharedPlaybackSync(pdfId, cid, '');
      const applyJoined = (joined: Awaited<ReturnType<typeof joinPlaybackSync>>) => {
        joinedOnce = true;
        const nextRole = canMaster ? resolveRole(joined.role) : 'follower';
        setSyncRole(nextRole);
        window.localStorage.setItem(roleKey, nextRole);
        setSyncActiveQuizId(joined.active_quiz_id ?? null);
        setSyncQuizSessionId(joined.quiz_session_id ?? null);
        setSyncQuizEndsAt(joined.quiz_ends_at ?? null);
        setSyncQuizAccessRequired(Boolean(joined.quiz_access_required));
        setSyncQuizAccessVerified(Boolean(joined.quiz_access_verified));
        setSyncQuizShowAnswers(joined.quiz_show_answers ?? false);
        setSyncQuizAllowReentry(Boolean(joined.quiz_allow_reentry));
        setSyncQuizAttemptSubmitted(Boolean(joined.quiz_attempt_submitted));
        setSyncQuizProgress(joined.quiz_progress ?? []);
      };
      try {
        if (!joinedOnce) {
          if (canMaster === null) return; // detail 尚未載入，下一輪再決定角色
          try {
            const joined = await doJoin(clientId);
            if (cancelled) return;
            applyJoined(joined);
          } catch (err) {
            // 唯讀學生但老師尚未開啟直播同步：share-join 回 409，不是錯誤，靜待下一輪。
            if (!canMaster && err instanceof ApiError && err.status === 409) {
              if (!cancelled) { setSyncRole('follower'); setSyncError(null); }
              return;
            }
            if (err instanceof ApiError && err.status === 400) {
              const regenerated = `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
              syncClientIdRef.current = regenerated;
              window.sessionStorage.setItem(storageKey, regenerated);
              const joined = await doJoin(regenerated);
              if (cancelled) return;
              applyJoined(joined);
            } else {
              throw err;
            }
          }
        } else {
          const state = await fetchPlaybackSyncState(pdfId, clientId, userCode);
          if (cancelled) return;
          const nextRole = resolveRole(state.role);
          setSyncRole(nextRole);
          window.localStorage.setItem(roleKey, nextRole);
          setSyncActiveQuizId(state.active_quiz_id ?? null);
          setSyncQuizSessionId(state.quiz_session_id ?? null);
          setSyncQuizEndsAt(state.quiz_ends_at ?? null);
          setSyncQuizAccessRequired(Boolean(state.quiz_access_required));
          setSyncQuizAccessVerified(Boolean(state.quiz_access_verified));
          setSyncQuizShowAnswers(state.quiz_show_answers ?? false);
          setSyncQuizAllowReentry(Boolean(state.quiz_allow_reentry));
          setSyncQuizAttemptSubmitted(Boolean(state.quiz_attempt_submitted));
          setSyncQuizProgress(state.quiz_progress ?? []);
        }
        setSyncError(null);
        markNetwork(true);
      } catch (err) {
        if (!cancelled) setSyncError(err instanceof ApiError ? err.message : t('quiz.syncLoadFailed'));
        // fetch 本身失敗（不是伺服器回的錯誤）＝連不上伺服器。
        if (!cancelled && !(err instanceof ApiError)) markNetwork(false);
      }
    };

    void refresh();
    const timer = window.setInterval(refresh, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pdfId]);

  const updateQuestion = (idx: number, patch: Partial<QuizQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const updateOption = (qIdx: number, oIdx: number, text: string) => {
    setQuestions((prev) => prev.map((q, i) => {
      if (i !== qIdx) return q;
      return { ...q, options: q.options.map((o, j) => (j === oIdx ? { text } : o)) };
    }));
  };

  const toggleAnswer = (qIdx: number, oIdx: number) => {
    setQuestions((prev) => prev.map((q, i) => (
      i === qIdx ? { ...q, answer_indices: toggleAnswerIndex(q.answer_indices, oIdx, q.type === 'single') } : q
    )));
  };

  const toggleStudentAnswer = (question: QuizQuestion, optionIdx: number) => {
    setStudentAnswers((prev) => ({
      ...prev,
      [question.id]: toggleAnswerIndex(prev[question.id] ?? [], optionIdx, question.type === 'single'),
    }));
  };

  const handleResetStudentAnswers = useCallback(async () => {
    if (!pdfId || !activeQuiz) return;
    const clientId = syncClientIdRef.current;
    if (!clientId) return;
    const totalQuestions = activeQuiz.questions.length;
    setResetStudentAnswersBusy(true);
    setStudentAnswers({});
    // 本機暫存也清掉，否則重整後答案會從暫存回來（寫入 effect 接著會寫入空白作答）。
    if (studentAnswersKey) clearStoredQuizAnswers(studentAnswersKey);
    submittedAttemptRef.current = null;
    if (latestAttemptSnapshotRef.current?.quizId === activeQuiz.id) {
      latestAttemptSnapshotRef.current = {
        ...latestAttemptSnapshotRef.current,
        answers: {},
      };
    }
    lastReportedProgressRef.current = { quizId: activeQuiz.id, answeredCount: 0, submitted: false };
    try {
      await reportOwnProgress(pdfId, clientId, {
        quiz_id: activeQuiz.id,
        answered_count: 0,
        total_questions: totalQuestions,
        submitted: false,
      });
      setSyncError(null);
      setMessage(t('quiz.resetAnswersDone'));
    } catch (err) {
      lastReportedProgressRef.current = null;
      setSyncError(err instanceof ApiError ? err.message : t('quiz.resetAnswersFailed'));
    } finally {
      setResetStudentAnswersBusy(false);
    }
  }, [activeQuiz, pdfId, t]);

  const sendQuizSyncState = useCallback(
    async (quizId: number, showAnswers: boolean, resetSession = false) => {
      if (!pdfId || !syncClientIdRef.current) return;
      await updatePlaybackSyncState(pdfId, syncClientIdRef.current, {
        page_number: 1,
        is_playing: false,
        current_time: 0,
        quiz_mode: true,
        active_quiz_id: quizId,
        quiz_show_answers: showAnswers,
        // 「開始測驗」時強制後端重新產生 quiz_session_id，使本次成為全新一次測驗；
        // 「公布答案」沿用同一 session（不重置）。
        quiz_session_reset: resetSession,
      });
      setSyncActiveQuizId(quizId);
      setSyncQuizShowAnswers(showAnswers);
      setSyncQuizAllowReentry(false);
      setSyncError(null);
    },
    [pdfId],
  );

  const sendQuizEndState = useCallback(async () => {
    if (!pdfId || !syncClientIdRef.current) return;
    await updatePlaybackSyncState(pdfId, syncClientIdRef.current, {
      page_number: 1,
      is_playing: false,
      current_time: 0,
      quiz_mode: false,
      active_quiz_id: null,
      quiz_show_answers: false,
    });
    setSyncActiveQuizId(null);
    setSyncQuizSessionId(null);
    setSyncQuizEndsAt(null);
    setSyncQuizAccessRequired(false);
    setSyncQuizShowAnswers(false);
    setSyncQuizAllowReentry(false);
    setSyncError(null);
  }, [pdfId]);

  const handleAllowQuizReentry = useCallback(
    async (progress: SyncQuizProgress) => {
      if (syncRole !== 'master') {
        setSyncError(t('quiz.masterOnlyAllowReentry'));
        return;
      }
      if (!pdfId) return;
      try {
        await submitSyncQuizProgress(pdfId, progress.client_id, {
          quiz_id: progress.quiz_id,
          answered_count: progress.answered_count,
          total_questions: progress.total_questions,
          submitted: false,
          reentry_allowed: true,
        });
        setSyncQuizProgress((prev) => prev.map((p) => (
          p.client_id === progress.client_id ? { ...p, submitted: false, reentry_allowed: true } : p
        )));
        setSyncError(null);
        setMessage(t('quiz.allowReentryDone'));
      } catch (err) {
        setSyncError(err instanceof ApiError ? err.message : t('quiz.allowReentryFailed'));
      }
    },
    [pdfId, syncRole, t],
  );

  const handleStartQuiz = useCallback(
    async (quizId: number) => {
      if (syncRole !== 'master') {
        setSyncError(t('quiz.masterOnlyStart'));
        return;
      }
      try {
        await sendQuizSyncState(quizId, false, true);
        setMessage(t('quiz.startDone'));
      } catch (err) {
        setSyncError(err instanceof ApiError ? err.message : t('quiz.startFailed'));
      }
    },
    [sendQuizSyncState, syncRole, t],
  );

  const handleShowAnswers = useCallback(
    async (quizId: number) => {
      if (syncRole !== 'master') {
        setSyncError(t('quiz.masterOnlyShowAnswers'));
        return;
      }
      try {
        await sendQuizSyncState(quizId, true);
        setMessage(t('quiz.showAnswersDone'));
      } catch (err) {
        setSyncError(err instanceof ApiError ? err.message : t('quiz.showAnswersFailed'));
      }
    },
    [sendQuizSyncState, syncRole, t],
  );

  const handleEndQuiz = useCallback(
    async () => {
      if (syncRole !== 'master') {
        setSyncError(t('quiz.masterOnlyEnd'));
        return;
      }
      try {
        await sendQuizEndState();
        setMessage(t('quiz.endDone'));
      } catch (err) {
        setSyncError(err instanceof ApiError ? err.message : t('quiz.endFailed'));
      }
    },
    [sendQuizEndState, syncRole, t],
  );

  // 打開「答案與解析」時才抓作答紀錄（平常編輯題目不需要）。換測驗就重抓並回到最近一場。
  useEffect(() => {
    if (!showEditorAnswers || !pdfId || selectedQuizId == null) {
      setAnalysisSessions([]);
      setAnalysisError(null);
      return;
    }
    let alive = true;
    setAnalysisBusy(true);
    setAnalysisError(null);
    void fetchQuizAttempts(pdfId, selectedQuizId).then(
      (resp) => {
        if (!alive) return;
        const sessions = withoutEssayOnlyAttempts(resp.sessions);
        setAnalysisSessions(sessions);
        setAnalysisSessionId(sessions[0]?.session_id ?? null);
        setAnalysisBusy(false);
      },
      (err: unknown) => {
        if (!alive) return;
        setAnalysisError(err instanceof ApiError ? err.message : t('quiz.historyLoadFailed'));
        setAnalysisBusy(false);
      },
    );
    return () => { alive = false; };
  }, [showEditorAnswers, pdfId, selectedQuizId, t]);

  // 被分析的作答與每題統計。題目取編輯中的版本，所以改完題目馬上就看得到對應的統計。
  const analyzedAttempts = useMemo(
    () => attemptsForAnalysis(analysisSessions, analysisSessionId),
    [analysisSessions, analysisSessionId],
  );
  const analysisStats = useMemo(() => analyzeQuiz(questions, analyzedAttempts), [questions, analyzedAttempts]);
  const hasAnalysis = analyzedAttempts.length > 0;

  const loadQuizHistory = useCallback(
    async (quizId: number) => {
      if (!pdfId) return;
      setHistoryQuizId(quizId);
      setViewingAttemptId(null);
      setHistoryBusy(true);
      setHistoryError(null);
      try {
        const resp = await fetchQuizAttempts(pdfId, quizId);
        setHistorySessions(resp.sessions);
      } catch (err) {
        setHistoryError(err instanceof ApiError ? err.message : t('quiz.historyLoadFailed'));
      } finally {
        setHistoryBusy(false);
      }
    },
    [pdfId, t],
  );

  // 合併課後輔導：後端把每位作答學生「此刻」的輔導答題數與能力落點寫進作答列，這裡只負責
  // 觸發、回報結果，並重新載入記錄讓每一列顯示出來。
  const handleMergeTutor = useCallback(async () => {
    if (!pdfId || historyQuizId == null) return;
    setMergeTutorBusy(true);
    setMergeTutorMessage(null);
    try {
      const result = await mergeTutorIntoQuiz(pdfId, historyQuizId);
      const parts = [formatMessage('quiz.mergeTutorDone', { merged: result.attempts_merged, withTutor: result.attempts_with_tutor })];
      if (result.attempts_anonymous > 0) parts.push(formatMessage('quiz.mergeTutorAnonymous', { count: result.attempts_anonymous }));
      if (result.tutor_only_learners > 0) parts.push(formatMessage('quiz.mergeTutorTutorOnly', { count: result.tutor_only_learners }));
      setMergeTutorMessage({ ok: true, text: parts.join(' ') });
      await loadQuizHistory(historyQuizId);
    } catch (err) {
      setMergeTutorMessage({ ok: false, text: err instanceof ApiError ? err.message : t('quiz.mergeTutorFailed') });
    } finally {
      setMergeTutorBusy(false);
    }
  }, [pdfId, historyQuizId, formatMessage, loadQuizHistory, t]);

  const loadQuizRecordings = useCallback(
    async (quizId: number) => {
      if (!pdfId) return;
      setRecordingsQuizId(quizId);
      setRecordingsBusy(true);
      setRecordingsError(null);
      try {
        setRecordings(await fetchQuizRecordings(pdfId, quizId));
      } catch (err) {
        setRecordingsError(err instanceof ApiError ? err.message : t('quiz.recordings.loadFailed'));
      } finally {
        setRecordingsBusy(false);
      }
    },
    [pdfId, t],
  );

  const handleDownloadPaper = async (quizId: number, variant: 'paper' | 'answers') => {
    if (!pdfId) return;
    setPaperBusy({ quizId, variant });
    setPaperError(null);
    try {
      const { blob, filename } = await downloadQuizPaperPdf(pdfId, quizId, variant, language);
      downloadBlob(blob, filename);
    } catch (err) {
      setPaperError(formatMessage('quiz.paper.failed', { detail: err instanceof Error ? err.message : String(err) }));
    } finally {
      setPaperBusy(null);
    }
  };

  const handleAiGenerateQuestion = async () => {
    if (!pdfId) return;
    setAiQuizBusy(true);
    setError(null);
    try {
      const result = await generateAiQuizQuestion(pdfId, aiQuizPageNumber);
      const newQuestion: QuizQuestion = {
        id: `q${Date.now()}`,
        type: 'single',
        question: result.question,
        options: result.options.map((text: string) => ({ text })),
        answer_indices: [result.correct_index],
        explanation: result.explanation,
        score: null,
      };
      setQuestions((prev) => [...prev, newQuestion]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.aiGenerateFailed'));
    } finally {
      setAiQuizBusy(false);
    }
  };

  const openAiEdit = (questionId: string | null) => {
    setAiEditQuestionId(questionId);
    setAiEditPrompt('');
    setAiEditFailed(false);
    setAiEditUndo(null);
  };

  const handleAiEditQuestion = async () => {
    const target = questions.find((q) => q.id === aiEditQuestionId);
    if (!pdfId || !target || !aiEditPrompt.trim()) return;
    setAiEditBusy(true);
    setAiEditFailed(false);
    const startedInQuiz = selectedQuizId;
    aiEditQuizRef.current = startedInQuiz;
    try {
      const edited = await editQuizQuestion(pdfId, aiEditPrompt, target);
      // 等待期間換了測驗時不能套用：每份測驗的題目 id 都是 q1、q2…，會蓋到別份的題目。
      if (aiEditQuizRef.current !== startedInQuiz) return;
      // 以 id 套用，等待期間調整順序或刪掉別題都不會改錯題。
      setQuestions((prev) => prev.map((q) => (q.id === target.id ? edited : q)));
      setAiEditUndo(target);
      setAiEditPrompt('');
    } catch {
      setAiEditFailed(true);
    } finally {
      setAiEditBusy(false);
    }
  };

  const undoAiEdit = () => {
    if (!aiEditUndo) return;
    setQuestions((prev) => prev.map((q) => (q.id === aiEditUndo.id ? aiEditUndo : q)));
    setAiEditUndo(null);
  };

  useEffect(() => {
    aiEditQuizRef.current = selectedQuizId;
    openAiEdit(null);
  }, [selectedQuizId]);

  const handleGenerate = async () => {
    if (!pdfId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const generated = await generateQuizSet(pdfId, prompt, questions.filter((q) => q.question.trim()));
      setTitle(generated.title);
      setQuestions(generated.questions);
      setMessage(t('quiz.generateDone'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.generateFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handlePdfImport = async (file: File) => {
    if (!pdfId) return;
    setPdfImportBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await importQuizFromPdf(pdfId, file);
      const merged = appendImportedQuestions(questions, applyImportedScoreMode(result.questions, pdfImportScoreMode));
      setQuestions(merged);
      if (!title.trim() || title === t('quiz.defaultTitle')) setTitle(result.title);
      const aiAnswered = new Set(result.ai_answered_ids);
      const aiNumbers = merged.flatMap((q, idx) => (aiAnswered.has(q.id) ? [idx + 1] : []));
      const notes = [formatMessage('quiz.importPdfDone', { n: result.questions.length, pages: result.page_count })];
      if (aiNumbers.length > 0) notes.push(formatMessage('quiz.importPdfAiAnswered', { numbers: aiNumbers.join('、') }));
      const unscored = pdfImportScoreMode === 'original' ? unscoredImportedNumbers(merged, result.questions.map((q) => q.id)) : [];
      if (unscored.length > 0) notes.push(formatMessage('quiz.importPdfUnscored', { numbers: unscored.join('、') }));
      if (result.truncated) notes.push(t('quiz.importPdfTruncated'));
      if (merged.length > 50) notes.push(formatMessage('quiz.importPdfTooMany', { n: merged.length }));
      setMessage(notes.join(' '));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.importPdfFailed'));
    } finally {
      setPdfImportBusy(false);
    }
  };

  const handleSave = async () => {
    if (!pdfId || !canSave) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveQuizSet(pdfId, { title, prompt, questions, quizId: selectedQuizId, time_limit_seconds: timeLimitSeconds, exam_duration_minutes: examDurationMinutes, shuffle_questions: shuffleQuestions, is_public: isPublic, require_access_code: requireAccessCode, record_camera: recordCamera, strict_proctor: strictProctor });
      setSelectedQuizId(saved.id);
      setSavedQuizzes((prev) => [saved, ...prev.filter((q) => q.id !== saved.id)]);
      setMessage(t('quiz.saveDone'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteQuiz = useCallback(
    async (quiz: QuizSet) => {
      if (!pdfId) return;
      const ok = window.confirm(formatMessage('quiz.confirmDelete', { title: quiz.title }));
      if (!ok) return;
      setDeletingQuizId(quiz.id);
      setError(null);
      try {
        await deleteQuizSet(pdfId, quiz.id);
        setSavedQuizzes((prev) => prev.filter((q) => q.id !== quiz.id));
        if (selectedQuizId === quiz.id) {
          setSelectedQuizId(null);
          setTitle(t('quiz.defaultTitle'));
          setQuestions([emptyQuestion(0)]);
        }
        setMessage(t('quiz.deleteDone'));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : t('quiz.deleteFailed'));
      } finally {
        setDeletingQuizId(null);
      }
    },
    [pdfId, selectedQuizId, t, formatMessage],
  );

  useEffect(() => {
    let cancelled = false;
    void fetchPdfs().then((list) => { if (!cancelled) setAllPdfs(list); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const handleCopyQuizTo = useCallback(async (quiz: QuizSet, targetId: string) => {
    if (!pdfId || copyingQuizId != null) return;
    setCopyingQuizId(quiz.id);
    try {
      await copyQuizSetTo(pdfId, quiz.id, targetId);
      setMessage(t('quiz.copyDone'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.copyFailed'));
    } finally {
      setCopyingQuizId(null);
    }
  }, [pdfId, copyingQuizId, t]);

  // 作答證明 PDF 的狀態：已下載（可再下載一次，自動下載被瀏覽器擋掉時用）、iOS 待學生按鈕儲存，或產生失敗。
  const renderAnswerReceiptStatus = () => {
    if (!answerReceipt) return null;
    if ('error' in answerReceipt) {
      return <p className="text-sm text-rose-300">{formatMessage('quiz.receipt.failed', { detail: answerReceipt.error })}</p>;
    }
    const { url, blob, filename, autoDownloaded } = answerReceipt;
    return (
      <div className={`flex flex-col items-center gap-2 ${autoDownloaded ? '' : 'rounded-lg border border-amber-400/60 bg-amber-500/10 p-3'}`}>
        <p className={`max-w-md break-all ${autoDownloaded ? 'text-xs text-emerald-100/80' : 'text-sm font-semibold text-amber-100'}`}>
          {autoDownloaded
            ? formatMessage('quiz.receipt.downloaded', { file: filename })
            : formatMessage('quiz.receipt.tapToSave', { file: filename })}
        </p>
        <button
          type="button"
          onClick={() => {
            void saveFileOnDevice(blob, url, filename, receiptSaveNote.preferShare).then((result) => {
              if (result.kind === 'shareFailed') {
                setReceiptSaveNote({ preferShare: false, text: formatMessage('quiz.receipt.shareFailedRetry', { error: result.error }) });
              } else if (result.kind === 'downloaded' && !autoDownloaded) {
                setReceiptSaveNote((prev) => ({ ...prev, text: t('quiz.receipt.iosDownloadedHint') }));
              }
            });
          }}
          className={`rounded-md border px-4 py-2 text-sm font-semibold ${autoDownloaded ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-50 hover:bg-emerald-500/30' : 'border-amber-400/70 bg-amber-500/30 px-6 py-3 text-base text-amber-50 hover:bg-amber-500/40'}`}
        >
          📄 {autoDownloaded ? t('quiz.receipt.download') : t('quiz.receipt.save')}
        </button>
        {receiptSaveNote.text ? <p className="max-w-md break-all text-xs text-amber-100/90">{receiptSaveNote.text}</p> : null}
      </div>
    );
  };

  const renderQuizTakingView = (quiz: QuizSet) => {
    const effectiveQuestions = shuffledQuestionsForTaking ?? quiz.questions;
    return (
    <div className="rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 p-4">
      {/* 監考錄影指示：作答期間常駐右下角，做成小小的「錄影中」圖示（外圈環＋置中脈動紅點），
          避免擋到題目；hover 顯示「錄影中」文字。video 隱藏但保留 ref 供錄影使用。
          僅在本測驗開啟錄影時顯示。 */}
      {!syncQuizShowAnswers && quiz.record_camera !== false ? (
        <div
          className="fixed bottom-3 right-3 z-[210] flex h-8 w-8 items-center justify-center rounded-full border-2 border-rose-500/80 bg-black/80 shadow-lg"
          title={t('quiz.proctor.recordingBadge')}
        >
          <span className="h-3 w-3 animate-pulse rounded-full bg-rose-500" />
          <video ref={quizRecorder.videoRef} muted playsInline className="hidden" />
        </div>
      ) : null}
      {syncQuizShowAnswers ? (() => {
        const score = roundToTwoDecimals(calcAttemptScore(effectiveQuestions, studentAnswers));
        const max = maxAttemptScore(effectiveQuestions);
        const fullMark = roundToTwoDecimals(quizFullMark(effectiveQuestions));
        return (
          <div className="mb-3 flex items-center justify-between gap-2 rounded border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
            <span>{formatMessage('quiz.totalScore', { score, total: fullMark })}</span>
            <button
              type="button"
              onClick={async () => {
                const text = formatMessage('quiz.shareText', { title: quiz.title, score, max });
                if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                  try {
                    await navigator.share({ title: t('quiz.shareScore'), text });
                    return;
                  } catch {
                    // user cancelled or share unsupported — fall through to clipboard
                  }
                }
                const result = await copyTextToClipboard(text);
                setMessage(result.ok ? t('quiz.copyDone') : t('quiz.copyFailed'));
              }}
              className="shrink-0 rounded border border-amber-400/50 bg-amber-500/20 px-2 py-1 text-xs text-amber-50 hover:bg-amber-500/30"
            >
              {t('quiz.shareScore')}
            </button>
          </div>
        );
      })() : null}
      {quizCountdown !== null && !syncQuizShowAnswers ? (
        <div className={`mb-3 flex items-center gap-2 rounded border px-3 py-2 text-sm font-mono ${quizCountdown <= 10 ? 'border-rose-500/60 bg-rose-500/20 text-rose-200' : 'border-amber-400/40 bg-amber-500/10 text-amber-100'}`}>
          {t('quiz.countdownPrefix') ? <span>{t('quiz.countdownPrefix')}</span> : null}
          <span className="tabular-nums">{formatMmSs(quizCountdown)}</span>
          <span>{t('quiz.countdownSuffix')}</span>
        </div>
      ) : null}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-fuchsia-50">{formatMessage('quiz.inProgressTitle', { title: quiz.title })}</h2>
          {takerIdentity ? (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span className={`rounded border px-2 py-0.5 font-mono ${takerIdentity.code ? 'border-fuchsia-400/50 bg-fuchsia-500/20 text-fuchsia-50' : 'border-amber-400/50 bg-amber-500/15 text-amber-100'}`}>
                {takerIdentity.code
                  ? formatMessage('quiz.takerCode', { code: takerIdentity.code })
                  : t('quiz.takerCodeMissing')}
              </span>
              {takerIdentity.name ? <span className="text-fuchsia-100/80">{formatMessage('quiz.takerName', { name: takerIdentity.name })}</span> : null}
              {!takerIdentity.code ? <span className="text-xs text-amber-200/80">{t('quiz.takerCodeMissingHint')}</span> : null}
            </p>
          ) : null}
          <p className="mt-1 text-sm text-fuchsia-100/80">
            {syncQuizShowAnswers ? t('quiz.answersVisibleHint') : t('quiz.answerBeforeEndHint')}
          </p>
          {syncQuizEndsAt && !syncQuizShowAnswers ? (
            <p className="mt-1 text-sm text-fuchsia-100/80">{formatMessage('quiz.examEndsAt', { time: formatClockTime(syncQuizEndsAt) })}</p>
          ) : null}
          {syncError ? <p className="mt-2 text-xs text-rose-300">{syncError}</p> : null}
        </div>
        <button
          type="button"
          onClick={() => void handleResetStudentAnswers()}
          disabled={resetStudentAnswersBusy}
          className="shrink-0 rounded-md border border-cyan-400/50 bg-cyan-500/15 px-3 py-1.5 text-sm text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50"
          title={t('quiz.resetAnswersHint')}
        >
          {resetStudentAnswersBusy ? t('quiz.resetAnswersBusy') : t('quiz.resetAnswers')}
        </button>
      </div>
      <div className="space-y-4">
        {quiz.questions.map((q, qIdx) => {
          const selected = studentAnswers[q.id] ?? [];
          const scoreTable = normalizeQuestionScores(quiz.questions);
          const qScore = scoreTable[qIdx] ?? 0;
          const earned = calcQuestionScore(q, selected, qScore);
          return (
            <div key={q.id} className="rounded-lg border border-slate-700 bg-slate-950/70 p-4">
              <h3 className="text-sm font-medium text-slate-400">
                {formatMessage('quiz.questionScoreHeading', { index: qIdx + 1, score: roundToTwoDecimals(qScore) })}
              </h3>
              <MarkdownMath content={q.question} className="mt-1 font-medium text-slate-100" />
              {q.type === 'essay' ? (
                <EssayAnswerUploader
                  pdfId={pdfId}
                  quizId={quiz.id}
                  questionId={q.id}
                  clientId={syncClientIdRef.current}
                  sessionId={syncQuizSessionId}
                  resolveCode={async () => (await resolveConfiguredUserCode()) || null}
                  disabled={syncQuizShowAnswers}
                  onUploaded={(photos) => handleEssayUploaded(q.id, photos)}
                  onCameraError={handleEssayCameraError}
                />
              ) : (
                <div className="mt-3 space-y-2">
                  {q.options.map((option, oIdx) => {
                    const isCorrect = q.answer_indices.includes(oIdx);
                    const isSelected = selected.includes(oIdx);
                    return (
                      <label key={oIdx} className={`flex items-start gap-2 rounded border px-3 py-2 ${syncQuizShowAnswers && isCorrect ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-100' : 'border-slate-700 bg-slate-900 text-slate-100'}`}>
                        <input
                          type={q.type === 'single' ? 'radio' : 'checkbox'}
                          checked={isSelected}
                          onChange={() => toggleStudentAnswer(q, oIdx)}
                          disabled={syncQuizShowAnswers}
                          className="mt-0.5 shrink-0"
                        />
                        <MarkdownMath content={option.text} className="min-w-0 flex-1 break-words" />
                        {syncQuizShowAnswers && isCorrect ? <span className="ml-auto shrink-0 text-xs text-emerald-300">{t('quiz.correctAnswer')}</span> : null}
                      </label>
                    );
                  })}
                </div>
              )}
              {syncQuizShowAnswers && q.type !== 'essay' ? (
                <p className={`mt-2 text-xs ${earned > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {formatMessage('quiz.questionEarnedScore', { earned: roundToTwoDecimals(earned), total: roundToTwoDecimals(qScore) })}
                </p>
              ) : null}
              {syncQuizShowAnswers && q.type !== 'essay' ? (
                <div className="mt-3 rounded bg-slate-900 px-3 py-2 text-sm text-slate-200">
                  <span className="text-slate-400">{t('quiz.explanationLabel')}</span>
                  <MarkdownMath content={q.explanation || t('quiz.noExplanation')} className="mt-0.5" />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {!syncQuizShowAnswers ? (
        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={() => setFinishConfirmOpen(true)}
            className="rounded-md border border-emerald-500/60 bg-emerald-500/20 px-5 py-2.5 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/30"
          >
            {t('quiz.finishQuiz')}
          </button>
        </div>
      ) : null}
      {!syncQuizShowAnswers && finishConfirmOpen ? (() => {
        // 交卷前提醒未作答的題目：列出題號，按鈕改成「回去作答」與「確認，仍要交卷」。
        const unanswered = findUnansweredQuestionNumbers(quiz.questions, studentAnswers, essayPhotoCounts);
        const hasUnanswered = unanswered.length > 0;
        return (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-md rounded-xl border bg-slate-900 p-6 text-center shadow-2xl ${hasUnanswered ? 'border-amber-400/70' : 'border-emerald-400/60'}`}>
            <div className="mb-2 text-4xl">{hasUnanswered ? '⚠️' : '✅'}</div>
            <h2 className={`mb-2 text-lg font-bold ${hasUnanswered ? 'text-amber-100' : 'text-emerald-100'}`}>
              {hasUnanswered ? t('quiz.finishQuizUnansweredTitle') : t('quiz.finishQuizConfirmTitle')}
            </h2>
            <p className={`mb-3 text-sm ${hasUnanswered ? 'text-amber-100/90' : 'text-emerald-100/90'}`}>
              {hasUnanswered
                ? formatMessage('quiz.finishQuizUnansweredBody', { list: unanswered.join('、'), count: unanswered.length })
                : t('quiz.finishQuizConfirmBody')}
            </p>
            <p className="mb-5 text-xs text-slate-400">{t(canAutoDownload() ? 'quiz.finishQuizReceiptHint' : 'quiz.finishQuizReceiptHintTap')}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setFinishConfirmOpen(false)}
                className={`flex-1 rounded-md border px-4 py-2.5 text-sm ${hasUnanswered ? 'border-amber-400/60 bg-amber-500/20 font-semibold text-amber-50 hover:bg-amber-500/30' : 'border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700'}`}
              >
                {hasUnanswered ? t('quiz.finishQuizBackToAnswer') : t('quiz.finishQuizCancel')}
              </button>
              <button
                type="button"
                onClick={() => { setFinishConfirmOpen(false); handleFinishQuiz(); }}
                className="flex-1 rounded-md border border-emerald-500/60 bg-emerald-500/25 px-4 py-2.5 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/35"
              >
                {hasUnanswered ? t('quiz.finishQuizSubmitAnyway') : t('quiz.finishQuizConfirm')}
              </button>
            </div>
          </div>
        </div>
        );
      })() : null}
      {syncQuizShowAnswers ? (() => {
        const scoreTable = normalizeQuestionScores(quiz.questions);
        const wrongQuestions = quiz.questions.filter((q, idx) => {
          const selected = studentAnswers[q.id] ?? [];
          return calcQuestionScore(q, selected, scoreTable[idx] ?? 0) === 0;
        });
        if (wrongQuestions.length === 0) return null;
        return (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4">
            <h3 className="mb-1 text-sm font-semibold text-rose-200">{t('quiz.reviewSection')}</h3>
            <p className="mb-3 text-xs text-rose-100/70">{t('quiz.reviewHint')}</p>
            <ul className="space-y-2">
              {wrongQuestions.map((q) => (
                <li key={q.id} className="flex items-start justify-between gap-3 rounded border border-rose-500/20 bg-slate-950/50 px-3 py-2">
                  <MarkdownMath content={q.question} className="min-w-0 flex-1 text-xs text-slate-200 line-clamp-2" />
                  <a
                    href={pdfId ? `/play/${encodeURIComponent(pdfId)}${typeof q.page_number === 'number' ? `?page=${q.page_number}` : ''}` : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-xs text-rose-200 hover:bg-rose-500/25"
                  >
                    {typeof q.page_number === 'number'
                      ? formatMessage('quiz.reviewPage', { n: q.page_number })
                      : t('quiz.reviewNoPage')}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })() : null}
    </div>
  );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* 交卷後監考錄影上傳中：固定在頂端顯示進度與「請勿關閉此頁面」（不論停在完成、鎖卷或已結束的畫面）。 */}
      <RecordingUploadBanner status={quizRecorder.status} error={quizRecorder.error} uploadProgress={quizRecorder.uploadProgress} retryAt={quizRecorder.retryAt} />
      <header className="border-b border-slate-800 bg-slate-900/80 px-4 py-3">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div>
            <Link to={pdfId ? `/play/${pdfId}` : '/'} className="text-sm text-cyan-300 hover:text-cyan-200">← {t('quiz.backToPlay')}</Link>
            <h1 className="mt-1 text-xl font-semibold">{t('quiz.pageTitle')}</h1>
            <p className="text-xs text-slate-400">{detail?.title ?? t('quiz.loadingPresentation')}</p>
          </div>
          {syncRole === 'master' ? (
            <button type="button" onClick={() => { setSelectedQuizId(null); setTitle(t('quiz.defaultTitle')); setQuestions([emptyQuestion(0)]); }} className="rounded-md border border-slate-700 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800">{t('quiz.newQuiz')}</button>
          ) : null}
        </div>
      </header>
      <main className={`mx-auto grid max-w-5xl gap-4 px-4 py-4 ${isFollowerTesting ? '' : 'lg:grid-cols-[240px_1fr]'}`}>
        {isFollowerTesting ? null : (
        <aside className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
          <h2 className="text-sm font-semibold text-slate-200">{t('quiz.savedQuizzes')}</h2>
          <p className="mt-1 text-xs text-slate-500">{formatMessage('quiz.syncRole', { role: syncRole === 'master' ? 'master' : 'follower' })}</p>
          {syncError ? <p className="mt-2 text-xs text-rose-300">{syncError}</p> : null}
          {paperError ? <p className="mt-2 text-xs text-rose-300">{paperError}</p> : null}
          {savedQuizzes.length > 3 && (
            <input
              type="search"
              value={savedQuizzesSearch}
              onChange={(e) => setSavedQuizzesSearch(e.target.value)}
              placeholder={t('quiz.searchQuizzes')}
              className="mt-2 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          )}
          <div className="mt-3 space-y-2">
            {savedQuizzes.length === 0 ? <p className="text-xs text-slate-500">{t('quiz.noSavedQuizzes')}</p> : null}
            {savedQuizzes.length > 0 && savedQuizzesSearch.trim() && !savedQuizzes.some((q) => q.title.toLowerCase().includes(savedQuizzesSearch.trim().toLowerCase())) ? (
              <p className="text-xs text-slate-500">{t('quiz.searchNoResults').replace('{q}', savedQuizzesSearch.trim())}</p>
            ) : null}
            {savedQuizzes.filter((q) => !savedQuizzesSearch.trim() || q.title.toLowerCase().includes(savedQuizzesSearch.trim().toLowerCase())).map((quiz) => (
              <div key={quiz.id} className={`rounded-md border px-3 py-2 text-sm ${selectedQuizId === quiz.id ? 'border-cyan-500 bg-cyan-500/10 text-cyan-100' : 'border-slate-700 text-slate-300'}`}>
                <button type="button" onClick={() => { setSelectedQuizId(quiz.id); setTitle(quiz.title); setPrompt(quiz.prompt); setQuestions(quiz.questions); setTimeLimitSeconds(quiz.time_limit_seconds ?? 0); setExamDurationMinutes(quiz.exam_duration_minutes ?? DEFAULT_EXAM_DURATION_MINUTES); setShuffleQuestions(quiz.shuffle_questions ?? false); setIsPublic(quiz.is_public ?? false); setRequireAccessCode(quiz.require_access_code ?? true); setRecordCamera(quiz.record_camera ?? true); setStrictProctor(quiz.strict_proctor ?? true); }} className="block w-full text-left hover:text-white">
                  <span className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate font-medium">{quiz.title}</span>
                    {quiz.questions.length > 0 && (
                      <span className="shrink-0 rounded-full bg-slate-700/80 px-1.5 py-0.5 text-[10px] font-normal text-slate-300">
                        {formatMessage('quiz.questionCount', { count: quiz.questions.length })}
                      </span>
                    )}
                  </span>
                </button>
                <div className="mt-2 flex flex-wrap gap-1">
                  {canEditQuiz ? (
                  <>
                  <button
                    type="button"
                    onClick={() => void handleStartQuiz(quiz.id)}
                    className="rounded border border-fuchsia-500/50 bg-fuchsia-500/15 px-2 py-1 text-xs text-fuchsia-100"
                    title={syncRole === 'master' ? t('quiz.startTitle') : t('quiz.masterOnlyStart')}
                  >
                    {t('quiz.start')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShowAnswers(quiz.id)}
                    disabled={syncActiveQuizId !== quiz.id || syncQuizShowAnswers}
                    className="rounded border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-xs text-amber-100 disabled:opacity-40"
                    title={t('quiz.showAnswersTitle')}
                  >
                    {t('quiz.showAnswers')}
                  </button>
                  <button
                    type="button"
                    onClick={() => undefined}
                    disabled
                    className="rounded border border-sky-500/50 bg-sky-500/15 px-2 py-1 text-xs text-sky-100 disabled:opacity-40"
                    title={t('quiz.allowReentryTitle')}
                  >
                    {t('quiz.allowReentry')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleEndQuiz()}
                    disabled={syncActiveQuizId !== quiz.id}
                    className="rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-1 text-xs text-emerald-100 disabled:opacity-40"
                    title={t('quiz.endTitle')}
                  >
                    {t('quiz.end')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadPaper(quiz.id, 'paper')}
                    disabled={paperBusy !== null}
                    className="rounded border border-slate-600 bg-slate-800/60 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                    title={t('quiz.paper.downloadTitle')}
                  >
                    {paperBusy?.quizId === quiz.id && paperBusy.variant === 'paper' ? t('quiz.paper.generating') : t('quiz.paper.download')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadPaper(quiz.id, 'answers')}
                    disabled={paperBusy !== null}
                    className="rounded border border-slate-600 bg-slate-800/60 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                    title={t('quiz.paper.answersTitle')}
                  >
                    {paperBusy?.quizId === quiz.id && paperBusy.variant === 'answers' ? t('quiz.paper.generating') : t('quiz.paper.answers')}
                  </button>
                  </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void loadQuizHistory(quiz.id)}
                    className="rounded border border-slate-600 bg-slate-800/60 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
                    title={t('quiz.historyTitle')}
                  >
                    {t('quiz.history')}
                  </button>
                  {detail?.is_owner ? (
                    <button
                      type="button"
                      onClick={() => void loadQuizRecordings(quiz.id)}
                      className="rounded border border-slate-600 bg-slate-800/60 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      title={t('quiz.recordings.title')}
                    >
                      {t('quiz.recordings.button')}
                    </button>
                  ) : null}
                  {canEditQuiz && quiz.questions.some((q) => q.type === 'essay') ? (
                    <button
                      type="button"
                      onClick={() => setEssayQuizId(quiz.id)}
                      className="rounded border border-slate-600 bg-slate-800/60 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      title={t('quiz.essay.panelTitle')}
                    >
                      {t('quiz.essay.panelButton')}
                    </button>
                  ) : null}
                  {syncRole === 'master' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDeleteQuiz(quiz)}
                        disabled={deletingQuizId === quiz.id}
                        className="rounded border border-rose-500/50 bg-rose-500/15 px-2 py-1 text-xs text-rose-100 disabled:opacity-40"
                        title={t('quiz.deleteQuizTitle')}
                      >
                        {t('quiz.delete')}
                      </button>
                      {allPdfs.filter((p) => p.id !== pdfId).length > 0 ? (
                        <select
                          value=""
                          disabled={copyingQuizId === quiz.id}
                          onChange={(e) => { if (e.target.value) void handleCopyQuizTo(quiz, e.target.value); }}
                          className="max-w-[8rem] truncate rounded border border-sky-500/50 bg-sky-500/15 px-1 py-1 text-xs text-sky-100 disabled:opacity-40"
                        >
                          <option value="">{copyingQuizId === quiz.id ? '…' : t('quiz.copyTo')}</option>
                          {allPdfs.filter((p) => p.id !== pdfId).map((p) => (
                            <option key={p.id} value={p.id}>{p.title ?? p.id}</option>
                          ))}
                        </select>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {syncRole !== 'master' ? <p className="mt-2 text-[11px] text-slate-500">{t('quiz.followerReadonlyHint')}</p> : null}
          {showStudentsPanel ? (
            <div
              ref={studentsPanelRef}
              className={studentsExpanded ? 'fixed inset-0 z-[200] overflow-y-auto bg-slate-950 px-4 py-3' : 'mt-4 border-t border-slate-800 pt-3'}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className={`font-semibold text-slate-200 ${studentsExpanded ? 'text-lg' : 'text-sm'}`}>{t('quiz.studentsInQuiz')}</h2>
                <button
                  type="button"
                  onClick={() => setStudentsExpanded((v) => !v)}
                  className="shrink-0 rounded border border-slate-600 bg-slate-800/60 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
                  title={t(studentsExpanded ? 'quiz.studentsCollapseTitle' : 'quiz.studentsExpandTitle')}
                >
                  {t(studentsExpanded ? 'quiz.studentsCollapse' : 'quiz.studentsExpand')}
                </button>
              </div>
              {syncQuizEndsAt ? (
                <div className={`flex flex-wrap items-center gap-2 ${studentsExpanded ? 'mt-0.5' : 'mt-1'}`}>
                  <p className={`text-amber-200 ${studentsExpanded ? 'text-sm' : 'text-xs'}`}>{formatMessage('quiz.examAutoEndsAt', { time: formatClockTime(syncQuizEndsAt) })}</p>
                  {syncRole === 'master' ? extendExamButton : null}
                </div>
              ) : null}
              {syncQuizProgress.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">{t('quiz.noStudentProgress')}</p>
              ) : (
                <>
                {(() => {
                  const keyword = studentSearch.trim().toLowerCase();
                  const shown = keyword
                    ? syncQuizProgress.filter((p) => [p.code, p.display_name].some((v) => v?.toLowerCase().includes(keyword)))
                    : syncQuizProgress;
                  return (
                <>
                <input
                  type="search"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder={t('quiz.studentSearchPlaceholder')}
                  aria-label={t('quiz.studentSearchPlaceholder')}
                  className={`w-full rounded-md border border-slate-700 bg-slate-950 px-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-fuchsia-500/60 focus:outline-none ${studentsExpanded ? 'mt-1.5 py-1' : 'mt-2 py-1.5'}`}
                />
                <p className={`text-fuchsia-200 ${studentsExpanded ? 'mt-1 text-sm' : 'mt-2 text-xs'}`}>
                  {formatMessage('quiz.progressSummary', { ...summarizeQuizProgress(syncQuizProgress) } as Record<string, number>)}
                </p>
                {keyword && shown.length === 0 ? <p className="mt-2 text-xs text-slate-500">{t('quiz.studentSearchNoMatch')}</p> : null}
                {/* 全螢幕：卡片自動排滿欄數（1280 寬 7 欄、1920 寬 10 欄），50 人一屏放得下；名字完整顯示（可換行），進度條縮小。 */}
                <ul className={studentsExpanded ? 'mt-2 grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(10.5rem,1fr))]' : 'mt-2 space-y-2'} data-testid="quiz-student-list">
                  {shown.map((p) => {
                    const ratio = p.total_questions > 0 ? Math.min(1, p.answered_count / p.total_questions) : 0;
                    // 正離開測驗畫面（切走、關掉、鎖螢幕）的學生整列換底色，老師一眼看得出來；回來後恢復。
                    const away = isStudentAway(p);
                    return (
                      <li
                        key={p.client_id}
                        data-away={away ? 'true' : undefined}
                        className={`rounded-md border px-2 ${away ? 'border-rose-500/70 bg-rose-950/70' : 'border-slate-700 bg-slate-950'} ${studentsExpanded ? 'py-1 text-sm leading-tight' : 'py-2 text-xs'}`}
                      >
                        {/* 名字獨佔一行（長名字才不會被進度與按鈕擠掉），題數、進度條與「允許重進」在下一行。 */}
                        <div>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="break-words font-medium text-slate-200" data-testid="quiz-student-name">
                            {p.code || p.display_name || t('quiz.anonymousStudent')}
                          </span>
                          {away ? <span className="whitespace-nowrap rounded bg-rose-500/30 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-rose-100">{t('quiz.studentAwayBadge')}</span> : null}
                          {/* 全螢幕：離開次數放在名字這一行（時間清單滑鼠移上去看），卡片才不會被撐高。 */}
                          {studentsExpanded && p.leaves && p.leaves.length > 0 ? (
                            <span className="whitespace-nowrap text-[10px] font-semibold leading-none text-amber-200" title={formatLeaveDetail(p.leaves)}>
                              {formatMessage('quiz.leaveCountBadge', { count: p.leaves.length })}
                            </span>
                          ) : null}
                        </div>
                        <div className={`mt-1 flex items-center ${studentsExpanded ? 'gap-1.5 text-xs' : 'gap-2'}`}>
                          <span className={`shrink-0 ${p.submitted ? 'text-emerald-300' : 'text-slate-400'}`}>
                            {p.answered_count} / {p.total_questions}{p.submitted ? `・${t('quiz.completed')}` : ''}
                          </span>
                          <div className={`min-w-0 flex-1 overflow-hidden rounded-full bg-slate-800 ${studentsExpanded ? 'h-1 max-w-[3rem]' : 'h-1.5'}`}>
                            <div
                              className={`h-full rounded-full ${p.submitted ? 'bg-emerald-500' : 'bg-fuchsia-500'}`}
                              style={{ width: `${Math.round(ratio * 100)}%` }}
                            />
                          </div>
                          {/* 作答中也顯示：學生端若已被鎖定但狀態被翻回未交卷，老師仍可解鎖。 */}
                          <button
                            type="button"
                            onClick={() => void handleAllowQuizReentry(p)}
                            disabled={Boolean(p.reentry_allowed)}
                            className="shrink-0 rounded border border-sky-500/50 bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-100 disabled:opacity-40"
                            title={t('quiz.allowReentryTitle')}
                          >
                            {p.reentry_allowed ? t('quiz.reentryAllowed') : t('quiz.allowReentry')}
                          </button>
                        </div>
                        </div>
                        {p.camera_error ? (
                          <div className={`${studentsExpanded ? 'mt-0.5 text-[10px]' : 'mt-1.5 text-[11px]'} text-rose-300`}>
                            📷 {formatMessage('quiz.cameraErrorBadge', { reason: t(p.camera_error === 'unsupported' ? 'quiz.cameraErrorUnsupported' : 'quiz.cameraErrorDenied') })}
                          </div>
                        ) : null}
                        {!studentsExpanded && p.leaves && p.leaves.length > 0 ? (
                          <div className="mt-1.5 text-[11px] text-amber-200">
                            <span className="font-semibold">{formatMessage('quiz.leaveCountBadge', { count: p.leaves.length })}</span>
                            <span className="ml-1 text-amber-100/70">{formatLeaveDetail(p.leaves)}</span>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                </>
                  );
                })()}
                </>
              )}
            </div>
          ) : null}
        </aside>
        )}
        <section className="space-y-4">
          {isFollowerTesting && activeQuiz ? (
            <QuizProctorGate
              active={!syncQuizShowAnswers}
              sessionKey={`${activeQuiz.id}:${syncQuizSessionId ?? ''}`}
              finished={finishedSessionKey === `${activeQuiz.id}:${syncQuizSessionId ?? ''}`}
              allowReentry={syncQuizAllowReentry}
              recording={activeQuiz.record_camera !== false}
              strict={activeQuiz.strict_proctor !== false}
              onLeavesChange={handleQuizLeavesChange}
              takerCode={takerIdentity?.code ?? null}
              onSaveTakerCode={handleSaveTakerCode}
              onForceSubmit={handleForceSubmitQuiz}
              onBeforeStart={activeQuiz.record_camera === false ? undefined : quizRecorder.start}
              onEnd={activeQuiz.record_camera === false ? undefined : quizRecorder.stopAndUpload}
              endedExtra={(
                <>
                  {quizRecorder.status === 'done' && activeQuiz.record_camera !== false ? (
                    <p className="text-sm text-emerald-200" data-testid="recording-upload-done">{t('quiz.recordingUpload.done')}</p>
                  ) : null}
                  {renderAnswerReceiptStatus()}
                </>
              )}
              onPhaseChange={handleGatePhaseChange}
              accessCodeRequired={syncQuizAccessRequired && !syncQuizAccessVerified}
              onVerifyAccessCode={handleVerifyAccessCode}
              statusBanner={networkDown || attemptUploadState === 'pending' ? (
                <div role="status" className="sticky top-0 z-40 mb-2 space-y-1 rounded-md border border-amber-400/60 bg-amber-600/90 px-3 py-2 text-sm font-medium text-amber-50 shadow">
                  {networkDown ? <p>{t('quiz.offlineBanner')}</p> : null}
                  {attemptUploadState === 'pending' ? <p>{t('quiz.attemptPendingBanner')}</p> : null}
                </div>
              ) : null}
            >
              {renderQuizTakingView(activeQuiz)}
            </QuizProctorGate>
          ) : null}
          {isFollowerTesting && activeQuiz && syncQuizShowAnswers ? renderAnswerReceiptStatus() : null}
          {isFollowerTesting && message ? <p className="text-sm text-amber-200">{message}</p> : null}
          {essayQuizId != null && pdfId ? (
            <EssayAnswersPanel
              pdfId={pdfId}
              quizId={essayQuizId}
              quizTitle={savedQuizzes.find((q) => q.id === essayQuizId)?.title}
              questions={savedQuizzes.find((q) => q.id === essayQuizId)?.questions}
              onClose={() => {
                setEssayQuizId(null);
                // 閱卷時改過的分數要反映在還開著的歷史紀錄上。
                if (historyQuizId === essayQuizId) void loadQuizHistory(essayQuizId);
              }}
            />
          ) : null}
          {recordingsQuizId != null ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-200">
                  {t('quiz.recordings.title')}
                  {(() => {
                    const quiz = savedQuizzes.find((q) => q.id === recordingsQuizId);
                    return quiz ? `：${quiz.title}` : '';
                  })()}
                </h2>
                <button type="button" onClick={() => { setRecordingsQuizId(null); setRecordings([]); setRecordingsError(null); }} className="text-xs text-slate-500 hover:text-slate-300">{t('quiz.recordings.close')}</button>
              </div>
              {recordingsBusy ? <p className="mt-1 text-xs text-slate-500">{t('quiz.recordings.loading')}</p> : null}
              {recordingsError ? <p className="mt-1 text-xs text-rose-400">{recordingsError}</p> : null}
              {!recordingsBusy && !recordingsError && recordings.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">{t('quiz.recordings.empty')}</p>
              ) : null}
              {!recordingsBusy && recordings.length > 0 ? (
                <ul className="mt-2 space-y-2">
                  {recordings.map((rec) => (
                    <li key={rec.id} className="flex items-center justify-between gap-3 rounded border border-slate-700 bg-slate-950/50 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-slate-200">{rec.code || rec.display_name || t('quiz.recordings.anonymous')}</p>
                        <p className="text-[11px] text-slate-500">{(rec.size_bytes / (1024 * 1024)).toFixed(1)} MB · {formatRelativeTime(rec.updated_at, relativeTimeLabels)}</p>
                      </div>
                      {pdfId ? (
                        <a
                          href={quizRecordingFileUrl(pdfId, recordingsQuizId, rec.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-xs text-cyan-100 hover:bg-cyan-500/25"
                        >
                          {t('quiz.recordings.view')}
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {historyQuizId != null ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-200">
                  {t('quiz.historyHeading')}
                  {(() => {
                    const quiz = savedQuizzes.find((q) => q.id === historyQuizId);
                    return quiz ? `：${quiz.title}` : '';
                  })()}
                </h2>
                <div className="flex shrink-0 items-center gap-2">
                  {canEditQuiz && pdfId && historySessions.length > 0 ? (
                    <a
                      href={quizScoresCsvUrl(pdfId, historyQuizId, language, Intl.DateTimeFormat().resolvedOptions().timeZone)}
                      download
                      title={t('quiz.downloadScoresTitle')}
                      className="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      {t('quiz.downloadScores')}
                    </a>
                  ) : null}
                  {/* 課後輔導記錄只給擁有者（與使用記錄同一條界線），合併自然也是。 */}
                  {detail?.is_owner && pdfId && historySessions.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleMergeTutor()}
                      disabled={mergeTutorBusy}
                      title={t('quiz.mergeTutorTitle')}
                      className="rounded border border-indigo-500/50 bg-indigo-500/15 px-2 py-0.5 text-xs text-indigo-100 hover:bg-indigo-500/25 disabled:opacity-50"
                    >
                      {mergeTutorBusy ? t('quiz.mergeTutorBusy') : t('quiz.mergeTutor')}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => { setHistoryQuizId(null); setHistorySessions([]); setHistoryError(null); setViewingAttemptId(null); setMergeTutorMessage(null); }} className="text-xs text-slate-500 hover:text-slate-300">{t('quiz.close')}</button>
                </div>
              </div>
              {historyBusy ? <p className="mt-1 text-xs text-slate-500">{t('quiz.loading')}</p> : null}
              {historyError ? <p className="mt-1 text-xs text-rose-400">{historyError}</p> : null}
              {mergeTutorMessage ? (
                <p className={`mt-1 text-xs ${mergeTutorMessage.ok ? 'text-indigo-200' : 'text-rose-400'}`}>{mergeTutorMessage.text}</p>
              ) : null}
              {(() => {
                const lastMerged = latestTutorMerge(historySessions);
                return lastMerged ? (
                  <p className="mt-1 text-[11px] text-slate-500">
                    {formatMessage('quiz.mergeTutorLastMerged', { time: new Date(lastMerged).toLocaleString() })}
                  </p>
                ) : null;
              })()}
              {!historyBusy && !historyError && historySessions.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">{t('quiz.noHistory')}</p>
              ) : null}
              {!historyBusy && !historyError && historySessions.length > 0 && (() => {
                const allAttempts = historySessions.flatMap((s) => s.attempts);
                const historyQuestions = savedQuizzes.find((q) => q.id === historyQuizId)?.questions ?? [];
                const avgRaw = averageAttemptScore(allAttempts.map((a) => ({ score: historyAttemptScores(a, historyQuestions).total })));
                const avgScore = avgRaw != null ? roundToTwoDecimals(avgRaw) : null;
                return (
                  <p className="mt-1 text-xs text-slate-400">
                    {t('quiz.historyAvgScore')
                      .replace('{total}', String(allAttempts.length))
                      .replace('{avg}', avgScore != null ? String(avgScore) : t('quiz.notScored'))}
                  </p>
                );
              })()}
              <ul className="mt-2 space-y-3">
                {(historyShowAll ? historySessions : historySessions.slice(0, 5)).map((session) => (
                  <li key={session.session_id} className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-xs">
                    <div className="font-medium text-slate-300">
                      {formatMessage('quiz.sessionTime', { time: formatRelativeTime(session.submitted_at, relativeTimeLabels) })}
                      <span className="ml-1 text-slate-600" title={new Date(session.submitted_at).toLocaleString()}>ⓘ</span>
                      <span className="ml-2 text-slate-500">{formatMessage('quiz.attemptCount', { count: session.attempts.length })}</span>
                    </div>
                    <ul className="mt-1.5 space-y-1">
                      {session.attempts.map((attempt) => {
                        const expanded = viewingAttemptId === attempt.id;
                        const quiz = savedQuizzes.find((q) => q.id === historyQuizId);
                        const scores = historyAttemptScores(attempt, quiz?.questions ?? []);
                        const hasEssays = attempt.essay_answers != null && (quiz?.questions.some((q) => q.type === 'essay') ?? false);
                        const partMax = quizPartMax(quiz?.questions ?? []);
                        // 紙本答卷每一題附的都是同一份整張答卷，照片只在最上面顯示一次。
                        const isPaper = attempt.session_id === `paper-${attempt.quiz_id}`;
                        const sheetAnswer = isPaper ? attempt.essay_answers?.find((a) => a.photo_count > 0) : undefined;
                        const questionMax = normalizeQuestionScores(quiz?.questions ?? []);
                        return (
                          <li key={attempt.id} className="rounded border border-slate-800 bg-slate-900 px-2 py-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-slate-200">{attempt.code || attempt.display_name || t('quiz.anonymousStudent')}</span>
                              <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-slate-400">
                                {hasEssays ? (
                                  <span className="text-slate-500">
                                    {[
                                      partMax.choice > 0 ? (scores.choice == null ? t('quiz.results.choiceNotTaken') : formatMessage('quiz.results.choicePart', { score: roundToTwoDecimals(scores.choice), max: roundToTwoDecimals(partMax.choice) })) : '',
                                      formatMessage('quiz.results.essayPart', { score: scores.essay == null ? '—' : roundToTwoDecimals(scores.essay), max: roundToTwoDecimals(partMax.essay) }),
                                    ].filter(Boolean).join('　')}
                                  </span>
                                ) : null}
                                {scores.ungraded ? <span className="text-[11px] text-amber-300">{t('quiz.results.ungraded')}</span> : null}
                                <span className="text-slate-200">{scores.total != null ? formatMessage('quiz.scorePoints', { score: roundToTwoDecimals(scores.total) }) : t('quiz.notScored')}</span>
                                {attempt.tutor_merged_at && attempt.tutor_answered != null ? (
                                  <span
                                    className="rounded border border-indigo-500/40 px-1 text-[10px] text-indigo-200"
                                    title={formatMessage('quiz.tutorBadgeTitle', { time: new Date(attempt.tutor_merged_at).toLocaleString() })}
                                  >
                                    {attempt.tutor_level_estimate != null
                                      ? formatMessage('quiz.tutorBadgeLevel', { answered: attempt.tutor_answered, level: attempt.tutor_level_estimate.toFixed(1) })
                                      : formatMessage('quiz.tutorBadge', { answered: attempt.tutor_answered })}
                                  </span>
                                ) : null}
                                <span className="text-slate-500">{new Date(attempt.submitted_at).toLocaleTimeString()}</span>
                                <button
                                  type="button"
                                  onClick={() => setViewingAttemptId(expanded ? null : attempt.id)}
                                  className="rounded border border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                                >
                                  {expanded ? t('quiz.collapse') : t('quiz.viewAnswers')}
                                </button>
                              </span>
                            </div>
                            {expanded ? (
                              quiz ? (
                                <div className="mt-1.5 border-t border-slate-800 pt-1.5">
                                {sheetAnswer && pdfId ? <div className="mb-1.5"><EssayPhotos pdfId={pdfId} quizId={quiz.id} answer={sheetAnswer} /></div> : null}
                                <ul className="grid gap-1.5 sm:grid-cols-2">
                                  {quiz.questions.map((q, qIdx) => {
                                    const selected = attempt.answers[q.id] ?? [];
                                    return (
                                      <li key={q.id} className="rounded border border-slate-800 bg-slate-950 px-2 py-1.5">
                                        <MarkdownMath content={q.question} className="text-slate-200" />
                                        {q.type === 'essay' && attempt.essay_answers && pdfId ? (
                                          <HistoryEssayAnswer
                                            pdfId={pdfId}
                                            quizId={quiz.id}
                                            answer={attempt.essay_answers.find((a) => a.question_id === q.id)}
                                            maxScore={questionMax[qIdx] ?? 0}
                                            showPhotos={!isPaper}
                                          />
                                        ) : null}
                                        <ul className="mt-1 space-y-0.5">
                                          {q.options.map((opt, oIdx) => {
                                            const isCorrect = q.answer_indices.includes(oIdx);
                                            const isSelected = selected.includes(oIdx);
                                            return (
                                              <li
                                                key={oIdx}
                                                className={`rounded px-1.5 py-0.5 ${isCorrect ? 'text-emerald-300' : isSelected ? 'text-rose-300' : 'text-slate-400'}`}
                                              >
                                                {isSelected ? '☑' : '☐'} <MarkdownMath content={opt.text} className="inline-block max-w-full align-top" />
                                                 {isCorrect ? <span className="ml-1 text-[10px] text-emerald-400">{t('quiz.correctAnswerParen')}</span> : null}
                                                 {isSelected && !isCorrect ? <span className="ml-1 text-[10px] text-rose-400">{t('quiz.selectedWrongParen')}</span> : null}
                                              </li>
                                            );
                                          })}
                                        </ul>
                                         {q.explanation ? <div className="mt-1 text-[11px] text-slate-500"><span>{t('quiz.explanationLabel')}</span><MarkdownMath content={q.explanation} className="inline-block max-w-full align-top" /></div> : null}
                                      </li>
                                    );
                                  })}
                                </ul>
                                </div>
                              ) : (
                                 <p className="mt-1 text-[11px] text-slate-500">{t('quiz.historyQuestionMissing')}</p>
                              )
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
              {historySessions.length > 5 && (
                <button
                  type="button"
                  onClick={() => setHistoryShowAll((prev) => !prev)}
                  className="mt-2 text-xs text-cyan-400 hover:text-cyan-300"
                >
                  {historyShowAll ? t('quiz.historyShowLess') : t('quiz.historyShowMore').replace('{n}', String(historySessions.length))}
                </button>
              )}
            </div>
          ) : null}
          {!isFollowerTesting && !canEditQuiz && selectedQuiz ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="min-w-0 truncate text-sm font-semibold text-slate-200">{selectedQuiz.title}</h2>
                <button
                  type="button"
                  onClick={() => setReviewShowAnswers((v) => !v)}
                  className="shrink-0 rounded border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-xs text-amber-100 hover:bg-amber-500/25"
                >
                  {reviewShowAnswers ? t('quiz.reviewHideAnswers') : t('quiz.reviewShowAnswers')}
                </button>
              </div>
              <ul className="mt-2 space-y-2">
                {selectedQuiz.questions.map((q, i) => (
                  <li key={q.id} className="rounded border border-slate-800 bg-slate-950 px-3 py-2 text-sm">
                    <div className="flex gap-1.5 text-slate-200"><span className="text-slate-500">{i + 1}.</span><MarkdownMath content={q.question} className="min-w-0 flex-1" /></div>
                    <ul className="mt-1 space-y-0.5">
                      {q.options.map((opt, oIdx) => {
                        const isCorrect = reviewShowAnswers && q.answer_indices.includes(oIdx);
                        return (
                          <li key={oIdx} className={`rounded px-1.5 py-0.5 ${isCorrect ? 'text-emerald-300' : 'text-slate-400'}`}>
                            {isCorrect ? '☑' : '☐'} <MarkdownMath content={opt.text} className="inline-block max-w-full align-top" />
                            {isCorrect ? <span className="ml-1 text-[10px] text-emerald-400">{t('quiz.correctAnswerParen')}</span> : null}
                          </li>
                        );
                      })}
                    </ul>
                    {reviewShowAnswers && q.explanation ? <div className="mt-1 text-[11px] text-slate-500"><span>{t('quiz.explanationLabel')}</span><MarkdownMath content={q.explanation} className="inline-block max-w-full align-top" /></div> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {examPanelActive && !showEditorDuringExam && pdfId && activeQuiz ? (
            <QuizExamAccessPanel pdfId={pdfId} quizTitle={activeQuiz.title} endsAt={syncQuizEndsAt} onShowEditor={() => setShowEditorDuringExam(true)} extendButton={extendExamButton} />
          ) : isFollowerTesting || !canEditQuiz ? null : (
          <>
          {examPanelActive ? (
            <button
              type="button"
              onClick={() => setShowEditorDuringExam(false)}
              className="mb-3 rounded border border-fuchsia-500/50 bg-fuchsia-500/15 px-3 py-1.5 text-sm text-fuchsia-100 hover:bg-fuchsia-500/25"
            >
              {t('quiz.examPanel.backToPanel')}
            </button>
          ) : null}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <label className="block text-sm text-slate-300">{t('quiz.titleLabel')}</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            <label className="mt-3 block text-sm text-slate-300">{t('quiz.promptLabel')}</label>
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={4} className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
            <label className="mt-3 block text-sm text-slate-300">{t('quiz.timeLimitLabel')}</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={3600}
                step={30}
                value={timeLimitSeconds}
                onChange={(e) => setTimeLimitSeconds(clamp(Number(e.target.value), 0, 3600))}
                className="w-28 rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />
              <span className="text-xs text-slate-400">{timeLimitSeconds === 0 ? t('quiz.timeLimitNone') : t('quiz.timeLimitUnit')}</span>
            </div>
            <label htmlFor="quiz-exam-duration" className="mt-3 block text-sm text-slate-300">{t('quiz.examDurationLabel')}</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                id="quiz-exam-duration"
                type="number"
                min={1}
                max={MAX_EXAM_DURATION_MINUTES}
                step={10}
                value={examDurationMinutes}
                onChange={(e) => setExamDurationMinutes(clamp(Math.round(Number(e.target.value)) || DEFAULT_EXAM_DURATION_MINUTES, 1, MAX_EXAM_DURATION_MINUTES))}
                className="w-28 rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />
              <span className="text-xs text-slate-400">{t('quiz.examDurationUnit')}</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">{t('quiz.examDurationHint')}</p>
            <label className="mt-3 flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={shuffleQuestions}
                onChange={(e) => setShuffleQuestions(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-500"
              />
              <span className="text-sm text-slate-300">{t('quiz.shuffleQuestions')}</span>
            </label>
            <label className="mt-2 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={requireAccessCode}
                onChange={(e) => setRequireAccessCode(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-500"
              />
              <span className="text-sm text-slate-300">
                {t('quiz.requireAccessCode')}
                <span className="mt-0.5 block text-xs text-slate-500">{t('quiz.requireAccessCodeHint')}</span>
              </span>
            </label>
            <label className="mt-2 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-500"
              />
              <span className="text-sm text-slate-300">
                {t('quiz.isPublic')}
                <span className="mt-0.5 block text-xs text-slate-500">{t('quiz.isPublicHint')}</span>
              </span>
            </label>
            <label className="mt-2 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={recordCamera}
                onChange={(e) => setRecordCamera(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-500"
              />
              <span className="text-sm text-slate-300">
                {t('quiz.recordCamera')}
                <span className="mt-0.5 block text-xs text-slate-500">{t('quiz.recordCameraHint')}</span>
              </span>
            </label>
            <label className="mt-2 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={strictProctor}
                onChange={(e) => setStrictProctor(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-500"
              />
              <span className="text-sm text-slate-300">
                {t('quiz.strictProctor')}
                <span className="mt-0.5 block text-xs text-slate-500">{t('quiz.strictProctorHint')}</span>
              </span>
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void handleGenerate()} disabled={busy || aiEditBusy || pdfImportBusy || !prompt.trim()} className="rounded-md border border-fuchsia-500/50 bg-fuchsia-500/15 px-4 py-2 text-sm text-fuchsia-100 hover:bg-fuchsia-500/25 disabled:opacity-50">{busy ? t('quiz.busy') : t('quiz.generate')}</button>
              <button type="button" onClick={() => void handleSave()} disabled={busy || aiEditBusy || !canSave} className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-4 py-2 text-sm text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50">{t('quiz.save')}</button>
              <button type="button" onClick={() => setQuestions((prev) => [...prev, emptyQuestion(prev.length)])} className="rounded-md border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800">{t('quiz.addQuestion')}</button>
              {questions.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const text = formatQuizQuestionsText(questions, { explanationLabel: t('quiz.exportExplanationLabel') });
                    const result = await copyTextToClipboard(text);
                    setCopyQuestionsStatus(result.ok ? 'ok' : 'fail');
                    setTimeout(() => setCopyQuestionsStatus('idle'), 2000);
                  }}
                  className="rounded-md border border-cyan-500/50 bg-cyan-500/15 px-4 py-2 text-sm text-cyan-100 hover:bg-cyan-500/25"
                >
                  {copyQuestionsStatus === 'ok' ? t('quiz.copyQuestionsDone') : copyQuestionsStatus === 'fail' ? t('quiz.copyQuestionsFail') : t('quiz.copyQuestions')}
                </button>
              )}
              {questions.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const data = { title, questions };
                    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                    downloadBlob(blob, `${title.trim() || 'quiz'}.json`);
                  }}
                  className="rounded-md border border-slate-600 bg-slate-800/70 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700"
                >
                  {t('quiz.exportJson')}
                </button>
              )}
              <input
                ref={importFileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleImportFile(file);
                }}
              />
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="rounded-md border border-slate-600 bg-slate-800/70 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700"
              >
                {importMsg ?? t('quiz.importJson')}
              </button>
              <input
                ref={pdfImportFileRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handlePdfImport(file);
                }}
              />
              <span className="inline-flex items-stretch overflow-hidden rounded-md border border-sky-500/50">
                <button
                  type="button"
                  onClick={() => pdfImportFileRef.current?.click()}
                  disabled={busy || aiEditBusy || pdfImportBusy}
                  title={t('quiz.importPdfHint')}
                  className="bg-sky-500/15 px-4 py-2 text-sm text-sky-100 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  {pdfImportBusy ? t('quiz.importPdfBusy') : t('quiz.importPdf')}
                </button>
                <select
                  value={pdfImportScoreMode}
                  onChange={(e) => setPdfImportScoreMode(e.target.value as ImportedScoreMode)}
                  disabled={pdfImportBusy}
                  aria-label={t('quiz.importPdfScoreMode')}
                  title={t('quiz.importPdfScoreMode')}
                  className="border-l border-sky-500/50 bg-slate-900 px-2 text-sm text-slate-200"
                >
                  <option value="original">{t('quiz.importPdfScoreOriginal')}</option>
                  <option value="scale">{t('quiz.importPdfScoreScale')}</option>
                  <option value="even">{t('quiz.importPdfScoreEven')}</option>
                </select>
              </span>
              {questions.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(t('quiz.confirmClear'))) {
                      setQuestions([emptyQuestion(0)]);
                    }
                  }}
                  className="rounded-md border border-rose-500/50 bg-rose-500/10 px-4 py-2 text-sm text-rose-300 hover:bg-rose-500/20"
                >
                  {t('quiz.clearAllQuestions')}
                </button>
              )}
              <div className="flex items-center gap-1">
                <span className="text-xs text-slate-400">{t('quiz.aiGeneratePageLabel')}</span>
                <input
                  type="number"
                  min={1}
                  max={detail?.pages?.length ?? 999}
                  value={aiQuizPageNumber}
                  onChange={(e) => setAiQuizPageNumber(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                  className="w-14 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-center text-xs text-slate-100"
                />
                {t('quiz.aiGeneratePageSuffix') && <span className="text-xs text-slate-400">{t('quiz.aiGeneratePageSuffix')}</span>}
                <button
                  type="button"
                  onClick={() => void handleAiGenerateQuestion()}
                  disabled={aiQuizBusy || busy}
                  className="rounded-md border border-violet-500/50 bg-violet-500/15 px-3 py-1 text-xs text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                >
                  {aiQuizBusy ? t('quiz.aiGenerating') : t('quiz.aiGenerateQuestion')}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowEditorAnswers((prev) => !prev)}
                className="rounded-md border border-amber-500/50 bg-amber-500/10 px-4 py-2 text-sm text-amber-100 hover:bg-amber-500/20"
              >
                {showEditorAnswers ? t('quiz.hideEditorAnswers') : t('quiz.showEditorAnswers')}
              </button>
              {showEditorAnswers ? (
                <button
                  type="button"
                  onClick={() => setReviewFullscreen(true)}
                  disabled={questions.length === 0}
                  className="rounded-md border border-fuchsia-500/50 bg-fuchsia-500/10 px-4 py-2 text-sm text-fuchsia-100 hover:bg-fuchsia-500/20 disabled:opacity-50"
                  title={t('quiz.analysis.fullscreenHint')}
                >
                  {t('quiz.analysis.fullscreen')}
                </button>
              ) : null}
            </div>
            {showEditorAnswers ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
                <span className="font-semibold text-slate-200">{t('quiz.analysis.heading')}</span>
                {selectedQuizId == null ? (
                  <span className="text-slate-500">{t('quiz.analysis.unsavedQuiz')}</span>
                ) : analysisBusy ? (
                  <span className="text-slate-500">{t('quiz.loading')}</span>
                ) : analysisError ? (
                  <span className="text-rose-400">{analysisError}</span>
                ) : analysisSessions.length === 0 ? (
                  <span className="text-slate-500">{t('quiz.analysis.noData')}</span>
                ) : (
                  <>
                    <label className="flex items-center gap-1">
                      <span className="text-slate-400">{t('quiz.analysis.sessionLabel')}</span>
                      <select
                        value={analysisSessionId ?? ''}
                        onChange={(e) => setAnalysisSessionId(e.target.value || null)}
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-slate-100"
                      >
                        {analysisSessions.map((session) => (
                          <option key={session.session_id} value={session.session_id}>
                            {formatMessage('quiz.analysis.sessionOption', {
                              time: new Date(session.submitted_at).toLocaleString(),
                              count: session.attempts.length,
                            })}
                          </option>
                        ))}
                        <option value="">{t('quiz.analysis.allSessions')}</option>
                      </select>
                    </label>
                    <span className="text-slate-400">
                      {formatMessage('quiz.analysis.attemptCount', { count: analyzedAttempts.length })}
                    </span>
                  </>
                )}
              </div>
            ) : null}
            {scoreSumExceeded != null ? (
              <p className="mt-2 text-sm text-rose-300">{formatMessage('quiz.scoreSumExceeded', { sum: scoreSumExceeded })}</p>
            ) : null}
            {message ? <p className="mt-2 text-sm text-emerald-300">{message}</p> : null}
            {error ? <p className="mt-2 text-sm text-rose-300">{error}</p> : null}
            {questions.length > 20 ? (
              <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                {t('quiz.tooManyQuestionsWarning').replace('{count}', String(questions.length))}
              </p>
            ) : null}
          </div>
          {questions.map((q, qIdx) => (
            <div
              key={q.id}
              draggable
              onDragStart={() => setDraggingQIdx(qIdx)}
              onDragEnd={() => setDraggingQIdx(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (draggingQIdx === null || draggingQIdx === qIdx) return;
                setQuestions((prev) => {
                  const next = [...prev];
                  const moved = next.splice(draggingQIdx, 1)[0];
                  if (!moved) return prev;
                  next.splice(qIdx, 0, moved);
                  return next;
                });
                setDraggingQIdx(null);
              }}
              className={`rounded-xl border border-slate-800 bg-slate-900/70 p-4 ${draggingQIdx === qIdx ? 'opacity-50' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="cursor-grab text-slate-500 hover:text-slate-300" title={t('quiz.dragToReorder')}>⠿</span>
                  <h3 className="font-semibold text-slate-100">{formatMessage('quiz.questionHeading', { index: qIdx + 1 })}</h3>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openAiEdit(aiEditQuestionId === q.id ? null : q.id)}
                    disabled={aiEditBusy}
                    className="rounded-md border border-violet-500/50 bg-violet-500/15 px-2 py-0.5 text-xs text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                  >
                    {t('quiz.aiEdit')}
                  </button>
                  <button type="button" onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== qIdx))} className="text-sm text-rose-300 hover:text-rose-200">{t('quiz.delete')}</button>
                </div>
              </div>
              {aiEditQuestionId === q.id ? (
                <div className="mt-3 rounded-md border border-violet-500/40 bg-violet-500/10 p-3">
                  <textarea
                    value={aiEditPrompt}
                    onChange={(e) => setAiEditPrompt(e.target.value)}
                    rows={2}
                    maxLength={4000}
                    autoFocus
                    placeholder={t('quiz.aiEditPlaceholder')}
                    className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleAiEditQuestion()}
                      disabled={aiEditBusy || !aiEditPrompt.trim()}
                      className="rounded-md border border-violet-500/50 bg-violet-500/15 px-3 py-1 text-xs text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                    >
                      {aiEditBusy ? t('quiz.aiEditRunning') : t('quiz.aiEditRun')}
                    </button>
                    {aiEditUndo ? (
                      <>
                        <span className="text-xs text-emerald-300">{t('quiz.aiEditDone')}</span>
                        <button type="button" onClick={undoAiEdit} disabled={aiEditBusy} className="text-xs text-slate-300 underline hover:text-slate-100 disabled:opacity-50">{t('quiz.aiEditUndo')}</button>
                      </>
                    ) : null}
                    {aiEditFailed ? <span className="text-xs text-rose-300">{t('quiz.aiEditFailed')}</span> : null}
                  </div>
                </div>
              ) : null}
              <select
                value={q.type}
                onChange={(e) => {
                  const nextType = e.target.value as QuizQuestionType;
                  // 問答題（essay）不需選項與正解——切過去時清空，避免殘留的空選項在存檔時被
                  // 後端擋下；切回選擇題時若已無選項則補回空白選項供編輯。
                  if (nextType === 'essay') {
                    updateQuestion(qIdx, { type: nextType, options: [], answer_indices: [] });
                  } else {
                    updateQuestion(qIdx, {
                      type: nextType,
                      options: q.options.length >= 2 ? q.options : [{ text: '' }, { text: '' }, { text: '' }, { text: '' }],
                      answer_indices: [0],
                    });
                  }
                }}
                className="mt-3 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-sm"
              >
                <option value="single">{t('quiz.singleChoice')}</option>
                <option value="multiple">{t('quiz.multipleChoice')}</option>
                <option value="essay">{t('quiz.essayChoice')}</option>
              </select>
              <div className="relative mt-3">
                <textarea value={q.question} onChange={(e) => updateQuestion(qIdx, { question: e.target.value })} rows={2} placeholder={t('quiz.questionPlaceholder')} className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
                {q.question.length > 0 && (
                  <span className="pointer-events-none absolute bottom-1.5 right-2 text-[10px] text-slate-500">{q.question.length}</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">{t('quiz.markdownHint')}</p>
              {hasMarkdownOrMath(q.question) ? (
                <MarkdownMath content={q.question} className="mt-1 rounded-md border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-300" />
              ) : null}
              <div className="mt-3 flex flex-wrap items-end gap-4">
                <div>
                  <label className="block text-xs text-slate-400">{t('quiz.scoreLabel')}</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={typeof q.score === 'number' ? q.score : ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        updateQuestion(qIdx, { score: null });
                        return;
                      }
                      const n = Number(raw);
                      updateQuestion(qIdx, { score: Number.isFinite(n) && n >= 0 ? n : null });
                    }}
                    placeholder={t('quiz.scorePlaceholder')}
                    className="mt-1 w-32 rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400">{t('quiz.pageNumberLabel')}</label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={typeof q.page_number === 'number' ? q.page_number : ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        updateQuestion(qIdx, { page_number: null });
                        return;
                      }
                      const n = Number(raw);
                      updateQuestion(qIdx, { page_number: Number.isFinite(n) && n >= 1 ? Math.floor(n) : null });
                    }}
                    placeholder={t('quiz.pageNumberPlaceholder')}
                    className="mt-1 w-24 rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              {q.type === 'essay' ? (
                <div className="mt-3">
                  <label className="block text-xs text-slate-400">{t('quiz.referenceAnswerLabel')}</label>
                  <textarea
                    value={q.reference_answer ?? ''}
                    onChange={(e) => updateQuestion(qIdx, { reference_answer: e.target.value })}
                    rows={3}
                    placeholder={t('quiz.referenceAnswerPlaceholder')}
                    className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">{t('quiz.essayEditorHint')}</p>
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  {q.options.map((option, oIdx) => {
                    // 選項被選的人數：正解顯示「N 人選對」，其餘顯示「N 人答錯」——錯在哪個選項一眼看得出來。
                    const optionStat = showEditorAnswers && hasAnalysis ? analysisStats[qIdx]?.options[oIdx] ?? null : null;
                    const isAnswer = q.answer_indices.includes(oIdx);
                    return (
                      <div key={oIdx} className="flex items-center gap-2">
                        {showEditorAnswers ? (
                          <input type={q.type === 'single' ? 'radio' : 'checkbox'} checked={isAnswer} onChange={() => toggleAnswer(qIdx, oIdx)} />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <AutoGrowTextarea
                            value={option.text}
                            onChange={(e) => updateOption(qIdx, oIdx, e.target.value)}
                            // 只是長選項要換行顯示；選項本身維持一行，Enter 不插入換行。
                            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                            minRows={1}
                            placeholder={formatMessage('quiz.optionPlaceholder', { index: oIdx + 1 })}
                            className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
                          />
                          {hasMarkdownOrMath(option.text) ? (
                            <MarkdownMath content={option.text} className="mt-1 rounded-md border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-sm text-slate-300" />
                          ) : null}
                        </div>
                        {optionStat ? (
                          <span
                            className={`shrink-0 rounded border px-1.5 py-1 text-[11px] tabular-nums ${
                              isAnswer
                                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
                                : optionStat.count > 0
                                  ? 'border-rose-500/50 bg-rose-500/10 text-rose-200'
                                  : 'border-slate-700 bg-slate-900 text-slate-500'
                            }`}
                            title={formatMessage('quiz.analysis.optionRatio', { percent: Math.round(optionStat.ratio * 100) })}
                          >
                            {formatMessage(isAnswer ? 'quiz.analysis.optionPicked' : 'quiz.analysis.optionWrongPicked', { count: optionStat.count })}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
              {showEditorAnswers && hasAnalysis && q.type !== 'essay' ? (() => {
                const stat = analysisStats[qIdx];
                if (!stat || stat.answered + stat.unanswered === 0) return null;
                const percent = correctPercent(stat);
                return (
                  <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className={percent != null && percent >= 60 ? 'text-emerald-300' : 'text-amber-300'}>
                      {percent == null
                        ? t('quiz.analysis.noAnswers')
                        : formatMessage('quiz.analysis.correctRate', { correct: stat.correct, answered: stat.answered, percent })}
                    </span>
                    {stat.wrong > 0 ? <span className="text-rose-300">{formatMessage('quiz.analysis.wrongCount', { count: stat.wrong })}</span> : null}
                    {stat.unanswered > 0 ? <span className="text-slate-400">{formatMessage('quiz.analysis.unanswered', { count: stat.unanswered })}</span> : null}
                  </p>
                );
              })() : null}
              {showEditorAnswers && q.type !== 'essay' ? (
                <AutoGrowTextarea value={q.explanation} onChange={(e) => updateQuestion(qIdx, { explanation: e.target.value })} minRows={2} placeholder={t('quiz.explanationPlaceholder')} className="mt-3 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
              ) : null}
              {showEditorAnswers && q.type !== 'essay' && hasMarkdownOrMath(q.explanation) ? (
                <MarkdownMath content={q.explanation} className="mt-1 rounded-md border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-300" />
              ) : null}
            </div>
          ))}
          </>
          )}
        </section>
      </main>
      {reviewFullscreen ? (
        <QuizReviewFullscreen
          title={title}
          questions={questions}
          stats={hasAnalysis ? analysisStats : null}
          onClose={() => setReviewFullscreen(false)}
        />
      ) : null}
    </div>
  );
}
