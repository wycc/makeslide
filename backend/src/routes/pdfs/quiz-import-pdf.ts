import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { db } from '../../db';
import { logger } from '../../logger';
import type { PdfRow } from '../../types';
import { sessionSub } from '../auth';
import { canEditPdf, aclCtx } from './permissions';
import { errorResponse, IdParamSchema } from './shared';
import { assistantLanguage } from '../../services/contentLanguage';
import { getRuntimeAiSettings } from '../../services/aiSettings';
import { extractQuizFromPdf, QuizPdfError, QUIZ_PDF_MAX_BYTES } from '../../services/quizFromPdf';

/**
 * POST /api/pdfs/:id/quizzes/import-pdf — 老師上傳試卷 PDF，回傳依原卷分好的題目
 * （{title, questions, ai_answered_ids, truncated, page_count}）。不存檔：題目跟 AI 出題一樣
 * 先進測驗編輯器，老師確認後再按儲存。multipart 欄位：file（PDF）、instruction（選填補充說明）。
 */
export async function registerQuizImportPdfRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/pdfs/:id/quizzes/import-pdf', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid pdf id'));
    const pdf = db.prepare(`SELECT id, owner_sub, visibility FROM pdfs WHERE id = ?`).get(parsed.data.id) as
      | Pick<PdfRow, 'id' | 'owner_sub' | 'visibility'>
      | undefined;
    if (!pdf) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsed.data.id} not found`));
    if (!canEditPdf(sessionSub(request), pdf, aclCtx(request, parsed.data.id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限為此簡報新增測驗'));
    }

    const part = await request.file({ limits: { fileSize: QUIZ_PDF_MAX_BYTES } });
    if (!part) return reply.code(400).send(errorResponse('FILE_REQUIRED', '請選擇試卷 PDF'));
    const fileName = part.filename || 'quiz.pdf';
    if (!fileName.toLowerCase().endsWith('.pdf') && part.mimetype !== 'application/pdf') {
      return reply.code(400).send(errorResponse('INVALID_UPLOAD_TYPE', '只支援 PDF 檔'));
    }
    const chunks: Buffer[] = [];
    for await (const chunk of part.file) chunks.push(chunk as Buffer);
    if (part.file.truncated) {
      return reply.code(413).send(errorResponse('FILE_TOO_LARGE', `試卷 PDF 不可超過 ${QUIZ_PDF_MAX_BYTES / 1024 / 1024} MB`));
    }
    const data = Buffer.concat(chunks);
    if (data.length === 0) return reply.code(400).send(errorResponse('FILE_REQUIRED', '檔案是空的'));
    const instructionField = part.fields.instruction as { value?: unknown } | undefined;
    const instruction = typeof instructionField?.value === 'string' ? instructionField.value.slice(0, 2000) : '';

    const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'makeslide-quiz-pdf-'));
    try {
      const pdfPath = path.join(tempDir, 'quiz.pdf');
      await fs.promises.writeFile(pdfPath, data);
      const result = await extractQuizFromPdf({
        pdfPath,
        fileName,
        instruction,
        languageName: assistantLanguage(getRuntimeAiSettings().contentLanguage).name,
        label: `quiz-import-pdf ${parsed.data.id}`,
      });
      logger.info(
        { pdfId: parsed.data.id, pages: result.page_count, questions: result.questions.length, aiAnswered: result.ai_answered_ids.length, truncated: result.truncated },
        'quiz-import-pdf: questions extracted',
      );
      return reply.send(result);
    } catch (err) {
      if (err instanceof QuizPdfError) return reply.code(422).send(errorResponse(err.code, err.message));
      logger.error({ pdfId: parsed.data.id, error: err instanceof Error ? err.message : String(err) }, 'quiz-import-pdf: failed');
      return reply.code(502).send(errorResponse('AI_GENERATION_FAILED', '從 PDF 匯入題目失敗，請確認檔案是可開啟的 PDF 後再試'));
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}
