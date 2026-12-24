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
import { readBreakdown } from '../../services/essayBreakdown';
import { breakdownView, correctionLessons, detachCorrections, withCorrections } from '../../services/gradingCorrections';
import { gradePaperAnswerSheet, lettersToIndices, normalizeStudentId, type PaperSheetQuestion, type PaperSheetResult } from '../../services/paperAnswerSheet';

/**
 * 拍照批改紙本答卷（使用者需求，2026-11-16）。兩步：
 * 1. POST …/paper-sheets：老師上傳一位學生答卷的照片，AI 找出姓名學號、讀選擇題答案、評問答題，
 *    存成一份「待確認答卷」（quiz_paper_sheets，status = pending）——還不寫入作答記錄。
 *    待確認答卷存在資料庫而不是只回給拍照的手機：手機拍完，其他電腦的問答題閱卷面板也看得到，
 *    老師可以在電腦上看照片、訂正學號姓名、選擇題答案與各題分數再存檔（GET …/paper-sheets 輪詢）。
 *    選擇題由程式依標準答案計分，AI 只負責讀出學生寫了什麼。
 * 2. POST …/paper-sheets/:token/confirm：老師確認（可更正）後才寫入；DELETE 放棄。
 * 分兩步是因為學號讀錯時，若剛好是另一位學生的學號，自動併入會蓋掉那位學生的問答題成績。
 *
 * 寫入時依學號找這份測驗的既有作答：有線上作答（例如選擇題在線上考過）就把問答題成績併進那一份，
 * 線上的選擇題答案不動；沒有就在「紙本答卷」場次（session_id = paper-<quizId>）建立一份作答，
 * 選擇題答案用卷上讀到的。同一位學生重拍會覆寫紙本那一份。
 */

const MAX_SHEET_PHOTOS = 10;
interface SheetRow {
  id: number;
  pdf_id: string;
  quiz_id: number;
  token: string;
  status: string;
  file_names: string;
  result_json: string;
  created_at: string;
}

function sheetFiles(row: Pick<SheetRow, 'file_names'>): string[] {
  try { const arr = JSON.parse(row.file_names); return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}

function sheetResult(row: Pick<SheetRow, 'result_json'>): PaperSheetResult {
  return JSON.parse(row.result_json) as PaperSheetResult;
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

/** 給前端的待確認答卷：AI 讀到的內容加上目前的學號比對結果；選擇題附標準答案，前端可即時計分。 */
function sheetView(row: SheetRow, sheetQuestions: PaperSheetQuestion[], answerKey: Map<string, number[]>) {
  const result = sheetResult(row);
  const numberOf = new Map(sheetQuestions.map((q) => [q.id, q.number]));
  return {
    token: row.token,
    created_at: row.created_at,
    photo_count: sheetFiles(row).length,
    student_name: result.student_name,
    student_id: result.student_id,
    match: describeMatch(row.quiz_id, result.student_id),
    choice_answers: Object.entries(result.choice_answers)
      .map(([qid, indices]) => ({ number: numberOf.get(qid) ?? 0, letters: indices.map((i) => 'ABCDEFGH'[i]).join('') }))
      .sort((a, b) => a.number - b.number),
    choices: sheetQuestions
      .filter((q) => q.type !== 'essay')
      .map((q) => ({
        question_id: q.id,
        number: q.number,
        type: q.type,
        option_count: q.options.length,
        answer_indices: answerKey.get(q.id) ?? [],
        max_score: q.max_score,
        selected: result.choice_answers[q.id] ?? [],
      })),
    essays: result.essays.map((e) => ({
      ...e,
      current_score: e.corrected_score ?? e.score,
      breakdown: breakdownView(readBreakdown(e.breakdown, e.feedback)),
    })),
  };
}

function requireTeacher(request: Parameters<typeof sessionSub>[0], pdfId: string) {
  const pdfRow = getPdfPermissionRow(pdfId);
  if (!pdfRow) return { code: 404, body: errorResponse('PDF_NOT_FOUND', `PDF ${pdfId} not found`) } as const;
  if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, pdfId))) return { code: 403, body: errorResponse('FORBIDDEN', '只有老師可以批改紙本答卷') } as const;
  return null;
}

