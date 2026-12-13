import type { FastifyInstance } from 'fastify';
import { ShareTokenParamSchema, getShareToken } from './share';
import { getPdfPermissionRow, canReadPdf, canEditPdf , aclCtx } from './permissions';
import { z } from 'zod';
import {
  getAddPagesJob,
  startAddPagesFromPrompt,
  continueAddPagesOutlineChat,
  buildInsertionContext,
  abortAddPagesJob,
} from '../../worker/addPagesFromPrompt';
import { IdParamSchema, errorResponse, replyIfLlmDisabled } from './shared';
import { db } from '../../db';
import path from 'node:path';
import fs from 'node:fs';
import { pdfDir } from '../../services/storage';
import { sessionSub } from '../auth';
import type { PdfRow } from '../../types';
import { parseOutlineText } from '../../worker/addPagesOutline';

/**
 * Cap for the add-pages outline conversation, matching `outline_text`'s existing 10k.
 *
 * The old 2000 was hit routinely rather than in edge cases: the chat history it validates
 * carries the AI's own generated outline back as an assistant message, and any outline worth
 * adding pages from is longer than that — so a second round of refinement failed with a raw
 * "String must contain at most 2000 character(s)".
 */
export const MAX_ADD_PAGES_PROMPT_CHARS = 10000;

const AddPagesFromPromptBodySchema = z.object({
  prompt: z
    .string()
    .trim()
    .max(MAX_ADD_PAGES_PROMPT_CHARS, `prompt 不可超過 ${MAX_ADD_PAGES_PROMPT_CHARS} 字`)
    .default(''),
  outline_text: z
    .string()
    .trim()
    .max(MAX_ADD_PAGES_PROMPT_CHARS, `outline_text 不可超過 ${MAX_ADD_PAGES_PROMPT_CHARS} 字`)
    .optional(),
  insert_after_page: z.number().int().min(0).optional(),
  /** 只新增頁面與圖片，不產生逐字稿與語音。 */
  images_only: z.boolean().optional(),
});

const AddPagesOutlineParseBodySchema = z.object({
  outline_text: z.string().max(MAX_ADD_PAGES_PROMPT_CHARS, `outline_text 不可超過 ${MAX_ADD_PAGES_PROMPT_CHARS} 字`),
});

const AddPagesOutlineChatBodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z
          .string()
          .min(1, '訊息內容不可為空')
          .max(MAX_ADD_PAGES_PROMPT_CHARS, `訊息內容不可超過 ${MAX_ADD_PAGES_PROMPT_CHARS} 字`),
      }),
    )
    .min(1)
    .max(20),
  insert_after_page: z.number().int().min(0).optional(),
});

export async function registerAddPagesRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/pdfs/:id/add-pages-from-prompt', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const parsedBody = AddPagesFromPromptBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(
          errorResponse(
            'INVALID_REQUEST',
            parsedBody.error.issues[0]?.message ?? 'Invalid body',
          ),
        );
    }

    const { prompt, outline_text, insert_after_page, images_only } = parsedBody.data;

    if (!outline_text && prompt.length < 5) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'prompt 至少需要 5 個字，或提供 outline_text'));
    }

    const pdfRow = getPdfPermissionRow(parsedParams.data.id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsedParams.data.id} not found`));
    }
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, parsedParams.data.id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限為此簡報新增頁面'));
    }
    if (replyIfLlmDisabled(reply)) return reply;

    try {
      const state = await startAddPagesFromPrompt(parsedParams.data.id, {
        prompt,
        outlineText: outline_text,
        insertAfterPage: insert_after_page,
        imagesOnly: images_only === true,
      });
      return reply.code(202).send(state);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'PDF_NOT_FOUND') {
        return reply
          .code(404)
          .send(errorResponse('PDF_NOT_FOUND', `PDF ${parsedParams.data.id} not found`));
      }
      if (code === 'PDF_NOT_READY') {
        return reply
          .code(409)
          .send(errorResponse('INVALID_STATE', 'PDF is not ready — cannot add pages'));
      }
      if (code === 'ADD_PAGES_JOB_ALREADY_RUNNING') {
        return reply
          .code(409)
          .send(errorResponse('INVALID_STATE', 'An add-pages job is already running for this deck'));
      }
      request.log.error({ err, pdfId: parsedParams.data.id }, 'Failed to start add-pages job');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to start add-pages job'));
    }
  });

  app.get('/api/pdfs/:id/add-pages-from-prompt/status', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const pdfRow = getPdfPermissionRow(parsedParams.data.id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsedParams.data.id} not found`));
    }
    if (!canReadPdf(sessionSub(request), pdfRow, aclCtx(request, parsedParams.data.id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限檢視此簡報的新增頁面進度'));
    }
    const state = getAddPagesJob(parsedParams.data.id);
    if (!state) {
      return reply
        .code(404)
        .send(errorResponse('ADD_PAGES_JOB_NOT_FOUND', 'No add-pages job found for this deck'));
    }
    return reply.code(200).send(state);
  });

  app.post('/api/pdfs/:id/add-pages-from-prompt/cancel', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const pdfRow = getPdfPermissionRow(parsedParams.data.id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${parsedParams.data.id} not found`));
    }
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, parsedParams.data.id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限取消此簡報的新增頁面任務'));
    }
    const cancelled = abortAddPagesJob(parsedParams.data.id);
    if (!cancelled) {
      return reply
        .code(409)
        .send(errorResponse('INVALID_STATE', 'No running add-pages job to cancel'));
    }
    return reply.code(200).send({ cancelled: true });
  });

  /**
   * Dry-run the outline parser so the dialog can show how many pages an outline will become
   * before anything is generated. Pure parsing — no LLM, no writes.
   */
  app.post('/api/pdfs/:id/add-pages-outline-parse', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const parsedBody = AddPagesOutlineParseBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }
    const { id } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限為此簡報新增頁面'));
    }
    const slides = parseOutlineText(parsedBody.data.outline_text).map((slide) => ({
      title: slide.title,
      line_count: slide.bullets.length,
    }));
    return reply.code(200).send({ slides });
  });

  app.post('/api/pdfs/:id/add-pages-outline-chat', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const parsedBody = AddPagesOutlineChatBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }

    const { id } = parsedParams.data;
    const pdfRow = db
      .prepare(`SELECT page_count, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as { page_count: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] } | undefined;
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限為此簡報產生大綱'));
    }
    if (replyIfLlmDisabled(reply)) return reply;

    const pageCount = pdfRow.page_count ?? 0;
    const insertAfter = parsedBody.data.insert_after_page ?? pageCount;

    const pageRows = db
      .prepare(`SELECT page_number, text_path FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
      .all(id) as Array<{ page_number: number; text_path: string | null }>;

    const pageTexts = await Promise.all(
      pageRows.map(async (p) => {
        if (!p.text_path) return { page_number: p.page_number, text: '' };
        try {
          const text = await fs.promises.readFile(path.join(pdfDir(id), p.text_path), 'utf8');
          return { page_number: p.page_number, text };
        } catch {
          return { page_number: p.page_number, text: '' };
        }
      }),
    );
    const existingContext = buildInsertionContext(pageTexts, insertAfter);

    try {
      const result = await continueAddPagesOutlineChat({
        messages: parsedBody.data.messages,
        existingContext,
        existingPageCount: pageCount,
        insertAfterPage: insertAfter,
      });
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err, pdfId: id }, 'Failed to run add-pages outline chat');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to generate outline'));
    }
  });
}
