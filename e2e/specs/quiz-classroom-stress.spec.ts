/**
 * 同步測驗的課堂壓力與意外模擬：45 位學生（各自獨立的瀏覽器 context、各自登入）同時作答，
 * 混入真實教室會發生的意外——長時間 idle、斷線一陣子再連回、交卷那一刻斷線、重整、關分頁再開、
 * 離開畫面（短／長）、沒設學號、晚到、同一人開兩個分頁、老師提早結束而有人還在作答。
 *
 * 目的不是「綠燈」，而是找出測驗還可能失敗的地方：每位學生的歷程、所有 /api 失敗與 JS 例外都
 * 記下來，最後以老師端的作答紀錄與「測驗中的學員」核對每個人的結果，寫成
 * artifacts/<run>/quiz-stress-report.md。違反不變式的項目以 expect.soft 標紅。
 *
 * 跑法（預設跳過，因為要 5 分鐘以上）：
 *   E2E_STRESS=1 npm run e2e -- --grep 課堂壓力
 *   E2E_STRESS=1 E2E_QUIZ_STUDENTS=60 npm run e2e -- --grep 課堂壓力
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect, RUN_DIR } from '../harness/fixtures';
import { loginAs, authHeaderFor, type E2EAccount } from '../harness/session';

const STUDENTS = Number(process.env.E2E_QUIZ_STUDENTS ?? 45);
const QUESTIONS = 10;
const LETTERS = ['A', 'B', 'C', 'D'];
const TEACHER_CLIENT = 'stress-teacher-master';

type Persona =
  | 'normal'
  | 'idle'
  | 'offline-mid'
  | 'offline-at-submit'
  | 'reload'
  | 'reopen-tab'
  | 'leave-short-then-long'
  | 'no-code'
  | 'late-joiner'
  | 'two-tabs'
  | 'straggler';

const PERSONA_CYCLE: Persona[] = [
  'normal',
  'idle',
  'offline-mid',
  'offline-at-submit',
  'reload',
  'reopen-tab',
  'leave-short-then-long',
  'no-code',
  'late-joiner',
  'two-tabs',
];

function personaFor(i: number): Persona {
  // 只想重現某一種情境時：E2E_QUIZ_PERSONA=leave-short-then-long
  const forced = process.env.E2E_QUIZ_PERSONA as Persona | undefined;
  if (forced) return forced;
  // 每 15 人有一位「老師結束時還在作答」的落後者。
  if (i % 15 === 14) return 'straggler';
  return PERSONA_CYCLE[i % PERSONA_CYCLE.length]!;
}

const codeFor = (i: number) => `S${String(i).padStart(3, '0')}`;
const optionText = (q: number, opt: number) => `Q${q}-選項${LETTERS[opt]}`;
/** 學生 i 在第 q 題選的選項——決定性，最後才能逐題核對紀錄。 */
const choiceFor = (i: number, q: number) => (i + q) % 4;
/** 正解（第 q 題）。 */
const answerKey = (q: number) => q % 4;

interface StudentLog {
  i: number;
  code: string;
  persona: Persona;
  events: Array<{ t: number; msg: string }>;
  apiFailures: Array<{ t: number; status: number; method: string; path: string; body?: string }>;
  requestFailures: Array<{ t: number; method: string; path: string; error: string }>;
  jsErrors: string[];
  /** 這位學生確實點過（勾到）的題目。 */
  answered: Set<number>;
  clickedSubmit: boolean;
  sawCompleted: boolean;
  sawLocked: boolean;
  sawSubmitFailedMessage: boolean;
  error?: string;
  screenshot?: string;
  /** 學生端最後一次讀到的同步狀態（除錯用）。 */
  lastSyncState?: string;
  syncPolls: number;
  /** 測驗開始後播放頁沒有自動導向測驗頁。 */
  notRedirected?: boolean;
  /** 交卷後在第二個分頁又重考了一次。 */
  retookInSecondTab?: boolean;
  requestCounts: Map<string, number>;
  /** 這位學生目前的分頁，失敗時截這一頁。 */
  currentPage?: Page;
}

