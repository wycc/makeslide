/**
 * 實機情境（對應 docs/quiz-robustness-fixes.md 中只在桌機 Chromium 驗過的部份）：
 * - nav-lock：系統層的上一頁（Android 返回鍵、iOS 邊緣滑動）、連按、改網址都留在測驗頁且答案還在；
 *   伺服器有作答草稿；交卷後解除。
 * - pull-refresh：作答中下拉頁面不會重新整理（重新整理在嚴格模式會鎖卷）。
 * - teacher-end：作答中老師結束測驗，學生回到播放頁，答案自動交到伺服器。
 *
 * 每項檢查都記錄下來而不是遇錯就停，一次跑完就能看到這支手機的完整狀況。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { TargetConfig } from './config';
import { Student, type Browser, type Mode } from './student';
import { studentAccount, TeacherApi } from './teacher';

export interface Check { name: string; ok: boolean; detail?: string }
export interface ScenarioResult { scenario: string; checks: Check[]; notes: string[]; error?: string; steps: Student['steps'] }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Ctx {
  student: Student;
  teacher: TeacherApi;
  target: TargetConfig;
  tag: string;
  check: (name: string, ok: boolean, detail?: unknown) => void;
  /** 不算失敗、但值得回報的觀察。 */
  note: (text: string) => void;
}

type Scenario = (ctx: Ctx) => Promise<void>;

const QUESTIONS = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, text: `第 ${i + 1} 題`, options: ['A', 'B', 'C'].map((l) => `${prefix}${i + 1}-${l}`) }));

async function startAnswering(ctx: Ctx, title: string, prefix: string, n: number) {
  const { deckId, quizId } = await ctx.teacher.createQuizDeck(title, QUESTIONS(prefix, n));
  await ctx.teacher.startQuiz(deckId, quizId);
  await ctx.student.loginAndOpenQuiz(studentAccount(ctx.tag), ctx.target.sessionSecret, deckId, `DF${ctx.tag.slice(-4)}`);
  await ctx.student.step('開啟測驗頁');
  if (ctx.student.backCalibration) ctx.note(ctx.student.backCalibration);
  if (ctx.student.navigationMethod) ctx.note(`WebDriver 的 url() 在這支手機上無效，改用「${ctx.student.navigationMethod}」打開網站`);
  if (ctx.student.apiKeyPromptShown) ctx.note('學生第一次登入時，測驗頁上先跳出「要現在設定 API key 嗎？」提示');
  await ctx.student.clickButton('我已閱讀並同意，開始測驗');
  await sleep(1500);
  await ctx.student.step('同意規則、開始作答');
  ctx.note(`開始作答後${(await ctx.student.isFullscreen()) ? '已進入' : '沒有進入'}全螢幕`);
  return { deckId, quizId };
}

async function assertStillAnswering(ctx: Ctx, deckId: string, label: string, chosen: string[]) {
  const { student, check } = ctx;
  const returned = await student.returnIfAway();
  if (returned) check(`${label}：全螢幕被打斷後可按「返回」回到作答`, true, '出現離開倒數畫面，已按返回');
  await sleep(1000);
  const hash = await student.hash();
  check(`${label}：網址仍在測驗頁`, hash.includes(`/play/${deckId}/quizzes`), hash);
  for (const option of chosen) check(`${label}：${option} 仍是已選`, await student.isChosen(option));
  check(`${label}：沒有被鎖卷`, !(await student.textVisible('本次測驗已結束')));
  await student.step(`${label}之後`);
}

const navLock: Scenario = async (ctx) => {
  const { student, check } = ctx;
  const { deckId, quizId } = await startAnswering(ctx, 'Device Farm 作答鎖', 'N', 3);
  await student.choose('N1-A');
  await student.choose('N2-B');
  await student.step('作答兩題');

  await student.backGesture();
  await assertStillAnswering(ctx, deckId, '系統上一頁', ['N1-A', 'N2-B']);

  for (let k = 0; k < 3; k++) { await student.backGesture(); await student.returnIfAway(); }
  await assertStillAnswering(ctx, deckId, '連按三次上一頁', ['N1-A', 'N2-B']);

  await student.browser.execute(() => { window.location.hash = '#/'; });
  await sleep(1200);
  await assertStillAnswering(ctx, deckId, '網址被改成首頁', ['N1-A', 'N2-B']);

  await student.choose('N3-C');
  await sleep(3000);
  const draft = await student.serverDraft(deckId, quizId);
  check('伺服器上有完整作答草稿', JSON.stringify(draft) === JSON.stringify({ q1: [0], q2: [1], q3: [2] }), draft);

  await student.clickButton('完成作答並離開');
  for (const label of ['確定離開', '確認，仍要交卷']) {
    if (await student.buttonVisible(label)) { await student.clickButton(label, 5000); break; }
  }
  await sleep(3000);
  check('交卷後看到完成畫面', await student.textVisible('你已完成作答'));
  await student.step('交卷');
  await student.backGesture();
  await sleep(1000);
  check('交卷後上一頁可以離開測驗頁', !(await student.hash()).includes('/quizzes'), await student.hash());
  await student.step('交卷後按上一頁');
};

