/**
 * 老師開始測驗後離開畫面，超過主控權租約（預設 10 分鐘）才回來。
 *
 * 老師離開時前端不會通知伺服器，測驗照常進行；但主控權會在租約到期後失效。原本伺服器給學生的測驗清單
 * 只列「公開的測驗」加上「老師在線時正在進行的那一份」，老師一過期，非公開的測驗就從清單消失：學生
 * 切回分頁、重新整理、重新開啟或晚到時都拿不到題目。這支測試用真的瀏覽器重現整個課堂流程：
 *
 * 1. 老師在測驗頁按「開始測驗」，5 位學生進入作答，各答第 1 題（晚到的一位還沒進來）。
 * 2. 老師關掉分頁，等到租約過期再多 45 秒。
 * 3. 學生各自：留在原頁繼續作答／切走 3 秒再回來／重新整理／關掉分頁再開／第一次才打開測驗頁。
 * 4. 老師回來，對被鎖住的兩位按「允許重進」，全部交卷後按「結束」，核對每個人的作答紀錄。
 *
 * 跑法（預設真的等 10 分鐘以上）：
 *   npm run e2e -- --grep 老師離開 --project desktop
 * 快速版（租約縮成 30 秒，流程相同）：
 *   E2E_SYNC_MASTER_TTL_MS=30000 npm run e2e -- --grep 老師離開 --project desktop
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor, type E2EAccount } from '../harness/session';

const MASTER_TTL_MS = Number(process.env.E2E_SYNC_MASTER_TTL_MS) > 0 ? Number(process.env.E2E_SYNC_MASTER_TTL_MS) : 10 * 60_000;
const AWAY_MS = MASTER_TTL_MS + 45_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const LETTERS = ['A', 'B', 'C'];
const optionText = (q: number, opt: number) => `W${q}-${LETTERS[opt]}`;
/** 每位學生都選 第 1 題 A、第 2 題 B、第 3 題 C。 */
const EXPECTED = { q1: [0], q2: [1], q3: [2] };

type Persona = 'stay' | 'away-short' | 'reload' | 'reopen' | 'late';
const PERSONAS: Array<{ persona: Persona; code: string; label: string }> = [
  { persona: 'stay', code: 'AWAY-STAY', label: '一直留在測驗頁' },
  { persona: 'away-short', code: 'AWAY-SWITCH', label: '切走 3 秒再回來' },
  { persona: 'reload', code: 'AWAY-RELOAD', label: '重新整理頁面' },
  { persona: 'reopen', code: 'AWAY-REOPEN', label: '關掉分頁再打開' },
  { persona: 'late', code: 'AWAY-LATE', label: '老師離開後才第一次進來' },
];

interface Student {
  persona: Persona;
  code: string;
  label: string;
  ctx: BrowserContext;
  page: Page;
  jsErrors: string[];
  apiFailures: string[];
}