const T0 = Date.now();
const rel = () => Math.round((Date.now() - T0) / 100) / 10;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => min + Math.floor(Math.random() * (max - min));

test.describe('同步測驗 課堂壓力與意外模擬', () => {
  test.skip(!process.env.E2E_STRESS, '壓力模擬要 5 分鐘以上，需 E2E_STRESS=1 才跑');
  test.describe.configure({ timeout: 30 * 60_000 });

  test('課堂壓力探測：學生不能自己給自己「允許重新進入」', async ({ api, evidence }) => {
    // 老師按「允許重進」是對學生的 client_id 打 POST /sync/quiz/progress {reentry_allowed:true}；
    // 這個端點只要求呼叫者是 follower，所以被鎖卷的學生用自己的登入也送得出同一個請求。
    const deckId = await api.createBlankDeck('自行重進探測');
    await api.request.patch(`/api/pdfs/${deckId}/visibility`, { ...api.as('teacher'), data: { visibility: 'public' } });
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '探測',
      questions: [{ id: 'q1', type: 'single', question: 'x?', options: [{ text: 'a' }, { text: 'b' }], answer_indices: [0] }],
      record_camera: false,
    });
    await api.post(`/api/pdfs/${deckId}/sync/join`, { client_id: 'probe-teacher' });
    await api.request.post(`/api/pdfs/${deckId}/sync/state`, {
      ...api.as('teacher'),
      data: { client_id: 'probe-teacher', page_number: 1, is_playing: false, current_time: 0, quiz_mode: true, active_quiz_id: quiz.id, quiz_session_reset: true },
    });
    const student = api.as('student');
    await api.request.post(`/api/pdfs/${deckId}/sync/share-join`, { ...student, data: { client_id: 'probe-student' } });

    evidence.step('被鎖卷的學生自己送 reentry_allowed:true');
    const self = await api.request.post(`/api/pdfs/${deckId}/sync/quiz/progress`, {
      ...student,
      data: { client_id: 'probe-student', user_code: 'S999', quiz_id: quiz.id, answered_count: 0, total_questions: 1, submitted: false, reentry_allowed: true },
    });
    const state = (await (await api.request.get(`/api/pdfs/${deckId}/sync/state?client_id=probe-student`, student)).json()) as { quiz_allow_reentry: boolean };
    evidence.note('結果', { status: self.status(), quiz_allow_reentry: state.quiz_allow_reentry });
    expect(state.quiz_allow_reentry, '學生不該能自行取得重進許可（老師專屬操作）').toBe(false);
  });

  test('課堂壓力：45 位學生同時作答並混合各種意外', async ({ browser, api, stack, evidence }) => {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    const req = api.request;

    // ---------- 老師佈置 ----------
    evidence.step('老師建立簡報、公開、建立 10 題單選測驗（嚴格防弊、不錄影）');
    const deckId = await api.createBlankDeck('課堂壓力測驗');
    // 真實課堂的簡報有很多頁；只有一頁的空白簡報在某些載入時序上會走不同的路。
    for (let k = 0; k < 4; k++) await api.post(`/api/pdfs/${deckId}/pages`, { after_page_number: k + 1 });
    const vis = await req.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } });
    expect(vis.ok(), `公開簡報失敗 ${vis.status()}`).toBe(true);

    const questions = Array.from({ length: QUESTIONS }, (_, k) => {
      const q = k + 1;
      return {
        id: `q${q}`,
        type: 'single',
        question: `第 ${q} 題：哪一個是正確答案？`,
        options: LETTERS.map((_, opt) => ({ text: optionText(q, opt) })),
        answer_indices: [answerKey(q)],
      };
    });
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '壓力小考',
      questions,
      record_camera: false,
      strict_proctor: true,
      shuffle_questions: false,
      is_public: false,
    });
    const quizId = quiz.id;
    const share = await api.post<{ share_url: string }>(`/api/pdfs/${deckId}/share`, { access: 'read_only' });
    const shareUrl = share.share_url.replace(/^.*?\/#/, '/#');
    evidence.note('share_url', shareUrl);

    // 老師取得主控權並像真的分頁一樣持續輪詢（續租）。
    let seq = 1;
    await api.post(`/api/pdfs/${deckId}/sync/join`, { client_id: TEACHER_CLIENT });
    const pushState = (extra: Record<string, unknown>) =>
      req.post(`/api/pdfs/${deckId}/sync/state`, {
        ...teacherHeaders,
        data: { client_id: TEACHER_CLIENT, page_number: 1, is_playing: false, current_time: 0, seq: seq++, ...extra },
      });
    type ProgressRow = { client_id: string; code: string | null; answered_count: number; submitted: boolean; reentry_allowed: boolean; leaves: unknown[]; updated_at: string };
    type TeacherState = { quiz_progress: ProgressRow[]; quiz_session_id: string | null; online_count: number };
    let teacherAlive = true;
    let lastTeacherState: TeacherState | null = null;
    const teacherLoop = (async () => {
      while (teacherAlive) {
        try {
          const res = await req.get(`/api/pdfs/${deckId}/sync/state?client_id=${TEACHER_CLIENT}`, teacherHeaders);
          if (res.ok()) lastTeacherState = (await res.json()) as TeacherState;
        } catch {
          /* 老師的輪詢失敗不影響學生 */
        }
        await sleep(1200);
      }
    })();

    // 老師端「允許重新進入」——按代碼找名單上最新的一列，跟 QuizBuilderPage 的按鈕送一樣的請求。
    const allowReentry = async (code: string, log: StudentLog): Promise<void> => {
      for (let tries = 0; tries < 20; tries++) {
        const rows = (lastTeacherState?.quiz_progress ?? []).filter((r) => r.code === code);
        const row = rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
        if (row) {
          const res = await req.post(`/api/pdfs/${deckId}/sync/quiz/progress`, {
            ...teacherHeaders,
            data: { client_id: row.client_id, quiz_id: quizId, answered_count: row.answered_count, total_questions: QUESTIONS, submitted: false, reentry_allowed: true },
          });
          log.events.push({ t: rel(), msg: `老師對 ${row.client_id} 按「允許重進」→ ${res.status()}（名單上同代碼 ${rows.length} 列）` });
          return;
        }
        await sleep(1000);
      }
      log.events.push({ t: rel(), msg: '老師名單上找不到這位學生，無法允許重進' });
    };

    // ---------- 學生 ----------
    const logs: StudentLog[] = Array.from({ length: STUDENTS }, (_, i) => ({
      i,
      code: codeFor(i),
      persona: personaFor(i),
      events: [],
      apiFailures: [],
      requestFailures: [],
      jsErrors: [],
      answered: new Set<number>(),
      clickedSubmit: false,
      sawCompleted: false,
      sawLocked: false,
      sawSubmitFailedMessage: false,
      syncPolls: 0,
      requestCounts: new Map(),
    }));

    const contexts: BrowserContext[] = [];
    const openStudent = async (log: StudentLog): Promise<{ ctx: BrowserContext; page: Page }> => {
      const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 }, acceptDownloads: true });
      contexts.push(ctx);
      const account: E2EAccount = { sub: `stress-student-${log.i}`, email: `s${log.i}@e2e.local`, name: `學生${log.i}` };
      await loginAs(ctx, account, stack.baseUrl);
      const code = log.persona === 'no-code' ? null : log.code;
      await ctx.addInitScript((c) => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.content_language', 'zh-TW');
        if (c && !window.localStorage.getItem('makeslide.user_code')) window.localStorage.setItem('makeslide.user_code', c);
      }, code);
      if (process.env.E2E_QUIZ_DEBUG) await ctx.addInitScript(() => window.localStorage.setItem('makeslide.debug', '1'));
      const page = await ctx.newPage();
      instrument(page, log);
      return { ctx, page };
    };

    const instrument = (page: Page, log: StudentLog) => {
      log.currentPage = page;
      page.on('response', async (res) => {
        const url = new URL(res.url());
        if (url.pathname.endsWith('/sync/state') && res.request().method() === 'GET' && res.ok()) {
          log.syncPolls += 1;
          try {
            const st = (await res.json()) as Record<string, unknown>;
            log.lastSyncState = JSON.stringify({ role: st.role, quiz_mode: st.quiz_mode, active_quiz_id: st.active_quiz_id, quiz_session_id: st.quiz_session_id, quiz_allow_reentry: st.quiz_allow_reentry, page: url.pathname.includes('quizzes') ? 'quiz' : 'play' });
          } catch { /* ignore */ }
        }
        if (!url.pathname.startsWith('/api/') || res.status() < 400) return;
        let body: string | undefined;
        try { body = (await res.text()).slice(0, 200); } catch { body = undefined; }
        log.apiFailures.push({ t: rel(), status: res.status(), method: res.request().method(), path: url.pathname, body });
      });
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (!url.pathname.startsWith('/api/')) return;
        const key = `${r.method()} ${url.pathname.replace(/\/pdfs\/[^/]+/, '/pdfs/:id')}`;
        log.requestCounts.set(key, (log.requestCounts.get(key) ?? 0) + 1);
      });
      page.on('requestfailed', (r) => {
        const url = new URL(r.url());
        if (!url.pathname.startsWith('/api/')) return;
        log.requestFailures.push({ t: rel(), method: r.method(), path: url.pathname, error: r.failure()?.errorText ?? '?' });
      });
      page.on('pageerror', (err) => log.jsErrors.push(`${rel()}s ${err.message}`));
      if (process.env.E2E_QUIZ_DEBUG) {
        let n = 0;
        page.on('console', (m) => {
          const text = m.text();
          if (n++ < 40) say(log, `console.${m.type()}: ${text.slice(0, 200)}`);
        });
      }
    };

    const say = (log: StudentLog, msg: string) => log.events.push({ t: rel(), msg });

    const goToQuiz = async (page: Page, log: StudentLog) => {
      const auto = await page.waitForURL(/\/quizzes/, { timeout: 20_000 }).then(() => true, () => false);
      if (auto) {
        say(log, '被自動導向測驗頁');
        return;
      }
      log.notRedirected = true;
      say(log, `20 秒內沒有被自動導向測驗頁（播放頁同步輪詢 ${log.syncPolls} 次），改由學生自己開測驗頁`);
      await page.goto(`/#/play/${deckId}/quizzes`);
    };

    const agreeButton = (page: Page) => page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });

    /** 從規則畫面進到作答：沒有代碼時先填代碼。 */
    const passGate = async (page: Page, log: StudentLog) => {
      await expect(agreeButton(page)).toBeVisible({ timeout: 60_000 });
      const codeInput = page.getByLabel('請輸入使用者代碼才能開始測驗');
      if (await codeInput.isVisible().catch(() => false)) {
        say(log, '規則畫面要求輸入使用者代碼');
        await codeInput.fill(log.code);
      }
      await expect(agreeButton(page)).toBeEnabled({ timeout: 30_000 });
      await agreeButton(page).click();
      await expect(page.getByRole('radio', { name: optionText(1, 0), exact: true })).toBeVisible({ timeout: 30_000 });
      say(log, '進入作答');
    };

    const answer = async (page: Page, log: StudentLog, from: number, to: number) => {
      for (let q = from; q <= to; q++) {
        await page.getByRole('radio', { name: optionText(q, choiceFor(log.i, q)), exact: true }).check({ timeout: 30_000 });
        log.answered.add(q);
        await sleep(jitter(200, 1200));
      }
    };

    /** 模擬切到別的 App／分頁：document.hidden + blur，ms 後回來。 */
    const leaveFor = async (page: Page, ms: number) => {
      const flip = (hidden: boolean) =>
        page.evaluate((h) => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new Event(h ? 'blur' : 'focus'));
        }, hidden);
      await flip(true);
      await sleep(ms);
      await flip(false);
      await sleep(300);
      const overlay = await proctorOverlay(page);
      const back = page.getByRole('button', { name: '返回全螢幕繼續作答' });
      if (await back.isVisible().catch(() => false)) await back.click().catch(() => undefined);
      return overlay;
    };

    /** 目前監考畫面顯示哪一種狀態（離開倒數／最後警告／已鎖卷／無）。 */
    const proctorOverlay = async (page: Page): Promise<string> => {
      for (const [label, text] of [['已鎖卷', '本次測驗已結束'], ['最後警告', '偵測到離開測驗畫面'], ['離開倒數', '你已離開測驗畫面']] as const) {
        if (await page.getByText(text).first().isVisible().catch(() => false)) return label;
      }
      return '無';
    };

    const submit = async (page: Page, log: StudentLog, opts: { expectCompleted?: boolean } = {}) => {
      await page.getByRole('button', { name: '完成作答並離開' }).click({ timeout: 30_000 });
      await page.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ }).click({ timeout: 15_000 });
      log.clickedSubmit = true;
      say(log, '按下交卷');
      if (opts.expectCompleted !== false) {
        await expect(page.getByText('你已完成作答')).toBeVisible({ timeout: 30_000 });
        log.sawCompleted = true;
      }
    };

    const watchSubmitFailure = async (page: Page, log: StudentLog) => {
      if (await page.getByText(/作答記錄上傳失敗/).isVisible().catch(() => false)) log.sawSubmitFailedMessage = true;
    };

    let quizStarted = false;
    const waitQuizStarted = async () => { while (!quizStarted) await sleep(200); };
    let quizEnded = false;

    const journey = async (log: StudentLog) => {
      try {
        if (log.persona === 'late-joiner') {
          await waitQuizStarted();
          await sleep(jitter(5_000, 20_000));
        } else {
          await sleep(jitter(0, 8_000)); // 學生陸續進教室
        }
        const { ctx, page } = await openStudent(log);
        say(log, '開啟分享連結');
        await page.goto(shareUrl);
        // 測驗開始後 PlayPage 應自動導向測驗頁；等不到就像學生一樣自己點進測驗頁，並記下來。
        await waitQuizStarted();
        await goToQuiz(page, log);

        let extra: Page | null = null;
        if (log.persona === 'two-tabs') {
          extra = await ctx.newPage();
          instrument(extra, log);
          await extra.goto(shareUrl);
          await goToQuiz(extra, log);
          say(log, '同一位學生又開了第二個分頁');
        }

        await passGate(page, log);
        let p = page;

        switch (log.persona) {
          case 'normal':
          case 'no-code':
          case 'late-joiner':
          case 'two-tabs':
            await answer(p, log, 1, QUESTIONS);
            await submit(p, log);
            if (extra) {
              await sleep(3_000);
              const canRestart = await agreeButton(extra).isEnabled().catch(() => false);
              say(log, `交卷後第二個分頁：${canRestart ? '仍停在規則畫面、可以再按「開始測驗」' : await proctorOverlay(extra)}`);
              if (canRestart) {
                // 交卷後在另一個分頁重新作答：選全部正確答案再交一次，看伺服器收不收。
                await agreeButton(extra).click();
                const started = await extra.getByRole('radio', { name: optionText(1, 0), exact: true }).isVisible({ timeout: 10_000 }).catch(() => false);
                if (started) {
                  for (let q = 1; q <= QUESTIONS; q++) {
                    await extra.getByRole('radio', { name: optionText(q, answerKey(q)), exact: true }).check();
                  }
                  await submit(extra, log, { expectCompleted: false });
                  log.retookInSecondTab = true;
                  say(log, '在第二個分頁用全對答案重新交卷');
                } else {
                  say(log, `第二個分頁按下開始後：${await proctorOverlay(extra)}`);
                }
              }
            }
            break;

          case 'idle':
            await answer(p, log, 1, 4);
            say(log, '開始 idle 70 秒（超過 30 秒的連線逾時）');
            await sleep(70_000);
            await answer(p, log, 5, QUESTIONS);
            await submit(p, log);
            break;

          case 'offline-mid':
            await answer(p, log, 1, 3);
            await ctx.setOffline(true);
            say(log, '斷線（40 秒），斷線期間繼續作答');
            await answer(p, log, 4, 6);
            await sleep(35_000);
            await ctx.setOffline(false);
            say(log, '重新連線');
            await sleep(5_000);
            await answer(p, log, 7, QUESTIONS);
            await submit(p, log);
            break;

          case 'offline-at-submit':
            await answer(p, log, 1, QUESTIONS);
            await ctx.setOffline(true);
            say(log, '交卷前一刻斷線');
            await submit(p, log, { expectCompleted: false });
            await sleep(8_000); // 超過前端 3 次 × 1.5 秒的重試
            await watchSubmitFailure(p, log);
            log.sawCompleted = await p.getByText('你已完成作答').isVisible().catch(() => false);
            await ctx.setOffline(false);
            say(log, `重新連線（畫面${log.sawSubmitFailedMessage ? '有' : '沒有'}顯示上傳失敗，${log.sawCompleted ? '顯示' : '未顯示'}「你已完成作答」）`);
            await sleep(20_000); // 看連回後會不會自己補送
            break;

          case 'reload':
            await answer(p, log, 1, 5);
            say(log, '作答中重新整理頁面');
            await p.reload();
            await expect(p.getByText('本次測驗已結束')).toBeVisible({ timeout: 30_000 });
            log.sawLocked = true;
            say(log, '重整後被鎖住（畫面寫「因多次離開測驗畫面，系統已自動交卷」）');
            await allowReentry(log.code, log);
            await passGate(p, log);
            await answer(p, log, 6, QUESTIONS);
            await submit(p, log);
            break;

          case 'reopen-tab':
            await answer(p, log, 1, 5);
            say(log, '關掉分頁，10 秒後從分享連結重開（新的 client_id）');
            await p.close();
            await sleep(10_000);
            p = await ctx.newPage();
            instrument(p, log);
            await p.goto(shareUrl);
            await goToQuiz(p, log);
            await expect(p.getByText('本次測驗已結束')).toBeVisible({ timeout: 30_000 });
            log.sawLocked = true;
            say(log, '重開後被鎖住');
            await allowReentry(log.code, log);
            await passGate(p, log);
            await answer(p, log, 6, QUESTIONS);
            await submit(p, log);
            break;

          case 'leave-short-then-long':
            await answer(p, log, 1, 3);
            say(log, '切走 5 秒（寬限內）');
            say(log, `回來後畫面：${await leaveFor(p, 5_000)}（應為「無」）`);
            await answer(p, log, 4, 6);
            say(log, '切走 12 秒（記一次違規）');
            say(log, `回來後畫面：${await leaveFor(p, 12_000)}（應為「最後警告」）`);
            await answer(p, log, 7, 7);
            say(log, '再切走 12 秒（應被自動交卷並鎖定）');
            say(log, `回來後畫面：${await leaveFor(p, 12_000)}（應為「已鎖卷」）`);
            await expect(p.getByText('本次測驗已結束')).toBeVisible({ timeout: 20_000 });
            log.sawLocked = true;
            say(log, '被自動交卷並鎖定');
            break;

          case 'straggler':
            await answer(p, log, 1, 3);
            say(log, '作答很慢，老師結束時還沒交卷');
            while (!quizEnded) await sleep(500);
            await sleep(8_000);
            await watchSubmitFailure(p, log);
            say(log, `老師結束後畫面：${(await p.locator('body').innerText()).slice(0, 120).replace(/\s+/g, ' ')}`);
            break;
        }
      } catch (err) {
        log.error = err instanceof Error ? err.message.split('\n').slice(0, 3).join(' ') : String(err);
        say(log, `失敗：${log.error}`);
        const page = log.currentPage && !log.currentPage.isClosed() ? log.currentPage : undefined;
        say(log, `請求統計 ${JSON.stringify([...log.requestCounts.entries()])}`);
        say(log, `同步輪詢 ${log.syncPolls} 次，最後狀態 ${log.lastSyncState ?? '（無）'}，網址 ${page?.url() ?? '—'}`);
        if (page) {
          const file = path.join(RUN_DIR, 'quiz-stress', `student-${log.i}.png`);
          await fs.mkdir(path.dirname(file), { recursive: true });
          await page.screenshot({ path: file }).catch(() => undefined);
          log.screenshot = file;
        }
      }
    };

    // ---------- 開始 ----------
    evidence.step(`${STUDENTS} 位學生陸續開啟分享連結`);
    const journeys = logs.map((log) => journey(log));
    await sleep(15_000);

    evidence.step('老師按「開始測驗」');
    const start = await pushState({ quiz_mode: true, active_quiz_id: quizId, quiz_show_answers: false, quiz_session_reset: true });
    expect(start.ok()).toBe(true);
    quizStarted = true;

    // 等所有「會自己結束」的歷程跑完，再由老師結束測驗（落後者此時還在作答）。
    const selfFinishing = logs.filter((l) => l.persona !== 'straggler');
    const deadline = Date.now() + 15 * 60_000;
    while (Date.now() < deadline) {
      const done = selfFinishing.every((l) => l.error || l.sawCompleted || l.sawLocked && l.persona === 'leave-short-then-long' || (l.persona === 'offline-at-submit' && l.clickedSubmit && l.events.some((e) => e.msg.startsWith('重新連線'))));
      if (done) break;
      await sleep(2_000);
    }
    await sleep(25_000);
    // 在 async 迴圈裡指派，TS 的控制流分析看不到，這裡明確標回型別。
    const finalTeacherState = lastTeacherState as TeacherState | null;
    const progressBeforeEnd: ProgressRow[] = finalTeacherState?.quiz_progress ?? [];
    const sessionId = finalTeacherState?.quiz_session_id ?? null;

    evidence.step('老師按「結束」');
    const end = await pushState({ quiz_mode: false, active_quiz_id: null, quiz_show_answers: false });
    expect(end.ok()).toBe(true);
    quizEnded = true;
    await Promise.all(journeys);
    teacherAlive = false;
    await teacherLoop;

    // ---------- 核對 ----------
    const attemptsRes = await api.get<{ sessions: Array<{ session_id: string; attempts: Array<{ client_id: string; code: string | null; answers: Record<string, number[]>; score: number | null; session_id: string }> }> }>(
      `/api/pdfs/${deckId}/quizzes/${quizId}/attempts`,
    );
    const attempts = attemptsRes.sessions.flatMap((s) => s.attempts);
    const byCode = new Map<string, typeof attempts>();
    for (const a of attempts) {
      const key = a.code ?? `(no code) ${a.client_id}`;
      byCode.set(key, [...(byCode.get(key) ?? []), a]);
    }

    const findings: string[] = [];
    const perStudent: string[] = [];
    for (const log of logs) {
      const mine = byCode.get(log.code) ?? [];
      const latest = mine[0];
      const recorded = latest ? Object.keys(latest.answers).filter((k) => (latest.answers[k] ?? []).length > 0).length : 0;
      const mismatched = latest
        ? [...log.answered].filter((q) => (latest.answers[`q${q}`] ?? [])[0] !== choiceFor(log.i, q))
        : [];
      const rows = progressBeforeEnd.filter((r) => r.code === log.code);
      const problems: string[] = [];
      if (log.error) problems.push(`歷程中斷：${log.error}`);
      if (log.jsErrors.length) problems.push(`JS 例外 ${log.jsErrors.length} 個`);
      if (mine.length === 0 && log.answered.size > 0) problems.push('**沒有作答紀錄**');
      if (mine.length > 1) problems.push(`同一代碼有 ${mine.length} 筆作答紀錄`);
      if (mismatched.length) problems.push(`紀錄與實際勾選不符：第 ${mismatched.join('、')} 題`);
      if (latest && recorded < log.answered.size) problems.push(`紀錄只有 ${recorded} 題，學生勾了 ${log.answered.size} 題`);
      if (rows.length === 0) problems.push('老師的「測驗中的學員」沒有這位學生');
      if (rows.length > 1) problems.push(`老師名單上同一代碼有 ${rows.length} 列`);
      if (log.retookInSecondTab) problems.push(`交卷後還能在第二個分頁重考（紀錄 ${mine.length} 筆，最後分數 ${latest?.score ?? '—'}）`);
      if (log.persona === 'offline-at-submit' && log.sawCompleted && mine.length === 0) problems.push('畫面顯示「你已完成作答」但伺服器沒有紀錄');
      perStudent.push(
        `| ${log.code} | ${log.persona} | ${log.answered.size} | ${mine.length} | ${latest?.score ?? '—'} | ${rows.length} | ${problems.join('；') || 'OK'} |`,
      );
      for (const pr of problems) findings.push(`${log.code}（${log.persona}）：${pr}`);
      expect.soft(problems, `${log.code}（${log.persona}）`).toEqual([]);
    }
    const notRedirected = logs.filter((l) => l.notRedirected).map((l) => l.code);
    expect.soft(notRedirected, '測驗開始後應自動導向測驗頁').toEqual([]);
    if (notRedirected.length) findings.unshift(`測驗開始後播放頁沒有自動把學生導向測驗頁：${notRedirected.length}/${logs.length} 位（${notRedirected.join('、')}）`);
    const unknownCodes = [...byCode.keys()].filter((k) => !logs.some((l) => l.code === k));
    if (unknownCodes.length) findings.push(`有不屬於任何學生代碼的作答紀錄：${unknownCodes.join('、')}`);

    // 依失敗路徑彙總 /api 錯誤。
    const apiSummary = new Map<string, number>();
    for (const log of logs) {
      for (const f of log.apiFailures) {
        const key = `${f.method} ${f.path.replace(deckId, ':id').replace(/\/quizzes\/\d+/, '/quizzes/:qid')} → ${f.status}`;
        apiSummary.set(key, (apiSummary.get(key) ?? 0) + 1);
      }
    }
    const reqFailSummary = new Map<string, number>();
    for (const log of logs) {
      for (const f of log.requestFailures) {
        const key = `${f.method} ${f.path.replace(deckId, ':id').replace(/\/quizzes\/\d+/, '/quizzes/:qid')} (${f.error})`;
        reqFailSummary.set(key, (reqFailSummary.get(key) ?? 0) + 1);
      }
    }
    const backendErrors = stack.allLogs().filter((l) => l.level === 'error' || l.level === 'fatal');

    const report = [
      `# 同步測驗 課堂壓力模擬報告`,
      ``,
      `- 學生數：${STUDENTS}；題數：${QUESTIONS}；嚴格防弊：是；錄影：否`,
      `- 測驗場次：${sessionId}`,
      `- 作答紀錄：${attempts.length} 筆（${byCode.size} 個代碼）`,
      `- 老師結束前「測驗中的學員」：${progressBeforeEnd.length} 列`,
      `- 後端 error log：${backendErrors.length} 行`,
      ``,
      `## 發現（${findings.length}）`,
      ``,
      ...(findings.length ? findings.map((f) => `- ${f}`) : ['- 無']),
      ``,
      `## 每位學生`,
      ``,
      `| 代碼 | 情境 | 勾選題數 | 紀錄筆數 | 分數 | 名單列數 | 問題 |`,
      `|---|---|---|---|---|---|---|`,
      ...perStudent,
      ``,
      `## /api 失敗回應（依路徑）`,
      ``,
      ...([...apiSummary.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `- ${k}：${n} 次`)),
      ``,
      `## 未送達的請求（斷線期間）`,
      ``,
      ...([...reqFailSummary.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `- ${k}：${n} 次`)),
      ``,
      `## 後端 error log（前 20 行）`,
      ``,
      ...backendErrors.slice(0, 20).map((l) => `- ${l.msg}: ${l.raw.slice(0, 300)}`),
      ``,
      `## 歷程`,
      ``,
      ...logs.flatMap((l) => [
        `### ${l.code}（${l.persona}）`,
        ...l.events.map((e) => `- ${e.t}s ${e.msg}`),
        ...l.jsErrors.map((e) => `- JS 例外：${e}`),
        ...(l.screenshot ? [`- 截圖：${l.screenshot}`] : []),
        ``,
      ]),
    ].join('\n');
    const reportPath = path.join(RUN_DIR, 'quiz-stress-report.md');
    await fs.writeFile(reportPath, report, 'utf8');
    evidence.note('report', reportPath);

    await Promise.all(contexts.map((c) => c.close().catch(() => undefined)));
  });
});
