/**
 * 對「正在進行」的真實測驗做多人同時上線模擬（Chrome，headless）：N 位學生各自獨立的瀏覽器
 * context、各自的測試帳號，經老師的分享連結進來，輸入考場驗證碼、同意規則、作答、交卷。
 *
 * 和 e2e/specs/quiz-classroom-stress.spec.ts 不同：那支自己起後端、建測驗；這支打的是已部署的
 * 站台（預設 demo16 的公開網址）上老師已經開始的那一份測驗，看真實環境撐不撐得住。
 *
 * 身分：測試學生帳號 `loadtest-student-NN`（代碼 LT-NN），用站台的 AUTH_SESSION_SECRET 在本機簽
 * session cookie；考場驗證碼同樣在本機依伺服器的公式算出（金鑰只在本機用，不寫進報告）。
 * 錄影的測驗用 Chrome 假相機。
 *
 * 跑法：
 *   npx tsx e2e/scripts/live-quiz-load.ts --pdf <簡報 id> [--students 60] [--ramp-ms 30000] [--offset 0]
 * 產出：e2e/artifacts/live-load-<時間>/report.md（每位學生的歷程、失敗的 API、JS 例外、各階段耗時）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium, type BrowserContext, type Page } from '@playwright/test';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const ENV_FILE = process.env.LOAD_TARGET_ENV_FILE ?? '/home/cluster/.roo/worktrees/makeslide-demo16/.env';
const WORKTREE = path.dirname(ENV_FILE);
const PDF_ID = arg('pdf') ?? (() => { throw new Error('--pdf <簡報 id> 必填'); })();
const STUDENTS = Number(arg('students') ?? 60);
const RAMP_MS = Number(arg('ramp-ms') ?? 30_000);
/** 學生編號從 offset+1 起（同一帳號一場只能交一次，重跑時換一批）。 */
const OFFSET = Number(arg('offset') ?? 0);
const WINDOW_MS = 2 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!.replace(/^['"]|['"]$/g, '');
  }
  return out;
}
const env = readEnv(ENV_FILE);
const SECRET = env.AUTH_SESSION_SECRET ?? (() => { throw new Error('找不到 AUTH_SESSION_SECRET'); })();
const BASE = (process.env.LOAD_TARGET_URL ?? env.MAKESLIDE_PUBLIC_URL ?? '').replace(/\/$/, '');
const dbPath = path.resolve(WORKTREE, env.DB_PATH ?? './data/app.db');
const sql = (q: string) => execFileSync('sqlite3', ['-readonly', dbPath, q], { encoding: 'utf8' }).trim();

const session = sql(`SELECT active_quiz_id || '|' || quiz_session_id FROM pdf_sync_sessions WHERE pdf_id='${PDF_ID}' AND quiz_mode=1`);
if (!session) throw new Error(`簡報 ${PDF_ID} 沒有進行中的測驗`);
const [QUIZ_ID, SESSION_ID] = session.split('|') as [string, string];
const SHARE = sql(`SELECT token FROM pdf_shares WHERE pdf_id='${PDF_ID}' AND access='read_only' ORDER BY created_at DESC LIMIT 1`);
if (!SHARE) throw new Error('找不到唯讀分享連結（老師開考後考場畫面會自動建立）');

function accessCode(at = Date.now()): string {
  const digest = crypto.createHmac('sha256', SECRET).update(`quiz-access:${SESSION_ID}:${Math.floor(at / WINDOW_MS)}`).digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}
function sessionCookie(i: number): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub: `loadtest-student-${i}`, email: `lt${i}@loadtest.local`, name: `壓測學生 ${i}` }), 'utf8').toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')}`;
}
const codeFor = (i: number) => `LT-${String(i).padStart(2, '0')}`;

interface StudentLog {
  i: number; code: string; ok: boolean; stage: string; error?: string;
  timings: Record<string, number>; apiFailures: string[]; jsErrors: string[]; slowApis: string[];
  /** 看到完成畫面後，錄影上傳還要多久（毫秒）；recordingStatus 0＝3 分鐘內沒上傳完。 */
  recordingUploadMs?: number; recordingStatus?: number;
  /** 每答完一題後、交卷前，各題卡片上勾選的選項數（診斷答案是否在頁面上消失）。 */
  answerTrace: number[][]; checkedBeforeSubmit?: number[]; confirmLabel?: string;
}

