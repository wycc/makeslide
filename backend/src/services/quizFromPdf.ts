import { nanoid } from 'nanoid';
import sharp from 'sharp';
import { z } from 'zod';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { callChatJSON } from './openai';
import { QUIZ_MARKDOWN_PROMPT } from './quizPromptFormat';
import { extractPdfTextPages, renderPdfPages } from '../worker/poppler';

/**
 * 從老師上傳的試卷 PDF 建立測驗題目（使用者需求，2026-11-16）：把 PDF 依原卷順序分題，
 * 逐題判斷單選／多選／問答，附加到測驗編輯器裡。每頁同時給文字層與頁面圖片——
 * 掃描的試卷沒有文字層，公式與附圖的文字層也常是亂碼，只靠文字分題會漏題或拆錯。
 */

export const QUIZ_PDF_MAX_PAGES = 20;
export const QUIZ_PDF_MAX_BYTES = 20 * 1024 * 1024;
/** 與 quizzes.ts 的 QuizQuestionsSchema 上限一致：一份測驗最多 50 題。 */
export const QUIZ_PDF_MAX_QUESTIONS = 50;

const RENDER_DPI = 100;
const IMAGE_MAX_WIDTH = 1400;

// 長度上限照 quizzes.ts 的 QuizQuestionSchema；超過的在 normalize 時截斷，不讓整批驗證失敗。
const LIMITS = { question: 1000, option: 300, explanation: 1200, reference: 4000, options: 8 } as const;

const ImportedOptionSchema = z.union([
  z.string(),
  z.object({ text: z.string() }).transform((o) => o.text),
]);

const ImportedQuestionSchema = z.object({
  number: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined ? '' : String(v).trim())),
  type: z.string().trim().toLowerCase().optional().default('single'),
  question: z.string().trim().min(1),
  options: z.array(ImportedOptionSchema).optional().default([]),
  answer_indices: z.array(z.number().int()).optional().default([]),
  answer_source: z.string().trim().toLowerCase().optional().default('ai'),
  explanation: z.string().optional().default(''),
  reference_answer: z.string().optional().default(''),
  score: z.number().nullable().optional(),
});
export type ImportedQuestion = z.infer<typeof ImportedQuestionSchema>;

export const QuizFromPdfResponseSchema = z.object({
  title: z.string().trim().optional().default(''),
  questions: z.array(ImportedQuestionSchema).max(200),
});

export interface QuizFromPdfQuestion {
  id: string;
  type: 'single' | 'multiple' | 'essay';
  question: string;
  options: Array<{ text: string }>;
  answer_indices: number[];
  reference_answer: string;
  explanation: string;
  score: number | null;
  page_number: null;
}

export interface QuizFromPdfResult {
  title: string;
  questions: QuizFromPdfQuestion[];
  /** 試卷沒附答案、由 AI 自行作答的題目 id——老師要逐題確認。 */
  ai_answered_ids: string[];
  /** PDF 裡的題目多於 QUIZ_PDF_MAX_QUESTIONS，後面的沒有匯入。 */
  truncated: boolean;
  page_count: number;
}

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// 模型常把原卷的選項代號一起抄進來（「(A) 3」「B. 5」「Ｃ、7」），編輯器會再加一次字母。
// 數字代號後面接句點時要有空白才算代號，否則「1.5」會被吃成「5」。
const OPTION_LABEL_PREFIX = /^\s*(?:[(（]\s*[A-Ha-hＡ-Ｈ1-8]\s*[)）]|[A-Ha-hＡ-Ｈ]\s*[.、．:：)）]|[1-8]\s*(?:[、)）]|[.．:：](?=\s)))\s*/;

export function stripOptionLabel(text: string): string {
  return text.replace(OPTION_LABEL_PREFIX, '').trim();
}

/**
 * 把模型的輸出整理成編輯器能直接用的題目。規則：
 * - 有 2 個以上選項才是選擇題；不到 2 個（填充、計算、申論）一律當問答題。
 * - 單選題標了多個正解就改成多選題；選擇題沒有正解時預設第一個，並列入 ai_answered_ids 讓老師確認。
 * - 選項保留原卷順序，不像 AI 出題那樣打亂——老師對照的是紙本試卷上的 (A)(B)(C)(D)。
 * - 配分照原卷回傳、不做任何換算：要不要換算成 100 分由老師在編輯器選（前端
 *   applyImportedScoreMode）。每題都有分數時測驗滿分就是加總，可以超過 100（quizFullMark）。
 */
