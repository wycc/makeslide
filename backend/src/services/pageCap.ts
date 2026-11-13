import fs from 'node:fs';
import { config } from '../config';
import { currentAccountId } from './accountContext';
import { accountHasOwnProviderKey, getRuntimeAiSettings } from './aiSettings';
import { sourcePdfPath, sourceTextPath } from './storage';
import { getPdfPageCount } from '../worker/poppler';

/**
 * PDF 頁數上限（OPENAI_MAX_PAGES）只用來保護系統的共用 key：帳號的主要 LLM provider 沒有
 * 自己的 key、要用系統 quota 時才擋；用自己 key 的帳號不受限，只在超過時先請使用者確認。
 *
 * 2026-11-13：一位學生上傳 53 頁的 PDF，跑完轉圖、抽字、標題後才在寫講稿前失敗，訊息叫他
 * 「聯絡管理員」——這個全站一刀切的上限是在每週 quota 出現之前為了控制費用加的。
 */
export function systemQuotaPageCap(accountId: string = currentAccountId()): number | null {
  const { llmProvider } = getRuntimeAiSettings(accountId);
  return accountHasOwnProviderKey(accountId, llmProvider) ? null : config.openaiMaxPages;
}

/**
 * 會照 PDF 一頁一張產生的簡報有幾頁；不是這種簡報（TXT／YouTube／PDF 文件模式，頁數要等 AI
 * 分頁才知道）或讀不到時回 null。
 */
export async function slidePdfPageCount(pdfId: string, knownPageCount: number | null): Promise<number | null> {
  if (fs.existsSync(sourceTextPath(pdfId))) return null;
  if (!fs.existsSync(sourcePdfPath(pdfId))) return null;
  if (knownPageCount && knownPageCount > 0) return knownPageCount;
  try {
    return await getPdfPageCount(sourcePdfPath(pdfId));
  } catch {
    return null;
  }
}

export function pageLimitExceededMessage(pageCount: number, cap: number): string {
  return `這份 PDF 有 ${pageCount} 頁，使用系統提供的 AI 額度時最多只能產生 ${cap} 頁。請刪減頁數或分成多份上傳，或在設定中填入自己的 API key（就沒有頁數限制）。`;
}

export function pageCountConfirmationMessage(pageCount: number, threshold: number): string {
  return `這份 PDF 有 ${pageCount} 頁（超過 ${threshold} 頁），將產生 ${pageCount} 頁投影片與講稿，費用由你的 API key 支付。確定要開始產生嗎？`;
}
