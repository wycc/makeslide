import { z } from 'zod';
import type { AppLanguage } from './aiSettings';
import { contentLanguageName } from './contentLanguage';

/**
 * 問答題評語的共用格式（使用者需求，2026-12-24）：先列出完整答案，再說明得分與扣分的點。
 *
 * 線上拍照上傳（quizEssayGrading.ts）與紙本答卷（paperAnswerSheet.ts）共用。模型分欄回傳，
 * 由這裡組成一段 Markdown 存進既有的評語欄位——請模型自己排版時，段落常會漏掉或順序不一。
 */

const FeedbackPointSchema = z.object({
  point: z.string().nullish(),
  points: z.coerce.number().nullish(),
});

export const EssayFeedbackFields = {
  full_answer: z.string().nullish(),
  credits: z.array(FeedbackPointSchema).nullish(),
  deductions: z.array(FeedbackPointSchema).nullish(),
  feedback: z.string().nullish(),
};

export type EssayFeedbackParts = z.infer<z.ZodObject<typeof EssayFeedbackFields>>;

/** JSON 範例裡的評語欄位；排在分數前面，讓模型先列出依據再給分。 */
export const ESSAY_FEEDBACK_JSON_EXAMPLE =
  '"full_answer":"","credits":[{"point":"","points":0}],"deductions":[{"point":"","points":0}],"feedback":""';

export function essayFeedbackPrompt(language: AppLanguage): string {
  return [
    '評語分成下列欄位：',
    '- full_answer：這一題的完整正確答案，要能直接當成滿分作答，包含必要的推導、計算過程與結論；有小題就逐一作答。有參考答案時以它為準，只有重點時補成完整答案。這是正確答案，不是學生的作答；學生沒有作答也要寫。',
    '- credits：得分的點，逐項寫出學生答對了什麼（point）與得到幾分（points，正數）。沒有就給空陣列。',
    '- deductions：扣分的點，逐項寫出學生哪裡錯了或漏了、正確應該是什麼（point）與扣幾分（points，正數）。滿分就給空陣列。',
    '- feedback：一到兩句總評或改進建議，不要重複上面的內容。',
    'credits 的分數加總要等於 score，deductions 的分數加總要等於滿分減 score。',
    '以上文字都會以 Markdown 與 LaTeX 顯示：公式用 $...$ 或 $$...$$ 寫；輸出是 JSON，字串裡的反斜線要跳脫（例如 "$\\\\frac{1}{2}$"）。',
    `以上文字都使用${contentLanguageName(language)}撰寫。`,
  ].join('\n');
}

const LABELS: Record<AppLanguage, { answer: string; credits: string; deductions: string; comment: string; points: (sign: string, n: number) => string }> = {
  'zh-TW': { answer: '完整答案', credits: '得分的點', deductions: '扣分的點', comment: '總評', points: (sign, n) => `（${sign}${n} 分）` },
  en: { answer: 'Full answer', credits: 'Points earned', deductions: 'Points deducted', comment: 'Comment', points: (sign, n) => ` (${sign}${n})` },
};

/** 組成顯示用的 Markdown；沒有內容的段落整段省略，只有總評時不加標題（等同舊格式）。 */
export function formatEssayFeedback(parts: EssayFeedbackParts, language: AppLanguage): string {
  const labels = LABELS[language];
  const list = (items: EssayFeedbackParts['credits'], sign: string): string =>
    (items ?? [])
      .map((item) => {
        // 條列項目只能佔一行，換行會讓後半段掉出清單。
        const text = (item.point ?? '').replace(/\s*\n\s*/g, ' ').trim();
        if (!text) return '';
        const points = Math.round(Math.abs(item.points ?? 0) * 100) / 100;
        return `- ${text}${points > 0 ? labels.points(sign, points) : ''}`;
      })
      .filter(Boolean)
      .join('\n');

  const answer = (parts.full_answer ?? '').trim();
  const credits = list(parts.credits, '+');
  const deductions = list(parts.deductions, '−');
  const comment = (parts.feedback ?? '').trim();
  if (!answer && !credits && !deductions) return comment;
  return [
    answer && `**${labels.answer}**\n\n${answer}`,
    credits && `**${labels.credits}**\n\n${credits}`,
    deductions && `**${labels.deductions}**\n\n${deductions}`,
    comment && `**${labels.comment}**\n\n${comment}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
