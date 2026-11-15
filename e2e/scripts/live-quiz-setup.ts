/**
 * 給 live-quiz-load.ts 用的測試測驗：以專用測試老師帳號（loadtest-teacher）在已部署的站台建立私人簡報、
 * 複製指定測驗的題目與設定、建立唯讀分享連結並開始測驗；`--cleanup <簡報 id>` 結束測驗並刪除簡報。
 * 不動任何真實老師的測驗。
 *
 *   npx tsx e2e/scripts/live-quiz-setup.ts --copy-quiz 76            # 印出新簡報 id
 *   npx tsx e2e/scripts/live-quiz-setup.ts --cleanup <簡報 id>
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const ENV_FILE = process.env.LOAD_TARGET_ENV_FILE ?? '/home/cluster/.roo/worktrees/makeslide-demo16/.env';
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m![1], m![2]!.replace(/^['"]|['"]$/g, '')]));
const BASE = (process.env.LOAD_TARGET_URL ?? env.MAKESLIDE_PUBLIC_URL).replace(/\/$/, '');
const dbPath = path.resolve(path.dirname(ENV_FILE), env.DB_PATH ?? './data/app.db');
const sql = (q: string) => execFileSync('sqlite3', ['-readonly', dbPath, q], { encoding: 'utf8' }).trim();
const payload = Buffer.from(JSON.stringify({ provider: 'google', sub: 'loadtest-teacher', email: 'teacher@loadtest.local', name: '壓測老師' }), 'utf8').toString('base64url');
const COOKIE = `makeslide_session=${encodeURIComponent(`${payload}.${crypto.createHmac('sha256', env.AUTH_SESSION_SECRET).update(payload).digest('base64url')}`)}`;
const CLIENT = 'loadtest-teacher-master';

async function api<T>(method: string, p: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${p}`, { method, headers: { cookie: COOKIE, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}
const push = (deckId: string, extra: Record<string, unknown>) => api('POST', `/api/pdfs/${deckId}/sync/state`, { client_id: CLIENT, page_number: 1, is_playing: false, current_time: 0, ...extra });

async function main() {
  const cleanup = arg('cleanup');
  if (cleanup) {
    await api('POST', `/api/pdfs/${cleanup}/sync/join`, { client_id: CLIENT }).catch(() => undefined);
    await push(cleanup, { quiz_mode: false, active_quiz_id: null, quiz_show_answers: false }).catch(() => undefined);
    await api('DELETE', `/api/pdfs/${cleanup}`);
    console.log(`已結束測驗並刪除簡報 ${cleanup}`);
    return;
  }
  const source = Number(arg('copy-quiz'));
  const row = JSON.parse(sql(`SELECT json_object('title', title, 'questions', json(questions_json), 'strict', strict_proctor, 'camera', record_camera, 'code', require_access_code, 'minutes', exam_duration_minutes) FROM quiz_sets WHERE id=${source}`));
  const created = await api<{ id?: string; pdf?: { id: string } }>('POST', '/api/pdfs/blank', { title: `壓測：${row.title}` });
  const deckId = created.id ?? created.pdf!.id;
  const quiz = await api<{ id: number }>('POST', `/api/pdfs/${deckId}/quizzes`, {
    title: `壓測：${row.title}`, questions: row.questions, strict_proctor: Boolean(row.strict), record_camera: Boolean(row.camera),
    require_access_code: Boolean(row.code), exam_duration_minutes: row.minutes, shuffle_questions: false, is_public: false,
  });
  await api('POST', `/api/pdfs/${deckId}/share`, { access: 'read_only' });
  await api('POST', `/api/pdfs/${deckId}/sync/join`, { client_id: CLIENT });
  await push(deckId, { quiz_mode: true, active_quiz_id: quiz.id, quiz_show_answers: false, quiz_session_reset: true });
  console.log(deckId);
}
void main().catch((err) => { console.error(err); process.exit(1); });