export function normalizeImportedQuestions(raw: ImportedQuestion[]): Omit<QuizFromPdfResult, 'page_count' | 'title'> {
  const truncated = raw.length > QUIZ_PDF_MAX_QUESTIONS;
  const kept = raw.slice(0, QUIZ_PDF_MAX_QUESTIONS);
  const aiAnswered: string[] = [];
  const batch = nanoid(6);
  const questions = kept.map((q, idx): QuizFromPdfQuestion => {
    const id = `pdf-${batch}-${idx + 1}`;
    const options = q.options
      .map((o) => clip(stripOptionLabel(o), LIMITS.option))
      .filter((o) => o.length > 0)
      .slice(0, LIMITS.options)
      .map((text) => ({ text }));
    const declaredEssay = q.type === 'essay';
    const isChoice = !declaredEssay && options.length >= 2;
    const base = {
      id,
      question: clip(q.question, LIMITS.question),
      explanation: clip(q.explanation, LIMITS.explanation),
      score: typeof q.score === 'number' && Number.isFinite(q.score) && q.score > 0 ? q.score : null,
      page_number: null,
    };
    if (!isChoice) {
      if (q.answer_source !== 'key') aiAnswered.push(id);
      return { ...base, type: 'essay', options: [], answer_indices: [], reference_answer: clip(q.reference_answer, LIMITS.reference) };
    }
    const answers = Array.from(new Set(q.answer_indices.filter((a) => a >= 0 && a < options.length))).sort((a, b) => a - b);
    if (answers.length === 0 || q.answer_source !== 'key') aiAnswered.push(id);
    const type: 'single' | 'multiple' = answers.length > 1 || q.type === 'multiple' ? 'multiple' : 'single';
    return {
      ...base,
      type,
      options,
      answer_indices: answers.length === 0 ? [0] : type === 'single' ? [answers[0]!] : answers,
      reference_answer: '',
    };
  });
  return { questions, ai_answered_ids: aiAnswered, truncated };
}

const QUESTION_TEMPLATE =
  '{"number":"原卷題號","type":"single、multiple 或 essay","question":"題目本文","options":["選項","選項"],' +
  '"answer_indices":[0],"answer_source":"key 或 ai","explanation":"解析","reference_answer":"問答題的參考答案／評分要點","score":4}';

