import { assistantLanguage } from './contentLanguage';
import { QUIZ_MARKDOWN_PROMPT } from './quizPromptFormat';
import type { AppLanguage } from './aiSettings';

/**
 * 課後輔導測試（自適應練習）的純邏輯：難度階梯、能力估計、出題提示詞組裝。
 *
 * 與 quizScoring.ts（正式測驗的配分）分開：那邊算的是「一份固定題目的得分」，
 * 這裡算的是「下一題該出多難、目前落在哪一級」。全部是純函式，路由只負責讀寫 DB
 * 與呼叫 LLM，好讓升降級與評估規則能單獨測試。
 */

export const TUTOR_MIN_LEVEL = 1;
export const TUTOR_MAX_LEVEL = 5;
/** 起始難度。從 L2（理解）開始而不是 L1，是因為 L1 只考名詞覆誦，對多數人是浪費題數。 */
export const TUTOR_DEFAULT_LEVEL = 2;
/** 每答滿這麼多題產生一次難度評估。 */
export const TUTOR_ASSESSMENT_INTERVAL = 10;
/** 單一 session 的題數上限，避免無限出題把額度耗光。 */
export const TUTOR_MAX_QUESTIONS = 100;

export type TutorLevel = 1 | 2 | 3 | 4 | 5;

/** 各難度的出題要求，直接嵌進提示詞；描述寫得具體，模型才不會五級都出成換句話說。 */
export const TUTOR_LEVEL_RUBRIC: Record<number, string> = {
  1: 'L1 記憶：只考簡報中直接出現的名詞、定義或事實，答案能在單一頁面上原文找到。',
  2: 'L2 理解：換句話說、辨識概念之間的差異或舉例，需要讀懂而非背誦。',
  3: 'L3 應用：給一個簡短情境，要求套用簡報講過的方法、規則或流程來判斷。',
  4: 'L4 分析：比較多個概念、追因果、找出敘述中的錯誤或隱含前提，通常需要跨頁資訊。',
  5: 'L5 綜合評鑑：整合全篇內容做取捨判斷，例如在多個可行方案中選出最適用者並理解其適用邊界。',
};

export function clampLevel(level: number): TutorLevel {
  const rounded = Math.round(Number.isFinite(level) ? level : TUTOR_DEFAULT_LEVEL);
  if (rounded < TUTOR_MIN_LEVEL) return TUTOR_MIN_LEVEL;
  if (rounded > TUTOR_MAX_LEVEL) return TUTOR_MAX_LEVEL;
  return rounded as TutorLevel;
}

/**
 * 答對升一級、答錯降一級，夾在 L1–L5（經典的 1-up/1-down 階梯法）。
 * 已在頂／底時再答對／答錯就停在原地——這正是「穩定落在某一級」的訊號，
 * estimateAbility 也靠這段停滯把落點算出來。
 */
export function nextLevel(level: number, correct: boolean): TutorLevel {
  return clampLevel(clampLevel(level) + (correct ? 1 : -1));
}

/** 答滿第 10、20、30… 題時該產生評估。未作答（0 題）不算。 */
export function shouldAssess(answeredCount: number): boolean {
  return answeredCount > 0 && answeredCount % TUTOR_ASSESSMENT_INTERVAL === 0;
}

export interface TutorAnswerRecord {
  level: number;
  is_correct: boolean;
}

export interface TutorAbilityEstimate {
  /** 能力落點（1–5，保留一位小數）。 */
  level_estimate: number;
  correct_count: number;
  total: number;
  /** 正確率 0–1。 */
  accuracy: number;
}

/**
 * 由作答紀錄估計能力落點。
 *
 * 每題的貢獻：答對記為該題難度（能達到這一級），答錯記為該題難度 − 1（尚未達到），
 * 取平均後夾在 1–5。這是階梯法慣用的「反轉點平均」的簡化版——不必等反轉點成對出現，
 * 題數少（第一次評估只有 10 題）時也給得出穩定的數字。
 */