async function checkedPerCard(cards: import('@playwright/test').Locator): Promise<number[]> {
  return cards.evaluateAll((els) => els.map((el) => el.querySelectorAll('input:checked').length));
}

async function runStudent(ctx: BrowserContext, i: number, t0: number): Promise<StudentLog> {
  const log: StudentLog = { i, code: codeFor(i), ok: false, stage: 'start', timings: {}, apiFailures: [], jsErrors: [], slowApis: [], answerTrace: [] };
  const mark = (name: string) => { log.timings[name] = Math.round((Date.now() - t0) / 100) / 10; log.stage = name; };
  const page: Page = await ctx.newPage();
  page.on('pageerror', (e) => log.jsErrors.push(e.message.slice(0, 200)));
  page.on('requestfailed', (r) => { if (r.url().includes('/api/')) log.apiFailures.push(`ERR ${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText ?? ''}`); });
  page.on('response', (res) => {
    const u = new URL(res.url());
    if (!u.pathname.startsWith('/api/')) return;
    if (res.status() >= 400) log.apiFailures.push(`${res.status()} ${res.request().method()} ${u.pathname}`);
    const timing = res.request().timing();
    const ms = timing.responseEnd > 0 ? timing.responseEnd : -1;
    if (ms > 3000) log.slowApis.push(`${Math.round(ms)}ms ${res.request().method()} ${u.pathname}`);
  });
  try {
    await page.goto(`${BASE}/#/play/${PDF_ID}?share=${SHARE}`, { timeout: 60_000 });
    mark('開啟分享連結');
    const later = page.getByRole('button', { name: '暫時不設定' });
    // 新帳號第一次登入會跳「要現在設定 API key 嗎？」蓋住按鈕（真實學生也一樣），出現就按掉。
    await page.addLocatorHandler(later, async () => { await later.click(); });
    const agree = page.getByRole('button', { name: '我已閱讀並同意，開始測驗' });
    // 分享連結的播放頁會輪詢，偵測到老師開考後自動進測驗頁。
    for (let k = 0; k < 120 && !(await agree.isVisible().catch(() => false)); k++) {
      await sleep(500);
    }
    await agree.waitFor({ state: 'visible', timeout: 5_000 });
    mark('進入規則頁');
    const codeBox = page.locator('input[placeholder="000000"]');
    if (await codeBox.isVisible().catch(() => false)) await codeBox.fill(accessCode());
    await agree.click({ timeout: 30_000 });
    // 驗證碼剛好換碼時被拒：重填一次。
    if (await page.getByRole('alert').isVisible().catch(() => false)) {
      await codeBox.fill(accessCode());
      await agree.click({ timeout: 30_000 });
    }
    const cards = page.locator('div.rounded-lg').filter({ has: page.locator('h3') }).filter({ has: page.locator('input[type=radio], input[type=checkbox]') });
    await cards.first().waitFor({ state: 'visible', timeout: 60_000 });
    mark('開始作答');
    const n = await cards.count();
    for (let q = 0; q < n; q++) {
      await sleep(rand(2_000, 8_000)); // 讀題
      const labels = cards.nth(q).locator('label');
      const total = await labels.count();
      const isMulti = (await cards.nth(q).locator('input[type=checkbox]').count()) > 0;
      const picks = isMulti ? [...new Set([rand(0, total - 1), rand(0, total - 1)])] : [rand(0, total - 1)];
      for (const p of picks) await labels.nth(p).click({ timeout: 15_000 });
      log.answerTrace.push(await checkedPerCard(cards));
    }
    log.checkedBeforeSubmit = await checkedPerCard(cards);
    mark(`答完 ${n} 題`);
    await sleep(rand(1_000, 5_000));
    // 錄影在交卷後才上傳：先掛上等待，交卷後量上傳花多久（學生可能一看到完成畫面就關掉分頁）。
    const recordingUpload = page.waitForResponse((r) => r.request().method() === 'POST' && /\/recordings$/.test(new URL(r.url()).pathname), { timeout: 180_000 })
      .then((r) => ({ status: r.status(), at: Date.now() })).catch(() => null);
    await page.getByRole('button', { name: '完成作答並離開' }).click({ timeout: 30_000 });
    const confirm = page.getByRole('button', { name: /^(確定離開|確認，仍要交卷)$/ });
    await confirm.waitFor({ timeout: 15_000 });
    log.confirmLabel = (await confirm.innerText()).trim();
    await confirm.click({ timeout: 15_000 });
    await page.getByText('你已完成作答').waitFor({ timeout: 60_000 });
    mark('交卷完成');
    const doneAt = Date.now();
    const upload = await recordingUpload;
    if (upload) {
      log.timings['錄影上傳完成'] = Math.round((upload.at - t0) / 100) / 10;
      log.recordingUploadMs = upload.at - doneAt;
      log.recordingStatus = upload.status;
    } else {
      log.recordingStatus = 0; // 3 分鐘內沒有完成上傳
    }
    await sleep(2_000);
    log.ok = true;
  } catch (err) {
    log.error = err instanceof Error ? err.message.split('\n')[0]!.slice(0, 200) : String(err);
    await page.screenshot({ path: path.join(OUT, `fail-${log.code}.png`) }).catch(() => undefined);
  }
  return log;
}