test.describe('老師離開測驗頁', () => {
  test.describe.configure({ timeout: AWAY_MS + 8 * 60_000 });

  test('老師開始測驗後離開超過主控權租約：學生留在原頁、切走、重整、重開、晚到都能繼續作答並交卷', async ({ browser, api, stack, evidence }) => {
    const teacherHeaders = { headers: authHeaderFor('teacher') };
    const req = api.request;
    evidence.note('主控權租約（毫秒）', MASTER_TTL_MS);

    evidence.step('老師建立公開簡報與 3 題單選測驗（嚴格防弊、不錄影、測驗不公開）');
    const deckId = await api.createBlankDeck('老師離開測試');
    expect((await req.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
    const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title: '老師離開小考',
      questions: [1, 2, 3].map((q) => ({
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
    /** 第一次登入的帳號會先看到「要現在設定 API key 嗎？」，它會擋住底下的按鈕。 */
    const dismissApiKeyPrompt = async (page: Page) => {
      const later = page.getByRole('button', { name: '暫時不設定' });
      if (await later.isVisible().catch(() => false)) await later.click();
    };

    try {
      // ---------- 老師開始測驗 ----------
      evidence.step('老師打開測驗頁，按「開始測驗」');
      const teacherCtx = await newContext('teacher');
      let teacherPage = await teacherCtx.newPage();
      await teacherPage.goto(quizUrl);
      const startButton = teacherPage.getByRole('button', { name: '開始測驗', exact: true });
      await expect(startButton).toBeVisible({ timeout: 60_000 });
      await dismissApiKeyPrompt(teacherPage);
      // 測驗頁要先以 master 身分加入同步，「開始測驗」才會生效；按到生效為止。
      const endButton = teacherPage.getByRole('button', { name: '結束', exact: true });
      await expect(async () => {
        await startButton.click();
        await expect(endButton).toBeEnabled({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });

      // ---------- 學生進場 ----------
      const students: Student[] = [];
      const instrument = (s: Student, page: Page) => {
        page.on('pageerror', (e) => s.jsErrors.push(`${s.code}: ${e.message}`));
        page.on('response', (res) => {
          const url = new URL(res.url());
          if (url.pathname.startsWith('/api/') && res.status() >= 400) s.apiFailures.push(`${res.status()} ${res.request().method()} ${url.pathname}`);
        });
      };
      const openStudentPage = async (s: Student) => {
        s.page = await s.ctx.newPage();
        instrument(s, s.page);
        await s.page.goto(quizUrl);
        return s.page;
      };
      const radio = (page: Page, q: number, opt: number) => page.getByRole('radio', { name: optionText(q, opt), exact: true });
      const agree = (page: Page) => page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
      const passGate = async (page: Page) => {
        await expect(agree(page)).toBeVisible({ timeout: 60_000 });
        await dismissApiKeyPrompt(page);
        await expect(agree(page)).toBeEnabled({ timeout: 30_000 });
        await agree(page).click();
        await expect(radio(page, 1, 0)).toBeVisible({ timeout: 30_000 });
      };
      const submit = async (page: Page) => {
        await page.getByRole('button', { name: '完成作答並離開' }).click();
        await page.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ }).click();
        await expect(page.getByText('你已完成作答')).toBeVisible({ timeout: 30_000 });
      };
      const locked = (page: Page) => page.getByText('本次測驗已結束');

      evidence.step('4 位學生進入作答並各答第 1 題（晚到的一位還沒進來）');
      for (const p of PERSONAS) {
        const account: E2EAccount = { sub: `away-${p.persona}`, email: `${p.persona}@e2e.local`, name: p.label };
        const s: Student = { ...p, ctx: await newContext(account, p.code), page: undefined as unknown as Page, jsErrors: [], apiFailures: [] };
        students.push(s);
        if (p.persona === 'late') continue;
        const page = await openStudentPage(s);
        await passGate(page);
        await radio(page, 1, 0).check();
      }
      const byPersona = (p: Persona) => students.find((s) => s.persona === p)!;
      await sleep(3_000); // 讓草稿與進度送到伺服器

      // ---------- 老師離開 ----------
      evidence.step(`老師關掉測驗頁，離開 ${Math.round(AWAY_MS / 1000)} 秒（超過主控權租約）`);
      await teacherPage.close();
      await sleep(AWAY_MS);

      evidence.step('學生端讀到的測驗清單仍包含進行中的測驗');
      const stay = byPersona('stay');
      const visibleQuizIds = await stay.page.evaluate(async (id) => {
        const res = await fetch(`api/pdfs/${id}/quizzes`);
        return ((await res.json()) as { quizzes: Array<{ id: number }> }).quizzes.map((q) => q.id);
      }, deckId);
      evidence.note('學生看得到的測驗', visibleQuizIds);
      expect(visibleQuizIds, '老師離開後，作答中的測驗仍要在學生的清單裡').toContain(quiz.id);

      evidence.step('一直留在測驗頁的學生：答案還在，可以繼續作答');
      await expect(radio(stay.page, 1, 0)).toBeChecked();
      await expect(locked(stay.page)).toHaveCount(0);
      await radio(stay.page, 2, 1).check();

      evidence.step('切走 3 秒再回來（寬限內，回來時會重抓測驗清單）：繼續作答');
      const away = byPersona('away-short');
      const flip = (hidden: boolean) =>
        away.page.evaluate((h) => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new Event(h ? 'blur' : 'focus'));
        }, hidden);
      await flip(true);
      await sleep(3_000);
      await flip(false);
      await sleep(2_000);
      const back = away.page.getByRole('button', { name: '返回全螢幕繼續作答' });
      if (await back.isVisible().catch(() => false)) await back.click();
      await expect(radio(away.page, 1, 0), '切回來後題目與答案都還在').toBeChecked({ timeout: 10_000 });
      await expect(locked(away.page)).toHaveCount(0);
      await radio(away.page, 2, 1).check();

      evidence.step('重新整理頁面：依嚴格防弊規則被鎖住（未交卷），等老師允許重進');
      const reload = byPersona('reload');
      await reload.page.reload();
      await expect(locked(reload.page)).toBeVisible({ timeout: 30_000 });
      await expect(reload.page.getByText('重新整理或重新開啟了測驗頁')).toBeVisible();

      evidence.step('關掉分頁再打開：同樣被鎖住（未交卷）');
      const reopen = byPersona('reopen');
      await reopen.page.close();
      await sleep(2_000);
      await openStudentPage(reopen);
      await expect(locked(reopen.page)).toBeVisible({ timeout: 30_000 });
      await expect(reopen.page.getByText('重新整理或重新開啟了測驗頁')).toBeVisible();

      evidence.step('晚到的學生第一次打開測驗頁：可以開始作答');
      const late = byPersona('late');
      await openStudentPage(late);
      await passGate(late.page);
      await radio(late.page, 1, 0).check();
      await radio(late.page, 2, 1).check();

      // ---------- 老師回來 ----------
      evidence.step('老師回到測驗頁：看到全部學生，對被鎖住的兩位按「允許重進」');
      teacherPage = await teacherCtx.newPage();
      await teacherPage.goto(quizUrl);
      await dismissApiKeyPrompt(teacherPage);
      await expect(teacherPage.getByRole('button', { name: '結束', exact: true }), '老師回來後測驗仍在進行').toBeEnabled({ timeout: 30_000 });
      for (const s of students) {
        await expect(teacherPage.locator('li', { hasText: s.code }), `老師名單上有 ${s.code}`).not.toHaveCount(0, { timeout: 30_000 });
      }
      for (const s of [reload, reopen]) {
        const row = teacherPage.locator('li', { hasText: s.code }).last();
        await row.getByRole('button', { name: '允許重進' }).click();
        await expect(row.getByRole('button', { name: '已允許' })).toBeVisible({ timeout: 10_000 });
      }

      evidence.step('被允許重進的學生：回到作答，先前的答案還在');
      for (const s of [reload, reopen]) {
        await passGate(s.page);
        await expect(radio(s.page, 1, 0), `${s.code} 重進後第 1 題答案還在`).toBeChecked({ timeout: 10_000 });
        await radio(s.page, 2, 1).check();
      }

      evidence.step('全部學生答完第 3 題並交卷');
      for (const s of students) {
        await radio(s.page, 3, 2).check();
        await submit(s.page);
      }

      evidence.step('老師按「結束」');
      await teacherPage.getByRole('button', { name: '結束', exact: true }).click();
      await expect(teacherPage.getByRole('button', { name: '結束', exact: true })).toBeDisabled({ timeout: 15_000 });

      // ---------- 核對 ----------
      const history = await api.get<{ sessions: Array<{ attempts: Array<{ code: string | null; answers: Record<string, number[]> }> }> }>(
        `/api/pdfs/${deckId}/quizzes/${quiz.id}/attempts`,
      );
      const attempts = history.sessions.flatMap((s) => s.attempts);
      evidence.note('作答紀錄', attempts);
      for (const s of students) {
        const mine = attempts.filter((a) => a.code === s.code);
        expect.soft(mine.length, `${s.code}（${s.label}）只有 1 筆作答紀錄`).toBe(1);
        expect.soft(mine[0]?.answers, `${s.code}（${s.label}）的答案正確`).toEqual(EXPECTED);
      }
      const apiFailures = students.flatMap((s) => s.apiFailures.map((f) => `${s.code}: ${f}`));
      evidence.note('學生端失敗的 API 請求', apiFailures);
      expect(students.flatMap((s) => s.jsErrors), '沒有 JS 例外').toEqual([]);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});
