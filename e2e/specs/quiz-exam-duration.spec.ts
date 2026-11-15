/**
 * 考試時間：老師在測驗頁設定考試時間（預設 120 分鐘），按「開始測驗」起算，時間到伺服器自動結束測驗。
 * 老師不在也會結束，學生已作答的內容會被交出：
 *   - 還開著測驗頁的學生：頁面看到測驗結束，自己交卷並回到播放頁；
 *   - 早已關掉分頁的學生：伺服器把作答草稿自動提交。
 *
 * 跑法：npm run e2e -- --grep 考試時間 --project desktop（考試時間設成最短的 1 分鐘，約 2 分鐘跑完）
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor, type E2EAccount } from '../harness/session';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const optionText = (q: number, l: string) => `X${q}-${l}`;

test.describe('考試時間', () => {
  test.describe.configure({ timeout: 6 * 60_000 });

  test('預設 120 分鐘；設成 1 分鐘後開始測驗、老師離開，時間到自動結束並交出全部學生的作答', async ({ browser, api, stack, evidence }) => {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    const req = api.request;

    evidence.step('老師建立公開簡報與 2 題單選測驗（嚴格防弊、不錄影、測驗不公開）');
    const deckId = await api.createBlankDeck('考試時間測試');
    expect((await req.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
    const quiz = await api.post<{ id: number; exam_duration_minutes: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '限時小考',
      questions: [1, 2].map((q) => ({
        id: `q${q}`,
        type: 'single',
        question: `第 ${q} 題`,
        options: ['A', 'B'].map((l) => ({ text: optionText(q, l) })),
        answer_indices: [0],
      })),
      record_camera: false,
      strict_proctor: true,
      is_public: false,
    });
    expect(quiz.exam_duration_minutes, '沒有指定時預設 120 分鐘').toBe(120);
    const quizUrl = `/#/play/${deckId}/quizzes`;

    const contexts: BrowserContext[] = [];
    const newContext = async (account: E2EAccount | 'teacher', code?: string) => {
      const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 }, acceptDownloads: true });
      contexts.push(ctx);
      await loginAs(ctx, account, stack.baseUrl);
      await ctx.addInitScript((c) => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.content_language', 'zh-TW');
        if (c && !window.localStorage.getItem('makeslide.user_code')) window.localStorage.setItem('makeslide.user_code', c);
      }, code ?? null);
      return ctx;
    };
    const dismissApiKeyPrompt = async (page: Page) => {
      const later = page.getByRole('button', { name: '暫時不設定' });
      if (await later.isVisible().catch(() => false)) await later.click();
    };

    try {
      evidence.step('老師在測驗頁看到考試時間預設 120 分鐘，改成 1 分鐘並儲存');
      const teacherCtx = await newContext('teacher');
      const teacherPage = await teacherCtx.newPage();
      await teacherPage.goto(quizUrl);
      const duration = teacherPage.getByLabel('考試時間', { exact: true });
      await expect(duration).toHaveValue('120', { timeout: 60_000 });
      await dismissApiKeyPrompt(teacherPage);
      await duration.fill('1');
      await teacherPage.getByRole('button', { name: '儲存測驗' }).click();
      await expect(teacherPage.getByText('測驗已儲存')).toBeVisible({ timeout: 15_000 });
      const saved = await api.get<{ quizzes: Array<{ id: number; exam_duration_minutes: number }> }>(`/api/pdfs/${deckId}/quizzes`);
      expect(saved.quizzes.find((q) => q.id === quiz.id)?.exam_duration_minutes).toBe(1);

      evidence.step('老師按「開始測驗」，學員名單上方顯示自動結束時刻');
      const startButton = teacherPage.getByRole('button', { name: '開始測驗', exact: true });
      const endButton = teacherPage.getByRole('button', { name: '結束', exact: true });
      await expect(async () => {
        await startButton.click();
        await expect(endButton).toBeEnabled({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      const startedAt = Date.now();
      await expect(teacherPage.getByText(/考試時間到 \d{2}:\d{2} 自動結束/)).toBeVisible({ timeout: 15_000 });

      evidence.step('兩位學生進入作答：A 一直留在頁面，B 答完第 1 題就關掉分頁');
      const students: Array<{ code: string; page: Page; jsErrors: string[] }> = [];
      for (const code of ['EXAM-STAY', 'EXAM-GONE']) {
        const ctx = await newContext({ sub: `exam-${code}`, email: `${code}@e2e.local`, name: code }, code);
        const page = await ctx.newPage();
        const jsErrors: string[] = [];
        page.on('pageerror', (e) => jsErrors.push(`${code}: ${e.message}`));
        await page.goto(quizUrl);
        const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
        await expect(agree).toBeVisible({ timeout: 60_000 });
        await dismissApiKeyPrompt(page);
        await expect(agree).toBeEnabled({ timeout: 30_000 });
        await agree.click();
        await expect(page.getByText(/考試將於 \d{2}:\d{2} 結束/), '學生看得到考試結束時刻').toBeVisible({ timeout: 15_000 });
        await page.getByRole('radio', { name: optionText(1, 'A'), exact: true }).check();
        students.push({ code, page, jsErrors });
      }
      const [stay, gone] = students as [typeof students[0], typeof students[0]];
      await stay.page.getByRole('radio', { name: optionText(2, 'B'), exact: true }).check();
      await sleep(3_000); // 讓草稿送到伺服器
      await gone.page.close();

      evidence.step('老師關掉測驗頁離開；等考試時間到');
      await teacherPage.close();
      await expect(stay.page, '時間到時留在頁面的學生被帶回播放頁').toHaveURL(new RegExp(`/play/${deckId}(\\?|$)`), {
        timeout: Math.max(0, startedAt + 60_000 - Date.now()) + 60_000,
      });
      evidence.note('從開始測驗到學生被帶回播放頁（秒）', Math.round((Date.now() - startedAt) / 1000));
      expect(Date.now() - startedAt, '不能在考試時間到之前結束').toBeGreaterThanOrEqual(60_000);

      evidence.step('伺服器上：測驗已結束，兩位學生各 1 筆作答（B 是自動提交的草稿）');
      const state = await api.get<{ quiz_mode: boolean; active_quiz_id: number | null; quiz_ends_at: string | null }>(`/api/pdfs/${deckId}/sync/state`);
      expect(state).toMatchObject({ quiz_mode: false, active_quiz_id: null, quiz_ends_at: null });
      await expect(async () => {
        const history = await api.get<{ sessions: Array<{ attempts: Array<{ code: string | null; answers: Record<string, number[]>; auto_submitted?: boolean }> }> }>(
          `/api/pdfs/${deckId}/quizzes/${quiz.id}/attempts`,
        );
        const attempts = history.sessions.flatMap((s) => s.attempts);
        evidence.note('作答紀錄', attempts);
        expect(attempts.filter((a) => a.code === 'EXAM-STAY').map((a) => a.answers)).toEqual([{ q1: [0], q2: [1] }]);
        expect(attempts.filter((a) => a.code === 'EXAM-GONE').map((a) => a.answers)).toEqual([{ q1: [0] }]);
      }).toPass({ timeout: 20_000 });
      expect(students.flatMap((s) => s.jsErrors), '沒有 JS 例外').toEqual([]);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});
