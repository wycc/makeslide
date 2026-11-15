/**
 * 考場驗證碼：老師開考後，測驗頁右側改成「考場畫面」——考試連結的 QR code、每 2 分鐘換一次的六位數
 * 驗證碼、現在時間（大字）。學生要輸入畫面上的驗證碼才能按「開始測驗」，不在考場的人看不到就進不來；
 * 繞過畫面直接打 API 也會被擋。
 *
 * 跑法（預設換碼間隔 2 分鐘，測換碼要等到下一次換碼，約 3 分鐘）：
 *   npm run e2e -- --grep 考場驗證碼 --project desktop
 * 快速版（換碼間隔縮成 20 秒）：
 *   E2E_QUIZ_ACCESS_CODE_WINDOW_MS=20000 npm run e2e -- --grep 考場驗證碼 --project desktop
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor, type E2EAccount } from '../harness/session';

const WINDOW_MS = Number(process.env.E2E_QUIZ_ACCESS_CODE_WINDOW_MS) > 0 ? Number(process.env.E2E_QUIZ_ACCESS_CODE_WINDOW_MS) : 2 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const optionText = (q: number, l: string) => `K${q}-${l}`;

test.describe('考場驗證碼', () => {
  test.describe.configure({ timeout: WINDOW_MS + 5 * 60_000 });

  test('開考後老師右側顯示 QR code、驗證碼與現在時間；學生輸入正確驗證碼才能開始，錯的碼與直接打 API 都被擋；換碼後新舊碼都能用', async ({ browser, api, stack, evidence }) => {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    const req = api.request;

    evidence.step('老師建立公開簡報與 1 題單選測驗（沒有指定，預設需要考場驗證碼）');
    const deckId = await api.createBlankDeck('考場驗證碼測試');
    expect((await req.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
    const quiz = await api.post<{ id: number; require_access_code: boolean }>(`/api/pdfs/${deckId}/quizzes`, {
      title: '驗證碼小考',
      questions: [{ id: 'q1', type: 'single', question: '第 1 題', options: ['A', 'B'].map((l) => ({ text: optionText(1, l) })), answer_indices: [0] }],
      record_camera: false,
      strict_proctor: true,
      is_public: false,
    });
    expect(quiz.require_access_code).toBe(true);
    const quizUrl = `/#/play/${deckId}/quizzes`;

    const contexts: BrowserContext[] = [];
    const newContext = async (account: E2EAccount | 'teacher', code?: string) => {
      const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport: { width: 1440, height: 900 }, acceptDownloads: true });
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
      evidence.step('老師在測驗頁看到「開考時需要考場驗證碼」預設勾選，按「開始測驗」');
      const teacherCtx = await newContext('teacher');
      const teacher = await teacherCtx.newPage();
      await teacher.goto(quizUrl);
      const startButton = teacher.getByRole('button', { name: '開始測驗', exact: true });
      await expect(startButton).toBeVisible({ timeout: 60_000 });
      await dismissApiKeyPrompt(teacher);
      await expect(teacher.getByRole('checkbox', { name: /開考時需要考場驗證碼/ })).toBeChecked();
      const endButton = teacher.getByRole('button', { name: '結束', exact: true });
      await expect(async () => {
        await startButton.click();
        await expect(endButton).toBeEnabled({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });

      evidence.step('右側改成考場畫面：QR code（考試連結）、六位數驗證碼、現在時間');
      const codeBox = teacher.getByTestId('exam-access-code');
      await expect(codeBox).toHaveText(/^\d{6}$/, { timeout: 15_000 });
      const clock = teacher.getByTestId('exam-clock');
      await expect(clock).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
      const firstClock = await clock.textContent();
      await expect(clock, '時間每秒更新').not.toHaveText(firstClock ?? '', { timeout: 3_000 });
      await expect(teacher.getByRole('img', { name: '考試連結 QR code' })).toBeVisible({ timeout: 15_000 });
      const examLink = (await teacher.getByTestId('exam-link').textContent()) ?? '';
      evidence.note('考試連結', examLink);
      expect(examLink).toContain(new URL(stack.baseUrl).origin);
      const qrSrc = await teacher.getByRole('img', { name: '考試連結 QR code' }).getAttribute('src');
      expect(decodeURIComponent(qrSrc ?? ''), 'QR code 編的是考試連結').toContain(examLink);
      // 驗證碼與時間用大字：至少 48px。
      const codeFont = await codeBox.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const clockFont = await clock.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      evidence.note('字級（驗證碼、時間，px）', [codeFont, clockFont]);
      expect(codeFont).toBeGreaterThanOrEqual(48);
      expect(clockFont).toBeGreaterThanOrEqual(48);
      await teacher.screenshot({ path: test.info().outputPath('teacher-exam-panel.png') });
      // 也能切回題目編輯，再回到考場畫面。
      await teacher.getByRole('button', { name: '顯示題目編輯' }).click();
      await expect(teacher.getByRole('button', { name: '儲存測驗' })).toBeVisible();
      await teacher.getByRole('button', { name: /回到考場畫面/ }).click();
      // 切回來時考場畫面會重新抓驗證碼，先顯示「······」，等數字出來再抄。
      await expect(codeBox).toHaveText(/^\d{6}$/, { timeout: 15_000 });
      const code1 = (await codeBox.textContent()) ?? '';

      const openStudent = async (tag: string) => {
        const ctx = await newContext({ sub: `access-${tag}`, email: `${tag}@e2e.local`, name: tag }, `ACC-${tag}`);
        const page = await ctx.newPage();
        const jsErrors: string[] = [];
        page.on('pageerror', (e) => jsErrors.push(`${tag}: ${e.message}`));
        await page.goto(quizUrl);
        await expect(page.getByRole('button', { name: '我已閱讀並同意，開始測驗' })).toBeVisible({ timeout: 60_000 });
        await dismissApiKeyPrompt(page);
        return { page, jsErrors };
      };
      const agree = (page: Page) => page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
      const codeInput = (page: Page) => page.getByLabel('請輸入老師畫面上的六位數考場驗證碼');

      evidence.step('考場內的學生：沒輸入驗證碼時不能按開始；輸入錯的碼被拒；輸入畫面上的碼後開始作答並交卷');
      const inRoom = await openStudent('room');
      await expect(codeInput(inRoom.page)).toBeVisible();
      await expect(agree(inRoom.page), '沒輸入驗證碼不能開始').toBeDisabled();
      await codeInput(inRoom.page).fill('12345');
      await expect(agree(inRoom.page), '不足六位數不能開始').toBeDisabled();
      const wrong = code1 === '000000' ? '000001' : '000000';
      await codeInput(inRoom.page).fill(wrong);
      await agree(inRoom.page).click();
      await expect(inRoom.page.getByRole('alert')).toContainText('驗證碼不正確');
      await expect(inRoom.page.getByRole('radio', { name: optionText(1, 'A'), exact: true })).toHaveCount(0);
      await expect(codeBox).toHaveText(/^\d{6}$/);
      await codeInput(inRoom.page).fill((await codeBox.textContent()) ?? '');
      await agree(inRoom.page).click();
      await inRoom.page.getByRole('radio', { name: optionText(1, 'A'), exact: true }).check({ timeout: 30_000 });
      await inRoom.page.getByRole('button', { name: '完成作答並離開' }).click();
      await inRoom.page.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ }).click();
      await expect(inRoom.page.getByText('你已完成作答')).toBeVisible({ timeout: 30_000 });

      evidence.step('遠端的人（看不到驗證碼）繞過畫面直接送草稿與交卷：都被擋');
      const remote = await openStudent('remote');
      await expect(agree(remote.page)).toBeDisabled();
      const bypass = await remote.page.evaluate(async ({ deckId, quizId }) => {
        const state = await (await fetch(`api/pdfs/${deckId}/sync/state?client_id=remote-x`)).json() as { quiz_session_id: string };
        const body = JSON.stringify({ client_id: 'remote-x', session_id: state.quiz_session_id, answers: { q1: [0] } });
        const draft = await fetch(`api/pdfs/${deckId}/quizzes/${quizId}/draft`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
        const attempt = await fetch(`api/pdfs/${deckId}/quizzes/${quizId}/attempts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        const code = await fetch(`api/pdfs/${deckId}/sync/quiz/access-code`);
        return { draft: draft.status, attempt: attempt.status, readCode: code.status };
      }, { deckId, quizId: quiz.id });
      evidence.note('遠端直接打 API 的結果', bypass);
      expect(bypass).toEqual({ draft: 403, attempt: 403, readCode: 403 });

      evidence.step(`等驗證碼更換（每 ${WINDOW_MS / 1000} 秒），換碼後新的碼與剛換掉的碼都能用`);
      await expect(codeBox, '驗證碼會更換').not.toHaveText(code1, { timeout: WINDOW_MS + 20_000 });
      await expect(codeBox).toHaveText(/^\d{6}$/);
      const code2 = (await codeBox.textContent()) ?? '';
      evidence.note('換碼', { before: code1, after: code2 });
      expect(code2).toMatch(/^\d{6}$/);
      const late = await openStudent('late');
      await codeInput(late.page).fill(code1);
      await agree(late.page).click();
      await expect(late.page.getByRole('radio', { name: optionText(1, 'A'), exact: true }), '剛換掉的碼仍接受（輸入到一半換碼不會失敗）').toBeVisible({ timeout: 30_000 });
      const fresh = await openStudent('fresh');
      await codeInput(fresh.page).fill(code2);
      await agree(fresh.page).click();
      await expect(fresh.page.getByRole('radio', { name: optionText(1, 'A'), exact: true })).toBeVisible({ timeout: 30_000 });

      evidence.step('老師結束測驗，核對作答紀錄');
      await endButton.click();
      await expect(endButton).toBeDisabled({ timeout: 15_000 });
      await sleep(2_000);
      const history = await api.get<{ sessions: Array<{ attempts: Array<{ code: string | null; answers: Record<string, number[]> }> }> }>(
        `/api/pdfs/${deckId}/quizzes/${quiz.id}/attempts`,
      );
      const attempts = history.sessions.flatMap((s) => s.attempts);
      evidence.note('作答紀錄', attempts.map((a) => [a.code, a.answers]));
      expect(attempts.filter((a) => a.code === 'ACC-room').map((a) => a.answers)).toEqual([{ q1: [0] }]);
      expect(attempts.some((a) => a.code === 'ACC-remote'), '遠端的人沒有作答紀錄').toBe(false);
      expect([inRoom, remote, late, fresh].flatMap((s) => s.jsErrors), '沒有 JS 例外').toEqual([]);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});
