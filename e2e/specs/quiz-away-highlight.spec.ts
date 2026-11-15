/**
 * 學生作答中離開測驗畫面時，老師端學員名單上那一列要換成醒目的底色並標「離開畫面中」；學生回來後恢復。
 *
 * 跑法：npm run e2e -- --grep 離開畫面底色 --project desktop
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor, type E2EAccount } from '../harness/session';

const LETTERS = ['A', 'B', 'C'];
const AWAY_HOLD_MS = 3_000;
const optionText = (q: number, opt: number) => `H${q}-${LETTERS[opt]}`;

test.describe('離開畫面底色', () => {
  test('學生離開測驗畫面時老師名單該列換底色，回來後恢復', async ({ browser, api, stack, evidence }) => {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    evidence.step('老師建立公開簡報與 2 題測驗（寬鬆防弊：離開只記錄不鎖定）');
    const deckId = await api.createBlankDeck('離開底色測試');
    expect((await api.request.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
    await api.post(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false,
      title: '離開底色小考',
      questions: [1, 2].map((q) => ({
        id: `q${q}`,
        type: 'single',
        question: `第 ${q} 題`,
        options: LETTERS.map((_, opt) => ({ text: optionText(q, opt) })),
        answer_indices: [0],
      })),
      record_camera: false,
      strict_proctor: false,
      shuffle_questions: false,
      is_public: false,
    });
    const quizUrl = `/#/play/${deckId}/quizzes`;

    const contexts: BrowserContext[] = [];
    const newContext = async (account: E2EAccount | 'teacher', code?: string) => {
      const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 } });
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
      evidence.step('老師按「開始測驗」');
      const teacher = await (await newContext('teacher')).newPage();
      await teacher.goto(quizUrl);
      const startButton = teacher.getByRole('button', { name: '開始測驗', exact: true });
      await expect(startButton).toBeVisible({ timeout: 60_000 });
      await dismissApiKeyPrompt(teacher);
      const endButton = teacher.getByRole('button', { name: '結束', exact: true });
      await expect(async () => {
        await startButton.click();
        await expect(endButton).toBeEnabled({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });

      evidence.step('兩位學生進入作答');
      const codes = ['HL-AWAY', 'HL-STAY'];
      const pages: Page[] = [];
      for (const code of codes) {
        const account: E2EAccount = { sub: `hl-${code}`, email: `${code.toLowerCase()}@e2e.local`, name: code };
        const page = await (await newContext(account, code)).newPage();
        await page.goto(quizUrl);
        const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
        await expect(agree).toBeVisible({ timeout: 60_000 });
        await dismissApiKeyPrompt(page);
        await expect(agree).toBeEnabled({ timeout: 30_000 });
        await agree.click();
        const first = page.getByRole('radio', { name: optionText(1, 0), exact: true });
        await expect(first).toBeVisible({ timeout: 30_000 });
        await first.check();
        pages.push(page);
      }
      const row = (code: string) => teacher.locator('li', { hasText: code }).last();
      for (const code of codes) await expect(row(code)).toBeVisible({ timeout: 30_000 });
      const stayBg = await row('HL-STAY').evaluate((el) => getComputedStyle(el).backgroundColor);

      const flip = (page: Page, hidden: boolean) =>
        page.evaluate((h) => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new Event(h ? 'blur' : 'focus'));
        }, hidden);

      evidence.step('HL-AWAY 切走：老師名單該列換底色、標「離開畫面中」，HL-STAY 不變');
      await flip(pages[0], true);
      await expect(row('HL-AWAY')).toHaveAttribute('data-away', 'true', { timeout: 30_000 });
      await expect(row('HL-AWAY').getByText('離開畫面中')).toBeVisible();
      const awayBg = await row('HL-AWAY').evaluate((el) => getComputedStyle(el).backgroundColor);
      evidence.note('底色', { away: awayBg, stay: stayBg });
      expect(awayBg).not.toBe(stayBg);
      await expect(row('HL-STAY')).not.toHaveAttribute('data-away', 'true');
      await teacher.screenshot({ path: test.info().outputPath('teacher-away-row.png'), fullPage: true });

      // 離開久一點：期間老師端／學生端輪詢與畫面更新都會發生，回來時仍要補上返回時間。
      await new Promise((r) => setTimeout(r, AWAY_HOLD_MS));
      evidence.step('HL-AWAY 回來：底色恢復');
      await flip(pages[0], false);
      const back = pages[0].getByRole('button', { name: '返回全螢幕繼續作答' });
      if (await back.isVisible().catch(() => false)) await back.click();
      await expect(row('HL-AWAY')).not.toHaveAttribute('data-away', 'true', { timeout: 30_000 });
      await expect(row('HL-AWAY').getByText('離開畫面中')).toHaveCount(0);
      expect(await row('HL-AWAY').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(stayBg);

      // 手機從背景切回來時網路常常還沒恢復，第一個請求會失敗。回來的那次回報（帶 away_ms）丟掉一次，
      // 老師端仍要在稍後看到學生已回來，不能永遠停在「尚未返回」。
      evidence.step('HL-AWAY 再離開一次，回來時「已返回」回報第一次送失敗：老師端仍要恢復');
      await flip(pages[0], true);
      await expect(row('HL-AWAY')).toHaveAttribute('data-away', 'true', { timeout: 30_000 });
      let dropped = 0;
      await pages[0].route('**/sync/quiz/progress', async (route) => {
        const body = route.request().postData() ?? '';
        if (dropped === 0 && /"away_ms":\d/.test(body) && !/"away_ms":null/.test(body)) {
          dropped += 1;
          await route.abort('internetdisconnected');
          return;
        }
        await route.continue();
      });
      await flip(pages[0], false);
      if (await back.isVisible().catch(() => false)) await back.click();
      await expect.poll(() => dropped, { timeout: 10_000 }).toBe(1);
      await expect(row('HL-AWAY'), '回報失敗後重送，老師端恢復').not.toHaveAttribute('data-away', 'true', { timeout: 30_000 });
      await expect(row('HL-AWAY').getByText('尚未返回')).toHaveCount(0);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
  test('嚴格模式離開後重新載入被鎖，老師允許重進、學生回來後不再顯示尚未返回', async ({ browser, api, stack, evidence }) => {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    evidence.step('老師建立公開簡報與 2 題測驗（嚴格防弊）');
    const deckId = await api.createBlankDeck('離開重載測試');
    expect((await api.request.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
    await api.post(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false,
      title: '離開重載小考',
      questions: [1, 2].map((q) => ({
        id: `q${q}`,
        type: 'single',
        question: `第 ${q} 題`,
        options: LETTERS.map((_, opt) => ({ text: optionText(q, opt) })),
        answer_indices: [0],
      })),
      record_camera: false,
      strict_proctor: true,
      shuffle_questions: false,
      is_public: false,
    });
    const quizUrl = `/#/play/${deckId}/quizzes`;
    const contexts: BrowserContext[] = [];
    const newContext = async (account: E2EAccount | 'teacher', code?: string) => {
      const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 } });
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
    const passGate = async (page: Page) => {
      const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
      await expect(agree).toBeVisible({ timeout: 60_000 });
      await dismissApiKeyPrompt(page);
      await expect(agree).toBeEnabled({ timeout: 30_000 });
      await agree.click();
      await expect(page.getByRole('radio', { name: optionText(1, 0), exact: true })).toBeVisible({ timeout: 30_000 });
    };

    try {
      const teacher = await (await newContext('teacher')).newPage();
      await teacher.goto(quizUrl);
      const startButton = teacher.getByRole('button', { name: '開始測驗', exact: true });
      await expect(startButton).toBeVisible({ timeout: 60_000 });
      await dismissApiKeyPrompt(teacher);
      const endButton = teacher.getByRole('button', { name: '結束', exact: true });
      await expect(async () => {
        await startButton.click();
        await expect(endButton).toBeEnabled({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });

      const code = 'HL-RELOAD';
      const student = await (await newContext({ sub: 'hl-reload', email: 'hl-reload@e2e.local', name: code }, code)).newPage();
      await student.goto(quizUrl);
      await passGate(student);
      await student.getByRole('radio', { name: optionText(1, 0), exact: true }).check();
      const row = () => teacher.locator('li', { hasText: code }).last();
      await expect(row()).toBeVisible({ timeout: 30_000 });

      evidence.step('學生切走（老師端顯示離開中）');
      await student.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('blur'));
      });
      await expect(row()).toHaveAttribute('data-away', 'true', { timeout: 30_000 });

      evidence.step('學生重新載入頁面 → 被鎖');
      student.on('dialog', (d) => void d.accept());
      await student.reload();
      await expect(student.getByText('本次測驗已結束')).toBeVisible({ timeout: 30_000 });

      evidence.step('老師允許重進，學生重新開始作答');
      await row().getByRole('button', { name: '允許重進' }).click();
      await expect(row().getByRole('button', { name: '已允許' })).toBeVisible({ timeout: 10_000 });
      await passGate(student);

      evidence.step('老師端：該列不再是離開中，也沒有「尚未返回」');
      await expect(row()).not.toHaveAttribute('data-away', 'true', { timeout: 30_000 });
      await expect(row().getByText('尚未返回')).toHaveCount(0, { timeout: 30_000 });
      await expect(row().getByText('離開 1 次')).toBeVisible();
      evidence.note('離開紀錄', await row().innerText());
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});
