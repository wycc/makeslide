/**
 * 用法（在 devicefarm/ 下，AWS_PROFILE 預設 makeslide-devicefarm）：
 *   npm run devices                       列出可遠端操作的手機
 *   npm run setup                         建立（或找到）Device Farm 專案，ARN 記在 .state.json
 *   npm run test:local                    用本機 Chrome 行動版模擬跑一遍（不花錢，用來檢查腳本）
 *   npm run test:device -- --devices android,ios,android-tablet,ios-tablet [--scenarios nav-lock,pull-refresh,teacher-end]
 *   npm run cleanup                       停掉專案裡所有還在跑的工作階段
 */
import fs from 'node:fs';
import path from 'node:path';
import { artifactsDir, projectArn, readState, targetConfig, writeState } from './config';
import { downloadArtifacts, ensureProject, listPhones, resolveDevice, startSession, stopAllSessions, stopSession } from './deviceFarm';
import { runScenario, SCENARIOS, type ScenarioResult } from './scenarios';
import { openBrowser, type Mode } from './student';
import { TeacherApi } from './teacher';

process.env.AWS_PROFILE ??= 'makeslide-devicefarm';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const liveSessions = new Set<string>();
let interrupted = false;
process.on('SIGINT', () => {
  if (interrupted) process.exit(130);
  interrupted = true;
  console.log('\n中斷：停止仍在計費的工作階段…');
  void Promise.all([...liveSessions].map(stopSession)).finally(() => process.exit(130));
});

interface DeviceReport { device: string; platform: string; sessionArn?: string; results: ScenarioResult[]; error?: string; artifacts: string[] }

