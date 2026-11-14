/**
 * Device Farm 遠端操作工作階段（remote access session）的生命週期。
 *
 * 計費從工作階段開始算到停止，所以每個建立的工作階段都必須在 finally 裡停掉；
 * `cleanup` 指令另外會把專案裡還在跑的工作階段全部停掉，當作最後的保險。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  CreateProjectCommand,
  CreateRemoteAccessSessionCommand,
  DeviceFarmClient,
  GetRemoteAccessSessionCommand,
  ListArtifactsCommand,
  ListDevicesCommand,
  ListProjectsCommand,
  ListRemoteAccessSessionsCommand,
  StopRemoteAccessSessionCommand,
  type Device,
} from '@aws-sdk/client-device-farm';
import { PROJECT_NAME, REGION } from './config';

export const client = new DeviceFarmClient({ region: REGION });

export type Platform = 'android' | 'ios';

export async function ensureProject(): Promise<string> {
  let nextToken: string | undefined;
  do {
    const page = await client.send(new ListProjectsCommand({ nextToken }));
    const found = page.projects?.find((p) => p.name === PROJECT_NAME);
    if (found?.arn) return found.arn;
    nextToken = page.nextToken;
  } while (nextToken);
  const created = await client.send(new CreateProjectCommand({ name: PROJECT_NAME, defaultJobTimeoutMinutes: 30 }));
  if (!created.project?.arn) throw new Error('CreateProject 沒有回傳 arn');
  return created.project.arn;
}

function compareVersions(a = '', b = ''): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export type FormFactor = 'PHONE' | 'TABLET';

/** 可遠端操作、可用度高的公用手機（或平板），新版系統排前面。 */
export async function listPhones(platform: Platform, formFactor: FormFactor = 'PHONE'): Promise<Device[]> {
  const devices: Device[] = [];
  let nextToken: string | undefined;
  do {
    const page = await client.send(new ListDevicesCommand({
      nextToken,
      filters: [
        { attribute: 'PLATFORM', operator: 'EQUALS', values: [platform === 'ios' ? 'IOS' : 'ANDROID'] },
        { attribute: 'FORM_FACTOR', operator: 'EQUALS', values: [formFactor] },
        { attribute: 'REMOTE_ACCESS_ENABLED', operator: 'EQUALS', values: ['TRUE'] },
        { attribute: 'AVAILABILITY', operator: 'EQUALS', values: ['HIGHLY_AVAILABLE'] },
        { attribute: 'FLEET_TYPE', operator: 'EQUALS', values: ['PUBLIC'] },
      ],
    }));
    devices.push(...(page.devices ?? []));
    nextToken = page.nextToken;
  } while (nextToken);
  return devices.sort((a, b) => compareVersions(b.os, a.os));
}

export interface ResolvedDevice {
  arn: string;
  platform: Platform;
  label: string;
  /** 報告與產出目錄用的名稱（android、ios、android-tablet、ios-tablet）。 */
  slot: string;
}

const SPECS: Record<string, [Platform, FormFactor]> = {
  android: ['android', 'PHONE'],
  ios: ['ios', 'PHONE'],
  'android-tablet': ['android', 'TABLET'],
  'ios-tablet': ['ios', 'TABLET'],
};

const slotOf = (d: Device) => `${d.platform === 'IOS' ? 'ios' : 'android'}${d.formFactor === 'TABLET' ? '-tablet' : ''}`;

/** `android`／`ios`／`android-tablet`／`ios-tablet` 取該類最新系統的一台；也可直接給 device ARN。 */
export async function resolveDevice(spec: string): Promise<ResolvedDevice> {
  if (spec.startsWith('arn:')) {
    const all = (await Promise.all(Object.values(SPECS).map(([p, f]) => listPhones(p, f)))).flat();
    const d = all.find((x) => x.arn === spec);
    if (!d?.arn) throw new Error(`找不到可遠端操作的裝置：${spec}`);
    return { arn: d.arn, platform: d.platform === 'IOS' ? 'ios' : 'android', label: `${d.name} (${d.os})`, slot: slotOf(d) };
  }
  const kind = SPECS[spec];
  if (!kind) throw new Error(`裝置規格只能是 ${Object.keys(SPECS).join('、')} 或 device ARN：${spec}`);
  const [d] = await listPhones(kind[0], kind[1]);
  if (!d?.arn) throw new Error(`Device Farm 目前沒有可遠端操作的 ${spec}`);
  return { arn: d.arn, platform: kind[0], label: `${d.name} (${d.os})`, slot: spec };
}

