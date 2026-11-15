/**
 * 交卷一定送出畫面上最新的答案（60 人同時作答模擬抓到：學生畫面 5 題都答了，伺服器的作答卻少 1～4 題）。
 *
 * 原因：交卷用的快照要先查學生代碼（/api/auth/status、/api/system/ai-settings）才寫入答案，每次改答案
 * 都開一個非同步更新；回應慢時亂序完成，較舊的快照蓋掉較新的。這裡把這兩個請求隨機延遲 0.3～3 秒，
 * 學生快速答完 5 題後立刻交卷，核對伺服器上的作答與老師名單。
 *
 * 跑法：npm run e2e -- --grep 交卷送出最新答案 --project desktop
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor } from '../harness/session';

const LETTERS = ['A', 'B', 'C'];
const optionText = (q: number, opt: number) => `L${q}-${LETTERS[opt]}`;
const QUESTIONS = 5;

test.describe('交卷送出最新答案', () => {
  test('代碼查詢很慢時，快速答完立刻交卷，伺服器仍收到全部答案、老師名單顯示已完成', async ({ browser, api, stack, evidence }) => {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    const deckId = await api.createBlankDeck('交卷最新答案');
    expect((await api.request.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false,
      title: '最新答案小考',
      questions: Array.from({ length: QUESTIONS }, (_, k) => ({
        id: `q${k + 1}`,
        type: 'single',
        question: `第 ${k + 1} 題`,
        options: LETTERS.map((_, opt) => ({ text: optionText(k + 1, opt) })),
        answer_indices: [0],
      })),
      record_camera: false,
      strict_proctor: false,
      shuffle_questions: false,
      is_public: false,
    });
    const quizUrl = `/#/play/${deckId}/quizzes`;
    const contexts: BrowserContext[] = [];
    const newContext = async (account: Parameters<typeof loginAs>[1], code?: string) => {
      const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 } });
      contexts.push(ctx);
      await loginAs(ctx, account, stack.baseUrl);
      await ctx.addInitScript((c) => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.content_language', 'zh-TW');
        if (c) window.localStorage.setItem('makeslide.user_code', c);
      }, code ?? null);
      return ctx;
    };
    const dismissApiKeyPrompt = async (page: Page) => {
      const later = page.getByRole('button', { name: '暫時不設定' });
      await page.addLocatorHandler(later, async () => { await later.click(); });
    };

    try {
      const teacher = await (await newContext('teacher')).newPage();
      await dismissApiKeyPrompt(teacher);
      await teacher.goto(quizUrl);
      const startButton = teacher.getByRole('button', { name: '開始測驗', exact: true });
      await expect(startButton).toBeVisible({ timeout: 60_000 });
      const endButton = teacher.getByRole('button', { name: '結束', exact: true });
      await expect(async () => {
        await startButton.click();
        await expect(endButton).toBeEnabled({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });

      const code = 'SLOW-01';
      const studentCtx = await newContext({ sub: 'slow-code-1', email: 'slow1@e2e.local', name: code }, code);
      const student = await studentCtx.newPage();
      await dismissApiKeyPrompt(student);
      await student.goto(quizUrl);
      const agree = student.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
      await expect(agree).toBeEnabled({ timeout: 60_000 });
      await agree.click();
      const radio = (q: number, opt: number) => student.getByRole('radio', { name: optionText(q, opt), exact: true });
      await expect(radio(1, 0)).toBeVisible({ timeout: 30_000 });

      evidence.step('把代碼查詢（auth/status、ai-settings）隨機延遲 0.3～3 秒，模擬伺服器忙碌');
      let delayed = 0;
      await studentCtx.route(/\/api\/(auth\/status|system\/ai-settings)/, async (route) => {
        delayed += 1;
        await new Promise((r) => setTimeout(r, 300 + Math.floor(Math.random() * 2700)));
        await route.continue().catch(() => undefined);
      });

      evidence.step('快速答完 5 題（每題 150ms），立刻交卷');
      const expected: Record<string, number[]> = {};
      for (let q = 1; q <= QUESTIONS; q++) {
        const opt = q % LETTERS.length;
        await radio(q, opt).check();
        expected[`q${q}`] = [opt];
        await student.waitForTimeout(150);
      }
      await student.getByRole('button', { name: '完成作答並離開' }).click();
      await student.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ }).click();
      await expect(student.getByText('你已完成作答')).toBeVisible({ timeout: 30_000 });
      evidence.note('被延遲的代碼查詢次數', delayed);

      evidence.step('伺服器的作答：5 題都在、答案與畫面一致');
      await expect.poll(async () => {
        const history = await api.get<{ sessions: Array<{ attempts: Array<{ code: string | null; answers: Record<string, number[]> }> }> }>(
          `/api/pdfs/${deckId}/quizzes/${quiz.id}/attempts`,
        );
        return history.sessions.flatMap((s) => s.attempts).find((a) => a.code === code)?.answers ?? null;
      }, { timeout: 30_000 }).toEqual(expected);

      evidence.step('老師名單：5/5・已完成（不被晚到的舊進度回報翻回作答中）');
      const row = teacher.locator('li', { hasText: code }).last();
      await expect(row).toContainText('5 / 5', { timeout: 30_000 });
      await expect(row).toContainText('已完成');
      await student.waitForTimeout(5_000); // 讓延遲中的舊回報都送到
      await expect(row).toContainText('已完成');
      await expect(row).toContainText('5 / 5');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});
