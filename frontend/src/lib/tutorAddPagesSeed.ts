/**
 * 把「AI 導師問這一頁」的對話與使用者剛輸入的需求，整理成「從大綱新增多頁投影片」對話框的
 * 第一則訊息，讓大綱 LLM 能依據導師對話規劃要插入的頁面。
 *
 * 後端 `add-pages-outline-chat` 每則訊息上限 10000 字，所以：每則導師訊息先截到
 * `perMessageMaxChars`，整段仍超過 `maxChars` 時從最舊的訊息開始丟（最近的對話最相關）。
 */

export interface TutorSeedMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface TutorAddPagesSeedLabels {
  /** 對話記錄前的說明，例如「以下是我和 AI 導師針對這一頁的對話：」 */
  conversationIntro: string;
  user: string;
  tutor: string;
  /** 需求前的標題，例如「我的需求：」 */
  requestLabel: string;
  /** 使用者沒有輸入需求時的預設需求。 */
  defaultRequest: string;
  /** 舊訊息被省略時的提示。 */
  omitted: string;
}

export interface TutorAddPagesSeed {
  /** 實際送給大綱 LLM 的內容。 */
  content: string;
  /** 送進去的導師訊息數（被省略的不算）。 */
  includedMessages: number;
  /** 使用者的需求（沒輸入時為預設需求），供對話框顯示。 */
  request: string;
}

export const TUTOR_SEED_MAX_CHARS = 9500;
export const TUTOR_SEED_PER_MESSAGE_MAX_CHARS = 3000;

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

export function buildTutorAddPagesSeed(
  messages: readonly TutorSeedMessage[],
  request: string,
  labels: TutorAddPagesSeedLabels,
  options: { maxChars?: number; perMessageMaxChars?: number } = {},
): TutorAddPagesSeed {
  const maxChars = options.maxChars ?? TUTOR_SEED_MAX_CHARS;
  const perMessage = options.perMessageMaxChars ?? TUTOR_SEED_PER_MESSAGE_MAX_CHARS;
  const finalRequest = clip(request, 2000) || labels.defaultRequest;
  const tail = `${labels.requestLabel}\n${finalRequest}`;

  const lines = messages
    .filter((m) => m.content.trim().length > 0)
    .map((m) => `【${m.role === 'user' ? labels.user : labels.tutor}】${clip(m.content, perMessage)}`);

  const assemble = (kept: string[], omitted: boolean): string => {
    if (kept.length === 0) return tail;
    const head = omitted ? [labels.conversationIntro, labels.omitted] : [labels.conversationIntro];
    return [...head, ...kept, '', tail].join('\n\n').replace(/\n{3,}/g, '\n\n');
  };

  let kept = lines;
  let content = assemble(kept, false);
  while (content.length > maxChars && kept.length > 0) {
    kept = kept.slice(1);
    content = assemble(kept, true);
  }
  if (content.length > maxChars) content = content.slice(0, maxChars);

  return { content, includedMessages: kept.length, request: finalRequest };
}

export const MAX_OUTLINE_CHAT_MESSAGES = 20;

/** 後端大綱對話最多 20 則訊息：超過時保留第一則（帶入的需求／導師對話）與最近的訊息。 */
export function trimChatForApi<T>(messages: T[], max = MAX_OUTLINE_CHAT_MESSAGES): T[] {
  if (messages.length <= max) return messages;
  return [messages[0] as T, ...messages.slice(messages.length - (max - 1))];
}
