import { selectSourceExcerpts } from '../../services/askSourceText';
import type { FastifyInstance } from 'fastify';
import { ShareTokenParamSchema, getShareToken } from './share';
import { getPdfPermissionRow, canReadPdf, canEditPdf, canDestructivelyEditPdf , aclCtx } from './permissions';
import { budgetChatHistory } from './askHistoryBudget';
import { askVerbosityInstruction } from './askVerbosity';
import { askKnowledgeScopeInstruction } from './askKnowledgeScope';
import { finalizeTutorAnswer } from './tutorAnswer';
import { toFile, APIError } from 'openai';
import type { ChatCompletionContentPart } from 'openai/resources/chat/completions';
import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import sharp from 'sharp';
import { db, savePageGenerationPrompt } from '../../db';
import { config } from '../../config';
import { sessionSub } from '../auth';
import type { PageRow, PdfRow } from '../../types';
import { callChatJSON, streamChatText } from '../../services/openai';
import { getImageClient, failOverImageTarget, describeFailoverChainExhausted, type ImageGenerationTarget, type ImageTargetProvider } from '../../services/openai';
import { logger } from '../../logger';
import { getProposalAiTools, getReadonlyAiTools, type AiToolProposal } from '../../services/aiTools';
import { buildAskCorpus, describeCorpusCoverage, type AskCorpusPage } from '../../services/askCorpus';
import { accountIdFromOwnerSub, currentAccountId, runWithAccountId } from '../../services/accountContext';
import { getRuntimeAiSettings, type AppLanguage } from '../../services/aiSettings';
import { assistantLanguage, tutorLanguageInstruction, tutorRoleLine } from '../../services/contentLanguage';
import {
  contentLanguageInstruction,
  scriptLengthFor,
  scriptLengthInUnit,
  contentLanguageName,
  promptLanguageVars,
} from '../../services/contentLanguage';
import { buildImagePrompt, IMAGE_PROMPT_TEMPLATES } from '../../services/imagePromptTemplates';
import { buildFigureReferenceNotes, getFigureReferencesForPage, loadFigureReferenceFiles, loadFigureSelection } from '../../services/pdfFigures';
import { loadPromptTemplate, renderPromptTemplate } from '../../services/promptTemplates';
import { safeJoinPdfPath } from '../../services/storage';
import { planPageSplit, renderOutline, PageSplitNotPossibleError, SPLIT_IMAGE_PROMPT } from '../../services/pageSplit';
import { startRegenerateJob } from '../../worker/regenerate';
import { ttsAvailability } from '../../services/providerAvailability';
import { parseStoredAnimationSpec } from '../../services/pageAnimation';
import { synthesizeAudio } from '../../worker/steps/synthesizeAudio';
import { scriptCharBounds, getPdfHostMode, scriptStyleForTtsProvider } from '../../worker/steps/generateScript';
import {
  AddPageBodySchema,
  IdParamSchema,
  MovePageBodySchema,
  PageParamSchema,
  RegenerateAudioBodySchema,
  RegenerateImageBodySchema,
  RewriteScriptBodySchema,
  errorResponse,
  nowIso,
  replyIfLlmDisabled,
  replyIfTtsDisabled,
  shiftChildPageNumbers,
} from './shared';
import { fusePageElements, pageElementFiles, recomposeAfterBaseReplaced } from '../../services/pageElements';
import { cutoutHistoryFiles, invalidateCutoutHistory } from '../../services/cutoutHistory';
import {
  coverImagePath,
  coverThumbnailPath,
  pageBaseImagePath,
  pageImagePath,
  pageReactSlideBackgroundPath,
  pageThumbnailPath,
  pageScriptPath,
  pageTextPath,
  pageAudioPath,
  readMetadata,
  writeMetadata,
  pdfDir,
  sourceTextPath,
} from '../../services/storage';
import { generateCoverThumbnail, generatePageThumbnail } from '../../services/thumbnails';
import { blankPageRowPaths, writeBlankPageAssets } from '../../services/blankPage';
import { commitPresentationFile } from '../../services/presentationGit';
import { proposePageImageEdit } from '../../services/pageEditProposals';
import {
  RewriteScriptResponseSchema,
  buildRewriteScriptSystemPrompt,
  buildRewriteScriptUserPrompt,
  loadPageImageAsDataUrl,
} from '../../services/scriptRewritePrompt';

export function imageEditTimeoutMs(): number {
  const quality = config.openaiImageQuality;
  return quality === 'high' || quality === 'medium' ? config.openaiImageTimeoutMsHighQuality : config.openaiImageTimeoutMs;
}

/**
 * Runs a single images.generate/edit call and, if it fails, retries with the next provider
 * failOverImageTarget offers — the account's secondary, then any provider with a key — until one
 * works or none is left. These interactive per-page edit endpoints have no transient-error retry
 * loop of their own (unlike the batch pipeline's renderTextPagesWithLlm), so this only adds the
 * cross-provider fallback.
 */
export async function withImageProviderFailover<T>(
  accountId: string,
  attempt: (target: ImageGenerationTarget) => Promise<T>,
): Promise<T> {
  let target = getImageClient(accountId);
  const failures: Array<{ provider: ImageTargetProvider; err: unknown }> = [];
  for (;;) {
    try {
      return await attempt(target);
    } catch (err) {
      failures.push({ provider: target.provider, err });
      const next = failOverImageTarget(accountId, err, failures.map((f) => f.provider));
      if (!next) {
        // Every attempt failed — say so explicitly, so error_message doesn't read identically to
        // "failover never triggered" (see openai.ts's describeFailoverExhausted).
        if (failures.length === 1) throw err;
        throw describeFailoverChainExhausted(failures);
      }
      logger.warn({ accountId, from: target.provider, to: next.provider }, 'image edit: provider failed — failing over to the next provider');
      target = next;
    }
  }
}

/**
 * Maps an images.generate/edit failure to a concise, actionable zh-TW reason so the per-page
 * image-edit endpoints can surface *why* it failed instead of a dead-end generic message: the
 * interactive UI shows this string verbatim, and "修改圖片失敗 / Failed to inpaint image" tells the
 * user nothing they can act on (out of quota? bad key? timeout?). Returns null for unrecognised
 * errors so the caller keeps its original generic message.
 *
 * Deliberately never echoes the raw provider message: OpenAI's 401 body embeds the API key prefix
 * ("Incorrect API key provided: sk-…") and gateway errors can leak internal base URLs, so this
 * classifies by status/code/message and returns fixed, sanitised strings only.
 */
export function describeImageEditFailure(err: unknown): string | null {
  const status = err instanceof APIError ? err.status : undefined;
  const code = err instanceof APIError && typeof err.code === 'string' ? err.code : '';
  const type = err instanceof APIError && typeof (err as { type?: unknown }).type === 'string'
    ? String((err as { type?: unknown }).type)
    : '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  const haystack = `${code} ${type} ${message}`;

  // Quota / billing exhausted — the common case (e.g. the CGU gateway's
  // `insufficient_openai_quota` / "OpenAI cost quota exceeded", or OpenAI's own billing cap).
  if (/quota|insufficient|billing/i.test(haystack)) {
    return 'AI 圖片服務額度已用盡，請稍後再試或聯絡管理員';
  }
  // Bad or missing key. Check before the generic 403 branch so a 401 always reads as a key problem.
  if (status === 401 || /invalid[_ ]?api[_ ]?key|incorrect api key/i.test(message)) {
    return 'AI 圖片服務金鑰無效或未設定，請聯絡管理員檢查設定';
  }
  if (status === 403) {
    return 'AI 圖片服務拒絕存取，請稍後再試或聯絡管理員';
  }
  // OpenAI SDK surfaces timeouts as APIConnectionTimeoutError / an aborted request.
  if (/timeout|timed out|ETIMEDOUT|aborted/i.test(message)) {
    return 'AI 圖片生成逾時，請稍後再試';
  }
  if (/returned empty result/i.test(message)) {
    return 'AI 圖片服務未回傳結果，請稍後再試';
  }
  return null;
}

// Stricter variant for this file's destructive/irreversible routes (deleting a page outright,
// wiping a page's chat history). Reuses canEditPdf()'s owner/public_editable logic but additionally
// requires an authenticated session before the public_editable fallback applies, so a fully
// anonymous request (no session cookie, no share token) can never destroy data just because the
// presentation's visibility happens to be public_editable. All other (reversible) content-editing
// routes in this file keep using canEditPdf() unchanged. Mirrors delete.ts's canEditPdf() fix.
const EDIT_SLIDE_IMAGE_PROMPT_FALLBACK = [
  'You are editing an existing presentation slide image provided as the input image.',
  'Use the uploaded image as the strict visual source of truth.',
  'Preserve the original slide layout, composition, colors, typography style, relative object positions, diagrams, icons, and readable text unless the user explicitly asks to change those specific elements.',
  'Only make the minimal edits required by the user adjustment prompt. Do not redesign the slide, do not invent unrelated visual elements, and do not change the overall style beyond the requested modification.',
  'If the request is ambiguous, prefer conservative local edits and keep the original image as unchanged as possible.',
  '',
  '{{base_prompt}}',
].join('\n');

const IMAGE_CANDIDATE_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