export function estimateAbility(records: readonly TutorAnswerRecord[]): TutorAbilityEstimate {
  const total = records.length;
  if (total === 0) {
    return { level_estimate: TUTOR_DEFAULT_LEVEL, correct_count: 0, total: 0, accuracy: 0 };
  }
  const correct_count = records.filter((r) => r.is_correct).length;
  const sum = records.reduce((acc, r) => acc + (r.is_correct ? clampLevel(r.level) : clampLevel(r.level) - 1), 0);
  const raw = sum / total;
  const bounded = Math.min(TUTOR_MAX_LEVEL, Math.max(TUTOR_MIN_LEVEL, raw));
  return {
    level_estimate: Math.round(bounded * 10) / 10,
    correct_count,
    total,
    accuracy: correct_count / total,
  };
}

/**
 * 取「最近一個評估區間」的作答紀錄（第 1–10、11–20…）。評估要描述的是這 10 題的表現，
 * 不是整個 session 的平均——否則練到第 50 題時，前面早期的低難度題會一直把落點往下拉。
 */
export function segmentRecords<T>(records: readonly T[], throughSeq: number): T[] {
  const start = Math.max(0, throughSeq - TUTOR_ASSESSMENT_INTERVAL);
  return records.slice(start, throughSeq);
}

/** 相對前一次評估的變化。前一次不存在時為 'first'。 */
export type TutorTrend = 'up' | 'down' | 'flat' | 'first';

export function abilityTrend(current: number, previous: number | null): TutorTrend {
  if (previous === null) return 'first';
  const delta = current - previous;
  if (delta > 0.25) return 'up';
  if (delta < -0.25) return 'down';
  return 'flat';
}

/** 每頁最多餵進提示詞的字數，以及整份簡報的總上限。 */
export const TUTOR_MAX_CHARS_PER_PAGE = 400;
export const TUTOR_MAX_CONTEXT_CHARS = 12000;
/** 頁數很多時每頁至少要留的字數，低於這個長度的片段對出題沒有意義。 */
const MIN_CHARS_PER_PAGE = 80;
/** 「第 N 頁：」前綴與段落分隔佔的字數；不從配額扣掉的話，頁數一多最後幾頁還是會被擠掉。 */
const PAGE_OVERHEAD_CHARS = 16;

/**
 * 把逐頁逐字稿組成出題用的內容。
 *
 * 重點在配額：直接「每頁取 400 字、填滿 12000 就停」的做法，在 30 頁以上的簡報會把後半整個
 * 切掉——那些頁面永遠不可能被出到題，而學習者不會知道。這裡先依頁數把預算均分（每頁至少 80 字），
 * 讓每一頁都進得來；真的長到連最低配額都放不下時才截斷，並由呼叫端自行決定要不要提示。
 */
export function buildDeckContext(
  pages: readonly { page_number: number; text: string }[],
  maxChars: number = TUTOR_MAX_CONTEXT_CHARS,
): string {
  const withText = pages.filter((p) => p.text.trim().length > 0);
  if (withText.length === 0) return '';
  const perPage = Math.max(
    MIN_CHARS_PER_PAGE,
    Math.min(TUTOR_MAX_CHARS_PER_PAGE, Math.floor(maxChars / withText.length) - PAGE_OVERHEAD_CHARS),
  );
  const chunks: string[] = [];
  let used = 0;
  for (const page of withText) {
    const chunk = `第 ${page.page_number} 頁：${page.text.trim().slice(0, perPage)}`;
    if (used + chunk.length > maxChars) break;
    chunks.push(chunk);
    used += chunk.length;
  }
  return chunks.join('\n\n');
}

/**
 * 主題聚焦寫進提示詞的段落。空陣列代表整份簡報，不輸出任何限制；
 * 多個主題時要明講「可以跨主題整合」，否則模型傾向每題只黏著其中一個。
 */
