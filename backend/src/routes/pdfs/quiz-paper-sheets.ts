import fs from 'node:fs/promises';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { db } from '../../db';
import { logger } from '../../logger';
import { sessionSub } from '../auth';
import { getPdfPermissionRow, canEditPdf, aclCtx } from './permissions';
import { errorResponse } from './shared';
import { QuizParamSchema, QuizQuestionsSchema, computeAttemptScore } from './quizzes';
import { normalizeQuestionScores } from '../../services/quizScoring';
import { processEssayPhoto } from '../../services/quizEssayGrading';
import { quizEssayDir, quizEssayPath } from '../../services/storage';
import { getRuntimeAiSettings } from '../../services/aiSettings';
import { getAccountDisplayNames } from '../../services/accountProfiles';
import { gradePaperAnswerSheet, normalizeStudentId, type PaperSheetQuestion, type PaperSheetResult } from '../../services/paperAnswerSheet';

/**
 * 拍照批改紙本答卷（使用者需求，2026-11-16）。兩步：
 * 1. POST …/paper-sheets：老師上傳一位學生答卷的照片，AI 找出姓名學號、讀選擇題答案、評問答題，
 *    結果暫存一小時並回傳一個 token——還不寫入作答記錄。
 * 2. POST …/paper-sheets/:token/confirm：老師確認（可更正）姓名學號後才寫入。
 * 分兩步是因為學號讀錯時，若剛好是另一位學生的學號，自動併入會蓋掉那位學生的問答題成績。
 *
 * 寫入時依學號找這份測驗的既有作答：有線上作答（例如選擇題在線上考過）就把問答題成績併進那一份，
 * 線上的選擇題答案不動；沒有就在「紙本答卷」場次（session_id = paper-<quizId>）建立一份作答，
 * 選擇題答案用卷上讀到的。同一位學生重拍會覆寫紙本那一份。
 */

const MAX_SHEET_PHOTOS = 10;
const PENDING_TTL_MS = 60 * 60 * 1000;

interface PendingSheet {
  pdfId: string;
  quizId: number;
  fileNames: string[];
  result: PaperSheetResult;
  expiresAt: number;
}

const pendingSheets = new Map<string, PendingSheet>();

/** 過期沒確認的暫存：連照片一起刪掉。 */
async function sweepPendingSheets(now = Date.now()): Promise<void> {
  for (const [token, sheet] of pendingSheets) {
    if (sheet.expiresAt > now) continue;
    pendingSheets.delete(token);
    for (const name of sheet.fileNames) await fs.rm(quizEssayPath(sheet.pdfId, name), { force: true }).catch(() => undefined);
  }
}

/** Test seam. */
export function resetPendingPaperSheetsForTest(): void {
  pendingSheets.clear();
}

export function paperSessionId(quizId: number): string {
  return `paper-${quizId}`;
}

interface MatchedAttempt {
  id: number;
  session_id: string;
  client_id: string;
  sub: string | null;
  student_name: string | null;
}

/** 這份測驗裡學號相同、最新的一份作答（學號比對前先去掉非英數字並轉大寫）。 */
function findAttemptByStudentId(quizId: number, studentId: string): MatchedAttempt | undefined {
  if (!studentId) return undefined;
  const rows = db
    .prepare(`SELECT id, session_id, client_id, sub, code, student_name FROM quiz_attempts WHERE quiz_id = ? AND code IS NOT NULL ORDER BY submitted_at DESC`)
    .all(quizId) as Array<MatchedAttempt & { code: string }>;
  return rows.find((r) => normalizeStudentId(r.code) === studentId);
}

function describeMatch(quizId: number, studentId: string): { kind: 'online' | 'paper' | 'new'; display_name: string | null } {
  const match = findAttemptByStudentId(quizId, studentId);
  if (!match) return { kind: 'new', display_name: null };
  const accountName = match.sub ? getAccountDisplayNames([match.sub]).get(match.sub) ?? null : null;
  return { kind: match.session_id === paperSessionId(quizId) ? 'paper' : 'online', display_name: accountName ?? match.student_name };
}

function loadQuiz(pdfId: string, quizId: number) {
  const row = db.prepare(`SELECT id, questions_json, grading_instruction FROM quiz_sets WHERE id = ? AND pdf_id = ?`).get(quizId, pdfId) as
    | { id: number; questions_json: string; grading_instruction: string | null }
    | undefined;
  if (!row) return undefined;
  const parsed = QuizQuestionsSchema.safeParse((() => { try { return JSON.parse(row.questions_json); } catch { return []; } })());
  const questions = parsed.success ? parsed.data : [];
  const maxScores = normalizeQuestionScores(questions);
  const sheetQuestions: PaperSheetQuestion[] = questions.map((q, idx) => ({
    id: q.id,
    number: idx + 1,
    type: q.type,
    question: q.question,
    options: q.options,
    reference_answer: q.reference_answer ?? '',
    max_score: maxScores[idx] ?? 0,
  }));
  return { row, sheetQuestions };
}