const TokenParamSchema = QuizParamSchema.extend({ token: z.string().regex(/^[A-Za-z0-9_-]{8,40}$/) });
const PhotoParamSchema = TokenParamSchema.extend({ index: z.coerce.number().int().min(0).max(50) });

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
  // 標準答案不放進 sheetQuestions：那一份會組成給 AI 的提示詞，AI 不該知道答案。
  const answerKey = new Map(questions.map((q) => [q.id, q.answer_indices]));
  return { row, sheetQuestions, answerKey };
}

class SheetAlreadyHandledError extends Error {}

function nowIso(): string {
  return new Date().toISOString();
}

const ConfirmBodySchema = z.object({
  student_id: z.string().trim().max(60).default(''),
  student_name: z.string().trim().max(100).default(''),
  /** 老師在確認前改過的問答題分數（question id → 分數）；和 AI 分數不同的存成老師分數。 */
  essay_scores: z.record(z.string(), z.number().min(0).max(1000)).default({}),
  /** 老師訂正過的選擇題答案（question id → 選項代號，空字串＝沒作答）；沒列到的題目用 AI 讀到的。 */
  choice_answers: z.record(z.string(), z.string().max(40)).default({}),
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
        gradingInstruction: withCorrections(
          quiz.row.grading_instruction ?? '',
          correctionLessons(parsed.data.quizId),
          new Map(quiz.sheetQuestions.map((q) => [q.id, q.number])),
        ),
        language: getRuntimeAiSettings().contentLanguage,
        label: `quiz-paper-sheet:${parsed.data.quizId}`,
      });
    } catch (err) {
      for (const name of fileNames) await fs.rm(quizEssayPath(parsed.data.id, name), { force: true }).catch(() => undefined);
      logger.error({ pdfId: parsed.data.id, quizId: parsed.data.quizId, error: err instanceof Error ? err.message : String(err) }, 'quiz-paper-sheet: AI grading failed');
      return reply.code(502).send(errorResponse('AI_GENERATION_FAILED', 'AI 辨識或評分失敗，請稍後再試'));
    }
    const now = nowIso();
    db.prepare(
      `INSERT INTO quiz_paper_sheets (pdf_id, quiz_id, token, status, file_names, result_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    ).run(parsed.data.id, parsed.data.quizId, token, JSON.stringify(fileNames), JSON.stringify(result), sessionSub(request), now, now);
    const row = db.prepare(`SELECT * FROM quiz_paper_sheets WHERE token = ?`).get(token) as SheetRow;
    return reply.send(sheetView(row, quiz.sheetQuestions, quiz.answerKey));
  });

  // 待確認答卷列表：手機拍完，其他電腦的問答題閱卷面板輪詢這個顯示出來。
  app.get('/api/pdfs/:id/quizzes/:quizId/paper-sheets', async (request, reply) => {
    const parsed = QuizParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid quiz parameters'));
    const denied = requireTeacher(request, parsed.data.id);
    if (denied) return reply.code(denied.code).send(denied.body);
    const quiz = loadQuiz(parsed.data.id, parsed.data.quizId);
    if (!quiz) return reply.code(404).send(errorResponse('QUIZ_NOT_FOUND', `Quiz ${parsed.data.quizId} not found`));
    const rows = db
      .prepare(`SELECT * FROM quiz_paper_sheets WHERE quiz_id = ? AND pdf_id = ? AND status = 'pending' ORDER BY created_at ASC, id ASC`)
      .all(parsed.data.quizId, parsed.data.id) as SheetRow[];
    return reply.send({ sheets: rows.map((r) => sheetView(r, quiz.sheetQuestions, quiz.answerKey)) });
  });

  app.get('/api/pdfs/:id/quizzes/:quizId/paper-sheets/:token/photo/:index', async (request, reply) => {
    const parsed = PhotoParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid parameters'));
    const denied = requireTeacher(request, parsed.data.id);
    if (denied) return reply.code(denied.code).send(denied.body);
    const row = db.prepare(`SELECT file_names FROM quiz_paper_sheets WHERE token = ? AND quiz_id = ? AND pdf_id = ?`).get(parsed.data.token, parsed.data.quizId, parsed.data.id) as
      | Pick<SheetRow, 'file_names'>
      | undefined;
    const fileName = row ? sheetFiles(row)[parsed.data.index] : undefined;
    if (!fileName) return reply.code(404).send(errorResponse('PHOTO_NOT_FOUND', 'Photo not found'));
    try {
      const data = await fs.readFile(quizEssayPath(parsed.data.id, fileName));
      reply.header('Content-Type', 'image/jpeg');
      reply.header('Cache-Control', 'private, max-age=3600');
      return reply.send(data);
    } catch {
      return reply.code(404).send(errorResponse('PHOTO_NOT_FOUND', 'Photo file missing on disk'));
    }
  });

  app.delete('/api/pdfs/:id/quizzes/:quizId/paper-sheets/:token', async (request, reply) => {
    const parsed = TokenParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid parameters'));
    const denied = requireTeacher(request, parsed.data.id);
    if (denied) return reply.code(denied.code).send(denied.body);
    const row = db.prepare(`SELECT * FROM quiz_paper_sheets WHERE token = ? AND quiz_id = ? AND pdf_id = ? AND status = 'pending'`).get(parsed.data.token, parsed.data.quizId, parsed.data.id) as SheetRow | undefined;
    if (!row) return reply.code(404).send(errorResponse('SHEET_NOT_PENDING', '這份答卷已經存檔或放棄了'));
    db.prepare(`UPDATE quiz_paper_sheets SET status = 'discarded', updated_at = ? WHERE id = ?`).run(nowIso(), row.id);
    for (const name of sheetFiles(row)) await fs.rm(quizEssayPath(parsed.data.id, name), { force: true }).catch(() => undefined);
    return reply.send({ ok: true });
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
    const parsed = TokenParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid parameters'));
    const body = ConfirmBodySchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', body.error.issues[0]?.message ?? 'Invalid body'));
    const pdfRow = getPdfPermissionRow(parsed.data.id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsed.data.id} not found`));
    const sub = sessionSub(request);
    if (!canEditPdf(sub, pdfRow, aclCtx(request, parsed.data.id))) return reply.code(403).send(errorResponse('FORBIDDEN', '只有老師可以批改紙本答卷'));
    const sheet = db.prepare(`SELECT * FROM quiz_paper_sheets WHERE token = ? AND quiz_id = ? AND pdf_id = ? AND status = 'pending'`).get(parsed.data.token, parsed.data.quizId, parsed.data.id) as SheetRow | undefined;
    if (!sheet) return reply.code(404).send(errorResponse('SHEET_NOT_PENDING', '這份答卷已經存檔或放棄了（可能在另一台裝置上處理過）'));
    const pending = { fileNames: sheetFiles(sheet), result: sheetResult(sheet) };
    const quiz = loadQuiz(parsed.data.id, parsed.data.quizId);
    if (!quiz) return reply.code(404).send(errorResponse('QUIZ_NOT_FOUND', `Quiz ${parsed.data.quizId} not found`));

    const studentId = normalizeStudentId(body.data.student_id);
    const studentName = body.data.student_name || null;
    const answers = { ...pending.result.choice_answers };
    for (const q of quiz.sheetQuestions) {
      const letters = body.data.choice_answers[q.id];
      if (letters === undefined || q.type === 'essay') continue;
      const indices = lettersToIndices(letters, q);
      if (indices.length > 0) answers[q.id] = indices;
      else delete answers[q.id];
    }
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
        // 卷上沒有任何選擇題答案時選擇題算未作答（null），不讓空白的多選題拿到部分分數。
        const score = Object.keys(answers).length > 0 ? computeAttemptScore(quiz.row.questions_json, answers) : null;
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
        `INSERT INTO quiz_essay_answers (pdf_id, quiz_id, question_id, session_id, client_id, code, sub, student_name, file_names, max_score, ai_score, ai_feedback, breakdown_json, teacher_score, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
         ON CONFLICT (session_id, client_id, question_id) DO UPDATE SET
           code = excluded.code, sub = excluded.sub, student_name = excluded.student_name, file_names = excluded.file_names,
           max_score = excluded.max_score, ai_score = excluded.ai_score, ai_feedback = excluded.ai_feedback, breakdown_json = excluded.breakdown_json,
           teacher_score = NULL, updated_at = excluded.updated_at`,
      );
      // 每一題都附上整份答卷的照片：老師覆核某一題時要能看到學生寫在哪一張。
      const files = JSON.stringify(pending.fileNames);
      const setTeacherScore = db.prepare(`UPDATE quiz_essay_answers SET teacher_score = ? WHERE session_id = ? AND client_id = ? AND question_id = ?`);
      const selectAnswer = db.prepare(`SELECT id FROM quiz_essay_answers WHERE session_id = ? AND client_id = ? AND question_id = ?`);
      const linkCorrections = db.prepare(`UPDATE quiz_grading_corrections SET answer_id = ? WHERE sheet_token = ? AND question_id = ?`);
      for (const essay of pending.result.essays) {
        upsertEssay.run(parsed.data.id, parsed.data.quizId, essay.question_id, sessionId, clientId, studentId || null, attemptSub, studentName, files, essay.max_score, essay.score, essay.feedback, essay.breakdown ? JSON.stringify(essay.breakdown) : null, now, now);
        // 逐項修正的紀錄跟著答卷走到存檔後的作答；被這份答卷蓋掉的舊作答，它的修正不再對應到現在的明細。
        const answerId = (selectAnswer.get(sessionId, clientId, essay.question_id) as { id: number }).id;
        detachCorrections(answerId, parsed.data.token);
        linkCorrections.run(answerId, parsed.data.token, essay.question_id);
        const edited = body.data.essay_scores[essay.question_id] ?? essay.corrected_score;
        if (edited !== undefined && Math.abs(edited - essay.score) > 1e-9) {
          setTeacherScore.run(Math.min(Math.max(edited, 0), essay.max_score), sessionId, clientId, essay.question_id);
        }
      }
      // 只有這一步搶到 pending 的人才算數：兩台裝置同時按存檔時，後到的那個整筆交易撤回。
      const claimed = db.prepare(`UPDATE quiz_paper_sheets SET status = 'saved', attempt_id = ?, updated_at = ? WHERE id = ? AND status = 'pending'`).run(attemptId, now, sheet.id);
      if (claimed.changes === 0) throw new SheetAlreadyHandledError();
      return { attemptId };
    });
    let saved: { attemptId: number };
    try {
      saved = write();
    } catch (err) {
      if (err instanceof SheetAlreadyHandledError) return reply.code(404).send(errorResponse('SHEET_NOT_PENDING', '這份答卷已經在另一台裝置上處理過了'));
      throw err;
    }
    logger.info(
      { pdfId: parsed.data.id, quizId: parsed.data.quizId, attemptId: saved.attemptId, merged: mergeOnline, essays: pending.result.essays.length },
      'quiz-paper-sheet: saved',
    );
    const essayTotal = pending.result.essays.reduce((acc, e) => {
      const edited = body.data.essay_scores[e.question_id] ?? e.corrected_score;
      return acc + (edited !== undefined ? Math.min(Math.max(edited, 0), e.max_score) : e.score);
    }, 0);
    return reply.send({ attempt_id: saved.attemptId, merged_with_online: mergeOnline, essay_total: Math.round(essayTotal * 100) / 100 });
  });
}
