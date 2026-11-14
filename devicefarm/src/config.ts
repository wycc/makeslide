/**
 * 設定來源（全部可用環境變數覆寫）：
 * - 目標站台與 session 金鑰：預設讀 demo16 的 .env（MAKESLIDE_PUBLIC_URL、AUTH_SESSION_SECRET）。
 *   金鑰只在本機用來簽測試帳號的 cookie，不寫進 repo、不上傳到 AWS。
 * - AWS：以 profile 取得憑證（預設 makeslide-devicefarm，由使用者自己 `aws configure`），
 *   Device Farm 只有 us-west-2。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_FILE = path.join(ROOT, '.state.json');
export const REGION = 'us-west-2';
export const PROJECT_NAME = process.env.DF_PROJECT_NAME ?? 'makeslide-real-device';

const DEFAULT_ENV_FILE = '/home/cluster/.roo/worktrees/makeslide-demo16/.env';

function readEnvFile(file: string): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

export interface TargetConfig {
  baseUrl: string;
  sessionSecret: string;
}

export function targetConfig(): TargetConfig {
  const env = readEnvFile(process.env.DF_TARGET_ENV_FILE ?? DEFAULT_ENV_FILE);
  const baseUrl = (process.env.DF_TARGET_URL ?? env.MAKESLIDE_PUBLIC_URL ?? '').replace(/\/+$/, '');
  const sessionSecret = process.env.DF_SESSION_SECRET ?? env.AUTH_SESSION_SECRET ?? '';
  if (!baseUrl) throw new Error('找不到測試目標網址：請設定 DF_TARGET_URL，或確認 demo16 的 .env 有 MAKESLIDE_PUBLIC_URL');
  if (!sessionSecret) throw new Error('找不到 AUTH_SESSION_SECRET：請設定 DF_SESSION_SECRET 或 DF_TARGET_ENV_FILE');
  return { baseUrl, sessionSecret };
}

export interface State {
  projectArn?: string;
}

export function readState(): State {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as State; } catch { return {}; }
}

export function writeState(state: State): void {
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

export function projectArn(): string {
  const arn = process.env.DF_PROJECT_ARN ?? readState().projectArn;
  if (!arn) throw new Error('尚未建立 Device Farm 專案：先執行 `npm run setup`，或設定 DF_PROJECT_ARN');
  return arn;
}

export function artifactsDir(runId: string): string {
  const dir = path.join(ROOT, 'artifacts', runId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