function cancelRunningPageArtifactsForDeletedPage(pdfId: string, pageNumber: number, now: string): void {
  db.prepare(
    `UPDATE page_artifact_timings
        SET status = 'canceled',
            ended_at = COALESCE(ended_at, ?),
            duration_ms = CASE
              WHEN started_at IS NOT NULL AND ended_at IS NULL THEN MAX(0, CAST((julianday(?) - julianday(started_at)) * 86400000 AS INTEGER))
              ELSE duration_ms
            END,
            sla_status = 'unknown',
            error_code = 'PAGE_DELETED',
            error_message = 'Page was deleted while artifact generation was still running',
            updated_at = ?
      WHERE pdf_id = ?
        AND page_number = ?
        AND status = 'running'`,
  ).run(now, now, now, pdfId, pageNumber);
}

const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(4000),
});

const PageChatBodySchema = z.object({
  question: z.string().min(1, 'question 不可為空').max(4000, 'question 不可超過 4000 字'),
  history: z.array(ChatMessageSchema).max(20).optional().default([]),
  /** Box the user dragged on the slide, as fractions of its size; masks the image edit to it. */
  image_edit_region: z
    .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
    .optional(),
});

const PageChatResponseSchema = z.object({
  answer: z.string().min(1).max(4000),
});

const AskPageBodySchema = z.object({
  question: z.string().trim().min(1, '問題不可為空').max(500, '問題不可超過 500 字'),
  // Prior turns of the same conversation, oldest first (multi-turn follow-ups).
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(8000) }))
    .max(20)
    .optional(),
  // 回答長度偏好：精簡（brief）或詳細（detailed）。未指定視為 detailed。
  verbosity: z.enum(['brief', 'detailed']).optional(),
  // 學生勾選「允許使用教材以外的資訊」時為 true。未指定視為 false：只依教材作答。
  allowOutsideKnowledge: z.boolean().optional(),
});

// Budget for the full-deck corpus sent to the AI tutor, keeping prompts bounded
// while still covering the whole presentation.
const ASK_DECK_CORPUS_MAX_CHARS = 14000;
// Budget for the original extracted source text (source.txt) attached to the
// AI tutor prompt, so it can answer from the full document even when a detail
// only exists in the source and not in any page's slide text or script.
const ASK_SOURCE_TEXT_MAX_CHARS = 12000;
// Budget for the prior conversation turns replayed to the AI tutor. The schema
// only bounds turn count (max 20) and per-message length (max 8000), so a long
// chat could otherwise dwarf the corpus/source budgets; trim to the most recent
// turns that fit within this character budget (see budgetChatHistory).
const ASK_HISTORY_MAX_CHARS = 8000;

