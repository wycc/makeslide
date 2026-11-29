/**
 * 老師端「測驗中的學員」全螢幕：50 位學生一屏放得下、名字完整顯示（不截斷），進度條縮小。
 * 學生用 API 模擬（加入同步＋回報進度），不開 50 個瀏覽器。
 *
 * 跑法：npm run e2e -- --grep 學員全螢幕 --project desktop
 */
import type { Browser } from '@playwright/test';
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor } from '../harness/session';

const STUDENTS = 50;
const nameOf = (i: number) =>
  i === 7 ? 'B11290007 歐陽娜娜・Alexandria Montgomery-Smith' : `B112900${String(i).padStart(2, '0')} 學生${'甲乙丙丁戊己庚辛壬癸'[i % 10]}${'子丑寅卯'[i % 4]}`;

test.describe('學員全螢幕', () => {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
    test(`50 位學生一屏放得下、名字完整（${viewport.width}×${viewport.height}）`, async ({ browser, api, stack, evidence }) => {
      const teacherHeaders = { headers: authHeaderFor('teacher') };
      const deckId = await api.createBlankDeck('學員全螢幕測試');
      expect((await api.request.patch(`/api/pdfs/${deckId}/visibility`, { ...teacherHeaders, data: { visibility: 'public' } })).ok()).toBe(true);
      const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
        require_access_code: false,
        title: '全螢幕小考',
        questions: [1, 2, 3, 4, 5].map((q) => ({ id: `q${q}`, type: 'single', question: `第 ${q} 題`, options: [{ text: 'A' }, { text: 'B' }], answer_indices: [0] })),
        record_camera: false,
        strict_proctor: true,
        shuffle_questions: false,
        is_public: false,
      });

      const ctx = await (browser as Browser).newContext({ baseURL: stack.baseUrl, viewport });
      try {
        await loginAs(ctx, 'teacher', stack.baseUrl);
        await ctx.addInitScript(() => {
          window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
          window.localStorage.setItem('makeslide.content_language', 'zh-TW');
        });
        const teacher = await ctx.newPage();
        await teacher.goto(`/#/play/${deckId}/quizzes`);
        const startButton = teacher.getByRole('button', { name: '開始測驗', exact: true });
        await expect(startButton).toBeVisible({ timeout: 60_000 });
        const later = teacher.getByRole('button', { name: '暫時不設定' });
        if (await later.isVisible().catch(() => false)) await later.click();
        const endButton = teacher.getByRole('button', { name: '結束', exact: true });
        await expect(async () => {
          await startButton.click();
          await expect(endButton).toBeEnabled({ timeout: 3_000 });
        }).toPass({ timeout: 30_000 });

        evidence.step(`${STUDENTS} 位學生（API 模擬）加入並回報進度，部分有離開紀錄、一位離開中`);
        const now = Date.now();
        await Promise.all(Array.from({ length: STUDENTS }, async (_, i) => {
          const headers = { headers: authHeaderFor({ sub: `fs-${i}`, email: `fs${i}@e2e.local`, name: `fs${i}` }) };
          const clientId = `fs-client-${i}`;
          const joined = await api.request.post(`/api/pdfs/${deckId}/sync/share-join`, { ...headers, data: { client_id: clientId } });
          expect(joined.ok(), `學生 ${i} 加入：${joined.status()} ${await joined.text()}`).toBe(true);
          const leaves = i % 6 === 0
            ? [{ left_at: new Date(now - 60_000).toISOString(), away_ms: 4000 }, { left_at: new Date(now - 30_000).toISOString(), away_ms: i === 0 ? null : 2000 }]
            : [];
          const res = await api.request.post(`/api/pdfs/${deckId}/sync/quiz/progress`, {
            ...headers,
            data: { client_id: clientId, user_code: nameOf(i), quiz_id: quiz.id, answered_count: i % 6, total_questions: 5, submitted: i % 6 === 5, leaves },
          });
          expect(res.ok(), `學生 ${i} 回報進度：${res.status()} ${await res.text()}`).toBe(true);
        }));

        const list = teacher.getByTestId('quiz-student-list');
        await expect(list.locator('li')).toHaveCount(STUDENTS, { timeout: 30_000 });

        evidence.step('按「全螢幕」');
        await teacher.getByRole('button', { name: '⛶ 全螢幕', exact: true }).click();
        await teacher.waitForTimeout(500);
        await teacher.screenshot({ path: test.info().outputPath(`students-fullscreen-${viewport.width}.png`) });

        const layout = await list.evaluate((ul) => {
          const items = [...ul.querySelectorAll('li')];
          return {
            maxBottom: Math.max(...items.map((li) => li.getBoundingClientRect().bottom)),
            innerHeight: window.innerHeight,
            columns: new Set(items.map((li) => Math.round(li.getBoundingClientRect().left))).size,
            names: items.map((li) => {
              const el = li.querySelector('[data-testid="quiz-student-name"]') as HTMLElement;
              return { text: el.innerText, clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
            }),
            bars: items.map((li) => (li.querySelector('.rounded-full.bg-slate-800') as HTMLElement).getBoundingClientRect().width),
          };
        });
        evidence.note('版面', { maxBottom: layout.maxBottom, innerHeight: layout.innerHeight, columns: layout.columns, maxBar: Math.max(...layout.bars) });
        expect(layout.maxBottom, '50 位學生都在一屏內，不必捲動').toBeLessThanOrEqual(layout.innerHeight);
        for (let i = 0; i < STUDENTS; i++) {
          const n = layout.names.find((x) => x.text.includes(nameOf(i)));
          expect(n, `名字完整出現：${nameOf(i)}`).toBeTruthy();
          expect(n!.clipped, `名字沒有被截掉：${nameOf(i)}`).toBe(false);
        }
        expect(Math.max(...layout.bars), '進度條縮小（≤ 48px）').toBeLessThanOrEqual(48);
        await expect(list.locator('li[data-away="true"]')).toHaveCount(1);
      } finally {
        await ctx.close().catch(() => undefined);
      }
    });
  }
});
