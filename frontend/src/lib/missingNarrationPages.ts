/**
 * 「新增多頁」可以只產生頁面與圖片，逐字稿與語音之後再一次產生。這裡找出還沒有逐字稿的頁面，
 * 供「產生缺少的逐字稿與語音」一次送進批次重生（逐字稿＋語音）。
 *
 * 只挑「沒有逐字稿」的頁：有逐字稿只缺語音的頁不列入，免得重生逐字稿把使用者寫好的講稿蓋掉。
 * 連到其他簡報的集合頁沒有自己的講稿，也不列入。
 */
export interface NarrationPageLike {
  page_number: number;
  script_url?: string | null;
  link_pdf_id?: string | null;
}

export function pagesMissingNarration(pages: readonly NarrationPageLike[]): number[] {
  return pages
    .filter((p) => !p.script_url && !p.link_pdf_id)
    .map((p) => p.page_number)
    .sort((a, b) => a - b);
}