export function formatTopicFocus(topics: readonly string[]): string {
  const list = topics.map((t) => t.trim()).filter(Boolean);
  if (list.length === 0) return '';
  if (list.length === 1) {
    return `主題聚焦：只出與「${list[0]}」相關的題目。若簡報中該主題內容不足，就出最接近的部分。`;
  }
  return (
    `主題聚焦：只出與下列主題相關的題目，可以跨主題整合出題（${list.map((t) => `「${t}」`).join('、')}）。` +
    '請在這些主題之間輪流，不要每題都集中在同一個。若某個主題在簡報中內容不足，就多出其他主題的題目。'
  );
}

export interface BuildQuestionPromptInput {
  level: number;
  /** 整份簡報的逐字稿／文字（已截斷）。 */
  context: string;
  /** 使用者選取的主題；空陣列代表整份簡報。 */
  topics: readonly string[];
  /** 本 session 已出過的題目文字，用來要求不得重複。 */
  askedQuestions: readonly string[];
  /** 最近答錯的題目文字，讓模型往弱點方向靠。 */
  recentWrongQuestions?: readonly string[];
  /**
   * 可歸屬的主題（模型要從中挑一個回報，供主題統計使用）。
   * 通常是使用者選取的主題；沒選主題時就給整份簡報的主題清單。
   */
  topicChoices?: readonly string[];
  /**
   * 包含多選題的練習才會指定：這一題要出單選還是多選。題型由後端逐題抽籤決定——每題都是
   * 獨立的一次呼叫，模型看不到整輪的題型分布，叫它自己抓比例並不可靠。
   */
  questionType?: TutorQuestionType;
}

export type TutorQuestionType = 'single' | 'multiple';

/** 包含多選題時，每題抽中多選題的機率。 */
export const TUTOR_MULTI_QUESTION_RATIO = 0.5;

/** 抽這一題的題型；亂數來源可注入，測試才能斷言兩種結果。 */
export function pickQuestionType(rng: () => number = Math.random): TutorQuestionType {
  return rng() < TUTOR_MULTI_QUESTION_RATIO ? 'multiple' : 'single';
}

/** 已出題清單塞進提示詞的上限；太長會擠掉簡報內容本身。 */
const MAX_ASKED_IN_PROMPT = 20;
const MAX_WRONG_IN_PROMPT = 5;

/**
 * 組出出題用的 user 訊息。抽成純函式是為了能直接斷言「難度描述有進去」「已出過的題目有被列出」
 * ——重複出題是自適應練習最容易破功的地方，而那條要求只存在於提示詞裡。
 */
export function buildQuestionPrompt(input: BuildQuestionPromptInput): string {
  const level = clampLevel(input.level);
  const parts: string[] = [];
  parts.push(`難度等級：${TUTOR_LEVEL_RUBRIC[level]}`);
  if (input.questionType) {
    parts.push(
      input.questionType === 'multiple'
        ? '本題題型：多選題——correct_indices 必須放二到三個正確選項的索引。'
        : '本題題型：單選題——correct_indices 只能放一個索引。',
    );
  }
  const focus = formatTopicFocus(input.topics);
  if (focus) parts.push(focus);
  const asked = input.askedQuestions.slice(-MAX_ASKED_IN_PROMPT);
  if (asked.length > 0) {
    parts.push(`已經出過的題目（不得重複，也不要只改寫措辭）：\n${asked.map((q, i) => `${i + 1}. ${q}`).join('\n')}`);
  }
  const choices = (input.topicChoices ?? []).map((c) => c.trim()).filter(Boolean);
  if (choices.length > 0) {
    parts.push(`可選主題（topic 欄位請原文照抄其中一個）：\n${choices.map((c) => `- ${c}`).join('\n')}`);
  }
  const wrong = (input.recentWrongQuestions ?? []).slice(-MAX_WRONG_IN_PROMPT);
  if (wrong.length > 0) {
    parts.push(`學習者最近答錯的題目（可針對同一觀念換角度再問，但不得出一模一樣的題）：\n${wrong.map((q) => `- ${q}`).join('\n')}`);
  }
  parts.push(`簡報內容：\n${input.context}`);
  return parts.join('\n\n');
}