const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'artifacts', `live-load-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const host = new URL(BASE).hostname;
  console.log(`目標 ${host}，簡報 ${PDF_ID}，測驗 ${QUIZ_ID}，${STUDENTS} 位學生，${RAMP_MS / 1000} 秒內陸續進場`);
  const browser = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const t0 = Date.now();
  const logs = await Promise.all(Array.from({ length: STUDENTS }, async (_, k) => {
    const i = OFFSET + k + 1;
    await sleep(Math.round((RAMP_MS * k) / STUDENTS));
    const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
    await ctx.addCookies([{ name: 'makeslide_session', value: encodeURIComponent(sessionCookie(i)), domain: host, path: '/', secure: BASE.startsWith('https'), httpOnly: true, sameSite: 'Lax' }]);
    await ctx.addInitScript((code) => {
      window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
      window.localStorage.setItem('makeslide.content_language', 'zh-TW');
      window.localStorage.setItem('makeslide.user_code', code);
    }, codeFor(i));
    const r = await runStudent(ctx, i, t0);
    console.log(`${r.ok ? '✔' : '✘'} ${r.code} ${r.stage}${r.error ? `：${r.error}` : ''}（${r.timings[r.stage] ?? '?'}s）`);
    await ctx.close().catch(() => undefined);
    return r;
  }));
  await browser.close();

  // 伺服器端核對：交卷紀錄與錄影
  await sleep(3_000);
  const codes = logs.map((l) => `'${l.code}'`).join(',');
  const recordings = Number(sql(`SELECT count(DISTINCT code) FROM quiz_recordings WHERE session_id='${SESSION_ID}' AND code IN (${logs.map((l) => `'${l.code}'`).join(',')})`) || 0);
  const uploadMs = logs.map((l) => l.recordingUploadMs).filter((x): x is number => typeof x === 'number').sort((a, b) => a - b);
  const attempts = Number(sql(`SELECT count(*) FROM quiz_attempts WHERE session_id='${SESSION_ID}' AND code IN (${codes})`) || 0);
  const dupes = sql(`SELECT code || ':' || count(*) FROM quiz_attempts WHERE session_id='${SESSION_ID}' AND code IN (${codes}) GROUP BY code HAVING count(*) > 1`);
  // 交卷內容是否與畫面一致：畫面上作答的題數 vs 伺服器作答裡的題數（曾抓到交卷快照過時、少 1～4 題）。
  const serverAnswered = new Map<string, number>();
  for (const line of sql(`SELECT code || '|' || answers_json FROM quiz_attempts WHERE session_id='${SESSION_ID}' AND code IN (${codes})`).split('\n').filter(Boolean)) {
    const [code, json] = [line.slice(0, line.indexOf('|')), line.slice(line.indexOf('|') + 1)];
    const answers = JSON.parse(json) as Record<string, number[]>;
    serverAnswered.set(code, Object.values(answers).filter((v) => v.length > 0).length);
  }
  const mismatched = logs.filter((l) => l.checkedBeforeSubmit && serverAnswered.get(l.code) !== l.checkedBeforeSubmit.filter((n) => n > 0).length)
    .map((l) => `${l.code}（畫面 ${l.checkedBeforeSubmit!.filter((n) => n > 0).length} 題／伺服器 ${serverAnswered.get(l.code) ?? '無'}）`);
  const ok = logs.filter((l) => l.ok);
  const phase = (name: string) => {
    const v = logs.map((l) => l.timings[name]).filter((x): x is number => typeof x === 'number').sort((a, b) => a - b);
    return v.length ? `${v.length} 人，最快 ${v[0]}s／中位 ${v[Math.floor(v.length / 2)]}s／最慢 ${v[v.length - 1]}s` : '—';
  };
  const lines = [
    `# 線上測驗 ${STUDENTS} 人同時作答模擬`, '',
    `- 時間：${new Date(t0).toISOString()}，總長 ${Math.round((Date.now() - t0) / 1000)} 秒`,
    `- 目標：${host}；簡報 ${PDF_ID}；測驗 ${QUIZ_ID}；場次 ${SESSION_ID}`,
    `- 學生：${STUDENTS} 位（代碼 ${codeFor(OFFSET + 1)}～${codeFor(OFFSET + STUDENTS)}），${RAMP_MS / 1000} 秒內陸續進場，手機尺寸、Chrome 假相機`, '',
    '## 結果', '',
    `- 前端流程完成（看到「你已完成作答」）：**${ok.length}/${STUDENTS}**`,
    `- 伺服器的交卷紀錄（本次的學生）：**${attempts}** 份${dupes ? `；重複：${dupes.replace(/\n/g, '、')}` : '，無重複'}`,
    `- 交卷內容與畫面不一致：**${mismatched.length}** 人${mismatched.length ? `：${mismatched.join('、')}` : ''}`,
    `- 伺服器的監考錄影（本次的學生）：**${recordings}** 份${uploadMs.length ? `；看到完成畫面後錄影還要 ${(uploadMs[0]! / 1000).toFixed(1)}～${(uploadMs[uploadMs.length - 1]! / 1000).toFixed(1)} 秒才上傳完（中位 ${(uploadMs[Math.floor(uploadMs.length / 2)]! / 1000).toFixed(1)} 秒）` : ''}；上傳未完成或失敗：${logs.filter((l) => l.recordingStatus !== undefined && (l.recordingStatus === 0 || l.recordingStatus >= 400)).length} 人`,
    `- 失敗的 API 請求合計：${logs.reduce((s, l) => s + l.apiFailures.length, 0)}；JS 例外合計：${logs.reduce((s, l) => s + l.jsErrors.length, 0)}；超過 3 秒的 API：${logs.reduce((s, l) => s + l.slowApis.length, 0)}`, '',
    '## 各階段（從第一位進場起算）', '',
    ...['開啟分享連結', '進入規則頁', '開始作答', '交卷完成', '錄影上傳完成'].map((p) => `- ${p}：${phase(p)}`), '',
    '## 每位學生', '',
    '| 代碼 | 結果 | 停在 | 錯誤 | 失敗的 API | 慢的 API | JS 例外 |', '|---|---|---|---|---|---|---|',
    ...logs.map((l) => `| ${l.code} | ${l.ok ? '✔' : '✘'} | ${l.stage}（${l.timings[l.stage] ?? '?'}s） | ${l.error ?? ''} | ${[...new Set(l.apiFailures)].join('<br>')} | ${l.slowApis.slice(0, 3).join('<br>')} | ${[...new Set(l.jsErrors)].slice(0, 2).join('<br>')} |`),
  ];
  fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(logs, null, 2));
  console.log(`\n前端完成 ${ok.length}/${STUDENTS}，伺服器交卷 ${attempts} 份。報告：${path.join(OUT, 'report.md')}`);
}

void main().catch((err) => { console.error(err); process.exit(1); });
