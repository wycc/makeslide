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

export async function openBrowser(mode: Mode): Promise<Browser> {
  if (mode.kind === 'local') {
    return remote({
      logLevel: 'warn',
      capabilities: {
        browserName: 'chrome',
        'goog:chromeOptions': {
          mobileEmulation: { deviceName: 'Pixel 7' },
          args: process.env.DF_HEADED ? [] : ['--headless=new'],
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
      ? { platformName: 'iOS', 'appium:automationName': 'XCUITest', browserName: 'Safari', 'appium:newCommandTimeout': 240 }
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
    private readonly outDir: string,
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
  async loginAndOpenQuiz(account: Account, secret: string, deckId: string, userCode: string): Promise<void> {
    await this.browser.url(`${this.baseUrl}/#/`);
    await this.browser.execute((name: string, value: string, code: string) => {
      document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=86400; secure; samesite=lax`;
      window.localStorage.setItem('makeslide.ui_language', 'zh-TW');
      window.localStorage.setItem('makeslide.content_language', 'zh-TW');
      window.localStorage.setItem('makeslide.user_code', code);
    }, SESSION_COOKIE, mintSessionCookie(account, secret), userCode);
    await this.browser.refresh();
    await sleep(1500);
    // 站內換頁（與學生點連結相同），上一頁才有地方可回。
    await this.browser.execute((hash: string) => { window.location.hash = hash; }, `#/play/${deckId}/quizzes`);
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

  async clickButton(text: string, timeout = 60_000): Promise<void> {
    const el = await this.browser.$(buttonXPath(text));
    await el.waitForEnabled({ timeout });
    await el.click();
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
      await this.browser.switchContext(typeof web === 'string' ? web : web.id);
    }
  }

  /** 作業系統層的「上一頁」：Android 系統返回鍵／手勢，iOS Safari 從左邊緣往右滑。 */
  async backGesture(): Promise<void> {
    if (this.mode.kind === 'local') { await this.browser.back(); return; }
    if (this.mode.platform === 'android') {
      await this.native(() => this.browser.execute('mobile: pressKey', { keycode: 4 }));
    } else {
      await this.native(({ width, height }) => this.browser.execute('mobile: dragFromToForDuration', {
        duration: 0.3, fromX: 1, fromY: Math.round(height / 2), toX: Math.round(width * 0.8), toY: Math.round(height / 2),
      }));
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
