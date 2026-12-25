import { z } from 'zod';
import type { ChatCompletionContentPart, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { callChatJSON } from './openai';
import { EssayFeedbackFields, ESSAY_FEEDBACK_JSON_EXAMPLE, essayFeedbackPrompt } from './essayFeedback';
import { buildBreakdown, breakdownToFeedback, type EssayBreakdown } from './essayBreakdown';
import type { AppLanguage } from './aiSettings';
import { clampEssayScore } from './quizEssayGrading';

/**
 * 拍照批改紙本答卷（使用者需求，2026-11-16）：老師用手機拍一位學生的答卷（可多張），
 * 一次視覺 LLM 呼叫找出姓名與學號、讀出卷上寫的選擇題答案，並逐題評問答題。
 * 不存檔——結果先給老師確認（學號讀錯時，自動併入會蓋掉另一位學生的成績），見 quiz-paper-sheets.ts。
 */

export interface PaperSheetQuestion {
  id: string;
  /** 1 起算，與老師看到的「第 N 題」一致。 */
  number: number;
  type: 'single' | 'multiple' | 'essay';
  question: string;
  options: Array<{ text: string }>;
  reference_answer: string;
  max_score: number;
}

const PaperSheetResponseSchema = z.object({
  student_name: z.string().trim().max(100).optional().default(''),
  student_id: z.string().trim().max(60).optional().default(''),
  choice_answers: z
    .array(z.object({ number: z.coerce.number().int(), letters: z.string().trim().max(20).optional().default('') }))
    .optional()
    .default([]),
  essays: z
    .array(
      z.object({
        number: z.coerce.number().int(),
        answered: z.boolean().optional().default(true),
        score: z.number().optional().default(0),
        ...EssayFeedbackFields,
      }),
    )
    .optional()
    .default([]),
});

export interface PaperSheetGrade {
  question_id: string;
  number: number;
  max_score: number;
  /** AI 給的分數。 */
  score: number;
  feedback: string;
  /** 逐項明細；有這個欄位以前拍的答卷沒有。 */
  breakdown?: EssayBreakdown;
  /** 老師逐項修正後的分數；沒有修正過就沒有。 */
  corrected_score?: number;
}

export interface PaperSheetResult {
  student_name: string;
  student_id: string;
  /** 卷上讀到的選擇題答案（question id → 0 起算的選項索引），沒寫的題目不在裡面。 */
  choice_answers: Record<string, number[]>;
  essays: PaperSheetGrade[];
}

export function buildPaperSheetMessages(input: {
  questions: PaperSheetQuestion[];
  imageDataUrls: string[];
  gradingInstruction: string;
  language: AppLanguage;
}): ChatCompletionMessageParam[] {
  const choice = input.questions.filter((q) => q.type !== 'essay');
  const essays = input.questions.filter((q) => q.type === 'essay');
  const system = [
    '你是一位公正、細心的閱卷老師。老師用手機拍下一位學生的紙本答卷（可能有好幾張），請：',
    '1. 找出答卷上手寫的姓名（student_name）與學號（student_id），照寫的抄下，學號只保留英數字；找不到就留空字串，不要猜。',
    '2. 若答卷上有寫選擇題答案（例如卷首的「(1)___ (2)___」答案格），依題號讀出學生寫的選項代號放進 choice_answers（letters 例如 "BD"，沒寫的題目不要列）；答卷上沒有選擇題答案就回傳空陣列。',
    '3. 逐題評問答題：每一題在答卷上找出對應題號的作答，依題目、參考答案與滿分評分；找不到作答時 answered 為 false、score 為 0。',
    '只依作答內容評分，忽略字跡美觀與無關塗鴉；照片模糊時依可辨識的部分保守給分，並在 feedback 說明。',
    essayFeedbackPrompt(input.language),
  ];
  if (input.gradingInstruction.trim()) {
    system.push(`老師另外提供了評分指示，請務必優先遵循：\n${input.gradingInstruction.trim()}`);
  }
  system.push(
    `請只輸出 JSON：{"student_name":"","student_id":"","choice_answers":[{"number":1,"letters":"B"}],"essays":[{"number":11,"answered":true,${ESSAY_FEEDBACK_JSON_EXAMPLE},"score":0}]}，` +
      'essays 要涵蓋下列每一道問答題，number 用下列題號。',
  );
  const lines: string[] = [];
  if (choice.length > 0) {
    lines.push('【選擇題（只需讀出學生寫的答案，不用評分）】');
    for (const q of choice) lines.push(`第 ${q.number} 題（${q.type === 'single' ? '單選' : '多選'}，選項 ${q.options.map((_, i) => 'ABCDEFGH'[i]).join('')}）`);
  }
  lines.push('【問答題】');
  for (const q of essays) {
    lines.push(`第 ${q.number} 題（滿分 ${q.max_score}）：${q.question}`);
    lines.push(q.reference_answer.trim() ? `參考答案／評分重點：${q.reference_answer.trim()}` : '（未提供參考答案，請依題意與學科常識合理評分。）');
  }
  lines.push(`以下是答卷照片，共 ${input.imageDataUrls.length} 張。`);
  const content: ChatCompletionContentPart[] = [
    { type: 'text', text: lines.join('\n') },
    ...input.imageDataUrls.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } }) as ChatCompletionContentPart),
  ];
  return [
    { role: 'system', content: system.join('\n') },
    { role: 'user', content },
  ];
}

