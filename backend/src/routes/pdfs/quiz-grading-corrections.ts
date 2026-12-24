import fs from 'node:fs/promises';
import { nanoid } from 'nanoid';
import sharp from 'sharp';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db } from '../../db';
import { logger } from '../../logger';
import { sessionSub } from '../auth';
import { getPdfPermissionRow, canEditPdf, aclCtx } from './permissions';
import { errorResponse } from './shared';
import { QuizParamSchema, QuizQuestionsSchema } from './quizzes';
import { quizEssayDir, quizEssayPath } from '../../services/storage';
import { getRuntimeAiSettings } from '../../services/aiSettings';
import { getAccountDisplayNames } from '../../services/accountProfiles';
import { buildQuizScoreSheet } from '../../services/quizScoreSheet';
import { RegionSchema, breakdownToFeedback, readBreakdown, type EssayBreakdown, type Region } from '../../services/essayBreakdown';
import { CorrectionConflictError, correctionsForItems, parseRegion, replaceItem, scoreAfter, type CorrectionRow } from '../../services/gradingCorrections';
import { renderEssayReport, type ReportPhoto, type ReportQuestion } from '../../services/essayReport';
import type { PaperSheetResult } from '../../services/paperAnswerSheet';

/**
 * 逐項修正評分與批改影像（使用者需求，2026-12-24），都限老師：
 * - POST …/grading-corrections：修正一個得分／扣分項目的分數與說明，留下紀錄與圈選的影像。
 * - GET …/grading-corrections：這份試卷所有的修正紀錄（含已撤銷）；…/:cid/evidence 是當時的影像。
 * - DELETE …/grading-corrections/:cid：撤銷，作答恢復原本的評分，之後評分也不再參考；紀錄保留。
 * - GET …/essay-report：一位學生一份作答的批改影像，單一 HTML 檔，可以下載發還學生。
 */

const CorrectionBodySchema = z
  .object({
    sheet_token: z.string().max(60).optional(),
    answer_id: z.number().int().positive().optional(),
    question_id: z.string().min(1).max(200),
    item_id: z.string().min(1).max(20),
    /** 老師看到的內容；和現在的不同表示剛被重新評分或別人改過，拒絕而不是改到別的項目。 */
    expected_point: z.string().max(4000),
    expected_points: z.number(),
    point: z.string().trim().min(1, '說明不能是空的').max(2000),
    points: z.number().min(0).max(1000),
    reason: z.string().trim().max(1000).default(''),
    region: RegionSchema.nullable().default(null),
  })
  .refine((b) => (b.sheet_token === undefined) !== (b.answer_id === undefined), 'sheet_token or answer_id is required');

const CorrectionParamSchema = QuizParamSchema.extend({ cid: z.coerce.number().int().positive() });
const ReportQuerySchema = z.object({ session_id: z.string().min(1).max(200), client_id: z.string().min(1).max(200), download: z.string().optional() });

function denyNonTeacher(request: FastifyRequest, pdfId: string) {
  const pdfRow = getPdfPermissionRow(pdfId);
  if (!pdfRow) return { code: 404, body: errorResponse('PDF_NOT_FOUND', `PDF ${pdfId} not found`) } as const;
  if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, pdfId))) return { code: 403, body: errorResponse('FORBIDDEN', '只有老師可以修正評分') } as const;
  return null;
}