function writeReport(dir: string, reports: DeviceReport[], baseUrl: string): { failed: number; total: number } {
  let failed = 0;
  let total = 0;
  const lines = [`# Device Farm 實機測試報告`, '', `- 時間：${new Date().toISOString()}`, `- 目標：${new URL(baseUrl).host}`, ''];
  for (const r of reports) {
    lines.push(`## ${r.device}`, '');
    if (r.error) { lines.push(`**裝置錯誤**：${r.error}`, ''); failed++; }
    for (const s of r.results) {
      lines.push(`### ${s.scenario}`, '');
      if (s.error) { lines.push(`**例外**：${s.error}`, ''); failed++; }
      for (const n of s.notes) lines.push(`- ℹ ${n}`);
      for (const c of s.checks) {
        total++;
        if (!c.ok) failed++;
        lines.push(`- ${c.ok ? '✔' : '✘'} ${c.name}${c.detail && !c.ok ? `　\`${c.detail.slice(0, 200)}\`` : ''}`);
      }
      lines.push('', '| 時間 | 步驟 | 截圖 |', '|---|---|---|');
      for (const st of s.steps) lines.push(`| ${st.at.slice(11, 19)} | ${st.step} | ${st.screenshot ? `[${st.screenshot}](${r.platform}/${s.scenario}/${st.screenshot})` : ''} |`);
      lines.push('');
    }
    if (r.artifacts.length) lines.push('Device Farm 產出：', ...r.artifacts.map((a) => `- ${path.relative(dir, a)}`), '');
  }
  fs.writeFileSync(path.join(dir, 'report.md'), `${lines.join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'results.json'), `${JSON.stringify(reports, null, 2)}\n`);
  return { failed, total };
}

async function run(): Promise<number> {
  const target = targetConfig();
  const local = process.argv.includes('--local');
  const scenarios = (arg('scenarios') ?? Object.keys(SCENARIOS).join(',')).split(',').filter(Boolean);
  for (const s of scenarios) if (!SCENARIOS[s]) throw new Error(`未知的情境：${s}（可用：${Object.keys(SCENARIOS).join(', ')}）`);
  const project = local ? '' : projectArn();
  const runId = arg('run-id') ?? new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = artifactsDir(runId);
  const reports: DeviceReport[] = [];
  console.log(`目標 ${new URL(target.baseUrl).host}，產出 ${outDir}`);

  const runOn = async (mode: Mode, label: string, platformDir: string, report: DeviceReport) => {
    const browser = await openBrowser(mode, `${target.baseUrl}/#/`);
    try {
      for (const s of scenarios) {
        console.log(`  ▶ ${s}`);
        report.results.push(await runScenario(s, browser, mode, target, path.join(outDir, platformDir), `${platformDir}-${runId.slice(-8)}`));
      }
    } finally {
      await browser.deleteSession().catch(() => undefined);
    }
    console.log(`完成：${label}`);
  };

  if (local) {
    const report: DeviceReport = { device: '本機 Chrome（Pixel 7 模擬）', platform: 'local', results: [], artifacts: [] };
    reports.push(report);
    await runOn({ kind: 'local' }, report.device, 'local', report);
  } else {
    for (const spec of (arg('devices') ?? 'android,ios').split(',').filter(Boolean)) {
      const device = await resolveDevice(spec);
      const report: DeviceReport = { device: device.label, platform: device.slot, results: [], artifacts: [] };
      reports.push(report);
      console.log(`■ ${device.label}`);
      let sessionArn: string | undefined;
      try {
        const session = await startSession(project, device.arn, `makeslide ${runId} ${device.slot}`, (m) => console.log(`  ${m}`), (arn) => { sessionArn = arn; liveSessions.add(arn); });
        sessionArn = session.arn;
        liveSessions.add(sessionArn);
        report.sessionArn = sessionArn;
        await runOn({ kind: 'device', platform: device.platform, endpoint: session.endpoint }, device.label, device.slot, report);
      } catch (err) {
        report.error = err instanceof Error ? err.message : String(err);
        sessionArn ??= (err as { sessionArn?: string }).sessionArn;
        console.log(`  ✘ ${report.error}`);
      } finally {
        if (sessionArn) {
          await stopSession(sessionArn);
          liveSessions.delete(sessionArn);
          console.log('  已停止工作階段，下載錄影與 log…');
          const dfDir = path.join(outDir, device.slot, 'devicefarm');
          fs.mkdirSync(dfDir, { recursive: true });
          report.artifacts = await downloadArtifacts(sessionArn, dfDir).catch(() => []);
        }
      }
    }
  }

  const { failed, total } = writeReport(outDir, reports, target.baseUrl);
  console.log(`\n${total - failed}/${total} 項通過${failed ? `，${failed} 項失敗` : ''}。報告：${path.join(outDir, 'report.md')}`);
  return failed ? 1 : 0;
}

async function main(): Promise<number> {
  const cmd = process.argv[2];
  if (cmd === 'devices') {
    for (const [slot, p, f] of [['android', 'android', 'PHONE'], ['ios', 'ios', 'PHONE'], ['android-tablet', 'android', 'TABLET'], ['ios-tablet', 'ios', 'TABLET']] as const) {
      const devices = await listPhones(p, f);
      console.log(`${slot}：${devices.length} 台`);
      for (const d of devices.slice(0, 8)) console.log(`  ${d.name} (${d.os})  ${d.arn}`);
    }
    return 0;
  }
  if (cmd === 'setup') {
    const arn = await ensureProject();
    writeState({ ...readState(), projectArn: arn });
    console.log(`Device Farm 專案：${arn}`);
    return 0;
  }
  if (cmd === 'cleanup') {
    const decks = await new TeacherApi(targetConfig()).deleteLeftoverDecks();
    console.log(decks.length ? `已刪除遺留的測試簡報：\n  ${decks.join('\n  ')}` : '沒有遺留的測試簡報');
    if (process.env.DF_PROJECT_ARN || readState().projectArn) {
      const stopped = await stopAllSessions(projectArn());
      console.log(stopped.length ? `已停止工作階段：\n  ${stopped.join('\n  ')}` : '沒有執行中的工作階段');
    }
    return 0;
  }
  if (cmd === 'run') return run();
  console.log('用法：cli.ts devices | setup | run [--local] [--devices android,ios] [--scenarios …] | cleanup');
  return 1;
}

main().then((code) => process.exit(code), (err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(message);
  if (/credentials/i.test(message)) {
    console.error(`尚未設定 AWS 憑證：執行 \`aws configure --profile ${process.env.AWS_PROFILE}\`（region 填 us-west-2），見 README。`);
  }
  process.exit(1);
});