/** 學號只留英數字並轉大寫，比對線上作答的代碼時用同樣的正規化。 */
export function normalizeStudentId(raw: string): string {
  return raw.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/** 「BD」「b, d」「(B)(D)」→ [1, 3]；超出選項數的代號丟掉，單選題只留第一個。 */
export function lettersToIndices(letters: string, question: PaperSheetQuestion): number[] {
  const picked = Array.from(new Set(
    Array.from(letters.toUpperCase())
      .map((ch) => 'ABCDEFGH'.indexOf(ch))
      .filter((i) => i >= 0 && i < question.options.length),
  )).sort((a, b) => a - b);
  return question.type === 'single' ? picked.slice(0, 1) : picked;
}

export function interpretPaperSheet(raw: z.infer<typeof PaperSheetResponseSchema>, questions: PaperSheetQuestion[], language: AppLanguage, photoCount = 0): PaperSheetResult {
  const byNumber = new Map(questions.map((q) => [q.number, q]));
  const choiceAnswers: Record<string, number[]> = {};
  for (const a of raw.choice_answers) {
    const q = byNumber.get(a.number);
    if (!q || q.type === 'essay') continue;
    const indices = lettersToIndices(a.letters, q);
    if (indices.length > 0) choiceAnswers[q.id] = indices;
  }
  const graded = new Map(raw.essays.map((e) => [e.number, e]));
  const essays = questions
    .filter((q) => q.type === 'essay')
    .map((q): PaperSheetGrade => {
      const g = graded.get(q.number);
      if (!g) return { question_id: q.id, number: q.number, max_score: q.max_score, score: 0, feedback: '答卷上找不到這一題的作答。' };
      const breakdown = buildBreakdown(g.answered ? g : { ...g, student_answer: '', credits: [], feedback: g.feedback?.trim() || '未作答。' }, photoCount);
      return {
        question_id: q.id,
        number: q.number,
        max_score: q.max_score,
        score: g.answered ? clampEssayScore(g.score, q.max_score) : 0,
        feedback: breakdownToFeedback(breakdown, language),
        breakdown,
      };
    });
  return {
    student_name: raw.student_name,
    student_id: normalizeStudentId(raw.student_id),
    choice_answers: choiceAnswers,
    essays,
  };
}

export async function gradePaperAnswerSheet(input: {
  questions: PaperSheetQuestion[];
  imageDataUrls: string[];
  gradingInstruction: string;
  language: AppLanguage;
  label: string;
}): Promise<PaperSheetResult> {
  const result = await callChatJSON({
    label: input.label,
    schema: PaperSheetResponseSchema,
    // 每一道問答題都要抄錄學生的完整答案，題數多時很長。
    maxTokens: 16000,
    temperature: 0.2,
    messages: buildPaperSheetMessages(input),
  });
  return interpretPaperSheet(result.data, input.questions, input.language, input.imageDataUrls.length);
}