function nowIso(): string {
  return new Date().toISOString();
}

const ConfirmParamSchema = QuizParamSchema.extend({ token: z.string().regex(/^[A-Za-z0-9_-]{8,40}$/) });
const ConfirmBodySchema = z.object({
  student_id: z.string().trim().max(60).default(''),
  student_name: z.string().trim().max(100).default(''),
});

export async function registerQuizPaperSheetRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/pdfs/:id/quizzes/:quizId/paper-sheets', async (request, reply) => {
    const parsed = QuizParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid quiz parameters'));
    if (!request.isMultipart()) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Expected multipart/form-data'));
    const pdfRow = getPdfPermissionRow(parsed.data.id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsed.data.id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, parsed.data.id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '只有老師可以批改紙本答卷'));
    }
    const quiz = loadQuiz(parsed.data.id, parsed.data.quizId);
    if (!quiz) return reply.code(404).send(errorResponse('QUIZ_NOT_FOUND', `Quiz ${parsed.data.quizId} not found`));
    if (!quiz.sheetQuestions.some((q) => q.type === 'essay')) {
      return reply.code(400).send(errorResponse('NO_ESSAY_QUESTIONS', '這份測驗沒有問答題'));
    }

    const buffers: Buffer[] = [];
    try {
      for await (const part of request.parts({ limits: { files: MAX_SHEET_PHOTOS } })) {
        if (part.type === 'file') buffers.push(await part.toBuffer());
      }
    } catch {
      return reply.code(413).send(errorResponse('FILE_TOO_LARGE', `照片超過大小上限或超過 ${MAX_SHEET_PHOTOS} 張`));
    }
    if (buffers.length === 0) return reply.code(400).send(errorResponse('INVALID_REQUEST', '請先拍答卷照片'));

    await sweepPendingSheets();
    const token = nanoid(16);
    await fs.mkdir(quizEssayDir(parsed.data.id), { recursive: true });
    const fileNames: string[] = [];
    const dataUrls: string[] = [];
    for (let i = 0; i < buffers.length; i++) {
      const processed = await processEssayPhoto(buffers[i]!);
      if (!processed) continue;
      const fileName = `paper_${parsed.data.quizId}_${token}_${i}.jpg`;
      await fs.writeFile(quizEssayPath(parsed.data.id, fileName), processed.jpeg);
      fileNames.push(fileName);
      dataUrls.push(processed.dataUrl);
    }
    if (fileNames.length === 0) return reply.code(400).send(errorResponse('INVALID_REQUEST', '照片無法讀取，請重新拍攝'));

    let result: PaperSheetResult;
    try {
      result = await gradePaperAnswerSheet({
        questions: quiz.sheetQuestions,
        imageDataUrls: dataUrls,
        gradingInstruction: quiz.row.grading_instruction ?? '',
        language: getRuntimeAiSettings().contentLanguage,
        label: `quiz-paper-sheet:${parsed.data.quizId}`,
      });
    } catch (err) {
      for (const name of fileNames) await fs.rm(quizEssayPath(parsed.data.id, name), { force: true }).catch(() => undefined);
      logger.error({ pdfId: parsed.data.id, quizId: parsed.data.quizId, error: err instanceof Error ? err.message : String(err) }, 'quiz-paper-sheet: AI grading failed');
      return reply.code(502).send(errorResponse('AI_GENERATION_FAILED', 'AI 辨識或評分失敗，請稍後再試'));
    }
    pendingSheets.set(token, { pdfId: parsed.data.id, quizId: parsed.data.quizId, fileNames, result, expiresAt: Date.now() + PENDING_TTL_MS });
    const numberOf = new Map(quiz.sheetQuestions.map((q) => [q.id, q.number]));
    return reply.send({
      token,
      photo_count: fileNames.length,
      student_name: result.student_name,
      student_id: result.student_id,
      match: describeMatch(parsed.data.quizId, result.student_id),
      choice_answers: Object.entries(result.choice_answers).map(([qid, indices]) => ({
        number: numberOf.get(qid) ?? 0,
        letters: indices.map((i) => 'ABCDEFGH'[i]).join(''),
      })),
      essays: result.essays,
    });
  });

  // 老師改了學號時，前端用這個重新查比對結果（併入線上作答／覆寫紙本／新建）。
  app.get('/api/pdfs/:id/quizzes/:quizId/paper-sheets/match', async (request, reply) => {
    const parsed = QuizParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid quiz parameters'));
    const pdfRow = getPdfPermissionRow(parsed.data.id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsed.data.id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, parsed.data.id))) return reply.code(403).send(errorResponse('FORBIDDEN', '只有老師可以批改紙本答卷'));
    const studentId = normalizeStudentId(String((request.query as { student_id?: unknown }).student_id ?? ''));
    return reply.send({ student_id: studentId, match: describeMatch(parsed.data.quizId, studentId) });
  });

  app.post('/api/pdfs/:id/quizzes/:quizId/paper-sheets/:token/confirm', async (request, reply) => {
    const parsed = ConfirmParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid parameters'));
    const body = ConfirmBodySchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', body.error.issues[0]?.message ?? 'Invalid body'));
    const pdfRow = getPdfPermissionRow(parsed.data.id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsed.data.id} not found`));
    const sub = sessionSub(request);
    if (!canEditPdf(sub, pdfRow, aclCtx(request, parsed.data.id))) return reply.code(403).send(errorResponse('FORBIDDEN', '只有老師可以批改紙本答卷'));
    const pending = pendingSheets.get(parsed.data.token);
    if (!pending || pending.pdfId !== parsed.data.id || pending.quizId !== parsed.data.quizId || pending.expiresAt <= Date.now()) {
      return reply.code(404).send(errorResponse('SHEET_EXPIRED', '這份答卷的辨識結果已過期，請重新拍攝'));
    }
    const quiz = loadQuiz(parsed.data.id, parsed.data.quizId);
    if (!quiz) return reply.code(404).send(errorResponse('QUIZ_NOT_FOUND', `Quiz ${parsed.data.quizId} not found`));

    const studentId = normalizeStudentId(body.data.student_id);
    const studentName = body.data.student_name || null;
    const now = nowIso();
    const match = findAttemptByStudentId(parsed.data.quizId, studentId);
    const paperSession = paperSessionId(parsed.data.quizId);
    const mergeOnline = match !== undefined && match.session_id !== paperSession;

    const write = db.transaction(() => {
      let sessionId: string;
      let clientId: string;
      let attemptSub: string | null;
      let attemptId: number;
      if (match && mergeOnline) {
        // 線上作答的選擇題答案是學生自己點的，比卷上讀到的可靠，不動；只補上姓名與問答題成績。
        sessionId = match.session_id;
        clientId = match.client_id;
        attemptSub = match.sub;
        attemptId = match.id;
        if (studentName) db.prepare(`UPDATE quiz_attempts SET student_name = COALESCE(student_name, ?) WHERE id = ?`).run(studentName, match.id);
      } else {
        sessionId = paperSession;
        clientId = match?.client_id ?? `paper-${studentId || parsed.data.token}`;
        attemptSub = null;
        const answers = pending.result.choice_answers;
        const score = computeAttemptScore(quiz.row.questions_json, answers);
        db.prepare(
          `INSERT INTO quiz_attempts (pdf_id, quiz_id, session_id, client_id, code, sub, student_name, answers_json, score, submitted_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (session_id, client_id) DO UPDATE SET
             code = excluded.code, student_name = excluded.student_name, answers_json = excluded.answers_json,
             score = excluded.score, submitted_at = excluded.submitted_at, updated_at = excluded.updated_at`,
        ).run(parsed.data.id, parsed.data.quizId, sessionId, clientId, studentId || null, studentName, JSON.stringify(answers), score, now, now, now);
        attemptId = (db.prepare(`SELECT id FROM quiz_attempts WHERE session_id = ? AND client_id = ?`).get(sessionId, clientId) as { id: number }).id;
      }
      const upsertEssay = db.prepare(
        `INSERT INTO quiz_essay_answers (pdf_id, quiz_id, question_id, session_id, client_id, code, sub, student_name, file_names, max_score, ai_score, ai_feedback, teacher_score, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
         ON CONFLICT (session_id, client_id, question_id) DO UPDATE SET
           code = excluded.code, sub = excluded.sub, student_name = excluded.student_name, file_names = excluded.file_names,
           max_score = excluded.max_score, ai_score = excluded.ai_score, ai_feedback = excluded.ai_feedback,
           teacher_score = NULL, updated_at = excluded.updated_at`,
      );
      // 每一題都附上整份答卷的照片：老師覆核某一題時要能看到學生寫在哪一張。
      const files = JSON.stringify(pending.fileNames);
      for (const essay of pending.result.essays) {
        upsertEssay.run(parsed.data.id, parsed.data.quizId, essay.question_id, sessionId, clientId, studentId || null, attemptSub, studentName, files, essay.max_score, essay.score, essay.feedback, now, now);
      }
      return { attemptId };
    });
    const saved = write();
    pendingSheets.delete(parsed.data.token);
    logger.info(
      { pdfId: parsed.data.id, quizId: parsed.data.quizId, attemptId: saved.attemptId, merged: mergeOnline, essays: pending.result.essays.length },
      'quiz-paper-sheet: saved',
    );
    return reply.send({
      attempt_id: saved.attemptId,
      merged_with_online: mergeOnline,
      essay_total: Math.round(pending.result.essays.reduce((acc, e) => acc + e.score, 0) * 100) / 100,
    });
  });
}
