/**
 * 手機（學生端）：WebdriverIO 連到 Device Farm 工作階段的 Appium 網址，開 Chrome（Android）或
 * Safari（iOS）。`--local` 模式改用本機 Chrome 的行動版模擬，用來在不花錢的情況下檢查腳本本身。
 *
 * 真實手勢（上一頁手勢、下拉重新整理）必須切到 NATIVE_APP context 才是作業系統層的操作；
 * 在網頁 context 下的 back() 只等於 history.back()，量不到手機實際的行為。
 */
import fs from 'node:fs';
import path from 'node:path';
import { remote } from 'webdriverio';
import type { Platform } from './deviceFarm';
import { mintSessionCookie, SESSION_COOKIE, type Account } from './teacher';

export type Browser = WebdriverIO.Browser;
export type Mode = { kind: 'device'; platform: Platform; endpoint: string } | { kind: 'local' };

export async function openBrowser(mode: Mode, startUrl: string): Promise<Browser> {
  const browser = await createBrowser(mode, startUrl);
  // iOS Safari 工作階段的 script 逾時預設幾乎是 0（executeAsync 會「after 1 ms」逾時），明確設定。
  await browser.setTimeout({ script: 30_000 }).catch(() => undefined);
  return browser;
}

async function createBrowser(mode: Mode, startUrl: string): Promise<Browser> {
  if (mode.kind === 'local') {
    return remote({
      logLevel: 'warn',
      capabilities: {
        browserName: 'chrome',
        'goog:chromeOptions': {
          mobileEmulation: { deviceName: 'Pixel 7' },
          // 本機沒有真的相機：用 Chrome 的假相機（彩色測試畫面）並自動允許權限，只為了檢查腳本流程。
          args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(process.env.DF_HEADED ? [] : ['--headless=new'])],
        },
      },
    });
  }
  const u = new URL(mode.endpoint);
  return remote({
    logLevel: 'warn',
    protocol: u.protocol.replace(':', '') as 'https',
    hostname: u.hostname,
    port: u.port ? Number(u.port) : 443,
    path: u.pathname + u.search,
    connectionRetryTimeout: 180_000,
    capabilities: mode.platform === 'ios'
      // Safari 不一定會照 url() 導覽（實機上停在 Safari 自己的「History」頁），所以一開始就指定起始網址。
      ? { platformName: 'iOS', 'appium:automationName': 'XCUITest', browserName: 'Safari', 'appium:newCommandTimeout': 240, 'appium:safariInitialUrl': startUrl }
      : { platformName: 'Android', 'appium:automationName': 'UiAutomator2', browserName: 'Chrome', 'appium:newCommandTimeout': 240 },
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 依測驗頁的實際結構：每個選項是 <label><input/>選項文字</label>。 */
const optionXPath = (text: string) => `//label[normalize-space(.)="${text}"]//input`;
const buttonXPath = (text: string) => `//button[normalize-space(.)="${text}"]`;

export class Student {
  readonly steps: Array<{ at: string; step: string; screenshot?: string }> = [];
  private shot = 0;

  constructor(
    readonly browser: Browser,
    readonly mode: Mode,
    private readonly baseUrl: string,
    readonly outDir: string,
  ) {}

  get platform(): Platform | 'local' { return this.mode.kind === 'device' ? this.mode.platform : 'local'; }

  async step(step: string): Promise<void> {
    let screenshot: string | undefined;
    try {
      screenshot = path.join(this.outDir, `${String(++this.shot).padStart(2, '0')}.png`);
      fs.writeFileSync(screenshot, Buffer.from(await this.browser.takeScreenshot(), 'base64'));
    } catch { screenshot = undefined; }
    this.steps.push({ at: new Date().toISOString(), step, screenshot: screenshot && path.basename(screenshot) });
    console.log(`    · ${step}`);
  }

  /** 先開首頁，用 document.cookie 登入（iOS Safari 無法由 WebDriver 寫 httpOnly cookie），再換頁進測驗。 */
  /**
   * 導覽到目標網站並確認真的到了。iOS Safari 的 url() 有時沒有作用，停在 Safari 自己的頁面——
   * 在那裡寫 cookie／localStorage 會得到「The operation is insecure」。讀 location.href 不會丟錯。
   */
  async gotoSite(url: string): Promise<void> {
    const target = new URL(url);
    // 只比網域不夠：停在同網域的 /api/health 時會誤以為已到首頁而不導覽（2026-12-15 iPad 實測）。
    // 路徑也要對（/ 會被轉到 /index.html）。
    const samePath = (href: string) => {
      try {
        const u = new URL(href);
        const norm = (p: string) => (p === '/' ? '/index.html' : p);
        return u.origin === target.origin && norm(u.pathname) === norm(target.pathname);
      } catch { return false; }
    };
    const arrived = async (tries: number) => {
      for (let i = 0; i < tries; i++) {
        const href = await this.browser.execute(() => window.location.href).catch(() => '');
        const ready = await this.browser.execute(() => document.readyState).catch(() => '');
        if (samePath(href) && ready !== 'loading') return true;
        await sleep(500);
      }
      return false;
    };
    const ios = this.mode.kind === 'device' && this.mode.platform === 'ios';
    // Device Farm 的 Appium（xcuitest 9.x）在 iOS 27 上 url() 會送 Page.navigate，Safari 回「not found」，
    // 頁面停在 about:blank。所以 iOS 依序試：url() → 頁面內改 location → 像真人一樣在網址列輸入。
    const attempts: Array<[string, () => Promise<unknown>]> = [
      ['url()', () => this.browser.url(url)],
      ...(ios ? [
        ['location.href', () => this.browser.execute((u: string) => { window.location.href = u; }, url)],
        ['網址列輸入', () => this.typeUrlInSafari(url)],
      ] as Array<[string, () => Promise<unknown>]> : []),
    ];
    const failures: string[] = [];
    for (const [name, go] of attempts) {
      try { await go(); } catch (err) { failures.push(`${name}: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`); }
      if (await arrived(ios ? 16 : 30)) {
        if (name !== 'url()') this.navigationMethod = name;
        return;
      }
    }
    const href = await this.browser.execute(() => window.location.href).catch(() => '?');
    throw new Error(`瀏覽器沒有打開目標網站（目前在 ${href}；${failures.join('；') || '各方法都沒有導覽'}）`);
  }

  /** 實際用哪個方法打開網站（url() 以外的方法才記，寫進報告）。 */
  navigationMethod: string | null = null;

  /** iOS Safari：切到原生畫面，點網址列、輸入網址、送出。 */
  private async typeUrlInSafari(url: string): Promise<void> {
    await this.native(async () => {
      const field = await this.browser.$('-ios predicate string:type == "XCUIElementTypeTextField"');
      if (!(await field.isExisting())) {
        const bar = await this.browser.$('-ios predicate string:(type == "XCUIElementTypeButton" OR type == "XCUIElementTypeOther") AND (name == "Address" OR name == "URL" OR label CONTAINS[c] "Address" OR label CONTAINS[c] "Search or enter website" OR value CONTAINS[c] "Search or enter website")');
        await bar.click();
      }
      await field.waitForExist({ timeout: 8000 });
      await field.click().catch(() => undefined);
      await field.clearValue().catch(() => undefined);
      await field.addValue(`${url}\n`);
      await sleep(2500);
    });
  }

  async loginAndOpenQuiz(account: Account, secret: string, deckId: string, userCode: string, query = ''): Promise<void> {
    // 先開同站、不需登入也不會跳轉的 JSON 端點寫 cookie：未登入時首頁會自動導向 Google 登入，
    // 在首頁上寫會和跳轉搶時間（Pixel Tablet 上 cookie 寫到了 Google 的頁面，學生始終沒登入）。
    await this.gotoSite(`${this.baseUrl}/api/health`);
    await this.browser.execute((name: string, value: string, code: string) => {
      document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=86400; secure; samesite=lax`;
      window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
      window.localStorage.setItem('makeslide.content_language', 'zh-TW');
      window.localStorage.setItem('makeslide.user_code', code);
    }, SESSION_COOKIE, mintSessionCookie(account, secret), userCode);
    await this.gotoSite(`${this.baseUrl}/#/`);
    await sleep(2500);
    const href = await this.browser.execute(() => window.location.href).catch(() => '');
    if (!href.startsWith(new URL(this.baseUrl).origin)) throw new Error(`登入 cookie 沒有生效，被導到 ${href.split('?')[0]}`);
    if (this.mode.kind === 'device' && this.mode.platform === 'ios' && this.iosBackMethod === null) {
      this.backCalibration = await this.calibrateIosBack();
      // 校正按的返回鍵可能多退一步，退回寫 cookie 用的 /api/health；確認還在首頁，不是就重開。
      const where = await this.browser.execute(() => window.location.pathname + window.location.hash).catch(() => '');
      if (!where.startsWith('/#/')) await this.gotoSite(`${this.baseUrl}/#/`);
    }
    // 站內換頁（與學生點連結相同），上一頁才有地方可回。
    await this.browser.execute((hash: string) => { window.location.hash = hash; }, `#/play/${deckId}/quizzes${query}`);
    // iOS 校正按的返回鍵可能晚一步生效，把頁面退回 /api/health，改 hash 就停在 JSON 頁上
    //（2026-12-15 iPad 實測）。確認真的到了測驗頁，沒有就直接開完整網址。
    let onQuiz = false;
    for (let i = 0; i < 10 && !onQuiz; i++) {
      await sleep(500);
      const where = await this.browser.execute(() => window.location.pathname + window.location.hash).catch(() => '');
      onQuiz = !where.startsWith('/api/') && where.includes(`/play/${deckId}/quizzes`);
    }
    if (!onQuiz) await this.gotoSite(`${this.baseUrl}/#/play/${deckId}/quizzes${query}`);
    // 新帳號第一次登入會跳「要現在設定 API key 嗎？」，蓋在測驗規則上（學生也一樣，見報告）。
    this.apiKeyPromptShown = false;
    for (let i = 0; i < 10; i++) {
      if (await this.buttonVisible('暫時不設定')) {
        this.apiKeyPromptShown = true;
        await this.step('第一次登入跳出 API key 提示');
        await this.clickButton('暫時不設定', 5000);
        break;
      }
      if (await this.buttonVisible('我已閱讀並同意，開始測驗')) break;
      await sleep(500);
    }
  }

  apiKeyPromptShown = false;
  backCalibration: string | null = null;

  async clickButton(text: string, timeout = 60_000): Promise<void> {
    const el = await this.browser.$(buttonXPath(text));
    await el.waitForEnabled({ timeout });
    await el.click();
  }

  /** 按鈕文字含圖示（例如「📷 開啟相機」）時用包含比對。 */
  async clickButtonContaining(text: string, timeout = 30_000): Promise<void> {
    const el = await this.browser.$(`//button[contains(normalize-space(.), "${text}")]`);
    await el.waitForEnabled({ timeout });
    await el.click();
  }

  /**
   * 相機權限：getUserMedia 會跳出系統層的對話框（Android Chrome 的網站權限、可能再加上 Android 系統
   * 給 Chrome 的相機權限；iOS Safari 的「要求取用相機」），網頁 context 看不到，要切到 NATIVE_APP 去按。
   * 回傳按了哪些按鈕（寫進報告）；本機模式由 Chrome 參數自動允許。
   */
  async grantCameraPermission(waitMs = 15_000): Promise<string[]> {
    if (this.mode.kind === 'local') return [];
    const ios = this.mode.platform === 'ios';
    const labels = ['While using the app', 'Only this time', 'Allow this time', 'Allow', 'ALLOW', '使用應用程式時', '僅允許這一次', '這次允許', '允許'];
    const pressed: string[] = [];
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      const ready = await this.browser.execute(() => {
        const v = document.querySelector('video');
        return Boolean(v && v.videoWidth > 0);
      }).catch(() => false);
      if (ready) break;
      const hit = await this.native(async () => {
        for (const label of labels) {
          const sel = ios
            ? `-ios predicate string:type == "XCUIElementTypeButton" AND (label == "${label}" OR name == "${label}")`
            : `android=new UiSelector().clickable(true).textMatches("(?i)^${label}$")`;
          const el = await this.browser.$(sel);
          if (await el.isExisting().catch(() => false)) {
            await el.click().catch(() => undefined);
            return label;
          }
        }
        return null;
      }).catch(() => null);
      if (hit) { pressed.push(hit); await sleep(1500); continue; }
      await sleep(1000);
    }
    return pressed;
  }

  /** 相機預覽的實際解析度（還沒有畫面時為 null）。 */
  async videoSize(): Promise<{ width: number; height: number } | null> {
    return this.browser.execute(() => {
      const v = document.querySelector('video');
      return v && v.videoWidth > 0 ? { width: v.videoWidth, height: v.videoHeight } : null;
    });
  }

  /** 已拍下、等待上傳的作答照片張數。 */
  async photoCount(): Promise<number> {
    return this.browser.execute(() => document.querySelectorAll('img[alt^="answer-"]').length);
  }

  async buttonVisible(text: string): Promise<boolean> {
    const el = await this.browser.$(buttonXPath(text));
    return el.isDisplayed().catch(() => false);
  }

  async textVisible(text: string): Promise<boolean> {
    return this.browser.execute((t: string) => document.body.innerText.includes(t), text);
  }

  async choose(option: string): Promise<void> {
    const el = await this.browser.$(optionXPath(option));
    await el.waitForExist({ timeout: 30_000 });
    // 點 label 本身（手機上點選項列，而不是那個很小的圓點），與學生的實際操作相同。
    await (await el.parentElement()).click();
  }

  async isChosen(option: string): Promise<boolean> {
    return this.browser.execute((t: string) => {
      const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === t);
      return Boolean(label?.querySelector('input')?.checked);
    }, option);
  }

  /** 監考是否真的進入全螢幕（iPhone Safari 不支援元素全螢幕，iPad 與 Android 支援）。 */
  async isFullscreen(): Promise<boolean> {
    return this.browser.execute(() => Boolean(document.fullscreenElement ?? (document as unknown as { webkitFullscreenElement?: Element }).webkitFullscreenElement));
  }

  async hash(): Promise<string> {
    return this.browser.execute(() => window.location.hash);
  }

  async setReloadMarker(): Promise<void> {
    await this.browser.execute(() => { (window as unknown as { __dfMarker?: number }).__dfMarker = 1; });
  }

  async reloadMarkerSurvived(): Promise<boolean> {
    return this.browser.execute(() => (window as unknown as { __dfMarker?: number }).__dfMarker === 1);
  }

  private async native<T>(fn: (size: { width: number; height: number }) => Promise<T>): Promise<T> {
    const web = await this.browser.getContext();
    await this.browser.switchContext('NATIVE_APP');
    try {
      return await fn(await this.browser.getWindowSize());
    } finally {
      // 換頁後原本的 webview context 可能換了 id，切不回去就改切到任一個 WEBVIEW。
      try {
        await this.browser.switchContext(typeof web === 'string' ? web : web.id);
      } catch {
        for (let i = 0; i < 10; i++) {
          const contexts = (await this.browser.getContexts()) as Array<string | { id: string }>;
          const webview = contexts.map((c) => (typeof c === 'string' ? c : c.id)).find((id) => id.startsWith('WEBVIEW'));
          if (webview) { await this.browser.switchContext(webview); break; }
          await sleep(1000);
        }
      }
    }
  }

  /**
   * iOS 上用哪種方式做「上一頁」：先校正左緣右滑是否真的會讓 Safari 回上一頁，
   * 不會就改按 Safari 工具列的返回鍵（兩者都是學生實際會做的操作）。
   */
  iosBackMethod: 'swipe' | 'button' | null = null;

  private async iosSwipeBack(): Promise<void> {
    await this.native(({ width, height }) => this.browser.execute('mobile: dragFromToForDuration', {
      duration: 0.3, fromX: 1, fromY: Math.round(height / 2), toX: Math.round(width * 0.8), toY: Math.round(height / 2),
    }));
  }

  private async iosBackButton(): Promise<void> {
    await this.native(async () => {
      const button = await this.browser.$('-ios predicate string:type == "XCUIElementTypeButton" AND (name == "BackButton" OR name == "Back" OR label == "Back" OR label == "返回" OR label == "上一頁")');
      await button.waitForExist({ timeout: 5000 });
      await button.click();
    });
  }

  /** 在非測驗頁推一筆歷史紀錄，試哪種返回方式真的會回上一頁。回傳說明（寫進報告）。 */
  async calibrateIosBack(): Promise<string> {
    const probe = async (back: () => Promise<void>) => {
      await this.browser.execute(() => { window.history.pushState({ dfProbe: 1 }, '', '#/?dfprobe=1'); });
      await sleep(500);
      try { await back(); } catch { return false; }
      await sleep(1500);
      return !(await this.browser.execute(() => window.location.hash.includes('dfprobe')));
    };
    if (await probe(() => this.iosSwipeBack())) { this.iosBackMethod = 'swipe'; return 'iOS 左緣右滑會觸發上一頁，用滑動測試'; }
    if (await probe(() => this.iosBackButton())) { this.iosBackMethod = 'button'; return 'iOS 左緣右滑在這台裝置上沒有觸發上一頁，改按 Safari 返回鍵測試'; }
    throw new Error('iOS 上無法觸發上一頁（左緣右滑與 Safari 返回鍵都沒有作用），上一頁相關檢查無法進行');
  }

  /** 作業系統層的「上一頁」：Android 系統返回鍵；iOS 依校正結果用左緣右滑或 Safari 返回鍵。 */
  async backGesture(): Promise<void> {
    if (this.mode.kind === 'local') { await this.browser.back(); return; }
    if (this.mode.platform === 'android') {
      await this.native(() => this.browser.execute('mobile: pressKey', { keycode: 4 }));
    } else if (this.iosBackMethod === 'button') {
      await this.iosBackButton();
    } else {
      await this.iosSwipeBack();
    }
    await sleep(1500);
  }

  /** 在頁面頂端往下拉（瀏覽器的下拉重新整理）。本機模擬做不到，回傳 false。 */
  async pullToRefresh(): Promise<boolean> {
    if (this.mode.kind === 'local') return false;
    await this.browser.execute(() => window.scrollTo(0, 0));
    await this.native(({ width, height }) => this.mode.kind === 'device' && this.mode.platform === 'ios'
      ? this.browser.execute('mobile: dragFromToForDuration', {
        duration: 0.8, fromX: Math.round(width / 2), fromY: Math.round(height * 0.3), toX: Math.round(width / 2), toY: Math.round(height * 0.85),
      })
      : this.browser.execute('mobile: dragGesture', {
        startX: Math.round(width / 2), startY: Math.round(height * 0.3), endX: Math.round(width / 2), endY: Math.round(height * 0.85), speed: 1200,
      }));
    await sleep(3000);
    return true;
  }

  /** 學生自己的作答草稿（從頁面內用學生的 cookie 讀）。 */
  async serverDraft(deckId: string, quizId: number): Promise<Record<string, number[]> | null> {
    return this.browser.executeAsync((d: string, q: number, done: (v: Record<string, number[]> | null) => void) => {
      void (async () => {
        try {
          const clientId = window.sessionStorage.getItem(`makeslide.sync.client.${d}`) ?? '';
          const state = await (await fetch(`api/pdfs/${d}/sync/state?client_id=${encodeURIComponent(clientId)}`)).json() as { quiz_session_id: string };
          const res = await fetch(`api/pdfs/${d}/quizzes/${q}/draft?client_id=${encodeURIComponent(clientId)}&session_id=${encodeURIComponent(state.quiz_session_id)}`);
          done(res.ok ? ((await res.json()) as { answers: Record<string, number[]> }).answers : null);
        } catch { done(null); }
      })();
    }, deckId, quizId);
  }

  /** 全螢幕 API 與安裝 App 相關的環境（寫進報告，用來判斷 iPad 為何進不了全螢幕）。 */
  async fullscreenEnv(): Promise<Record<string, unknown>> {
    return this.browser.execute(() => {
      const el = document.createElement('div') as HTMLDivElement & { webkitRequestFullscreen?: unknown };
      const doc = document as Document & { webkitFullscreenEnabled?: boolean };
      return {
        ua: navigator.userAgent,
        requestFullscreen: typeof el.requestFullscreen,
        webkitRequestFullscreen: typeof el.webkitRequestFullscreen,
        fullscreenEnabled: document.fullscreenEnabled,
        webkitFullscreenEnabled: doc.webkitFullscreenEnabled,
        pointerCoarse: window.matchMedia('(pointer: coarse)').matches,
        manifestLinks: document.querySelectorAll('link[rel="manifest"]').length,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      };
    });
  }

  /**
   * 以作業系統層的觸控點按鈕（真的使用者手勢）。WebDriver 在網頁 context 的 click 是合成事件，
   * Safari 不把它當使用者手勢，requestFullscreen 會被拒——那樣量到的「沒進全螢幕」是測試造成的。
   * 找不到原生元素時回傳 false，由呼叫端改用一般 click。
   */
  async nativeTapButton(label: string): Promise<boolean> {
    if (this.mode.kind === 'local' || this.mode.platform !== 'ios') return false;
    return this.native(async () => {
      const el = await this.browser.$(`-ios predicate string:type == "XCUIElementTypeButton" AND (label == "${label}" OR name == "${label}")`);
      if (!(await el.isExisting().catch(() => false))) return false;
      await el.click();
      return true;
    }).catch(() => false);
  }

  /** 從螢幕最上緣往下滑（平板上這會叫出網址列／退出全螢幕）。本機模式做不到，回傳 false。 */
  async swipeDownFromTop(): Promise<boolean> {
    if (this.mode.kind === 'local') return false;
    const ios = this.mode.platform === 'ios';
    await this.native(({ width, height }) => ios
      ? this.browser.execute('mobile: dragFromToForDuration', {
        duration: 0.4, fromX: Math.round(width / 2), fromY: 2, toX: Math.round(width / 2), toY: Math.round(height * 0.45),
      })
      : this.browser.execute('mobile: dragGesture', {
        startX: Math.round(width / 2), startY: 2, endX: Math.round(width / 2), endY: Math.round(height * 0.45), speed: 1500,
      }));
    await sleep(2500);
    return true;
  }

  /** 在畫面中間點一下（作業系統層觸控，算使用者手勢）。 */
  async nativeTapCenter(): Promise<void> {
    if (this.mode.kind === 'local') return;
    await this.native(({ width, height }) => this.browser.execute('mobile: tap', { x: Math.round(width / 2), y: Math.round(height * 0.55) }));
    await sleep(1500);
  }

  /**
   * iOS Safari：分享 →「加入主畫面」→「加入」，回主畫面點新圖示開啟，記錄開啟後畫面上有沒有網址列、
   * 是不是測驗頁。回傳每一步的說明（寫進報告）；任一步做不到就停在那裡並說明。
   */
  async addToHomeScreenAndOpen(iconHint: string): Promise<{ log: string[]; openedQuiz: boolean | null; addressBar: boolean | null }> {
    const log: string[] = [];
    const result = { log, openedQuiz: null as boolean | null, addressBar: null as boolean | null };
    if (this.mode.kind === 'local' || this.mode.platform !== 'ios') { log.push('只在 iOS 實機上做'); return result; }
    const find = async (predicate: string, timeout = 6000) => {
      const el = await this.browser.$(`-ios predicate string:${predicate}`);
      try { await el.waitForExist({ timeout }); return el; } catch { return null; }
    };
    await this.native(async ({ width, height }) => {
      const share = await find('type == "XCUIElementTypeButton" AND (name == "ShareButton" OR label == "Share" OR label == "分享")');
      if (!share) { log.push('找不到 Safari 的分享按鈕'); return; }
      await share.click();
      await sleep(2000);
      await this.step('Safari 分享選單');
      let add = await find('(label == "Add to Home Screen" OR label == "加入主畫面" OR name == "Add to Home Screen")', 4000);
      for (let i = 0; i < 3 && !add; i++) {
        await this.browser.execute('mobile: swipe', { direction: 'up' }).catch(() => undefined);
        await sleep(1000);
        add = await find('(label == "Add to Home Screen" OR label == "加入主畫面" OR name == "Add to Home Screen")', 2000);
      }
      if (!add) { log.push('分享選單裡找不到「加入主畫面」'); return; }
      await add.click();
      await sleep(2500);
      await this.step('加入主畫面對話框');
      const confirm = await find('type == "XCUIElementTypeButton" AND (label == "Add" OR label == "加入" OR name == "Add")');
      if (!confirm) { log.push('加入主畫面對話框沒有「加入」按鈕'); return; }
      await confirm.click();
      log.push('已加入主畫面');
      await sleep(3000);
      await this.browser.execute('mobile: pressButton', { name: 'home' });
      await sleep(2500);
      await this.step('主畫面');
      let icon = await find(`type == "XCUIElementTypeIcon" AND label CONTAINS[c] "${iconHint}"`, 4000);
      for (let i = 0; i < 4 && !icon; i++) {
        // 新圖示可能被放到下一頁主畫面。
        await this.browser.execute('mobile: dragFromToForDuration', { duration: 0.3, fromX: Math.round(width * 0.85), fromY: Math.round(height / 2), toX: Math.round(width * 0.1), toY: Math.round(height / 2) }).catch(() => undefined);
        await sleep(1200);
        icon = await find(`type == "XCUIElementTypeIcon" AND label CONTAINS[c] "${iconHint}"`, 2000);
      }
      if (!icon) { log.push(`主畫面上找不到含「${iconHint}」的圖示`); return; }
      log.push(`主畫面圖示名稱：「${await icon.getAttribute('label')}」`);
      await icon.click();
      await sleep(8000);
      await this.step('從主畫面圖示開啟');
      const source = await this.browser.getPageSource().catch(() => '');
      fs.writeFileSync(path.join(this.outDir, 'webapp-source.xml'), source);
      result.addressBar = /XCUIElementTypeTextField[^>]*(Address|URL|網址)/i.test(source) || /name="(URL|Address)"/.test(source);
      result.openedQuiz = /測驗規則|我已閱讀並同意|請輸入使用者代碼/.test(source);
      log.push(`開啟後：${result.openedQuiz ? '是測驗頁' : '不是測驗頁'}，${result.addressBar ? '有' : '沒有'}網址列`);
      // 回到 Safari，讓之後的情境與工作階段收尾正常。
      await this.browser.execute('mobile: activateApp', { bundleId: 'com.apple.mobilesafari' }).catch(() => undefined);
      await sleep(2000);
    }).catch((err) => { log.push(`例外：${err instanceof Error ? err.message.slice(0, 160) : String(err)}`); });
    return result;
  }

  /** 全螢幕被系統動作打斷時（例如 Android 返回鍵先退出全螢幕），按「返回全螢幕繼續作答」。 */
  async returnIfAway(): Promise<boolean> {
    if (await this.buttonVisible('返回全螢幕繼續作答')) {
      await this.clickButton('返回全螢幕繼續作答', 5000);
      await sleep(800);
      return true;
    }
    return false;
  }
}