/**
 * 出題的 system 訊息。題目、選項與解說都是直接顯示給學習者的，所以跟隨簡報的輸出語言；
 * 規則本身是中文，語言要在開頭點名、結尾再重申一次，否則英文簡報仍會拿到中文題目。
 */
export function buildTutorQuestionSystemPrompt(language: AppLanguage, allowMulti = false): string {
  const lang = assistantLanguage(language);
  if (allowMulti) {
    return `你是${lang.name}課後輔導老師，正在對一位學習者進行自適應練習。請依指定難度等級，根據簡報內容出一道四選項選擇題，` +
      '題型（單選題：恰好一個正解；多選題：二到三個正解）由訊息中的「本題題型」指定，請照指定出題。' +
      '只回傳 JSON：{"question":"...","options":["A","B","C","D"],"correct_indices":[0,2],"explanation":"...","page_number":1,"topic":"..."}。' +
      `question、options、explanation 一律使用${lang.name}，即使簡報內容是其他語言也一樣。` +
      'correct_indices 是所有正確選項的索引陣列（0–3），單選題就只放一個。題幹不要寫出正解有幾個。' +
      'explanation 用一到三句話說明每個正解為什麼對、主要的錯誤選項為什麼錯。' +
      'page_number 是這題主要依據的投影片頁碼（整數，不確定就給最相關的一頁）。' +
      'topic 是這題所屬的主題，**必須原文照抄**訊息中「可選主題」列出的其中一個，不要自己改寫或另外發明。' +
      '四個選項長度要接近，錯誤選項必須是有人真的會選的合理誤解，不要出明顯湊數的選項。所有欄位必填。\n' +
      `${QUIZ_MARKDOWN_PROMPT}\n` +
      lang.closing;
  }
  return `你是${lang.name}課後輔導老師，正在對一位學習者進行自適應練習。請依指定難度等級，根據簡報內容出一道四選項單選題。` +
    '只回傳 JSON：{"question":"...","options":["A","B","C","D"],"correct_index":0,"explanation":"...","page_number":1,"topic":"..."}。' +
    `question、options、explanation 一律使用${lang.name}，即使簡報內容是其他語言也一樣。` +
    'correct_index 是正確答案的索引（0–3）。explanation 用一到兩句話說明為什麼是這個答案。' +
    'page_number 是這題主要依據的投影片頁碼（整數，不確定就給最相關的一頁）。' +
    'topic 是這題所屬的主題，**必須原文照抄**訊息中「可選主題」列出的其中一個，不要自己改寫或另外發明。' +
    '四個選項長度要接近，錯誤選項必須是有人真的會選的合理誤解，不要出明顯湊數的選項。所有欄位必填。\n' +
    `${QUIZ_MARKDOWN_PROMPT}\n` +
    lang.closing;
}

/** 主題清單的長度上限與單一主題的字數上限。 */
export const TUTOR_MAX_TOPICS = 12;
export const TUTOR_MAX_TOPIC_CHARS = 30;

/** 抽取主題清單的 system 訊息。語言跟隨簡報設定：主題名稱會當成練習標題顯示給學習者。 */
export function buildTutorTopicsSystemPrompt(language: AppLanguage): string {
  const { name, closing } = assistantLanguage(language);
  return `你是${name}課程助教，要把一份簡報整理成可以分開練習的主題清單。` +
    `只回傳 JSON：{"topics":["主題一","主題二"]}。列出 4–${TUTOR_MAX_TOPICS} 個主題，依簡報中出現的順序排列。` +
    `每個主題是名詞短語（${TUTOR_MAX_TOPIC_CHARS} 字以內），要具體到能據以出題（例如「遞迴的終止條件」而不是「第三章」或「重點整理」），` +
    `彼此不重疊，且必須真的在簡報裡講過。主題名稱請使用${name}。\n${closing}`;
}

export function buildTopicsPrompt(context: string): string {
  return `簡報內容：\n${context}`;
}

/**
 * 整理模型回傳的主題清單：去空白、丟掉空字串、截長、去重（不分大小寫與前後空白），
 * 並限制數量。模型很容易回出重複或只差一個字的主題，那些在選單上是雜訊而不是選擇。
 */
