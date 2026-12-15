/**
 * 老師端（在本機直接打 API）：建立專用測試簡報與測驗、開始／結束測驗、讀作答紀錄、收尾刪除。
 *
 * 身分是專用的測試帳號（sub 以 devicefarm- 開頭），用與目標站台相同的 AUTH_SESSION_SECRET
 * 簽出 session cookie——格式與 e2e/harness/session.ts 相同。老師的 cookie 只留在本機；
 * 手機上只會拿到測試學生帳號的 cookie。
 */
import crypto from 'node:crypto';
import type { TargetConfig } from './config';

export interface Account { sub: string; email: string; name: string }

export const TEACHER: Account = { sub: 'devicefarm-teacher', email: 'teacher@devicefarm.local', name: 'Device Farm 老師' };
export const studentAccount = (tag: string): Account => ({ sub: `devicefarm-student-${tag}`, email: `${tag}@devicefarm.local`, name: `Device Farm 學生 ${tag}` });

export const SESSION_COOKIE = 'makeslide_session';

export function mintSessionCookie(account: Account, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({ provider: 'google', sub: account.sub, email: account.email, name: account.name }),
    'utf8',
  ).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

export interface QuizQuestion { id: string; text: string; options: string[] }

export class TeacherApi {
  private readonly cookie: string;
  private seq = 1;
  private heartbeat: Promise<void> | null = null;
  private alive = false;
  /** 這次建立的簡報；cleanup() 一定會刪掉（含建立後立刻出錯的情況）。 */
  private readonly createdDecks = new Set<string>();
  readonly clientId = `devicefarm-teacher-${crypto.randomBytes(4).toString('hex')}`;

  constructor(private readonly target: TargetConfig) {
    this.cookie = `${SESSION_COOKIE}=${encodeURIComponent(mintSessionCookie(TEACHER, target.sessionSecret))}`;
  }