const pullRefresh: Scenario = async (ctx) => {
  const { student, check } = ctx;
  const { deckId } = await startAnswering(ctx, 'Device Farm 下拉重新整理', 'P', 2);
  await student.choose('P1-B');
  await student.setReloadMarker();
  const did = await student.pullToRefresh();
  if (!did) { ctx.note('本機模擬做不到下拉手勢，此項只在實機上檢查'); return; }
  await student.returnIfAway();
  await student.step('下拉頁面之後');
  check('下拉沒有重新整理頁面', await student.reloadMarkerSurvived());
  check('下拉後沒有被鎖卷', !(await student.textVisible('本次測驗已結束')));
  check('下拉後答案仍在', await student.isChosen('P1-B'));
};

const teacherEnd: Scenario = async (ctx) => {
  const { student, check, teacher } = ctx;
  const { deckId, quizId } = await startAnswering(ctx, 'Device Farm 老師結束', 'E', 2);
  await student.choose('E1-A');
  await sleep(3000);
  await teacher.endQuiz(deckId);
  let hash = '';
  for (let i = 0; i < 20; i++) {
    hash = await student.hash();
    if (!hash.includes('/quizzes')) break;
    await sleep(1000);
  }
  await student.step('老師結束測驗之後');
  check('老師結束後學生回到播放頁', new RegExp(`/play/${deckId}(\\?|$)`).test(hash), hash);
  await sleep(2000);
  const attempts = await teacher.attempts(deckId, quizId);
  check('伺服器有 1 份作答且答案正確', attempts.length === 1 && JSON.stringify(attempts[0]?.answers) === JSON.stringify({ q1: [0] }), attempts);
};

export const SCENARIOS: Record<string, Scenario> = { 'nav-lock': navLock, 'pull-refresh': pullRefresh, 'teacher-end': teacherEnd };

export async function runScenario(name: string, browser: Browser, mode: Mode, target: TargetConfig, outDir: string, tag: string): Promise<ScenarioResult> {
  const dir = path.join(outDir, name);
  fs.mkdirSync(dir, { recursive: true });
  const student = new Student(browser, mode, target.baseUrl, dir);
  const checks: Check[] = [];
  const check = (n: string, ok: boolean, detail?: unknown) => {
    checks.push({ name: n, ok, detail: detail === undefined ? undefined : typeof detail === 'string' ? detail : JSON.stringify(detail) });
    console.log(`    ${ok ? '✔' : '✘'} ${n}${!ok && detail !== undefined ? `（${typeof detail === 'string' ? detail : JSON.stringify(detail)}）` : ''}`);
  };
  const notes: string[] = [];
  const note = (text: string) => { notes.push(text); console.log(`    ℹ ${text}`); };
  const result: ScenarioResult = { scenario: name, checks, notes, steps: student.steps };
  const teacher = new TeacherApi(target);
  try {
    await SCENARIOS[name]!({ student, teacher, target, tag: `${tag}-${name}`, check, note });
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    await student.step(`錯誤：${result.error.slice(0, 80)}`).catch(() => undefined);
    console.log(`    ✘ 例外：${result.error}`);
  } finally {
    const leftovers = await teacher.cleanup();
    if (leftovers.length) note(`測試簡報刪除失敗，請手動刪除：${leftovers.join('；')}`);
  }
  // 下一個情境用乾淨的分頁狀態（各情境是不同的學生帳號與測驗）。
  await browser.execute(() => { window.sessionStorage.clear(); window.localStorage.clear(); }).catch(() => undefined);
  return result;
}
