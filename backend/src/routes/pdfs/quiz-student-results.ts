import type { FastifyInstance } from 'fastify';
import { db } from '../../db';
import { sessionSub } from '../auth';
import { getPdfPermissionRow, canEditPdf, aclCtx } from './permissions';
import { errorResponse } from './shared';
import { QuizParamSchema, QuizQuestionsSchema } from './quizzes';
import { quizFullMark } from '../../services/quizScoring';
import { buildQuizScoreSheet, type ScoreSheetAttempt } from '../../services/quizScoreSheet';
import { getAccountDisplayNames } from '../../services/accountProfiles';
import { normalizeStudentId } from '../../services/paperAnswerSheet';
import { paperSessionId } from './quiz-paper-sheets';

/**
 * GET /api/pdfs/:id/quizzes/:quizId/student-results（老師限定，使用者需求 2026-11-16）：
 * 這份測驗的每一份作答（線上、紙本拍照批改）依學生分組——學號相同的放在一起，沒有學號的依姓名，
 * 都沒有就各自一組。每組附上每一份作答的選擇題分數、問答題分數與總分（新到舊），
 * 問答題閱卷面板平常只列學號與總分，點開才看各次作答的明細。分數算法與成績單 CSV 相同（buildQuizScoreSheet）。
 */

interface AttemptRow {
  id: number;
  session_id: string;
  client_id: string;
  code: string | null;
  sub: string | null;
  student_name: string | null;
  answers_json: string;
  score: number | null;
  submitted_at: string;
}

interface EssayRow {
  session_id: string;
  client_id: string;
  question_id: string;
  code: string | null;
  sub: string | null;
  student_name: string | null;
  ai_score: number | null;
  teacher_score: number | null;
  updated_at: string;
}

function parseAnswers(json: string): Record<string, number[]> {
  try {
    const raw = JSON.parse(json) as unknown;
    return raw && typeof raw === 'object' ? (raw as Record<string, number[]>) : {};
  } catch {
    return {};
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function registerQuizStudentResultRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/pdfs/:id/quizzes/:quizId/student-results', async (request, reply) => {
    const parsed = QuizParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid quiz parameters'));
    const pdfRow = getPdfPermissionRow(parsed.data.id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsed.data.id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, parsed.data.id))) return reply.code(403).send(errorResponse('FORBIDDEN', '無權限檢視成績'));
    const quiz = db.prepare(`SELECT questions_json FROM quiz_sets WHERE id = ? AND pdf_id = ?`).get(parsed.data.quizId, parsed.data.id) as
      | { questions_json: string }
      | undefined;
    if (!quiz) return reply.code(404).send(errorResponse('QUIZ_NOT_FOUND', `Quiz ${parsed.data.quizId} not found`));
    const questionsResult = QuizQuestionsSchema.safeParse((() => { try { return JSON.parse(quiz.questions_json); } catch { return []; } })());
    const questions = questionsResult.success ? questionsResult.data : [];

    const attemptRows = db
      .prepare(
        `SELECT id, session_id, client_id, code, sub, student_name, answers_json, score, submitted_at
           FROM quiz_attempts WHERE quiz_id = ? AND pdf_id = ? ORDER BY submitted_at DESC, id DESC`,
      )
      .all(parsed.data.quizId, parsed.data.id) as AttemptRow[];
    const essays = db
      .prepare(
        `SELECT session_id, client_id, question_id, code, sub, student_name, ai_score, teacher_score, updated_at
           FROM quiz_essay_answers WHERE quiz_id = ? AND pdf_id = ?`,
      )
      .all(parsed.data.quizId, parsed.data.id) as EssayRow[];

    // 問答題傳了、選擇題卻沒交（或作答列不見了）的學生也要列出來，只是沒有選擇題分數。
    const attemptKeys = new Set(attemptRows.map((a) => `${a.session_id}\u0000${a.client_id}`));
    const orphanKeys = new Map<string, EssayRow>();
    for (const e of essays) {
      const key = `${e.session_id}\u0000${e.client_id}`;
      if (!attemptKeys.has(key) && !orphanKeys.has(key)) orphanKeys.set(key, e);
    }
    const all: AttemptRow[] = [
      ...attemptRows,
      ...Array.from(orphanKeys.values()).map((e) => ({
        id: 0, session_id: e.session_id, client_id: e.client_id, code: e.code, sub: e.sub, student_name: e.student_name,
        answers_json: '{}', score: null, submitted_at: e.updated_at,
      })),
    ];

    const names = getAccountDisplayNames(all.map((a) => a.sub));
    const sheetAttempts: ScoreSheetAttempt[] = all.map((a) => ({
      session_id: a.session_id,
      client_id: a.client_id,
      code: a.code,
      display_name: (a.sub ? names.get(a.sub) : undefined) ?? a.student_name ?? null,
      submitted_at: a.submitted_at,
      answers: a.id === 0 ? {} : parseAnswers(a.answers_json),
    }));
    const sheet = buildQuizScoreSheet({ questions, attempts: sheetAttempts, essays });
    const paperSession = paperSessionId(parsed.data.quizId);

    const groups = new Map<string, { student_id: string; name: string; attempts: Array<Record<string, unknown>> }>();
    all.forEach((a, idx) => {
      const row = sheet.rows[idx]!;
      const studentId = a.code ? normalizeStudentId(a.code) : '';
      const name = sheetAttempts[idx]!.display_name ?? '';
      const key = studentId ? `id:${studentId}` : name ? `name:${name}` : `client:${a.session_id}:${a.client_id}`;
      let choiceScore = 0;
      let essayScore = 0;
      questions.forEach((q, qi) => {
        const s = row.scores[qi];
        if (s == null) return;
        if (q.type === 'essay') essayScore += s;
        else choiceScore += s;
      });
      const group = groups.get(key) ?? { student_id: studentId, name, attempts: [] };
      if (!group.name && name) group.name = name;
      group.attempts.push({
        attempt_id: a.id || null,
        session_id: a.session_id,
        client_id: a.client_id,
        source: a.session_id === paperSession ? 'paper' : 'online',
        submitted_at: a.submitted_at,
        // 只有問答題、選擇題沒交的作答沒有選擇題分數。
        choice_score: a.id === 0 ? null : round2(choiceScore),
        essay_score: round2(essayScore),
        total: row.total,
        has_ungraded: row.has_ungraded,
        // 逐題明細：學生選的選項（question id → 選項索引）與每題得分（依題目順序，未評的問答題為 null）。
        answers: sheetAttempts[idx]!.answers,
        question_scores: row.scores,
      });
      groups.set(key, group);
    });

    const students = Array.from(groups.entries())
      .map(([key, g]) => {
        g.attempts.sort((x, y) => String(y.submitted_at).localeCompare(String(x.submitted_at)));
        return { key, ...g, latest_total: (g.attempts[0]?.total as number | undefined) ?? 0 };
      })
      .sort((a, b) => (a.student_id || `￿${a.name}`).localeCompare(b.student_id || `￿${b.name}`));
    return reply.send({ full_mark: round2(quizFullMark(questions)), students });
  });
}
