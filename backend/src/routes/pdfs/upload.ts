import { outlineLanguageRule } from '../../services/contentLanguage';
import fs from 'node:fs';
import { canReadPdf, canEditPdf, aclCtx } from './permissions';
import path from 'node:path';
import sharp from 'sharp';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { db } from '../../db';
import { config, OPENAI_TTS_VOICES } from '../../config';
import {
  createPdfDir,
  readMetadata,
  removePdfDir,
  sourcePdfPath,
  writeMetadata,
  writeSourcePdf,
  writeSourceText,
  videoPath,
} from '../../services/storage';
import { getAccountContentLanguage, getRuntimeAiSettings } from '../../services/aiSettings';
import { effectiveTtsProvider } from '../../services/providerAvailability';
import { normalizeContentLanguage } from '../../services/deckContentLanguage';
import { callChatJSON } from '../../services/openai';
import { extractPdfText, extractPdfTextPages, getPdfPageCount } from '../../worker/poppler';
import { buildTextWithPdfPageMarkers } from '../../services/pdfPageMarkers';
import { pageCountConfirmationMessage, pageLimitExceededMessage, slidePdfPageCount, systemQuotaPageCap } from '../../services/pageCap';
import { enqueuePdfProcessing } from '../../worker/pipeline';
import { generateVideo } from '../../worker/steps/generateVideo';
import type { ApiError, PageRow, PdfListItem, PdfMetadata, PdfMetadataPage, PdfRow, PdfStatus } from '../../types';
import { blankPageRowPaths, writeBlankPageAssets } from '../../services/blankPage';
import { rowToListItem, IdParamSchema, StartBodySchema, YoutubeCreateBodySchema, ContentLanguageSchema, nowIso, errorResponse, PDF_ID_SIZE, DEFAULT_PDF_CATEGORY, normalizeNewPdfCategory, isSupportedVoiceByProvider, extractYoutubeVideoId, looksLikePdf, looksLikeUtf8Text, sanitizeUploadFilename, titleFromUploadFilename, buildMetadataFromDb, replyIfLlmDisabled } from './shared';
import { decodeSession, parseCookies } from '../auth';

function ownerSubFromRequest(request: FastifyRequest): string | null {
  const session = decodeSession(parseCookies(request).makeslide_session);
  return session?.sub ?? null;
}

export const MAX_PROMPT_TO_OUTLINE_CHARS = 128 * 1024;

const PromptTextBodySchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(10, 'prompt 至少需要 10 個字')
    .max(MAX_PROMPT_TO_OUTLINE_CHARS, `prompt 不可超過 ${MAX_PROMPT_TO_OUTLINE_CHARS} 字`),
  // Category the client is currently browsing; normalized via normalizeNewPdfCategory.
  category: z.string().optional(),
  content_language: ContentLanguageSchema.optional(),
});

const BlankDeckBodySchema = z.object({
  title: z.string().trim().max(200).optional(),
  // Category the client is currently browsing; normalized via normalizeNewPdfCategory.
  category: z.string().optional(),
  // 空白簡報沒有產生流程，但之後逐頁加內容時會用到；一樣先記下建立當下的語言。
  content_language: ContentLanguageSchema.optional(),
});

const PromptChatBodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z
          .string()
          .trim()
          .min(1, 'message content 至少需要 1 個字')
          .max(MAX_PROMPT_TO_OUTLINE_CHARS, `message content 不可超過 ${MAX_PROMPT_TO_OUTLINE_CHARS} 字`),
      }),
    )
    .min(1)
    .max(20),
});

const PromptChatSchema = z.object({
  assistant_message: z.string().min(1).max(2000),
  outline_text: z.string().min(1).max(12000),
});

const PdfImportModeSchema = z.enum(['slides', 'document']);
const HostModeSchema = z.enum(['solo', 'dual']);

function multipartFieldValue(field: unknown): string | undefined {
  const first = Array.isArray(field) ? field[0] : field;
  if (!first || typeof first !== 'object') return undefined;
  const value = (first as { value?: unknown }).value;
  return typeof value === 'string' ? value : undefined;
}

function shouldDeferTitleToAiForTxtImport(filename: string): boolean {
  const normalized = path.basename(filename).toLowerCase();
  return normalized === 'pasted.txt' || normalized === 'prompt-outline.txt';
}

const PromptTextSchema = z.object({
  title: z.string().min(1).max(120),
  slides: z
    .array(
      z
        .object({
          title: z.string().min(1).max(160),
          bullets: z.array(z.string().min(1).max(300)).min(2).max(6).optional(),
          points: z.array(z.string().min(1).max(300)).min(2).max(6).optional(),
        })
        .transform((slide, ctx) => {
          const bullets = slide.bullets ?? slide.points;
          if (!bullets) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: '每頁投影片必須包含 bullets 陣列',
              path: ['bullets'],
            });
            return z.NEVER;
          }
          return { title: slide.title, bullets };
        }),
    )
    .min(3)
    .max(20),
});

function renderPromptText(data: z.infer<typeof PromptTextSchema>): string {
  return data.slides
    .map((slide, idx) => {
      const lines = [`Slide ${idx + 1}: ${slide.title.trim()}`];
      for (const bullet of slide.bullets) {
        const trimmed = bullet.trim();
        if (trimmed) lines.push(`- ${trimmed}`);
      }
      return lines.join('\n');
    })
    .join('\n\n')
    .trim();
}

async function continuePromptOutlineChat(
  messages: z.infer<typeof PromptChatBodySchema>['messages'],
): Promise<z.infer<typeof PromptChatSchema>> {
  const conversation = messages
    .map((message) => `${message.role === 'user' ? '使用者' : 'AI'}：${message.content}`)
    .join('\n\n');
  const uploadLanguage = getRuntimeAiSettings().contentLanguage;
  const result = await callChatJSON({
    messages: [
      {
        role: 'system',
        content: [
          '你是簡報大綱規劃助理，目標是透過多輪對話協助使用者逐步完成可匯入 TXT 流程的簡報大綱。',
          outlineLanguageRule(uploadLanguage),
          '請根據目前對話產生下一則助理回覆，並同步維護一份完整 outline_text。',
          'assistant_message 應該自然、簡潔，指出目前大綱狀態，必要時只問 1 到 3 個最重要的澄清問題。',
          'outline_text 必須是可直接匯入 TXT 流程的投影片文字，格式使用 Slide 1: 標題，下一行用 - 表示 2 到 6 個重點。',
          '即使資訊不足，也要依目前資訊提供合理草稿；使用者後續回答時再更新 outline_text。',
          '務必輸出 JSON，不要輸出 markdown。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          '以下是目前對話紀錄，請延續對話並更新簡報大綱。',
          '',
          conversation,
          '',
          '請輸出：',
          '{"assistant_message":"給使用者的下一則回覆","outline_text":"完整 TXT 投影片大綱"}',
        ].join('\n'),
      },
    ],
    schema: PromptChatSchema,
    maxTokens: 5000,
    temperature: 0.5,
    label: 'prompt-outline-chat',
  });
  return result.data;
}

