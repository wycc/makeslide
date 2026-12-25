import { z } from 'zod';
import type { AppLanguage } from './aiSettings';
import { contentLanguageName } from './contentLanguage';

/**
 * 問答題評語的共用格式（使用者需求，2026-12-24）：先列出學生寫的完整答案（不是正確解答），
 * 再說明得分與扣分的點。
 *
 * 線上拍照上傳（quizEssayGrading.ts）與紙本答卷（paperAnswerSheet.ts）共用。模型分欄回傳，
 * 由這裡組成一段 Markdown 存進既有的評語欄位——請模型自己排版時，段落常會漏掉或順序不一。
 */

const FeedbackPointSchema = z.object({
  point: z.string().nullish(),
  points: z.coerce.number().nullish(),
  // 位置只用來畫批改影像：模型給錯格式時當作沒有位置，不讓整份評分失敗。
  photo: z.coerce.number().nullish().catch(null),
  box: z
    .object({ left: z.coerce.number(), top: z.coerce.number(), right: z.coerce.number(), bottom: z.coerce.number() })
    .nullish()
    .catch(null),
});

export const EssayFeedbackFields = {
  student_answer: z.string().nullish(),
  credits: z.array(FeedbackPointSchema).nullish(),
  deductions: z.array(FeedbackPointSchema).nullish(),
  feedback: z.string().nullish(),
};

export type EssayFeedbackParts = z.infer<z.ZodObject<typeof EssayFeedbackFields>>;

/** JSON 範例裡的評語欄位；排在分數前面，讓模型先讀完作答、列出依據再給分。 */
export const ESSAY_FEEDBACK_JSON_EXAMPLE =
  '"student_answer":"","credits":[{"point":"","points":0,"photo":1,"box":{"left":0,"top":0,"right":0,"bottom":0}}],"deductions":[{"point":"","points":0,"photo":1,"box":{"left":0,"top":0,"right":0,"bottom":0}}],"feedback":""';

export function essayFeedbackPrompt(language: AppLanguage): string {
  return [
    '評語分成下列欄位：',
    '- student_answer：學生在這一題寫的完整答案，從頭到尾照原文逐字抄錄，不要摘要、不要省略。保留學生用的語言與寫錯的地方，不要翻譯、訂正或補寫；手寫的數學式改寫成意思相同的 LaTeX（寫錯的式子也照樣寫錯），保留原本的分行與條列；看不清楚的字寫 [?]，圖用方括號簡短描述，劃掉的內容與紙背透過來的字跡不要抄。這不是正確答案；學生沒有作答就給空字串。',
    '- credits：得分的點，逐項寫出學生答對了什麼（point）與得到幾分（points，正數）。沒有就給空陣列。',
    '- deductions：扣分的點，逐項寫出學生哪裡錯了或漏了、正確應該是什麼（point）與扣幾分（points，正數）。滿分就給空陣列。',
    '- credits 與 deductions 的每一項都要標出依據在照片上的位置：photo 是第幾張照片（從 1 起算）；box 是框住相關作答的矩形，left、right 以那張照片寬度的千分比、top、bottom 以高度的千分比表示（0 到 1000，左上角是原點）。只框學生手寫的那幾行，不要框印刷的題目；因為漏寫而扣分時，框住這一題的作答範圍；完全沒有作答時 box 給 null。',
    '- feedback：一到兩句總評或改進建議，不要重複上面的內容。',
    'credits 的分數加總要等於 score，deductions 的分數加總要等於滿分減 score。',
    '以上文字都會以 Markdown 與 LaTeX 顯示：所有公式、變數與數學符號都要放在 $...$ 裡，獨立一行的長公式用 $$...$$，不要用純文字或程式碼格式寫公式；point 只能用 $...$；輸出是 JSON，字串裡的反斜線要跳脫（例如 "$\\\\frac{1}{2}$"）。',
    `除了 student_answer 保留原文，以上文字都使用${contentLanguageName(language)}撰寫。`,
  ].join('\n');
}

const LABELS: Record<AppLanguage, { answer: string; credits: string; deductions: string; comment: string; points: (sign: string, n: number) => string }> = {
  'zh-TW': { answer: '學生的答案', credits: '得分的點', deductions: '扣分的點', comment: '總評', points: (sign, n) => `（${sign}${n} 分）` },
  en: { answer: "Student's answer", credits: 'Points earned', deductions: 'Points deducted', comment: 'Comment', points: (sign, n) => ` (${sign}${n})` },
};

/**
 * 模型在 JSON 裡漏了跳脫反斜線時，`\\frac`、`\\beta`、`\\theta`、`\\rho` 會被解析成控制字元加剩下的字母，
 * 公式就顯示不出來。換頁與退格不會出現在正常文字裡，一律還原；Tab、歸位與換行只在公式裡、
 * 而且後面接得成 LaTeX 指令時才還原（`\\nu`、`\\ne` 和換行後的變數 u、e 分不出來，不處理）。
 */
export function restoreLatexEscapes(text: string): string {
  return text
    .replace(/\f(?=[a-zA-Z])/g, '\\f')
    .replace(/[\b](?=[a-zA-Z])/g, '\\b')
    .replace(/\$\$[\s\S]+?\$\$|\$[^$]+?\$/g, (math) =>
      math
        .replace(/\t(?=(?:heta|au|anh?|imes|ext|ilde|op|riangle|frac)(?![a-z]))/g, '\\t')
        .replace(/\r(?=(?:ho|ight|angle|ightarrow|ceil|floor)(?![a-z]))/g, '\\r')
        .replace(/\n(?=(?:abla|eq|ot|mid|leq|geq|earrow)(?![a-z]))/g, '\\n'),
    );
}

/** 組成顯示用的 Markdown；沒有內容的段落整段省略，只有總評時不加標題（等同舊格式）。 */
export function formatEssayFeedback(parts: EssayFeedbackParts, language: AppLanguage): string {
  const labels = LABELS[language];
  const list = (items: EssayFeedbackParts['credits'], sign: string): string =>
    (items ?? [])
      .map((item) => {
        // 條列項目只能佔一行，換行會讓後半段掉出清單。
        // 獨立公式（$$）會把清單截斷，改成行內公式。
        const text = restoreLatexEscapes(item.point ?? '').replace(/\$\$/g, '$').replace(/\s*\n\s*/g, ' ').trim();
        if (!text) return '';
        const points = Math.round(Math.abs(item.points ?? 0) * 100) / 100;
        return `- ${text}${points > 0 ? labels.points(sign, points) : ''}`;
      })
      .filter(Boolean)
      .join('\n');

  const answer = restoreLatexEscapes(parts.student_answer ?? '').trim();
  const credits = list(parts.credits, '+');
  const deductions = list(parts.deductions, '−');
  const comment = restoreLatexEscapes(parts.feedback ?? '').trim();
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
