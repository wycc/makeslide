/**
 * 實機情境（對應 docs/quiz-robustness-fixes.md 中只在桌機 Chromium 驗過的部份）：
 * - nav-lock：系統層的上一頁（Android 返回鍵、iOS 邊緣滑動）、連按、改網址都留在測驗頁且答案還在；
 *   伺服器有作答草稿；交卷後解除。
 * - pull-refresh：作答中下拉頁面不會重新整理（重新整理在嚴格模式會鎖卷）。
 * - teacher-end：作答中老師結束測驗，學生回到播放頁，答案自動交到伺服器。
 * - essay-photo：問答題拍照上傳——開啟 App 內相機（允許權限）、拍兩張、上傳；權限對話框不算離開、
 *   沒被鎖卷；老師端拿得到照片（存進報告資料夾，可以看手機實際拍到什麼）。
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

async function startAnswering(ctx: Ctx, title: string, prefix: string, n: number, essays: Array<{ id: string; text: string }> = []) {
  const { deckId, quizId } = await ctx.teacher.createQuizDeck(title, QUESTIONS(prefix, n), essays);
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

const essayPhoto: Scenario = async (ctx) => {
  const { student, check, teacher } = ctx;
  const { deckId, quizId } = await startAnswering(ctx, 'Device Farm 拍照上傳', 'F', 1, [{ id: 'e1', text: '請在紙上寫下你的名字後拍照上傳' }]);
  const fullscreenAtStart = await student.isFullscreen();
  await student.choose('F1-A');

  // 1. 開啟相機＋系統權限對話框
  await student.clickButtonContaining('開啟相機');
  const pressed = await student.grantCameraPermission();
  ctx.note(pressed.length ? `相機權限對話框：依序按了「${pressed.join('」→「')}」` : '沒有出現需要按的相機權限對話框（已授權或自動允許）');
  let size = null as { width: number; height: number } | null;
  for (let i = 0; i < 20 && !size; i++) { size = await student.videoSize(); if (!size) await sleep(500); }
  await student.step('開啟相機之後');
  const cameraError = (await student.textVisible('無法存取相機')) || (await student.textVisible('不支援 App 內相機'));
  check('App 內相機有畫面', Boolean(size), size ?? (cameraError ? '頁面顯示相機錯誤' : '沒有畫面'));
  if (size) ctx.note(`相機預覽解析度 ${size.width}×${size.height}`);
  if (!size) return;

  // 2. 權限對話框不能被當成離開（監考豁免）
  const returned = await student.returnIfAway();
  if (returned) ctx.note('權限對話框後出現離開倒數畫面，已按返回');
  check('開相機後沒有出現離開倒數', !returned);
  check('開相機後沒有被鎖卷', !(await student.textVisible('本次測驗已結束')));
  if (fullscreenAtStart) ctx.note(`開相機後${(await student.isFullscreen()) ? '仍在' : '已離開'}全螢幕`);

  // 3. 拍兩張
  await student.clickButtonContaining('拍照');
  await sleep(1200);
  await student.clickButtonContaining('拍照');
  let photos = 0;
  for (let i = 0; i < 10 && photos < 2; i++) { photos = await student.photoCount(); if (photos < 2) await sleep(500); }
  await student.step('拍兩張照片');
  check('拍了 2 張照片（預覽縮圖）', photos === 2, photos);

  // 4. 上傳（伺服器收到後才回應，含 AI 閱卷，可能要數十秒）
  await student.clickButtonContaining('上傳作答照片');
  let uploaded = false;
  for (let i = 0; i < 120 && !uploaded; i++) {
    uploaded = await student.textVisible('已上傳並送交評分');
    if (!uploaded && (await student.textVisible('上傳失敗'))) break;
    if (!uploaded) await sleep(1000);
  }
  await student.step('上傳之後');
  check('學生畫面顯示已上傳', uploaded, uploaded ? undefined : (await student.textVisible('上傳失敗')) ? '顯示上傳失敗' : '等候 120 秒仍未完成');

  // 5. 老師端：照片真的到了伺服器
  const answers = await teacher.essayAnswers(deckId, quizId);
  const mine = answers.find((a) => a.question_id === 'e1');
  check('老師端看得到 1 份問答題作答、2 張照片', answers.length === 1 && mine?.photo_count === 2, answers);
  if (mine) {
    for (let i = 0; i < mine.photo_count; i++) {
      const jpeg = await teacher.essayPhoto(deckId, quizId, mine.id, i);
      const file = path.join(student.outDir, `uploaded-photo-${i + 1}.jpg`);
      fs.writeFileSync(file, jpeg);
      // 機房裡的手機鏡頭常被遮住，拍出全黑的照片只有 2 KB 左右，所以只檢查是有效的 JPEG。
      check(`第 ${i + 1} 張照片可下載（JPEG）`, jpeg.length > 500 && jpeg[0] === 0xff && jpeg[1] === 0xd8, `${jpeg.length} bytes`);
      if (jpeg.length < 4000) ctx.note(`第 ${i + 1} 張照片只有 ${jpeg.length} bytes，畫面幾乎全黑（機房手機鏡頭被遮住，非程式問題）`);
    }
    ctx.note(`AI 評分：${mine.ai_score ?? '沒有分數（閱卷未設定或失敗，與上傳無關）'}`);
  }
  const progress = await teacher.progress(deckId);
  const leaves = progress.flatMap((p) => p.leaves ?? []);
  check('老師端沒有離開紀錄（開相機不算離開）', leaves.length === 0, leaves);
  check('老師端沒有「相機無法使用」標記', progress.every((p) => !p.camera_error), progress.map((p) => p.camera_error));

  // 6. 交卷
  await student.clickButton('完成作答並離開');
  for (const label of ['確定離開', '確認，仍要交卷']) {
    if (await student.buttonVisible(label)) { await student.clickButton(label, 5000); break; }
  }
  await sleep(3000);
  check('交卷後看到完成畫面', await student.textVisible('你已完成作答'));
  await student.step('交卷');
};

/**
 * iPad 全螢幕與主畫面 App（2026-12-15）：
 * - 全螢幕 API 環境（標準／webkit 前綴、fullscreenEnabled）；
 * - 以作業系統層觸控按「開始測驗」（真的使用者手勢），看是否進入全螢幕；
 * - 全螢幕中從最上緣往下滑：不能出現離開倒數、不能鎖卷，記錄全螢幕狀態與「點畫面回到全螢幕」提示；
 * - 測驗頁沒有 manifest（iOS），Safari「加入主畫面」後從圖示開啟，記錄是否直接進到測驗、有沒有網址列。
 */