export interface RunningSession {
  arn: string;
  endpoint: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startSession(
  projectArn: string,
  deviceArn: string,
  name: string,
  log: (m: string) => void,
  /** 建立當下就回報 ARN：還在排隊／準備中的工作階段被中斷時也要能停掉。 */
  onCreated: (arn: string) => void = () => undefined,
): Promise<RunningSession> {
  const created = await client.send(new CreateRemoteAccessSessionCommand({
    projectArn,
    deviceArn,
    name,
    configuration: { billingMethod: 'METERED' },
  }));
  const arn = created.remoteAccessSession?.arn;
  if (!arn) throw new Error('CreateRemoteAccessSession 沒有回傳 arn');
  onCreated(arn);
  const deadline = Date.now() + 15 * 60_000;
  let last = '';
  while (Date.now() < deadline) {
    const { remoteAccessSession: s } = await client.send(new GetRemoteAccessSessionCommand({ arn }));
    if (s?.status !== last) { last = s?.status ?? ''; log(`工作階段狀態：${last}`); }
    const endpoint = s?.endpoints?.remoteDriverEndpoint;
    if (s?.status === 'RUNNING' && endpoint) return { arn, endpoint };
    if (s?.status === 'COMPLETED' || s?.status === 'STOPPING') {
      throw Object.assign(new Error(`工作階段沒有進入 RUNNING：${s.result ?? ''} ${s.message ?? ''}`), { sessionArn: arn });
    }
    await sleep(5000);
  }
  throw Object.assign(new Error('等待裝置超過 15 分鐘'), { sessionArn: arn });
}

export async function stopSession(arn: string): Promise<void> {
  await client.send(new StopRemoteAccessSessionCommand({ arn })).catch(() => undefined);
}

/** 停止後下載錄影與 Appium log（iOS 工作階段收尾常超過 3 分鐘，最多等 12 分鐘）。 */
export async function downloadArtifacts(arn: string, dir: string): Promise<string[]> {
  const deadline = Date.now() + 12 * 60_000;
  while (Date.now() < deadline) {
    const { remoteAccessSession: s } = await client.send(new GetRemoteAccessSessionCommand({ arn }));
    if (s?.status === 'COMPLETED') break;
    await sleep(5000);
  }
  const saved: string[] = [];
  for (const type of ['FILE', 'LOG'] as const) {
    const { artifacts = [] } = await client.send(new ListArtifactsCommand({ arn, type })).catch(() => ({ artifacts: [] }));
    for (const a of artifacts) {
      if (!a.url) continue;
      const res = await fetch(a.url);
      if (!res.ok) continue;
      const file = path.join(dir, `${a.name ?? a.type}.${a.extension ?? 'bin'}`.replace(/[^\w.-]+/g, '_'));
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      saved.push(file);
    }
  }
  return saved;
}

/** 停掉專案中所有還沒結束的工作階段（避免意外持續計費）。 */
export async function stopAllSessions(projectArn: string): Promise<string[]> {
  const stopped: string[] = [];
  let nextToken: string | undefined;
  do {
    const page = await client.send(new ListRemoteAccessSessionsCommand({ arn: projectArn, nextToken }));
    for (const s of page.remoteAccessSessions ?? []) {
      if (s.arn && s.status !== 'COMPLETED' && s.status !== 'STOPPING') {
        await stopSession(s.arn);
        stopped.push(`${s.name ?? s.arn} (${s.status})`);
      }
    }
    nextToken = page.nextToken;
  } while (nextToken);
  return stopped;
}