async function generateSlideTextFromPrompt(prompt: string): Promise<{ title: string; text: string }> {
  const uploadLanguage = getRuntimeAiSettings().contentLanguage;
  const result = await callChatJSON({
    messages: [
      {
        role: 'system',
        content: [
          '你是簡報內容企劃助理。',
          outlineLanguageRule(uploadLanguage),
          '請根據使用者提示詞產生可匯入 TXT 流程的投影片文字。',
          '務必輸出結構化 JSON，不要輸出 markdown。',
          'JSON 格式必須完全符合：{"title":"簡報標題","slides":[{"title":"頁面標題","bullets":["重點1","重點2"]}]}。',
          '每一頁只能使用 bullets 欄位表示重點，不要使用 points、items、content 或其他欄位名稱。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          '請根據以下需求規劃 3 到 12 頁投影片。',
          '每頁需要清楚 title 與 2 到 6 個 bullets。',
          '內容要足夠完整，讓後續 TXT 上傳流程能產生完整簡報。',
          '請只輸出 JSON 物件，slides 內每個項目都必須包含 title 與 bullets。',
          '',
          '使用者提示詞：',
          prompt,
        ].join('\n'),
      },
    ],
    schema: PromptTextSchema,
    maxTokens: 6400,
    temperature: 0.5,
    label: 'prompt-to-slide-text',
  });
  return {
    title: result.data.title.trim(),
    text: renderPromptText(result.data),
  };
}