export function normalizeTopics(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const topic = item.trim().slice(0, TUTOR_MAX_TOPIC_CHARS).trim();
    if (!topic) continue;
    const key = topic.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(topic);
    if (result.length >= TUTOR_MAX_TOPICS) break;
  }
  return result;
}

/**
 * 把模型回報的主題對回我們認得的主題，用於「這個主題我答得怎麼樣」的統計。
 *
 * 只在對得上時歸因，對不上就回 null（該題不計入任何主題）——寧可少算一題，也不要讓模型
 * 自己發明的主題名混進清單，害統計出現一堆只有一題的雜訊主題。比對忽略前後空白與大小寫。
 */
export function resolveQuestionTopic(reported: string | null | undefined, candidates: readonly string[]): string | null {
  const value = (reported ?? '').trim().toLowerCase();
  if (!value) return null;
  return candidates.find((c) => c.trim().toLowerCase() === value) ?? null;
}

/** 難度評估評語的 system 訊息。summary 是寫給學習者看的，所以跟隨簡報的輸出語言。 */
export function buildTutorAssessmentSystemPrompt(language: AppLanguage): string {
  const { name, closing } = assistantLanguage(language);
  return `你是${name}課後輔導老師，要為學習者這一輪（10 題）的自適應練習寫一段簡短回饋。` +
    '只回傳 JSON：{"summary":"...","weak_topics":["...","..."]}。' +
    `summary 用${name}兩到三句話，說明目前的掌握程度與下一步該加強什麼，語氣具體、對事不對人，不要客套話。` +
    `weak_topics 是 0–3 個弱點主題的短語（每個 20 字內，使用${name}）；若表現穩定且沒有明顯弱點就給空陣列。\n${closing}`;
}

export interface BuildAssessmentPromptInput {
  estimate: TutorAbilityEstimate;
  trend: TutorTrend;
  /** 這一區間的題目與對錯。 */
  segment: readonly { question: string; level: number; is_correct: boolean }[];
  topics: readonly string[];
}

export function buildAssessmentPrompt(input: BuildAssessmentPromptInput): string {
  const { estimate, segment, trend } = input;
  const trendText =
    trend === 'first' ? '這是第一次評估' :
    trend === 'up' ? '相較上一輪有進步' :
    trend === 'down' ? '相較上一輪退步' : '與上一輪持平';
  const lines = segment.map((s, i) => `${i + 1}. [L${clampLevel(s.level)}] ${s.is_correct ? '答對' : '答錯'}：${s.question}`);
  const topics = input.topics.map((t) => t.trim()).filter(Boolean);
  return [
    `能力落點：L${estimate.level_estimate}（1–5 級，5 最難）；本輪答對 ${estimate.correct_count}/${estimate.total} 題；${trendText}。`,
    topics.length > 0 ? `練習主題：${topics.join('、')}` : '',
    `本輪作答明細：\n${lines.join('\n')}`,
    `各難度定義：\n${Object.values(TUTOR_LEVEL_RUBRIC).join('\n')}`,
  ].filter(Boolean).join('\n\n');
}

/**
 * 整理一組選項索引：只留範圍內的整數、去重、升冪排序。正解與作答都先過這一關再比對，
 * 否則 [2,0] 與 [0,2]、或重複送同一個選項，會被誤判成答錯。
 */
export function normalizeAnswerIndices(indices: readonly number[], optionCount: number): number[] {
  const valid = indices.filter((i) => Number.isInteger(i) && i >= 0 && i < optionCount);
  return Array.from(new Set(valid)).sort((a, b) => a - b);
}

/** 多選題以「選的集合與正解集合完全相同」才算對（沒有部分給分）；單選題自然退化成索引相等。 */
export function isSameAnswerSet(answer: readonly number[], correct: readonly number[], optionCount: number): boolean {
  const a = normalizeAnswerIndices(answer, optionCount);
  const c = normalizeAnswerIndices(correct, optionCount);
  return a.length > 0 && a.length === c.length && a.every((v, i) => v === c[i]);
}