export function buildQuizFromPdfMessages(input: {
  fileName: string;
  pageTexts: string[];
  pageImages: string[];
  languageName: string;
  instruction: string;
}): ChatCompletionMessageParam[] {
  const system =
    `你是${input.languageName}教學測驗助理。老師上傳了一份試卷 PDF，請把它「依原卷順序逐題」轉成測驗題目，不要自己出新題、不要漏題、不要合併或拆開題目。` +
    '請只輸出 JSON，格式為 {"title":"試卷名稱","questions":[...]}，每一題的欄位固定為：' +
    `${QUESTION_TEMPLATE}。` +
    '判斷題型：只有一個正確選項的選擇題（含是非題，選項寫成「○」「×」或「是」「否」）為 single；' +
    '可複選、標明「多選」「複選」或答案有兩個以上的選擇題為 multiple；' +
    '填充、簡答、計算、證明、申論等沒有選項的題目為 essay（學生於紙上作答後拍照上傳），options 與 answer_indices 為空陣列。' +
    '題型要一併參考試卷的作答說明：例如卷首寫「除了標單選的外都是多選題」，那麼沒標「單選」的選擇題一律為 multiple，即使只有一個正確答案。' +
    // 使用者要求（2026-11-16）：問答題的小題不要拆開——學生一題拍一次照，老師也是一題一題改。
    '問答題底下有 (a)(b) 等小題時，整題保留成「一題」，不要拆開：question 放大題的敘述與所有小題（每個小題另起一行，保留 (a)(b) 標號），' +
    'score 是各小題配分的加總，reference_answer 依小題分段寫出參考答案與各小題配分。' +
    'question 只放題目本文，不要含題號與配分；options 只放選項文字，不要含 (A)、B. 之類的代號，順序照原卷。' +
    '題組（多題共用一段文章、圖表或情境）：把共用內容精簡後放在每一小題題目的開頭。' +
    '題目需要看圖才能作答時，盡量用文字描述圖的關鍵資訊，並在題目最後加註「（附圖見原試卷第 N 頁）」。' +
    '答案：試卷有附答案、解答或答案卷時照它填，answer_source 為 "key"；沒有時請你自行解題作答，answer_source 為 "ai"。' +
    'answer_indices 是 0-based 正確選項索引。問答題請在 reference_answer 寫參考答案或評分要點。' +
    'explanation 寫簡短解析（試卷有詳解就照詳解精簡）。score 是原卷標示的該題配分；某題漏標但同類題目（例如同一部分的選擇題）都是同樣配分時，沿用那個配分；整份試卷都沒標配分才省略。' +
    '試卷封面、作答說明、學號姓名欄與答案填寫格都不是題目，不要輸出。' +
    `\n${QUIZ_MARKDOWN_PROMPT}`;
  const textBlock = input.pageTexts
    .map((text, i) => `--- 第 ${i + 1} 頁文字層 ---\n${text.trim() || '（此頁沒有文字層，請看頁面圖片）'}`)
    .join('\n\n');
  const userText = [
    `檔名：${input.fileName}`,
    ...(input.instruction ? [`老師補充說明：${input.instruction}`] : []),
    `共 ${input.pageTexts.length} 頁。以下是每頁的文字層（可能缺字或公式錯亂，以頁面圖片為準），之後依序附上每一頁的圖片。`,
    textBlock,
  ].join('\n\n');
  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: [
        { type: 'text', text: userText },
        ...input.pageImages.flatMap((url, i) => [
          { type: 'text' as const, text: `第 ${i + 1} 頁圖片：` },
          { type: 'image_url' as const, image_url: { url, detail: 'high' as const } },
        ]),
      ],
    },
  ];
}

export class QuizPdfError extends Error {
  constructor(public readonly code: 'TOO_MANY_PAGES' | 'EMPTY_PDF' | 'NO_QUESTIONS', message: string) {
    super(message);
  }
}

/** 頁面轉成縮小過的 JPEG data URL，送給模型看。 */
async function pageImageDataUrls(pdfPath: string): Promise<string[]> {
  const { pages } = await renderPdfPages(pdfPath, RENDER_DPI);
  return Promise.all(
    pages.map(async (png) => {
      const jpg = await sharp(png).resize({ width: IMAGE_MAX_WIDTH, withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
      return `data:image/jpeg;base64,${jpg.toString('base64')}`;
    }),
  );
}

export async function extractQuizFromPdf(input: {
  pdfPath: string;
  fileName: string;
  languageName: string;
  instruction?: string;
  label: string;
}): Promise<QuizFromPdfResult> {
  const pageTexts = await extractPdfTextPages(input.pdfPath);
  if (pageTexts.length === 0) throw new QuizPdfError('EMPTY_PDF', 'PDF 沒有任何頁面');
  if (pageTexts.length > QUIZ_PDF_MAX_PAGES) {
    throw new QuizPdfError('TOO_MANY_PAGES', `試卷 PDF 最多 ${QUIZ_PDF_MAX_PAGES} 頁（這份有 ${pageTexts.length} 頁），請分批匯入`);
  }
  const pageImages = await pageImageDataUrls(input.pdfPath);
  const result = await callChatJSON({
    label: input.label,
    messages: buildQuizFromPdfMessages({
      fileName: input.fileName,
      pageTexts,
      pageImages,
      languageName: input.languageName,
      instruction: input.instruction?.trim() ?? '',
    }),
    schema: QuizFromPdfResponseSchema,
    maxTokens: 16000,
    temperature: 0.2,
  });
  if (result.data.questions.length === 0) throw new QuizPdfError('NO_QUESTIONS', '在這份 PDF 裡找不到題目');
  const normalized = normalizeImportedQuestions(result.data.questions);
  return {
    title: clip(result.data.title || input.fileName.replace(/\.pdf$/i, ''), 200),
    ...normalized,
    page_count: pageTexts.length,
  };
}