function parseFiles(json: string): string[] {
  try { const arr = JSON.parse(json); return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}

interface Target {
  files: string[];
  breakdown: EssayBreakdown;
  score: number;
  maxScore: number;
  save: (breakdown: EssayBreakdown, score: number, now: string) => void;
}

/** 修正的對象：待確認答卷裡的一題，或一筆已存檔的問答題作答。找不到（或沒有逐項明細）回 null。 */
function loadTarget(pdfId: string, quizId: number, questionId: string, ref: { sheet_token?: string | null; answer_id?: number | null }): Target | null {
  const language = getRuntimeAiSettings().contentLanguage;
  if (ref.answer_id != null) {
    const row = db
      .prepare(`SELECT id, file_names, max_score, ai_score, ai_feedback, teacher_score, breakdown_json FROM quiz_essay_answers WHERE id = ? AND quiz_id = ? AND pdf_id = ? AND question_id = ?`)
      .get(ref.answer_id, quizId, pdfId, questionId) as
      | { id: number; file_names: string; max_score: number; ai_score: number | null; ai_feedback: string | null; teacher_score: number | null; breakdown_json: string | null }
      | undefined;
    const breakdown = row ? readBreakdown(row.breakdown_json, row.ai_feedback) : null;
    if (!row || !breakdown) return null;
    return {
      files: parseFiles(row.file_names),
      breakdown,
      score: row.teacher_score ?? row.ai_score ?? 0,
      maxScore: row.max_score,
      save: (next, score, now) => {
        db.prepare(`UPDATE quiz_essay_answers SET breakdown_json = ?, ai_feedback = ?, teacher_score = ?, updated_at = ? WHERE id = ?`).run(
          JSON.stringify(next), breakdownToFeedback(next, language), score === row.ai_score ? null : score, now, row.id,
        );
      },
    };
  }
  const sheet = db.prepare(`SELECT id, file_names, result_json FROM quiz_paper_sheets WHERE token = ? AND quiz_id = ? AND pdf_id = ? AND status = 'pending'`).get(ref.sheet_token ?? '', quizId, pdfId) as
    | { id: number; file_names: string; result_json: string }
    | undefined;
  if (!sheet) return null;
  const result = JSON.parse(sheet.result_json) as PaperSheetResult;
  const essay = result.essays.find((e) => e.question_id === questionId);
  const breakdown = essay ? readBreakdown(essay.breakdown, essay.feedback) : null;
  if (!essay || !breakdown) return null;
  return {
    files: parseFiles(sheet.file_names),
    breakdown,
    score: essay.corrected_score ?? essay.score,
    maxScore: essay.max_score,
    save: (next, score, now) => {
      essay.breakdown = next;
      essay.feedback = breakdownToFeedback(next, language);
      essay.corrected_score = score;
      db.prepare(`UPDATE quiz_paper_sheets SET result_json = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(result), now, sheet.id);
    },
  };
}

/** 把圈選的區域畫在當時的照片上另存一份：答卷之後被重拍或放棄，證據仍然在。 */
async function saveEvidence(pdfId: string, quizId: number, files: string[], region: Region | null): Promise<string | null> {
  const source = files[region?.photo ?? 0];
  if (!source || (!region && files.length > 1)) return null;
  try {
    const image = sharp(quizEssayPath(pdfId, source));
    const { width = 0, height = 0 } = await image.metadata();
    if (region && width && height) {
      const [x, y, w, h] = [region.left * width, region.top * height, (region.right - region.left) * width, (region.bottom - region.top) * height].map((n) => n.toFixed(1));
      image.composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#dc2626" stroke-width="${Math.max(3, Math.round(width / 300))}"/></svg>`), top: 0, left: 0 }]);
    }
    const name = `evidence_${quizId}_${nanoid(16)}.jpg`;
    await fs.mkdir(quizEssayDir(pdfId), { recursive: true });
    await fs.writeFile(quizEssayPath(pdfId, name), await image.jpeg({ quality: 82 }).toBuffer());
    return name;
  } catch (err) {
    logger.warn({ pdfId, quizId, error: err instanceof Error ? err.message : String(err) }, 'grading-correction: evidence image failed');
    return null;
  }
}

export async function registerQuizGradingCorrectionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/pdfs/:id/quizzes/:quizId/grading-corrections', async (request, reply) => {
    const parsed = QuizParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid quiz parameters'));
    const denied = denyNonTeacher(request, parsed.data.id);
    if (denied) return reply.code(denied.code).send(denied.body);
    const rows = db.prepare(`SELECT * FROM quiz_grading_corrections WHERE quiz_id = ? AND pdf_id = ? ORDER BY id DESC`).all(parsed.data.quizId, parsed.data.id) as CorrectionRow[];
    const names = getAccountDisplayNames(rows.flatMap((r) => [r.created_by, r.revoked_by]));
    return reply.send({
      corrections: rows.map((r) => ({
        id: r.id, question_id: r.question_id, kind: r.kind,
        original_point: r.original_point, original_points: r.original_points, new_point: r.new_point, new_points: r.new_points,
        reason: r.reason, has_evidence: r.evidence_file !== null, score_before: r.score_before, score_after: r.score_after,
        created_by: r.created_by ? names.get(r.created_by) ?? null : null, created_at: r.created_at,
        revoked_by: r.revoked_by ? names.get(r.revoked_by) ?? null : null, revoked_at: r.revoked_at,
      })),
    });
  });

  app.post('/api/pdfs/:id/quizzes/:quizId/grading-corrections', async (request, reply) => {
    const parsed = QuizParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid quiz parameters'));
    const body = CorrectionBodySchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', body.error.issues[0]?.message ?? 'Invalid body'));
    const { id: pdfId, quizId } = parsed.data;
    const denied = denyNonTeacher(request, pdfId);
    if (denied) return reply.code(denied.code).send(denied.body);
    const b = body.data;
    const load = () => {
      const target = loadTarget(pdfId, quizId, b.question_id, b);
      const item = target?.breakdown.items.find((i) => i.id === b.item_id);
      return target && item ? { target, item } : null;
    };
    const first = load();
    if (!first) return reply.code(404).send(errorResponse('GRADING_ITEM_NOT_FOUND', '找不到這個評分項目，請重新整理'));
    if (b.points > first.target.maxScore) return reply.code(400).send(errorResponse('INVALID_REQUEST', `分數不能超過這一題的滿分 ${first.target.maxScore}`));
    if (b.region && b.region.photo >= first.target.files.length) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid photo'));

    const region = b.region ?? first.item.region;
    const evidence = await saveEvidence(pdfId, quizId, first.target.files, region);
    const now = new Date().toISOString();
    const points = Math.round(b.points * 100) / 100;
    const write = db.transaction(() => {
      // 存影像時可能剛好重新評分或別人改了，重讀一次再寫。
      const current = load();
      if (!current || current.item.point !== b.expected_point || current.item.points !== b.expected_points) throw new CorrectionConflictError();
      const { target, item } = current;
      const after = scoreAfter(target.score, target.maxScore, item.kind, item.points, points);
      const inserted = db
        .prepare(
          `INSERT INTO quiz_grading_corrections (pdf_id, quiz_id, question_id, sheet_token, answer_id, item_id, kind, original_point, original_points, original_region, new_point, new_points, region, reason, evidence_file, score_before, score_after, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          pdfId, quizId, b.question_id, b.sheet_token ?? null, b.answer_id ?? null, item.id, item.kind, item.point, item.points, item.region ? JSON.stringify(item.region) : null,
          b.point, points, region ? JSON.stringify(region) : null, b.reason, evidence, target.score, after, sessionSub(request), now,
        );
      target.save(replaceItem(target.breakdown, item.id, { point: b.point, points, region, correction_id: Number(inserted.lastInsertRowid) }), after, now);
      return { id: Number(inserted.lastInsertRowid), score: after };
    });
    try {
      return reply.code(201).send(write());
    } catch (err) {
      if (evidence) await fs.rm(quizEssayPath(pdfId, evidence), { force: true }).catch(() => undefined);
      if (err instanceof CorrectionConflictError) return reply.code(409).send(errorResponse('GRADING_ITEM_CHANGED', '這個評分項目剛被更新過，請看過新的內容再修正'));
      throw err;
    }
  });

  app.delete('/api/pdfs/:id/quizzes/:quizId/grading-corrections/:cid', async (request, reply) => {
    const parsed = CorrectionParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid parameters'));
    const { id: pdfId, quizId, cid } = parsed.data;
    const denied = denyNonTeacher(request, pdfId);
    if (denied) return reply.code(denied.code).send(denied.body);
    const now = new Date().toISOString();
    const found = db.transaction(() => {
      const row = db.prepare(`SELECT * FROM quiz_grading_corrections WHERE id = ? AND quiz_id = ? AND pdf_id = ? AND revoked_at IS NULL`).get(cid, quizId, pdfId) as CorrectionRow | undefined;
      if (!row) return false;
      db.prepare(`UPDATE quiz_grading_corrections SET revoked_by = ?, revoked_at = ? WHERE id = ?`).run(sessionSub(request), now, cid);
      const target = loadTarget(pdfId, quizId, row.question_id, row);
      const item = target?.breakdown.items.find((i) => i.id === row.item_id && i.correction_id === cid);
      // 之後又被改過、重新評分或重拍的作答不動，只是不再當作評分標準。
      if (target && item) {
        const previous = db
          .prepare(`SELECT id FROM quiz_grading_corrections WHERE quiz_id = ? AND question_id = ? AND item_id = ? AND id < ? AND revoked_at IS NULL AND new_point = ? AND new_points = ? AND (answer_id = ? OR sheet_token = ?) ORDER BY id DESC LIMIT 1`)
          .get(quizId, row.question_id, row.item_id, cid, row.original_point, row.original_points, row.answer_id, row.sheet_token) as { id: number } | undefined;
        // 用當時實際的差額還原：分數可能曾被 0 分或滿分截住。
        const score = Math.round(Math.min(Math.max(target.score - (row.score_after - row.score_before), 0), target.maxScore) * 10) / 10;
        target.save(replaceItem(target.breakdown, item.id, { point: row.original_point, points: row.original_points, region: parseRegion(row.original_region), correction_id: previous?.id ?? null }), score, now);
      }
      return true;
    })();
    if (!found) return reply.code(404).send(errorResponse('CORRECTION_NOT_FOUND', '找不到這筆修正，或已經撤銷'));
    return reply.send({ ok: true });
  });

  app.get('/api/pdfs/:id/quizzes/:quizId/grading-corrections/:cid/evidence', async (request, reply) => {
    const parsed = CorrectionParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid parameters'));
    const denied = denyNonTeacher(request, parsed.data.id);
    if (denied) return reply.code(denied.code).send(denied.body);
    const row = db.prepare(`SELECT evidence_file FROM quiz_grading_corrections WHERE id = ? AND quiz_id = ? AND pdf_id = ?`).get(parsed.data.cid, parsed.data.quizId, parsed.data.id) as { evidence_file: string | null } | undefined;
    try {
      if (!row?.evidence_file) throw new Error('none');
      const data = await fs.readFile(quizEssayPath(parsed.data.id, row.evidence_file));
      return reply.header('Content-Type', 'image/jpeg').header('Cache-Control', 'private, max-age=3600').send(data);
    } catch {
      return reply.code(404).send(errorResponse('PHOTO_NOT_FOUND', 'Photo not found'));
    }
  });

  app.get('/api/pdfs/:id/quizzes/:quizId/essay-report', async (request, reply) => {
    const parsed = QuizParamSchema.safeParse(request.params);
    const query = ReportQuerySchema.safeParse(request.query);
    if (!parsed.success || !query.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid parameters'));
    const { id: pdfId, quizId } = parsed.data;
    const denied = denyNonTeacher(request, pdfId);
    if (denied) return reply.code(denied.code).send(denied.body);
    const quiz = db.prepare(`SELECT title, questions_json FROM quiz_sets WHERE id = ? AND pdf_id = ?`).get(quizId, pdfId) as { title: string; questions_json: string } | undefined;
    if (!quiz) return reply.code(404).send(errorResponse('QUIZ_NOT_FOUND', `Quiz ${quizId} not found`));
    const questionsResult = QuizQuestionsSchema.safeParse((() => { try { return JSON.parse(quiz.questions_json); } catch { return []; } })());
    const questions = questionsResult.success ? questionsResult.data : [];

    const { session_id: sessionId, client_id: clientId } = query.data;
    const attempt = db.prepare(`SELECT code, sub, student_name, answers_json, submitted_at FROM quiz_attempts WHERE quiz_id = ? AND session_id = ? AND client_id = ?`).get(quizId, sessionId, clientId) as
      | { code: string | null; sub: string | null; student_name: string | null; answers_json: string; submitted_at: string }
      | undefined;
    const essays = db
      .prepare(`SELECT question_id, code, sub, student_name, file_names, max_score, ai_score, ai_feedback, teacher_score, breakdown_json, session_id, client_id, updated_at FROM quiz_essay_answers WHERE quiz_id = ? AND session_id = ? AND client_id = ?`)
      .all(quizId, sessionId, clientId) as Array<{
        question_id: string; code: string | null; sub: string | null; student_name: string | null; file_names: string; max_score: number; ai_score: number | null;
        ai_feedback: string | null; teacher_score: number | null; breakdown_json: string | null; session_id: string; client_id: string; updated_at: string;
      }>;
    const who = attempt ?? essays[0];
    if (!who || essays.length === 0) return reply.code(404).send(errorResponse('ATTEMPT_NOT_FOUND', '這份作答沒有問答題可以產生批改影像'));

    const answers = (() => { try { return JSON.parse(attempt?.answers_json ?? '{}') as Record<string, number[]>; } catch { return {}; } })();
    const sheet = buildQuizScoreSheet({
      questions,
      attempts: [{ session_id: sessionId, client_id: clientId, code: who.code, display_name: null, submitted_at: '', answers }],
      essays,
    });
    const row = sheet.rows[0]!;

    // 紙本答卷每一題都附同一組照片，同一張只放一次。
    const photos: ReportPhoto[] = [];
    const photoIndex = new Map<string, number>();
    for (const file of new Set(essays.flatMap((e) => parseFiles(e.file_names)))) {
      try {
        const jpeg = await fs.readFile(quizEssayPath(pdfId, file));
        const { width, height } = await sharp(jpeg).metadata();
        if (!width || !height) continue;
        photoIndex.set(file, photos.length);
        photos.push({ jpeg, width, height });
      } catch {
        /* 照片不在磁碟上：那一項就沒有影像，評分原因仍然列出 */
      }
    }
    const reportQuestions = questions.map((q, i): ReportQuestion => {
      const base = { number: i + 1, question: q.question, score: row.scores[i] ?? null, max_score: sheet.max_scores[i] ?? 0 };
      if (q.type !== 'essay') return { ...base, type: 'choice', picked: answers[q.id] ?? [] };
      const essay = essays.find((e) => e.question_id === q.id);
      const breakdown = essay ? readBreakdown(essay.breakdown_json, essay.ai_feedback) : null;
      const corrections = correctionsForItems(breakdown);
      const files = essay ? parseFiles(essay.file_names) : [];
      return {
        ...base,
        type: 'essay',
        max_score: essay?.max_score ?? base.max_score,
        first_score: essay && essay.teacher_score !== null && essay.ai_score !== null && essay.teacher_score !== essay.ai_score ? essay.ai_score : null,
        student_answer: breakdown?.student_answer ?? '',
        comment: breakdown ? breakdown.comment : essay?.ai_feedback ?? '',
        photos: files.map((f) => photoIndex.get(f)).filter((n): n is number => n !== undefined),
        items: (breakdown?.items ?? []).map((item) => {
          const c = item.correction_id === null ? undefined : corrections.get(item.correction_id);
          const photo = item.region ? photoIndex.get(files[item.region.photo] ?? '') : undefined;
          return {
            kind: item.kind,
            point: item.point,
            points: item.points,
            region: item.region && photo !== undefined ? { ...item.region, photo } : null,
            correction: c ? { original_point: c.original_point, original_points: c.original_points, reason: c.reason } : null,
          };
        }),
      };
    });
    const name = (who.sub ? getAccountDisplayNames([who.sub]).get(who.sub) : undefined) ?? who.student_name ?? '';
    const html = renderEssayReport({
      language: getRuntimeAiSettings().contentLanguage,
      title: quiz.title,
      student_id: who.code ?? '',
      student_name: name,
      submitted_at: attempt?.submitted_at ?? essays[0]!.updated_at,
      choice: row.choice_total === null ? null : { score: row.choice_total, max: sheet.choice_max },
      essay: { score: row.essay_total, max: sheet.essay_max },
      questions: reportQuestions,
      photos,
    });
    const fileName = `${[quiz.title, who.code, name].filter(Boolean).join('_').replace(/[\\/:*?"<>|\s\u0000-\u001f]+/g, '_').slice(0, 120) || 'report'}.html`;
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      // 內容來自學生與模型：即使跳脫有漏，也不能在網站的來源底下執行。
      .header('Content-Security-Policy', "sandbox allow-scripts allow-modals; default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'")
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `${query.data.download ? 'attachment' : 'inline'}; filename="report.html"; filename*=UTF-8''${encodeURIComponent(fileName)}`)
      .send(html);
  });
}
