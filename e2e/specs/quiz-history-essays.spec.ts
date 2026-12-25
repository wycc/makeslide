/**
 * 歷史紀錄要把問答題閱卷的成績和選擇題合在同一筆（使用者回報，2026-12-25：歷史紀錄只看得到選擇題）。
 *
 * 跑法：npm run e2e -- --grep 歷史紀錄 --project desktop
 */
import { test, expect } from '../harness/fixtures';
import { loginAs, authHeaderFor, type E2EAccount } from '../harness/session';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CABzGMSjNgAQBqdQkBWFkQ3wAAAABJRU5ErkJggg==', 'base64');

test('歷史紀錄把問答題成績與選擇題合成一筆，展開看得到問答題作答', async ({ api, stack, browser }) => {
  const headers = authHeaderFor('teacher');
  const studentAccount: E2EAccount = { sub: 'history-stu-1', email: 'history1@e2e.local', name: 'HIS-01' };
  const studentHeaders = authHeaderFor(studentAccount);
  const deckId = await api.createBlankDeck('歷史紀錄測試');
  expect((await api.request.patch(`/api/pdfs/${deckId}/visibility`, { headers, data: { visibility: 'public' } })).ok()).toBe(true);
  const quiz = await api.post<{ id: number }>(`/api/pdfs/${deckId}/quizzes`, {
    title: '期中考',
    is_public: true,
    require_access_code: false,
    questions: [
      { id: 'c1', type: 'single', question: '選擇第一題', options: [{ text: '甲' }, { text: '乙' }], answer_indices: [0], score: 60 },
      { id: 'e1', type: 'essay', question: '問答第二題', options: [], answer_indices: [], score: 40 },
    ],
  });
  const base = `/api/pdfs/${deckId}/quizzes/${quiz.id}`;
  const attempt = await api.request.post(`${base}/attempts`, { headers: studentHeaders, data: { client_id: 'cl-1', session_id: 'se-1', code: 'B001', answers: { c1: [0] } } });
  expect(attempt.ok(), await attempt.text()).toBe(true);
  const upload = await api.request.post(`${base}/essay-answers`, {
    headers: studentHeaders,
    multipart: { client_id: 'cl-1', session_id: 'se-1', code: 'B001', question_id: 'e1', photo: { name: 'a.png', mimeType: 'image/png', buffer: PNG } },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { answers } = (await (await api.request.get(`${base}/essay-answers`, { headers })).json()) as { answers: Array<{ id: number }> };
  expect((await api.request.patch(`${base}/essay-answers/${answers[0]!.id}`, { headers, data: { teacher_score: 25 } })).ok()).toBe(true);

  const seenByStudent = async () => {
    const res = (await (await api.request.get(`${base}/attempts`, { headers: studentHeaders })).json()) as { sessions: Array<{ attempts: Array<{ essay_answers?: unknown[] }> }> };
    return res.sessions[0]!.attempts[0]!.essay_answers;
  };
  // 老師和學生看到的是同一筆：兩部分分數、總分、照片。
  for (const who of ['teacher', studentAccount] as const) {
  const ctx = await browser.newContext({ baseURL: stack.baseUrl, viewport: { width: 1440, height: 1000 } });
  try {
    await loginAs(ctx, who, stack.baseUrl);
    await ctx.addInitScript(() => window.localStorage.setItem('makeslide.ui_language', 'zh-TW'));
    const page = await ctx.newPage();
    const later = page.getByRole('button', { name: '暫時不設定' });
    await page.addLocatorHandler(later, async () => { await later.click(); });
    await page.goto(`/#/play/${deckId}/quizzes`);
    await page.getByRole('button', { name: '歷史紀錄', exact: true }).click({ timeout: 60_000 });

    const row = page.getByRole('listitem').filter({ hasText: 'B001' }).last();
    await expect(row).toContainText('選擇題 60 / 60');
    await expect(row).toContainText('問答題 25 / 40');
    await expect(row).toContainText('85 分');
    await expect(page.getByText('共 1 筆作答，平均得分 85 分')).toBeVisible();

    await row.getByRole('button', { name: '查看作答' }).click();
    await expect(page.getByText('最終分數: 25 / 40')).toBeVisible();
    const photo = page.getByAltText('answer-1');
    await expect(photo).toBeVisible();
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await page.screenshot({ path: test.info().outputPath(`history-${who === 'teacher' ? 'teacher' : 'student'}.png`), fullPage: true });

    if (who === 'teacher') continue;
    // 同一份測驗又開考：評語裡有完整答案，考試中學生拿不到。
    expect(await seenByStudent()).toHaveLength(1);
    const teacherCtx = await browser.newContext({ baseURL: stack.baseUrl });
    try {
      await loginAs(teacherCtx, 'teacher', stack.baseUrl);
      await teacherCtx.addInitScript(() => window.localStorage.setItem('makeslide.ui_language', 'zh-TW'));
      const teacher = await teacherCtx.newPage();
      const skip = teacher.getByRole('button', { name: '暫時不設定' });
      await teacher.addLocatorHandler(skip, async () => { await skip.click(); });
      await teacher.goto(`/#/play/${deckId}/quizzes`);
      const endButton = teacher.getByRole('button', { name: '結束', exact: true });
      await expect(async () => {
        await teacher.getByRole('button', { name: '開始測驗', exact: true }).click();
        await expect(endButton).toBeEnabled({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      await expect.poll(seenByStudent).toBeUndefined();
    } finally {
      await teacherCtx.close();
    }
  } finally {
    await ctx.close();
  }
  }
});
