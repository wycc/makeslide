/**
 * 上傳進度與「請勿關閉」（60 人同時作答模擬：看到完成畫面 8 秒就關頁的 13 人監考錄影遺失）。
 * - 交卷後監考錄影上傳中：頂端顯示進度與「請勿關閉此頁面」，關頁會跳確認；傳完顯示「已上傳，可以關閉」。
 * - 問答題拍照：拍了沒上傳時提醒；上傳中顯示進度條與「請勿關閉頁面」。
 * 用 Chrome 假相機；錄影上傳以網路模擬限速（看得到百分比往上走），拍照上傳把請求暫停（看得到上傳中畫面）。
 *
 * 跑法：npm run e2e -- --grep 上傳進度 --project desktop
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor, type E2EAccount } from '../harness/session';

test.describe('上傳進度', () => {
  let fakeCamBrowser: Browser;
  test.beforeAll(async () => {
    fakeCamBrowser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  });
  test.afterAll(async () => { await fakeCamBrowser?.close(); });

  async function setup(api: Parameters<Parameters<typeof test>[2]>[0]['api'], stack: { baseUrl: string }, quiz: Record<string, unknown>) {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    const deckId = await api.createBlankDeck('上傳進度測試');
    expect((await api.request.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
    const created = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, { require_access_code: false, strict_proctor: false, shuffle_questions: false, is_public: false, ...quiz });
    const quizUrl = `/#/play/${deckId}/quizzes`;
    const open = async (account: E2EAccount | 'teacher', code?: string) => {
      const ctx = await fakeCamBrowser.newContext({ baseURL: stack.baseUrl, viewport: { width: 1280, height: 800 }, permissions: ['camera'] });
      await loginAs(ctx, account, stack.baseUrl);
      await ctx.addInitScript((c) => {
        window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
        window.localStorage.setItem('makeslide.content_language', 'zh-TW');
        if (c) window.localStorage.setItem('makeslide.user_code', c);
      }, code ?? null);
      const page = await ctx.newPage();
      const later = page.getByRole('button', { name: '暫時不設定' });
      await page.addLocatorHandler(later, async () => { await later.click(); });
      await page.goto(quizUrl);
      return page;
    };
    const teacher = await open('teacher');
    const startButton = teacher.getByRole('button', { name: '開始測驗', exact: true });
    await expect(startButton).toBeVisible({ timeout: 60_000 });
    const endButton = teacher.getByRole('button', { name: '結束', exact: true });
    await expect(async () => {
      await startButton.click();
      await expect(endButton).toBeEnabled({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    return { deckId, quizId: created.id, open, teacher };
  }

  async function startAnswering(page: Page) {
    const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
    await expect(agree).toBeEnabled({ timeout: 60_000 });
    await agree.click();
  }

  test('交卷後監考錄影上傳中顯示進度與「請勿關閉此頁面」，關頁會確認，傳完顯示可以關閉', async ({ api, stack, evidence }) => {
    const { open, teacher } = await setup(api, stack, {
      title: '錄影上傳進度',
      record_camera: true,
      questions: [{ id: 'q1', type: 'single', question: '第 1 題', options: [{ text: 'U1-A' }, { text: 'U1-B' }], answer_indices: [0] }],
    });
    try {
      const student = await open({ sub: 'upload-rec-1', email: 'rec1@e2e.local', name: 'REC-01' }, 'REC-01');
      await startAnswering(student);
      await student.getByRole('radio', { name: 'U1-A', exact: true }).check({ timeout: 30_000 });
      await student.waitForTimeout(2_000); // 錄一小段

      // 上傳限速 40 KB/s（DevTools 網路模擬）：錄影要傳好幾秒，看得到百分比往上走。
      const cdp = await student.context().newCDPSession(student);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 40 * 1024 });
      evidence.step('交卷；錄影上傳被限速');
      await student.getByRole('button', { name: '完成作答並離開' }).click();
      await student.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ }).click();
      await expect(student.getByText('你已完成作答')).toBeVisible({ timeout: 30_000 });
      const banner = student.getByTestId('recording-upload-banner');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      await expect(banner).toContainText('請勿關閉此頁面');
      await expect(banner.getByRole('progressbar')).toBeVisible();
      // 百分比會往上走（XMLHttpRequest 的上傳進度），不是一直停在 0%。
      await expect(banner).toContainText(/上傳中 ([1-9]\d?)%/, { timeout: 30_000 });
      evidence.note('上傳中提示', await banner.innerText());
      await student.screenshot({ path: test.info().outputPath('recording-uploading.png') });

      evidence.step('上傳中關頁：瀏覽器跳出確認（取消，留在頁面）');
      const dialog = new Promise<string>((resolve) => student.once('dialog', (d) => { resolve(d.type()); void d.dismiss(); }));
      await student.close({ runBeforeUnload: true });
      expect(await dialog).toBe('beforeunload');
      expect(student.isClosed()).toBe(false);

      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      evidence.step('取消限速：上傳完成，提示消失，完成畫面顯示「已上傳，可以關閉」');
      await expect(banner).toBeHidden({ timeout: 30_000 });
      await expect(student.getByTestId('recording-upload-done')).toContainText('可以關閉頁面');
    } finally {
      await teacher.context().close();
    }
  });

  test('問答題拍照：拍了沒上傳會提醒，上傳中顯示進度條與「請勿關閉頁面」', async ({ api, stack, evidence }) => {
    const { open, teacher } = await setup(api, stack, {
      title: '拍照上傳進度',
      record_camera: false,
      questions: [{ id: 'e1', type: 'essay', question: '寫下你的名字後拍照', options: [], answer_indices: [] }],
    });
    try {
      const student = await open({ sub: 'upload-essay-1', email: 'essay1@e2e.local', name: 'ESS-01' }, 'ESS-01');
      await startAnswering(student);
      await student.getByRole('button', { name: /開啟相機/ }).click({ timeout: 30_000 });
      await expect.poll(() => student.evaluate(() => document.querySelector('video')?.videoWidth ?? 0), { timeout: 15_000 }).toBeGreaterThan(0);
      await student.getByRole('button', { name: /拍照/ }).click();
      evidence.step('拍了一張還沒上傳：提醒按上傳、完成前別關頁');
      await expect(student.getByTestId('essay-pending-hint')).toContainText('尚未上傳');

      let release: () => void = () => undefined;
      const held = new Promise<void>((r) => { release = r; });
      await student.route('**/essay-answers', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        await held;
        await route.continue();
      });
      await student.getByRole('button', { name: /上傳作答照片/ }).click();
      const progress = student.getByTestId('essay-upload-progress');
      await expect(progress).toBeVisible({ timeout: 10_000 });
      await expect(progress).toContainText('請勿關閉頁面');
      await expect(progress.getByRole('progressbar')).toBeVisible();
      evidence.note('上傳中提示', await progress.innerText());
      await student.screenshot({ path: test.info().outputPath('essay-uploading.png') });

      release();
      await expect(student.getByText('已上傳並送交評分')).toBeVisible({ timeout: 60_000 });
      await expect(progress).toBeHidden();
    } finally {
      await teacher.context().close();
    }
  });
});