  async request<T>(method: string, pathname: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.target.baseUrl}${pathname}`, {
      method,
      headers: { cookie: this.cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${pathname} → ${res.status} ${text.slice(0, 300)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** 建立公開簡報＋單選測驗（嚴格防弊、不錄影）。 */
  async createQuizDeck(title: string, questions: QuizQuestion[], essays: Array<{ id: string; text: string }> = []): Promise<{ deckId: string; quizId: number }> {
    const created = await this.request<{ id?: string; pdf?: { id: string } }>('POST', '/api/pdfs/blank', { title });
    const deckId = created.id ?? created.pdf?.id;
    if (!deckId) throw new Error(`建立簡報沒有回傳 id：${JSON.stringify(created)}`);
    this.createdDecks.add(deckId);
    await this.request('PATCH', `/api/pdfs/${deckId}/visibility`, { visibility: 'public' });
    const quiz = await this.request<{ id: number }>('POST', `/api/pdfs/${deckId}/quizzes`, {
      require_access_code: false, // 考場驗證碼另有測試（quiz-access-code.spec.ts）
      title,
      questions: questions.map((q) => ({
        id: q.id,
        type: 'single',
        question: q.text,
        options: q.options.map((text) => ({ text })),
        answer_indices: [0],
      })).concat(essays.map((q) => ({ id: q.id, type: 'essay', question: q.text, options: [], answer_indices: [] }))),
      record_camera: false,
      strict_proctor: true,
      is_public: false,
    });
    return { deckId, quizId: quiz.id };
  }

  /** 建立唯讀分享連結的 token（學生用它就不必登入，iOS 主畫面 App 也進得去）。 */
  async createShareToken(deckId: string): Promise<string> {
    const res = await this.request<{ token: string }>('POST', `/api/pdfs/${deckId}/share`, { access: 'read_only', expires_days: 1 });
    return res.token;
  }

  private pushState(deckId: string, extra: Record<string, unknown>) {
    return this.request('POST', `/api/pdfs/${deckId}/sync/state`, {
      client_id: this.clientId, page_number: 1, is_playing: false, current_time: 0, seq: this.seq++, ...extra,
    });
  }

  /** 開始測驗，並在背景持續輪詢（老師在線，同步工作階段才不會過期）。 */
  async startQuiz(deckId: string, quizId: number): Promise<void> {
    await this.request('POST', `/api/pdfs/${deckId}/sync/join`, { client_id: this.clientId });
    await this.pushState(deckId, { quiz_mode: true, active_quiz_id: quizId, quiz_show_answers: false, quiz_session_reset: true });
    this.alive = true;
    this.heartbeat = (async () => {
      while (this.alive) {
        await this.request('GET', `/api/pdfs/${deckId}/sync/state?client_id=${this.clientId}`).catch(() => undefined);
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
  }

  async endQuiz(deckId: string): Promise<void> {
    await this.pushState(deckId, { quiz_mode: false, active_quiz_id: null, quiz_show_answers: false });
  }

  async attempts(deckId: string, quizId: number): Promise<Array<{ answers: Record<string, number[]>; auto_submitted?: boolean | number }>> {
    const history = await this.request<{ sessions: Array<{ attempts: Array<{ answers: Record<string, number[]>; auto_submitted?: boolean | number }> }> }>(
      'GET', `/api/pdfs/${deckId}/quizzes/${quizId}/attempts`,
    );
    return history.sessions.flatMap((s) => s.attempts);
  }

  /** 老師看到的學生進度（含離開紀錄）。 */
  async progress(deckId: string): Promise<Array<{ code: string | null; leaves?: Array<{ left_at: string; away_ms: number | null }>; camera_error?: string | null }>> {
    const state = await this.request<{ quiz_progress?: Array<{ code: string | null; leaves?: Array<{ left_at: string; away_ms: number | null }>; camera_error?: string | null }> }>(
      'GET', `/api/pdfs/${deckId}/sync/state?client_id=${this.clientId}`,
    );
    return state.quiz_progress ?? [];
  }

  /** 問答題作答（老師閱卷清單）。 */
  async essayAnswers(deckId: string, quizId: number): Promise<Array<{ id: number; question_id: string; photo_count: number; ai_score: number | null }>> {
    const r = await this.request<{ answers: Array<{ id: number; question_id: string; photo_count: number; ai_score: number | null }> }>(
      'GET', `/api/pdfs/${deckId}/quizzes/${quizId}/essay-answers`,
    );
    return r.answers;
  }

  /** 下載一張問答題作答照片（JPEG）。 */
  async essayPhoto(deckId: string, quizId: number, answerId: number, index: number): Promise<Buffer> {
    const res = await fetch(`${this.target.baseUrl}/api/pdfs/${deckId}/quizzes/${quizId}/essay-answers/${answerId}/photo/${index}`, { headers: { cookie: this.cookie } });
    if (!res.ok) throw new Error(`下載作答照片 → ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async stop(): Promise<void> {
    this.alive = false;
    await this.heartbeat;
  }

  /** 刪除測試老師帳號名下所有遺留的簡報（中斷或當機後的保險）。 */
  async deleteLeftoverDecks(): Promise<string[]> {
    const r = await this.request<unknown>('GET', '/api/pdfs');
    const list = (Array.isArray(r) ? r : ((r as { pdfs?: unknown[] }).pdfs ?? [])) as Array<{ id: string; title: string; owner_sub?: string }>;
    const mine = list.filter((d) => d.owner_sub === TEACHER.sub);
    for (const d of mine) await this.request('DELETE', `/api/pdfs/${d.id}`);
    return mine.map((d) => `${d.title} (${d.id})`);
  }

  /** 停止輪詢並刪除這次建立的所有簡報；回傳刪不掉的（會寫進報告，需要手動處理）。 */
  async cleanup(): Promise<string[]> {
    await this.stop();
    const failed: string[] = [];
    for (const deckId of this.createdDecks) {
      try {
        await this.request('DELETE', `/api/pdfs/${deckId}`);
        this.createdDecks.delete(deckId);
      } catch (err) {
        failed.push(`${deckId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return failed;
  }
}
