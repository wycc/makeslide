import { db } from '../db';

/**
 * 「同一位學生」的判定（docs/quiz-robustness-fixes.md #2、#3）。client_id 存在分頁的 sessionStorage，
 * 開第二個分頁、關掉瀏覽器重開、清掉資料都會換一個，所以不能只靠它認人：有登入帳號（sub）就以帳號
 * 為準，沒登入才退回使用者代碼。兩者都沒有的匿名學生只能以 client_id 辨識。
 *
 * 刻意不在「有帳號」時再比代碼：代碼是學生自己填的，打錯成別人的學號不該把別人擋在門外。
 */
export interface StudentIdentity {
  clientId: string;
  sub: string | null;
  code: string | null;
}

export interface StudentAttemptRow {
  id: number;
  client_id: string;
  reopened_at: string | null;
}

function identityClause(identity: StudentIdentity): { sql: string; params: string[] } {
  if (identity.sub) return { sql: '(client_id = ? OR sub = ?)', params: [identity.clientId, identity.sub] };
  if (identity.code) return { sql: '(client_id = ? OR code = ?)', params: [identity.clientId, identity.code] };
  return { sql: 'client_id = ?', params: [identity.clientId] };
}

/** 這位學生在此場次的作答列（最新的在前），含已被老師重開的。 */
export function listStudentAttempts(sessionId: string, identity: StudentIdentity): StudentAttemptRow[] {
  const { sql, params } = identityClause(identity);
  return db
    .prepare(
      `SELECT id, client_id, reopened_at FROM quiz_attempts
        WHERE session_id = ? AND ${sql}
        ORDER BY updated_at DESC`,
    )
    .all(sessionId, ...params) as StudentAttemptRow[];
}

/** 這位學生在此場次是否已有「有效」（未被老師重開）的正式作答。 */
export function hasSubmittedAttempt(sessionId: string, identity: StudentIdentity): boolean {
  return listStudentAttempts(sessionId, identity).some((row) => row.reopened_at === null);
}

/** 老師允許重新進入：把這位學生在此場次的作答標成可重交，下一次交卷會覆寫同一列。 */
export function reopenStudentAttempts(sessionId: string, identity: StudentIdentity, now: string): number {
  const { sql, params } = identityClause(identity);
  return db
    .prepare(`UPDATE quiz_attempts SET reopened_at = ? WHERE session_id = ? AND reopened_at IS NULL AND ${sql}`)
    .run(now, sessionId, ...params).changes;
}