export async function registerUploadRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/prompt-chat', async (request, reply) => {
    const parsedBody = PromptChatBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }
    if (replyIfLlmDisabled(reply)) return reply;

    try {
      const result = await continuePromptOutlineChat(parsedBody.data.messages);
      return reply.send(result);
    } catch (err) {
      request.log.error({ err }, 'Failed to continue prompt outline chat');
      return reply
        .code(502)
        .send(errorResponse('LLM_GENERATION_FAILED', err instanceof Error ? err.message : 'Failed to continue prompt outline chat'));
    }
  });

  app.post('/api/prompt-text', async (request, reply) => {
    const parsedBody = PromptTextBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }
    if (replyIfLlmDisabled(reply)) return reply;

    let generated: { title: string; text: string };
    try {
      generated = await generateSlideTextFromPrompt(parsedBody.data.prompt);
    } catch (err) {
      request.log.error({ err }, 'Failed to generate slide text from prompt');
      return reply
        .code(502)
        .send(errorResponse('LLM_GENERATION_FAILED', err instanceof Error ? err.message : 'Failed to generate slide text'));
    }

    if (!generated.text) {
      return reply.code(502).send(errorResponse('LLM_GENERATION_FAILED', 'Generated slide text is empty'));
    }

    const pdfId = nanoid(PDF_ID_SIZE);
    const createdAt = nowIso();
    const title = generated.title || '提示詞生成簡報';
    const filename = `${titleFromUploadFilename(title)}.txt`;
    const status: PdfStatus = 'awaiting_prompt';
    const ownerSub = ownerSubFromRequest(request);
    const category = normalizeNewPdfCategory(parsedBody.data.category);
    const contentLanguage = parsedBody.data.content_language ?? getAccountContentLanguage();

    try {
      createPdfDir(pdfId);
      await writeSourceText(pdfId, generated.text);
      const metadata: PdfMetadata = {
        id: pdfId,
        title,
        original_filename: filename,
        status,
        progress_step: null,
        progress_current: null,
        progress_total: null,
        page_count: null,
        error_message: null,
        user_prompt: null,
        require_script_confirmation: false,
        category,
        owner_sub: ownerSub,
        visibility: 'private',
        tts_voice: null,
        tts_speed: null,
        content_language: contentLanguage,
        script_max_chars_per_page: null,
        image_style_prompt: null,
        created_at: createdAt,
        updated_at: createdAt,
        pages: [] as PdfMetadataPage[],
      };
      await writeMetadata(pdfId, metadata);

      db.prepare(
        `INSERT INTO pdfs (id, title, original_filename, status, page_count,
                            progress_step, error_message, user_prompt, require_script_confirmation,
                            category, owner_sub, visibility,
                            tts_voice, tts_speed, script_max_chars_per_page, image_style_prompt,
                            content_language,
                            created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?)`,
      ).run(pdfId, title, filename, status, category, ownerSub, 'private', contentLanguage, createdAt, createdAt);
    } catch (err) {
      request.log.error({ err, pdfId }, 'Failed to persist prompt generated TXT');
      try {
        await removePdfDir(pdfId);
      } catch {
        // ignore
      }
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to save generated TXT'));
    }

    return reply.code(201).send({
      id: pdfId,
      status,
      title,
      original_filename: filename,
      user_prompt: null,
      require_script_confirmation: false,
      category,
      tts_voice: null,
      tts_speed: null,
      script_max_chars_per_page: null,
      image_style_prompt: null,
      content_language: contentLanguage,
      created_at: createdAt,
    });
  });

  app.post('/api/pdfs', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.isMultipart()) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'Expected multipart/form-data'));
    }

    const file = await request.file();
    if (!file) {
      return reply
        .code(400)
        .send(errorResponse('NO_FILE', 'No file field found in request'));
    }

    const pdfImportModeValue = multipartFieldValue(file.fields.pdf_import_mode);
    const parsedPdfImportMode = PdfImportModeSchema.safeParse(
      typeof pdfImportModeValue === 'string' ? pdfImportModeValue : 'slides',
    );
    if (!parsedPdfImportMode.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'pdf_import_mode 必須是 slides 或 document'));
    }
    const pdfImportMode = parsedPdfImportMode.data;

    const hostModeValue = multipartFieldValue(file.fields.host_mode);
    const parsedHostMode = HostModeSchema.safeParse(
      typeof hostModeValue === 'string' ? hostModeValue : 'solo',
    );
    if (!parsedHostMode.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'host_mode 必須是 solo 或 dual'));
    }
    const hostMode = parsedHostMode.data;

    // The client sends the category it is currently browsing so the new
    // presentation lands there instead of always in the default bucket.
    const category = normalizeNewPdfCategory(multipartFieldValue(file.fields.category));

    // 每份簡報各自的產生語言。上傳畫面會送出當下的系統語言，使用者也可以在那裡先改；
    // 沒送（舊版前端、curl）就記下此刻的帳號設定，讓這份簡報之後不受設定變動影響。
    const contentLanguage =
      normalizeContentLanguage(multipartFieldValue(file.fields.content_language))
      ?? getAccountContentLanguage();

    const filename = sanitizeUploadFilename(file.filename, '.pdf');
    const mimetype = file.mimetype ?? '';
    const hasPdfExt = filename.toLowerCase().endsWith('.pdf');
    const hasPdfMime = mimetype === 'application/pdf';
    const hasTxtExt = filename.toLowerCase().endsWith('.txt');
    const hasTxtMime = mimetype === 'text/plain';
    const isPdf = hasPdfExt || hasPdfMime;
    const isTxt = hasTxtExt || hasTxtMime;
    if (!isPdf && !isTxt) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_MIME', 'File must be a PDF 或 TXT（application/pdf, text/plain）'));
    }

    let buffer: Buffer;
    try {
      buffer = await file.toBuffer();
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e.code === 'FST_REQ_FILE_TOO_LARGE' || e.code === 'FST_FILES_LIMIT') {
        return reply
          .code(413)
          .send(
            errorResponse(
              'FILE_TOO_LARGE',
              `File exceeds maximum size of ${config.maxUploadMb} MB`,
            ),
          );
      }
      request.log.error({ err }, 'Failed to read upload buffer');
      return reply
        .code(500)
        .send(errorResponse('INTERNAL_ERROR', 'Failed to read upload'));
    }

    if (buffer.byteLength > config.maxUploadBytes) {
      return reply
        .code(413)
        .send(
          errorResponse(
            'FILE_TOO_LARGE',
            `File exceeds maximum size of ${config.maxUploadMb} MB`,
          ),
        );
    }

    if (isPdf && !looksLikePdf(buffer)) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_UPLOAD_CONTENT', 'PDF 檔案內容格式不正確'));
    }

    if (isTxt && !looksLikeUtf8Text(buffer)) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_UPLOAD_CONTENT', 'TXT 檔案必須是 UTF-8 文字內容'));
    }

    const pdfId = nanoid(PDF_ID_SIZE);
    const createdAt = nowIso();
    const title = isTxt && shouldDeferTitleToAiForTxtImport(filename)
      ? null
      : titleFromUploadFilename(filename);
    // Do NOT start the pipeline here — wait for the user to submit a
    // style / tone prompt via POST /api/pdfs/:id/start.
    const status: PdfStatus = 'awaiting_prompt';
    const ownerSub = ownerSubFromRequest(request);

    // Physical page count of the uploaded PDF. Returned to the client (but NOT persisted as
    // pdfs.page_count, which the pipeline sets later) purely so the prompt modal can show a
    // pre-generation cost estimate. Stays null for TXT/YouTube, where the slide count is only
    // known once the AI paginates during generation.
    let sourcePageCount: number | null = null;
    try {
      createPdfDir(pdfId);
      let sourceContentText = '';
      if (isPdf) {
        await writeSourcePdf(pdfId, buffer);
        if (pdfImportMode === 'document') {
          // Keep per-page boundaries so source.txt can carry [[PDF_PAGE_N]]
          // markers - the AI pagination step uses them to report which
          // original PDF page(s) each generated slide is derived from, which
          // later lets the pipeline attach the matching extracted figures.
          const pageTexts = (await extractPdfTextPages(sourcePdfPath(pdfId))).map((t) =>
            t.replace(/\0/g, '').trim(),
          );
          sourcePageCount = pageTexts.length;
          sourceContentText = pageTexts.join('\n').trim();
          if (!sourceContentText) {
            throw new Error('PDF 文件模式無法抽取可分頁文字');
          }
          await writeSourceText(pdfId, buildTextWithPdfPageMarkers(pageTexts));
        } else {
          sourcePageCount = await getPdfPageCount(sourcePdfPath(pdfId));
          sourceContentText = await extractPdfText(sourcePdfPath(pdfId));
        }
      } else {
        sourceContentText = buffer.toString('utf8');
        await writeSourceText(pdfId, sourceContentText);
      }
      const metadata: PdfMetadata = {
        id: pdfId,
        title,
        original_filename: filename,
        status,
        progress_step: null,
        progress_current: null,
        progress_total: null,
        page_count: null,
        error_message: null,
        user_prompt: null,
        require_script_confirmation: false,
        category,
        owner_sub: ownerSub,
        visibility: 'private',
        tts_voice: null,
        tts_speed: null,
        content_language: contentLanguage,
        script_max_chars_per_page: null,
        image_style_prompt: null,
        created_at: createdAt,
        updated_at: createdAt,
        pages: [] as PdfMetadataPage[],
      };
      await writeMetadata(pdfId, metadata);

      db.prepare(
        `INSERT INTO pdfs (id, title, original_filename, status, page_count,
                            progress_step, error_message, user_prompt, require_script_confirmation,
                            category, owner_sub, visibility,
                            tts_voice, tts_speed, script_max_chars_per_page, image_style_prompt,
                            host_mode, content_language,
                            created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?)`,
      ).run(pdfId, title, filename, status, category, ownerSub, 'private', hostMode, contentLanguage, createdAt, createdAt);

      db.prepare(
        `INSERT INTO pdf_sources (pdf_id, source_kind, source_name, content_text, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        pdfId,
        isPdf ? 'pdf' : 'txt',
        filename,
        (sourceContentText || '').trim(),
        createdAt,
        createdAt,
      );

    } catch (err) {
      request.log.error({ err, pdfId }, 'Failed to persist uploaded PDF');
      try {
        await removePdfDir(pdfId);
      } catch {
        // ignore
      }
      return reply
        .code(500)
        .send(errorResponse('INTERNAL_ERROR', 'Failed to save upload file'));
    }

    // Pipeline will be kicked off by POST /api/pdfs/:id/start once the
    // user submits a style prompt (the prompt may be empty — that just
    // means "use defaults").
    return reply.code(201).send({
      id: pdfId,
      status,
      title,
      original_filename: filename,
      user_prompt: null,
      require_script_confirmation: false,
      category,
      tts_voice: null,
      tts_speed: null,
      script_max_chars_per_page: null,
      image_style_prompt: null,
      host_mode: hostMode,
      content_language: contentLanguage,
      created_at: createdAt,
      has_source_text: isTxt || pdfImportMode === 'document',
      // Non-binding estimate basis for the prompt modal's cost estimate; null for TXT.
      source_page_count: sourcePageCount,
    });
  });

  /**
   * Create an empty deck: one blank slide, already 'ready', so the user can build it up page
   * by page instead of starting from a PDF/outline. There is nothing to generate, so unlike
   * the other creation endpoints this one never enters the prompt/pipeline flow.
   */
  app.post('/api/pdfs/blank', async (request, reply) => {
    const parsedBody = BlankDeckBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }

    const pdfId = nanoid(PDF_ID_SIZE);
    const createdAt = nowIso();
    const title = parsedBody.data.title?.trim() || '空白簡報';
    const filename = `${titleFromUploadFilename(title)}.blank`;
    const category = normalizeNewPdfCategory(parsedBody.data.category);
    const ownerSub = ownerSubFromRequest(request);
    const pageUid = nanoid(10);
    const status: PdfStatus = 'ready';
    const contentLanguage = parsedBody.data.content_language ?? getAccountContentLanguage();

    try {
      createPdfDir(pdfId);
      await writeBlankPageAssets(pdfId, pageUid);

      const blankPaths = blankPageRowPaths(pageUid);
      db.transaction(() => {
        db.prepare(
          `INSERT INTO pdfs (id, title, original_filename, status, page_count,
                              progress_step, error_message, user_prompt, require_script_confirmation,
                              category, owner_sub, visibility,
                              tts_voice, tts_speed, script_max_chars_per_page, image_style_prompt,
                              host_mode, content_language,
                              created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, NULL, NULL, NULL, 0, ?, ?, ?, NULL, NULL, NULL, NULL, 'solo', ?, ?, ?)`,
        ).run(pdfId, title, filename, status, category, ownerSub, 'private', contentLanguage, createdAt, createdAt);
        db.prepare(
          `INSERT INTO pages (pdf_id, page_number, page_uid, image_path, text_path, script_path,
                              audio_path, audio_duration_seconds, status, error_message, created_at, updated_at)
           VALUES (?, 1, ?, ?, ?, ?, ?, NULL, 'audio_ready', NULL, ?, ?)`,
        ).run(
          pdfId,
          pageUid,
          blankPaths.image_path,
          blankPaths.text_path,
          blankPaths.script_path,
          blankPaths.audio_path,
          createdAt,
          createdAt,
        );
      })();

      const metadata = buildMetadataFromDb(pdfId);
      if (metadata) await writeMetadata(pdfId, metadata);
    } catch (err) {
      request.log.error({ err, pdfId }, 'Failed to create blank deck');
      try {
        await removePdfDir(pdfId);
      } catch {
        // ignore
      }
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to create blank deck'));
    }

    return reply.code(201).send({
      id: pdfId,
      status,
      title,
      original_filename: filename,
      category,
      content_language: contentLanguage,
      page_count: 1,
      created_at: createdAt,
    });
  });

  app.post('/api/youtube', async (request, reply) => {
    const parsedBody = YoutubeCreateBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', parsedBody.error.issues[0]?.message ?? 'Invalid body'));
    }

    const youtubeUrl = parsedBody.data.youtube_url.trim();
    const videoId = extractYoutubeVideoId(youtubeUrl);
    if (!videoId) {
      return reply.code(400).send(errorResponse('INVALID_YOUTUBE_URL', '無法解析 YouTube 影片 ID'));
    }
    // YouTube 匯入建完簡報就直接排進 pipeline（見下方 enqueueYoutubeProcessing），沒有 LLM
    // 的話只會生出一份卡在 failed 的簡報。
    if (replyIfLlmDisabled(reply)) return reply;

    const pdfId = nanoid(PDF_ID_SIZE);
    const createdAt = nowIso();
    const status: PdfStatus = 'uploaded';
    const language = parsedBody.data.language?.trim() || null;
    const hostMode = parsedBody.data.host_mode ?? 'solo';
    const contentLanguage = parsedBody.data.content_language ?? getAccountContentLanguage();
    const ownerSub = ownerSubFromRequest(request);
    const category = normalizeNewPdfCategory(parsedBody.data.category);

    try {
      createPdfDir(pdfId);
      const metadata: PdfMetadata = {
        id: pdfId,
        title: `YouTube ${videoId}`,
        original_filename: youtubeUrl,
        status,
        progress_step: null,
        progress_current: null,
        progress_total: null,
        page_count: null,
        error_message: null,
        category,
        owner_sub: ownerSub,
        visibility: 'private',
        source_type: 'youtube',
        source_url: youtubeUrl,
        source_video_id: videoId,
        source_caption_language: language,
        content_language: contentLanguage,
        pages: [],
        created_at: createdAt,
        updated_at: createdAt,
      };
      await writeMetadata(pdfId, metadata);

      db.prepare(
        `INSERT INTO pdfs (id, title, original_filename, status, page_count,
                            progress_step, error_message, user_prompt, require_script_confirmation,
                            category, owner_sub, visibility,
                            tts_voice, tts_speed, script_max_chars_per_page, image_style_prompt,
                            host_mode, content_language,
                            source_type, source_url, source_video_id, source_caption_language,
                            created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        pdfId,
        `YouTube ${videoId}`,
        youtubeUrl,
        status,
        category,
        ownerSub,
        'private',
        hostMode,
        contentLanguage,
        'youtube',
        youtubeUrl,
        videoId,
        language,
        createdAt,
        createdAt,
      );

      db.prepare(
        `INSERT INTO pdf_sources (pdf_id, source_kind, source_name, content_text, created_at, updated_at)
         VALUES (?, 'youtube_caption', ?, ?, ?, ?)`,
      ).run(
        pdfId,
        `YouTube ${videoId}`,
        '',
        createdAt,
        createdAt,
      );
    } catch (err) {
      request.log.error({ err, pdfId }, 'Failed to create youtube task');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to create youtube task'));
    }

    // YouTube tasks now follow the same prompt-first lifecycle as PDF upload:
    // keep `awaiting_prompt` here and only start pipeline when user submits
    // POST /api/pdfs/:id/start.

    return reply.code(201).send({
      id: pdfId,
      status,
      source_type: 'youtube',
      source_url: youtubeUrl,
      source_video_id: videoId,
      source_caption_language: language,
      host_mode: hostMode,
      content_language: contentLanguage,
      category,
      created_at: createdAt,
    });
  });

  app.post('/api/pdfs/:id/start', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const parsedBody = StartBodySchema.safeParse(request.body ?? {});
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
    const { id } = parsedParams.data;
    const row = db
      .prepare(
        `SELECT id, title, original_filename, status, page_count, progress_step,
                progress_current, progress_total,
                error_message, user_prompt, require_script_confirmation,
                tts_voice, tts_speed, script_max_chars_per_page, image_style_prompt,
                content_language, owner_sub, visibility,
                created_at, updated_at
           FROM pdfs WHERE id = ?`,
      )
      .get(id) as PdfRow | undefined;
    if (!row) {
      return reply
        .code(404)
        .send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(ownerSubFromRequest(request), row)) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限提交此簡報的提示詞'));
    }
    // 整條 pipeline 的每一步（拆文、腳本、標題、描述）都要 LLM；沒有 key 就別讓簡報進到
    // processing 再一路失敗成 failed。TTS 缺 key 不擋——語音階段會自己略過（見 pipeline.ts）。
    if (replyIfLlmDisabled(reply)) return reply;
    if (
      row.status !== 'awaiting_prompt' &&
      row.status !== 'uploaded' &&
      row.status !== 'failed'
    ) {
      return reply.code(409).send(
        errorResponse(
          'INVALID_STATE',
          `PDF ${id} 已經在處理或已完成 (status=${row.status})，無法重新提交提示詞`,
        ),
      );
    }

    // 頁數上限只擋用系統 quota 的帳號，而且在開工前就擋（以前要等轉圖、抽字、標題都跑完才
    // 失敗）；用自己 key 的帳號不擋，但超過時要使用者先確認會產生幾頁。
    const slidePageCount = await slidePdfPageCount(id, row.page_count);
    if (slidePageCount !== null && slidePageCount > config.openaiMaxPages) {
      const cap = systemQuotaPageCap();
      if (cap !== null) {
        return reply.code(400).send(errorResponse('PAGE_LIMIT_EXCEEDED', pageLimitExceededMessage(slidePageCount, cap)));
      }
      if (!parsedBody.data.confirm_page_count) {
        return reply.code(409).send(errorResponse(
          'PAGE_COUNT_CONFIRMATION_REQUIRED',
          pageCountConfirmationMessage(slidePageCount, config.openaiMaxPages),
        ));
      }
    }

    const prompt = parsedBody.data.prompt.trim();
    const tonePrompt = parsedBody.data.tone_prompt?.trim() || '';
    const mergedPrompt = [
      prompt,
      tonePrompt ? `【語氣提示詞】\n${tonePrompt}` : '',
    ]
      .filter((s) => s && s.trim().length > 0)
      .join('\n\n');
    const requireScriptConfirmation = parsedBody.data.require_script_confirmation;
    const requireSplitConfirmation = parsedBody.data.require_split_confirmation;
    const ttsVoice = parsedBody.data.tts_voice?.trim() || null;
    const ttsSpeed = parsedBody.data.tts_speed ?? null;
    const runtimeForTts = getRuntimeAiSettings();
    if (ttsVoice && !isSupportedVoiceByProvider(effectiveTtsProvider(runtimeForTts), ttsVoice)) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', `不支援的 tts_voice for provider=${effectiveTtsProvider(runtimeForTts)}: ${ttsVoice}`));
    }
    const scriptMaxCharsPerPage = parsedBody.data.script_max_chars_per_page ?? null;
    const imageStylePrompt = parsedBody.data.image_style_prompt?.trim() || null;
    // Written before the pipeline is queued below, so the very first script generation
    // already uses the chosen format rather than the upload-time default.
    const hostMode = parsedBody.data.host_mode ?? null;
    // 產生語言同樣得在排進佇列之前寫好——pipeline 會在起點讀這個欄位建立語言情境。
    // 省略時保留簡報既有的值（上傳當下記下的系統語言）。
    const contentLanguage = parsedBody.data.content_language ?? null;
    const updatedAt = nowIso();
    db.prepare(
      `UPDATE pdfs
         SET user_prompt = ?,
             status = 'uploaded',
             require_script_confirmation = ?,
             require_split_confirmation = ?,
             tts_voice = ?,
             tts_speed = ?,
             script_max_chars_per_page = ?,
             image_style_prompt = ?,
             host_mode = COALESCE(?, host_mode),
             content_language = COALESCE(?, content_language),
             error_message = NULL,
             updated_at = ?
       WHERE id = ?`,
    ).run(
      mergedPrompt.length > 0 ? mergedPrompt : null,
      requireScriptConfirmation ? 1 : 0,
      requireSplitConfirmation ? 1 : 0,
      ttsVoice,
      ttsSpeed,
      scriptMaxCharsPerPage,
      imageStylePrompt,
      hostMode,
      contentLanguage,
      updatedAt,
      id,
    );

    // Keep metadata.json in sync so the on-disk snapshot reflects the
    // submitted prompt (and the pipeline will persist further updates).
    try {
      const meta = await readMetadata(id);
      if (meta) {
        meta.user_prompt = mergedPrompt.length > 0 ? mergedPrompt : null;
        meta.require_script_confirmation = requireScriptConfirmation;
        meta.require_split_confirmation = requireSplitConfirmation;
        meta.tts_voice = ttsVoice;
        meta.tts_speed = ttsSpeed;
        meta.script_max_chars_per_page = scriptMaxCharsPerPage;
        meta.image_style_prompt = imageStylePrompt;
        if (contentLanguage) meta.content_language = contentLanguage;
        meta.status = 'uploaded';
        meta.updated_at = updatedAt;
        meta.error_message = null;
        await writeMetadata(id, meta);
      }
    } catch (err) {
      request.log.warn(
        { err, pdfId: id },
        'Failed to sync user_prompt into metadata.json (non-fatal)',
      );
    }

    enqueuePdfProcessing(id);

    return reply.code(202).send({
      id,
      status: 'uploaded' as PdfStatus,
      user_prompt: mergedPrompt.length > 0 ? mergedPrompt : null,
      require_script_confirmation: requireScriptConfirmation,
      require_split_confirmation: requireSplitConfirmation,
      tts_voice: ttsVoice,
      tts_speed: ttsSpeed,
      script_max_chars_per_page: scriptMaxCharsPerPage,
      image_style_prompt: imageStylePrompt,
      content_language: contentLanguage ?? normalizeContentLanguage(row.content_language),
      updated_at: updatedAt,
    });
  });

  app.post('/api/pdfs/:id/confirm-script', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const { id } = parsedParams.data;
    const row = db
      .prepare(
        `SELECT id, title, original_filename, status, page_count, progress_step,
                progress_current, progress_total,
                error_message, user_prompt, require_script_confirmation, owner_sub, visibility, created_at, updated_at
           FROM pdfs WHERE id = ?`,
      )
      .get(id) as PdfRow | undefined;
    if (!row) {
      return reply
        .code(404)
        .send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(ownerSubFromRequest(request), row)) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限確認此簡報的逐字稿'));
    }
    if (row.status !== 'awaiting_script_confirmation') {
      return reply
        .code(409)
        .send(errorResponse('INVALID_STATE', `PDF ${id} not awaiting confirmation`));
    }

    const updatedAt = nowIso();
    db.prepare(
      `UPDATE pdfs
          SET status = 'uploaded',
              error_message = NULL,
              updated_at = ?
        WHERE id = ?`,
    ).run(updatedAt, id);

    try {
      const meta = await readMetadata(id);
      if (meta) {
        meta.status = 'uploaded';
        meta.updated_at = updatedAt;
        meta.error_message = null;
        await writeMetadata(id, meta);
      }
    } catch {
      // non-fatal
    }

    enqueuePdfProcessing(id);
    return reply.code(202).send({
      id,
      status: 'uploaded' as PdfStatus,
      user_prompt: row.user_prompt,
      require_script_confirmation: row.require_script_confirmation === 1,
      updated_at: updatedAt,
    });
  });

  app.post('/api/pdfs/:id/retry', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const { id } = parsedParams.data;
    const row = db
      .prepare(
        `SELECT id, title, original_filename, status, page_count, progress_step,
                progress_current, progress_total,
                error_message, user_prompt, require_script_confirmation,
                category, tts_voice, tts_speed, script_max_chars_per_page, owner_sub, visibility,
                created_at, updated_at
           FROM pdfs WHERE id = ?`,
      )
      .get(id) as PdfRow | undefined;
    if (!row) {
      return reply
        .code(404)
        .send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(ownerSubFromRequest(request), row)) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限重試此簡報'));
    }
    if (replyIfLlmDisabled(reply)) return reply;
    if (row.status !== 'failed') {
      return reply
        .code(409)
        .send(errorResponse('INVALID_STATE', `PDF ${id} is not failed`));
    }

    // NOTE: progress_step is intentionally preserved (not reset to NULL).
    // The pipeline (`runPipeline` in worker/pipeline.ts) uses progress_step
    // to decide which stages can be skipped on resume (e.g. 'script_ready'
    // means rendering + text extraction + script generation already
    // succeeded). Clearing it here used to force every retry back to step 1
    // (render_pages), which re-renders all page images with brand-new
    // page_uid values via nanoid() — silently orphaning the already-generated
    // script/audio files (idempotent-skip lookups key off page_uid) and
    // forcing a full, costly LLM re-generation of every page's script even
    // when the failure was an unrelated, late-stage TTS error. Only
    // progress_current/progress_total (the displayed counters) are reset;
    // they get repopulated as soon as the pipeline resumes.
    const updatedAt = nowIso();
    db.prepare(
      `UPDATE pdfs
          SET status = 'uploaded',
              error_message = NULL,
              progress_current = NULL,
              progress_total = NULL,
              updated_at = ?
        WHERE id = ?`,
    ).run(updatedAt, id);

    try {
      const meta = await readMetadata(id);
      if (meta) {
        meta.status = 'uploaded';
        meta.error_message = null;
        meta.progress_current = null;
        meta.progress_total = null;
        meta.updated_at = updatedAt;
        await writeMetadata(id, meta);
      }
    } catch {
      // non-fatal
    }

    enqueuePdfProcessing(id);
    return reply.code(202).send({
      id,
      status: 'uploaded' as PdfStatus,
      updated_at: updatedAt,
    });
  });

  app.post('/api/pdfs/:id/generate-video', async (request, reply) => {
    const parsedParams = IdParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(400).send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }
    const { id } = parsedParams.data;
    const pdfRow = db
      .prepare(
        `SELECT id, title, original_filename, status, page_count, progress_step,
                progress_current, progress_total,
                error_message, user_prompt, require_script_confirmation,
                tts_voice, tts_speed, script_max_chars_per_page, owner_sub, visibility,
                created_at, updated_at
           FROM pdfs WHERE id = ?`,
      )
      .get(id) as PdfRow | undefined;
    if (!pdfRow) {
      return reply.code(404).send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    if (!canEditPdf(ownerSubFromRequest(request), pdfRow)) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限為此簡報產生影片'));
    }
    if (!pdfRow.page_count || pdfRow.page_count <= 0) {
      return reply.code(400).send(errorResponse('INVALID_STATE', 'PDF page_count is not ready'));
    }
    // A concurrent /generate-video request for this same pdf is already running. Refuse to
    // start a second one here, before touching progress_step/progress_current/progress_total at
    // all — without this check, this second request would immediately overwrite those columns
    // with its own (possibly different) page count, visibly corrupting the in-progress request's
    // progress display, and its ffmpeg process would race the first one's ffmpeg process to write
    // the exact same output video file path (verified with real ffmpeg binaries to be able to
    // produce a genuinely corrupted, undecodable video file, not just "last writer wins").
    if (pdfRow.progress_step === 'rendering_video') {
      return reply
        .code(409)
        .send(errorResponse('INVALID_STATE', 'Video generation is already running for this PDF'));
    }

    const pageRows = db
      .prepare(
        `SELECT pdf_id, page_number, image_path, text_path, script_path,
                audio_path, audio_duration_seconds, status, error_message,
                created_at, updated_at
           FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`,
      )
      .all(id) as PageRow[];

    const pageNumbers = pageRows
      .filter((p) => !!p.image_path && !!p.audio_path)
      .map((p) => p.page_number);
    if (pageNumbers.length === 0) {
      return reply
        .code(400)
        .send(errorResponse('NO_AUDIO_PAGES', 'No pages with both image and audio available'));
    }

    try {
      const startedAt = nowIso();
      db.prepare(
        `UPDATE pdfs
            SET progress_step = ?,
                progress_current = ?,
                progress_total = ?,
                error_message = NULL,
                updated_at = ?
          WHERE id = ?`,
      ).run('rendering_video', 0, pageNumbers.length, startedAt, id);
      const result = await generateVideo({
        pdfId: id,
        pageCount: pdfRow.page_count,
        pageNumbers,
        onProgress: (current, total) => {
          db.prepare(
            `UPDATE pdfs
                SET progress_step = ?,
                    progress_current = ?,
                    progress_total = ?,
                    updated_at = ?
              WHERE id = ?`,
          ).run('rendering_video', current, total, nowIso(), id);
        },
      });
      const relVideo = path.relative(path.join(config.storageRoot, id), result.outputPath);
      const updatedAt = nowIso();
      db.prepare(
        `UPDATE pdfs
            SET progress_step = NULL,
                progress_current = NULL,
                progress_total = NULL,
                updated_at = ?
          WHERE id = ?`,
      ).run(updatedAt, id);

      try {
        const meta = await readMetadata(id);
        if (meta) {
          meta.video = relVideo;
          meta.updated_at = updatedAt;
          await writeMetadata(id, meta);
        }
      } catch (err) {
        request.log.warn({ err, pdfId: id }, 'Failed to sync metadata after generate-video');
      }

      return reply.code(200).send({
        id,
        video_url: `api/pdfs/${id}/video`,
        updated_at: updatedAt,
      });
    } catch (err) {
      // Narrow race window: another request for the same pdf could have slipped past the
      // progress_step check above and already taken the in-worker lock by the time this request
      // reached generateVideo(). In that case the failure belongs entirely to THIS request, not
      // to the one that's actually running — clearing progress_step/_current/_total here would
      // wipe out the legitimately in-progress request's progress display. Leave the DB row alone
      // and just report the conflict.
      const code = err instanceof Error ? (err as Error & { code?: string }).code : undefined;
      if (code === 'VIDEO_GENERATION_ALREADY_RUNNING') {
        return reply
          .code(409)
          .send(errorResponse('INVALID_STATE', 'Video generation is already running for this PDF'));
      }
      db.prepare(
        `UPDATE pdfs
            SET progress_step = NULL,
                progress_current = NULL,
                progress_total = NULL,
                updated_at = ?
          WHERE id = ?`,
      ).run(nowIso(), id);
      request.log.error({ err, pdfId: id }, 'Failed to generate video');
      return reply.code(500).send(errorResponse('INTERNAL_ERROR', 'Failed to generate video'));
    }
  });

  app.post('/api/pdfs/:id/duplicate', async (request, reply) => {
    const parsed = IdParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply
        .code(400)
        .send(errorResponse('INVALID_REQUEST', 'Invalid id parameter'));
    }

    const { id } = parsed.data;
    const source = db
      .prepare(
        `SELECT id, title, original_filename, status, page_count, progress_step,
                progress_current, progress_total,
                error_message, user_prompt, require_script_confirmation,
                tts_voice, tts_speaker1_voice, tts_speaker2_voice,
                tts_speed, content_language, script_max_chars_per_page, owner_sub, visibility,
                source_type, created_at, updated_at
           FROM pdfs WHERE id = ?`,
      )
      .get(id) as PdfRow | undefined;
    if (!source) {
      return reply
        .code(404)
        .send(errorResponse('PDF_NOT_FOUND', `PDF ${id} not found`));
    }
    const ownerSub = ownerSubFromRequest(request);
    const acl = aclCtx(request, id);
    // Copying only makes a private copy, so read access is enough — but it must honour ACL / share
    // grants, not just owner/public visibility (previously omitted, so a read-only-shared private
    // deck 403'd here).
    if (!canReadPdf(ownerSub, source, acl)) {
      return reply.code(403).send(errorResponse('FORBIDDEN', '無權限複製此簡報'));
    }
    // Controlled resources (quiz sets, polls) are only carried into the copy when the requester has
    // edit rights on the source; a read-only copier gets the slides without them.
    const canCopyControlled = canEditPdf(ownerSub, source, acl);

    const newId = nanoid(PDF_ID_SIZE);
    const now = nowIso();
    const newTitle = `${source.title ?? source.original_filename ?? source.id}（副本）`;

    try {
      const srcDir = path.join(config.storageRoot, id);
      const dstDir = path.join(config.storageRoot, newId);
      await fs.promises.cp(srcDir, dstDir, { recursive: true });

      // Never carry students' controlled proctoring data into a copy: the camera recordings and
      // photographed essay answers belong to the original quiz sessions, not to a fresh deck.
      // (`force` so a deck without these subdirs is a no-op.)
      await fs.promises.rm(path.join(dstDir, 'quiz-recordings'), { recursive: true, force: true });
      await fs.promises.rm(path.join(dstDir, 'quiz-essay'), { recursive: true, force: true });

      // Fall back to synthesising metadata from the DB when the source has no metadata.json — some
      // creation paths (collection / "review" decks) only write DB rows + page files, and older
      // duplicate hard-failed on them with "metadata not found".
      const metadata = (await readMetadata(id)) ?? buildMetadataFromDb(id);
      if (!metadata) {
        throw new Error('metadata not found');
      }
      await writeMetadata(newId, {
        ...metadata,
        id: newId,
        title: newTitle,
        original_filename: metadata.original_filename,
        status: metadata.status,
        progress_step: metadata.progress_step,
        progress_current: metadata.progress_current,
        progress_total: metadata.progress_total,
        page_count: metadata.page_count,
        error_message: metadata.error_message,
        category: metadata.category?.trim() || source.category?.trim() || DEFAULT_PDF_CATEGORY,
        pages: metadata.pages,
        owner_sub: ownerSub,
        visibility: 'private',
        created_at: now,
        updated_at: now,
      });

      db.prepare(
        `INSERT INTO pdfs (id, title, original_filename, status, page_count,
                            progress_step, progress_current, progress_total,
                            error_message, user_prompt, require_script_confirmation,
                            category, owner_sub, visibility,
                            tts_voice, tts_speaker1_voice, tts_speaker2_voice,
                            tts_speed, content_language, script_max_chars_per_page,
                            source_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        newId,
        newTitle,
        source.original_filename,
        source.status,
        source.page_count,
        source.progress_step,
        source.progress_current,
        source.progress_total,
        source.error_message,
        source.user_prompt,
        source.require_script_confirmation,
        source.category?.trim() || DEFAULT_PDF_CATEGORY,
        ownerSub,
        'private',
        source.tts_voice,
        source.tts_speaker1_voice ?? null,
        source.tts_speaker2_voice ?? null,
        source.tts_speed,
        // 副本沿用原簡報的產生語言，而不是複製當下的帳號設定——複製出來的簡報要跟
        // 原本那一份長得一樣。
        source.content_language ?? null,
        source.script_max_chars_per_page,
        // Preserve the deck kind so a duplicated collection stays a collection (its pages keep
        // link_pdf_id below, so cross-deck quiz generation still works on the copy).
        source.source_type ?? 'pdf',
        now,
        now,
      );

      const pages = db
        .prepare(
          // Every column a page's *content* lives in. A column missing here is content the copy
          // silently loses: `elements_path` was, so a page whose text was added as an element layer
          // came out with the text baked flat into its picture — at the composite's size, not the
          // size on screen. `pages_duplicate_columns.test.ts` fails when a new column is neither
          // listed here nor declared as deliberately dropped.
          `SELECT pdf_id, page_number, page_uid, image_path, text_path, script_path,
                  audio_path, audio_duration_seconds, status, error_message,
                  render_type, animation_spec_path, notebook_path, react_slide_path, elements_path,
                  link_pdf_id, page_prompt, page_notes,
                  created_at, updated_at
             FROM pages WHERE pdf_id = ? ORDER BY page_number ASC`,
        )
        .all(id) as PageRow[];
      const insertPage = db.prepare(
        `INSERT INTO pages (pdf_id, page_number, page_uid, image_path, text_path, script_path,
                            audio_path, audio_duration_seconds, status, error_message,
                            render_type, animation_spec_path, notebook_path, react_slide_path, elements_path,
                            link_pdf_id, page_prompt, page_notes,
                            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of pages) {
        insertPage.run(
          newId,
          p.page_number,
          p.page_uid,
          p.image_path,
          p.text_path,
          p.script_path,
          p.audio_path,
          p.audio_duration_seconds,
          p.status,
          p.error_message,
          p.render_type ?? 'static-image',
          p.animation_spec_path ?? null,
          p.notebook_path ?? null,
          p.react_slide_path ?? null,
          p.elements_path ?? null,
          p.link_pdf_id ?? null,
          p.page_prompt ?? null,
          p.page_notes ?? null,
          now,
          now,
        );
      }

      // Controlled resources: copy quiz-set and poll *definitions* only when the requester can edit
      // the source. Student-generated data (attempts, votes, recordings, essay answers) is never
      // copied — a duplicate starts a fresh deck. A read-only copier gets neither definitions.
      if (canCopyControlled) {
        const quizSets = db
          .prepare(
            `SELECT title, prompt, questions_json, time_limit_seconds, exam_duration_minutes, shuffle_questions, is_public, require_access_code, record_camera, strict_proctor
               FROM quiz_sets WHERE pdf_id = ? ORDER BY id ASC`,
          )
          .all(id) as Array<{
            title: string; prompt: string; questions_json: string;
            time_limit_seconds: number; exam_duration_minutes: number; shuffle_questions: number; is_public: number; require_access_code: number; record_camera: number; strict_proctor: number;
          }>;
        const insertQuiz = db.prepare(
          `INSERT INTO quiz_sets (pdf_id, title, prompt, questions_json, time_limit_seconds, exam_duration_minutes,
                                  shuffle_questions, is_public, require_access_code, record_camera, strict_proctor, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const q of quizSets) {
          insertQuiz.run(newId, q.title, q.prompt, q.questions_json, q.time_limit_seconds, q.exam_duration_minutes, q.shuffle_questions, q.is_public, q.require_access_code, q.record_camera, q.strict_proctor, now, now);
        }

        const polls = db
          .prepare(
            `SELECT page_number, question, options_json, is_active, show_results
               FROM page_polls WHERE pdf_id = ? ORDER BY id ASC`,
          )
          .all(id) as Array<{ page_number: number; question: string; options_json: string; is_active: number; show_results: number }>;
        const insertPoll = db.prepare(
          `INSERT INTO page_polls (pdf_id, page_number, question, options_json, is_active, show_results, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const poll of polls) {
          insertPoll.run(newId, poll.page_number, poll.question, poll.options_json, poll.is_active, poll.show_results, now, now);
        }
      }
    } catch (err) {
      request.log.error({ err, from: id, to: newId }, 'Failed to duplicate pdf');
      try {
        await removePdfDir(newId);
      } catch {
        // ignore
      }
      db.prepare(`DELETE FROM pages WHERE pdf_id = ?`).run(newId);
      db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(newId);
      return reply
        .code(500)
        .send(errorResponse('INTERNAL_ERROR', 'Failed to duplicate pdf'));
    }

    const row = db
      .prepare(
        `SELECT id, title, original_filename, status, page_count, progress_step,
                progress_current, progress_total,
                error_message, user_prompt, require_script_confirmation,
                category, owner_sub, visibility,
                tts_voice, tts_speed, script_max_chars_per_page,
                created_at, updated_at
           FROM pdfs WHERE id = ?`,
      )
      .get(newId) as PdfRow;
    return reply.code(201).send(rowToListItem(row));
  });

}
