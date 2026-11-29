/**
 * 作答鎖（docs/quiz-robustness-fixes.md #9）：學生進入作答後，「上一頁」手勢、連按上一頁、或網址被改掉，
 * 都要留在測驗頁、已作答的內容都在、也不能被當成重新進入而鎖卷；交卷後解除，老師結束測驗時照常被帶回
 * 播放頁。另外核對作答過程中伺服器上有作答草稿（#16）。
 *
 * 跑法：npm run e2e -- --grep 作答鎖 --project desktop
 */
import type { Browser, Page } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor } from '../harness/session';

const TEACHER_CLIENT = 'navlock-teacher';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test.describe('作答鎖', () => {
  test.describe.configure({ timeout: 5 * 60_000 });

  test('作答中按上一頁、連按上一頁、改網址都留在測驗頁且答案還在；交卷後解除', async ({ browser, api, stack, evidence }) => {
    const teacher = { headers: authHeaderFor('teacher') };
    const req = api.request;

    evidence.step('老師建立公開簡報與 3 題單選測驗（嚴格防弊、不錄影），開始測驗');
    const deckId = await api.createBlankDeck('作答鎖測試');
    const vis = await req.patch(`/api/pdfs/${deckId}/visibility`, { ...teacher, data: { visibility: 'public' } });
    expect(vis.ok()).toBe(true);
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '作答鎖小考',
      questions: [1, 2, 3].map((q) => ({
        id: `q${q}`,
        type: 'single',
        question: `第 ${q} 題`,
        options: ['A', 'B', 'C'].map((l) => ({ text: `Q${q}-${l}` })),
        answer_indices: [0],
      })),
      record_camera: false,
      strict_proctor: true,
      is_public: false,
    });
    let seq = 1;
    await api.post(`/api/pdfs/${deckId}/sync/join`, { client_id: TEACHER_CLIENT });
    const pushState = (extra: Record<string, unknown>) =>
      req.post(`/api/pdfs/${deckId}/sync/state`, {
        ...teacher,
        data: { client_id: TEACHER_CLIENT, page_number: 1, is_playing: false, current_time: 0, seq: seq++, ...extra },
      });
    expect((await pushState({ quiz_mode: true, active_quiz_id: quiz.id, quiz_show_answers: false, quiz_session_reset: true })).ok()).toBe(true);
    let teacherAlive = true;
    const teacherLoop = (async () => {
      while (teacherAlive) {
        await req.get(`/api/pdfs/${deckId}/sync/state?client_id=${TEACHER_CLIENT}`, teacher).catch(() => undefined);
        await sleep(1500);
      }
    })();

    const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 } });
    try {
      await loginAs(ctx, 'student', stack.baseUrl);
      await ctx.addInitScript(() => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.content_language', 'zh-TW');
        if (!window.localStorage.getItem('makeslide.user_code')) window.localStorage.setItem('makeslide.user_code', 'S123');
      });
      const page: Page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));

      evidence.step('學生先在首頁，再進到測驗頁（站內換頁，上一頁會回首頁）並開始作答');
      await page.goto('/#/');
      await page.waitForLoadState('domcontentloaded');
      await page.goto(`/#/play/${deckId}/quizzes`);
      const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
      await expect(agree).toBeEnabled({ timeout: 60_000 });
      await agree.click();
      const radio = (q: number, l: string) => page.getByRole('radio', { name: `Q${q}-${l}`, exact: true });
      await radio(1, 'A').check();
      await radio(2, 'B').check();

      const assertStillAnswering = async (label: string) => {
        await sleep(1200);
        await expect(page, `${label}：網址回到測驗頁`).toHaveURL(new RegExp(`/play/${deckId}/quizzes`));
        await expect(radio(1, 'A'), `${label}：第 1 題的答案還在`).toBeChecked();
        await expect(radio(2, 'B'), `${label}：第 2 題的答案還在`).toBeChecked();
        await expect(page.getByText('本次測驗已結束'), `${label}：不能被鎖卷`).toHaveCount(0);
      };

      evidence.step('按一次上一頁');
      await page.goBack().catch(() => undefined);
      await assertStillAnswering('上一頁');

      evidence.step('連按三次上一頁');
      for (let k = 0; k < 3; k++) await page.evaluate(() => window.history.back());
      await assertStillAnswering('連按上一頁');

      evidence.step('網址被改成首頁（站內連結、手動改 hash）');
      await page.evaluate(() => { window.location.hash = '#/'; });
      await assertStillAnswering('改網址');

      evidence.step('作答繼續可用，伺服器上有作答草稿');
      await radio(3, 'C').check();
      await sleep(2500);
      const draft = await page.evaluate(async ({ deckId, quizId }) => {
        const clientId = window.sessionStorage.getItem(`makeslide.sync.client.${deckId}`) ?? '';
        const state = await (await fetch(`api/pdfs/${deckId}/sync/state?client_id=${encodeURIComponent(clientId)}`)).json() as { quiz_session_id: string };
        const res = await fetch(`api/pdfs/${deckId}/quizzes/${quizId}/draft?client_id=${encodeURIComponent(clientId)}&session_id=${encodeURIComponent(state.quiz_session_id)}`);
        return res.ok ? ((await res.json()) as { answers: Record<string, number[]> }).answers : null;
      }, { deckId, quizId: quiz.id });
      evidence.note('伺服器上的草稿', draft);
      expect(draft).toEqual({ q1: [0], q2: [1], q3: [2] });

      evidence.step('交卷後解除作答鎖：上一頁可以離開測驗頁');
      await page.getByRole('button', { name: '完成作答並離開' }).click();
      await page.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ }).click();
      await expect(page.getByText('你已完成作答')).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => { window.location.hash = '#/'; });
      await sleep(1200);
      await expect(page).not.toHaveURL(/\/quizzes/);

      expect(errors, '沒有 JS 例外').toEqual([]);
    } finally {
      teacherAlive = false;
      await teacherLoop;
      await ctx.close();
    }
  });

  test('作答中老師結束測驗：作答鎖放行，學生回到播放頁，答案已交到伺服器', async ({ browser, api, stack, evidence }) => {
    const teacher = { headers: authHeaderFor('teacher') };
    const req = api.request;
    const deckId = await api.createBlankDeck('作答鎖結束測試');
    expect((await req.patch(`/api/pdfs/${deckId}/visibility`, { ...teacher, data: { visibility: 'public' } })).ok()).toBe(true);
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '結束測試',
      questions: [1, 2].map((q) => ({
        id: `q${q}`,
        type: 'single',
        question: `第 ${q} 題`,
        options: ['A', 'B'].map((l) => ({ text: `E${q}-${l}` })),
        answer_indices: [0],
      })),
      record_camera: false,
      strict_proctor: true,
    });
    let seq = 1;
    await api.post(`/api/pdfs/${deckId}/sync/join`, { client_id: TEACHER_CLIENT });
    const pushState = (extra: Record<string, unknown>) =>
      req.post(`/api/pdfs/${deckId}/sync/state`, {
        ...teacher,
        data: { client_id: TEACHER_CLIENT, page_number: 1, is_playing: false, current_time: 0, seq: seq++, ...extra },
      });
    expect((await pushState({ quiz_mode: true, active_quiz_id: quiz.id, quiz_show_answers: false, quiz_session_reset: true })).ok()).toBe(true);

    const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 } });
    try {
      await loginAs(ctx, 'student', stack.baseUrl);
      await ctx.addInitScript(() => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.user_code', 'S456');
      });
      const page = await ctx.newPage();
      await page.goto(`/#/play/${deckId}/quizzes`);
      const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
      await expect(agree).toBeEnabled({ timeout: 60_000 });
      await agree.click();
      await page.getByRole('radio', { name: 'E1-A', exact: true }).check();
      await sleep(2500);

      evidence.step('老師結束測驗');
      expect((await pushState({ quiz_mode: false, active_quiz_id: null, quiz_show_answers: false })).ok()).toBe(true);
      await expect(page).toHaveURL(new RegExp(`/play/${deckId}(\\?|$)`), { timeout: 20_000 });

      const history = await api.get<{ sessions: Array<{ attempts: Array<{ code: string | null; answers: Record<string, number[]> }> }> }>(
        `/api/pdfs/${deckId}/quizzes/${quiz.id}/attempts`,
      );
      const attempts = history.sessions.flatMap((s) => s.attempts);
      evidence.note('作答紀錄', attempts);
      expect(attempts.length).toBe(1);
      expect(attempts[0]?.answers).toEqual({ q1: [0] });
    } finally {
      await ctx.close();
    }
  });

  // docs/quiz-robustness-fixes.md #13：分享連結進來的學生，播放頁原本從不輪詢同步狀態，測驗開始時不會被導向測驗頁。
  test('分享連結進來的學生：老師開始測驗後自動進到測驗頁', async ({ browser, api, stack, evidence }) => {
    const teacher = { headers: authHeaderFor('teacher') };
    const req = api.request;
    const deckId = await api.createBlankDeck('分享連結自動進測驗');
    for (let k = 0; k < 2; k++) await api.post(`/api/pdfs/${deckId}/pages`, { after_page_number: k + 1 });
    // 公開簡報（與課堂壓力模擬相同）。私人簡報經分享連結進來的學生，測驗頁讀不到題目是另一個問題（#18）。
    expect((await req.patch(`/api/pdfs/${deckId}/visibility`, { ...teacher, data: { visibility: 'public' } })).ok()).toBe(true);
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '自動導向',
      questions: [{ id: 'q1', type: 'single', question: 'x?', options: [{ text: 'R-A' }, { text: 'R-B' }], answer_indices: [0] }],
      record_camera: false,
      is_public: false,
    });
    const share = await api.post<{ share_url: string }>(`/api/pdfs/${deckId}/share`, { access: 'read_only' });
    const shareUrl = share.share_url.replace(/^.*?\/#/, '/#');
    let seq = 1;
    await api.post(`/api/pdfs/${deckId}/sync/join`, { client_id: TEACHER_CLIENT });
    const pushState = (extra: Record<string, unknown>) =>
      req.post(`/api/pdfs/${deckId}/sync/state`, {
        ...teacher,
        data: { client_id: TEACHER_CLIENT, page_number: 1, is_playing: false, current_time: 0, seq: seq++, ...extra },
      });
    expect((await pushState({})).ok()).toBe(true);

    const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 } });
    try {
      await loginAs(ctx, 'student', stack.baseUrl);
      await ctx.addInitScript(() => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.user_code', 'S789');
      });
      const page = await ctx.newPage();
      let polls = 0;
      page.on('request', (r) => { if (r.method() === 'GET' && r.url().includes('/sync/state')) polls += 1; });
      evidence.step('學生開啟分享連結（播放頁）');
      await page.goto(shareUrl);
      await sleep(4000);
      evidence.note('播放頁 4 秒內的同步輪詢次數', polls);
      expect(polls, '播放頁要輪詢同步狀態').toBeGreaterThan(3);

      evidence.step('老師開始測驗');
      expect((await pushState({ quiz_mode: true, active_quiz_id: quiz.id, quiz_show_answers: false, quiz_session_reset: true })).ok()).toBe(true);
      await expect(page).toHaveURL(new RegExp(`/play/${deckId}/quizzes`), { timeout: 20_000 });
      await expect(page.getByRole('button', { name: '我已閱讀並同意，開始測驗' })).toBeVisible({ timeout: 30_000 });
    } finally {
      await ctx.close();
    }
  });

  // docs/quiz-robustness-fixes.md #18：私人簡報經分享連結進來的學生，測驗頁的請求沒帶分享 token，讀不到題目。
  test('私人簡報經分享連結進來的學生可以作答並交卷', async ({ browser, api, stack, evidence }) => {
    const teacher = { headers: authHeaderFor('teacher') };
    const req = api.request;
    const deckId = await api.createBlankDeck('私人簡報分享測驗');
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '私人分享',
      questions: [{ id: 'q1', type: 'single', question: 'x?', options: [{ text: 'P-A' }, { text: 'P-B' }], answer_indices: [0] }],
      record_camera: false,
      is_public: false,
    });
    const share = await api.post<{ share_url: string }>(`/api/pdfs/${deckId}/share`, { access: 'read_only' });
    const shareUrl = share.share_url.replace(/^.*?\/#/, '/#');
    let seq = 1;
    await api.post(`/api/pdfs/${deckId}/sync/join`, { client_id: TEACHER_CLIENT });
    const pushState = (extra: Record<string, unknown>) =>
      req.post(`/api/pdfs/${deckId}/sync/state`, {
        ...teacher,
        data: { client_id: TEACHER_CLIENT, page_number: 1, is_playing: false, current_time: 0, seq: seq++, ...extra },
      });
    expect((await pushState({})).ok()).toBe(true);

    const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 } });
    try {
      await loginAs(ctx, 'student', stack.baseUrl);
      await ctx.addInitScript(() => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.user_code', 'S321');
      });
      const page = await ctx.newPage();
      await page.goto(shareUrl);
      await sleep(3000);
      expect((await pushState({ quiz_mode: true, active_quiz_id: quiz.id, quiz_show_answers: false, quiz_session_reset: true })).ok()).toBe(true);
      await expect(page).toHaveURL(new RegExp(`/play/${deckId}/quizzes`), { timeout: 20_000 });
      const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
      await expect(agree).toBeEnabled({ timeout: 30_000 });
      await agree.click();
      await page.getByRole('radio', { name: 'P-A', exact: true }).check();
      await page.getByRole('button', { name: '完成作答並離開' }).click();
      await page.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ }).click();
      await expect(page.getByText('你已完成作答')).toBeVisible({ timeout: 30_000 });
      const history = await api.get<{ sessions: Array<{ attempts: Array<{ code: string | null; answers: Record<string, number[]> }> }> }>(
        `/api/pdfs/${deckId}/quizzes/${quiz.id}/attempts`,
      );
      const attempts = history.sessions.flatMap((s) => s.attempts);
      evidence.note('作答紀錄', attempts);
      expect(attempts.map((a) => [a.code, a.answers])).toEqual([['S321', { q1: [0] }]]);
    } finally {
      await ctx.close();
    }
  });
});