function parseChatHistory(json: string | null): Array<z.infer<typeof ChatMessageSchema>> {
  if (!json) return [];
  try {
    const parsed = z.array(ChatMessageSchema).safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export async function registerPageOperationsRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/pdfs/:id/pages', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const parsedBody = AddPageBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid body'));
    }
    const { id } = parsedParams.data;
    const row = db.prepare(`SELECT * FROM pdfs WHERE id = ?`).get(id) as PdfRow | undefined;
    if (!row) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), row, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    if (row.status !== 'ready' || !row.page_count || row.page_count <= 0) {
      return reply.code(409).send(errorResponse('INVALID_STATE', 'Only ready deck can add slide'));
    }
    const oldCount = row.page_count;
    const after = parsedBody.data.after_page_number;
    if (after < 0 || after > oldCount) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid after_page_number'));
    }
    const inserted = after + 1;
    const now = nowIso();
    const pageUid = nanoid(10);
    const tx = db.transaction(() => {
      // Defer FK checks to commit: we renumber pages and their child rows
      // (page_polls) in separate statements, which would otherwise transiently
      // orphan child rows mid-transaction and trip foreign_keys=ON.
      db.pragma('defer_foreign_keys = ON');
      db.prepare(
        `UPDATE pages
            SET page_number = page_number + 100000
          WHERE pdf_id = ? AND page_number > ?`,
      ).run(id, after);
      shiftChildPageNumbers(id, 100000, { gt: after });
      // Bump updated_at with the number: page asset URLs are /pages/<number>/… versioned by
      // updated_at, so a page that moves onto a number without a new updated_at is served from the
      // browser's copy of whatever page held that URL before (the delete and move paths do the same).
      db.prepare(
        `UPDATE pages
            SET page_number = page_number - 99999,
                updated_at = ?
          WHERE pdf_id = ? AND page_number > ?`,
      ).run(now, id, after + 100000);
      shiftChildPageNumbers(id, -99999, { gt: after + 100000 });
      const blankPaths = blankPageRowPaths(pageUid);
      db.prepare(
        `INSERT INTO pages (pdf_id, page_number, page_uid, image_path, text_path, script_path, audio_path, audio_duration_seconds, status, error_message, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'audio_ready', NULL, ?, ?)`,
      ).run(
        id,
        inserted,
        pageUid,
        blankPaths.image_path,
        blankPaths.text_path,
        blankPaths.script_path,
        blankPaths.audio_path,
        now,
        now,
      );
      db.prepare(`UPDATE pdfs SET page_count = ?, updated_at = ? WHERE id = ?`).run(oldCount + 1, now, id);
    });

    try {
      tx();
      await writeBlankPageAssets(id, pageUid);
      const meta = await readMetadata(id);
      if (meta) {
        meta.page_count = oldCount + 1;
        meta.updated_at = now;
        meta.pages = db
          .prepare(`SELECT page_number, image_path, text_path, script_path, audio_path, status FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
          .all(id)
          .map((p: any) => ({
            page_number: p.page_number,
            image: p.image_path,
            text: p.text_path,
            script: p.script_path,
            audio: p.audio_path,
            status: p.status,
          }));
        await writeMetadata(id, meta);
      }
      return reply.code(201).send({ id, page_number: inserted, page_count: oldCount + 1, updated_at: now });
    } catch (err) {
      request.log.error({ err, pdfId: id }, 'Failed to add page');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to add page'));
    }
  });

  /**
   * Split one over-full page into two, by re-planning it.
   *
   * The page is not cut in half. Slicing the transcript leaves two pages that were each written to
   * be one page — the first stops mid-argument, the second starts without introducing itself, and
   * the picture still shows every concept. Instead the model writes a fresh outline for each half
   * (services/pageSplit.ts) and the deck's own regenerate pipeline then produces the image, the
   * script and the audio from those outlines, the same way it would for any other page.
   *
   * So this endpoint does two things: it lays down the two outlines and the new page row, and it
   * schedules the regeneration. The pages are deliberately left visibly unfinished in between —
   * old picture, no narration — rather than showing content that belongs to neither half.
   */
  app.post('/api/pdfs/:id/pages/:n/split', async (request, reply) => {
    const parsed = PageParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const { id, n } = parsed.data;
    const pdfRow = db.prepare(`SELECT * FROM pdfs WHERE id = ?`).get(id) as PdfRow | undefined;
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    const disabled = replyIfLlmDisabled(reply);
    if (disabled) return disabled;

    const page = db
      .prepare(`SELECT page_uid, render_type, image_path, text_path, script_path, animation_spec_path FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as
      | { page_uid: string; render_type: string | null; image_path: string | null; text_path: string | null; script_path: string | null; animation_spec_path: string | null }
      | undefined;
    if (!page) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', 'Page not found'));
    // A React page's slide is code and a notebook's is a document; regenerating an image for them
    // would not produce the page anyone sees. Convert to an image page first.
    if (page.render_type === 'react' || page.render_type === 'notebook') {
      return reply
        .code(409)
        .send(errorResponse('INVALID_STATE', '只有圖片投影片可以分頁；請先把這一頁改成圖片投影片'));
    }

    const script = page.script_path
      ? await fs.promises.readFile(safeJoinPdfPath(id, page.script_path), 'utf8').catch(() => '')
      : '';
    const pageText = page.text_path
      ? await fs.promises.readFile(safeJoinPdfPath(id, page.text_path), 'utf8').catch(() => '')
      : '';

    let plan;
    try {
      plan = await planPageSplit({ pageText, script, language: getRuntimeAiSettings().contentLanguage });
    } catch (err) {
      if (err instanceof PageSplitNotPossibleError) {
        return reply.code(409).send(errorResponse('CANNOT_SPLIT', err.message));
      }
      request.log.warn({ err, pdfId: id, pageNumber: n }, 'page split planning failed');
      return reply.code(502).send(errorResponse('SPLIT_FAILED', 'AI 分頁失敗，請稍後再試'));
    }

    const oldCount = pdfRow.page_count ?? 0;
    const now = nowIso();
    const newUid = nanoid(10);
    const newPaths = blankPageRowPaths(newUid);

    // Files first: a page row whose outline never reached disk would regenerate from nothing.
    try {
      await fs.promises.writeFile(safeJoinPdfPath(id, newPaths.text_path), renderOutline(n + 1, plan.second), 'utf8');
      // Empty, not a copy: the script is about to be written from the new outline, and half of the
      // old narration on a page whose outline has changed is content that belongs to neither.
      await fs.promises.writeFile(safeJoinPdfPath(id, newPaths.script_path), '', 'utf8');
      if (page.image_path) {
        // The old picture stands in until the regenerate step replaces it, so the page is never a
        // blank rectangle in the strip while the job runs.
        await fs.promises.copyFile(safeJoinPdfPath(id, page.image_path), safeJoinPdfPath(id, newPaths.image_path));
      } else {
        await writeBlankPageAssets(id, newUid);
      }
      await fs.promises.writeFile(pageTextPath(id, page.page_uid), renderOutline(n, plan.first), 'utf8');
      await fs.promises.writeFile(pageScriptPath(id, page.page_uid), '', 'utf8');
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'page split: could not write page files');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', '分頁時寫入檔案失敗'));
    }

    // The animation was authored against a transcript that no longer exists; its effects are
    // anchored to sentence indices that will mean something different after the rewrite.
    if (page.animation_spec_path) {
      try {
        await fs.promises.rm(safeJoinPdfPath(id, page.animation_spec_path), { force: true });
      } catch (err) {
        request.log.warn({ err, pdfId: id, pageNumber: n }, 'page split: could not clear the animation spec');
      }
    }

    const tx = db.transaction(() => {
      db.pragma('defer_foreign_keys = ON');
      db.prepare(`UPDATE pages SET page_number = page_number + 100000 WHERE pdf_id = ? AND page_number > ?`).run(id, n);
      shiftChildPageNumbers(id, 100000, { gt: n });
      // New number, new updated_at — see the insert handler.
      db.prepare(`UPDATE pages SET page_number = page_number - 99999, updated_at = ? WHERE pdf_id = ? AND page_number > ?`).run(now, id, n + 100000);
      shiftChildPageNumbers(id, -99999, { gt: n + 100000 });
      db.prepare(
        `INSERT INTO pages (pdf_id, page_number, page_uid, image_path, text_path, script_path, audio_path, audio_duration_seconds, status, error_message, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 'text_ready', NULL, ?, ?)`,
      ).run(id, n + 1, newUid, newPaths.image_path, newPaths.text_path, newPaths.script_path, now, now);
      db.prepare(
        `UPDATE pages SET audio_path = NULL, audio_duration_seconds = NULL, animation_spec_path = NULL,
                          render_type = 'static-image', status = 'text_ready', updated_at = ?
          WHERE pdf_id = ? AND page_number = ?`,
      ).run(now, id, n);
      db.prepare(`UPDATE pdfs SET page_count = ?, updated_at = ? WHERE id = ?`).run(oldCount + 1, now, id);
    });

    try {
      tx();
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'page split: transaction failed');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', '分頁失敗'));
    }

    try {
      const meta = await readMetadata(id);
      if (meta) {
        meta.page_count = oldCount + 1;
        meta.updated_at = now;
        meta.pages = db
          .prepare(`SELECT page_number, image_path, text_path, script_path, audio_path, status FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
          .all(id)
          .map((p: any) => ({
            page_number: p.page_number,
            image: p.image_path,
            text: p.text_path,
            script: p.script_path,
            audio: p.audio_path,
            status: p.status,
          }));
        await writeMetadata(id, meta);
      }
    } catch {
      // metadata.json is a derived snapshot of the DB
    }

    // Now rebuild both pages from their new outlines, through the same job the deck already uses
    // for regeneration. Reported rather than fatal: the split itself is done and on disk, and a
    // deck that already has a job running should be told that, not have its split rolled back.
    let regenerating = false;
    let regenerateError: string | undefined;
    try {
      startRegenerateJob(id, {
        // The regenerate step treats this as the user's adjustment request on top of a prompt that
        // already contains the page's (new) outline, and it edits the existing picture rather than
        // starting from nothing. So it has to say that the page changed — an empty string is
        // rejected outright, and anything vaguer leaves the old concepts in the image.
        images: { prompt: SPLIT_IMAGE_PROMPT },
        scripts: { prompt: null, script_max_chars_per_page: pdfRow.script_max_chars_per_page ?? null },
        // Audio only when TTS is actually configured: asking for it otherwise makes the whole job
        // fail on a step the deck cannot run, taking the image and script rebuild down with it.
        audio: ttsAvailability().enabled ? { voice: null, speed: null } : null,
        page_numbers: [n, n + 1],
      });
      regenerating = true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      regenerateError = message === 'REGENERATE_JOB_ALREADY_RUNNING' || message === 'JOB_ALREADY_RUNNING'
        ? 'ALREADY_RUNNING'
        : 'START_FAILED';
      request.log.warn({ err, pdfId: id, pageNumber: n }, 'page split: could not start the regenerate job');
    }

    return reply.code(201).send({
      id,
      page_number: n,
      new_page_number: n + 1,
      page_count: oldCount + 1,
      first_title: plan.first.title,
      second_title: plan.second.title,
      regenerating,
      regenerate_error: regenerateError,
      updated_at: now,
    });
  });

  app.post('/api/pdfs/:id/pages/move', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const parsedBody = MovePageBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }

    const { id } = parsedParams.data;
    const { from_page_number: from, to_page_number: to } = parsedBody.data;
    const pdfRow = db
      .prepare(`SELECT page_count, user_prompt, script_max_chars_per_page, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as
      | { page_count: number | null; user_prompt: string | null; script_max_chars_per_page: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] }
      | undefined;
    if (!pdfRow?.page_count) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    const pageCount = pdfRow.page_count;
    if (from < 1 || from > pageCount || to < 1 || to > pageCount) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid from_page_number or to_page_number'));
    }
    if (from === to) {
      return reply.code(200).send({ id, page_count: pageCount, updated_at: nowIso() });
    }

    const rows = db
      .prepare(`SELECT page_number FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
      .all(id) as Array<{ page_number: number }>;
    const order = rows.map((r) => r.page_number);
    if (order.length !== pageCount) {
      return reply.code(409).send(errorResponse('INVALID_STATE', 'Page list incomplete'));
    }

    const fromIdx = from - 1;
    const toIdx = to - 1;
    const [moved] = order.splice(fromIdx, 1);
    if (moved == null) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid from_page_number'));
    }
    order.splice(toIdx, 0, moved);

    const now = nowIso();
    const tx = db.transaction(() => {
      // Defer FK checks to commit so renumbering pages and their child rows in
      // separate statements doesn't transiently orphan child rows.
      db.pragma('defer_foreign_keys = ON');
      // Step 1: shift all pages (and child tables) to temp range to avoid pk collisions
      db.prepare(`UPDATE pages SET page_number = page_number + 100000 WHERE pdf_id = ?`).run(id);
      shiftChildPageNumbers(id, 100000, 'all');
      // Step 2: move each page (and its child rows) to the final position
      // (file paths are keyed by the page's stable page_uid, not its number,
      // so this is a pure DB reorder — no artifact files need to move)
      for (let i = 0; i < order.length; i++) {
        const src = order[i];
        if (src == null) continue;
        const dst = i + 1;
        db.prepare(`UPDATE pages SET page_number = ?, updated_at = ? WHERE pdf_id = ? AND page_number = ?`).run(
          dst,
          now,
          id,
          src + 100000,
        );
        // Move the page's interactive/annotation content in lockstep (polls,
        // comments, drawings) so it stays attached to the same page content.
        for (const table of ['page_polls', 'page_comments', 'page_drawings']) {
          db.prepare(`UPDATE ${table} SET page_number = ? WHERE pdf_id = ? AND page_number = ?`).run(
            dst,
            id,
            src + 100000,
          );
        }
      }
      db.prepare(`UPDATE pdfs SET updated_at = ? WHERE id = ?`).run(now, id);
    });

    try {
      tx();
      const meta = await readMetadata(id);
      if (meta) {
        const metaRows = db
          .prepare(`SELECT page_number, image_path, text_path, script_path, audio_path, status FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
          .all(id) as Array<{ page_number: number; image_path: string | null; text_path: string | null; script_path: string | null; audio_path: string | null; status: string }>;
        meta.pages = metaRows.map((p) => ({
          page_number: p.page_number,
          image: p.image_path,
          text: p.text_path,
          script: p.script_path,
          audio: p.audio_path,
          status: p.status as PageRow['status'],
        }));
        meta.updated_at = now;
        await writeMetadata(id, meta);
      }
    } catch (err) {
      request.log.error({ err, pdfId: id, from, to }, 'Failed to move page');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to move page'));
    }

    return reply.code(200).send({ id, page_count: pageCount, updated_at: now });
  });

  app.delete('/api/pdfs/:id/pages/:n', async (request, reply) => {
    const parsed = PageParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }

    const { id, n } = parsed.data;
    const row = db.prepare(`SELECT * FROM pdfs WHERE id = ?`).get(id) as PdfRow | undefined;
    if (!row) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canDestructivelyEditPdf(sessionSub(request), row, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    if (row.status !== 'ready' || !row.page_count || row.page_count <= 0) {
      return reply.code(409).send(errorResponse('INVALID_STATE', 'Only ready deck can delete slide'));
    }

    const oldCount = row.page_count;
    if (n < 1) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid page number'));
    }
    if (n > oldCount) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }
    if (oldCount <= 1) {
      return reply.code(409).send(errorResponse('INVALID_STATE', 'Cannot delete the last slide'));
    }

    const pageRow = db
      .prepare(`SELECT page_number, page_uid FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { page_number: number; page_uid: string } | undefined;
    if (!pageRow) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));

    const now = nowIso();
    const newCount = oldCount - 1;
    const deletedUid = pageRow.page_uid;
    const filesToDelete = [
      pageImagePath(id, deletedUid),
      pageThumbnailPath(id, deletedUid),
      pageTextPath(id, deletedUid),
      pageScriptPath(id, deletedUid),
      pageAudioPath(id, deletedUid),
      ...(await pageElementFiles(id, deletedUid)),
      ...cutoutHistoryFiles(id, deletedUid),
    ];

    const tx = db.transaction(() => {
      // Defer FK checks to commit: pages and their child rows (page_polls) are
      // renumbered in separate statements; without this the intermediate state
      // would orphan child rows and trip foreign_keys=ON (deleting a page that
      // has polls on later pages used to fail with a FOREIGN KEY error).
      db.pragma('defer_foreign_keys = ON');
      cancelRunningPageArtifactsForDeletedPage(id, n, now);
      db.prepare(`DELETE FROM pages WHERE pdf_id = ? AND page_number = ?`).run(id, n);
      // page_polls cascade-deletes via its FK to pages; page_comments and
      // page_drawings only reference pdfs, so remove the deleted page's rows
      // explicitly (otherwise they'd survive and reattach to the next page).
      db.prepare(`DELETE FROM page_comments WHERE pdf_id = ? AND page_number = ?`).run(id, n);
      db.prepare(`DELETE FROM page_drawings WHERE pdf_id = ? AND page_number = ?`).run(id, n);
      // Compact the trailing pages (and their child rows) down by one. A direct
      // `page_number - 1` can transiently violate the UNIQUE(pdf_id, page_number)
      // index because SQLite applies the bulk UPDATE row by row in an unspecified
      // order (rowids and page_numbers diverge after earlier inserts/deletes).
      // Shift the affected pages out of range first, then back at -1 net — the
      // same offset trick the insert path uses — keeping child rows in lockstep.
      db.prepare(
        `UPDATE pages
            SET page_number = page_number + 100000
          WHERE pdf_id = ? AND page_number > ?`,
      ).run(id, n);
      shiftChildPageNumbers(id, 100000, { gt: n });
      db.prepare(
        `UPDATE pages
            SET page_number = page_number - 100001,
                updated_at = ?
          WHERE pdf_id = ? AND page_number > ?`,
      ).run(now, id, n + 100000);
      shiftChildPageNumbers(id, -100001, { gt: n + 100000 });
      db.prepare(`UPDATE pdfs SET page_count = ?, updated_at = ? WHERE id = ?`).run(newCount, now, id);
    });

    try {
      tx();
      await Promise.all(filesToDelete.map((file) => fs.promises.rm(file, { force: true })));

      const meta = await readMetadata(id);
      if (meta) {
        const metaRows = db
          .prepare(`SELECT page_number, image_path, text_path, script_path, audio_path, status FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
          .all(id) as Array<{ page_number: number; image_path: string | null; text_path: string | null; script_path: string | null; audio_path: string | null; status: string }>;
        meta.page_count = newCount;
        meta.pages = metaRows.map((p) => ({
          page_number: p.page_number,
          image: p.image_path,
          text: p.text_path,
          script: p.script_path,
          audio: p.audio_path,
          status: p.status as PageRow['status'],
        }));
        meta.updated_at = now;
        await writeMetadata(id, meta);
      }

      return reply.code(200).send({ id, page_count: newCount, updated_at: now });
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to delete page');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to delete page'));
    }
  });

  app.post('/api/pdfs/:id/pages/:n/replace-image', async (request, reply) => {
    const parsed = PageParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    if (!request.isMultipart()) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Expected multipart/form-data'));
    }
    const { id, n } = parsed.data;
    const pageRow = db
      .prepare(`SELECT pdf_id, page_number, page_uid FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { pdf_id: string; page_number: number; page_uid: string } | undefined;
    if (!pageRow) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));

    const row = db.prepare(`SELECT page_count, owner_sub, visibility FROM pdfs WHERE id = ?`).get(id) as
      | { page_count: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] }
      | undefined;
    if (!row?.page_count) return reply.code(409).send(errorResponse('INVALID_STATE', 'PDF page_count not ready'));
    if (!canEditPdf(sessionSub(request), row, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }

    const file = await request.file();
    if (!file) return reply.code(400).send(errorResponse('NO_FILE', 'No file field found'));
    const imageBuffer = await file.toBuffer();
    // On a page with an element layer the new picture is either a new *base* the elements are
    // re-composed onto (default: user upload, "更換底圖"), or a *fused* result that already contains
    // the elements as pixels (AI redraw applied) — docs/page-elements.md §3.4.
    const modeField = (file.fields as Record<string, unknown> | undefined)?.mode as { value?: unknown } | undefined;
    const replaceMode = modeField?.value === 'fuse' ? 'fuse' : 'base';
    try {
      const meta = await sharp(imageBuffer).metadata();
      if (!meta.format) {
        return reply.code(400).send(errorResponse('INVALID_MIME', 'Image must be decodable'));
      }
    } catch {
      return reply.code(400).send(errorResponse('INVALID_MIME', 'Image must be decodable'));
    }

    const outPath = pageImagePath(id, pageRow.page_uid);
    await sharp(imageBuffer)
      .resize(1920, 1080, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 82, mozjpeg: true })
      .toFile(outPath);
    await generatePageThumbnail(id, pageRow.page_uid, outPath);
    if (n === 1) {
      const coverPath = coverImagePath(id);
      await fs.promises.copyFile(outPath, coverPath);
      await generateCoverThumbnail(id, coverPath);
    }

    const relImagePath = path.posix.join('pages', `${pageRow.page_uid}.jpg`);
    void commitPresentationFile(id, relImagePath, `image: replace page ${n} (user upload)`);
    const now = nowIso();
    db.prepare(`UPDATE pages SET image_path = ?, updated_at = ? WHERE pdf_id = ? AND page_number = ?`).run(relImagePath, now, id, n);
    db.prepare(`UPDATE pdfs SET updated_at = ? WHERE id = ?`).run(now, id);
    try {
      const pageIdentity = { pdfId: id, pageNumber: n, pageUid: pageRow.page_uid };
      if (replaceMode === 'fuse') await fusePageElements(pageIdentity);
      else await recomposeAfterBaseReplaced(pageIdentity);
      // A new picture: the cut-out history (source + patches) no longer describes it.
      await invalidateCutoutHistory(id, pageRow.page_uid);
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n, replaceMode }, 'replace-image: element layer update failed');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', '圖片已更新，但元素層合成失敗'));
    }

    try {
      const meta = await readMetadata(id);
      if (meta) {
        const page = meta.pages.find((p) => p.page_number === n);
        if (page) page.image = relImagePath;
        meta.updated_at = now;
        await writeMetadata(id, meta);
      }
    } catch {
      // non-fatal
    }

    return reply.code(200).send({ id, page_number: n, image_url: `api/pdfs/${id}/pages/${n}/image`, updated_at: now });
  });

  // POST /api/pdfs/:id/pages/:n/clear-image
  //
  // Throws the page's picture away so the next AI run draws a new one instead of editing the old
  // one. Regeneration is an `images.edit` on the current render (services/pageEditProposals.ts),
  // which keeps the existing layout by design — that is the wrong behaviour when the point is to
  // start over, and no prompt reliably talks the model out of the picture it is given. Both
  // regeneration paths already fall back to a pure text->image generate when the file is missing,
  // so removing it *is* the "ignore the original" switch.
  //
  // The old picture is not lost: it is copied to an image candidate first, so the UI can offer it
  // back through the same "apply candidate" path an AI proposal uses.
  //
  // Element edits (pages/<uid>.elements.json) are deliberately kept: they are the user's own work,
  // not the AI's drawing, and the next picture is re-composed under them (see pageElements.ts's
  // recomposeAfterBaseReplaced). The base image goes with the picture, since it *is* the drawing.
  app.post('/api/pdfs/:id/pages/:n/clear-image', async (request, reply) => {
    const parsed = PageParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const { id, n } = parsed.data;
    const pdfRow = db.prepare(`SELECT page_count, owner_sub, visibility FROM pdfs WHERE id = ?`).get(id) as
      | { page_count: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] }
      | undefined;
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    const pageRow = db
      .prepare(`SELECT image_path, page_uid, render_type FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { image_path: string | null; page_uid: string; render_type: string | null } | undefined;
    if (!pageRow) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    // On a React page the JPG is a bake of the code, re-made on the next save: clearing it would
    // delete a file the page regenerates by itself and change nothing about what is drawn.
    if (pageRow.render_type === 'react') {
      return reply
        .code(409)
        .send(errorResponse('INVALID_STATE', '這是 React 投影片頁面，畫面由程式碼產生，清除圖片沒有作用；請改用 React 分頁編輯或重新產生程式碼'));
    }

    try {
      const imageAbs = pageRow.image_path ? safeJoinPdfPath(id, pageRow.image_path) : pageImagePath(id, pageRow.page_uid);
      // Keep the old picture as an image candidate so a mis-click is one click away from undone.
      let candidateId: string | null = null;
      if (fs.existsSync(imageAbs)) {
        candidateId = nanoid(10);
        const candidateRel = path.posix.join(
          'pages',
          `${String(n).padStart((pdfRow.page_count ?? 0) > 999 ? 4 : 3, '0')}.candidate.${candidateId}.jpg`,
        );
        await fs.promises.copyFile(imageAbs, safeJoinPdfPath(id, candidateRel));
      }

      const removals = [imageAbs, pageThumbnailPath(id, pageRow.page_uid), pageBaseImagePath(id, pageRow.page_uid)];
      // Page 1's picture is also the deck cover; leaving it would show a cover the deck no longer has.
      if (n === 1) removals.push(coverImagePath(id), coverThumbnailPath(id));
      for (const file of removals) {
        await fs.promises.rm(file, { force: true });
      }
      // The cut-out history (source + patches) describes a picture that no longer exists.
      await invalidateCutoutHistory(id, pageRow.page_uid);

      const now = nowIso();
      db.prepare(`UPDATE pages SET image_path = NULL, updated_at = ? WHERE pdf_id = ? AND page_number = ?`).run(now, id, n);
      db.prepare(`UPDATE pdfs SET updated_at = ? WHERE id = ?`).run(now, id);
      // `git add` on a missing file stages the deletion, so the old bytes stay reachable in history.
      void commitPresentationFile(id, path.posix.join('pages', `${pageRow.page_uid}.jpg`), `image: clear page ${n}`);

      try {
        const meta = await readMetadata(id);
        if (meta) {
          const page = meta.pages.find((p) => p.page_number === n);
          if (page) page.image = null;
          meta.updated_at = now;
          await writeMetadata(id, meta);
        }
      } catch {
        // non-fatal
      }

      return reply.code(200).send({
        id,
        page_number: n,
        cleared: candidateId !== null,
        candidate_id: candidateId,
        candidate_image_url: candidateId ? `api/pdfs/${id}/pages/${n}/image-candidates/${candidateId}` : null,
        updated_at: now,
      });
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to clear page image');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to clear page image'));
    }
  });

  app.post('/api/pdfs/:id/pages/:n/regenerate-image', async (request, reply) => {
    const parsed = PageParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const parsedBody = RegenerateImageBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }
    const { id, n } = parsed.data;
    const prompt = parsedBody.data.prompt.trim();
    const historyPrompt = parsedBody.data.history
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n');

    const pdfRow = db
      .prepare(`SELECT page_count, user_prompt, script_max_chars_per_page, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as
      | { page_count: number | null; user_prompt: string | null; script_max_chars_per_page: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] }
      | undefined;
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    if (replyIfLlmDisabled(reply)) return reply;
    if (!pdfRow.page_count || n > pdfRow.page_count) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }
    const pageRow = db
      .prepare(`SELECT image_path, text_path, script_path, page_uid FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { image_path: string | null; text_path: string | null; script_path: string | null; page_uid: string } | undefined;
    if (!pageRow) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }

    try {
      // Same work as the tutor's propose_page_image_edit tool, from one implementation: an
      // independent copy here would drift on the figure references and the deck style prompt.
      const proposal = await proposePageImageEdit(id, n, prompt, historyPrompt);
      const now = nowIso();
      return reply.code(200).send({
        id,
        page_number: n,
        image_url: proposal.imageUrl,
        candidate_id: proposal.candidateId,
        updated_at: now,
      });
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to regenerate image by prompt');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', describeImageEditFailure(err) ?? 'Failed to regenerate image'));
    }
  });

  // POST /api/pdfs/:id/pages/:n/inpaint-image
  // multipart fields: mask (PNG, optional), reference (file, optional), prompt (text)
  // Reads the current slide image from disk as the source; the mask marks the region to
  // modify (transparent = edit, white = keep); the optional reference image is passed as
  // an additional context image to gpt-image-2.
  app.post('/api/pdfs/:id/pages/:n/inpaint-image', async (request, reply) => {
    const parsed = PageParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    if (!request.isMultipart()) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Expected multipart/form-data'));
    }
    const { id, n } = parsed.data;

    const pdfRow = db
      .prepare(`SELECT page_count, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as { page_count: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] } | undefined;
    if (!pdfRow?.page_count) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    if (replyIfLlmDisabled(reply)) return reply;

    const pageRow = db
      .prepare(`SELECT image_path, page_uid, render_type FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { image_path: string | null; page_uid: string; render_type: string | null } | undefined;
    if (!pageRow) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));

    let maskBuffer: Buffer | null = null;
    let referenceBuffer: Buffer | null = null;
    let prompt = '';
    const parts = request.parts({ limits: { files: 2 } });
    for await (const part of parts) {
      if (part.type === 'file') {
        const buf = await part.toBuffer();
        if (part.fieldname === 'mask') maskBuffer = buf;
        else if (part.fieldname === 'reference') referenceBuffer = buf;
      } else {
        if (part.fieldname === 'prompt') prompt = String(part.value ?? '');
      }
    }
    if (!prompt.trim()) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Missing prompt field'));
    }

    try {
      const accountId = currentAccountId();

      // Read current slide image from disk and resize to 1536x1024 to match mask dimensions.
      // GPT-Image-2 requires the mask to be the same size as the input image.
      //
      // On a React page the source is the *background*, not the page JPG: that JPG is a bake of
      // the whole slide, so editing it would feed the React text layer back into the background
      // and the text would end up drawn twice. Falls back to the page image when the page has no
      // background yet.
      const reactBackground = pageRow.render_type === 'react'
        ? pageReactSlideBackgroundPath(id, pageRow.page_uid)
        : null;
      const currentImagePath = reactBackground && fs.existsSync(reactBackground)
        ? reactBackground
        : pageRow.image_path
          ? safeJoinPdfPath(id, pageRow.image_path)
          : pageImagePath(id, pageRow.page_uid);
      const rawSlideBuffer = await fs.promises.readFile(currentImagePath);
      const slideResizedBuffer = await sharp(rawSlideBuffer)
        .resize(1536, 1024, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
        .png()
        .toBuffer();
      const maskFile = (maskBuffer && maskBuffer.length)
        ? await toFile(maskBuffer, 'mask.png', { type: 'image/png' })
        : undefined;

      // When a mask is present but no reference image is provided, pass the current slide
      // as both the source image and the reference so the model has content context for the
      // masked region instead of filling it with black.
      const slideFile = await toFile(slideResizedBuffer, `slide-${n}.png`, { type: 'image/png' });
      const images: Parameters<ImageGenerationTarget['client']['images']['edit']>[0]['image'] = referenceBuffer?.length
        ? [slideFile, await toFile(referenceBuffer, 'reference.png', { type: 'image/png' })]
        : maskFile
          ? [slideFile, await toFile(slideResizedBuffer, `slide-ref-${n}.png`, { type: 'image/png' })]
          : slideFile;

      const edited = await withImageProviderFailover(accountId, ({ client, model: imageModel }) =>
        client.images.edit(
          {
            model: imageModel,
            image: images,
            prompt: prompt.trim(),
            size: '1536x1024',
            ...(maskFile ? { mask: maskFile } : {}),
          },
          { timeout: imageEditTimeoutMs() },
        ));
      const b64 = (edited as { data?: Array<{ b64_json?: string }> }).data?.[0]?.b64_json;
      if (!b64) throw new Error('OpenAI image edit returned empty result');

      const newBuf = Buffer.from(b64, 'base64');
      const candidateId = nanoid(10);
      const padLen = pdfRow.page_count > 999 ? 4 : 3;
      const candidateRelPath = path.posix.join('pages', `${String(n).padStart(padLen, '0')}.candidate.${candidateId}.jpg`);
      const candidatePath = safeJoinPdfPath(id, candidateRelPath);
      await sharp(newBuf)
        .resize(1920, 1080, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
        .jpeg({ quality: 82, mozjpeg: true })
        .toFile(candidatePath);

      const now = nowIso();
      return reply.code(200).send({
        id,
        page_number: n,
        image_url: `api/pdfs/${id}/pages/${n}/image-candidates/${candidateId}`,
        candidate_id: candidateId,
        updated_at: now,
      });
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to inpaint image');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', describeImageEditFailure(err) ?? 'Failed to inpaint image'));
    }
  });

  app.get('/api/pdfs/:id/pages/:n/image-candidates/:candidateId', async (request, reply) => {
    const parsedPage = PageParamSchema.safeParse(request.params);
    const candidateId = (request.params as { candidateId?: string }).candidateId ?? '';
    if (!parsedPage.success || !IMAGE_CANDIDATE_ID_RE.test(candidateId)) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id, page number, or candidate id'));
    }

    const { id, n } = parsedPage.data;
    const pdfRow = db.prepare(`SELECT owner_sub, visibility, page_count FROM pdfs WHERE id = ?`).get(id) as
      | { owner_sub: string | null; visibility: PdfRow['visibility']; page_count: number | null }
      | undefined;
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canReadPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限檢視此簡報的候選圖片'));
    }
    if (!pdfRow.page_count || n > pdfRow.page_count) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }

    const relPath = path.posix.join('pages', `${String(n).padStart(pdfRow.page_count > 999 ? 4 : 3, '0')}.candidate.${candidateId}.jpg`);
    let abs: string;
    try {
      abs = safeJoinPdfPath(id, relPath);
      await fs.promises.access(abs, fs.constants.R_OK);
    } catch {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Image candidate ${candidateId} not found`));
    }

    reply.header('content-type', 'image/jpeg');
    reply.header('cache-control', 'no-store');
    return reply.send(fs.createReadStream(abs));
  });

  app.post('/api/pdfs/:id/pages/:n/rewrite-script', async (request, reply) => {
    const parsedParams = PageParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const parsedBody = RewriteScriptBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }

    const { id, n } = parsedParams.data;
    const body = parsedBody.data;
    const pdfRow = db
      .prepare(`SELECT page_count, user_prompt, script_max_chars_per_page, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as
      | { page_count: number | null; user_prompt: string | null; script_max_chars_per_page: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] }
      | undefined;
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    if (replyIfLlmDisabled(reply)) return reply;
    if (!pdfRow.page_count || n > pdfRow.page_count) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }

    const pageRow = db
      .prepare(`SELECT script_path, chat_history_json, image_path FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { script_path: string | null; chat_history_json: string | null; image_path: string | null } | undefined;
    if (!pageRow?.script_path) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }

    try {
      const prompt = body.prompt.trim() || '請在保留原意與適合朗讀的前提下，潤飾這頁逐字稿。';
      const currentScript = body.current_script.trim() || body.script.trim();
      // A one-off override wins for this call and is not written back to the deck.
      const targetChars = body.target_chars ?? pdfRow.script_max_chars_per_page ?? config.openaiScriptTargetChars;

      const imageDataUrl = pageRow.image_path
        ? await loadPageImageAsDataUrl(safeJoinPdfPath(id, pageRow.image_path))
        : null;

      const userText = buildRewriteScriptUserPrompt({
        pageNumber: n,
        pageCount: pdfRow.page_count,
        targetChars,
        contentLanguage: getRuntimeAiSettings().contentLanguage,
        editPrompt: prompt,
        previousScript: body.previous_script,
        currentScript,
        nextScript: body.next_script,
        history: body.history,
      });

      const userContent: ChatCompletionContentPart[] = [];
      if (imageDataUrl) {
        userContent.push({ type: 'image_url', image_url: { url: imageDataUrl, detail: 'high' } });
      }
      userContent.push({ type: 'text', text: userText });

      const result = await callChatJSON({
        label: `rewrite-script page/${id}/${n}`,
        schema: RewriteScriptResponseSchema,
        maxTokens: 2400,
        temperature: 0.5,
        messages: [
          {
            role: 'system',
            content: buildRewriteScriptSystemPrompt({
              userPrompt: pdfRow.user_prompt,
              targetChars,
              hostMode: getPdfHostMode(id),
            }),
          },
          {
            role: 'user',
            content: userContent,
          },
        ],
      });

      const script = result.data.script.trim();
      await fs.promises.writeFile(safeJoinPdfPath(id, pageRow.script_path), script, 'utf8');
      void commitPresentationFile(id, pageRow.script_path, `script: rewrite page ${n} via chat`);
      savePageGenerationPrompt(id, n, 'script', userText, getRuntimeAiSettings().openaiLlmModel);
      const now = nowIso();
      const nextHistory = [...body.history, { role: 'user' as const, content: prompt }, { role: 'assistant' as const, content: script }].slice(-20);
      db.prepare(`UPDATE pages SET chat_history_json = ?, updated_at = ? WHERE pdf_id = ? AND page_number = ?`).run(
        JSON.stringify(nextHistory),
        now,
        id,
        n,
      );
      db.prepare(`UPDATE pdfs SET updated_at = ? WHERE id = ?`).run(now, id);

      try {
        const meta = await readMetadata(id);
        if (meta) {
          meta.updated_at = now;
          await writeMetadata(id, meta);
        }
      } catch {
        // non-fatal
      }

      return reply.code(200).send({ id, page_number: n, script });
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to rewrite page script');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to rewrite script'));
    }
  });

  app.post('/api/pdfs/:id/pages/:n/regenerate-audio', async (request, reply) => {
    const parsedParams = PageParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const parsedBody = RegenerateAudioBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }

    const { id, n } = parsedParams.data;
    const pdfRow = db
      .prepare(`SELECT page_count, tts_voice, tts_speed, owner_sub, visibility FROM pdfs WHERE id = ?`)
      .get(id) as
      | { page_count: number | null; tts_voice: string | null; tts_speed: number | null; owner_sub: string | null; visibility: PdfRow['visibility'] }
      | undefined;
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    if (!pdfRow.page_count || n > pdfRow.page_count) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }

    const pageRow = db
      .prepare(`SELECT script_path FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { script_path: string | null } | undefined;
    if (!pageRow?.script_path) {
      return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    }
    if (replyIfTtsDisabled(reply)) return reply;

    try {
      const script = parsedBody.data.script.trim();
      await fs.promises.writeFile(safeJoinPdfPath(id, pageRow.script_path), script, 'utf8');
      void commitPresentationFile(id, pageRow.script_path, `script: update page ${n} for audio regeneration`);
      const result = await synthesizeAudio({
        pdfId: id,
        pageCount: pdfRow.page_count,
        pages: [{ pageNumber: n, script }],
        voice: pdfRow.tts_voice ?? undefined,
        speed: pdfRow.tts_speed ?? undefined,
      });
      const audio = result.pages[0];
      if (!audio) throw new Error('Audio synthesis returned no page result');

      if (audio.skipped) {
        const reason = audio.error ?? '語音生成失敗';
        request.log.error({ pdfId: id, pageNumber: n, error: reason }, 'Audio synthesis failed for page');
        const now = nowIso();
        db.prepare(
          `UPDATE pages
              SET script_path = ?, status = 'failed', error_message = ?, updated_at = ?
            WHERE pdf_id = ? AND page_number = ?`,
        ).run(pageRow.script_path, reason, now, id, n);
        db.prepare(`UPDATE pdfs SET updated_at = ? WHERE id = ?`).run(now, id);
        try {
          const meta = await readMetadata(id);
          if (meta) {
            const page = meta.pages.find((p) => p.page_number === n);
            if (page) {
              page.script = pageRow.script_path;
              page.status = 'failed';
            }
            meta.updated_at = now;
            await writeMetadata(id, meta);
          }
        } catch {
          // non-fatal
        }
        return reply.code(502).send(errorResponse('TTS_FAILED', reason));
      }

      const relAudioPath = path.relative(pdfDir(id), audio.audioPath);
      const now = nowIso();
      db.prepare(
        `UPDATE pages
            SET script_path = ?, audio_path = ?, audio_duration_seconds = ?, status = 'audio_ready', error_message = NULL, updated_at = ?
          WHERE pdf_id = ? AND page_number = ?`,
      ).run(pageRow.script_path, relAudioPath, audio.durationSeconds, now, id, n);
      db.prepare(`UPDATE pdfs SET updated_at = ? WHERE id = ?`).run(now, id);

      try {
        const meta = await readMetadata(id);
        if (meta) {
          const page = meta.pages.find((p) => p.page_number === n);
          if (page) {
            page.script = pageRow.script_path;
            page.audio = relAudioPath;
            page.audio_duration_seconds = audio.durationSeconds;
            page.status = 'audio_ready';
          }
          meta.updated_at = now;
          await writeMetadata(id, meta);
        }
      } catch {
        // non-fatal
      }

      return reply.code(200).send({
        id,
        page_number: n,
        script_url: `api/pdfs/${id}/pages/${n}/script`,
        audio_url: `api/pdfs/${id}/pages/${n}/audio`,
        updated_at: now,
        audio_bytes: audio.bytes,
        audio_mime: 'audio/mpeg',
      });
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to regenerate page audio');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to regenerate page audio'));
    }
  });

  app.get('/api/pdfs/:id/pages/:n/chat-history', async (request, reply) => {
    const parsedParams = PageParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const { id, n } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canReadPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限檢視此簡報的聊天紀錄'));
    }
    const pageRow = db
      .prepare(`SELECT chat_history_json FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { chat_history_json: string | null } | undefined;
    if (!pageRow) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    return reply.code(200).send({ history: parseChatHistory(pageRow.chat_history_json) });
  });

  app.delete('/api/pdfs/:id/pages/:n/chat-history', async (request, reply) => {
    const parsedParams = PageParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const { id, n } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canDestructivelyEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    const info = db
      .prepare(`UPDATE pages SET chat_history_json = NULL, updated_at = ? WHERE pdf_id = ? AND page_number = ?`)
      .run(nowIso(), id, n);
    if (info.changes === 0) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    return reply.code(204).send();
  });

  app.post('/api/pdfs/:id/pages/:n/chat', async (request, reply) => {
    const parsedParams = PageParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id or page number'));
    }
    const parsedBody = PageChatBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }

    const { id, n } = parsedParams.data;
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限編輯此簡報'));
    }
    if (replyIfLlmDisabled(reply)) return reply;
    const pageRow = db
      .prepare(`SELECT text_path, script_path, chat_history_json FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { text_path: string | null; script_path: string | null; chat_history_json: string | null } | undefined;
    if (!pageRow) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));

    // SSE, so the panel can show what is happening while it happens. An image proposal takes ten
    // seconds or more, and with a single JSON response the panel had nothing to show between the
    // question and the answer — it simply looked stuck.
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.on('error', (err) => {
      request.log.warn({ err, pdfId: id, pageNumber: n }, 'page-chat SSE: response stream error');
    });
    // Writability is read off the *response*, not tracked from the request's 'close'.
    //
    // On Node 18+, `IncomingMessage` emits 'close' once the request body has been fully read —
    // not when the client goes away. This handler awaits a file read straight after hijacking, so
    // that fires before the first event is due, and a flag set there suppressed every send that
    // followed: the stream opened, stayed silent through the whole model call, and ended with no
    // answer. `writableEnded` answers the question actually being asked.
    const chatWritable = (): boolean => !reply.raw.writableEnded && !reply.raw.destroyed;
    const sendEvent = (event: string, data: unknown): void => {
      if (!chatWritable()) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // Open the stream immediately and keep it warm.
    //
    // Unlike /ask, nothing here is sent until the model has finished — a tool call makes that ten
    // seconds or more — and a connection that carries no bytes for that long gets closed under us,
    // which arrives at the browser as a stream that ended without an answer. Comment frames
    // (`: …`) are ignored by every SSE parser and cost two dozen bytes.
    reply.raw.write(': open\n\n');
    const keepAlive = setInterval(() => {
      if (!chatWritable()) return;
      reply.raw.write(': ping\n\n');
    }, 15_000);
    // `unref` so a forgotten timer can never hold the process open.
    keepAlive.unref?.();
    const endStream = (): void => {
      clearInterval(keepAlive);
      reply.raw.end();
    };
    request.raw.on('close', () => clearInterval(keepAlive));
    // Outside the try: a proposal is real work (a generated image, already paid for) and has to
    // survive a failure in the answer that was meant to describe it.
    const proposals: AiToolProposal[] = [];

    try {
      const pageText = pageRow.text_path ? await fs.promises.readFile(safeJoinPdfPath(id, pageRow.text_path), 'utf8').catch(() => '') : '';
      const pageScript = pageRow.script_path ? await fs.promises.readFile(safeJoinPdfPath(id, pageRow.script_path), 'utf8').catch(() => '') : '';
      const existingHistory = parseChatHistory(pageRow.chat_history_json);
      const requestHistory = parsedBody.data.history.length > 0 ? parsedBody.data.history : existingHistory;
      const chatLanguage = assistantLanguage(getRuntimeAiSettings().contentLanguage);
      // This panel is where the user is already describing what is wrong with the page, so it is
      // where the edit tools belong. They only *propose*: nothing changes until the user applies
      // one (docs/tutor-edit-tools.md). Offered only to someone who could make the edit themselves.
      const canEdit = canEditPdf(sessionSub(request), pdfRow, aclCtx(request, id));
      const result = await callChatJSON({
        label: `page-chat ${id}/${n}`,
        schema: PageChatResponseSchema,
        maxTokens: 1200,
        temperature: 0.4,
        tools: canEdit ? [...getReadonlyAiTools(), ...getProposalAiTools()] : getReadonlyAiTools(),
        toolContext: {
          accountId: currentAccountId(),
          pdfId: id,
          currentPage: n,
          imageEditRegion: parsedBody.data.image_edit_region,
        },
        onToolResult: ({ proposal }) => proposals.push(proposal),
        onToolCall: (call) => sendEvent('tool', call),
        messages: [
          {
            role: 'system',
            // The role line names the deck's output language rather than 繁體中文: this panel's
            // answers are read by the same person as the tutor's, and a deck set to English got
            // Chinese here even after the tutor was fixed.
            content: `你是${chatLanguage.name}簡報與逐字稿助理。請只輸出 JSON：{"answer":"..."}。`
              + `回答需精簡、可操作，根據頁面文字與逐字稿內容。`
              // 前端用 Markdown＋KaTeX 渲染 answer（和 AI 導師相同），數學式要用 $ 分隔才會排版。
              + 'answer 可用 Markdown（條列、粗體、表格）；數學式一律用 LaTeX：行內用 `$...$`、獨立成行用 `$$...$$`，不要用 `\\(...\\)`、`\\[...\\]` 或純文字描述（JSON 字串中的反斜線記得跳脫）。'
              + `\n${chatLanguage.closing}`,
          },
          {
            role: 'user',
            content: [
              `頁碼：${n}`,
              `頁面文字：${pageText.trim() || '（無）'}`,
              `頁面逐字稿：${pageScript.trim() || '（無）'}`,
              // The numbers a length request is worked out from ("longer" is relative to the current
              // script); propose_script_edit takes target_length in this same unit.
              (() => {
                const language = getRuntimeAiSettings().contentLanguage;
                const current = scriptLengthInUnit(language, pageScript);
                const deckSetting = db.prepare(`SELECT script_max_chars_per_page FROM pdfs WHERE id = ?`).get(id) as
                  | { script_max_chars_per_page: number | null }
                  | undefined;
                const deckTarget = deckSetting?.script_max_chars_per_page ?? config.openaiScriptTargetChars;
                const { target, unit } = scriptLengthFor(language, deckTarget, { min: deckTarget, max: deckTarget });
                return `逐字稿長度：目前約 ${current} ${unit}；簡報預設每頁約 ${target} ${unit}。`
                  + '使用者要求改變長度時，呼叫 propose_script_edit 並設定 target_length（同樣的單位）。';
              })(),
              requestHistory.length > 0
                ? `最近對話：${requestHistory.map((m) => `${m.role}: ${m.content}`).join('\n')}`
                : '最近對話：（無）',
              `使用者問題：${parsedBody.data.question}`,
            ].join('\n\n'),
          },
        ],
      });
      const answer = result.data.answer.trim();
      // Re-read chat_history_json right before writing back, instead of appending onto the
      // `requestHistory` snapshot captured before the (potentially slow) callChatJSON await
      // above. If two requests for the same page run concurrently (e.g. two browser tabs, or a
      // classroom sync session where multiple viewers can each ask their own question), both
      // start from the same pre-await snapshot; without this re-read, whichever request's
      // UPDATE lands last would blindly overwrite the row using its own stale snapshot,
      // silently discarding the other request's question+answer that was already committed by
      // then. Appending onto a freshly read row instead preserves both requests' messages
      // regardless of which LLM call finishes first.
      const latestPageRow = db
        .prepare(`SELECT chat_history_json FROM pages WHERE pdf_id = ? AND page_number = ?`)
        .get(id, n) as { chat_history_json: string | null } | undefined;
      const latestHistory = latestPageRow ? parseChatHistory(latestPageRow.chat_history_json) : requestHistory;
      const nextHistory = [...latestHistory, { role: 'user' as const, content: parsedBody.data.question }, { role: 'assistant' as const, content: answer }].slice(-20);
      db.prepare(`UPDATE pages SET chat_history_json = ?, updated_at = ? WHERE pdf_id = ? AND page_number = ?`).run(
        JSON.stringify(nextHistory),
        nowIso(),
        id,
        n,
      );
      sendEvent('done', { answer, proposals });
      endStream();
      return;
    } catch (err) {
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to chat with page context');
      // A proposal that already exists must not be thrown away because the model's *last* message
      // did not parse. By this point the image has been generated and paid for, and the candidate
      // is on disk; discarding it leaves the user with a long wait, no result and no explanation —
      // which is exactly what was reported. Deliver what was produced and say the wording is
      // missing, rather than losing the work over the sentence that was meant to describe it.
      if (proposals.length > 0) {
        sendEvent('done', { answer: '', proposals });
        endStream();
        return;
      }
      sendEvent('error', { code: 'INTERNAL_ERROR', message: 'Failed to chat with page context' });
      endStream();
      return;
    }
  });

  // AI 導師：針對目前頁面的單次問答，回答中標示引用來源。
  // 需登入（sub !== null）；public 或有效分享連結亦可存取。匿名分享連結禁止。
  app.post('/api/pdfs/:id/pages/:n/ask', async (request, reply) => {
    const parsedParams = PageParamSchema.safeParse(request.params);
    const parsedBody = AskPageBodySchema.safeParse(request.body ?? {});
    if (!parsedParams.success || !parsedBody.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', parsedBody.error?.issues[0]?.message ?? 'Invalid request'));
    }
    const { id, n } = parsedParams.data;
    const sub = sessionSub(request);
    if (!sub) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '請先登入才能使用 AI 導師問答'));
    }
    const pdfRow = getPdfPermissionRow(id);
    if (!pdfRow) return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    if (!canReadPdf(sub, pdfRow, aclCtx(request, id))) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限查閱此簡報'));
    }
    // AI 導師用的是**發問者自己的** API key，不是簡報擁有者的。
    //
    // server.ts 的 resolveAccountIdForRequest 對所有帶 :id 的請求都以簡報 owner_sub 建立帳號
    // 情境——那是為了讓「幫這份簡報做事」的工作（pipeline、regenerate…）不受觸發者身分影響。
    // 但導師問答不是簡報的工作，而是觀看者的即時互動：照 owner 情境跑的話，任何讀得到這份
    // 簡報的人（包含只拿到分享連結的人）問問題，花的都是擁有者的 key 與額度，擁有者既看不到
    // 也擋不掉。所以這裡刻意跳出 owner 情境，改用發問者的帳號：key、每週額度與計費都記在
    // 問問題的人頭上，沒設 key 就在這裡被擋下（前端會跳「請先設定 API key」）。
    //
    // deckAccountId 仍要保留：唯讀工具是拿它比對簡報 owner 來授權讀取的（services/aiTools.ts），
    // 換成發問者會讓工具讀不到這份簡報，導師就查不到跨頁資料。
    const deckAccountId = currentAccountId();
    const askerAccountId = accountIdFromOwnerSub(sub);
    if (runWithAccountId(askerAccountId, () => replyIfLlmDisabled(reply))) return reply;
    const pageRow = db
      .prepare(`SELECT text_path, script_path FROM pages WHERE pdf_id = ? AND page_number = ?`)
      .get(id, n) as { text_path: string | null; script_path: string | null } | undefined;
    if (!pageRow) return reply.code(404).send(errorResponse('PAGE_NOT_FOUND', `Page ${n} not found`));
    const pdfTitleRow = db.prepare(`SELECT title FROM pdfs WHERE id = ?`).get(id) as { title?: string | null } | undefined;
    try {
      // Build a corpus from EVERY page (text + script), so the tutor can answer
      // using the whole presentation, not just the current page.
      const allPages = db
        .prepare(`SELECT page_number, text_path, script_path FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`)
        .all(id) as Array<{ page_number: number; text_path: string | null; script_path: string | null }>;
      const corpusPages: AskCorpusPage[] = [];
      for (const p of allPages) {
        corpusPages.push({
          pageNumber: p.page_number,
          text: p.text_path ? await fs.promises.readFile(safeJoinPdfPath(id, p.text_path), 'utf8').catch(() => '') : '',
          script: p.script_path ? await fs.promises.readFile(safeJoinPdfPath(id, p.script_path), 'utf8').catch(() => '') : '',
        });
      }
      // The student's own page is kept whatever it costs, and the budget is spent outwards from
      // it; joining every page in order and cutting the tail kept the *first* few pages and
      // dropped the one being asked about (services/askCorpus.ts).
      const corpusResult = buildAskCorpus(corpusPages, n, ASK_DECK_CORPUS_MAX_CHARS);
      const corpus = corpusResult.corpus;
      if (corpusResult.omittedPages.length > 0) {
        request.log.info(
          { pdfId: id, pageNumber: n, included: corpusResult.includedPages.length, omitted: corpusResult.omittedPages.length },
          'ask-page: deck corpus trimmed to fit the budget',
        );
      }

      // Also attach the original extracted source text (source.txt) when present,
      // so the tutor can answer from the full document even when an answer only
      // exists in the source and not in any page's slide text or script.
      // 超過預算時不再只取開頭：保留開頭＋與問題／所在頁最相關的段落，其餘由
      // search_source_text／read_source_text 工具查（services/askSourceText.ts）。
      const currentPage = corpusPages.find((p) => p.pageNumber === n);
      const sourceExcerpt = selectSourceExcerpts(
        await fs.promises.readFile(sourceTextPath(id), 'utf8').catch(() => ''),
        parsedBody.data.question,
        `${currentPage?.text ?? ''}\n${currentPage?.script ?? ''}`,
        ASK_SOURCE_TEXT_MAX_CHARS,
      );
      const sourceText = sourceExcerpt.text;
      if (sourceExcerpt.partial) {
        request.log.info(
          { pdfId: id, pageNumber: n, totalChars: sourceExcerpt.totalChars, includedChars: sourceExcerpt.includedChars },
          'ask-page: source text excerpted to fit the budget',
        );
      }

      const history = budgetChatHistory(parsedBody.data.history ?? [], ASK_HISTORY_MAX_CHARS).map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const verbosityInstruction = askVerbosityInstruction(parsedBody.data.verbosity);
      const knowledgeScopeInstruction = askKnowledgeScopeInstruction(parsedBody.data.allowOutsideKnowledge);
      // The tutor answers in the deck's 「輸出語言」, like every other generated text. It used to be
      // hardcoded to Traditional Chinese in the line below, so an English deck answered an English
      // question in Chinese.
      const tutorLanguage = getRuntimeAiSettings().contentLanguage;
      const messages = [
        {
          role: 'system' as const,
          content: `${tutorRoleLine(tutorLanguage)}` + '請直接輸出回答內容（純文字，不要包成 JSON 或程式碼區塊）。你會獲得這份簡報**部分或全部**頁面的頁面文字與逐字稿（每頁以「# 第 N 頁」標示，其中一頁標為「學生目前所在頁」；長簡報會只附上學生所在頁附近的頁面，未附上的頁碼會列在內容之後），以及（若有）這份教材的原始來源全文。缺少的頁面一律自己用 `get_page_text`／`get_page_script`／`get_page_image` 工具讀取，**不可以要求學生貼上頁面內容或截圖**。原始來源全文很長時只會附上部分段落，附上的內容找不到答案時，**必須先用 `search_source_text`（關鍵字搜尋）或 `read_source_text`（依位置閱讀）查原始來源全文**，查過仍沒有才可以說教材沒有提到。請綜合全份內容詳細回答學生問題，必要時可跨頁說明；當答案只出現在原始來源全文、而不在投影片文字或逐字稿時，也要依原始來源全文作答。回答請清楚、有條理。【格式（務必遵守）】請以 Markdown 格式作答，適當使用標題（`##`）、粗體（`**粗體**`）、條列（`-`、`1.`）與表格來組織內容以利閱讀；數學式一律使用 Markdown 可渲染的 LaTeX：行內公式用單一 `$...$` 包住、獨立成行的公式用 `$$...$$` 包住（例如行內 $E=mc^2$、區塊 $$\\int_a^b f(x)\\,dx$$），不要用純文字或圖片描述數學式。【引用規則（務必遵守）】只要你的回答用到「學生目前所在頁」以外其他頁面的資訊，就必須在該處主動以括號標示來源頁碼，例如「（第 3 頁）」或「（第 3 頁逐字稿）」，不可省略；引用原始來源全文時標示「（原始來源）」；引用學生目前所在頁的內容則可不標示頁碼。' + knowledgeScopeInstruction + `\n${verbosityInstruction}\n${tutorLanguageInstruction(tutorLanguage)}`,
        },
        {
          role: 'user' as const,
          content: [
            `簡報標題：${pdfTitleRow?.title?.trim() || '（未命名）'}`,
            `學生目前頁碼：${n}`,
            `以下為整份簡報內容（逐頁的投影片文字與逐字稿）：`,
            '-----------------',
            corpus || '（無可用內容）',
            '-----------------',
            describeCorpusCoverage(corpusResult, allPages.length),
            ...(sourceText
              ? [
                  sourceExcerpt.partial
                    ? `以下為這份教材的原始來源全文的**部分段落**（全文共 ${sourceExcerpt.totalChars} 字，已附開頭與和問題最相關的段落，標有原文字元位置；略去的部分請用 search_source_text 搜尋或 read_source_text 依位置閱讀）：`
                    : '以下為這份教材的原始來源全文（可能包含未寫進投影片或逐字稿的細節）：',
                  '=================',
                  sourceText,
                  '=================',
                ]
              : []),
          ].join('\n'),
        },
        ...history,
        { role: 'user' as const, content: parsedBody.data.question },
      ];

      // 回應改為 SSE（text/event-stream），讓前端能在模型逐字生成時即時顯示：
      // - event: tool  — { name: string, args: object }，模型呼叫唯讀工具查更多簡報資訊時送出（UI 顯示「查看第 N 頁…」）
      // - event: delta — { text: string }，每次收到一段新生成的回答片段
      // - event: done  — { answer: string }，生成完成後經 finalizeTutorAnswer 收尾的最終答案
      // - event: error — { code, message }，發生錯誤時送出，串流隨即結束
      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      // 客戶端斷線後再寫入 response stream 會觸發未處理的 'error' 事件；用 request.raw 'close'
      // 追蹤斷線讓 sendEvent 停止寫入，並在 reply.raw 上掛 error 監聽避免 race 的寫入外拋。
      // 同一個訊號也拿來中止上游 LLM 呼叫本身（見 streamChatText 的 signal 參數）——使用者主動
      // 取消（前端 AbortController）或切頁/關閉分頁都會觸發 HTTP 連線關閉，讓這裡真的停止耗費
      // token/算力，而不只是停止對已斷線連線寫入。
      let clientDisconnected = false;
      const abortController = new AbortController();
      request.raw.on('close', () => {
        clientDisconnected = true;
        abortController.abort();
      });
      reply.raw.on('error', (err) => {
        request.log.warn({ err, pdfId: id, pageNumber: n }, 'ask-page SSE: response stream error (client likely disconnected)');
      });
      const sendEvent = (event: string, data: unknown): void => {
        if (clientDisconnected) return;
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        // Diagnostic: track how the upstream LLM delivers tokens so we can tell whether
        // "no streaming" is the model/gateway buffering the whole answer (deltaCount≈1,
        // spanMs≈0) vs genuine token streaming (deltaCount high, spanMs large). Logged
        // once per request at info level; see the `ask-page stream stats` log.
        const streamStart = Date.now();
        let deltaCount = 0;
        let firstDeltaMs: number | null = null;
        let lastDeltaMs = 0;
        // 在發問者的帳號情境下呼叫：openai.ts 由 currentAccountId() 決定要用誰的 key、
        // 誰的每週額度，以及把這次的花費記給誰。
        const result = await runWithAccountId(askerAccountId, () => streamChatText({
          label: `ask-page ${id}/${n}`,
          maxTokens: 4000,
          temperature: 0.3,
          messages,
          // Let the tutor look up more presentation context on demand (read-only).
          // Read-only, deliberately. This panel is the students' — it is reachable by anyone who
          // can view the deck, including through a share link — and a tool that offers to rewrite
          // the script or redraw the image does not belong somewhere a student might accept it by
          // accident. Editing lives in the page Q&A panel instead (docs/tutor-edit-tools.md §2.1).
          tools: getReadonlyAiTools(),
          toolContext: { accountId: deckAccountId, pdfId: id, currentPage: n },
          // Surface each tool call to the client so the UI can show "查看第 N 頁…".
          onToolCall: (call) => sendEvent('tool', call),
          onDelta: (delta) => {
            deltaCount += 1;
            const elapsed = Date.now() - streamStart;
            if (firstDeltaMs === null) firstDeltaMs = elapsed;
            lastDeltaMs = elapsed;
            sendEvent('delta', { text: delta });
          },
          signal: abortController.signal,
        }));
        request.log.info(
          {
            pdfId: id,
            pageNumber: n,
            deltaCount,
            firstDeltaMs,
            lastDeltaMs,
            spanMs: firstDeltaMs === null ? 0 : lastDeltaMs - firstDeltaMs,
            totalMs: Date.now() - streamStart,
            answerChars: result.text.length,
          },
          'ask-page stream stats',
        );
        // 換行正規化 + 空答保底（見 finalizeTutorAnswer）。
        const answer = finalizeTutorAnswer(result.text, tutorLanguage);
        sendEvent('done', { answer });
      } catch (err) {
        // 使用者主動取消或切頁/關閉分頁：clientDisconnected 為真、sendEvent 已無事可做，
        // 這是預期行為而非錯誤，只記 debug 供除錯、不當成失敗記錄。
        if (clientDisconnected) {
          request.log.debug({ pdfId: id, pageNumber: n }, 'ask-page stream aborted (client disconnected)');
        } else {
          request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to answer page ask question');
          sendEvent('error', errorResponse('INTERNAL_ERROR', 'Failed to answer question').error);
        }
      } finally {
        reply.raw.end();
      }
    } catch (err) {
      // 準備 corpus/來源全文階段（hijack 之前）發生的非預期錯誤：仍以一般 JSON 錯誤回應。
      request.log.error({ err, pdfId: id, pageNumber: n }, 'Failed to prepare page ask question');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to answer question'));
    }
  });
}