const ipadFullscreen: Scenario = async (ctx) => {
  const { student, check, teacher } = ctx;
  const { deckId, quizId } = await teacher.createQuizDeck('Device Farm iPad 全螢幕', QUESTIONS('I', 2));
  const token = await teacher.createShareToken(deckId);
  await teacher.startQuiz(deckId, quizId);
  await student.loginAndOpenQuiz(studentAccount(ctx.tag), ctx.target.sessionSecret, deckId, `DF${ctx.tag.slice(-4)}`, `?share=${encodeURIComponent(token)}`);
  await student.browser.$('//button[normalize-space(.)="我已閱讀並同意，開始測驗"]').waitForExist({ timeout: 30_000 });
  await student.step('開啟測驗頁（分享連結）');
  if (student.navigationMethod) ctx.note(`WebDriver 的 url() 在這支手機上無效，改用「${student.navigationMethod}」打開網站`);
  const env = await student.fullscreenEnv();
  ctx.note(`全螢幕環境：${JSON.stringify(env)}`);
  const ios = student.platform === 'ios';
  if (ios) {
    check('iOS 測驗頁已拿掉 manifest（加入主畫面記目前網址）', env.manifestLinks === 0, env.manifestLinks);
    check('iOS 規則頁顯示加入主畫面說明', await student.textVisible('加入主畫面'));
    // 全螢幕時看不到 Safari 的分享按鈕，所以在開始作答前做「加入主畫面」。
    const home = await student.addToHomeScreenAndOpen('makeslide');
    for (const line of home.log) ctx.note(`加入主畫面：${line}`);
    if (home.openedQuiz !== null) check('從主畫面圖示開啟直接進到測驗頁', home.openedQuiz);
    if (home.addressBar !== null) check('主畫面 App 沒有網址列', !home.addressBar);
    await student.browser.$('//button[normalize-space(.)="我已閱讀並同意，開始測驗"]').waitForExist({ timeout: 30_000 });
    await student.step('回到 Safari 的測驗規則頁');
  }

  const tapped = await student.nativeTapButton('我已閱讀並同意，開始測驗');
  if (!tapped) await student.clickButton('我已閱讀並同意，開始測驗');
  ctx.note(`「開始測驗」用${tapped ? '作業系統層觸控' : 'WebDriver click（合成事件）'}按下`);
  await sleep(2500);
  const fsAtStart = await student.isFullscreen();
  await student.step('開始作答');
  ctx.note(`開始作答後${fsAtStart ? '已進入' : '沒有進入'}全螢幕`);
  if (env.requestFullscreen === 'function' || env.webkitRequestFullscreen === 'function') {
    check('支援全螢幕 API 的裝置在開始作答後進入全螢幕', fsAtStart, env);
  }
  await student.choose('I1-B');

  if (await student.swipeDownFromTop()) {
    await student.step('從最上緣往下滑之後');
    const countdown = await student.buttonVisible('返回全螢幕繼續作答');
    const lostHint = await student.textVisible('已退出全螢幕');
    ctx.note(`往下滑後：全螢幕${(await student.isFullscreen()) ? '仍在' : '已退出'}，${lostHint ? '有' : '沒有'}「點畫面回到全螢幕」提示，${countdown ? '有' : '沒有'}離開倒數`);
    await sleep(4000);
    await student.step('往下滑後再等 4 秒');
    ctx.note(`再等 4 秒：全螢幕${(await student.isFullscreen()) ? '仍在' : '已退出'}`);
    check('往下滑沒有出現離開倒數', !countdown);
    if (countdown) await student.returnIfAway();
    check('往下滑沒有被鎖卷', !(await student.textVisible('本次測驗已結束')));
    if (lostHint) {
      await student.nativeTapCenter();
      ctx.note(`點畫面後${(await student.isFullscreen()) ? '回到' : '沒有回到'}全螢幕`);
      await student.step('點畫面回到全螢幕');
    }
    check('往下滑後答案仍在', await student.isChosen('I1-B'));
  } else {
    ctx.note('本機模擬做不到最上緣往下滑，此項只在實機上檢查');
  }
  const progress = await teacher.progress(deckId);
  const leaves = progress.flatMap((p) => p.leaves ?? []);
  ctx.note(`老師端離開紀錄：${leaves.length} 筆 ${JSON.stringify(leaves)}`);

};

export const SCENARIOS: Record<string, Scenario> = { 'nav-lock': navLock, 'pull-refresh': pullRefresh, 'teacher-end': teacherEnd, 'essay-photo': essayPhoto, 'ipad-fullscreen': ipadFullscreen };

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
