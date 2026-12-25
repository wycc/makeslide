# MakeSlide TODO

> 本檔於 2026-06-27 由舊的大型 TODO.md 拆分重建。先前累積的所有掃描摘要、已完成項目（`[x]`）與歷史工作記錄已封存於 [`TODO_260627.md`](TODO_260627.md)（更早期的記錄另見 `TODO_old.md`、`TODO_260521.md`）。本檔僅保留尚未完成的項目與後續工作記錄，以維持可讀性。

## 計數狀態

- 自 2026-06-27「計數重設」起算，截至封存時（舊檔第一二八輪）已完成 **8/100** 個項目，未達上限。後續 loop 接續此計數。
- 最新進度：截至第二二一輪已完成 **100/100 — 已達上限（LOOP.md 第 3 條）**。自動 loop 已停止新增/執行新項目，等待使用者決定是否重設計數（於本檔末加 `---- 計數重設 ----` 標記）或調整/取消門檻。

## VoAI 作為 TTS 供應商（使用者要求，2026-12-20）★ 使用者要求功能，不計入計數

使用者要求新增 [VoAI](https://connect.voai.ai/docs/index.html) 的 TTS provider。分支 `feat/voai-tts` → master／worktree/demo16。

- [x] **查證 API**：文件只寫 `{{BASE_URL}}`，實測 `https://connect.voai.ai/TTS/GetSpeaker` 不帶金鑰回 401 `{"msg":"Invalid api-key."}`，以此為預設 base URL。合成是 `POST /TTS/Speech`（`x-api-key`、JSON `{version, text, speaker, style, speed}`，回應就是音訊），講者清單是 `GET /TTS/GetSpeaker`，錯誤一律 `{"msg"}`，529＝同時請求數上限。
- [x] **後端**：新供應商 `voai`（[voai.ts](backend/src/services/voai.ts)），逐段合成、每位講者一段。設定 `VOAI_API_KEY`、`VOAI_BASE_URL`、`VOAI_TTS_MODEL`（Classic／Neo／Sota+／Mosa，預設 Sota+）與兩位講者的聲音／人設。聲音寫成「佑希」或「佑希:聊天」（風格預設「預設」）；留空用佑希／子墨，簡報上殘留的 OpenAI／Gemini 聲音名會跳過。超過 1000 字在句號切開、WAV 接成一段；速度夾在 0.5–1.5；529 比照 429 重試。可當主要或備援 TTS；試聽、計費（依使用者告知：1 字 1 點、每點最高 NT$0.01 視帳號而定，以上限每百萬字 NT$10,000 ≈ $312.5（NT$32/USD）計，`fix/voai-tts-price`）、金鑰狀態、設定 API 都已支援。新端點 `GET /api/system/voai/speakers`。
- [x] **前端**：主要／備援 TTS 下拉新增 VoAI；選取後顯示金鑰、base URL、模型下拉、兩位講者的人設與聲音（輸入框＋從 VoAI 即時讀到的「講者:風格」選單，讀不到時顯示原因、仍可直接打字）。簡報的聲音選單對 VoAI 只有「沿用設定」（講者清單依帳號而定）。
- [x] **驗證**：新測試 `voai-tts.test.ts` 8 條（以本機假 VoAI 跑完整雙人頁、長文分段合併、529／400 錯誤、講者清單解析）；前後端 tsc、vite build、前端相關 224/224 通過。TTS／設定相關後端 8 條失敗在 master 上一樣失敗（本機有系統金鑰造成），與本次無關。demo16 已快轉、重建前端、後端已重載。
- [ ] **沒能實測**：本機沒有 VoAI 金鑰，沒有打過真的 VoAI；文件範例裡的「佑希」「子墨」是否在每個模型都存在也未確認（預設聲音若不存在，請在設定裡從講者選單改選）。人設只影響逐字稿寫法（VoAI 沒有指示欄位）；`[[ 語氣 ]]` 已改用 style＋語速模擬（`feat/voai-tone-style`），style 對照是依關鍵字推測，未以真實講者清單驗證。
- [ ] **使用者要做的**：到「設定 → AI 設定」把 TTS 供應商選成 VoAI、填入 VOAI_API_KEY 存檔，再從講者選單挑兩位講者，重新產生語音即可。
## ChatGPT 方案登入作為 LLM 供應商（使用者要求，2026-11-10）★ 使用者要求功能，不計入計數

使用者要求參考 OpenCode 的實作，加入 ChatGPT Plus 的 OAuth 支援。

- [x] **參考實作**：OpenCode 有兩種登入。新的「token sharing」（`chatgpt.ts`，動態註冊 client、走 `api.openai.com/v1`）只能用本機回呼網址；舊的 Codex 方式（`openai.ts`）有瀏覽器轉址與**裝置碼**兩種，請求走 `chatgpt.com/backend-api/codex/responses`。makeslide 是遠端連線的網頁服務，使用者電腦上的 localhost 不是伺服器，所以採用裝置碼。已實際呼叫 auth.openai.com 確認：取得代碼 200、尚未授權時輪詢回 403 `deviceauth_authorization_pending`、Codex 端點未帶權杖回 401。
- [x] **後端**：新 LLM 供應商 `chatgpt`。`chatgptOAuth.ts` 負責裝置碼登入、每帳號權杖（`accounts/<id>/chatgpt-oauth.json`，0600，不寫進 settings.env）與續期（refresh token 會輪替，並行請求共用一次續期）。`chatgptCodex.ts` 是給 OpenAI SDK 用的 fetch：把 `chat.completions` 轉成 Codex 的 Responses 請求、把 SSE 回應轉回 ChatCompletion 或串流 chunk，所以原本的呼叫端都不用改；支援圖片、工具呼叫、JSON 模式、串流；401 先強制續期一次再重送；方案額度用完標成不可重試的額度錯誤，讓產生流程切到次要供應商；超過約 900 KB 的請求會壓縮。新 API：`GET/POST/DELETE /api/system/chatgpt-oauth[/device]`、設定 `CHATGPT_LLM_MODEL`（預設 `gpt-6-luna`）。圖片、語音合成、語音轉文字、embeddings 維持原供應商。
- [x] **前端**：主要／備援 LLM 供應商多了「ChatGPT（方案登入，免 API key）」，選了才顯示登入欄位（顯示代碼與 OpenAI 頁面連結、等待時自動輪詢、已登入顯示 email 與方案、可重新登入或登出）與模型欄位。順手修正 PromptModal 在 OpenRouter 時顯示成 CGU Air 模型。
- [x] **測試**：後端新測 15 條（OAuth 5 條：裝置碼流程、權杖只存在該帳號、並行續期只打一次、續期失效回 API_KEY_MISSING；轉接層 10 條：用真的 OpenAI SDK 驗證請求轉換、非串流／串流／工具呼叫、401 續期重送、額度用完不重試、串流中失敗、大請求壓縮、不支援的端點回 404），相關既有測試 45/45；前端新測 4 條，設定相關 31/31；前後端 tsc 通過。文件 [docs/chatgpt-oauth.md](docs/chatgpt-oauth.md)。
- [x] **實機驗證（2026-11-10，使用者以 ChatGPT Plus 登入後）**：裝置碼登入成功（plus 方案）。方案提供的模型：gpt-6.1-sol、gpt-6-astra、gpt-6.1-terra、gpt-6-sol、gpt-reserve、gpt-6-luna、gpt-5.6-sol、gpt-5.6-terra、gpt-5.6-luna、codex-auto-review。`originator`、自訂 `instructions`、gzip 壓縮的 1.5 MB 圖片請求都被接受。
- [x] **實測抓到的缺陷（`fix/chatgpt-json-mode` → master）**：JSON 模式全部失敗——Responses API 只在 input 訊息裡找「json」，`instructions` 裡的不算，而轉接層把寫著 JSON 的 system 提示詞移到了 `instructions`。改為 input 沒提到 json 時補一則 developer 訊息。另外 codex 的 `error` 事件把訊息包在 `error` 底下，原本讀錯位置只顯示「ChatGPT stream error」，改為傳出原訊息（無效請求回 400、不重試）。新增測試 2 條、更新 1 條，ChatGPT 相關 17/17。修正後對真實帳號 8/8 通過：一般文字、JSON、串流、工具呼叫往返、小圖、1.5 MB 圖、`callChatJSON`、`streamChatText`。
- [x] **已合併（2026-11-10，使用者要求）**：`feat/chatgpt-oauth` → master（`--no-ff`），**在實機驗證之前合併**。第一組驗證代碼 15 分鐘內沒有授權而過期（過期處理在實際環境運作正確）。

## YouTube 字幕無法下載（使用者回報，2026-12-17）★ 使用者要求，不計入計數

使用者回報剛上傳的 YouTube（`izOzs9c1HL0`，簡報 `dXeHYxLD0M`）失敗，錯誤是 `NO_CAPTION_AVAILABLE: Player API failed: 400 Bad Request`。分支 `fix/youtube-captions`，2026-12-17 已以 `--no-ff` 合併回 master。

- [x] **查明原因：三層全部失敗，畫面只顯示最後一層的錯誤。** (1) yt-dlp 根本沒有執行：它需要 Python 3.10 以上，但這台機器（Ubuntu 20.04）只有 3.8。(2) `youtube-caption-extractor` 1.9.1 呼叫 YouTube player API 時直接回 400。(3) 下載音訊再轉文字也要靠 yt-dlp。app.db 裡只有這一筆 YouTube 上傳，所以這台機器上這條路從來沒有成功過。
- [x] **升級 `youtube-caption-extractor` 到 1.10.3**，同一支影片抓得到字幕了。
- [x] **語言檢查**：1.10.3 在要求的語言沒有字幕時，會直接退回第一條字幕軌。這支英文影片要求 `zh-TW` 時拿回的是阿拉伯文，原本會被當成講稿。現在改用我們自己的 fetch，從實際抓取的 timedtext 網址讀出 `lang`／`tlang`，語言不符就換下一個候選，回報的語言也改成實際抓到的語言。
- [x] **Python**：用 Anaconda 建了 `~/.local/py312`（Python 3.12），`.env` 設 `YT_DLP_PYTHON` 指向它（新環境變數，優先於 PATH 上的候選，`.env.example` 有說明）。yt-dlp 現在會執行了，但這支影片的字幕下載被 YouTube 回 429。原因是 YouTube 要求模擬瀏覽器（需要 `curl_cffi`），而安裝它的動作被權限分類器拒絕，**等使用者決定**。所以 yt-dlp 這一層實際上還不能抓字幕，靠的是第 2 層。
- [x] **實測**：以 `zh-TW` 對真實影片跑完整個 `fetchYoutubeCaptions`，阿拉伯文被擋下，最後拿到英文 725 行，約 39 秒。新增測試 2 條，YouTube 相關 7/7，tsc 通過。
- 未做：yt-dlp 本身是 2026.03.17 版，已超過 90 天，但換成最新版 2026.12.12 也一樣被 429 擋下，所以沒有更新。下載音訊再轉文字這一層沒有實測。

## ChatGPT 方案登入作為圖片供應商（使用者要求，2026-12-17）★ 使用者要求功能，不計入計數

使用者先要求測試能不能用 ChatGPT Plus 帳號產生圖片（Codex 的 imagegen 技能），實測可以，接著要求把它加成圖片供應商。分支 `feat/chatgpt-image-provider`，2026-12-17 已以 `--no-ff` 合併回 master。

- [x] **實測**：用已存的 Plus 權杖打 `chatgpt.com/backend-api/codex/responses`，帶 `tools: [{ type: 'image_generation' }]`。以下都可以用：產圖、強制 `tool_choice`、帶參考圖修圖、`size`／`quality`、`background: 'opaque'`，每張約 20–30 秒。輸出尺寸不一定照要求（`1536x1024` 曾回 1672x941）。
- [x] **後端**：新增 [chatgptImage.ts](backend/src/services/chatgptImage.ts)。這是 `images.generate`／`images.edit` 形狀的轉接層：模型用帳號的 ChatGPT LLM 模型，強制呼叫一次工具，instructions 要求提示詞原封不動。`chatgptCodex.ts` 抽出 `postCodexResponses`（標頭、壓縮、401 續期）與 `describeCodexError` 共用。`ImageProvider` 加上 `chatgpt`，未登入時一開始就丟 `ApiKeyMissingError`，不計入共用每週額度，額度用完由既有的圖片 failover 接手。
- [x] **實測抓到並修掉兩個問題**：(1) 工具自帶的 `input_image_mask` 在遮罩修圖時，遮罩外的區域回來是透明的，所以遮罩改成跟 Gemini／OpenRouter 一樣，當作多一張圖片並加上 `MASK_HINT`。(2) 修圖結果上下各有 64 px 透明帶，存成 JPEG 後會變成黑邊。現在除了要求 `background: 'opaque'`，回傳的圖若還有透明區域，修圖時鋪回原圖、產圖時鋪白色。修正後，以 inpaint 路由的同一套參數對真實帳號重測：圖片不透明、尺寸 1536x1024、只有遮罩區域有變化。
- [x] **前端**：「圖片供應商」與「CGU Air 圖片替代」選單加上 ChatGPT 選項。選了 ChatGPT 當圖片供應商時，即使 LLM 不是 ChatGPT，也會顯示登入欄位與模型欄位。
- [x] **測試**：後端新增 7 條（尺寸對應、產圖請求形狀、修圖與遮罩、未登入、額度用完／沒回圖／生成失敗、401 續期、透明區域補底），ChatGPT 與圖片相關測試 52/52；前端新增 1 條，相關 37/37；前後端 tsc 皆通過。文件更新 [docs/chatgpt-oauth.md](docs/chatgpt-oauth.md)。
- 未做：圖片供應商設為「跟著 LLM」時，LLM 是 ChatGPT 也不會自動改用 ChatGPT 產圖（刻意不改既有行為）。Plus 方案的產圖額度上限沒有實測。

## 測驗中學員名單全螢幕兩欄顯示（使用者要求，2026-11-03）★ 使用者要求功能，不計入計數

使用者要求：測驗中加一個放大按鍵，把左側放大成全螢幕，用兩欄顯示所有使用者。分支 `feat/quiz-students-fullscreen` → master／worktree/demo16。

- [x] **做法**：`QuizBuilderPage` 左側「測驗中的學員」標題旁加「全螢幕」按鈕，只有老師（master）在測驗進行中看得到。按下後這塊區域以 `requestFullscreen` 進入瀏覽器全螢幕，名單改 `grid-cols-2`，字放大，每位學員壓成一行（名字、進度、允許重進同列）；搜尋、允許重進、離開紀錄都沿用同一份畫面。
- [x] **離開**：按鈕、Esc、瀏覽器退出全螢幕都會收回，測驗結束面板消失時也會自動收回。瀏覽器拒絕全螢幕時退回鋪滿視窗的 `fixed inset-0`。
- 測試：`quizStudentsFullscreenWiring.test.ts` 3 條，連同 quizLeaveLog／quizReentryWiring／i18n 39/39、`tsc` 通過。以真的 Chrome＋模擬 API（60 位學員）實測：按下進入全螢幕、兩欄 60 筆、Esc 收回；1440×900 一屏約 30 人。
- 未做：人數超過一屏時要捲動（不會自動縮小字級或分頁）；沒有在 demo16 的真實測驗場次上操作；沒有實機測試手機，窄螢幕同樣固定兩欄。

## 測驗頁產生試卷與解答 PDF（使用者要求，2026-11-03）★ 使用者要求功能，不計入計數

使用者要求：在測驗頁提供產生 PDF 的功能。需求未指明內容，判斷為老師用的紙本試卷，另附解答版。分支 `feat/quiz-paper-pdf` → master／worktree/demo16。

- [x] **做法**：`GET /api/pdfs/:id/quizzes/:quizId/paper.pdf?variant=paper|answers&lang=`（[quiz-paper.ts](backend/src/routes/pdfs/quiz-paper.ts)、[quizPaperPdf.ts](backend/src/services/quizPaperPdf.ts)），後端組 HTML 後用無頭 Chrome 輸出 A4 PDF（文字可選取、有頁碼）。不沿用作答證明的 canvas：demo16 的 291 題中有 11 題含 LaTeX（含矩陣），那條路只會印出原始碼。沿用既有的 `renderMarkdownMathHtml`、`katexCssWithInlineFonts`；`renderSlideToJpeg` 的 Chrome 啟動抽成 `launchHeadlessChrome` 共用。
- [x] **試卷**：標題、簡報名、題數與時間、姓名／學號／得分欄，每題題型與配分（同 `normalizeQuestionScores`），問答題留 5.5 公分作答框，不含任何答案。**解答**：標示正解、答案字母、解析、問答題參考答案，標題註明教師版。試卷整題不跨頁，解答可跨頁（否則長解析留下大片空白）。
- [x] **權限與安全**：兩個版本都限 `canEditPdf`（學生、未登入 403），按鈕放在 `canEditQuiz` 區塊；Chrome 關閉 JS 並擋掉所有網路請求。沒有 Chrome 時回 503 `PDF_UNAVAILABLE`，前端顯示錯誤訊息。
- 測試：後端 `quiz-paper-pdf.test.ts` 5 條（試卷不含答案、解答內容、配分與語言、跳脫與 KaTeX、權限／跨簡報／503）、前端接線 2 條、i18n 與 `reactSlideBake`／`download-filename` 通過，兩邊 `tsc` 通過。以 demo16「小考五」（6 題，含矩陣與問答）實際產出：試卷 2 頁、解答 7 頁，轉圖檢查數式、作答框與分頁正確，`pdftotext` 確認試卷無答案字樣。
- 未做：沒有在 demo16 上實際點按鈕（僅確認路由已上線、未登入回 401）；Dockerfile 映像沒有 Chrome，該部署會得到 503；題目依儲存順序印出，不套用隨機排序；iOS 上下載可能直接開成頁面（老師端未特別處理）。

## AI 導師看不到原始資料的後半段（使用者回報，2026-10-25）★ 使用者回報，不計入計數

使用者回報：AI 導師似乎不會查看原始資料。分支 `feat/tutor-source-text-coverage` → master／worktree/demo16。

- [x] **確認**：導師（`POST /api/pdfs/:id/pages/:n/ask`）其實有附原始來源全文 `source.txt`，但只取前 12,000 字、其餘截掉，也沒有工具可讀。demo16 上 63 份有原始資料的簡報中 27 份超過上限；最近最常被問的 `fjJZMGHcD3`（論文，47,545 字）只送出前 25%，Ablation（第 27,393 字）、Conclusion（第 34,967 字）等段落導師完全看不到。沒有 `source.txt` 的簡報（一般 PDF 上傳、合輯）原始內容在各頁投影片文字裡，本來就有送。
- [x] **取段**（`services/askSourceText.ts`）：放得下就全送；放不下時保留開頭約 3,000 字，其餘預算依序給「與學生問題（權重 3）及所在頁文字＋逐字稿（權重 1）最相關的段落」（英文詞＋中文雙字組、依稀有度加權）、它們的前後段、再從開頭往後接續。依原文順序排列、標「原文第 X–Y 字」，略去處標明範圍。預算維持 12,000 字（花費不變）。
- [x] **工具**：唯讀工具新增 `search_source_text`（關鍵字搜尋全文，回最相關的 4 段與位置）與 `read_source_text`（依位置讀一段，最多 6,000 字），同樣以簡報擁有者帳號授權。導師提示改為：附上的內容找不到答案時必須先用這兩個工具查，查過仍沒有才可說教材沒提到。（腳本生成與頁面問答也拿得到這兩個唯讀工具。）
- 實測：以 `fjJZMGHcD3` 真實原文，問消融實驗會挑到第 27,009 字起的 Ablation 段、問結論挑到第 34,546 字起的 Conclusion 段，預算用到約 11,950 字。
- 測試：`ask-source-text.test.ts` 6 條（位置正確、短文全送、深處段落被挑中且保留開頭與順序、所在頁也會引導、查詢詞、搜尋）、`ai-tools.test.ts` 新增 1 條（搜尋／依位置讀、跨帳號擋下、沒有原始資料）；導師與相關測試 127/128，唯一失敗的 `prompt-language.test.ts`「every LLM call site consults the content language」在 master 上原本就失敗（`cutoutDetect.ts`、`cutoutPlacement.ts`、`pageElementsBeautify.ts`），與本次無關。demo16 已同步，後端自動重載。
- 未做：沒有用真的模型實測它是否每次都會主動呼叫搜尋工具；也沒有處理原始 PDF 裡的圖表（只有抽出的文字）。

## 作答證明 PDF 加入問答題照片（使用者要求，2026-10-22）★ 使用者要求，不計入計數

使用者回報：問答題的照片沒有加入作答證明 PDF。分支 `feat/quiz-receipt-essay-photos` → master／worktree/demo16。

- [x] **做法**：`EssayAnswerUploader` 的 `onUploaded` 改回報已上傳的照片檔（原本只回報張數），作答頁存在 `essayPhotosRef`；`buildReceiptLines` 在每題問答題的張數下方加入 `image` 行，`renderReceiptPdf` 改為非同步，先以 `createImageBitmap`（不支援時退回 `<img>`）解碼，等比縮放到內容寬度、最高約 760px（一頁約兩張），放不下就換頁，加淺色外框；解碼失敗的照片以「第 N 張照片無法放入 PDF」代替。
- 只放「已上傳成功」的照片——拍了但沒按上傳的不算作答，也不放進證明。
- 測試：`quizReceiptPdf.test.ts` 新增 2 條（照片緊接在該題之後且順序正確、`fitImage` 等比縮放），接線守門更新；相關 43/43、`tsc` 通過。無頭 Chromium 以直式＋橫式＋壞檔三張照片實際產出 PDF：直式接在題目下、橫式自動換到第 2 頁、壞檔顯示替代文字。demo16 已 fast-forward 並重建前端。
- 未做：沒在 iPhone 實機確認大量高解析照片時的記憶體與產生時間（照片為作答頁 canvas 拍攝的 JPEG，通常 1–2 MP）。

## iPhone 交卷後作答證明 PDF 不會下載、直接開成頁面（使用者回報，2026-10-22）★ 使用者回報，不計入計數

使用者回報：完成測驗後，iPhone 不會自動下載作答證明，而是直接把 PDF 顯示成一個頁面。分支 `fix/quiz-receipt-ios-save` → master／worktree/demo16。

- [x] **原因**：iOS 上所有瀏覽器都是 WebKit，`<a download>` 指向 blob URL 時不下載，而是在目前分頁顯示 PDF，作答頁被換掉。iOS 也不允許在非使用者點擊的時機（上傳完成的 callback）開分享選單，所以無法真正「自動」存檔。
- [x] **修法**：新增 `lib/saveFileOnDevice.ts`（`isIosDevice` 含 iPadOS 偽裝成 Mac 的情況、`canAutoDownload`、`saveFileOnDevice`）。iOS 不自動下載，已完成／已鎖定畫面改顯示琥珀色醒目提示與大按鈕「儲存作答證明 PDF」：按下開分享選單（可選「儲存到檔案」）；不支援分享檔案時在新分頁開啟 PDF，不蓋掉作答頁；學生關掉分享選單就停在原頁。其他平台維持自動下載。交卷確認框的說明在 iOS 改成「請按按鈕儲存」。
- [x] 順手修正上一輪 `beginProctorExemption` 回傳函式的型別（測試帶時間參數，`tsc` 報錯；當時型別檢查跑在寫測試之前）。
- 測試：`saveFileOnDevice.test.ts` 1 條（iPhone Safari／Chrome、iPadOS、真 Mac、Android）、接線守門更新；相關 49/49、`tsc` 通過。demo16 已 fast-forward 並重建前端。
- [x] **第二輪（使用者回報：按下按鈕後還是直接顯示答案）**：記錄顯示 00:31:28 iPhone 已載入新版、00:31:45 交卷，所以是走到了「分享不支援或失敗 → `window.open` 新分頁」的退路，在 iOS 上同樣只是把 PDF 顯示成頁面。改為：能分享檔案 → 分享選單（拿掉 `title`，iOS 可能改分享標題文字）；不能分享 → 在同一次點擊內用 `<a download>`（iOS 13+ Safari 會跳下載提示，存到「檔案 › 下載項目」）；分享失敗（非取消）時已失去手勢，提示「請再按一次」，下一次改走下載。不再開新分頁。按鈕下方顯示結果／錯誤名稱方便判斷。分支 `fix/quiz-receipt-ios-tap-download`（已 merge、demo16 已重建）。
- 未做：沒有實機測試 iOS 分享選單；老師結束測驗時學生端會直接跳回簡報頁，iOS 在這條路徑上看不到儲存按鈕（其他平台照樣自動下載）。

## 測驗中開啟相機拍問答題被當成離開頁面（使用者回報，2026-10-22）★ 使用者回報，不計入計數

使用者回報：作答時按問答題的「開啟相機」會被監考視為離開頁面。分支 `fix/quiz-camera-not-leave` → master／worktree/demo16。

- [x] **原因**：問答題用 `getUserMedia` 開後鏡頭，瀏覽器跳出相機權限提示時視窗會 blur，Android Chrome 還會退出全螢幕；`QuizProctorGate` 監聽 blur／visibilitychange／fullscreenchange，就把它當成學生離開。測驗沒開監考錄影時（如測驗 33）相機權限從沒請求過，第一次拍照必定跳提示。
- [x] **修法**：新增 `lib/proctorExemption.ts`——作答頁自己發起的中斷可以申請豁免。`EssayAnswerUploader` 的 `getUserMedia` 包在 `withProctorExemption` 裡；豁免期間（最多 20 秒）與結束後 1.5 秒內，`handleLeave` 不記錄離開。豁免結束後監考元件重新檢查：頁面真的被切走（hidden 或沒有焦點）就照常開始計算；只是被退出全螢幕就嘗試回到全螢幕，沒有使用者手勢被拒時，改在學生下一次點畫面（例如按「拍照」）時回去。
- [x] **防漏洞**：豁免有 20 秒上限，且只在相機請求進行中；權限提示開著的時候切走 App，結束後的重新檢查仍會計入離開。
- 測試：`proctorExemption.test.ts` 4 條（期間與寬限、上限、拒絕權限也會通知結束、接線守門）；監考相關 18/18、`tsc` 通過。demo16 已 fast-forward 並重建前端。
- 未做：沒有在實體手機上實測權限提示的事件順序（各家瀏覽器不同），靠「結束後重新檢查實際狀態」兜底。

## 測驗進行中學生被自動踢出、再進入只看到「No saved quizzes yet」（使用者回報＋截圖，2026-10-21）★ 使用者回報，不計入計數

使用者回報：進行中的測驗（demo16 `_X77oTTrEG`，測驗 33「簡報合輯 2026-10-12」，不公開、防弊關閉），唯一的學生不知為何自動退出，再次進入變成測驗頁的「Saved quizzes／No saved quizzes yet／Current role is follower」。分支 `fix/quiz-list-live-master-lease` → master。

- [x] **時間線**（demo16 journal）：老師 19:23 join、測驗 33 開始，學生 19:26 share-join、19:27–19:28 作答；之後老師端沒有換頁（沒有 `POST /sync/state`），只有輪詢。20:00:11 學生端重新抓測驗清單後被踢出，20:00:20–20:00:42 重新進入 6 次都一樣；老師 20:01:18 從另一個分頁重新 join 才把租約寫回資料庫。
- [x] **根因**：`GET /api/pdfs/:id/quizzes` 讓唯讀學生看到不公開測驗的條件是「master 在線且 active_quiz_id 是它」，但它讀的是資料庫 `pdf_sync_sessions.master_expires_at`。master 靠輪詢 `GET /sync/state` 續租時只更新記憶體，資料庫停在最後一次 join／換頁後 10 分鐘。所以老師開測驗後十分鐘不換頁，學生一重抓清單，作答中的測驗就從清單消失，`activeQuiz` 變成 null，作答畫面整個不見。
- [x] **修法**：`sync.ts` 新增 `getLiveActiveQuizId(pdfId)`，從記憶體中的 session（同 `getSession`，沒有就從資料庫載入並檢查過期）取得目前進行中的測驗，測驗清單改用它。這是唯一一處在 `sync.ts` 之外直接讀 `pdf_sync_sessions` 的地方。
- 測試：`quizzes.test.ts` 新增 1 條（資料庫租約過期但 master 仍在輪詢 → 學生仍看得到；master 離開 → 隱藏），修正前在「仍看得到」那步失敗；`quizzes` 與所有 `sync-*` 測試 77/77、後端 `tsc` 通過。
- **demo16 已部署（使用者要求立刻部署，2026-10-21 20:11）**：fast-forward 後 `tsx watch` 沒偵測到變更，`touch backend/src/server.ts` 觸發重載，20:11:22 新行程監聽 5174。重啟前資料庫租約剛好過期（20:11:18），老師端分頁 20:11:29 自動重新取得主控權並重設測驗 33 為進行中；重啟會清掉記憶體中的測驗場次與進度，學生需重新進入。

## 自適應練習的題目沒有跟隨輸出語言（使用者回報＋截圖，2026-10-18）★ 使用者回報，不計入計數

英文介面、英文簡報，自適應練習出的題目、選項卻是中文。

- [x] **原因**：出題的 system 訊息 `TUTOR_QUESTION_SYSTEM_PROMPT` 是寫死的中文常數，完全沒讀輸出語言設定。檔案層級的 `prompt-language` 守門測試沒抓到，因為同一個路由檔的主題／評估提示詞有讀設定。主題與評估雖點名了語言，但規則是中文、結尾沒有重申。
- [x] **修正**：改為 `buildTutorQuestionSystemPrompt(language)`，透過 `assistantLanguage()` 開頭點名、明寫 question／options／explanation 一律使用該語言、結尾再重申；主題與評估提示詞也補上結尾重申。
- [x] **驗證**：`tutorQuiz.test.ts` 新增 1 條（三個 system 訊息在 en 時不含「繁體中文」且結尾為英文重申）；tutorQuiz／tutor-quiz／prompt-language 共 60 項 59 通過，唯一失敗的「every LLM call site consults the content language」（cutoutDetect／cutoutPlacement／pageElementsBeautify）在 master 上同樣失敗，與本次無關；後端 tsc 通過。
- [ ] **使用者要做的**：已出過的題目存在 session 裡不會改；按「Start over」或繼續作答，新題目即依輸出語言產生。實機尚待確認。

分支：`fix/tutor-quiz-output-language`（已 merge 回 master）

## CGU Air 作為 TTS 供應商（使用者要求，2026-10-01）★ 使用者要求功能，不計入計數

使用者問 TTS 能不能用 CGU Air。

- [x] **查證閘道**：起初 `/models` 沒有任何 TTS 模型，`/audio/speech` 送 `gpt-4o-mini-tts`／`tts-1` 都回 404 `model_not_found`；`openai/gpt-4o-mini-tts` 回 500「pricing is not configured」。稍後再查已開通：`/models` 列出 `gpt-4o-mini-tts`、`tts-1`、`tts-1-hd`，三者皆回 200 音訊，`instructions`、`nova`／`coral`、`wav` 格式都可用。
- [x] **後端**：新增 TTS 供應商 `cgu-air`，走 OpenAI 的逐段路徑，只換成 CGU Air 的 key 與 base URL（OpenAI 聲音名稱、語氣與人設經 `instructions`、mp3 段落）。新設定 `CGU_AIR_TTS_MODEL`（預設 `gpt-4o-mini-tts`）與兩位講者的聲音／人設 `CGU_AIR_TTS_SPEAKER{1,2}[_VOICE]`，留空逐位繼承 OpenAI 的（比照 OpenRouter 繼承 Gemini）。可當主要或備援 TTS；試聽、計費估算、聲音驗證、設定 API 都已支援。
- [x] **前端**：主要／備援 TTS 下拉新增「CGU Air（OpenAI TTS）」，選取後顯示 CGU Air TTS 模型與兩位講者欄位（含試聽）；簡報的聲音選單用 OpenAI 的聲音。
- [x] **驗證**：新測試 `cgu-air-tts.test.ts` 4 條（以本機假閘道跑完整雙人頁，檢查 URL、key、模型、聲音、instructions）；TTS／設定相關後端 139/140（唯一失敗的 `tts-preview-body` 在 master 上同樣失敗，與本次無關）、前端 167/167、前後端 tsc 與 vite build 通過。以真的 CGU Air 閘道走 makeslide 合成路徑：雙人兩段 9.1 秒、耗時 4.9 秒，Whisper 轉寫與逐字稿一字不差、講者標籤未被唸出。已重建前端並確認後端重載。
- [ ] **使用者要做的**：到「設定 → AI 設定」把 TTS 供應商選成 CGU Air（需已填 CGU_AIR_API_KEY），重新產生語音即可。

## 重新產生語音時顯示進度（使用者要求，2026-09-19）★ 使用者要求，不計入計數

- [x] **後端**：所有合成語音的路徑都經過 `synthesizeOnePage`，在那裡登記到 `services/audioProgress.ts`：頁、步驟、字數、開始時間、分段數。`GET /api/pdfs/:id/audio-progress` 回傳這份簡報正在合成的項目，並附伺服器時間。
- [x] **預估方式**：TTS 呼叫進行中不會回報任何進度，所以單頁內的進度是「已過時間 ÷ 預估時間」。預估值是每個供應商的「每字秒數」移動平均，每次合成成功後更新，存在 `data/tts-throughput.json`。第一次沒有資料時用 0.1 秒／字。進度最高停在 95%，超過預估時進度條變琥珀色，文字改為「比預估久，仍在合成…」。有多段時，已完成的段數是進度的下限。
- [x] **前端**：共用元件 `AudioProgress`（忙碌時每秒輪詢）放在六個地方：逐字稿儲存（一般面板、全螢幕）、套用 AI 逐字稿建議的對話框、步驟旁白的單步配音和整頁改寫、整份重生的語音階段（Header 與重生對話框）。
- [x] **實測**：用真的 TTS（目前是 openrouter，不是 audio.cpp）在臨時簡報上合成 89 字，進度條每秒前進，超過預估後轉成提示，合成完自動消失，並學到 0.21 秒／字。臨時簡報已刪除。實測也抓到單元測試把假供應商寫進正式檔案的問題，已修正（測試環境不寫檔），並清掉那筆資料。
- 分支 `feat/audio-progress`、`fix/audio-progress-test-persist`（皆已 merge）。
- 未做：沒有逐一在瀏覽器實測步驟旁白和整份重生這兩處，只有接線測試。新簡報第一次產生語音時的處理畫面沒有加（那裡走的是既有的頁數進度）。

## 本頁問答無法改變逐字稿長度（使用者要求，2026-09-19）★ 使用者要求，不計入計數

- [x] **原因**：本頁問答的 `propose_script_edit` 只收 `instruction`，改寫時一律用簡報每頁字數設定，而且提示詞規定「必須控制在 X～Y 字、不可超過上限」，所以「寫長一點」「寫到 900 字」會被這條限制蓋掉。
- [x] **修法**：工具新增 `target_length`（逐字稿語言的單位：中文是字、英文是 words），換算成內部字數，並用和改寫 API 相同的 40–2000 範圍檢查；超出範圍時回錯誤給 AI，由它告訴使用者。對話上下文會告訴 AI 目前逐字稿字數和簡報預設字數，「長一點」這類相對要求才算得出來（長一點約 1.5 倍、加倍約 2 倍、短一點約 0.7 倍）。改寫的 token 上限隨目標字數放大。回歸測試在舊程式碼上會失敗。分支 `feat/chat-script-length`（已 merge）。
- 既有的其他做法：編輯區「逐字稿」分頁的 AI 改寫本來就有「這次字數」欄位；「重生」可以改整份簡報的每頁字數。
- 未做：沒有用真的模型實測它是否每次都會帶 `target_length`，目前靠工具說明和上下文提示引導。

## 插頁後，被往後推的頁面顯示成別頁的圖（使用者回報，2026-09-19）★ 使用者回報，不計入計數

- [x] **現象**：`rNo5g9JaYs` 第 28–30 頁從第 27 頁按下一頁進去時，頁碼正確，畫面卻是第 31 頁（React 頁）。資料庫、檔案、API 回的圖片都正確。無頭 Chrome 每次都是新快取，所以重現不了。
- [x] **根因**：頁面圖片、縮圖、音訊網址是 `/pages/<頁碼>/…?t=<updated_at>`。插入空白頁、分頁、AI 新增多頁都會把後面的頁面往後推，但沒有更新 `updated_at`（刪除和排序有更新）。這份簡報在 9/18 分五次插入第 23–27 頁，最後一頁 `zwVDlTThH2` 依序當過第 28、29、30 頁，`updated_at` 始終是 `16:05:48.185Z`。所以瀏覽器裡這三個網址存的都是它的圖。單頁應用在同一份文件中重用同網址的圖片，不看快取標頭，預載器又會事先抓進來，所以分頁沒重新整理就一直錯。
- [x] **修法**：三條改頁碼的路徑（`POST /pages` 插入、`/pages/:n/split`、`addPagesFromPrompt`）在移動頁碼時一併寫入新的 `updated_at`。回歸測試 `page-renumber-updated-at.test.ts` 在舊程式碼上會失敗。已直接把此簡報第 28–31 頁的 `updated_at` 更新。分支 `fix/renumber-bumps-updated-at`（已 merge）。
- [ ] **未處理**：新插入的空白頁（第 23–27 頁）`audio_path` 有值但檔案不存在，播放時 `/pages/27/audio` 會 404 並重試數次，之後被當成沒有語音、立刻自動前進。另外 `page_watch_progress`、`page_artifact_*`、`page_generation_prompts` 依設計不隨頁碼移動，插頁後會對應到錯的頁。

## Markdown 支援圍欄程式碼區塊（使用者要求＋截圖，2026-09-19）★ 使用者要求，不計入計數

- [x] 文字元素把 ```` ``` ```` 圍起來的 Python 當一般文字：` ``` ` 原樣顯示、縮排消失、`# BUG:` 註解被當成標題放大。`MarkdownMath`（前端，筆記／留言／AI 助手也共用）與伺服器合成用的 `markdownMathHtml.ts` 都加上圍欄程式碼區塊：` ``` ` 或 `~~~`（可帶語言名稱）、最多縮排 3 格、同字元且至少同長度的圍欄結束，沒結束就延伸到文末；內容原樣顯示（不解析 Markdown 與數學、保留縮排、HTML 會跳脫），渲染成 `<pre><code>`。純文字 fallback 保留程式碼行；`.ms-el-md pre` CSS 前後端同步；drift 測試也比對圍欄語法。分支 `feat/markdown-code-block`（已 merge）。
- 未做：沒有語法上色；程式碼太寬時在投影片元素裡是裁切（`overflow: hidden`，與伺服器合成一致），不是捲動。深色主題下前端 `<pre>` 底色（`dark:bg-white/15`）與伺服器合成圖不同，和既有行內碼同樣的情況。

## `VIUWSnfnsK` 第 8 頁仍未逐行顯示（使用者回報，2026-10-04）★ 使用者回報，不計入計數

- [x] **原因**：程式早在 9/21 07:48 就修好了逐段動畫的解析，但這份簡報的所有 `steps.json` 寫於 9/20 23:26～9/21 00:14——**是用修正前的解析器匯入的**，之後沒重新匯入。第 8 頁的影格正是當時診斷的那組舊圖（前 6 張同一雜湊）。
- [x] **影響範圍**：用現在的解析器重新分析 source.pptx，共 23 頁中**第 8、10 頁**用了逐段動畫。
- [x] **修正方式**：完整重新匯入會刪掉所有頁面、清空 23 頁的逐字稿與語音，所以新增 `refreshPptxStepFrames`：只就地重算指定頁面的影格、以新檔名存放（避免瀏覽器沿用舊圖），每一步的旁白、語音、長度原樣保留；步數與點擊數對不上的頁面一律跳過。
- [x] **執行結果**：第 8、10 頁各換新 5 張影格，旁白與語音完整保留（約 45 秒，真的 LibreOffice）。影格比對確認每次點擊都有新內容出現；第 8 頁最後兩次點擊指向投影片本身的空白段落，所以仍然沒有變化。測試 1 條（假渲染器＋真實 pptx 樣本：新圖、旁白語音保留、程式碼引用新圖、步數不符與靜態頁跳過）；pptx／step 相關 102/102、tsc 通過。
- [ ] **建議**：這兩頁每一步的旁白當初是對著「沒有變化的畫面」寫的，和現在逐行出現的內容未必對得上，可考慮只重新產生這兩頁的分步旁白（會花 LLM 與 TTS 額度）。舊的影格檔仍留在磁碟上未刪。

## 單人簡報「Voice Design 需要人設，但這位講者的人設是空的」（使用者回報＋截圖，2026-09-25）★ 使用者回報，不計入計數

- [x] **先合併**：`git pull` 留下的 TODO.md 衝突（兩邊各加工作記錄）照例依日期合併；遠端那一列開頭誤寫了字面上的 `\n`（兩個字元，讓它不成為表格列），合併時一併去掉。合併的測驗與課後輔導變更：後端 283／前端 29 條測試與兩邊 tsc 皆通過。
- [x] **原因**（設定頁兩位講者的人設其實都有填）：簡報 `4BhDMXXVkH` 是**單人模式**，第 1 頁沒有講者標籤；簡報本身的聲音是 `nova`（先前用 OpenAI 留下、本機不可用），所以未標籤的段落依序退到 **Speaker 1 的聲音＝Voice Design**；但人設只在段落標了 `Speaker N:` 時才取用，於是聲音借了 Speaker 1、人設卻是空的。
- [x] **重現**：用該頁的真實逐字稿走完整頁面合成路徑（輸出到暫存檔、不動簡報），錯誤訊息與截圖一字不差。
- [x] **修正**：`resolveSpeakerVoiceDetailed` 回報聲音的來源（簡報／Speaker 1／Speaker 2／退回簡報）；在 audio.cpp 上，借用 Speaker 1 聲音的未標籤段落一併帶上 Speaker 1 的人設（設計出來的聲音就是它的人設，Breeze 的聲音也由它描述）。OpenAI／OpenRouter 的聲音本身完整、單人旁白向來不帶人設，維持不變；只要聲音的 `resolveSpeakerVoice` 行為不變。
- [x] **驗證**：同一重現修正後成功合成 29.5 秒語音，**沿用 Speaker 1 既有錨點、未新建**，所以單人頁與雙人頁的 Speaker 1 是同一個聲音。測試 4 條（舊版失敗），合成／講者／聲音／audio.cpp／Breeze 相關 199/199、tsc 通過、已 touch 進入點。
- [ ] **使用者要做的**：重新產生該簡報的語音即可；簡報上殘留的 `tts_voice: nova` 不影響（會自動退到 Speaker 1），想整理的話可在簡報設定中清掉。

## BreezeTTS 2 讀得懂每段的 `[[ 語氣 ]]`（使用者要求，2026-09-25）★ 使用者要求功能，不計入計數

使用者貼了一段雙人逐字稿，問這些語氣提示詞對 BreezeTTS 2 有沒有用。

- [x] **查證：原本完全沒用**。逐字稿依 `[[ 語氣 ]]` 切段後，OpenAI 那條路會把語氣送出，但 audio.cpp 那條路只送文字、聲音、人設——語氣被丟掉，標記只是被移除。
- [x] **實驗：送進去 Breeze 會不會照做**（同一錨點、同一句話）。guidance 1（引擎預設）：不照做，「放慢」反而最快。guidance 4（model card 建議）：三個 seed「放慢」都最慢，音色仍在同一人的範圍（29.6%，對照 28%），耗時多約 9%。
- [x] **修正**：`withSegmentTone` 把每段語氣接在人設後面送進 Breeze 的 instruction；**錨點仍只依人設**，所以語氣不會變成另一個人；Breeze 帶 instruction 時加上 `guidance_scale`（新設定 `AUDIOCPP_BREEZE_GUIDANCE_SCALE`，預設 4，CLI 與 server 兩條路都送）。寫逐字稿的提示詞在 Breeze 啟用時要求 `[[ ]]` 寫「聲音怎麼表現」（語速、情緒、音量、停頓），並點名「核對提問」「鋪陳結尾」這類功能標籤沒用；同時明寫聲音事件是「只允許 `[[ ]]`」規則的例外，化解兩條規則的矛盾。PPTX 分步旁白的提示詞不用 `[[ ]]`，維持只附聲音事件。
- [x] **驗證**：走 makeslide 完整路徑、真引擎：放慢 7.36 秒／平穩 6.32 秒／加快 5.36 秒，兩輪完全一致，**沒有新建任何錨點**。測試：新增 5 條（含假 CLI 端到端：兩段兩種語氣＝一次設計＋兩次各帶語氣的朗讀，舊版失敗），既有 4 條依新形狀更新；audio.cpp／Breeze 相關 117/117、tsc 通過、已 touch 進入點。
- [x] **順帶更正**：Breeze 沒給 seed 時預設為 0（兩輪結果完全一致證實），更正了上一輪把 seed 列為聲音漂移原因的說法。
- [ ] **未做**：Qwen3 的每段語氣仍未送出（它的語音複製走 Base 套件，是否讀 `--instruct` 未驗證），這次只做 Breeze。

## Voice Design 每一段聲音都不一樣（使用者回報，2026-09-24）★ 使用者回報，不計入計數

- [x] **查證設定**：TTS 是 BreezeTTS 2，兩位講者都設成 Voice Design（用人設描述聲音），`AUDIOCPP_TTS_SEED` 是空的。
- [x] **原因**：每一段是一次獨立的 CLI 呼叫，Voice Design 每次都依描述**重新發明**一個聲音——描述只框出一個範圍，不同的內容會抽到範圍裡不同的點。（**2026-09-25 更正**：當時也把「seed 為空」列為原因，這是錯的——Breeze 沒給 seed 時預設為 0，同一段文字每次都一樣；原因只有「每段重新設計＋內容不同」。）
- [x] **先客觀重現**（我聽不到，所以用頻譜重心衡量音色）：同一人設、四段不同內容，**各段差距 78%**。
- [x] **修正：設計一次、之後都複製**。第一次合成前依人設設計一段錨點參考音，以「家族＋模型＋人設＋錨點句」為鍵存在帳號的 `voice-refs/designed-<鍵>.wav`，之後每一段都從它複製；改人設才會重新設計；同時進行的段落共用同一次設計；先寫逐字稿再把音檔改名移入，當機不會留下半個錨點。僅 CLI 模式。手動的「凍結成音色」改成直接交出錨點。英文簡報用英文錨點句。
- [x] **修正後**：**各段差距 17%**；對照固定內建講者念同樣四段是 28%，已在同一個人的自然範圍內；四段只建立了一個錨點。音高指標因我的估計器有倍頻誤判，不採用。
- [x] **既有測試抓到的事**：Qwen3 VoiceDesign 讀繁體會唸成廣東話（先前由使用者親耳確認），那條測試原本釘住「每段都走 vdes＋簡體」。新流程是錨點用**簡體**錨點句設計、段落走語音複製，而先前已確認複製讀繁體是普通話，所以問題不會回來；測試依新流程更新。
- [x] **測試衛生**：那條測試把錨點寫進了**真正的** `accounts/default/`——測試模式隔離了資料庫與 storage，卻沒隔離帳號目錄。已清掉殘留檔，該測試改在獨立暫時帳號執行並自行清除。測試：錨點 5 條＋更新 1 條；audio.cpp 相關 111/111、tsc 與 build 通過、已 touch 進入點。
- [ ] **待處理**：測試模式應把 `ACCOUNTS_DIR` 也導向拋棄式目錄（和 DB／storage 一樣），但那會影響所有測試的環境、需要跑整組驗證，這次先以單一測試的隔離處理。另外：錨點音檔會隨人設修改累積（每個約 300 KB），目前不自動清理。
- [ ] 註：`accounts/<使用者>/voice-refs/designed-ec04293518e333c8.wav` 是修正後測量時以使用者 Speaker 1 的**真實人設**、真的引擎產生的錨點，與其設定完全一致，之後合成會直接沿用，因此保留。

## 選 BreezeTTS 2 時，逐字稿自動使用它獨有的聲音事件標記（使用者要求，2026-09-24）★ 使用者要求功能，不計入計數

- [x] **查證標記來源**：audio.cpp 的文件只把 Breeze 當成一段自由文字的 `instruction`，沒有記載行內標記；以 [model card](https://huggingface.co/BreezeBlue/Breeze-TTS-2) 的 "Vocal Events" 為準——英文圓括號 `(laugh)` `(cough)` `(clears throat)` `(sigh)`，中文方括號 `[笑]` `[咳嗽]` `[清嗓子]` `[叹气]`（簡體）。
- [x] **產生逐字稿**：新服務 [breezeVocalEvents.ts](backend/src/services/breezeVocalEvents.ts)。TTS 是 audio.cpp＋breeze_tts 時，三個寫逐字稿的地方（整份產生、AI 改寫、PPTX 分步旁白）都附上標記說明，只列該語言那一組，並要求節制（整頁最多一到兩個）。
- [x] **合成**：依供應商、在供應商確定的那一層決定（頁面可能失敗後切到別的供應商）——交給 Breeze 時把繁體 `[嘆氣]`、全形括號改成 model card 的正式寫法；交給其他任何 TTS 一律濾掉，否則會被唸出來。
- [x] **顯示**：字幕切句（前後端兩份必須一字不差，動畫觸發器靠句子編號對齊，已有測試比對）與時間估算都濾掉標記，標記前的空白一併移除；逐字稿編輯區保留原文方便增刪。
- [x] **實測**（Whisper 當聽眾）：帶 `[叹气]`／`[笑]` 與不帶的版本轉寫結果一字不差，標記沒有被唸出來；未轉換的繁體 `[嘆氣]` 也沒被唸出來，所以轉簡體的意義是用模型訓練時的正式寫法，而不是避免被唸。測試 8 條；後端 237/237、前端 965/965、tsc 與 build 通過、已 touch 進入點。
- [ ] **尚未驗證**：標記是否被「演」得清楚需要用耳朵聽（Whisper 不轉寫笑聲與嘆氣聲）；兩段對照音檔在 scratchpad 的 `vocal-tags.wav`／`vocal-plain.wav`。另外 model card 建議以 `--cfg-scale 4` 加強指令遵循，而 audio.cpp 的 `guidance_scale` 預設是 1.0，尚未調整。

## audio.cpp 模型改成「依本機已安裝的模型自動產生選單」（使用者要求，2026-09-24）★ 使用者要求功能，不計入計數

使用者問設定裡要怎麼選 BreezeTTS 2，接著要求不要直接填路徑，而是根據系統中存在的模型自動產生選單。

- [x] **先抓到的 bug**：家族切換帶入的是相對路徑（`models/…`），但後端把路徑原封不動交給 CLI，相對路徑解析不到；而且替換條件是「目前的值等於另一家族的**預設值**」，這台機器實際用的是絕對路徑，所以切到 Breeze 時根本不會換，Breeze 會去載入 Qwen3 的目錄。改成以現有路徑或 CLI 位置推出 `models/` 根目錄，並以家族的套件標記判斷是否屬於另一家族。
- [x] **選單的資料來源**：audio.cpp 自己的套件目錄 `model_specs/<family>.json`，每個套件列出會安裝的檔案；檔案**全部**存在才算已安裝。只有新下載的 Breeze 留有 manifest，之前裝的三個 Qwen3 套件沒有，所以不能只靠 manifest。
- [x] **每個選項給對的值**：Qwen3 給**目錄**（後端靠目錄名切換 CustomVoice／Base／VoiceDesign），單一檔案的家族給**檔案**（Breeze 的 q8_0 與 bf16 在同一個目錄，只給目錄分不出精度），一律絕對路徑。
- [x] **新端點** `GET /api/system/audiocpp/models`（受登入保護，和 voice-ref 同一層），**新元件** `AudioCppModelField`：依家族分組的下拉選單＋「自訂路徑…」；選了模型會**一併設定家族**；清單裡沒有的舊路徑原樣保留；讀不到清單時退回手打路徑並提示怎麼下載。
- [x] **驗證**：在真的瀏覽器裡、不存檔的情況下操作設定頁——選單列出 BreezeTTS 2 Q8_0 與三個 Qwen3 套件，正確認出目前設定是 Qwen3 CustomVoice；挑 BreezeTTS 2 後路徑變成正確的絕對檔案路徑、家族自動切換。測試：後端 4 條、前端 3＋8 條；後端 audiocpp 99/99、前端 968/968、tsc 與 build 通過、已 touch 進入點。

## 整合 BreezeTTS 2，可與 Qwen3-TTS 切換（使用者要求，2026-09-24）★ 使用者要求功能，不計入計數

使用者先問最新版 audio.cpp 是否支援 BreezeTTS 2（答案：支援，v0.8.2 的 `model_specs/breeze_tts.json` 標 `display_name: BreezeTTS 2`、`status: supported`），接著要求完整整合並可在 Qwen 與 BreezeTTS 2 之間切換。

- [x] **查清兩個家族的差異**（讀 audio.cpp 原始碼而不是猜）：Breeze 只有一個 GGUF 套件、沒有內建講者；語音複製是獨立的 `--task clon`；用文字描述聲音則是普通的 `--task tts` 加 `--request-option instruction=…`。最關鍵的是 `src/models/breeze_tts/session.cpp:439` 只讀 option key `instruction`，而 Qwen3 兩個 key 都收——送成 `--instruct` 不會報錯，人設只是完全沒有作用。
- [x] **後端**（[audiocpp.ts](backend/src/services/audiocpp.ts)）：`isBreezeTtsFamily`；`audioCppTaskFor(mode, family)` 依家族決定 task；`audioCppInstructArgs` 依家族決定人設怎麼帶；voice flag 對 Breeze 只接受參考音檔路徑（名字一律不送）；server 模式的「設計聲音需要 CLI」限制改成依家族判斷（Breeze 用普通 tts，server 做得到）。
- [x] **前端**：家族欄位從自由輸入改成下拉（Qwen3-TTS／BreezeTTS 2／其他），切換時一併帶入該家族的模型路徑（已手改過的不覆蓋）；聲音選單先問家族，Breeze 不再列出 Qwen3 的九個講者。
- [x] **文件**：`docs/audiocpp-local-tts.md` 新增 breeze_tts 章節與兩家族對照表、下載指令、設定頁怎麼填。
- [x] **測試**：後端 11 條（家族判斷、task、instruction key、voice flag、三種請求形狀、Qwen3 不受影響），前端 5 條；後端整組 92/92、前端 959/959、tsc 與 build 皆通過、已 touch 進入點。
- [x] **重建並實測（2026-09-24）**：用文件記載的工具鏈（家目錄 CMake、GCC 12、CUDA 12.4、`CUDAARCHS=86`）重建，965 個目標零錯誤，loader 從 44 個變成 96 個並包含 `breeze_tts: tts, clon, vdes`；下載 `breeze_tts_2_q8_0`（4.7 GB）。走 makeslide 自己的程式碼路徑實際合成：人設描述聲音 5.9 秒語音約 9.4 秒、語音複製 3.8 秒約 8.8 秒，Qwen3（vivian）在新版引擎上照常。
- [x] **實測推翻文件**：上游文件把 Breeze 的 `reference_text` 寫成預設為空，引擎實際回 `BreezeTTS clone requires reference_text`。原本的逐字稿檢查是拿「有沒有指令欄位」當 Qwen3 的代理條件，改成明確的 `audioCppCloneNeedsTranscript`（Qwen3、Breeze），錯誤訊息點名正確家族，而且在送出前就擋下。
- [x] **順帶修掉既有 bug（影響所有家族）**：「GPU 不可用」的判斷只要 stderr 出現 `cuda` 就成立，而每次 CUDA 執行開頭都印 `ggml_cuda_init: found 1 CUDA devices`——所以 CUDA 機器上**任何原因**的失敗都會再用 CPU 重跑一次才回報真正的錯誤。改成以 CLI 自己的 `audiocpp_cli failed:` 那行為準、否則忽略啟動訊息；真正的裝置錯誤仍會命中。測試用實際 stderr 釘住。
- [ ] ~~還沒能實測~~（已完成，見上）原記錄：本機的 `audiocpp_cli` 是 2026-08-11 建的，只有 44 個 loader，**不含 breeze_tts**（原始碼已是 v0.8.2，但二進位沒重建）；模型也還沒下載。要實際使用需：重建 audio.cpp（build 設定已是 `AUDIOCPP_MODEL_SET=full`，會包含）＋ `python3 tools/model_manager_v2.py install breeze_tts_2_q8_0 --models-root models`。

## 文字逐行出現的動畫在匯入時不被支援（使用者回報，2026-09-20）★ 使用者回報，不計入計數

使用者指出 `VIUWSnfnsK` 第 8 頁的動畫 2–6 步都沒有變化，原本應該是文字一行一行出現，並推測這種動畫在轉換時不支援。查證後完全屬實。

- [x] **證據**：該頁 7 張影格中第 0–5 張**位元組完全相同**，只有第 6 張不同。讀原始 pptx 的 `p:timing` 後發現六次點擊全部指向同一個形狀 `spid=159`，差別只在 `<p:txEl><p:pRg st="N" end="N"/></p:txEl>`（第 0 到第 5 段文字）。解析器 `parseAnimationSteps` 只讀 `@spid`，段落資訊整個被丟掉。
- [x] **為什麼是「一路空到最後」**：`hiddenShapeIdsForStep` 的規則是「後面任何一次點擊會帶進來的，現在就先藏起來」。六次點擊都帶進 159，於是它被藏到最後一次點擊才出現。
- [x] **修正**：`PptxAnimationTarget` 新增段落層級目標，解析 `p:pRg`；新增 `hiddenParagraphsForStep` 與 `removeParagraphs`（把未揭露的 `a:p` 從形狀的 txBody 裁掉，形狀本身留著）；一行都還沒出現的形狀整個移除，避免留下空文字框；`canRenderFromOriginal` 改用 `isFullyBuiltStep`，否則段落動畫在形狀層級「什麼都沒藏」會被判定成可直接用原檔。
- [x] **順帶修掉通用形式**：可見度規則改寫成「依每個目標自己的事件清單，由這一步之前的最後一次點擊決定」。原本的規則對「同一個東西被兩次進入效果指到」也會藏到最後一次——那正是這次 bug 的一般情況，已補測試。
- [x] **附帶好處**：每一步揭露的文字現在是那一行的內容。先前段落動畫的每一步對旁白模型都只是「沒有文字的圖形」。
- [x] **驗證**：用真實的 pptx 重新推導該頁——文字確實一行一行出現（第 0→4 步每步多一行）。測試 11 條（舊版全數失敗），pptx／step 相關 101/101、tsc 通過、已 touch 進入點。
- [ ] **注意**：該頁最後兩次點擊指向的是**空白段落**（作者把空行也加了動畫），所以那兩步仍然沒有變化，這是投影片本身的內容。另外此修正只影響**之後的匯入**；`VIUWSnfnsK` 現有的影格要重新匯入才會更新。

## 分步頁逐字稿與動畫對不上：模型從來沒看過畫面（使用者回報，2026-09-20）★ 使用者回報，不計入計數

使用者指出 `rYFD1VwStl` 第 8 頁的動畫內容與逐字稿顯然不相當，並問是不是 LLM 根本沒看到正確的動畫。答案是：對，它一張畫面都沒看過。

- [x] **證據**：`stepNarration` 送出的訊息裡沒有任何影像，步驟只用「這一步新出現的**文字**」描述。把第 8 頁當時的輸入重建出來，7 個展開步驟得到的是同一行「畫面新出現『沒有文字的圖形（例如箭頭、方框或連線）』」——因為這一頁每一步新出現的都是圖（機率向量、one-hot、3×3 矩陣、紅框、箭頭），公式在 PPTX 裡也是圖片。模型只好拿整頁文字＋簡報大綱寫成連貫講解再平均切成 8 段。實際動畫第 4 步是「把前兩步加上的向量收回去」，那一段逐字稿卻在講取對數。
- [x] **修正**（依使用者裁示採「首幀＋每步變化區域」）：新服務 [stepFrames.ts](backend/src/services/pptx/stepFrames.ts)——`frameChange` 逐像素比對相鄰影格，算出變化區域的外框，並以「由紙變墨／由墨變紙」的像素數分類成新增／收起／替換（用整塊區域的平均墨水量會被沒變的公式稀釋，實測分不出來，已改成逐像素）；`stepFramePictures` 送出第一張完整畫面加上每一步的裁切圖，數量設上限。匯入時影格早就寫好了（`writePageSteps` 在前、旁白在後），所以不必重算圖。
- [x] **降級**：沒有影格、影格解不開、或該步畫面沒變化的頁面，維持原本的純文字描述；壞掉的單一影格只損失它自己那一張圖。
- [x] **驗證**：在拋棄式副本上重新產生第 8 頁逐字稿——第 6 步的新逐字稿寫出「labels such as zero, one, and one」，`[0 1 1]` 這個值只存在於畫面上，文字管道從來沒有它；第 5、7 步也都對上了矩陣與框選機率。測試 9 條（含接線 1 條先確認修改前會失敗），pptx 與 step 相關 90/90、tsc 通過、已 touch 進入點。
- [ ] **仍可再改善**：一個步驟若同時在相距很遠的位置變化（例如同時畫出箭頭與向量），外框會涵蓋大片區域，前幾步的旁白仍偏向「照著大綱講」而不是照著該步的變化講。之後可考慮改成分離的多個變化區域，或在完整畫面上框出變化處。

## 頁面有評論，全螢幕卻沒有圖示（使用者回報，2026-09-20）★ 使用者回報，不計入計數

- [x] **查證**：`rNo5g9JaYs` 第 31 頁確實有一則未解決評論（今天 03:02 從 AI 導師問答存入），API 的 `has_comment` 也回 true；重新載入後一般畫面與全螢幕四種版面（圖片／字幕／編輯／動畫）都會顯示 💬 徽章。所以徽章本身沒壞。
- [x] **真正的原因**：`has_comment` 是隨簡報資料一起來的旗標，而兩個寫入評論的路徑（AI 導師面板的「存成評論」、側邊欄的留言表單）都只更新自己的局部狀態，沒有回寫 detail。所以當場寫下的第一則評論，要等重新載入才看得到徽章。
- [x] **為什麼全螢幕特別像壞掉**：全螢幕用同一個旗標決定**要不要去抓評論**（`useFullscreenPageComments` 的 `enabled`），旗標是 false 就永遠不抓，那一頁看起來和完全沒有評論的頁面一模一樣。
- [x] **修正**：PlayPage 新增 `setPageHasComment(pageNumber, has)` 就地改 detail，兩個寫入路徑寫完就打開旗標，刪到剩零則就關掉。守門測試 4 條（3 條先確認修改前會失敗）。
- [x] **驗證**：在拋棄式副本上實際操作——送出留言後不重新整理，一般畫面立刻出現 💬，接著進全螢幕顯示「💬1」。前端 1147/1147、tsc 與 build 通過。

## AI 導師看不到學生所在頁（使用者回報＋截圖，2026-09-20）★ 使用者回報，不計入計數

使用者在 `rNo5g9JaYs` 第 31 頁問「這一頁還有哪些運算子或函式有同樣問題」，導師回答它沒有第 31 頁的文字或逐字稿，請使用者自己貼上。

- [x] **量出真正的規模**：`/pages/:n/ask` 的語料是把每一頁的頁面文字與逐字稿依序串起來，再從尾端截到 `ASK_DECK_CORPUS_MAX_CHARS`（14,000）。這份簡報的語料實測 **100,810 字元**——也就是提示詞裡只有第 1–5 頁，學生所在的第 31 頁連同其後全部被截掉。
- [x] **第二層原因：提示詞說謊**。系統提示詞寫「你會獲得整份簡報所有頁面的頁面文字與逐字稿」。模型其實握有 `get_page_text`／`get_page_script`／`get_page_image` 唯讀工具，但被告知「所有頁面都給你了」的模型不會去找，只會判定那一頁不存在、轉頭向學生要。
- [x] **新服務** [askCorpus.ts](backend/src/services/askCorpus.ts)：`buildAskCorpus` 先無條件保留學生所在頁（即使它自己就超過整個預算），再以它為中心向外擴散花掉剩餘預算，最後依頁碼排序輸出；`describeCorpusCoverage` 把沒附上的頁碼以區間（如「1–26、36」）列出，並明講可以用工具讀取、不可以向學生索取。系統提示詞同步改成「部分或全部頁面」。
- [x] **驗證**：對同一份簡報同一頁送出同一個問題，導師改為直接用第 31 頁的內容作答（in-place 操作覆寫 autograd 需要的資料），不再要求貼上頁面。守門測試 8 條（含端點接線 1 條先確認修改前會失敗）；ask／tutor 相關 76/76、tsc 通過，已 touch 進入點。
- [ ] **未處理**：14,000 的預算沒有調整——現在錢花在對的地方（所在頁與鄰頁約 9 頁），但長簡報的跨頁問題仍得靠模型自己呼叫工具補讀。若之後發現工具呼叫太頻繁，可再考慮提高上限。

## 有元素的頁面：換底圖＋AI 微調元素位置來美化（使用者要求，2026-09-20）★ 使用者要求功能，不計入計數

使用者問：頁面上已經有文字或其它元素時，能不能換一張底圖、再把元素微調到合理位置來美化，而且元素要維持可編輯。查證後「換底圖」那一半本來就有（`replace-image` 的 `mode=base` 會把新圖當底圖、元素重新合成上去），缺的是排版那一半；使用者裁示連 AI 生成背景一起做。

- [x] **新服務** [pageElementsBeautify.ts](backend/src/services/pageElementsBeautify.ts)：`buildBackgroundPrompt`（要求「絕對不能有文字」、中央與左上留白、依這一頁的文字決定主題）、`proposeElementLayout`（視覺模型看新底圖與元素清單，回傳每個 id 的 xPct/yPct/widthPct/heightPct 與文字的 fontSize／color，形狀照抄既有的 `cutoutPlacement.ts`）、`applyElementLayout`（純函式，只允許動幾何與文字的字級顏色；文字內容、元素型別、圖片素材一律沿用原值）、`ensureReadableText`（讀新底圖在每個文字框底下的亮度，對比不足就翻成黑或白）。
- [x] **數值規則**：位置可以夾進畫布（x=-5 代表「貼左緣」，夾住就是照辦），但尺寸與字級不合理就整項忽略、沿用原值——測試先抓到把 `fontSize: -20` 夾成最小值 12 的錯誤設計，改掉。
- [x] **新端點** `POST /pages/:n/elements/beautify`（background／relayout 可各自開關）與 `/beautify/undo`。動任何東西之前先存還原點（底圖＋元素成對），存不起來就整個中止；兩半各自降級（背景失敗仍用舊圖排版、排版失敗元素留在原位），失敗以 `warnings` 回報而不是整個請求失敗；復原一次用掉還原點。GET elements 多回 `has_beautify_undo`。
- [x] **前端**：元素分頁「更換底圖」旁新增「✨ AI 美化排版」展開面板（風格提示、兩個勾選、進行中提示）與「↩ 復原美化」；送出前先把草稿存檔（否則 AI 排的是舊版元素），結果也記進編輯器自己的 undo stack，換頁時清掉上一頁的美化狀態。
- [x] **驗證**：用拋棄式副本實測——生成背景 21 秒、兩個元素都被移動並改成在深藍底上看得見的亮色、文字內容完全沒被改寫；另一輪只做重新排版再復原，元素完全回到原狀、還原點用掉後再按回 409。測試 12 條（服務 8＋端點 6 的其中 6＋前端 4，關鍵案例先確認修改前會失敗）；後端 39/39、前端 1143/1143、tsc 與 build 皆通過，已 touch 進入點。
- [ ] **已知限制**：重新整理頁面後「復原美化」按鈕會消失（還原點檔案還在，只是 UI 狀態沒有持久化）；線段元素不參與重新排版（它是兩個端點而不是方框，照搬會把底線拉離文字）。

## 複製簡報後，加在頁面上的文字溶進背景且大小不對（使用者回報＋截圖，2026-09-20）★ 使用者回報，不計入計數

使用者比對 `rNo5g9JaYs` 第 23 頁與其副本 `gRUWNUu3Kz`：副本的文字變成烤進圖片裡，而且比原本小很多。那一頁不是 React 頁，是一般圖片頁加上文字圖層（page elements）。兩個各自獨立的 bug 剛好在同一頁相遇。

- [x] **複製簡報漏帶 `elements_path`**：`duplicate` 的頁面 INSERT 是手寫欄位清單，從來沒跟上這個欄位（檔案有複製到磁碟，只有資料庫沒記錄）。副本因此找不到文字圖層，退回顯示合成好的 `<uid>.jpg`——文字看起來就「溶進背景」。順帶補上 `page_notes` 與 `page_prompt`（同樣是作者寫的內容），`chat_history_json` 明確不複製並寫進測試的例外清單。
- [x] **合成圖的行內樣式被字型名稱的引號截斷**：`buildPageElementsDocument` 用字串組 `style="…"`，而字型堆疊本身含雙引號（`"Noto Sans CJK TC", sans-serif`），屬性在那裡就結束了——`font-size`、`font-weight`、`text-align`、`line-height`、垂直對齊全部掉光，於是每個烤出來的文字元素都變成瀏覽器預設的 16px 加預設字型，約為畫面上的三分之一。改成所有屬性值都經過逃脫。這個 bug 影響所有烤出來的合成圖（匯出、AI 讀圖、縮圖都讀這張）。
- [x] **驗證**：用修正後的程式碼重新合成該頁，和畫面上的樣子一致（字級、字體、灰底程式碼區塊都相同）。守門測試：合成 HTML 的 style 屬性必須完整（3 條）、資料表的每個欄位不是被複製就是寫在「刻意不複製」清單裡（2 條，下次加欄位忘了補就會紅）。五條都先確認修改前會失敗；page-elements 與 duplicate 相關 31/31，後端 tsc 通過，已 touch 進入點讓 3000 重新載入。
- [ ] **既有資料尚未修復（待使用者決定）**：`gRUWNUu3Kz` 11 頁、`BcKzUSBJyb` 1 頁的 `elements_path` 仍是空的（磁碟上檔案都在）；`rNo5g9JaYs` 11 頁、`8tmL1rvX_s`、`geFwNJHr4l` 各 1 頁的合成圖仍是壞字級烤出來的。

## 動畫頁播完不會接下一頁（使用者回報，2026-09-20）★ 使用者回報，不計入計數

使用者回報 `gRUWNUu3Kz` 第 4 頁的動畫全部播完後會停住，而不是播下一頁。

- [x] **實測重現並排除逐步播放的嫌疑**：以擁有者身分在無頭 Chrome 播該頁，把每一步快轉到接近結尾。四段動畫依序播完（`steps/0..3/audio`），最後一步播到底後 `paused`，停在第 4 頁。但同一份簡報的第 2 頁（純圖片頁）也一樣停住，所以和動畫、分步頁都無關。
- [x] **真正原因是徽章說謊**：面板上那顆徽章只看 `classroomMode`——上課模式關著就一律顯示「連續播放」，完全不管真正決定換頁的 `autoAdvance`。而 `getStoredAutoAdvance()` 在沒設定過時回傳 `false`，也就是全新瀏覽器預設**不會**自動換頁。實測確認：全新設定檔的徽章寫「連續播放」，播放設定對話框裡的「自動播放下一頁」卻是 OFF。使用者在動畫頁上最容易發現，因為分步會一段接一段跑完、然後整個停掉，看起來就像那一頁壞了。
- [x] **依使用者裁示修正**：`getStoredAutoAdvance()` 預設改成開啟（只有明確存成 `0`／`false` 才停，已手動關掉的人不受影響）；徽章改成三種狀態——上課模式／連續播放／播完停在本頁，兩個語系都加了字串。
- [x] **驗證**：全新瀏覽器的設定顯示 ON，第 4 頁四段動畫播完後一路往下播到第 14 頁沒停；把設定關掉時徽章顯示「播完停在本頁」。守門測試 2 條先確認修改前會失敗；前端廣泛套件 1139/1139、tsc 與 build 皆通過。

## 從圖片頁進入 React 頁仍會閃（使用者回報＋截圖，2026-09-16）★ 使用者要求，不計入計數

- [x] **根因一：海報是新建的 `<img>`，要重新載入**。使用者截圖是深藍底加左上角一個破圖示。實測證實 Chrome 對「載入中」的 `<img>`（即使 `alt=""`）會畫細灰框和角落圖示。舊版海報在 ReactSlideFrame 裡新建一個 `<img>`：本機快取是熱的所以量不到，但圖片端點 `max-age=300`，一頁講幾分鐘後快取就過期，遠端連線下新元素得重新下載，下載期間就露出這個樣子。改成把海報放在 SlideRenderer React 分支外框的**第一個子元素**，也就是圖片分支放 `<img>` 的位置，React 因此沿用前一頁那個已載入、正在顯示的節點。萬一不是沿用的節點（例如前一頁是 GSAP 動畫頁），未載入完成前隱藏。
- [x] **根因二：框的尺寸在第一幀之後才量**。`useEffect` 在瀏覽器繪製後才執行，所以新掛上的框第一幀以 1920×1080 排版，海報被推到下半截、被裁掉。改用 `useLayoutEffect`。
- [x] **驗證**：重新量測時關閉快取並加 400ms 延遲，模擬過期重抓。逐 rAF 追蹤顯示海報都是舊節點、從未處於載入中，1080 那一格消失。全螢幕 圖片→React（4→5、12→13）含慢網路 0 異常，React→React（8→9）含慢網路 0 異常。守門測試 2 條在舊版會失敗；前端 play／components／lib 套件 1077/1077。
- [ ] **未處理，待使用者決定**：一般畫面的圖片頁刻意用縮圖（原生 749×421，`w-auto h-auto` 不放大），React 頁則填滿面板寬（896×504）。所以兩種頁面互切時會縮放一圈，這是尺寸設計不一致，不是載入問題。

## 測驗「合併課後輔導」並在分數下載加兩欄（使用者要求，2026-09-23）★ 使用者要求功能，不計入計數

使用者要求：在測驗加一個合併課後輔導按鍵，自動檢查每一個人的課後輔導記錄，記錄當時答題數和能力落點，合併入測驗記錄，下載時加上這兩個欄位。分支 `feat/quiz-merge-tutor` → master／worktree/demo16。

- [x] **後端**：`POST /api/pdfs/:id/quizzes/:quizId/merge-tutor`（僅擁有者，`hasOwnerAccess`，與課後輔導使用記錄同一條界線）。`quiz_attempts` 新增 `tutor_answered`／`tutor_level_estimate`／`tutor_merged_at` 三欄（additive migration），作答記錄 API 帶出這三欄。
- [x] **比對只用登入帳號**：測驗的 `client_id` 是同步連線 id、輔導的是瀏覽器 viewer id，demo16 上 208 筆作答沒有一筆對得上；作答全部都有 `sub`。未登入的作答留空；登入但沒做過輔導記 **0 題**（與「沒合併過」的空白區分）。
- [x] **能力落點＝最近 10 題（跨輪次）**，公式與練習中的難度評估相同（`estimateAbility`）。不取最後一次存下的評估：評估只在每滿 10 題產生，之後再練就過時，未滿 10 題則根本沒有。
- [x] **是快照**：存在作答列上，學生之後再練不會改變成績單，老師再按一次才更新。只做輔導、沒作答這份測驗的人不加列，合併結果訊息中告知人數。
- [x] **下載分數**：總分之後、備註之前加「課後輔導答題數」「課後輔導能力落點」（英文 Practice answered／Practice ability level），一律出現，沒合併過為空白。
- [x] **前端**：測驗歷史標題列「合併課後輔導」按鈕（僅 `is_owner`），完成後顯示合併筆數、未登入筆數、只做輔導的人數並重新載入記錄；每筆作答旁顯示「輔導 N 題・L3.8」徽章（滑過顯示合併時間），標題下顯示最近一次合併時間。
- 測試：後端 `quiz-score-sheet` 新增 2 條（跨輪次最近 10 題落點＝3、非擁有者 403、未登入留空、快照不隨後續練習改變、重新合併更新為 3.2、沒練習記 0、不存在的測驗 404）並更新 3 條表頭斷言，連同輔導相關 81/81；前端純函式 1 條＋接線守門 2 條，相關 69/69；兩邊 `tsc`、`vite build` 通過。demo16 真實資料唯讀試算：`PnefnAntiK` 小考 26 人中 6 人有練習（2–56 題、L1.8–5），另 5 人只做輔導；`TNQ62wZM_z` 27 人中 2 人。
- 未做：沒有自動合併（交卷或下載時自動更新）——使用者要的是「當時」的數字，所以保留成手動按鍵。

## 測驗交卷自動下載作答證明 PDF、交卷前提醒未作答（使用者要求，2026-10-07）★ 使用者要求功能，不計入計數

使用者要求：測驗時學生上傳答案後，自動把答案產生一個 PDF 下載到手機或電腦，讓學生當成上傳證據；有未作答的題目要先提醒學生確認再上傳。分支 `feat/quiz-answer-receipt-pdf` → master／worktree/demo16。

- [x] **作答證明 PDF**（`frontend/src/lib/quizReceiptPdf.ts`）：交卷上傳成功後在前端用 canvas 以裝置字型繪製（中文不必嵌字型），每頁 A4 一張 JPEG，再用最小 PDF 結構（DCTDecode）包起來，不加新依賴。內容：測驗與簡報名稱、學號／姓名、伺服器收件編號與收件時間、本檔產生時間、場次與裝置代號、已作答題數、未作答題號、作答 SHA-256 指紋，以及每題題目、所有選項（選擇的以 [X] 綠色粗體標示）、問答題已上傳照片張數。檔名 `quiz-receipt-<測驗>-<學號>-<時間>.pdf`。
- [x] **觸發點**：所有交卷路徑（完成作答、違規自動交卷、倒數結束、公布答案、老師結束測驗）都經過 `submitFollowerAttempt`，成功即自動下載；重試後仍失敗也會產生一份標明「上傳狀態：未確認」的 PDF，讓學生有東西交給老師。同一次作答只會下載一次（沿用既有的去重）。
- [x] **已完成／已鎖定畫面**：顯示已下載的檔名與「下載作答證明 PDF」按鈕（自動下載被瀏覽器擋掉時可再按）。
- [x] **交卷前提醒**：「完成作答並離開」的確認框列出未作答題號（選擇題看有無選項，問答題看是否已上傳照片——`EssayAnswerUploader` 新增 `onUploaded` 回報張數），改為琥珀色警告，按鈕變成「回去作答」與「確認，仍要交卷」；確認框也說明交卷後會自動下載 PDF。
- [x] **順手修正**：作答中的學生原本看不到頁面訊息（`message` 只在編輯區顯示），上傳失敗的提示等於沒出現；現在作答區下方也會顯示。
- 測試：`quizReceiptPdf.test.ts` 8 條（未作答判定、證明內容、未確認標記、Markdown 去除、換行、PDF xref 位移正確、指紋穩定、檔名）、`quizAnswerReceiptWiring.test.ts` 4 條；相關套件 46/46、`tsc` 通過。另用無頭 Chromium 實際跑 canvas 產出 3 頁 PDF，`pdfinfo` 讀取正常、轉圖確認中文、換行、分頁與頁碼正確。demo16 已 fast-forward 並重建前端（純前端改動）。
- 未做：沒有在實體手機（iOS Safari／Android Chrome）上實測自動下載；iOS 可能改成開啟預覽，所以保留了手動下載按鈕。題目中的 LaTeX 以原始文字呈現（例如 `$\alpha$`），沒有排版成公式。

## 分步頁的字幕跑在語音前面（使用者回報，2026-09-20）★ 使用者回報，不計入計數

使用者回報（`rYFD1VwStl` 第 5 頁，8 步）：第 1 步的語音才播到 00:03／00:27，字幕已經是第 2 步的旁白。分支 `fix/step-page-caption-script` → master／worktree/demo16。

- [x] **原因**：分步頁一次只播「目前這一步」的音檔（`playableStepAudioUrl`），但字幕仍拿**頁層級逐字稿**切句——而分步頁的頁層級逐字稿是各步接起來的全文——再平均攤到這一步的音檔長度上。8 步的句子全部壓進第 1 步的 27 秒，第 3 秒（約 11%）自然就落在第 2 步的文字。先前把「這頁有沒有語音」從頁層級改成看步驟時，字幕這一半沒有一起改。
- [x] **修正**：新增 `spokenScriptFor(page, step, pageScript)`（`playableStepAudioUrl` 的對應函式：正在播的那段語音實際唸的字），`PlayPage` 的切句改用它；沒有旁白的步驟就沒有字幕（理由和它沒有語音一樣，不退回整頁）。分步頁一律不採用 Whisper 時間軸——那是對頁層級音檔對齊的。`currentScript` 不動，編輯與版本紀錄仍是頁層級那一份。
- 測試：`pageAudio.test.ts` 新增 3 條（含回報情境重現：同一段 27.9 秒，用步驟旁白時每個時間點的字幕都屬於第 1 步；用整頁逐字稿時第 20 秒已在唸第 2 步）＋接線守門 1 條；播放頁相關 214/214、前端 `tsc` 與 `vite build` 通過。
- **未能在原簡報上驗證**：`rYFD1VwStl` 不在這台機器（demo16 與本機主 repo 的資料庫、storage 都沒有），是從程式邏輯與截圖上的數字（00:03／00:27、字幕內容為第 2 步）確認的。那一台安裝需要 pull master 並重建前端才會生效。

## 語音合成進度的剩餘時間估計不合理（使用者回報，2026-09-20）★ 使用者回報，不計入計數

使用者截圖：第 4 頁語音合成中、第 5/7 段、進度條約 57%，卻顯示「已 62 秒，約剩 654 秒」（524 個英文字、估計朗讀 3:45）。分支 `fix/audio-progress-estimate` → master／worktree/demo16。

- [x] **原因一：工作量用「字元數」計**（預設 0.1 秒／字元）。這只對中文成立——英文一個字五、六個字元，朗讀時間卻只相當於一個半中文字，所以英文頁會被高估好幾倍。和先前逐字稿編輯區「2499 字 → 10:25，實際兩分半」是**同一個錯**，那次只修了前端的 `speakingTimeEstimate.ts`，後來新增的進度估計又犯了一次。而且學到的速率是各語言混在一起的移動平均，同一台機器中英文都配音時，這個數字對兩邊都不準。
- [x] **原因二：已完成的段落沒有用來修正估計**。4/7 段只拿去墊高進度條，剩餘時間仍照一開始的估計倒數，所以畫面上兩個數字互相矛盾。
- [x] **修正**：工作量改為「語音秒數」（`speechSeconds()`：CJK 逐字 4 字／秒、其餘逐詞 140 字／分，與前端逐字稿估計同一組數字）；速率改為「每秒語音要花幾秒合成」，預設 0.4（＝舊預設對中文的意義）。每段完成時回報已合成的文字，估計改跟這一頁的實測速度——依已完成比例加權，做完五分之一後完全採信（開頭一個很短的段落大半是啟動成本，不能照單全收）；重試時從重試那一刻重新量，不把失敗那次的時間算成速度。
- [x] **速率檔換檔名** `tts-synthesis-rate.json`：舊的 `tts-throughput.json` 存的是秒／字元，單位不同，讀進來每個估計都會短四倍。舊檔留著不讀（demo16 上本來就還沒產生）。
- 測試：`audio-progress.test.ts` 7/7（新增 3 條：中英文同一句話的語音秒數相近而字元數差三倍以上；**回報情境重現**——初始估計落在 60–130 秒而不是 716 秒，62 秒做完 4/7 後修正為約 108 秒；實測覆蓋錯誤速率、短開頭只微調、重試重新量），語音合成相關 71/71、前端 `audioProgress` 4/4、後端 `tsc` 通過。API 形狀不變（`chars` 保留），前端邏輯不必改。
- 未做：只有一段的頁面（沒有語氣標記、單一講者）沒有段落可量，仍然只靠學到的速率；audio.cpp 這類單一行程的引擎頁內也拿不到更細的進度。

## 課後輔導測試：擁有者可看使用記錄與整體統計（使用者要求，2026-09-20）★ 使用者要求功能，不計入計數

使用者要求：課後輔導測試的結果，owner 要可以看到使用的記錄；追加：除了個別使用者的使用時間長度，還要整體的使用統計，包括每週／每月／全部的使用次數和時間。

資料其實一直都有存（`tutor_quiz_sessions`／`_questions`／`_assessments`），缺的只是給擁有者的檢視。分支 `feat/tutor-quiz-usage` → master／worktree/demo16。

- [x] **後端**：`GET /api/pdfs/:id/tutor-quiz/usage?tz=`（整體統計＋每位使用者與其各輪摘要）、`GET …/usage/sessions/:sid`（某一輪的逐題內容、學生選的答案、正解與難度評估，點開才載入）。統計邏輯是純函式 [tutorQuizUsage.ts](backend/src/services/tutorQuizUsage.ts)。
- [x] **「使用時間」怎麼算**：沒有存時長，從一輪練習留下的時間點（開始、每題出題、每題作答）推算——相鄰間隔加總，**超過 10 分鐘的間隔不計**。直接用「最後更新 − 建立」會把隔天續答中間的一整晚算進去；`updated_at` 也刻意不當事件（結束練習會更新它，而按結束前人可能早就離開）。demo16 實測：第 10 輪「更新 − 建立」是 2 分 46 秒，實際操作 7 秒。
- [x] **週／月分桶**：依瀏覽器時區（`tz`，亂填退回 UTC），週一起算。**使用次數算在開始那一期**（一輪只算一次）；**答題數與時間算在發生那一期**（跨週續答的部分屬於後一週）。各列最近 12 期、只列有使用的期別；「全部」不受期數上限影響。
- [x] **同一個人的判定**：登入者用 `sub`（換裝置仍是同一人），未登入者只能用裝置代碼，顯示為「匿名（末 6 碼）」。
- [x] **權限用 `hasOwnerAccess` 而不是 `canEditPdf`**：`public_editable` 的簡報任何登入者都能編輯，但不該因此看到全班的姓名與逐題作答。學生本人也不能走這條路（會看到未作答題的正解）。前端按鈕只在 `detail.is_owner` 時顯示。
- [x] **學生代碼只讀帳號自己的設定**（新增 `getAccountOwnUserCode`）：走 `getRuntimeAiSettings()` 會退回全域 `.env` 的 `USER_CODE`，沒填代碼的人會全部被標成同一個代碼。
- [x] **前端**：「課堂互動」分頁的課後輔導測試區塊多一顆「📊 使用記錄」（僅擁有者）。視窗上半是整體統計（四格總覽＋每週／每月／全部切換表：次數、人數、答題數、正確率、使用時間、平均每次），下半是個別使用者（姓名、代碼、次數、使用時間、答題數、正確率、目前難度、最後使用），點開看各輪，再點開看逐題。中英文語系各 47 鍵。
- 測試：後端純邏輯 7 條（閒置門檻、隔天續答、時區與週一起算含跨年、合併規則、跨週分桶與各期加總＝全部、期數上限與空資料、評估落點）＋路由 2 條（擁有者拿得到姓名／代碼／時間／逐題；非擁有者、學生本人、未登入在 `public_editable` 下一律 403，跨簡報 404，壞時區不 500），輔導測驗相關 3 檔 63/63；前端顯示函式 5 條＋接線守門 2 條，連同 i18n 守門 65/65；兩邊 `tsc`、前端 `vite build` 通過。以 demo16 真實資料唯讀驗證（兩份簡報 12 輪、42 題）數字合理。
- 未做：沒有 CSV 下載（測驗分數有，這裡先只做畫面）；匿名使用者換瀏覽器會被算成不同人（沒有可靠的辦法合併）；各期的秒數各自四捨五入，加總可能與「全部」差 1–2 秒。

## demo16 後端因 inotify 名額用盡（ENOSPC）不斷重啟（使用者回報，2026-09-18）★ 使用者回報，不計入計數

使用者貼上 `makeslide.service` 的 log：`tsx watch` 在監看 `node_modules/music-metadata/...` 時 `ENOSPC: System limit for number of file watchers reached`，後端起不來，systemd 每隔幾秒重啟一次（15 分鐘內 22 次，5174 連不上）。

- [x] **原因一（程式碼，已修）：`tsx watch` 在監看 hoist 到根目錄的 `node_modules`**。tsx 內建的 `**/node_modules/**` 忽略規則是相對於 cwd（`backend/`）展開的，而 npm workspaces 把依賴放在**根目錄**的 `node_modules`，不在 `backend/` 底下，規則永遠比對不到——伺服器 import 的每一個依賴檔各佔一個 watch。`backend/package.json` 的 `dev` 改為 `tsx watch --exclude "../node_modules/**" src/server.ts`。實測：只 import music-metadata 的腳本 80 個 watch → 1 個；demo16 後端啟動後整個監看行程 191 個（全是 `backend/src`）。
- [x] 守門測試 `backend/test/dev-watch-excludes-hoisted-deps.test.ts` 1/1。分支 `fix/tsx-watch-hoisted-node-modules` → master／worktree/demo16。demo16 fast-forward 後由 systemd 的下一輪重啟自動套用（`start.sh` 會重建前端），22:16:31 起 0 次 ENOSPC、`https://127.0.0.1:5174/` 回 302。**這次 fast-forward 同時把先前「未同步 demo16」的 origin/master 合併（PPTX 匯入、React 頁進場修正）帶上去了。**
- [ ] **原因二（系統設定，需要 sudo，待使用者處理）：上限其實從未調高**。`/etc/sysctl.conf` 第 69、71 行寫成 `nfs.inotify.max_user_watches = 524288`——多了一個 `n`，這個鍵不存在，所以上限一直是預設的 65536；而 VSCode server 的檔案監看（兩個行程 48,695＋15,341）就吃掉約 64,000。修法：把兩行改成 `fs.inotify.max_user_watches = 524288` 後 `sudo sysctl -p`（或立即生效：`sudo sysctl fs.inotify.max_user_watches=524288`）。沒修的話，任何需要監看的工具（vite、其他 worktree 的 dev server）仍會撞到同一面牆。
- 更正：下方「`tsx watch` 只對進入點有反應」一節寫的「不是 inotify 名額問題：上限 65536，實際使用量個位數」不成立——當時量的不是整台機器的用量。名額逼近上限時 watch 加不上去，很可能正是「只有進入點會觸發重載」的原因；這次沒有在線上服務重啟驗證（重啟會丟掉進行中的同步 session），下次後端改動時可順便確認 touch 非進入點檔案是否會重載。
- [x] **已驗證（2026-09-20）**：把 master 同步到 demo16 時 `server.ts` 沒有變動，只有 route／service／worker 檔案變了，後端子行程仍在 fast-forward 後數秒內自行重載（08:36:54），新路由 `GET /api/pdfs/:id/audio-progress` 隨即可用。也就是排除 `node_modules` 之後 `tsx watch` 對非進入點檔案恢復正常，**不必再每次 `touch backend/src/server.ts`**——但同步後仍應比對子行程啟動時間確認。

## 下載測驗逐題分數（使用者要求，2026-09-18）★ 使用者要求功能，不計入計數

使用者要求：在測驗歷史紀錄加上下載分數的功能，把每個學生的逐題分數下載下來，姓名和代碼都要有，並加上總分欄位。

- [x] **原況**：唯一的匯出是整份簡報的 `quiz-results.csv`，一列一次作答，內容是整塊 `answers_json`——沒有姓名、沒有逐題分數，老師要成績表只能自己照答案重算。
- [x] **新端點** `GET /api/pdfs/:id/quizzes/:quizId/scores.csv`（[quiz-results-csv.ts](backend/src/routes/pdfs/quiz-results-csv.ts)），一次作答一列：姓名、代碼、作答時間、第 1～N 題得分（標題帶該題滿分）、總分。計分是純函式 [quizScoreSheet.ts](backend/src/services/quizScoreSheet.ts)。只有可編輯簡報的人能下載（表上有全班姓名），公開測驗的學生拿到 403。
- [x] **數字要跟產品其他地方一致**：選擇題逐題用伺服器評分用的同一組 `normalizeQuestionScores`／`calcQuestionScore`；總分的選擇題部分用**未四捨五入**的值加總再 round、clamp，與 `computeAttemptScore()` 完全相同——否則三題全對會印出 99.99 而不是 100。問答題本來就不在存下的作答分數裡，這裡從 `quiz_essay_answers` 補上，規則同批改面板（老師分數優先，否則 AI 分數），以 session＋client 對應，重考不會撿到前一次的成績。未評分的問答題**留空**（放文字會讓 Excel 的 SUM 壞掉），並在「備註」欄註明總分是暫定的。
- [x] **用 demo16 真實資料唯讀驗證時抓到的差異**：選擇題測驗的 118 次作答中有 10 次總分與資料庫存的不同，**全部**是「測驗在作答後被修改過」，修改後才作答的全數一致。逐題欄位只能照現在的題目算，所以總分跟著欄位走（否則加不起來），但這些列的備註會寫出「題目在作答後修改過；作答當時記錄的分數為 X」，老師看得到歷史紀錄畫面那個數字為什麼不同。修正後重跑：128 列、10 列被標註、0 列「不一致卻沒標」。
- [x] **其他細節**：姓名與代碼是學生輸入的文字，經共用的 `csvEscape` 防公式注入（測試用 `=HYPERLINK(...)` 的代碼驗證）；CSV 帶 BOM 讓 Excel 正確顯示中文；標題跟著介面語言（`lang=zh-TW|en`）；作答時間依瀏覽器時區（`tz`，驗證失敗退回 UTC）輸出成 `YYYY-MM-DD HH:mm:ss`，試算表會認成日期。「備註」欄只在有東西要說時才出現。
- [x] **前端**：歷史紀錄面板標題列、「關閉」旁邊加「下載分數」按鈕（[QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx)），只有可編輯的老師且已有作答時才顯示。
- 測試：後端 [quiz-score-sheet.test.ts](backend/test/quiz-score-sheet.test.ts) 12 條（7 條純函式：逐題與總分、全對等於 100、未作答計 0、問答題老師優先與未評分、重考對應、作答後改題的標註、問答題不誤判；5 條路由：姓名／代碼／時區／公式注入的整列比對、改題備註、英文標題、學生 403、跨簡報 404）；前端 [quizScoresCsvUrl.test.ts](frontend/src/lib/api/quizScoresCsvUrl.test.ts) 3 條。相關既有測試 quiz-results-csv／quizzes／quizScoring 43/43、i18n 通過，前後端 tsc 通過。依 CLAUDE.md 未跑完整套件。
- 未做：一列是一次作答，同一個學生考多次就有多列（每列有作答時間可篩選），沒有合併成「每人一列」——要取最高、最後一次還是平均，是老師的評分政策，留給使用者裁示。**沒有在瀏覽器實際點過下載**：demo16 擋在 Google 登入後，自動化進不去；已確認 demo16 後端在合併後重啟、前端 bundle 含新端點。

## 首次畫面選語言時介面與內容語言一起切並寫回帳號（使用者要求，2026-09-07）★ 使用者要求變更，不計入計數

使用者要求：「在註冊後的首面選擇英文，整個界面的設定界語言和輸出語言自動變成英文。」

- [x] **原況**：註冊後第一個畫面是 [ApiKeyRequiredDialog.tsx](frontend/src/components/ApiKeyRequiredDialog.tsx) 的 API key 引導對話框，右上角有語言切換鈕。它只改 localStorage 的**介面語言**，刻意不動生成內容語言（原註解寫明），也不寫回帳號設定。更糟的是 [SettingsPage.tsx](frontend/src/pages/SettingsPage.tsx) 載入時以伺服器的 `ui_language`／`content_language` 為準並回寫 localStorage，所以在對話框切成英文後一進設定頁就被蓋回中文——「整個界面」看起來沒真的換成英文。
- [x] **改成一鍵選定工作語言**：新增 [languageChoice.ts](frontend/src/lib/languageChoice.ts) 的 `applyLanguageChoice(language)`——先把介面語言與內容語言都存成所選語言（畫面立即切換），再以 `PATCH /api/system/ai-settings` 把 `ui_language`／`content_language` 寫回帳號（該路由本來就是部分更新，非 admin 也能改語言）。伺服器寫入失敗時介面維持已切換、回傳 false，使用者仍可到設定頁確認。對話框改呼叫它，並更新註解。
- 測試：[languageChoice.test.ts](frontend/src/lib/languageChoice.test.ts) 3 條（注入假的 store／persist）——兩個語言都設成所選語言、有寫回帳號且欄位正確、先本機再伺服器且伺服器失敗不拋錯。前端 tsc 通過；既有 i18n helper 測試照過。
- 未做：設定頁裡各自的介面／內容語言下拉維持獨立，沒有連動（那裡本來就是給人分開調的）。

## 設定頁只顯示所選供應商的欄位（使用者要求，2026-09-07）★ 使用者要求變更，不計入計數

使用者要求：「在設定頁面中，請根據選擇的 provider 顯示適當的欄位。沒有使用的 API key 或設定欄位不要出現。」

- [x] **原況**：[SettingsPage.tsx](frontend/src/pages/SettingsPage.tsx) 的 AI 分頁把四家的 API key、兩個 base URL、每家的 LLM／TTS model、三家的雙講者設定、整段 audio.cpp 引擎設定全部一次列出，共約 40 個欄位；選 Gemini 的人照樣看到 OPENAI_API_KEY、CGU_AIR_BASE_URL、OpenRouter 講者與 audio.cpp 的 CLI 路徑。
- [x] **顯示規則抽成純函式** [providerFieldVisibility.ts](frontend/src/pages/settings/providerFieldVisibility.ts)：以四個下拉（主要／備援 LLM、主要／備援 TTS）的選擇決定——**金鑰與 base URL** 只要該供應商出現在任一角色就顯示；**LLM model（含 CGU Air 影像模型）** 跟著 LLM 兩個下拉；**TTS model、講者、audio.cpp 引擎設定** 跟著 TTS 兩個下拉。備援供應商算「有選」，空字串永遠不算。
- [x] **隱藏不等於清掉**：state 與存檔 payload 完全沒動，藏起來的值照樣送出，切回去時還在（既有 [SettingsPage.save.test.ts](frontend/src/pages/SettingsPage.save.test.ts) 對 payload 的檢查照過）。JSX 只是把各供應商的欄位分組包進條件式；順帶把「OpenAI TTS Model」從 Gemini 講者前面搬到 OpenAI 講者旁邊，同一家的東西才在一起。
- [x] **加一個「顯示所有供應商的設定欄位」勾選框**當逃生口：兩種情境需要它——(1) 想先填好另一家的 key 再切換；(2) **語意搜尋的向量化固定用 OpenAI key**（[embeddings.ts](backend/src/services/embeddings.ts) 直接 `getOpenAIClient(accountId)`，不看所選供應商），沒選 OpenAI 的人若完全藏掉 OPENAI_API_KEY 就沒地方填。提示文字有寫明這點。
- 測試：[providerFieldVisibility.test.ts](frontend/src/pages/settings/providerFieldVisibility.test.ts) 5 條——只顯示所選、金鑰跟任一角色而 model 只跟自己的角色、備援算有選、空字串不顯示、showAll 全顯示。前端 tsc 通過；e2e 沒有依賴這些欄位常駐（`stack.ts` 只是透過環境變數塞假 key）。
- 未做：勾選框狀態不記憶（重新進頁面回到只顯示所選）；沒有 component-render 測試（專案沒有這種 harness，與既有作法一致）。
## 動畫頁的長度改成「整頁預算，由 AI 依內容分配」（使用者回報＋裁示，2026-09-13）★ 使用者要求，不計入計數

使用者回報第 8 頁：字數設 500，結果每一段動畫都寫了 500 字（實測每步約 1400 字元、90 秒，整頁 6880 字元約 8 分鐘），並指出「500 通常是給一般頁面用的；有動畫的頁面應該依動畫數量與整頁設定值估一個合理字數，再讓 AI 自行分配到各段——每段動畫的份量本來就不一樣，有些只改一個數字，有些是完整的說明和公式，全部一樣長會讓動畫不順暢」。

- [x] **單位錯置**（上一輪我自己寫進去的）：regenerate 把 `script_max_chars_per_page` 當成 `charsPerStep` 傳給逐步旁白。已改成傳 `pageTargetChars`。
- [x] **但單位只是比較小的那一半問題**：以「每步固定字數」為模型本來就不對。步與步的份量不同，強迫等長正是使用者說的「不順暢」。
- [x] **改成整頁預算**（`pageNarrationBudget`）：`budget = f(每頁設定值, 步數)`，**錨點定在三步**——使用者裁示「500 應該是一般動畫頁（約三步）的量」，錨在一步會讓那個數字變成「靜態頁的量」、每個動畫頁都因此偏長。成長溫和（每多一步加基準的 15%）並以 4 倍封頂：24 步是更長的說明，但不是三步頁的八倍。以 500 為例：3 步→500、5 步→615、8 步→788、24 步→1712、上限 2000。
- [x] **分配規則寫進提示詞**（這是重點）：交出整頁總量，並明講**不要平均分配**——只改一個數字或多一條箭頭的步驟一兩句話帶過；帶進新概念或完整公式的步驟講透、可以佔掉很大一部分；任何一步都有下限（不准用「接下來看這裡」充數）與上限（不得吃掉整頁四成）。判斷依據是 pptx 本來就給我們的「這一步新出現了什麼文字」。
- [x] **三種長度意圖**，因為「講長一點」和「寫好一點」是不同的請求：整頁字數（正常控制）／明確每步字數（真的想等長時）／維持現有長度（只改內容不動節奏）。三者都是一次性，不會改掉簡報設定——常態偏好仍然放在簡報設定裡。API／MCP／面板三處都提供。
- [x] **`script_chars_per_step` 語意收斂**成「明確每步覆寫」（進階），不再吃到每頁字數的退值；每頁字數就是每頁的，靜態頁照舊。
- 測試：預算的錨點、成長與上限（含「五步頁不可以接近五頁份」這條回歸）、提示詞必須交出整頁總量且禁止平均分配、三種意圖的優先順序與「沒有東西可維持時要退回一般預算」。相關套件 88/88、前端 33/33、build 與兩邊 tsc 通過。分支 `feat/page-narration-budget` → master，**並已 touch 進入點讓後端載入**。
- 未做：預算公式的係數（錨點三步、每步 15%、上限 4 倍）是照使用者裁示定的，沒有做過大量實測校準；真的覺得偏長或偏短時，最快的調法是改每頁字數，其次才是動這三個常數。

## 實測：`tsx watch` 只對進入點有反應（2026-09-13）★ 開發環境事實，不計入計數

使用者回報「還是失敗」，截圖是已經被移除的錯誤訊息。查出來不是程式碼問題——**後端跑的是 17:00 啟動的行程，而修正是 17:13 寫進檔案的**。

- [x] **先前「後端是 `tsx watch`，改了會自動載入」的說法是錯的**（這個對話裡我講過好幾次）。實測：`touch backend/src/worker/regenerate.ts`（靜態被 import 的檔案）等 8 秒，服務行程 pid **完全不變**；`touch backend/src/server.ts` 則立刻重啟。也就是 `tsx watch src/server.ts` 在這台機器上只監看進入點本身。
- [x] **不是 inotify 名額問題**：上限 65536，實際使用量個位數。
- [x] **判斷「線上到底跑哪一版」的正確方法**（先前那次也用錯過）：`ss -lntp | grep :3000` 找出**真正在聽 port 的那個行程**（ps 裡同名的行程可能有好幾個、而且都不是它），再比對它的啟動時間與 `find backend/src -name '*.ts' -newermt '<今天>'` 的最新檔案時間。行程啟動時間 = 最後一次載入程式碼的時間。
- 影響：**每一次後端改動之後都要 `touch backend/src/server.ts`**（或重啟 `start.sh`）才會生效，不能假設 watch 會做。這個對話後續每一輪都照此處理。
- 未做：沒有去追 tsx 4.21 為什麼只監看進入點（可能是設定、可能是該版本行為）。真正要解決的話，`tsx watch --include 'src/**/*.ts'` 或改用 nodemon 都是方向，但那會改變使用者既有的啟動方式，留給使用者決定。

## 一次性提示／字數，以及逐字稿被切在句中（使用者要求＋回報，2026-09-13）★ 使用者要求與回報，不計入計數

### 一次性的提示與字數（`feat/one-off-rewrite-hint` → master）

使用者指出：AI 改寫除了目標字數，還需要一個「額外提示」欄位，而且它與「提示詞」的差別在於**下次重生不會續用**。

- [x] **兩條改寫路徑都加了只活一次的覆寫**：`POST …/rewrite-script` 的 `target_chars`，`POST …/pptx-narration`（與 MCP `narrate_pptx_steps`）的 `chars_per_step` 與 `instruction`。兩者都不寫回簡報。
- [x] **一次性提示特別不能進 narration plan**：plan 會存成 `narration-plan.json` 並被之後每一次重生沿用，一句「這次多舉一個例子」掉進去就會變成永久的寫作綱要。
- [x] **提示在規則的最後、輸出格式之前**：擺最後才蓋得過通則，但不能蓋過「請以 JSON 回覆」那一行，否則回應會不再是可解析的 JSON。
- [x] **前端兩處都有欄位並寫明性質**：逐字稿分頁的 AI 改寫列（這次字數＋這次提示），以及分步面板的重寫（這次提示）。兩者都在換頁時清空——為某一頁打的提示不該被順手套到下一頁——並指向「提示詞」分頁說明哪裡才是每次都生效的地方。
- 測試：[one-off-rewrite-hint.test.ts](backend/test/one-off-rewrite-hint.test.ts) 7 條——帶著兩種覆寫呼叫之後簡報設定與提示詞必須原封不動、超出範圍要擋下而不是默默夾住、提示在 system prompt 裡但排在 JSON 那行之前、以及產生 plan 的呼叫拿不到這個參數。

### 逐字稿被切在句中（使用者回報）（`fix/step-script-truncation` → master）

使用者回報：重生後第 10 頁每一步的逐字稿都被切斷。實地檢查：**每一步都剛好 300 字元且斷在詞中間**。

- [x] **根因一：截斷的單位與提示詞的單位不一致**。提示詞用 `scriptLengthFor` 以「英文字數」要求長度（150 字元目標 → 約 78 words），而截斷數的是**字元**——78 words 約 450 字元，於是每一步都被切在 300。前一輪把固定 300 改成「目標的兩倍」時沒發現這個單位錯配，中文剛好兩種算法一致所以看起來沒問題，英文一路壞著。
- [x] **根因二：輸出預算固定 2000 tokens**。24 步的頁根本塞不下，JSON 會被截斷，只有先回來的那幾步會被寫入。
- [x] **改法**：截斷不再負責控制長度（那是提示詞的事），只留下防爆底線，上限用 manifest 自己的 `MAX_STEP_SCRIPT_CHARS`，而且**切在句子邊界**——多說一點沒關係，但旁白是要唸出來的，斷在半句就是壞的；整段沒有句號可切時仍然照切（不然一個超長句會讓整步只剩一點點）。輸出預算改成隨「步數 × 目標字數」成長（下限維持 2000、上限 16000）。寫入 manifest 處的 `slice` 也換成同一個函式，那是第二個會切在句中的地方。
- 測試：三條新測試（預設目標下的英文旁白必須原封不動＝這次的回歸、失控的長答案必須結束在句號、預算必須隨工作量成長），**都先確認在舊的 cap 與固定預算下會失敗**（只退回那兩個函式、保留其餘程式碼）。相關套件 32/32。
- 未做：**已經被切斷的資料沒有自動修復**——第 10 頁那五步（以及任何在這個缺陷期間重生過的頁）要再重生一次才會拿到完整的句子。

## 前端補齊：PPTX 匯入入口、逐步旁白編輯與重生（使用者要求，2026-09-13）★ 使用者要求功能，不計入計數

使用者要求「全面加上前端 UI」「順便把匯入 PPT 加進來」，以及「讓使用者可以直接修改動畫的逐字稿和重新產生語音」。分兩個分支完成。

### PPTX 匯入入口（`feat/pptx-import-ui` → master）

- [x] **後端早就有 `POST /api/pdfs/from-pptx`，但前端一行都沒呼叫**——只能透過 MCP 或 curl 匯入 PowerPoint。現在是上傳選單的第二項。
- [x] **一個 file input 服務兩種來源，所以它必須知道自己是為誰打開的**：`accept` 要跟著選擇（否則 .pptx 在選檔器裡根本選不到），端點也要（否則 PowerPoint 被送到 PDF 路由，回來變成「這不是 PDF」）。
- [x] **PPTX 不開提示詞對話框**：它建立的簡報已經有頁面了，問「要怎麼產生」等於在問一份已經存在的簡報。改成告訴使用者接下來真正會發生的事——每個動畫步驟都會渲染成一張畫面、需要數分鐘、而且**完成後還沒有旁白**。
- [x] **匯入階段寫進 `pdfs.progress_step`**（parsing／rendering／building）：首頁本來就在處理中時每 5 秒輪詢，而卡片連續幾分鐘只寫「處理中」，跟卡住看起來一模一樣。
- [x] 這條路**不受 LLM 停用影響**（與 PDF 流程不同）：頁面是 LibreOffice 從檔案本身畫出來的，模型只在之後的旁白才需要。
- 測試：[pptxUploadWiring.test.ts](frontend/src/components/pptxUploadWiring.test.ts) 5 條接線守門＋i18n；前端 build 與兩邊 tsc 通過；後端 pptx 匯入套件 18/18。

### 逐步旁白的編輯與重生（`feat/step-narration-editing` → master）

- [x] **新增後端端點 `PUT /api/pdfs/:id/pages/:n/steps/:k/script`**：寫入某一步的旁白並**重新合成該步語音**。重生是預設而不是選項——字與聲音不可以各說各話，而「這一步的稿子已經不是那段音檔在唸的東西」正是這個端點要防的狀態。`voice: false` 保留給「先改好幾步再一起配音」，而且會明講語音還是舊的。清空某一步會把它的音檔一起拿掉（不然那一步會繼續講話），合成失敗則保住文字、丟掉過期音檔；頁層級 `script.txt` 跟著更新，因為匯出、搜尋與 AI 導師讀的都是它。
- [x] **前端**：分步頁的「逐字稿」分頁整個換成 [StepNarrationPanel](frontend/src/pages/play/StepNarrationPanel.tsx)——**取代**原本的編輯框而不是並排，因為那個編輯框在這種頁面上什麼也改不到。每一步顯示自己的文字、有沒有語音與長度，可以「儲存並重生語音」或「只存文字」。
- [x] **面板也能用 AI 重寫整頁**：指定每步字數，只重做這一頁（其他頁的旁白與語音不動），並把字數存回簡報設定（否則下一次重寫又回到預設），因為工作要跑數分鐘所以輪詢進度。
- 測試：[step-script-edit.test.ts](backend/test/step-script-edit.test.ts) 8 條（逐步隔離、`script.txt` 跟上、清空即移除音檔、越界時要講出實際步數、權限）＋[stepNarrationPanelWiring.test.ts](frontend/src/pages/play/stepNarrationPanelWiring.test.ts) 5 條接線守門；相關後端套件 117/117，前端 build 與兩邊 tsc 通過。
- 未做：沒有實機視覺驗證（部署擋在 Google OAuth 後）。匯入進度只到「階段」而沒有逐幀百分比（`/pptx-import/status` 有細節，卡片沒顯示）。整份重寫旁白仍然只能從 API／MCP 觸發——面板上的按鈕只重做當下這一頁。

## 分步旁白的長度可調，並能只重做指定頁（使用者要求，2026-09-13）★ 使用者要求功能，不計入計數

使用者反映分步頁的逐字稿太短、希望更詳細，並問「一般 AI 重生時字數可指定，為什麼分步頁不行」。方案經使用者確認後實作（他選了「新增每步字數設定」＋「階段一：字數可調＋可指定頁重生」）。

- [x] **先釐清一個誤解**：不是「一句對一步」，而是「一段對一步」——模型被要求回傳剛好 `stepCount` 個元素，每段配一個 `step-NN.m4a`，因為畫面前進靠該步音檔播完。每段幾句不限，短是因為提示詞寫死。
- [x] **兩個寫死的數字**（缺一不可）：提示詞的「請為每一步寫一到三句口語旁白」，以及回來之後 `slice(0, 300)` 的硬截斷。只改前者，模型寫長了也會被砍掉。
- [x] **長度改成設定，而且是「每一步」而不是「每一頁」**：`pdfs.script_chars_per_step`，退到每頁字數、再退到系統預設。per-step 是關鍵——一頁分 24 步是一段解說分成 24 拍，總長要隨步數成長，只有把數字定義在「步」上才會如此。靜態頁維持用每頁字數（它本來就是一般頁）。指示用與一般逐字稿**同一組** `scriptCharBounds`／`scriptLengthFor` 產生，所以英文自動以 words 計、「這段該多長」在產品裡只有一個答案。截斷上限改成跟著目標走（2 倍，下限 300、上限 `MAX_STEP_SCRIPT_CHARS`）。
- [x] **只重做指定頁**：`POST /pptx-narration` 與 MCP `narrate_pptx_steps` 加 `pages` 與 `chars_per_step`。原本為了修一頁要重跑 26 頁的 LLM＋TTS。大綱仍然涵蓋整份（一頁該講什麼取決於它在整場裡的位置），只有被指定的頁會被重寫，其餘頁的旁白與語音完全不動；進度改成以「實際要做的頁數」計。
- [x] **`script_chars_per_step` 只在欄位有送出時才寫入**，舊版前端不會把它悄悄清成 null。
- 測試：[pptx-narration-length.test.ts](backend/test/pptx-narration-length.test.ts) 11 條——退值鏈、每步下限（60）可以低於每頁下限（80，因為一拍本來就比一整頁短）、送出與省略的差別、請求驗證（頁碼 0／小數、字數 39／2001）、截斷跟著目標、以及提示詞不得再出現句數。相關套件：pptx 全部 72/72、逐字稿生成與 MCP 24/24。分支 `feat/step-narration-length` → master。
- 未做：**前端沒有 UI**——每步字數只能透過 `PATCH /api/pdfs/:id/script-settings` 或 MCP 設定，重生分步旁白也仍然只有 API／MCP 入口（播放頁沒有按鈕）。播放頁的「逐字稿編輯框」在分步頁依然是陷阱：它改的是頁層級 `script.txt`，分步頁播放時唸的是 `steps[].script`，所以在那裡改了不會被唸出來——這是使用者確認方案時列為階段二／三、本輪刻意不做的部分。

## PPTX 匯入：有退場動畫的頁面，最後一步是錯的（使用者回報，2026-09-13）★ 使用者回報缺陷，不計入計數

使用者回報 `rNo5g9JaYs` 第 10 頁：「第五步把之前的元素都顯示了出來，而且少了最後一步」。查證後兩個現象是**同一個缺陷**。

- [x] **根因在 [renderFrames.ts](backend/src/services/pptx/renderFrames.ts) 的省成本捷徑**：原本寫 `if (request.stepIndex >= stepCount) fromOriginal.push(request)`，註解說「每張投影片的最後一格就是原始檔裡的樣子」。這個假設**只在沒有退場（exit）效果時成立**。第 10 頁的點擊序列是 `entr 434` →（`exit 434` ＋ `entr 439`）→（`exit 439` ＋ `entr 443`）→ `entr 446`：全部點完的畫面比原檔**少**東西，因為原檔仍含已退場的 434 與 439。於是最後一格拿了原檔那張圖，把兩組早該退場的說明文字畫回來疊在最後那條長算式上（第一個現象），而真正的最後一格（443＋446）**從來沒有被渲染**（第二個現象）。實測那兩張圖的墨量完全相同（0.01630738 對 0.01630738），因為它們本來就是同一張。
- [x] **改成「問」而不是「假設」**：`hiddenShapeIdsForStep(steps, stepIndex)` 從 [parsePptx.ts](backend/src/services/pptx/parsePptx.ts) 導出，`canRenderFromOriginal()` 只在該集合為空時回 true。靜態頁仍然零成本、沒有 exit 的動畫頁最後一格仍共用原檔那次轉換——省成本的效果在它原本**正確**的地方完整保留。
- [x] **`buildStepSlideXml` 本身沒有錯**（它一直都有處理 exit），錯的是「哪些格子可以跳過它」。這也是為什麼用模擬去比對 XML 看不出問題，要比對真正渲染出來的圖才會現形。
- 測試：[pptx-render-frames.test.ts](backend/test/pptx-render-frames.test.ts) 新增 2 條——`canRenderFromOriginal` 對靜態／中間格／沒有 exit 的最後一格／有 exit 的最後一格四種情況，以及**用真的 LibreOffice 渲染**驗證「有 exit 的投影片，全部點完的那一格墨量必須少於原檔那張」。第二條**先確認在修正前會失敗**（只把分流那一行退回舊行為、保留其餘程式碼，跑出來兩張圖墨量相同）。相關套件：pptx-render-frames 5/5、pptx-parse／step-narration／narration-plan／import／import-restart 合計 31/31。文件 [pptx-animated-import-design.md](docs/pptx-animated-import-design.md) §5 步驟 3 補上這個陷阱。分支 `fix/pptx-exit-effect-final-frame` → master。
- [x] **既有資料已修復（2026-09-13，使用者要求「重新匯入」）**，但**沒有走整份重新匯入**：`importPptxIntoDeck` 第一步就是 `DELETE FROM pages`，逐字稿寫回空字串、`steps.json` 重建時不含 audio 欄位——整份重匯會丟掉 26 頁的旁白與語音，得重跑 LLM＋TTS 才能補回。而這個缺陷只影響「有 exit 效果的投影片的最後一格」（`canRenderFromOriginal` 的改動只作用在 `stepIndex >= stepCount` 的請求，中間格一律本來就走變體），所以改成用修好的程式碼**只重新渲染那三格**，原地覆蓋同名檔案：`pages/<uid>.jpg`、該頁縮圖，以及 `steps.json` 最後一步指向的 webp（素材檔名是隨機 id 而非內容雜湊，覆蓋同名是安全的）。`steps.json`、React 程式碼、page_uid、逐字稿與語音一個都沒動——事後確認三頁的 5／9／25 步全部仍有語音與逐字稿。**線上後端跑的是 9/7 啟動的舊程式碼（`tsx` 無 watch）**，所以這次是在本機以新程式碼直接跑渲染，而不是打線上 API——不然只會再產生一次同樣的錯圖。視覺驗證：第 10 頁最後一格現在只有完整的那條算式，兩組退場說明不再疊上來；第 16 頁（24 步，影響最大）最後一格也正常。
- 未做：**線上仍是舊程式碼**，下一次重新匯入任何 PPTX 之前必須重啟 `start.sh`，否則新匯入的簡報還是會踩到同一個缺陷。那三頁最後一步的旁白當初是照錯誤畫面寫的（實際內容是總結性敘述，與消失的那兩組說明關係不大），本輪刻意沒有重寫。

## 分步建構的頁面也要算進「動畫 n/m」（使用者要求，2026-09-13）★ 使用者要求功能，不計入計數

使用者指出「react 動畫也要顯示」。查證後發現 **React 頁上的動畫有兩套完全不同的機制**，而上一輪的徽章只認得其中一套：

- **GSAP animation spec**（動畫編輯器產出）：效果各有 `start` 秒數，掛在時間軸上跟旁白一起跑，整頁一段旁白。這台機器上 3 個 React 頁屬於此類。
- **PPTX 分步建構**（[pptx-animated-import-design.md](docs/pptx-animated-import-design.md) §4）：每個 build 步驟存成一個 page step（`<uid>.steps.json`＋每步各自的 `<uid>.step-NN.m4a`），畫面由 `SlideRenderer` 收 `step` 參數決定顯示到第幾層，用 ↑／↓ 切換。這台機器上 17 個 React 頁屬於此類，**`animation_spec_path` 全部是空的**——所以上一輪的徽章把它們當成沒有動畫，一般模式與全螢幕都不顯示。實測兩者互斥（同時具備者 0 個）。

- [x] **新增純函式 `slideStepBadgePosition`**（[animationSteps.ts](frontend/src/lib/animationSteps.ts)）同時回答兩種：有 page step 就用它、否則看 spec，回傳的 `kind` 讓呼叫端知道是哪一種。**分步優先**——page step 決定哪些圖層在畫面上，spec 則是在其中一層裡做動畫。
- [x] **兩個檢視都改問它**（一般面板與全螢幕）。徽章文字兩種情況相同（它回答的問題是同一個），只有 tooltip 不同：驅動它前進的東西不一樣（時間軸 vs ↑／↓），全螢幕原本寫死 spec 的說明也跟著改成依 `kind` 選。
- [x] **把 0-based 的播放步數夾進 `1..stepCount`**：步驟還沒載入時不會顯示「0/5」，過期的步數也不會顯示「6/5」。
- 測試：[animationSteps.test.ts](frontend/src/lib/animationSteps.test.ts) 新增 3 條純函式（spec 驅動、分步驅動含兩個邊界、兩者都有／都沒有的優先順序），[animationStepBadgeWiring.test.ts](frontend/src/pages/play/animationStepBadgeWiring.test.ts) 的接線守門擴大到全螢幕；**先確認在改動前會失敗**。相關套件 59/59、前端 `tsc`＋`vite build` 通過。分支 `feat/build-step-badge` → master。
- 未做：沒有實機視覺驗證（部署擋在 Google OAuth 後）。一頁同時有 spec 與 page step 時只顯示分步那組數字，沒有並列兩組——目前沒有這樣的資料，真的出現再說。

## 一般播放頁也顯示「動畫 n/m」（使用者要求，2026-09-13）★ 使用者要求功能，不計入計數

使用者要求：對有動畫的頁面，顯示有多少個動畫、目前在第幾個。

- [x] **全螢幕早就有這顆徽章**（簡報筆逐個動畫前進那輪做的），一般播放頁完全沒有——一頁分五段建構的投影片，看起來和只有一個淡入的那種沒有差別。徽章補上，位置與全螢幕一致（投影片上緣），換模式時同一個資訊在同一個視覺位置。
- [x] **刻意重用 `animationStepTimes`／`animationStepPosition`**（[animationSteps.ts](frontend/src/lib/animationSteps.ts)）而不是自己數 `effects.length`：同時起跑（相差 0.15 秒內）的效果算**一個**步驟，`pause-playback` **不算**步驟——因為逐步前進根本不會停在它上面。自己數效果會告訴講者有五個可以按，而實際上只有三個；而且全螢幕徽章、方向鍵與這顆徽章從此不可能各說一套。
- [x] **沒有動畫、或動畫被關掉（`enabled: false`，畫面上什麼都不會動）的頁面不顯示徽章**，而不是顯示「0/0」。
- 測試：[animationStepBadgeWiring.test.ts](frontend/src/pages/play/animationStepBadgeWiring.test.ts) 4 條——兩條行為守門（面板確實由那兩個純函式推導、兩個語言都有帶佔位符的字串）**先確認在改動前會失敗**；另兩條釘住徽章所依賴的計數規則（合併同時起跑、排除 `pause-playback`、關閉時為空），那是既有純函式本來就正確的行為，屬於補覆蓋。相關套件 43/43（含 i18n 26 條與全螢幕徽章既有測試）、前端 `tsc`＋`vite build` 通過。分支 `feat/animation-step-badge-panel` → master。
- 未做：沒有實機視覺驗證（部署擋在 Google OAuth 後）。側欄的頁面清單仍然看不出哪些頁有動畫、有幾個——這輪只做播放中的那一頁。分步頁（PPTX 匯入）的「第幾步」是另一組數字（`currentPageStep`／`stepCount`），沒有一併顯示，需要的話可以再加。

## 三件一起：逐字稿版控、分步語音誤判、播放鍵歸位（使用者要求，2026-09-13）★ 使用者要求，不計入計數

起點是使用者問「之前那些逐字稿是怎麼產生的，makeslide 依提示詞產生的還是透過 MCP 寫進去的」。查出來的答案本身就是缺陷：五條寫入路徑裡有四條會提交進簡報的 git（`script: generate page N`／`script: rewrite page N`／`… via chat`／`… for audio regeneration`），只有 `PUT /api/pdfs/:id/pages/:n/script` 不提交——而那正是**逐字稿編輯框的儲存與 MCP `set_page_script`** 走的路。使用者裁示「用 MCP 也要列進版控」。

- [x] **`PUT /script` 補上提交**（[detail.ts](backend/src/routes/pdfs/detail.ts)）：原本只寫檔案、更新 DB 與 metadata，所以這樣寫進去的逐字稿**沒有版本可還原**，`/script/history` 也看不到它。commit 訊息記下來源：bearer token 來的寫 `via MCP`，其餘寫 `via API`。**這個區分不是裝飾**——在這之前「這頁是 makeslide 產生的還是 agent 寫的」之所以答得出來，正是因為 agent 的寫入完全不留 commit；現在它會留了，訊息就必須承擔原本由「沒有記錄」承擔的資訊。
- [x] **判斷來源不需要新機制**：[server.ts](backend/src/server.ts) 早就把 MCP／OAuth 的 bearer token 換成一份合成 session，其 email 固定是 `<account>@mcp.local`，所以 `isMcpTokenRequest()` 看的就是這個；順手把該網域從 hook 裡的字面值提成共用常數（[auth.ts](backend/src/routes/auth.ts)）。
- [x] **內容沒變就不會多一個版本**：`commitPresentationFile` 對未變更的檔案是 no-op，所以打開逐字稿再原封存回去不會堆出一串彼此完全相同的版本。
- 測試：[script-put-version-control.test.ts](backend/test/script-put-version-control.test.ts) 6 條（4 條行為測試**先確認在修正前會失敗**）——兩種 commit 訊息、`/script/history` 兩個版本且新的在前、舊版本讀得回來（讀不回來的歷史等於不能還原）、未變更不新增版本。相關既有套件：presentation-git 20/20、mcp-token-auth／detail-permission／versioning-permission／scripts-txt／narration-transcript 合計 131/131。分支 `feat/script-put-version-control` → master。

接著使用者問「react page 的語音和一般語音有何不同，為什麼 react page 明明有語音卻顯示無語音」。查出來與 React 無關：

- [x] **根因是分步語音**（[pptx-animated-import-design.md](docs/pptx-animated-import-design.md) §4）：動畫 PPTX 匯入的頁面語音是一步一段（`<uid>.step-00.m4a`…），`pages.audio_path` 留空，所以 API 回的頁層級 `audio_url` 是 null、真正的網址在 `steps[].audio_url`。任何用頁層級欄位問「這頁有沒有語音」的地方，都會把一頁錄了五段旁白的簡報判成無聲——播放鍵因此 disabled 且標成「此頁無語音」。實測這台機器上 **17 個分步頁面全部如此，而且全部是 React 頁**（`importPptx` 透過 `writeReactSlideForPage` 建立），所以看起來像 React 頁的問題；另外 27 個非分步的 React 頁 `audio_path` 都有值、播放正常。
- [x] **改成一律問同一個函式**：`playableStepAudioUrl` 本來就答得對（一般頁自動退回頁層級），把 seek、seek-to-time、retry、pause-playback 效果、`<audio>` 的兩條錯誤路徑，以及面板的播放鍵與「已暫停」圓標全部改用它；context 多帶一個解析後的 `currentStepAudioUrl`，讓面板判斷的值與播放器實際載入的是同一個。預取下一頁改問第 0 步——進頁就是從那裡開始。
- 測試：[stepAudioWiring.test.ts](frontend/src/pages/play/stepAudioWiring.test.ts) 3 條原始碼守門（**先確認在修正前會失敗**），釘住「不得再用 `currentPage.audio_url`／`playablePageAudioUrl(currentPage)` 判斷」。純函式部分沿用既有的 `pageAudio` 與 `stepPlayback` 測試，合計 30/30。分支 `fix/step-page-audio-detection` → master。

最後使用者指出播放器那列的 play/pause 圖示不見了。查證屬實：

- [x] **是 `f25c7400`（四大版面抽離重構）搬走的**，原位置在頁碼與「下一頁」之間，重構後只留下一行「已移到投影片舞台右上角」的註解——剩下的那列有音量、有進度條、有上下頁，卻沒有任何地方可以開始播放。按鈕已放回原位。
- [x] **兩處共用同一個 `renderPlaybackButton`**：它其實是三顆按鈕（載入失敗→重試／沒有旁白→disabled 並說明／真正的切換），手寫兩份必然漂移。notebook 頁乾脆不畫按鈕而不是畫一顆按不動的；「無旁白」的判斷用的是上面那條分步語音的結果。舞台角落那顆保留（它疊在投影片上，看著投影片就能按），要不要只留一顆等使用者決定。
- 測試：[playbackButtonWiring.test.ts](frontend/src/pages/play/playbackButtonWiring.test.ts) 3 條（**先確認在修正前會失敗**）。抽出共用函式後回頭更新了分步語音那條守門，並**還原舊程式碼重跑確認它仍然會失敗**（沒有退化成恆真）。前端 `tsc`＋`vite build` 通過。分支 `fix/player-row-play-button` → master。
- 未做：沒有實機視覺驗證（部署擋在 Google OAuth 後，自動化過不了登入）；`PlayPageFullscreen` 的播放鍵沒有 disabled 狀態（本來就沒有），這輪沒動。

## MCP 也能改頁面型別與 React 頁的程式碼（使用者要求，2026-09-09）★ 使用者要求功能，不計入計數

使用者問「目前是否有功能可以改變頁面的類別，並在類別是 react 時直接改變其中的 script」。查證結果：UI 有（[PageTypeDialog.tsx](frontend/src/pages/play/PageTypeDialog.tsx) 三選一、[ReactSlideTab.tsx](frontend/src/pages/play/ReactSlideTab.tsx) 有程式碼編輯區）、REST API 有（[react-slide.ts](backend/src/routes/pdfs/react-slide.ts) 20 個端點），但 **MCP 一個都沒有**——53 個工具裡 notebook 方向齊全（`set_page_notebook`／`convert_page_to_slide`），React 方向整個缺席，`mcp-server.ts` 唯一出現 "react" 的地方是一個顯示用的中文標籤。AI 導師的工具（[aiTools.ts](backend/src/services/aiTools.ts)）也沒有。

- [x] **四個工具，形狀照抄 notebook 那組**：`get_page_react_slide`（讀 JSX＋這份簡報的主題）／`set_page_react_slide`（寫 JSX 並轉成 React 頁）／`generate_page_react_slide`（AI 依一句描述生成整頁）／`convert_react_page_to_slide`（轉回圖片投影片）。全部建立在 React 分頁本來就在用的 REST 端點上，沒有新增後端路由——那條路上有權限檢查與烘焙守門，繞過去等於把它們關掉。ChatGPT 那條 HTTP 傳輸（[mcpHttp.ts](backend/src/routes/mcpHttp.ts)）沿用同一份 `TOOLS`／`callTool`，不必另外接線就一起有了。
- [x] **兩件不講清楚 agent 就會做錯的事**：(1) 從沒當過 React 頁的頁面**也讀得到程式碼**（後端回預設骨架，與 `get_page_notebook` 同樣的設計），所以回應開頭一定要講出這一頁真正的型別，否則「我拿到程式碼了」會被讀成「這一頁是 React 頁」，下一次寫入就把一張圖片頁換掉了。(2) 轉回圖片時的烘焙**就是**把 React 頁上加的東西變成圖片像素的那一步（[page-overlay-and-fusion.md](docs/page-overlay-and-fusion.md) §2.2），失敗不能吞掉——`force` 有提供，但描述直接寫明它的後果是退回轉成 React 之前的舊圖。
- [x] **程式碼契約在送出前先擋一次**：`window.SlideComponent` 沒指派、空字串、超過 60000 字都在工具裡就回絕。後端當然也會擋，但它的訊息長在編譯錯誤裡，而「少寫一行指派」從編譯錯誤看不出來，先講一次不花任何往返。
- [x] **長度上限是複製而不是 import**：`mcp-server.ts` 只依賴 Node 內建模組才能被 curl 下來單獨執行（檔頭的安裝說明就是這樣寫的）。複製的代價是會與後端漂移，所以加了一條守門測試直接比對 `services/reactSlide.ts` 的實際值。
- [x] **文件**：[mcp-guide.md](docs/mcp-guide.md) 新增「React 投影片頁面」一節（雙語，含程式碼契約、主題 CSS 變數、背景採用、烘焙前提與 `force` 的後果），並把過時的「全部 47 個工具」更正為 53。
- 測試：新增 [mcp-react-slide.test.ts](backend/test/mcp-react-slide.test.ts) 14 條（12 條走真的 stdio MCP＋工具清單守門＋常數守門），**13 條先確認在改動前會失敗**。進入 React 模式需要瀏覽器而測試環境刻意停用烘焙，所以那條測試依環境斷言正確的那一種行為（能烘焙→型別真的翻成 `react`；不能→必須被 `BAKE_UNAVAILABLE` 擋下且型別不動），**兩個分支都實跑過**（有無 `MAKESLIDE_TEST_ALLOW_BROWSER` 各一次，均 14/14）；「改一個已經是 React 頁的程式碼」則繞過受限的 PUT 直接進入 React 模式來測，兩種環境都涵蓋得到。驗證：後端 tsc 全綠、MCP 相關 133/133、**後端完整套件 2171 項 2142 通過 26 失敗，失敗清單與 master 基線逐字相同**（切回 master 重跑比對）。
- 註：完整套件第一次跑時多了一條失敗（`MCP output-language parameter over stdio`），單獨跑該檔通過、重跑完整套件也不再出現——是既有的平行執行互相干擾（本檔多處記錄過的同一現象），但本輪多加了一個會 spawn 子行程的測試檔，確實讓它更容易被踩到。
- 未做：`generate_page_react_slide` 沒有實測（需要模型金鑰，與 `generate_page_notebook` 同樣的限制）；AI 導師的工具集仍然沒有 React 相關工具，那是另一個授權模型（唯讀＋提案），沒有一併加。**線上要等下一次重啟 `start.sh` 才會有這四個工具**。

## 提供一個可以給 ChatGPT 用的 MCP 伺服器（使用者要求，2026-09-09）★ 使用者要求功能，不計入計數

- [x] **釐清為什麼既有的 MCP 接不上 ChatGPT**（查證 OpenAI 文件與 ChatGPT connector 行為）：`mcp-server.ts` 只講 stdio，而 ChatGPT 只對公開 HTTPS 網址發 HTTP 請求；更關鍵的是它新增自訂 connector 時**認證只有「OAuth」與「不認證」兩個選項**，沒有可以填 API key 或自訂 header 的欄位，所以設定頁產生的 MCP auth token 完全沒地方放。把 token 塞進網址（`/mcp/<token>`）也走不通——ChatGPT 對網址內含密鑰的伺服器會判定不安全而拒絕。結論是要讓 ChatGPT 認得，就得真的實作 OAuth（使用者於本輪裁示走這條，並要求暴露全部工具）。
- [x] **`POST /mcp`：無狀態 Streamable HTTP 傳輸**（[mcpHttp.ts](backend/src/routes/mcpHttp.ts)）。工具定義與實作原封不動沿用 `mcp-server.ts` 的 `TOOLS`／`callTool`，一份程式碼兩種傳輸，不會漂移成「stdio 有、HTTP 沒有」。工具呼叫仍走後端 REST API 而不是直接呼叫內部函式——REST 那條路上有權限檢查、帳號情境與狀態機守門，繞過去等於把它們全部關掉；只把「用誰的身分」換成這次請求的 OAuth token。不發 `Mcp-Session-Id`，後端重啟或多開 process 都不會弄斷 ChatGPT 那端。
- [x] **最小 OAuth 2.1 授權伺服器**（[mcpOAuth.ts 服務](backend/src/services/mcpOAuth.ts)＋[路由](backend/src/routes/mcpOAuth.ts)）：探索 metadata（`code_challenge_methods_supported` 必須列 S256，否則 ChatGPT 直接判不合規）、動態註冊、授權碼＋PKCE S256、refresh token 輪替。使用者不必註冊任何外部服務、也沒有 client id／secret 要設定——ChatGPT 自己註冊，使用者只在同意頁按一次「允許連線」。授權綁定到按下核可的那個帳號，能做的事等同該帳號在瀏覽器裡能做的，授權模型沒有放寬。token 以 SHA-256 雜湊入庫。
- [x] **補上 ChatGPT 硬性要求的 `search`／`fetch`**：名稱必須逐字相符且唯讀——**沒開 Developer Mode 時，少了這兩個 ChatGPT 會拒絕整個 connector**，深度研究模式也只用這兩個。`search` 直接借用既有的 `/api/search`（語意搜尋失敗自動退回關鍵字），因此連可讀性過濾都是沿用的，搜得到的永遠只有該帳號本來就讀得到的簡報。Claude Code 也拿得到這兩個工具，只是多兩個搜尋入口。
- [x] **`mcp-server.ts` 的改動限縮在「可被 import」**：base URL 與 token 從模組常數改成 per-call 情境（一個 process 現在要同時服務多個帳號），stdio 傳輸改成只在「這個檔案是行程進入點」時才啟動。零依賴、可 curl 下來直接跑的性質不變，既有 stdio 測試 112/112 照樣通過。
- [x] **踩到並修掉的實作陷阱**：`WWW-Authenticate` header 原本帶中文說明，Node 會以 `ERR_INVALID_CHAR` 拒發、整個回應變成 500——client 就再也看不到那個指路用的 `resource_metadata`，ChatGPT 只會看到連不上而沒有下一步。header 改純英文，中文訊息留在 body。另外 Fastify 內建只解析 JSON，OAuth 的 form-urlencoded 需要自備 parser（寫在 plugin 內，不影響其餘 API）。
- 測試：新增 [mcp-remote-oauth.test.ts](backend/test/mcp-remote-oauth.test.ts) 26 條，全走真的 HTTP（`tools/call` 會讓後端從內部再打一次迴圈請求回自己，沒有真的在監聽就跑不起來，而那正是「OAuth token 有沒有被認回正確帳號」的唯一實測點）。安全性質逐條釘住：PKCE 驗證失敗、授權碼只能用一次、未註冊的 `redirect_uri` 絕不轉址（放行等於任何人都能把授權碼導走）、token 端點的 `redirect_uri` 必須相符、refresh 輪替後舊值立即失效、未認證時 `WWW-Authenticate` 必須帶 `resource_metadata`。端到端驗證工具呼叫建立出來的簡報 `owner_sub` 確實是當初授權的帳號。驗證：後端 tsc 全綠、MCP 相關 112/112、**後端完整套件 2150 項 2121 通過 26 失敗，對照 master 的 2124／2095／26，該 26 條逐字相同**（切回 master 重跑比對）。
- 文件：新增 [chatgpt-mcp-guide.md](docs/chatgpt-mcp-guide.md)（雙語，含前置需求、設定步驟、安全性與疑難排解），[mcp-guide.md](docs/mcp-guide.md) 開頭加指路段落，`.env.example` 加 `MAKESLIDE_PUBLIC_URL` 與 `MAKESLIDE_MCP_LOOPBACK_URL` 兩項說明。
- 未做：**沒有對真正的 ChatGPT 實測**——需要一個公開 HTTPS 網址與 ChatGPT Developer Mode 帳號，本機環境兩者都沒有。協議與 OAuth 行為是照 OpenAI 文件與 RFC 實作並以測試驗證的，但「ChatGPT 這個 client 實際連得上」尚待使用者用自己的部署確認。另外授權後沒有畫面可以列出或撤銷已授權的 connector（目前要從資料庫 `mcp_oauth_tokens` 刪列），視需要可再補一個設定頁區塊。

## AI 導師改用發問者自己的 API key（使用者要求，2026-09-07）★ 使用者要求變更，不計入計數

使用者問：「沒有設 AI key 為什麼還是可以用 AI 導師？」查出來不是漏擋——[page-operations.ts](backend/src/routes/pdfs/page-operations.ts) 的 ask 路由本來就有 `replyIfLlmDisabled()`，但它檢查的是**簡報擁有者**的 key。

- [x] **根因在 [server.ts](backend/src/server.ts) 的 `resolveAccountIdForRequest`**：只要請求路徑帶簡報 `:id`，整條請求鏈就跑在該簡報 `owner_sub` 的帳號情境裡。這對「幫這份簡報做事」的工作（pipeline／regenerate／add-pages）是對的，[accountContext.ts](backend/src/services/accountContext.ts) 開頭也寫明用意是「結果不受觸發者的登入身分影響」。但 AI 導師的路徑 `/api/pdfs/:id/pages/:n/ask` 也帶 `:id`，而它是**觀看者的即時互動**，不是簡報的工作——結果是任何讀得到簡報的人（含只拿到分享連結的登入者）問導師，花的都是擁有者的 key、每週額度與計費，擁有者既看不到也擋不掉。
- [x] **改成發問者自己的帳號**（使用者裁示：一律用自己的 key，沒設就擋）：守門與 `streamChatText` 都包進 `runWithAccountId(askerAccountId, …)`，key、額度與 `recordDefaultSourceLlmUsage` 的歸屬一起換人。沒 key 就回 400 `API_KEY_MISSING`——前端 [common.ts](frontend/src/lib/api/common.ts) 的 `parseErrorBody` 早就會把這個 code 轉成「請先設定 API key」對話框，所以前端不必改。
- [x] **`toolContext.accountId` 刻意留給擁有者**：唯讀工具是拿它比對簡報 `owner_sub` 來授權讀取的（[aiTools.ts](backend/src/services/aiTools.ts) 第 113／144 行），換成發問者會讓工具讀不到這份簡報，導師就查不到跨頁資料。這是這次唯一會靜默壞掉的地方，所以在改動處寫了註解說明為什麼兩個 accountId 不能合成一個。
- [x] **順帶釐清另外兩條會造成同樣錯覺的路徑**（這次沒改，但已確認行為）：(1) 部署環境若有 `OPENAI_API_KEY`，每個沒填 key 的帳號都會繼承那把「營運者共用預設 key」，受 `DEFAULT_SOURCE_WEEKLY_QUOTA_USD`（預設 1 USD／週，每週四 UTC 重設）限制；(2) `/api/system/openai-key-status` 的 `has_key` 只看主要 provider（onboarding 提示看它），`llm_enabled` 才把次要 provider 的備援算進去——所以「提示跳出來」不等於「功能不能用」。
- 測試：新增 [page-ask-account.test.ts](backend/test/page-ask-account.test.ts) 3 條——讀者沒 key 被擋（400 API_KEY_MISSING）、讀者有 key 時模型收到的是**讀者的** model id 而非擁有者的、擁有者問自己的簡報照樣可用。前兩條**先確認在修正前會失敗**。沒 key 那條刻意不注入 stub client（`hasTestOpenAIClient()` 會讓守門一律放行），並把擁有者的 base URL 指向 `http://127.0.0.1:1/v1`，萬一守門錯誤放行也只會立刻 ECONNREFUSED、不會打到外部服務。驗證：後端 tsc 全綠、導師相關既有測試 36/36、測驗與權限 146/146、**後端完整套件 2122 項 2093 通過 26 失敗，該 26 條與 master 基線逐字相同**（切回 master 重跑比對），與本次改動無關。
- 未做：`tutor-quiz`（AI 出題練習）也是學生端互動、同樣走擁有者的 key，這輪沒動——它牽涉的是「學生練習」而非單次問答，關掉的影響面不同，留給使用者裁示。

## 手機首次進入設定頁破版（使用者回報，2026-09-07）★ 使用者回報缺陷，不計入計數

使用者回報：手機上首次進入設定畫面「太大了，而且幾乎跑出顯示範圍」（附截圖：內容被切在右邊、首次進入的 API key 提示卡片卡在畫面右下角）。

- [x] **量出來再修**：以 Playwright 的 Pixel 7 profile 實測，設定頁在 412px 寬的手機上 `scrollWidth` 是 **954px**——整頁比視窗寬 542px。「畫面太大」其實是行動瀏覽器遇到橫向溢出時的表現：layout viewport 跟著頁面撐大，畫面被縮放且可左右拖。
- [x] **真因在 `<aside>` 的自動最小尺寸**：分類側欄是 grid item，手機上 grid 只有一欄且寬度為 auto，所以 track 至少等於 item 的 min-content；而側欄裡那條 nav 的 min-content 是六個 `min-w-44` 按鈕橫排的總和——`overflow-x-auto` **不會**縮小 intrinsic size，它只在寬度已被限制時才生效（桌機的 `16rem` 固定 track 就是這樣蓋掉問題的）。旁邊的 `<section>` 早就有 `min-w-0`，側欄漏了。補上 `min-w-0` 後六個分類全部回到 412px。
- [x] **連帶解釋了那張卡片**：[ApiKeyRequiredDialog.tsx](frontend/src/components/ApiKeyRequiredDialog.tsx) 是 `fixed inset-0` 置中，本來就不該偏；它是被撐大的 layout viewport 帶著跑，所以看起來卡在右下角。頁面不再溢出後它自己就正了。
- [x] **順手修兩個同一情境下的問題**：(1) 對話框在橫拿的手機（640×360）比視窗高、外層沒有捲動容器，上下被切掉，**連「暫時不設定」都按不到**——外層加 `overflow-y-auto`，內層 `my-auto`（只用 flex 置中的話內容會從上方溢出而捲不回去）。(2) 設定頁 header 標題在手機折成兩行，把右邊「系統儀表／返回首頁」也擠成兩行——窄畫面縮一級字並讓連結 `whitespace-nowrap`。
- 測試：[mobile.spec.ts](e2e/specs/mobile.spec.ts) 新增 2 條 `@mobile` e2e——六個設定分類逐一量橫向溢出、以及橫向手機上「暫時不設定」要在視窗內且點得到。**兩條都先確認在修正前會失敗**（還原改動後分別報「比視窗寬 542px」與按鈕不在視窗內），不是恆真測試。驗證：`npm run typecheck` 全綠、前端全套 1147/1147、mobile e2e 6/6、桌機 settings e2e 3/3。
- 未做：手機上六個分類仍是水平捲動列（412px 只看得到約 2.2 個），是既有設計，這輪只修破版沒動資訊架構。

## 帳號選單加上登入首頁的 QR Code（使用者要求，2026-09-07）★ 使用者要求功能，不計入計數

使用者要求：在右上角的帳號選單（設定／匯入 ZIP／匯出全部 ZIP／登出）裡加一個登入首頁的 QR Code。

- [x] **重用站上既有的 QR 產生器**：播放頁早就有 QR（讓聽眾掃描加入投票／同步），走的是 [joinQr.ts](frontend/src/lib/joinQr.ts) 的 `buildJoinQrImageUrl`（api.qrserver.com）。這次沿用同一個，站上就只有一套 QR 產法，不必新增前端相依。取捨：網址會送到第三方服務產圖——那是既有做法，這裡跟著，沒有另立第二種失效方式。
- [x] **「登入頁」就是首頁**：整個 app 沒有 `/login` 路由，Google 登入按鈕在 HomePage 上，所以 [loginQr.ts](frontend/src/lib/loginQr.ts) 的 `loginPageUrl()` 回站台根網址（結尾斜線不重複、origin 為空時退成相對的 `/` 而不是把 `undefined` 編進 QR）。
- [x] **[LoginQrDialog.tsx](frontend/src/components/LoginQrDialog.tsx)** —— 三個決定了「在教室裡到底能不能用」的細節：(1) QR 圖固定放在白底面板上，掃描靠的是明暗對比，深色模式把黑碼放在深色面板上相機根本讀不到；(2) 網址本身也印出來並可複製，給掃不到的人；(3) `localhost` 會先講清楚——伺服器不知道自己對外的網址，QR 編的就是網址列裡的東西，`http://localhost:3000` 掃出來會指向掃描者自己的手機。這件事修不掉，但可以在畫面轉向全班之前說。判斷看的是**主機名不是通訊協定**：區網 IP（`http://192.168.1.20:3000`）是最常見的正常用法，不會被警告。關閉行為與 ARIA 沿用既有的 `useOverlayDismiss`。
- [x] **選單項目**排在「設定」之後、「匯入 ZIP」之前——它和設定一樣是「這個站」的事，而不是資料搬運。
- 測試：[loginQr.test.ts](frontend/src/lib/loginQr.test.ts) 7 項純函式（根網址、斜線、空 origin、loopback 對區網／對外、壞字串、丟進共用產生器後的編碼結果）＋[LoginQrDialog.render.test.ts](frontend/src/components/LoginQrDialog.render.test.ts) 5 項**真的用 `react-dom/server` 渲染**（每個案例換掉 `window.location.origin`：QR 圖編的網址、白底、區網不警告、localhost 警告、modal 的 ARIA）＋[loginQrWiring.test.ts](frontend/src/components/loginQrWiring.test.ts) 5 項接線守門。驗證：前端 `tsc`＋`vite build` 通過、全套 1147/1147；**視覺驗證**——用真的 Chrome 把對話框在淺色／深色兩個主題下各渲染截圖一次，QR 圖確實從產生器載入成功（`naturalWidth > 0`）。分支 `feat/login-qr-code`，已以 `--no-ff` merge 回 master，前端重新建置並確認**伺服器實際供應的 bundle 已含新字串**。
- 未做：選單本身沒能端到端點過——這個部署擋在 Google OAuth 後面，自動化過不了登入（既有限制，先前多輪也是如此）。

## OpenRouter 的 Gemini 語音全部失敗（使用者回報，2026-09-06）★ 使用者回報缺陷，不計入計數

使用者回報：用 OpenRouter 產生 Gemini 語音有問題（產生失敗／報錯，且在當日兩次 TTS 修改之前就有）。

- [x] **根因：OpenRouter 把模型下架了**。對 live endpoint 實測（2026-09-06）：`POST /api/v1/audio/speech` 送 `google/gemini-2.5-flash-preview-tts` 回 `400 Model … does not exist`（`google/gemini-2.5-pro-preview-tts` 同）；送 `google/gemini-3.1-flash-tts-preview`（2026-04 發布，取代 2.5）回 `200 audio/pcm;rate=24000;channels=1`。端點本身還在（不帶金鑰回 401 而不是 404），多人模式的 `provider.options` passthrough 在新模型上也回 200。`/api/v1/models` 已經查不到任何 Gemini TTS，`openai/gpt-4o-mini-tts`、`mistralai/voxtral-mini-tts` 這些名字則從來就不存在於這個端點。
- [x] **另一半是我們自己的**：設定頁的 placeholder 與說明從第一版（`abfbc093`）就寫 `google/gemini-3.1-flash-tts-preview`，[config.ts](backend/src/config.ts) 的預設卻是 2.5——「留空用預設」發下去的是一個不存在的模型。新增守門測試：前端 locale 與設定頁裡提到的每一個 TTS 模型名，都必須等於後端的預設（OpenRouter 與直連 Gemini 各比對一次）。
- [x] **只改預設救不了已經壞掉的帳號**（設定欄位有值就不會用預設），所以 [ttsModelRetirement.ts](backend/src/services/ttsModelRetirement.ts) 在送出前把已知下架的模型名換掉，兩條解析路徑（環境變數與帳號 settings.env）都套用，每個舊名只警告一次而不是每次合成都印。替換表**只列證實不存在的**：直連 Gemini 的 `gemini-2.5-flash-preview-tts` 不在其中——Google 沒有宣布退役，換掉一個還能用的模型只會無故改變旁白音色。
- [x] **`GEMINI_TTS_MODEL` 一起升到 `gemini-3.1-flash-tts-preview`**：既有守門測試要求兩個 provider 同代（同一個 voice name 跨代音色不同，換 provider 就會換旁白聲音）。OpenRouter 只剩 3.1，要維持同代就得兩邊一起動。**直連 Gemini 未實測**（本機沒有 Gemini 金鑰）；模型 id 取自 Google 官方文件，而 OpenRouter 走的正是同一個 Google AI Studio 後端。
- [x] **錯誤訊息給出路**：provider 回的 `400 … does not exist` 精確但沒說怎麼辦，現在補上「這個模型 <provider> 已經沒有了，請到設定頁改成現行的模型（目前可用：…）」。其他錯誤（金鑰、額度、逾時）原樣通過，不會被加上誤導的建議。
- 測試 [tts-model-retirement.test.ts](backend/test/tts-model-retirement.test.ts) 10 項：替換表、不該動的清單、空值、前後端預設一致的守門、兩條解析路徑都經過替換的接線守門、錯誤提示的加與不加。驗證：後端 `tsc` 全綠、全套 2090/2119（26 個失敗與 master 基準逐項相同）；前端 `tsc`＋`vite build`＋1130/1130。**端到端實跑**：以使用者帳號情境走專案自己的程式碼路徑（`getRuntimeAiSettings` → `synthesizeTtsPreview` → OpenRouter → 3.1），產出 2.18 秒音檔，內容為含多個數字的英文句子。分支 `fix/openrouter-tts-model-retired`，已以 `--no-ff` merge 回 master。
- 註：診斷期間使用者已自行把帳號設定改成 3.1；替換表是為了其他仍存著舊名的帳號與環境變數。
- 已知限制：模型下架這件事沒有自動偵測，下一次 provider 換代還是要人來發現後補進替換表；`/api/v1/models` 也查不到 TTS 模型，無法用它自動核對。

## 英文逐字稿的字數與時間估計（使用者回報，2026-09-06）★ 使用者回報缺陷，不計入計數

使用者回報：輸出是英文時，逐字稿編輯區那一列的字數計算與時間估計都不對（截圖：`2499 字 · 10:25`，該頁實際約兩分半）。

- [x] **根因** [speakingTimeEstimate.ts](frontend/src/lib/speakingTimeEstimate.ts)：整列建立在「一個字元 ≈ 一個音節」上（`Math.round(chars / 4)`）。中文成立，英文完全不成立——英文一個字平均五、六個字元，同一段話的字元數約是中文的三倍，再除以同一個 4，時間就高估三、四倍。而且被算進去的 `2499` 還包含 `[[ 語氣 ]]` 標記與 `Speaker N:` 標籤，那些送進 TTS 前就被剝掉、根本不會唸。
- [x] **改為照文字自己的語言計數**：CJK 逐字（維持每秒 4 字）、拉丁逐詞（每分鐘 140 字，與後端 [contentLanguage.ts](backend/src/services/contentLanguage.ts) 換算逐字稿長度目標時用的同一組數字，「要寫多長」與「估計多久」不再各說各話），兩邊各算各的再相加。判斷依據是**文字本身而不是簡報的語言設定**——這一列講的是編輯框裡這一段有多長，單頁被改寫成另一個語言時也要對；中英夾雜自然就是兩種單位各算一份。
- [x] **不會被唸的不算**：`[[ 語氣 ]]`、舊版 `{{ … }}`、Gemini 的單括號英文標籤、行首 `Speaker N:` 標籤（與後端 `stripSpokenToneTags`／`splitSpeakerPrefix` 對齊）。副作用：既有中文簡報顯示的字數會比以前略少——少掉的正是不會發聲的部分。
- [x] **標籤跟著單位走**：英文 `{n} words`／「{n} 個英文字」、中文維持 `{n} chars`／「{n} 字」，兩者都佔可觀時間時用合併形式 `{n} chars + {w} words`。次要語言佔比不到 10% 的秒數就不換單位（中文稿裡一個產品名不該讓那列變成「N 字 + 1 個英文字」），但它的時間照算。UI 語言與內容語言是兩回事，這裡由內容決定單位、由 UI 語言決定用哪個 locale 字串。
- [x] **順手移除** `frontend/src/lib/speechDuration.ts`（與其測試）：同一套 `chars ÷ 4` 的第二份實作，沒有任何地方引用，留著就是一份與新版互相矛盾的估算。
- 測試 [speakingTimeEstimate.test.ts](frontend/src/lib/speakingTimeEstimate.test.ts) 11 項（原 4）：中文維持原速率、英文 140 字＝一分鐘、數字不論幾位都算一個字、標記與講者標籤不計入、**回歸守門**（約 2500 字元的雙人英文頁 → 約 1:57，舊版 10:25）、混合計數、次要語言不換單位、空白輸入、標籤 key 選擇、`m:ss` 格式。驗證：前端 `tsc`＋`vite build` 通過、全套 1130/1130；以截圖那三段實地驗算：舊版 `311 字 · 1:18` → 新版 `30 個英文字 · 0:13`。分支 `fix/english-script-length-estimate`，已以 `--no-ff` merge 回 master。**未做實機視覺驗證**。
- 已知限制：每分鐘 140 字是通用值，不隨 `tts_speed` 或人設調整；縮寫（"API"）與長數字（"541 million"）都各算一個字，實際唸起來比一般字久一些，所以英文的估計偏保守。

## 英文簡報的數字被唸成中文（使用者回報，2026-09-06）★ 使用者回報缺陷，不計入計數

使用者回報：產生語音時，在英文模式下數字有時會用中文發音，一般文字則不會。

- [x] **根因**：數字是整份請求裡唯一「沒有自己語言」的東西——`2024`、`35%`、`$1.5M` 由模型依整體語境挑一種語言唸，而英文 deck 的整體語境當時全指向中文：(1) `ttsLanguageInstruction('en')` 回 `null`，英文完全沒有語言指示（理由是「英文文字自己就說明了語言」——對單字成立，對數字不成立）；(2) 就算有人設，包在英文文字外面的框架仍是中文寫的（「朗讀者的角色設定：」「Speaker N 的角色設定：」「以下為朗讀內容：」與全形冒號）；(3) OpenAI 路徑更嚴重——`buildTtsInstructions` 的標籤是「角色設定：」「這一段的語氣：」，而 `splitByToneMarkers` 沒有 `[[ 語氣 ]]` 標記時一律配預設語氣「平穩敘述」，所以**一個沒設人設、沒有語氣標記的英文 deck，每一段送出的 `instructions` 都是一句純中文**。
- [x] **修正** [ttsLanguagePrompt.ts](backend/src/services/ttsLanguagePrompt.ts)：新增 `EN_TTS_INSTRUCTION`，明白點名 number／digit／year／date／time／percentage／currency／unit／ordinal／acronym／symbol 一律用英文唸（不倚賴「用英文朗讀」自然涵蓋數字）；`ttsLanguageInstruction()` 改為每種語言都有指示。所有包裝字串集中成一張 per-language 標籤表（人設行、講者人設行、收尾行、冒號、預設語氣、`instructions` 欄位的標籤），英文 deck 的每一個字都是英文。中文措辭一字未改；沒有傳語言的呼叫端（無 deck 情境）仍拿到原本的中文標籤。
- [x] **預設語氣跟著語言**：`splitByToneMarkers(script, language)` 由 `defaultTtsTone(language)` 決定無標記段落的語氣（英文 `steady, even narration`），呼叫處帶入 `runtime.contentLanguage`。
- [x] **英文講者人設行寫成 `Persona for Speaker 1:` 而非 `Speaker 1:`**：多人模式是用 `/(^|\n)\s*Speaker\s*1\s*:/` 認腳本裡的對白，直接以 `Speaker 1:` 開頭的人設行會讓獨白頁被誤判成對話（中文的「Speaker 1 的角色設定：」因中間有字而天然不會誤判）。
- 涵蓋範圍：Gemini／OpenRouter（前綴 prompt）、OpenAI（`instructions` 欄位）、audio.cpp（`AUDIOCPP_TTS_PROMPT_STEERING` 開啟時的前綴）與試聽按鈕，都走同一組字串。
- 測試 [tts-language-prompt.test.ts](backend/test/tts-language-prompt.test.ts) 20 項（原 16）：新增「英文指示必須點名數字」「英文請求產生的每一個字串都不得含 CJK 字元」「英文人設行不會被誤判為對白」「預設語氣依語言」四項守門。驗證：後端 `tsc` 全綠；`tts-language-prompt` 20/20、`synthesize-audio`／`synthesize-audio-notebook`／`tts-preview-voice`／`audiocpp`／`content-language` 合計 130/130；後端全套 2081/2110，26 個失敗與 master 上跑同一套的失敗**逐項相同**（既有的平行執行互相干擾，與本次修改無關）。分支 `fix/tts-english-number-language`，已以 `--no-ff` merge 回 master。**未用真實 TTS 模型實測**（需要 provider 金鑰與有數字的英文 deck）。
- 已知限制：英文 deck 若逐字稿裡留有中文的 `[[ 語氣 ]]` 標記（舊資料或腳本模型沒照語言設定寫），那一段仍會帶一句中文進請求；語言指示排在最前面，但沒有主動改寫標記內容。

## 頁面元素層：像簡報軟體一樣在底圖上加文字／圖片／圖案（使用者要求，2026-09-05）★ 使用者要求功能，不計入計數

使用者要求：像一般簡報軟體一樣在頁面上加入文字／圖片／圖案，目前的圖片變成底圖；可調字型與樣式（含精細顏色）；圖片可 copy/paste 或從電腦上傳，一頁可放多張（原本貼上只能換底圖）；AI 功能使用時先把所有元素合成為單張圖再走原本流程。先寫設計文件，再依文件逐一實作。

- [x] **設計文件** [docs/page-elements.md](docs/page-elements.md)：與既有「React 頁＋烘焙」（[page-overlay-and-fusion.md](docs/page-overlay-and-fusion.md)）平行的另一條路——元素是結構化 JSON 而非 JSX、合成用 `node-canvas`（已是專案相依）而非 headless Chrome、不用轉換頁面型別、GSAP 動畫照常在合成圖上播。真相來源原則不變：**`<uid>.jpg` 從「底圖」變成「合成結果」，底圖搬到 `<uid>.base.jpg`**，全 codebase 十幾個讀 `image_path` 的 AI 路徑與八個匯出路徑一個都不用改——這就是「先合成單張圖再用原來的」。
- [x] **資料模型**：`pages/<uid>.elements.json`（`version`＋元素陣列，順序＝疊放順序）、`<uid>.base.jpg`、素材 `<uid>.el-<nanoid8>.<ext>`；`pages.elements_path` 欄位（NULL＝沒有元素）。座標存 0..1 比例（與手寫畫布同），字級／線寬／內距存「參考像素」（底圖高 1080 為基準），瀏覽器與伺服器各乘自己的比例。顏色只收 `#rrggbb`／`#rrggbbaa`／`rgba()`；字型鍵 `sans`／`serif`／`mono`／`kai` 兩端各對一組字型堆疊。
- [x] **後端** [pageElements.ts](backend/src/services/pageElements.ts)＋[pageElementsRender.ts](backend/src/services/pageElementsRender.ts)＋[page-elements.ts](backend/src/routes/pdfs/page-elements.ts)：zod 全面驗證（≤100 個、文字 ≤2000 字、顏色白名單、素材檔名須以該頁 uid 為前綴）；`PUT …/elements` 首次存檔把當下的圖片採用為底圖、合成（CJK 逐字／拉丁逐詞換行、對齊、底色圓角、底線、旋轉、透明度、圖片 contain/cover/fill、七種圖案）、重做縮圖與封面、提交進簡報 git；清空元素則底圖復位並刪掉所有元素檔。素材上傳 `sharp` 實際解碼、≤8 MB、長邊 >2048 縮圖、不收 SVG。`GET …/base-image` 給前端疊圖用。
- [x] **兩種「寫入新圖」的語意**：`replace-image` 多收 `mode`——`base`（預設；更換底圖，元素保留並重新合成）／`fuse`（AI 重繪的結果已含元素像素，元素層整個拿掉）。前端套用 AI 預覽時依頁面有無元素自動帶 `fuse`，預覽對話框先講明「元素會成為圖片的一部分」；背景批次重繪（`worker/regenerate.ts`）寫回後同樣 fuse。刪頁一併清元素檔；匯出／匯入加 `page-elements.json` sidecar。
- [x] **前端顯示**：detail 內嵌 `elements`＋`base_image_url`；有元素的頁面 `<img>` 改顯示底圖（顯示合成圖再疊一層會重影），[PageElementsLayer](frontend/src/components/slide/PageElementsLayer.tsx) 作為 `SlideRenderer` 的 children 掛在一般面板與全螢幕兩個版面（排在手寫畫布之前，筆跡蓋在元素上），動畫頁跟著 GSAP 一起動；同步 follower／分享唯讀都看得到。
- [x] **前端編輯**：新增「🧩 元素」分頁（[PageElementsTab](frontend/src/pages/play/PageElementsTab.tsx)）——加入文字／上傳圖片（可多選）／七種圖案／更換底圖；屬性面板依選取顯示字型、字級、粗斜底線、水平／垂直對齊、行高、文字色與底色（原生色盤＋hex 輸入＋透明度滑桿）、內距、圓角、填滿方式、填色／描邊／線寬、疊放順序、位置尺寸旋轉不透明度。投影片上直接點選、拖曳、八個縮放把手（Shift 鎖長寬比）、旋轉把手（Shift 吸附 15°）、雙擊文字就地編輯、Delete／方向鍵微調／Ctrl+D／Ctrl+Z／Ctrl+Shift+Z。[usePageElements](frontend/src/pages/play/usePageElements.ts) 管草稿：停手 800ms 自動儲存、換頁或離開分頁時立即送出、儲存狀態與重試。
- [x] **貼上與上傳**：圖片頁貼上／拖放圖片一律變成圖片元素並切到元素分頁（React 頁維持換底圖、notebook 忽略），連貼三張就是三個元素；元素分頁開著時貼純文字變成文字元素。原本「貼上就換底圖」改為明確的「更換底圖」按鈕。
- [x] 測試：後端 [page-elements.test.ts](backend/test/page-elements.test.ts) 11 項（schema／換行／合成取樣像素含旋轉、透明度、文字、圖片／PUT 流程含底圖採用與復位／權限與頁面型別／素材上傳與孤兒清除／`replace-image` 兩種 mode／刪頁清檔／share token）；前端 [pageElements.test.ts](frontend/src/lib/pageElements.test.ts) 9 項純函式＋[pageElementsWiring.test.ts](frontend/src/pages/play/pageElementsWiring.test.ts) 6 項原始碼守門（三個顯示點都掛層、底圖規則、貼上分流、fuse、分頁接線、前後端字型／圖案／顏色白名單一致）。
- [x] **文字改為 Markdown＋數學、線條改成兩端點元素、合成改以 Chrome 優先**（使用者接著要求，2026-09-05）：(1) 文字元素內容是 Markdown，走筆記／留言共用的 `MarkdownMath`（標題、粗斜體、程式碼、安全連結、條列、表格、KaTeX 行內／區塊數學），`.ms-el-md` 樣式以 `em` 相對元素字級；播放時連結可點、編輯時點連結是選取。(2) 直線／箭頭不再是圖案：`LineElement` 存兩個端點 `x1,y1,x2,y2`，投影片上各自拖曳（Shift 吸附 0／45／90°）、拖線身整條平移，箭頭是兩端各自的旗標，面板可直接輸入端點座標。(3) 合成優先用 headless Chrome（沿用 React 頁烘焙的 `renderSlideToJpeg`）——[pageElementsDocument.ts](backend/src/services/pageElementsDocument.ts) 把底圖＋元素排成與畫面相同 CSS 的 HTML，文字由 [markdownMathHtml.ts](backend/src/services/markdownMathHtml.ts)（`MarkdownMath` 的伺服器端雙胞胎，KaTeX 字型內嵌成 data URL、只在有數學時才帶）渲染；沒有 Chrome 或執行時失敗則退回 node-canvas 畫純文字投影。**已用真實 Chrome 合成一頁實測**（標題、行內與區塊公式、連結底線、表格、箭頭、旋轉星形皆正確）。前後端各一份 Markdown 文法，守門測試比對 token 正規表達式與 `.ms-el-md` 樣式區塊。`katex` 加進 backend 相依（lockfile 只多一行）。分支 `feat/page-elements-markdown-lines`，已 merge 回 master 並同步 `worktree/demo16`。
- 驗證：後端 `tsc` 全綠、`page-elements` 15/15（新增 4 項）、`reactSlideBake` 9/9、`export-import-notebook` 2/2、`page-operations-permission` 31/31；前端 `tsc`＋`vite build` 通過、前端全套 1116/1116（守門測試新增 2 項）。（第一版數字：新測試 11/11、前端 1114/1114。）分支 `feat/page-elements`（三個 commit：設計文件／後端／前端），已以 `--no-ff` merge 回 master 並同步到 `worktree/demo16`（2026-09-05）；**未做實機視覺驗證**。
- 已知限制（文件 §2.5／§7）：合成用伺服器字型、畫面用瀏覽器字型，換行位置可能差一兩個字；伺服器缺 CJK 字型會畫出方塊（不內嵌字型）。無群組／對齊線／富文字；手寫畫布與 GSAP overlay 仍進不了匯出（既有缺陷）。


## 剪下底圖區域做動畫（使用者要求，2026-09-05）★ 使用者要求功能，不計入計數

使用者要求：AI 產生底圖後常想讓其中一部分用動畫逐漸顯示——在底圖上框出區域、把區域剪下、用 AI 把區域從底圖移除變成背景，之後就能對這些區域用動畫功能。

- [x] **設計**（[docs/page-elements.md](docs/page-elements.md) §9）：剪下的區域存成該頁的**插圖素材**（figure，`source: 'cutout'`、`bbox` 記原位），抹除沿用 React 頁抽文字的擦背景幾何（`computeEraseContext`＋`compositeErasedRegion`：只送加了 padding、符合模型長寬比的裁切給模型，回來只把框內像素貼回），再為每個框在 GSAP 規格加一個 `overlay-image` 效果放回原位（淡入 0.8 秒、依序間隔 1 秒、**沒有 exitDuration**——出現了就留著）。之後的調整全在既有的動畫分頁。
- [x] **後端** [pageCutouts.ts](backend/src/services/pageCutouts.ts)＋[page-cutouts.ts](backend/src/routes/pdfs/page-cutouts.ts)：`POST /api/pdfs/:id/pages/:n/cutouts`（`regions[]` 0..1、選填 `prompt`／`animate`）。裁切一律取自**未動過的原圖**（重疊的框不會裁到已抹掉的區域）；抹除後的圖以 `replacePageBaseImage()` 寫回——有元素層就寫 `base.jpg` 並重新合成、沒有就直接成為 `<uid>.jpg`。逐框回報 `done`／`failed`，失敗的框不建素材、不加效果、底圖保留原樣；全部失敗回 502 不寫任何東西。模型呼叫以 `CutoutEraser` 注入，測試用「把洞塗白」的假函式跑完整流程。`addPageFigure` 多了 `bbox`／`source` 選項；`FigureEntry.source` 加 `'cutout'`（前端 `PageFigure.source` 順手補上漏掉的 `'uploaded'`）。
- [x] **前端**：元素分頁新增「✂️ 剪下區域做動畫」面板（[CutoutRegionsPanel.tsx](frontend/src/pages/play/CutoutRegionsPanel.tsx)）——「框選區域」模式下在投影片上拖曳畫框（可多個、點框移除，[CutoutRegionsOverlay.tsx](frontend/src/components/slide/CutoutRegionsOverlay.tsx)），列出區域、給 AI 的補充說明、是否加動畫，按下後逐框顯示結果並可一鍵「前往動畫分頁」。`usePageAnimation` 新增 `reloadAnimationSpec()`——動畫草稿以 pageKey 快取，伺服器改了規格必須主動重抓，否則動畫分頁看到的是舊規格。
- [x] 測試：後端 [page-cutouts.test.ts](backend/test/page-cutouts.test.ts) 4 項（幾何與遮罩；完整流程：素材為紅色方塊、底圖該處變白、規格多一個 `overlay-image` 且 params 為原位百分比、頁面轉 `gsap-image`；有元素層時底圖被換而合成圖保留元素、`animate:false` 不改頁面型別；部分失敗只建一個素材／效果、全部失敗 502、403／409／400）；前端 `cutoutRegions.test.ts` 2 項＋守門測試 1 項。
- 驗證：後端 `tsc` 全綠、`page-cutouts` 4/4、`figure-assets` 8/8、`pdf-figures` 11/11（1 skip）、`page-elements` 15/15、`mcp-figures` 9/9；前端 `tsc`＋`vite build` 通過、全套 1119/1119。分支 `feat/page-cutouts`，已 merge 回 master 並同步 `worktree/demo16`。**未用真實模型實測抹除品質**（模型呼叫走與 React 頁擦背景相同的 `images.edit` 路徑）。
- [x] **出現時機與位置交給 AI**（使用者接著要求，2026-09-05；文件 §9.5）：[cutoutPlacement.ts](backend/src/services/cutoutPlacement.ts) 把**抹除後的頁面**、每塊剪下的圖片（附原位）與該頁逐字稿句子（`splitScriptIntoSentences`，最多 20 句）交給有視覺能力的 LLM，逐塊回答「講到哪一句時出現」與「顯示在哪裡」。前者寫成 `startTrigger: { type: 'transcript-line', line, anchor: 'start' }`（數字 `start` 仍是依序值作為沒有旁白時間的備援），後者寫進 `params`，高度一律由圖片長寬比推出、超出頁面往內推。提示詞明說原位通常就是對的、只有明顯更好才搬且不得蓋到文字。模型沒回或超出範圍退回原位；模型失敗或沒有 LLM（`llmAvailability().enabled`）整組退回「原位＋依序出現」。`placer` 與 `eraser` 一樣注入，測試用假 placer 驗證觸發與位置真的進了規格、也驗證 placer 拋錯時退回原位。回應與面板逐塊顯示「第 N 句開始時出現：『…』」與位置。後端 `page-cutouts` 6/6（新增 2 項）、前端全套 1119/1119。分支 `feat/cutout-placement`，已 merge 回 master 並同步 `worktree/demo16`。**未用真實 LLM 實測**挑句與定位品質。
- [x] **自動偵測要剪的區域**（使用者接著要求「是否能自動決定切割的範圍」，2026-09-05；文件 §9.6）：[cutoutDetect.ts](backend/src/services/cutoutDetect.ts)＋`POST …/cutouts/detect`。第一段是決定性的影像分析——縮到 320px、邊框最常見顏色當背景、色距超過門檻為內容、膨脹讓字形連成塊、4-連通元件外框、相近框合併、去掉雜點與整頁框；第二段（有 LLM 時）把畫了紅色編號框的圖與講稿交給視覺模型，只請它回答「哪些編號屬於同一單位、哪些是裝飾不保留、每個單位是什麼」——**模型不產生座標**（避開 VLM 報座標不準的老問題），座標一律來自像素分析。模型失敗或沒有 LLM 就回第一段結果。偵測結果不直接剪：填進區域清單並打開框選模式讓使用者確認增刪；模型的說明成為剪下素材的 caption（`regions[].label`）。測試 [cutout-detect.test.ts](backend/test/cutout-detect.test.ts) 5 項（合成投影片三個區塊含「字形連成一塊」、空白頁與整頁大塊回空、遮罩／元件／合併純函式、refinement 映射、路由含 refiner 注入與失敗退回）。後端 5/5＋`page-cutouts` 6/6、前端全套 1120/1120。分支 `feat/cutout-detect`，已 merge 回 master 並同步 `worktree/demo16`。**未用真實 LLM 實測分組品質**；像素分析對背景是漸層或照片的頁面效果會較差（門檻以單一背景色為準）。
- [x] **重生對話框加入批次剪下**（使用者要求「在重生中加入自動切割圖片並產生動畫的選項，一次處理大量頁面」，2026-09-05；文件 §9.7）：新增重生步驤 `cutout`（body `cutouts: { prompt?, animate? }`），對選中的每個圖片頁依序做偵測（§9.6，有 LLM 就分組標註）→ 裁下、抹除（§9.2）→ 定時定位（§9.5）。**排在最後**——要處理重生後的圖片，且 AI 焦點動畫會整份改寫規格。快照把圖片與動畫規格都備份（`snapshotTargetsFor()`），「回復」能一起還原；偵測不到的頁略過、抹除失敗的頁記錄後繼續。三個模型協作者集中在 [cutoutDeps.ts](backend/src/services/cutoutDeps.ts)，互動路由與批次步驤用同一組（測試 hook 也搬過去）。worker 對剪下服務改用動態 import——靜態 import 會經 `page-operations → worker/regenerate → pageCutouts → reactSlideTextExtract → reactSlide` 形成循環，測試載入時撞 TDZ。前端重生對話框多一個「✂️ 自動剪下區域並產生動畫」選項與說明，進度列多一個步驤標籤。測試 [regenerate-cutouts.test.ts](backend/test/regenerate-cutouts.test.ts) 2 項（四頁：兩頁有區塊、一頁空白、一頁 React——只處理三頁、兩頁產生素材與 `startTrigger` 效果、回復後圖片位元組與 `render_type` 復原；某頁抹除失敗不中斷）。後端 `regenerate-*` 既有測試 17/17；前端 `tsc`＋`vite build` 通過、全套 1120/1120。分支 `feat/regenerate-cutouts`，已 merge 回 master 並同步 `worktree/demo16`。
- [x] **開場不留白、圖片先於語句**（使用者要求，2026-09-06；文件 §9.5）：最上方且上緣落在頁面上方 25%（標題位置）的那一塊改為 `start: 0`、不掛 `startTrigger`，一開始就顯示；其餘塊由「講到第 N 句時出現」改為「第 N-1 句開始時淡入」（`startTrigger.line = N-1, anchor: 'start'`），保證圖片一定在講到它之前出現；配到第一句的直接立即顯示。回應與面板多回報 `reveal`（`immediate`／`before-sentence`／`timeline`）。測試：`page-cutouts` 新增 1 項（標題區、配到第一句、非標題三種情況）並更新既有期望，`regenerate-cutouts` 同步更新；後端 7/7＋2/2，前端 38/38、`vite build` 通過。分支 `feat/cutout-reveal-timing`，已 merge 回 master 並同步 `worktree/demo16`。
- [x] **編輯時看得到已剪下的區域**（使用者回報「之前切割的區域似乎沒有顯示出來」，2026-09-06；文件 §9.8）：剪下後底圖那一塊已抹成背景、疊回來的圖片只在播到它的動畫時才出現，回到元素分頁看起來像少了東西。元素分頁多一節「這一頁已剪下 N 個區域」——列出 `source: 'cutout'` 的插圖（縮圖、說明、位置），勾選「編輯時顯示在原位」（預設開）就以虛線框把每塊畫回動畫效果指定的位置（沒有效果的用原 bbox；[CutoutFiguresPreview.tsx](frontend/src/components/slide/CutoutFiguresPreview.tsx)，純顯示不吃指標），並可一鍵到動畫分頁調整。資料來自 `fetchPageFigures`＋`fetchPageAnimation`，換頁與頁面更新時重抓。守門測試 1 項；前端 `tsc`＋`vite build` 通過、全套 1128/1128。分支 `feat/cutout-existing-preview`，已 merge 回 master 並同步 `worktree/demo16`。
- [x] **剪下歷史＋草稿式編輯：還原／重新框選／隱藏**（使用者要求通盤檢討後採方案 A 並確認細節，2026-09-06；文件 §9.9）：(1) 底圖不再被改寫——第一次剪下時存無損 PNG「剪下原圖」，每剪一塊存 AI 重繪框內像素的「補丁」，`pages/<uid>.cutouts.json` 記錄框／素材／補丁／效果；底圖永遠＝原圖＋仍生效的補丁一次合成、只壓一次 JPEG（[cutoutHistory.ts](backend/src/services/cutoutHistory.ts)）。(2) 還原＝從清單拿掉並重新合成，位元組級精確、不需模型，素材與效果一併刪除（新增 `removePageFigure`）；重新框選＝還原＋以新框重剪（裁圖取自原圖，抹除時模型看到的是目前畫面）；隱藏／顯示只把效果移出／放回規格（移出的效果存在清單裡以便原樣放回）。(3) 草稿式：還原、重新框選、新框全部先記在前端草稿，畫面即時近似——待還原的塊以裁圖疊回原框（綠框）、新框用斜線網底標示將被抹除；按「套用變更」才送 `POST …/cutouts/apply { restore, cut }`，伺服器套用還原、從歷史合成、只對新框跑 AI、底圖寫一次；失敗的框留在草稿可重試；隱藏／顯示立即生效（`PATCH …/cutouts/:figureId`）。(4) 邊界：AI 重繪／更換底圖／融合會清掉歷史（素材與效果保留，只剩隱藏與貼回式還原）；改版前剪的區域以「舊資料」標示，還原時把裁圖貼回原框。批次重生走同一條 `applyCutoutChanges()`，因此也會建立歷史；worker 對剪下服務仍是動態 import。測試 [cutout-history.test.ts](backend/test/cutout-history.test.ts) 4 項（原圖與補丁、精確還原且不呼叫模型、隱藏顯示、舊資料貼回、更換底圖使歷史失效）；`page-cutouts` 7/7、`regenerate-cutouts` 2/2、`cutout-detect` 7/7；前端守門 14/14、全套 1128/1128、`vite build` 通過。分支 `feat/cutout-history-draft`，已 merge 回 master 並同步 `worktree/demo16`。**未做實機視覺驗證**。
- [x] **預覽用未剪下的原圖**（使用者回報「preview 在切割完後幾乎都變成空白」，2026-09-06；文件 §9.10）：有剪下歷史的頁面，縮圖與第一頁封面改由「剪下原圖」產生（`cutoutPreviewSourcePath()`，在 `finishPageImage` 與縮圖路由兩處），縮圖比 manifest 舊時在請求時重建一次（改版前已剪的頁面因此自動更新）。detail 多回 `has_cutouts`，一般面板對這種頁面改用完整圖片而非縮圖（`slideImageUrlForPage`）——縮圖現在是原圖，播放時動畫需要抹除後的底圖才有東西可揭露；全螢幕不變。歷史清掉時回到一般規則。測試：`cutout-history` 新增 1 項（縮圖保留紅色方塊、`/image` 仍是抹除後的底圖、`has_cutouts` 隨還原變 false）；前端 lib 測試補 1 斷言；後端 14/14、前端 1128/1128。分支 `fix/cutout-preview-source`，已 merge 回 master 並同步 `worktree/demo16`。
- 已知取捨：疊加動畫繼承既有缺陷——匯出的 JPG 是抹除後的底圖，動畫層進不了匯出（文件 §9.4）。


## 全螢幕以簡報筆逐個動畫前進／後退（使用者要求，2026-09-06）★ 使用者要求功能，不計入計數

使用者要求：全螢幕時提供切換前後動畫位置的功能，讓簡報筆能在不同動畫位置控制；原本的上一頁／下一頁改用其他方法切換。

- [x] **步驤模型** [animationSteps.ts](frontend/src/lib/animationSteps.ts)：一頁的「動畫位置」＝已解析規格（`startTrigger` 已換成秒數的 `currentAnimationSpec`）裡各效果的開始時間，排序去重（相距 0.15 秒內視為同一步、`pause-playback` 不算、未啟用的規格沒有步驤）。`presenterStepAction(steps, time, dir)` 決定該 seek 到鄰近的步、還是翻頁——沒有下一步就翻下一頁、在第一步之前就翻上一頁，與簡報軟體「先播完 build 再換頁」一致；沒有動畫的頁直接翻頁，行為與以前相同。
- [x] **按鍵**（[PlayPage.tsx](frontend/src/pages/PlayPage.tsx) 鍵盤處理）：全螢幕時 `→`／`PageDown` 前進一步、`←`／`PageUp` 後退一步（簡報筆送的多半是這兩組其中之一），透過既有的 `handleSeekToTime()` seek（有音訊就動 `<audio>`，沒有就動計時器；follower 端本來就被擋）；`Shift+←／→` 與畫面上的上一頁／下一頁按鈕仍直接翻頁。非全螢幕不變。規格與目前時間放在 ref 裡供按鍵讀取，避免鍵盤 listener 隨每個播放 tick 重新註冊。
- [x] **指示**：全螢幕頂端徽章列多一個「▶ 動畫 n/m」（只在該頁有步驤時出現），滑過顯示按鍵說明；放在既有的三欄格線容器內，不會與其他徽章重疊（`fullscreenTopBar.test.ts` 仍通過）。
- [x] 測試：`animationSteps.test.ts` 4 項（排序合併／前後步／位置／動作決策含兩端翻頁與無動畫）＋守門 1 項（按鍵處理走步驤判斷、只在全螢幕且非 Shift、翻頁仍是備援、徽章讀目前步）。前端 `tsc`＋`vite build` 通過、全套 1127/1127。分支 `feat/fullscreen-animation-steps`，已 merge 回 master 並同步 `worktree/demo16`。**未做實機驗證**（需要簡報筆與有動畫的頁面）。
- 取捨：seek 到某一步時，有音訊的頁面旁白也會跟著跳到那個時間點（動畫本來就是跟旁白同步的）；要「只推進動畫不動旁白」需要另一套獨立於時間軸的 build 模型，本輪不做。
- [x] **進頁的空白畫面算第一步**（使用者指正「有四個動畫效果時，除非第一個動畫在第 0 秒或第一句話開始，動畫第一步應該是沒有任何動畫效果，所以四個效果應該有五步」，2026-09-07）：原本步驟只有各效果的開始時間，四個中途出現的效果顯示「0/4」、從第一個效果按 ← 會直接翻回上一頁。改為第一步永遠是進頁的第 0 秒：第一個效果晚於開頭（第 0 秒或第一句開始，容許 0.15 秒）就在前面補一步「尚未有動畫」，四個效果成五步（進頁 1/5、按 → 揭露第一個、從第一個按 ← 回到空白頁、空白頁再按 ← 才翻頁）；第一個效果本來就在開頭的，它就是進頁狀態，步數不變且該步正規化為第 0 秒（進頁即 1/4，即使 Whisper 時間軸讓第一句從 0.6 秒才開始）。`animationStepTimes(spec, { firstSentenceStart })` 多收第一句開始秒數，鍵盤處理的 ref 與全螢幕徽章都傳 `sentenceTimeline[0]?.start`，兩處算法一致（守門測試釘住）。純函式測試 4 → 5 項（補五步、開頭效果、第一句前導三種情況）、守門測試更新；前端 `tsc`＋`vite build` 通過。分支 `fix/animation-steps-initial-state`，已 merge 回 master 並同步 `worktree/demo16`（重建其前端）。未做實機驗證。
- [x] **暫停時步驟停在淡入的第 0 幀**（使用者回報「TNQ62wZM_z 第一頁的動畫，第一步和第二步都沒有顯示任何動畫效果」，2026-09-07）：查證該頁四個剪下效果掛在第 2／8／16／19 句，估算模式解析為 8.33／38.6／73.83／94.38 秒，步驟本身正確；問題是暫停狀態下 seek 到效果的開始秒數，GSAP 時間軸停在淡入進度 0（透明度 0），所以第二步仍是空白、第三步才看到第一個效果——每一步都慢一拍。修法把進頁用的 [pageEntryTime.ts](frontend/src/lib/pageEntryTime.ts) 規則推廣：暫停時只要停在有效果開始的時刻（容許 0.2 秒，與步驟模型的合併窗口一致），時間軸就呈現在那些效果進場完成的時刻、但不超過下一個效果開始前 0.01 秒；播放中或停在沒有效果開始的地方不變，按播放仍 seek 回真實時間讓進場照常演出。三個 seek 點（建立、播放／暫停切換、時間變動）本來就走同一個函式，不用改接線。測試新增 1 項（該頁的四個秒數、音訊 seek 落點微差、合併步驟）、既有 2 項與守門測試通過；前端 `tsc`＋`vite build` 通過。分支 `fix/presenter-step-paused-presentation`，已 merge 回 master 並同步 `worktree/demo16`（重建其前端）。未做實機驗證。
- [x] **從第一步退回上一頁要停在上一頁的最後一步**（使用者回報「用左鍵向前移動動畫時，移到前一頁應該變成前一頁的最後一個動畫，目前會變成前一頁的第一個動畫」，2026-09-07）：原本退回只是 `goPrev()`，上一頁從第 0 秒開始、所有效果都還沒出現。改為鍵盤處理在「步驟判斷說要翻回上一頁」時把上一頁的頁碼記進 `landOnLastStepPageRef`，一個 effect 等該頁的規格解析完成（有旁白的頁還要等音訊 metadata，否則 `duration` 仍是 0、seek 是空操作，且掛在句子上的開始時間也還不知道）再 seek 到它的最後一步；不是 `gsap-image` 的頁或翻到別頁就清掉。暫停狀態下靠上一輪的呈現規則，所有效果都是進場完成的樣子。守門測試補 4 項斷言；前端 `tsc`＋`vite build` 通過。分支 `fix/presenter-step-back-lands-on-last-step`，已 merge 回 master 並同步 `worktree/demo16`（重建其前端）。未做實機驗證。


## 動畫編輯器改成摘要列＋一次展開一個（使用者要求，2026-09-06）★ 使用者要求功能，不計入計數

使用者要求：動畫編輯器平常只顯示一個摘要說明，點下去才展開成編輯器，一次只顯示一個編輯器的內容。

- [x] **摘要列**：每個效果收成一列——序號、類型、開始時機（秒數，或「第 N 句開始／結束」）、長度、內容摘錄（文字說明的字、條列項目、公式、素材 id，超過 24 字截斷），右側保留 ⏮ 跳到開始。摘要文字由純函式 [animationEffectSummary.ts](frontend/src/lib/animationEffectSummary.ts) 產生（3 項測試）。
- [x] **手風琴**：`expandedEffectId` 單一值而非集合，點摘要列展開該效果的完整編輯表單並收起其他的；再點一次收合。`Ctrl／⌘＋點` 仍是多選（合併效果）不觸發展開。表單內容只在展開時渲染（[AnimationEditorTab.tsx](frontend/src/pages/play/AnimationEditorTab.tsx)）。目前播放到的效果仍以紫框標示，收合狀態也看得到。
- [x] 測試：守門 1 項（單一展開 id、點擊互斥切換、摘要列、表單只在展開時渲染）；前端 `tsc`＋`vite build` 通過、全套 1133/1133。分支 `feat/animation-editor-accordion`，已 merge 回 master 並同步 `worktree/demo16`。**未做實機視覺驗證**。
- [x] **摘要列補上位置、時間、對應句子與縮圖**（使用者接著要求「摘要需要能分開動畫在哪裡，圖片顯示縮圖，顯示時間及對正的逐字稿並標第幾句」，2026-09-06）：每列多一個 16:9 迷你圖，把效果的框畫在上面（滑過顯示 x／y／寬高百分比）；第一行是類型、開始時間（時鐘格式）、長度與內容摘錄；第二行是「第 N 句：…」——有 `startTrigger` 就是它指的句子（錨在句尾的標「結束時」），時間型效果則找開始時間落在哪一句（`effectSentence()`，邊界秒數歸屬於該秒開始的句子），沒有旁白顯示「（未對應逐字稿）」；`overlay-image` 右側顯示該素材縮圖。純函式新增 2 項測試、守門測試改為驗證這四樣；前端全套 1135/1135。分支 `feat/animation-summary-details`，已 merge 回 master 並同步 `worktree/demo16`。


## Markdown 支援 `[文字](網址)` 連結（使用者要求，2026-09-04）★ 使用者要求功能，不計入計數

使用者問「markdown 中的連結要怎麼寫」，查證後發現**寫了也沒用**——[MarkdownMath](frontend/src/components/MarkdownMath.tsx) 的行內語法只有粗體／斜體／行內碼／行內數學四種，`[文字](網址)` 會原樣顯示成方括號，裸網址也不會自動連結。使用者要求加上。

- [x] **加上連結 token**：`INLINE_SOURCE` 新增 `[文字](網址)`，文字段遞迴處理（連結裡的 `**粗體**`／行內碼／數學照樣生效），網址段不允許空白與括號，免得把後面整段文字吞進網址。頁面備註、留言、AI 回答等所有走 `MarkdownMath` 的地方一併受惠。
- [x] **網址把關**：新增 [markdownLink.ts](frontend/src/lib/markdownLink.ts) 的 `safeMarkdownLinkHref()`——這是這份 Markdown 裡**唯一「使用者寫的字會變成 DOM 屬性」的地方**（其餘一律是 React text node，只有 katex 輸出走 `dangerouslySetInnerHTML`），因此在進 `href` 之前就把 scheme 收斂：接受 `http`／`https`／`mailto` 與站內絕對路徑，擋掉 `javascript:`／`data:`／`file:` 與 `//host`（看起來像站內路徑、其實會連出站）。**不接受的網址原樣顯示整段文字**，讓寫的人看得出來自己寫了什麼，而不是靜靜變成沒有連結的字；`www.example.com` 這種沒有 scheme 的寫法同理擋掉——瀏覽器會當成相對路徑，連去的地方多半不是作者想的那個。
- [x] **開新分頁的規則**：外部連結 `target="_blank" rel="noopener noreferrer"`，站內路徑留在原分頁——授課途中點到連結不該把整個簡報導走。
- [x] 測試：`markdownLink.test.ts` 6 項（各種 scheme、大小寫、前後空白、protocol-relative、換行拆開的 scheme）＋ [MarkdownMath.links.test.ts](frontend/src/components/MarkdownMath.links.test.ts) 5 項——用 `react-dom/server` 真的把元件渲染成 HTML 再斷言 `<a>`，是這個 repo 第一個渲染測試；這種與安全相關的行為值得驗真的輸出而不是原始碼字串。
- 驗證：前端 `tsc --noEmit` 通過、`vite build` 通過、前端全套 1099/1099 通過（新增 11 項）。分支 `feat/markdown-links`。


## 測試用的 AI 帳號：單元測試可借用某個帳號的 LLM/TTS（使用者要求，2026-09-04）★ 使用者要求功能，不計入計數

使用者要求：設計一個測試用的帳號讓單元測試可以使用，並能在 `.env` 指定 LLM/TTS 要從哪一個帳號取得。

現況盤點：AI 設定是**每個帳號各一份**（`accounts/<id>/settings.env`，見 [aiSettings.ts](backend/src/services/aiSettings.ts)），而測試跑在沒有登入的情境下——`currentAccountId()` 回 `default`，那份設定通常是空的。於是「這條路徑接上真的模型還會不會動」只能手動起 dev server 驗（本輪之前幾個修正的「未做實機驗證」正是卡在這裡）。

- [x] **`.env` 指定測試帳號**：新增 `TEST_AI_ACCOUNT_ID`（[config.ts](backend/src/config.ts) → `config.testAiAccountId`）。
- [x] **借用帳號情境**：新增 [testAiAccount.ts](backend/src/services/testAiAccount.ts)——`runWithTestAiAccount(fn)` 以既有的 `runWithAccountId()` 進入該帳號情境，底下所有既有呼叫（`getRuntimeAiSettings`／`getOpenAIClient`／`synthesizeTtsPreview`…）自動拿到該帳號的 key、模型與語音，**被測程式碼一行都不用改**。
- [x] **可用性判斷複用既有邏輯**：`llmTestAccount()`／`ttsTestAccount()` 直接包既有的 `llmAvailability`／`ttsAvailability`（不重寫「這個 provider 有沒有 key」的規則），回傳 `{ available, reason, provider, accountId }`；`reason` 就是給 `test(..., { skip })` 用的訊息，因此**沒設定時測試會明確略過並說明怎麼啟用**，CI 或沒填 key 的機器照常綠燈。
- [x] **帳號範本進版控、金鑰不進版控**：新增 [accounts.example/test/settings.env](accounts.example/test/settings.env)（`accounts/` 整個在 .gitignore，故範本另放），建議另開測試專用帳號並預設 `MONTHLY_BUDGET_USD=1`——測試會真的花錢、也會計入該帳號用量。說明文件 [docs/test-ai-account.md](docs/test-ai-account.md)、`.env.example` 也加了指引。
- [x] 測試／範例：[test-ai-account.test.ts](backend/test/test-ai-account.test.ts) 同時是機制本身的測試（3 項，不需要 key）與使用範例（2 項真的打 LLM／TTS，預設 skip）。
- 驗證：後端 `tsc --noEmit` 通過；新檔 3 pass／2 skip；帳號相關既有測試 31/31。**端到端實測過**：用一個填了假 key 的暫時帳號設定 `TEST_AI_ACCOUNT_ID`，三個情境測試通過、兩個實跑範例不再 skip 而是真的送到 provider（回 401 invalid_api_key）——證明 `.env` → config → 帳號情境 → provider client 這條路是通的；驗證後已刪除該暫時帳號。分支 `feat/test-ai-account`。


## 改寫逐字稿後「儲存並重生語音」仍是灰的（使用者回報，2026-09-04）★ 使用者回報 bug，不計入計數

使用者回報：用「AI 改寫」或「對話式改寫」更改逐字稿後，底下重新產生的按鍵應該 enable 才對。

根因：按鈕的 disabled 條件是 `hasScriptChanges`，也就是**純粹比對編輯器內容與已儲存的逐字稿**。但改寫走的 `POST /api/pdfs/:id/pages/:n/rewrite-script` 端點會把改寫後的稿子**直接寫進檔案**（[page-operations.ts](backend/src/routes/pdfs/page-operations.ts) 的 `writeFile(script_path, script)`），所以改寫完文字比對根本看不出差別——可是**語音還是改寫前那一段**。按鈕於是在最需要它的時候變灰，新稿子沒有辦法重生語音。

- [x] **enable 條件改為兩件事的聯集**：新增 [scriptSaveState.ts](frontend/src/lib/scriptSaveState.ts) 的 `canSaveScript({ hasScriptChanges, audioOutdated, busy, readOnly })`——文字有變**或**語音落後於逐字稿都要能按。投影片面板與全螢幕的兩顆同名按鈕共用它，不會各自漂移。
- [x] **追蹤「語音落後」**：`useScriptEditor` 新增 `scriptAudioOutdated`，由每一個改寫入口標記——AI 改寫的套用、對話式改寫的送出與復原（復原只還原編輯器內容，檔案裡仍是改寫後的稿子）、側欄聊天改寫；在重生語音成功、或 TTS 停用時的「只存檔」路徑成功後清掉。
- [x] **清除只跟著頁碼跑**：換頁時清旗標的 effect **只相依 `page_number`**。若把 `currentScript` 也放進相依，改寫後隨之而來的 detail 更新就會把旗標洗掉，按鈕又變回灰的——正是這次回報的樣子。
- [x] 測試：`scriptSaveState.test.ts` 8 項——4 項判斷本身（含「文字已落檔但語音未重生要可按」），4 項原始碼層級守門（每個改寫入口都有標記、兩條儲存路徑都有清除、清除 effect 的相依、兩顆按鈕共用 `canSaveScript`）。
- 驗證：前端 `tsc --noEmit` 通過、`vite build` 通過、前端全套 1088/1088 通過（新增 8 項）。分支 `fix/regenerate-enabled-after-rewrite`。**未做實機驗證**（需要可用的 LLM 與 TTS 設定）。


## 逐字稿旁新增「備註」分頁，排在第一個（使用者要求，2026-09-04）★ 使用者要求功能，不計入計數

使用者要求：把筆記留言中的頁面備註顯示在逐字稿旁、加上一個新的 TAB，並作為第一個 TAB；如果是空的就直接顯示逐字稿內容，有備註則顯示備註的內容。

- [x] **新分頁排第一**：`EditTab` 加入 `'note'`（[PlayPageContext.tsx](frontend/src/pages/play/PlayPageContext.tsx)、[useScriptEditor.ts](frontend/src/pages/play/useScriptEditor.ts)），[PlayPageSlidePanel.tsx](frontend/src/pages/play/PlayPageSlidePanel.tsx) 的分頁列在逐字稿之前插入 📝 備註。備註寫的是這一頁「要講什麼」、逐字稿是講出來的話，先看筆記再看稿子，故排第一。
- [x] **要開哪個分頁跟著頁面走**：換頁時若使用者正停在備註或逐字稿（也就是沒有刻意跑去提示詞／動畫等分頁），就依新的一頁有沒有備註挑一個——有備註給備註、沒有回到逐字稿；刻意選了其他分頁的人不打斷。effect 的相依**只有 pageNumber**：把備註內容也放進去的話，在備註分頁裡清空備註的當下就會被踢回逐字稿，等於邊編輯邊被搶走畫面。
- [x] **三個入口共用一塊**：從側邊欄抽出 `PageNoteBody`／`PageNoteEditButton`（[PageNoteEditor.tsx](frontend/src/pages/play/PageNoteEditor.tsx)），側邊欄、新分頁、全螢幕面板共用同一塊內容區與同一份狀態機——同樣的左右分割即時預覽、同樣的儲存路徑，不會因為「在哪裡改」而行為不同。
- [x] 分頁標籤用短的「備註」／`Notes`：這一列現在是 8 個 `flex-1` 分頁擠在 `overflow-hidden` 的容器裡，長標籤會被裁掉；完整名稱留在分頁內容的標題（`play.pageNote.heading`）。新增 i18n `play.pageNote.tab`／`heading`（zh-TW／en）並加入 `i18n.test.ts`。
- [x] 測試：`pageNoteFullscreen.test.ts` 改名為 [pageNoteEditors.test.ts](frontend/src/pages/play/pageNoteEditors.test.ts) 並擴充為 6 項——三個入口共用內容區與狀態機、編輯一定有預覽、左右分割看容器寬度、備註分頁排在逐字稿之前、換頁選分頁的規則、全螢幕兩面板互斥。
- [x] 修正（使用者要求「把備註改成內容，只顯示備註或是逐字稿內容，不要有內容以外的編輯 UI；要修改還是回原畫面，這個只做為頁面的總結」＋「內容 tab 應該是頁面的預設畫面」「tab 的位置應該不受下一頁上一頁影響」）：分頁改名為 **內容**（`EditTab` 的 `'note'` → `'content'`），內容規則不變但**整個唯讀**——有備註顯示備註（Markdown 渲染）、沒有就顯示逐字稿（`whitespace-pre-wrap` 純文字，逐字稿是含 `[[ ]]` 語氣標記的講稿原文，照原樣顯示比套 Markdown 忠實），兩者皆空給一句提示；標題列、編輯按鈕、textarea、儲存控制全部拿掉。編輯入口回到側邊欄的備註區與全螢幕的備註面板，逐字稿仍在隔壁分頁。另外把預設分頁改成內容（`useScriptEditor` 的初始值），並**移除上一輪的換頁自動選分頁**——它會在每次上一頁／下一頁時把分頁換掉。守門測試改為：內容分頁排第一且是預設、分頁區塊內不得出現任何編輯 UI、每個 `setEditTab` 都必須來自 `onClick`（自動切分頁的程式碼一回來就會紅）。前端 `tsc`＋`vite build` 通過、全套 1080/1080。分支 `feat/page-content-tab`。
- 驗證：前端 `tsc --noEmit` 通過、`vite build` 通過、前端全套 1080/1080 通過。分支 `feat/page-note-tab`。**未做實機視覺驗證**。


## 頁面備註改成 Markdown 文件＋編輯按鈕＋全螢幕即時預覽（使用者要求，2026-09-04）★ 使用者要求功能，不計入計數

使用者要求：把頁面備註改成一個 markdown 文件，加上編輯按鍵來編輯內容，全螢幕時並加上即時預覽。

現況盤點：備註原本是**純文字盒**——側邊欄一個永遠攤開的 `textarea`、失焦自動存（[PlayPageSidebar.tsx](frontend/src/pages/play/PlayPageSidebar.tsx) 的 `PageNoteSection`），全螢幕的 📝 只是靜態 `<span>`，看得到「這頁有備註」卻讀不到內容。備註寫的是這一頁要講的話，本來就想要標題／條列／強調／數學，那是一份文件；文件該渲染著讀、明確地進編輯模式改，而不是攤在一個輸入框裡。

- [x] **共用狀態機**：新增 [PageNoteEditor.tsx](frontend/src/pages/play/PageNoteEditor.tsx) 的 `usePageNoteEditor()`——檢視／編輯模式、草稿、儲存（既有 `updatePageNote` ＋ `setDetail` 同步，讓徽章與綠點即時反映）全部集中在這裡，側邊欄與全螢幕共用同一份，兩處行為不會分岔。**換頁一律退出編輯**：草稿屬於它被寫下的那一頁，跟著翻頁留著只會把 A 頁的內容存到 B 頁。
- [x] **Markdown 呈現**：備註以既有的 `MarkdownMath` 渲染（沿用留言面板那套，支援標題／條列／粗斜體／行內碼／LaTeX）。側邊欄改為「渲染結果＋✎ 編輯按鈕」，按下才換成 Markdown 原始碼與儲存／取消。
- [x] **全螢幕即時預覽**：📝 徽章比照 💬 改為可點按鈕，開啟 `FullscreenPageNotePanel`；按「編輯」後面板加寬成左右兩欄——左邊 Markdown 原始碼、右邊即時預覽，授課途中就能改完看結果，不必離開全螢幕。備註面板與留言面板都停在頂端置中的同一個位置，故**開一個就收掉另一個**。
- [x] **草稿的純規則**：新增 [pageNoteDraft.ts](frontend/src/lib/pageNoteDraft.ts)（換行正規化、是否有未存變更、截到後端 5000 字上限）與 [noteLimits.ts](frontend/src/lib/noteLimits.ts)。正規化刻意**不碰行尾空白與空行**——行尾兩個空白是 Markdown 的硬換行、空行是段落分隔，清掉等於改寫使用者的文件。
- [x] i18n：新增 `play.pageNote.*`（empty／placeholder／edit／save／cancel／saving／saved／saveFailed／sourceLabel／previewLabel）與 `play.fullscreen.notesTitle`／`notesBadge`／`notesClose`（zh-TW／en），加入 `i18n.test.ts`；改版後不再使用的 `play.sidebar.pageNotePlaceholder`／`noteSaved`／`noteSaveFailed` 一併移除。
- [x] 測試：`pageNoteDraft.test.ts` 4 項（含「行尾兩空白要保留」）＋ [pageNoteFullscreen.test.ts](frontend/src/pages/play/pageNoteFullscreen.test.ts) 3 項原始碼層級守門（全螢幕編輯帶 `preview`、備註走 `MarkdownMath` 且側邊欄不再自己打儲存 API、兩個面板互斥）＋ i18n 1 項。
- [x] 修正（使用者回報「似乎沒有看到預覽」，附側邊欄編輯中的截圖）：第一版只給全螢幕面板預覽——需求字面上說的是全螢幕——但**備註實際上是在側邊欄寫的**，編輯 Markdown 卻看不到渲染結果等於盲打。`PageNoteEditorFields` 的 `preview` 改成 `'split' | 'stack' | false`：全螢幕維持 `split`（左原始碼、右預覽），側邊欄用 `stack`（預覽接在編輯區下方、`max-h-64` 可捲動）。不沿用 `md:grid-cols-2` 是因為 Tailwind 斷點看的是 viewport 而非容器——寬螢幕但側欄窄時會被擠成兩條細長欄。守門測試補上「側邊欄也帶預覽」一條。前端 `tsc`＋`vite build` 通過、全套 1077/1077。分支 `fix/page-note-sidebar-preview`。
- [x] 修正（使用者要求「預覽請使用左右分割」）：側邊欄改回與全螢幕相同的左右分割（`preview` 回到布林），左邊 Markdown 原始碼、右邊即時預覽。分欄改用 `grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]` 而不是 `md:` 斷點——這個編輯器會被放進寬度差很多的容器（全螢幕面板 vs. 可收合的側邊欄），Tailwind 斷點看的是 viewport，照斷點分欄會在寬螢幕的窄側欄裡擠出兩條細長欄；`auto-fit` 看容器自己有多寬，放得下就左右分割、真的太窄（< 28rem）才讓預覽掉到下一列。已確認這個任意值有進到 build 後的 CSS（不是只寫在原始碼裡沒生效）。分支 `fix/page-note-preview-split`。
- 驗證：前端 `tsc --noEmit` 通過、`vite build` 通過、前端全套 1077/1077 通過（新增 9 項）。分支 `feat/page-note-markdown-editor`，已 merge 回 master 並同步到 `worktree/demo16`。**未做實機視覺驗證**（需要有備註的真實簡報與登入環境）。
- 備註容量仍是後端既有的 5000 字上限（`detail.ts` 的 zod schema），未隨這次改動放寬；若 Markdown 文件寫得比這長再一併調整前後端常數（前端已集中在 `noteLimits.ts`）。


## 每份簡報各自的輸出語言（使用者要求，2026-09-03）★ 使用者要求，不計入計數

使用者要求：讓每一個簡報可以獨立設定自己的輸出語言，在 upload 產生時就可以選擇，也可以在簡報的設定中修改。

現況盤點：產生語言原本只有帳號層級一份（`settings.env` 的 `CONTENT_LANGUAGE`），要做一份英文簡報就得先去設定頁改、生成完再改回來，而且之後任何一次重生都會默默跟著當下的設定跑。查證時發現 2026-08-09 有一支未 merge 的舊分支 `feat/per-deck-content-language` 已經做完「upload 時可選」那一半（DB 欄位＋AsyncLocalStorage 語言情境＋四個建立入口的選擇器），但沒有「事後在簡報設定裡改」的路徑；該分支 base 停在 8/9 的 master。

- [x] **把舊分支 rebase 到現在的 master**：`feat/per-deck-content-language` 從 8/9 的 base 重定基底到 master，無衝突。核心機制沿用它的設計——`pdfs.content_language`（NULL = 沿用帳號設定，舊資料維持原行為）＋ [contentLanguageContext.ts](backend/src/services/contentLanguageContext.ts) 的 AsyncLocalStorage 覆蓋層（比照 `accountContext`），`getRuntimeAiSettings()` 讀 `contentLanguage` 時先看這一層，因此散在整條管線裡的四十幾個讀取點一個都不用改簽章；pipeline／regenerate／add-pages 在起點、帶 `:id` 的 HTTP 請求在 `onRequest` hook 進入該簡報的語言情境。
- [x] **簡報設定裡可以改**（本輪新增）：[detail.ts](backend/src/routes/pdfs/detail.ts) 新增 `PATCH /api/pdfs/:id/content-language`（`canEditPdf` 把關、同步 `metadata.json`），前端在「生成設定」對話框（[TtsDialog.tsx](frontend/src/pages/play/TtsDialog.tsx)）放上與上傳畫面同一個 `ContentLanguagePicker`，隨語音／主持模式一起存。**只有真的改過才送出**——否則按一次「儲存設定」就會把還在「沿用帳號設定」（`content_language` 為 NULL）的舊簡報寫死成當下的設定值。舊簡報顯示的是 `account_content_language`（沿用會解析出的那一種），使用者按下儲存前不會被寫死。
- [x] **改語言只影響之後產生的內容**：已經產生好的逐字稿／圖片／語音不會自動翻譯，對話框的提示文案直接講明這件事（`play.ttsDialog.contentLanguageHint`，zh-TW／en），免得使用者以為改完就會整份換語言。
- [x] **補上 rebase 後才出現的兩個建立路徑**：`POST /api/pdfs/from-slides`（MCP `upload_slide` 用的端點，8/22 才進 master）改為接受選填 `content_language`，沒帶就比照其他入口記下當下的帳號設定；匯入 `export.zip` 時把封存檔裡的 `content_language` 帶過來（舊 zip 沒有這個欄位就維持 NULL＝沿用本機設定）。
- 驗證：後端 `tsc` 全綠（僅剩 `opencc-js`／`ppu-paddle-ocr` 兩個既有的環境缺套件錯誤）、[deck-content-language.test.ts](backend/test/deck-content-language.test.ts) 11/11（本輪新增 4 組：設定 PATCH 的寫入／讀回／產生情境、無效值被拒、非擁有者 403，以及**驗證 `onRequest` hook 真的會進入簡報語言情境**——請求內同步重生所依賴的機制，先前沒有任何測試端到端跑過它），相關既有測試 `upload-slide`／`export-import-zip-sources`／`export-import-notebook`／`detail-permission` 共 92 項全過；前端 `tsc`＋`vite build` 通過、前端全套 1069/1069（含新增的 2 個 i18n 鍵斷言）。分支 `feat/per-deck-content-language`。
- [x] **MCP 也開放這個設定**（使用者接著要求，同日）：四個建立工具（`upload_pdf`／`upload_txt`／`upload_slide`／`create_blank_deck`）都加上選填 `content_language`，`define_prompt` 也收（開始生成前的最後一次機會），另新增 `set_content_language` 供事後修改。五處共用同一份 `CONTENT_LANGUAGE_PROPERTY` 說明——agent 真正需要知道的是「省略＝使用系統的輸出語言，且**當下就記在這份簡報上**，之後系統設定改了也不會影響它」，這句話各寫一份遲早會有一個漏掉。`set_content_language` 的回應明講既有內容不會被翻譯，免得 agent 回報一個它其實沒做到的語言切換。新增 [mcp-content-language.test.ts](backend/test/mcp-content-language.test.ts)（6 組，走真實 stdio transport）：分別驗證 **schema 真的有公開這個參數**（`tools/list`——工具少了參數，對 agent 而言等於這個功能不存在）與**值真的送達**（含省略時落在帳號語言而非留 NULL）；`upload_pdf`（需要真的 PDF 給 poppler 數頁）與 `define_prompt`（會啟動 pipeline 呼叫模型）只做 schema 斷言。`docs/mcp-guide.md` 同步：補上工具列與說明，並順手補回文件漏列的四個既有工具（`set_page_prompt`／`get_page_preview_url`／`update_animation_effect`／`delete_animation_effect`）、修正早已過時的工具總數（寫 42、實際 46，現為 47），表格與數字現在都與 `mcp-server.ts` 註冊的工具一致。驗證：後端 `tsc` 全綠、新測試 6/6、既有 MCP 測試逐檔全過（`mcp-upload-slide` 7、`mcp-page-crud` 12、`mcp-token-auth` 8、`mcp-page-assets` 12、`mcp-figures` 9、`mcp-notebook` 12、`mcp-animation` 19，共 79 項無回歸）。
- [x] **合併回 master**（使用者再次要求「（設定生成風格對話框）加上語言選擇」，同日）：使用者截圖的「設定生成風格」對話框就是 [PromptModal.tsx](frontend/src/components/PromptModal.tsx)，語言選擇（`promptModal.contentLanguage`／`contentLanguageHint`，排在「主持模式」與「語音人物」之間）在前兩輪就做好了，但整條線一直只存在於 `feat/per-deck-content-language` 分支上——沒 merge，跑 master 的畫面自然看不到，於是看起來像沒做。本輪把分支重定基底到最新 master（只落後兩個 TODO 文件 commit，無衝突）後 `--no-ff` merge 回 master，功能正式生效。驗證：前後端 `tsc` 皆全綠、`deck-content-language.test.ts` 11/11、前端 `i18n.test.ts` 25/25（含語言鍵完整性斷言）。

## 全螢幕頂端徽章與投票鈕／工具列互相重疊（使用者回報，2026-09-03）★ 使用者回報 bug，不計入計數

使用者回報：全螢幕時，投票和頁面評論的圖示會重疊。

根因：全螢幕頂端同一條水平線上其實釘著**三組互不知情的 absolute 疊層**——中央的指示徽章列（🗳／📝／💬，`left-1/2 top-4`）、右上的 🗳 投票鈕與版面切換／離開工具列（都是 `right-4 top-4`）、以及 follower 的「提問」按鈕（`left-4 top-4`）。它們各自釘座標，沒有任何機制讓彼此讓開：視窗一窄、或工具列因語系／版面模式變長，右側那組就會往中央長過來壓住 💬／🗳 徽章。是否重疊只取決於當下視窗寬度，所以在寬螢幕上看起來一直沒事。

- [x] **改由 layout 保證不重疊**：[PlayPageFullscreen.tsx](frontend/src/pages/play/PlayPageFullscreen.tsx) 把這三組收進同一個 `absolute inset-x-0 top-0 z-40` 的三欄格線 `grid-cols-[1fr_auto_1fr]`（左：follower 提問；中：指示徽章列；右：投票鈕＋版面工具列＋離開）。中欄 `auto` 先取得所需寬度、左右欄各分剩餘空間，欄與欄之間只會互相推擠，任何寬度都不會疊在一起；徽章仍置中、工具列仍靠右，視覺與原本一致。
- [x] **點擊行為不變**：格線容器橫跨整個畫面寬度，故維持 `pointer-events-none`（否則會擋住底下全高的上一頁／下一頁點擊區與投影片的播放／暫停切換），可互動元素各自 `pointer-events-auto`；工具列與投票鈕原有的 `stopPropagation` 全部保留。投票鈕從 `z-40` 併入容器層級，展開的投票面板（`right-4 top-20`）與留言面板（`top-16`）仍在頂端列下方。
- [x] **守門測試**：新增 [fullscreenTopBar.test.ts](frontend/src/pages/play/fullscreenTopBar.test.ts)——斷言原始碼中不再出現任何自己釘在 `top-4` 的疊層（`left-1/2`／`right-4`／`left-4`），且徽章、投票鈕、版面工具列、離開按鈕都落在同一個頂端格線容器內，容器本身不吃點擊而子元素有開 `pointer-events-auto`。比照 [floatingLayerOrder.test.ts](frontend/src/pages/play/floatingLayerOrder.test.ts) 走原始碼層級斷言：此專案沒有渲染測試環境，且「幾何是否重疊」隨視窗寬度而變，釘住修法本身比釘住某個剛好會顯現的視窗尺寸可靠。
- 驗證：前端 `tsc --noEmit` 通過、`vite build` 通過、前端全套 1068/1068 通過（含新增 3 項）。分支 `fix/fullscreen-top-overlay-collision`，已 merge 回 master 並同步到 `worktree/demo16`。


## 全螢幕評論標記可點擊查看（使用者要求，2026-09-03）★ 使用者要求，不計入計數

使用者要求：簡報頁面有頁面評論時，請在全螢幕模式特別標記，讓使用者可以點擊查看評論。

現況盤點：全螢幕頂端本來就有 💬 標記（`feat/page-note-comment-indicators` 那輪加的，資料來自 deck detail 的 `has_comment`），但它是靜態 `<span>`、且外層容器為 `pointer-events-none`——只能看到「這頁有留言」，要讀內容必須離開全螢幕、回側邊欄的留言區，授課中等於做不到。

- [x] **徽章改為可點按鈕**：[PlayPageFullscreen.tsx](frontend/src/pages/play/PlayPageFullscreen.tsx) 的 `has_comment` 標記改成 `pointer-events-auto` 的 `<button>`（`stopPropagation` 以免冒泡到根容器的播放／暫停切換，比照旁邊的 🗳 開始投票按鈕），點擊開關本頁留言面板；徽章同時顯示留言則數，有未解決留言時加脈動外環（`animate-pulse` + ring）強化標記。
- [x] **唯讀留言面板**：新增 [FullscreenCommentsPanel.tsx](frontend/src/pages/play/FullscreenCommentsPanel.tsx)——`useFullscreenPageComments(pdfId, pageNumber, enabled, shareToken)` 以既有 `listPageComments` 載入本頁留言（帶 share token，故分享連結的觀看者也讀得到），**徽章的則數與面板共用同一份狀態、不重抓**；面板以 `sortCommentsUnresolvedFirst` 未解決在前列出作者、相對時間與 `MarkdownMath` 內容，已解決者淡化加刪除線，另有重新整理／關閉。全螢幕以觀看／授課為主，刻意只做唯讀（新增／編輯／解決仍在側邊欄），避免在全螢幕塞進一整套編輯 UI。
- [x] **換頁行為**：換到沒有留言的頁面時自動收掉面板（比照既有提問面板 `fullscreenQuestionsOpen` 的自動收合），避免空面板卡在畫面上；換到另一有留言的頁面則自動改載該頁留言。
- [x] i18n：新增 `play.fullscreen.commentsBadge`（帶 `{count}`）／`commentsTitle`（帶 `{page}`）／`commentsLoading`／`commentsFailed`／`commentsEmpty`／`commentsRefresh`／`commentsClose`／`commentsResolvedTag`（zh-TW／en），並加入 `i18n.test.ts` 既有的「PlayPageFullscreen locale keys are complete」清單。
- 驗證：前端 `tsc --noEmit` 通過、`vite build` 通過、前端全套 1065/1065 通過（含新增的 8 個 i18n 鍵斷言）。分支 `feat/fullscreen-comment-badge`，已 merge 回 master。

## audio.cpp 語音人物選單只有一個空字串選項，開始生成時報 zod 驗證錯誤（使用者回報＋截圖，2026-08-23）★ 使用者回報 bug，不計入計數

使用者在「設定生成風格」對話框按「開始生成」時看到 `String must contain at least 1 character(s)`。追查發現：`TTS_VOICES_BY_PROVIDER.audiocpp` 一直是空陣列，理由（原註解）是「audio.cpp 的音色屬於目前安裝的模型家族，前端無從列舉」。但使用者追問「audiocpp 其實有 speaker 列表，為什麼沒有被使用」——查證後發現這個理由已經過時：`AUDIOCPP_QWEN3_VOICES`（本專案 audio.cpp 實際使用的 Qwen3-TTS CustomVoice 家族內建的 9 個 speaker）早就存在，但只接給了設定頁的 `AudioCppVoiceField`，从未回頭接進每份簡報可個別選音色的 `TTS_VOICES_BY_PROVIDER`，導致選單只剩一個代表「使用設定中的聲音」的空字串選項，而這個空字串又撞上後端兩處 `z.string().min(1)` 驗證（`/start` 與 `PATCH /tts-settings`），因此被拒。

- [x] **把清單接上、修正連帶的驗證邏輯**（分支 `fix/audiocpp-voice-list`，已 merge 回 master）：(1) `TTS_VOICES_BY_PROVIDER.audiocpp` 改為 `AUDIOCPP_QWEN3_VOICES` 的 9 個 id，`DEFAULT_TTS_VOICE_BY_PROVIDER.audiocpp` 維持空字串（仍是合法值，代表「沿用 family 預設」，對應 `audioCppEffectiveVoice` 的 fallback 邏輯）；`PromptModal.tsx`／`TtsDialog.tsx` 的「使用設定中的聲音」選項改成固定顯示（不再只在清單為空時才出現），讓使用者能在「明確挑一個 speaker」與「繼承預設」之間選。(2) 放寬 `StartBodySchema.tts_voice` 與 `PATCH /tts-settings` 的 `tts_voice` schema，移除 `min(1)`——空字串本來就是合法值，下游本來就會把它視為 `null`／繼承預設。(3) **意外抓到一個更嚴重的獨立 bug**：`isSupportedVoiceByProvider` 對非 openai 的 provider 一律拿 Gemini 音色清單去比對，所以就算清單修好了，選了真正的 speaker（如 `vivian`）送出 `/start` 一樣會被 400 打回「不支援的 tts_voice」——已加上 audiocpp 的短路（音色是否合法取決於伺服器裝的是哪個模型家族，無法用靜態清單擋）。(4) 同步修正一句過時文案（原本寫「本機引擎無固定音色清單」，現在已經有了）。**測試過程中的插曲**：跑後端 `provider-availability.test.ts`／`upload-pipeline-control-permission.test.ts` 時第一次卡住 5+ 小時，一路查到 `worker/regenerate.ts` 裡一個背景 regenerate job 在 `persistRegenerateJob` 丟出 `SqliteError: FOREIGN KEY constraint failed` 後沒有正確結束，讓整個測試檔案的 process 永遠不退出——已在**完全未改動的原始 master 程式碼**上重現同樣的卡住，確認與本次修改無關；用 `--test-timeout` 限時重跑後確認兩個檔案全部 23/23 個子測試（含 `/start`、tts_voice 相關）都通過，只有檔案本身因為這個既有 bug 被標記逾時，記錄於下方待辦。驗證：前後端 `tsc` 全綠、前端 `vite build` 成功、前端測試套件 1059/1059、`provider-availability.test.ts`＋`upload-pipeline-control-permission.test.ts` 子測試 23/23（檔案層級因既有無關 bug 逾時）。
- [x] **測試 process 永遠不退出**（本案測試時發現，與 tts_voice 無關；分支 `fix/export-timers-block-process-exit`，已 merge 回 master）：**上一輪的歸因是錯的，本輪查出真因**。原本記為「`worker/regenerate.ts` 的 `persistRegenerateJob` 遇到 `FOREIGN KEY constraint failed` 沒有正確結束」——那個錯誤其實**已經被 catch 並 log**（`regenerate job runner rejected`），只是剛好是最後一行輸出，看起來像卡在那裡；它本身是測試在 `finally` 刪掉 pdfs 列、背景 job 隨後才寫 `regenerate_jobs` 造成的競態，會 log 但不會擋住退出。真正把 process 撐住的是[export-job.ts](backend/src/routes/pdfs/export-job.ts) 與 [batch-export.ts](backend/src/routes/pdfs/batch-export.ts) 兩個 module-level 的 5 分鐘清理 `setInterval` **沒有 `.unref()`**——它們清的是純記憶體中的 job Map，卻讓 event loop 永遠有 handle。**影響範圍也比原本記的大得多**：路由由 `buildApp()` 內的 `await import()` 載入，所以**全部 136 個會 `buildApp()` 的測試檔都會掛住**，不只原本點名的那兩個（實測 `auth-cookie-secure`／`blank-deck`／`error-handler-info-leak` 同樣掛住）。修法就是補上 `.unref()`，與專案既有慣例一致（`server.ts` 的 rescan timer、`page-operations.ts` 的 SSE keep-alive 都已 `unref`，後者註解明寫「so a forgotten timer can never hold the process open」）。查法：patch 全域 `setTimeout`／`setInterval` 記錄建立堆疊，在 `app.close()` 後印出仍存活的 timer，直接指出這兩行。新增 [process-exits-after-import.test.ts](backend/test/process-exits-after-import.test.ts)：spawn 一個 child 建立並關閉 app、斷言它自己退出（`spawnSync` 的 `timeout` 逾時會回 signal），比 grep 原始碼可靠，任何未來忘記 `unref` 的 timer 都會被抓到。**探針一定要 `buildApp()` 而不只是 `import server.ts`**——第一版只 import，因為路由是動態載入的，即使拿掉 `.unref()` 也照樣通過，等於白寫；已改正並實測「拿掉 `unref` 會失敗、補回來會通過」。驗證：後端 `tsc` 全綠；原本掛住的 `provider-availability`＋`upload-pipeline-control-permission` 現在 23/23 通過**且正常退出**；export 相關 6 檔 29/29；**後端全套現在能跑完了——2071 項、2043 通過、25 失敗、37 秒**（以前是無限掛住），25 個失敗逐一核對均為既有、與本次無關（Gemini API 逾時 7、git commit／merge 3、react-slide 6、regenerate-rollback 3、TTS preview 1、MCP／share／chat 等），並實際切回未修的 master 抽樣重跑不會掛住的那批，得到完全相同的 11 個失敗。

## MCP 補上頁面圖表素材工具（使用者提問，2026-08-22）★ 使用者要求，不計入計數

使用者問「MCP 中有上傳和檢查投影片素材的功能嗎？例如將參考 PDF 或圖片上傳」，接著澄清「素材指的是這一頁中的檔案」——即播放頁編輯區「圖表素材」分頁顯示的內容。盤點確認：這些圖表由 `extractPdfFigures`（`backend/src/worker/steps/extractPdfFigures.ts`）在 PDF 上傳後自動從原始 PDF 抽取（內嵌點陣圖與向量繪製區域皆有），存成 `storage/<pdfId>/figures.json` manifest；預設面積最大的兩張會被 `regenerate_page_image` 拿去當參考圖，使用者只能透過 `PUT /api/pdfs/:id/pages/:n/figures/selection` 勾選排除、**完全無法上傳新增**。REST API 與網頁前端（`FigureAssetsTab.tsx`）都已支援列出與排除，但 `mcp-server.ts` 完全沒有對應工具——外部 agent 碰不到這個功能。

- [x] **新增三個 MCP 工具**（分支 `feat/mcp-page-figure-tools`，已 merge 回 master）：`get_page_figures`（列出某頁偵測到的圖表，含 id／caption／context／來源／是否排除）、`set_page_figure_selection`（整批覆寫排除清單，空陣列即清空）、`save_page_figure_image`（把指定圖表存到本機檔案供 agent 檢視，因為 agent 無法直接看圖）。三者皆純包裝既有 REST 端點（`GET/PUT /api/pdfs/:id/pages/:n/figures[/selection]`、`GET /api/pdfs/:id/figures/:figureId/image`），後端路由一行未動；工具說明中明講圖表「無法手動上傳新增」，避免 agent 誤以為能新增素材。新增 `backend/test/mcp-figures.test.ts`（8 組，走真實 stdio transport，仿 `mcp-page-assets.test.ts` 的驅動方式，並沿用 `figure-assets.test.ts` 的 `figures.json` manifest 播種手法），涵蓋列表、排除、清空排除、存檔、查無此圖表、查無此頁、空白簡報無圖表等情境。`docs/mcp-guide.md` 同步補上三列工具說明、工具總數 38→41。驗證：後端 `tsc` 全綠、新測試 8/8、`test/mcp-*.test.ts` 全套 71/71、`test/*figure*.test.ts` 全套無新增失敗、後端全套 2009 項（1985 通過、23 失敗——逐一核對均為既有、與本次改動檔案無關的環境相依失敗：Gemini API 逾時／git commit／react-slide／regenerate-rollback／TTS preview 等）。

## MCP 補上 upload_slide：結構化大綱＋逐頁參考圖（使用者提問後決定新增，2026-08-22）★ 使用者要求，不計入計數

延續上一輪的討論，使用者接著問「使用 MCP upload_txt 時，是否能先不要產生簡報，我 agent 有機會先將所有素材傳上去」。查證發現 `upload_txt` 本來就不會馬上生成（要等 `define_prompt`），但這段空窗期完全無法掛素材：簡報連 `pages` 資料列都不存在（要等 `define_prompt` 觸發 pipeline、AI 依大綱分頁後才動態建立），且 `define_prompt`／`/start` 的輸入全是文字設定、沒有任何檔案／圖片欄位。追問使用者「先傳素材」想達成的效果，確認是「讓 AI 生成每頁圖片時參考這些素材」。深入盤點後發現關鍵限制：**`upload_txt` 大綱裡的 `Slide N:` 編號不保證等於最終頁碼**——大綱夠長或編號跳號時，`splitTextWithLlm.ts` 會整份丟給 LLM 重新規劃、合併、拆分、重排順序，使用者寫的數字可能完全作廢，因此無法用「這張圖給第 N 頁」這種方式精準綁定。使用者裁示：新增 `upload_slide` 工具，大綱直接用結構化 JSON 傳（不用自由文字），陣列索引即最終頁碼，天生不會被 AI 重新排序。

- [x] **實作 `upload_slide`**（分支 `feat/mcp-upload-slide`，已 merge 回 master）：新增 REST `POST /api/pdfs/from-slides`（`backend/src/routes/pdfs/slides-upload.ts`），依結構化 `{title?, slides:[{title,bullets,summary?}]}` JSON（multipart 文字欄位）＋每頁最多 2 張參考圖（`slide_<i>_ref_<n>` 檔案欄位）建立簡報：依陣列順序（`pageNumber = index+1`，保證可靠）直接 `INSERT INTO pages`（`status='pending'`）、把參考圖存進 `storage/<pdfId>/figures/` 並寫入 `figures.json`（**以真正的 slide page_number 為 key**，而非原始 PDF 頁碼）與 `split-figure-map.json`（對有素材的頁面做 identity mapping `{n:[n]}`）、寫 `source.txt`（串接所有頁面的渲染文字）。**關鍵發現**：`pipeline.ts` 既有的「重用既有分頁」分支（約 570-655 行，`isTextImport && existingPages.length > 0` 時觸發，跳過 `splitTextWithLlm`）會自動讀到這些檔案並把參考圖傳給 AI 生圖 API（`renderTextPagesWithLlm.ts` 既有的 `sourcePdfPages → figures.json` 查找邏輯），**因此 `pipeline.ts` 與 `renderTextPagesWithLlm.ts` 一行都不用改**；也因為沿用同一套 `figures.json`／`figure-selection.json` 格式，上一輪新增的 `get_page_figures`／`set_page_figure_selection` MCP 工具對這些使用者上傳的參考圖直接生效，不需要再開新的查詢/排除工具。把 `pdfFigures.ts` 私有的 `MAX_FIGURE_REFERENCES_PER_PAGE` 常數 export 出來，供新路由的每頁參考圖上限驗證重用（避免兩處數字各自維護）。MCP 端在 `mcp-server.ts` 新增 `apiUploadMultipart()`（JSON 欄位＋動態數量檔案欄位的通用 multipart 上傳，`apiUploadPdf`/`apiUploadImage`/`apiUploadText` 都只支援單一固定 `file` 欄位、不適用）與 `upload_slide` 工具本身。**驗證方式含一段額外的資料組裝驗證**（因為要證明「pipeline 若現在真的跑，會查到正確的參考圖」不需要真的觸發 AI 生成）：實際呼叫新端點建立一份帶參考圖的簡報後，直接呼叫 pipeline 內部用的 `loadSplitPageFigureMap`／`getFigureReferencesForPages`，確認能查到正確頁碼與正確的圖表 id。新增 `backend/test/upload-slide.test.ts`（4 組，REST 層級，涵蓋建立成功／頁碼順序／figures.json 與 split-figure-map.json 內容／既有 figures REST 路由能讀到剛上傳的參考圖／單頁超過 2 張圖被拒／空陣列與缺欄位被拒／超過 60 頁上限被拒）與 `backend/test/mcp-upload-slide.test.ts`（7 組，走真實 stdio transport，仿 `mcp-page-assets.test.ts`，涵蓋建立、頁碼順序、`get_page_figures` 讀到剛上傳的參考圖、無素材頁面回報無圖表、本機檔案不存在／空陣列的錯誤處理）。`docs/mcp-guide.md` 同步補上 `upload_slide` 一列說明、工具總數 41→42。驗證：後端 `tsc` 全綠、新測試 11/11、相關既有測試（`mcp-figures`／`figure-assets`／`mcp-page-assets`）25/25 無回歸、後端全套 2020 項（1996 通過、23 失敗——逐一核對與上一輪確認過的既有無關環境相依失敗完全同一批：Gemini API 逾時／git commit／react-slide／regenerate-rollback／TTS preview）。

## 切到 CGU Air 後 AI 動畫看起來還在用 OpenAI（使用者回報＋截圖，2026-08-19）★ 使用者回報 bug，不計入計數

- [x] **查證＋修正**（分支 `fix/animation-ai-error-transparency`，已 merge 回 master）：查證結果是**設定其實已生效、打的就是 CGU Air**——真正的問題是 CGU Air gateway 額度用完，每次呼叫都 429 `credit_balance_exhausted`，而 gateway 原樣轉發上游 OpenAI 的錯誤文案（連 platform.openai.com 的儲值網址都帶著），後端又把真實錯誤吞掉只回泛用的「Failed to generate custom-script animation code」，使用者自然斷定切換沒生效。修正見工作記錄。
- [ ] **多個後端 process 之間帳號設定不同步**（查證本案時發現）：`perAccountCache` 是 process 內的 Map，讀過一次就永遠用快取；在 A process 的設定頁改 provider 只更新 A 的快取與 `settings.env`，同時在跑的 B process 要重啟才會看到。本機同時開著 port 3000 與 8888 兩個 dev server 時，就會出現「設定改了但（另一個入口的）行為沒變」。修法方向：`loadPerAccountSettings` 以 `settings.env` 的 mtime 做快取失效（每次讀 stat 一次，成本可忽略）。
- [ ] **LLM log 檔路徑假設 cwd 是 repo root**（查證本案時發現）：`LLM_REQUEST_LOG_FILE = path.join(process.cwd(), 'backend', 'data', …)`，從 `backend/` 目錄起跑的 process 會把 log 寫到 `backend/backend/data/`——同一台機器兩個 process 各寫一份，查問題時很容易看錯檔案。應改以模組位置（`import.meta.url`）或設定值定位。


## 互動 React 頁（`react-app`）＋ 外部 coding agent 透過 MCP 送程式進來試跑（使用者要求，2026-08-16）★ 使用者要求，不計入計數

使用者要求：希望 React 頁裡可以有一個簡單的程式呈現可互動的畫面（輸入資料、按下按鍵做計算），極端情況是「一個完整的應用程式在一頁裡執行」；同一個底層也要能用在 GSAP 動畫上做比較複雜的效果。架構上**不在 MakeSlide 內建 coding agent**，而是讓外部的 coding agent（如 Claude Code）寫出符合 MakeSlide 要求的程式，透過 MCP 送進來、在 MakeSlide 環境中試跑、依結果修正到能運行為止。需考慮雲端多人環境的安全要求。先寫設計文件再依文件實作。

設計文件：[`docs/react-app-design.md`](docs/react-app-design.md)。分支：`docs/react-app-design`（文件）。

- [x] **設計文件**（分支 `docs/react-app-design`，已 merge 回 master）：定調「執行在 client、驗證在 server」——互動頁跑在觀眾自己的瀏覽器裡，觀眾人數對伺服器零成本，因此 headless 瀏覽器的角色是**存檔前的准入檢查**而不是執行環境；這也是無窮迴圈唯一擋得住的地方（CSP 管得住外連，管不住 `while(true)`，而一個寫壞的互動頁會凍住觀眾的整個分頁）。隔離維持既有的 opaque-origin iframe（評估過獨立網域／Web Worker／宣告式 DSL 三個替代方案，前兩者成本不成比例），補上目前**全站完全沒有**的 CSP：`connect-src 'none'` 讓互動頁無法把觀眾輸入的資料送到外部——這是「觀眾輸入資料按按鈕計算」這個情境下真實存在的外洩路徑，而 sandbox 屬性擋不住。既有的 regex deny list 降級為存檔時的 UX 提示（`window['fet'+'ch']` 就能繞過 regex，繞不過 CSP）。
- [x]（2026-09-09 完成大半，分支 `feat/mcp-react-slide-tools` → master；**`get_react_slide_contract` 仍未做**，見下方工作記錄） **階段 1：MCP 加 React 頁工具**（`get_page_react_slide`／`set_page_react_slide`／`get_react_slide_contract`）。實作了四個工具：`get_page_react_slide`（讀 JSX＋主題）、`set_page_react_slide`（寫 JSX 並轉成 React 頁）、`generate_page_react_slide`、`convert_react_page_to_slide`。契約目前寫在工具描述裡而**不是**做成可查詢的 `get_react_slide_contract()`——描述每次對話都要付 context，而 CSP 清單與畫布尺寸還會隨部署變，這條留著。目前 `mcp-server.ts` 有 40+ 個工具但 react-slide 一個都沒有，外部 agent 根本碰不到這種頁面。`get_react_slide_contract()` 回傳 MakeSlide 當下的規格（元件契約、CSP 允許/禁止清單、主題 token、畫布尺寸），讓 agent 不必猜、也不必把規格寫死在自己的提示詞裡——這是「用外部 agent 取代內建 coding agent」能成立的前提。純包裝既有端點，不觸碰執行路徑。
- [ ] **階段 2：沙箱與烘焙文件加 CSP**（靜態 `react` 頁一併收緊，純安全強化）。注意必須保留 `'unsafe-eval'`（runtime 用 `new Function(code)()` 執行編譯結果），但這不影響 `connect-src 'none'` —— CSP 各 directive 互相獨立，要擋的是資料外洩不是程式碼執行。meta CSP 不支援 `report-to`，違規回報改由 harness 用 CDP 收集。
- [ ] **階段 3：`run_react_slide` harness ＋ 配額／併發（三者同批，不可拆）**。重用既有 `playwright-core` 基礎，產出執行報告（console/pageerror、被 CSP 擋下的請求、截圖）而非圖片；`actions` 用宣告式 JSON 而非讓 agent 送 JS 進來 `evaluate`（後者等於在伺服器上開一個任意程式碼執行面）。截圖回傳給 agent 看是關鍵——Claude Code 看得懂圖，可以直接判斷「按下按鈕後數字有沒有出現」。**配額不可延後**：烘焙目前沒有任何 semaphore／queue，一個 agent 迴圈（哪怕只是寫壞停不下來）就能吃光整台機器的 CPU 拖垮所有其他使用者，沒有配額的 harness 本身就是 DoS 面。
- [ ] **階段 4：`react-app` 頁面型別**。關閉元素覆寫與 `MutationObserver` 重套（覆寫會把互動改動的內容還原回去，且 `!important` 覆寫在 cascade 中會殺死 CSS 動畫）。三個非安全障礙需各自先做技術驗證：(1) 播放時 iframe 收不到指標事件（現在寫死 `pointerEvents: inspect ? 'auto' : 'none'`，播放時的點擊屬於 player）；(2) 進出全螢幕會 remount 導致觀眾輸入到一半的狀態消失——參照 `NotebookPanelSingleton` 的單例＋DOM reparenting，但 iframe reparenting 多半會 reload，需實測；(3) 烘焙拍到的是初始狀態，契約要求初始畫面必須自我說明而非一片空白。
- [ ] **階段 5：多檔目錄模式**（使用者要求：程式都塞在一個大檔案裡對比較大的程式不方便）。`pages/<uid>.slide/` 取代單一 `.slide.jsx`（兩者互斥，`react_slide_path` 指向哪個就是哪個模式，不需要新欄位）；匯出/匯入/版控天然支援（整個 `pdfDir()` 打包、`fs.cp` recursive、`git add` 接受目錄）。**關鍵性質是「bundle 只是編譯期的事、執行期完全不變」**——沙箱、烘焙、harness 拿到的仍是單一 IIFE 字串，一行都不用改。編譯從 esbuild `transform` 換成 `build({bundle:true})`，但**不讓 esbuild 看見真實檔案系統**：整個目錄先讀進記憶體成 map，plugin 攔截所有 resolve/load 只在 map 裡查，於是 `import '../../../etc/passwd'` 不是「被規則擋下」而是根本不存在，裸模組名同理失敗（順便杜絕 npm 套件被 bundle 進來）。deny list 只放寬一格：允許相對路徑 import 與 export，仍拒絕裸模組名／絕對路徑／URL／動態 `import()`；deny list 與 `window.SlideComponent` 契約檢查改成對 **bundle 後的結果**跑（那才是真正執行的東西）。MCP 需要 list/read/write/delete 個別檔案的工具——**多檔真正的好處不是「程式可以很大」而是 agent 改一小處不必重送整份**。只開放給 `react-app`：`ensureElementIds` 與元素編輯都是對單一字串操作、靠 id 定位，而 `react-app` 本來就關閉覆寫，這個問題在它身上不存在。
- [ ] **階段 6：GSAP 共用同一 harness**（加一個 `seek(t)` 動作驅動時間軸），對應 `docs/react-slide-design.md` §16 第 5 點。
- [x] **ZIP 匯入挾帶程式碼的漏洞**（分支 `fix/react-slide-import-recompile`，已 merge 回 master；查證設計文件待決事項時發現，與互動頁無關、是當時就存在的問題，故先行修掉）：匯出把 `.slide.jsx` 與 `.slide.js` 都打包、匯入整個目錄複製，而讀取路徑**只在 compiled 缺失時**才重新編譯——所以一份手工構造的 ZIP 可以讓 `.slide.jsx` 看起來人畜無害、`.slide.js` 是完全不同的東西，而沙箱執行的正是後者；存檔時的 deny list 完全碰不到這條路徑，在 CSP 補上之前那段程式碼還能自由外連。改為匯入時一律從各頁自己的原始碼重新編譯（走與正常存檔相同的 `validateAndCompileReactSlide`，長度上限／deny list／契約檢查一次到位），原始碼編不過的頁面把過期的 `.slide.js` **刪除**而非留著——留著就是這個漏洞本身；該頁保留原始碼（可修）與 JPG（畫面仍有東西），讀取路徑之後會按需重編。另修掉 `react-slides.json` 沒被列入 `SIDECAR_FILES` 的疏漏（其餘 sidecar 都有，導致它被原樣複製進新簡報的儲存目錄）。新增 3 個測試涵蓋「竄改的 .slide.js 被原始碼取代」「原始碼過不了 deny list 時不留下編譯檔」「編不過的頁被拒且不影響其他頁」。驗證：後端 tsc、新測試 3/3、匯出匯入與 React 相關回歸 12/12 ＋ 純函式 44/44，0 失敗。
- [ ] **待決事項**（設計文件 §12）：iframe reparenting 能否保住互動狀態（決定階段 4 的狀態保存走哪條路，需實測）；宣告式互動（tier 1，不執行任意 JS、可被既有覆寫機制理解）能覆蓋多少實際需求，覆蓋率高的話 `react-app` 的優先度可以往後調；多檔模式是否需要放行 `.css`／`.json` 檔。

## React 投影片頁：AI 產生 React 程式碼 ＋ 主題 ＋ 畫面上編輯文字/CSS ＋ 背景圖（使用者要求，2026-08-12）★ 使用者要求，不計入計數

使用者要求：參考 [open-slide](https://github.com/1weiho/open-slide)，讓我們可以選擇「產生 React 程式碼在一個頁面上」，並且產生主題、可以編輯頁面上的文字和 CSS 屬性，也可以為頁面產生背景圖。先寫設計文件再依文件實作。

設計文件：[`docs/react-slide-design.md`](docs/react-slide-design.md)。分支：`feat/react-slide-pages`。

- [x] **新增第四種頁面型別 `render_type = 'react'`**（與 `static-image`／`gsap-image`／`notebook` 並列，可雙向轉換且轉回時不刪程式碼）。**頁面原本的 JPG 一律保留**：縮圖列、封面、匯出 PDF/PPTX/影片/SCORM 都以 `<img>` 為前提，保留圖片才不會因為換了畫面來源就整條路徑壞掉，沙箱跑不起來時也還有東西可看。
- [x] **JSX 在後端用 esbuild 編譯**（`.slide.jsx` 原始碼 ＋ `.slide.js` 編譯結果各存一份）：前端因此不必背 `@babel/standalone`（約 2.5MB），而且**語法錯誤在儲存當下就回報**——不會存進一個載入後才炸掉的頁面，AI 生成也才有「編譯不過就重試一次」的明確判準。esbuild 從 devDependencies 移到 dependencies。
- [x] **沙箱沿用 custom-script 動畫的隔離模型**：`<iframe sandbox="allow-scripts">`（**不含** `allow-same-origin`）＝ opaque origin，拿不到父頁面 DOM、cookie、storage；程式碼與覆寫全部以 base64 傳入，內容再怎麼寫都關不掉 `<script>`。React／ReactDOM 走自家 `public/vendor/` 的 UMD 檔（不是 CDN，離線機器照樣能用）。
- [x] **主題是整份簡報共用的一組 CSS 變數**（`slide-theme.json`，16 個固定 token）：換主題不必動任何一頁的程式碼，而 token 清單是固定的，主題因此不會變成任意 CSS 注入點。可用一句話請 LLM 生成整組 token。
- [x] **畫面上的文字/CSS 編輯改成「覆寫」而不是改程式碼**：點選元素後的修改以元素路徑（`0/2/1`，由 runtime 依 DOM 結構指派）為 key 存在 `.slide.json`，渲染時在 React 掛載完成後套用。這樣**重新生成程式碼與手動微調可以並存**，也隨時能逐筆還原；程式碼結構改變導致路徑失效時靜默略過，不會讓整頁壞掉。CSS 只開放 31 個屬性的白名單，值再過一次「不得含 `url(`／`@import`／`expression(`／`javascript:`／`<`／`;`／`}`」的檢查——刻意排除 `background-image` 這類會把外部資源拉進沙箱的屬性。
- [x] **背景圖走既有的圖片供應商**（`withImageProviderFailover`，因此 API key、供應商切換、失效轉移與費用記錄全部照舊），prompt 前置「這是背景、不要有文字、中央留白、配合主題色」的固定指示，產出存 `.slide-bg.png` 並自動配一層可調濃度的遮罩——否則前景文字會被背景吃掉。
- [x] **主題 token、背景與覆寫都用 postMessage 推進沙箱**，只有程式碼本身改變才重建 iframe：否則拖一次遮罩濃度滑桿就會重新掛載 React，畫面一路閃。
- [x] **複製簡報與 ZIP 匯出/匯入一併帶上**（`react_slide_path` 欄位 ＋ `react-slides.json` sidecar），否則匯出再匯入的 React 頁會默默變回一般投影片。
- [x] **「轉成 Notebook」按鈕改成「更改頁面類別」對話框**（使用者要求）：頁面型別變成三種之後，單向的「轉成 X」按鈕就不成立了——使用者要問的是「這一頁該是什麼」，而答案必須包含換回來。對話框在 圖片／React／Notebook 之間切換，三個方向各自呼叫該型別自己的端點，**過程中不刪任何東西**（JPG、`.ipynb`、React 程式碼都留著），所以可以放心試。切成 React 頁存的是「該頁已經有的程式碼」（沒有就用預設骨架），切換本身不呼叫 LLM。
- [x] **重生時 React 頁重寫程式碼而不是重畫圖**（使用者要求）：這種頁面的畫面就是程式碼，重畫 JPG 等於花一次圖片費用產生一張這頁不會顯示的檔案、而真正的投影片原封不動。重寫時餵的是**簡報大綱**（每頁一行、標記★這一頁）＋本頁完整逐字稿＋使用者的提示詞；大綱是必要的，否則每頁都會被當成整份簡報唯一的一頁來寫（封面重講議程、三頁各自從頭介紹同一個概念）。刻意不把舊程式碼餵回去——重生的語意是「依現在的逐字稿重做」，舊版面會把結果錨定在可能已不符的內容上。
- [x] **修好「React 頁畫面看不到」**（使用者回報）：資料、API、沙箱全部正常，問題在版面——圖片頁的外框是 `inline-block`（讓外框貼齊圖片寬度），而 iframe 容器要 `width:100%`，兩者互相等待的結果是寬度 0，投影片於是「在 DOM 裡、畫面上看不到」。React 分支改為明確 `display:block` ＋寬度，縮放同時看兩軸（只看寬度的話，播放器一限制高度就會溢出被裁掉）並置中。用真實瀏覽器（Playwright ＋系統 Chrome、實際簡報的第 13 頁）確認修正前後的畫面。
- [x] **點選模式打開時浮出「元素編輯」面板**（使用者要求）：置頂、可拖曳、可收合，點到的元素直接在面板裡改，不必捲回下方分頁——每次調整都要對著投影片判斷結果。刻意不是 modal（modal 會蓋住正在點的那張投影片）。面板依常用程度排序而不是把 31 個屬性全列出來：文字內容 ＋ 常用 8 個屬性（各給色票／數字＋單位／下拉／滑桿）＋ 其他已調整屬性 ＋ 任意屬性下拉。每個控制項顯示的是**元素的實際值**（有覆寫用覆寫、否則用 computed），所以面板讀起來是「這元素長什麼樣」而非「你覆寫了什麼」，且只有動過的屬性才寫回設定。色票要把 computed 的 `rgb(...)` 轉成 `#rrggbb`，否則 `<input type="color">` 會靜默顯示黑色；轉不出來的（`transparent`、漸層）不顯示色票，因為一個假的黑色方塊比沒有更糟。
- [x] **修好「點了元素但面板沒反應」**（使用者回報）：點選這件事有三個各自都會讓它**無聲失效**的環節，逐一處理——(1) 點到沒有路徑的地方（卡片留白、段落裡的 `<strong>`）原本直接忽略，改成 `closest('[data-ms-path]')` 往上找最近可選元素；(2)「開啟點選模式」是用 postMessage 推進沙箱的，但 iframe 若比父層的 listener 早載入完成，那則訊息就沒人接、之後點什麼都沒用——初始狀態改為同時烘進 srcdoc 的 `<body class="ms-inspect">`，且 iframe `onLoad` 也標記 ready；(3) 手寫標註畫布與選取框覆蓋整個舞台，點選模式開啟時改為 `pointer-events: none`。另外全螢幕的 SlideRenderer 原本根本沒接 `inspect`/`onSelect`（面板浮得出來、點了沒反應），面板 z-index 也提到全螢幕覆蓋層之上。診斷過程：用 Playwright 在沙箱與父視窗兩端各裝探針，確認 trusted 的真實點擊確實進得到沙箱、`ms-slide-select` 也確實送達——問題不在點擊本身而在上述三個條件。
- [x] **AI 背景圖產生了卻沒有顯示**（使用者回報）：檔案有、生成成功，但沙箱永遠拿不到它——背景圖端點需要 session cookie，而沙箱是 opaque origin：`about:srcdoc` 根本無法解析相對網址，就算給絕對網址，那也是跨站子資源請求、不會帶 cookie，於是 403、投影片默默沒有背景。改成**背景畫在沙箱外面**（父文件、iframe 之下），沙箱在有背景時保持透明疊在上面；`hasSlideBackground()` 集中判斷「到底有沒有背景可畫」，把「選了圖片但還沒產生」與「選了純色卻沒有顏色」都當成沒有背景，否則會用透明蓋掉主題自己的頁面底色。
- [x] **浮動面板與頁面類別對話框改用專案的語意色**（使用者回報「文字配色沒有跟系統主題、dark 模式文字有問題」）：原本混用硬編碼 `slate-*` 與語意 token，只有在其中一種主題下看起來正常——屬性標籤在另一種主題下會淡到幾乎看不見。改為只用 `surface`／`text`／`muted`／`border`／`primary`／`danger`，它們會跟著主題切換，且對比已由既有的 `contrastRatio.test.ts` 把關；屬性名改用 `text-text`，被覆寫的用 `text-primary` 標示。
- [x] **編輯區可以「分離」成浮動視窗**（使用者要求）：分頁列最右邊加 `⧉`，整個編輯區變成可拖曳、可調整大小的浮動視窗，視窗標題列與分頁列各有一個 `⤓` 靠回原位；原位置留一條可點擊的提示，免得收不回來。位置與大小記在 localStorage——合適的擺放位置取決於使用者的螢幕，每次進來都要重排就沒有意義了。
- [x] **點選模式不再被分頁切換偷偷關掉**（使用者回報「點選元素編輯又不行了」）：原本 `inspect` 綁在「React 分頁是否開著」上（三處：強制關閉的 effect、面板顯示條件、傳給 renderer 的 prop）。於是切去看一眼逐字稿、或任何會改到 editTab 的操作（在分離出去的編輯視窗裡尤其容易），點選模式就無聲關閉——使用者的體感就是「這功能隨時會莫名其妙失效」。使用者明確開的東西，就該開到他自己關掉為止：現在只有「這一頁不是 React 頁」才強制關閉（那時根本沒有沙箱可點），換頁則只清掉選取（元素路徑是跟著那一頁的結構走的）。
- [x] **修好「編輯區分離後就點不到投影片」**（使用者回報「還是不行」）：分離視窗預設開在 (80,120)、900×600——正好蓋住投影片，於是點選模式下每一次點擊都被視窗接走，`elementsFromPoint` 顯示最上層是那個 `<section>` 而不是 iframe。兩個修正：(1) 分離時**從原地浮起**——用編輯區當下的位置與寬度當初始值（並夾在畫面內、下方空間不足就往上移），視窗因此出現在投影片下方而不是壓在它上面；(2) 開啟點選模式時若視窗仍與投影片重疊，就自動把它移到投影片下緣——使用者剛按下「點選模式」，意圖毫無疑問，讓他去跟一個會吃掉所有點擊的視窗搏鬥沒有道理。
- [x] **元素編輯面板改為 portal 到 `<body>`、且只要點選模式開著就一定顯示**（使用者回報「滑過有藍框但面板完全沒出現」——這兩件事合起來說明沙箱端是好的，問題在面板沒被畫出來）：(1) `position: fixed` 是相對於「最近一個有 transform／filter／backdrop-filter 的祖先」，不是視窗——只要面板上方任何一層有這種屬性，視窗就會被定位到那個元素的座標系裡，可能整個跑到畫面外，而且畫面上沒有任何線索。改用 `createPortal(..., document.body)` 徹底避開。(2) 原本「這一頁不是 React 頁就不顯示面板」的條件會產生一模一樣的症狀——模式開著、卻沒有任何視窗證明它開著；改成一律顯示，並在面板裡用一行說明。(3) 面板現在會自報「第 N 頁 · 頁面型別：react」，下次再出問題可以直接從畫面上定位，不必猜。
- [x] **沙箱自報狀態（可點選元素數 / 最後點到什麼）＋ 渲染完成才指派路徑**：使用者連續回報「點了沒反應」，但 Playwright 在一般、分離、遮擋、甚至 CPU 降速 20 倍等情境下都選得到——測不出來就不該硬猜。改為兩手：(1) **穩健性**：路徑指派與覆寫套用改由 `MutationObserver` 在元件 DOM 變動時重跑（原本只在單一 `requestAnimationFrame` 跑一次，而 React 18 的 commit 是排程的、可能落在那一幀之後；真發生時會「hover 有藍框但點擊無效、且既有覆寫也套不上」），點擊當下若元素仍無路徑會再補一次。(2) **可觀測性**：面板顯示沙箱自報的「可點選元素：N · 最後點到：tag」——`N=0`（沒指派到路徑）與「點到 x 但找不到可選祖先」是兩種不同的故障，症狀卻一模一樣，現在從截圖就能分辨，不必再來回猜。
- [x] **烘焙：把 React 畫面寫回頁面的 JPG**（`feat/react-slide-bake`，設計文件 §9.1）——這原本是本功能最大的缺口：匯出 PDF/PPTX/影片/SCORM、縮圖與封面吃的都是 JPG，在烘焙之前它們拿到的是「這頁變成 React 頁之前」的舊圖，畫面上對、發出去的每個檔案都錯。改用無頭瀏覽器（`playwright-core` ＋ 系統 Chrome，不下載瀏覽器）渲染 1920×1080 JPEG 寫回 `image_path` 並重建縮圖，其餘功能完全不必改。烘焙文件是沙箱的靜態版（同畫布、同 token、同背景與覆寫，但沒有 inspector／postMessage／hover 外框），React UMD 與背景圖都**內嵌**（`setContent` 沒有 origin 可解析相對網址，且烘焙沒有 session 去打需驗證的背景圖端點），並等 `__msSlideReady`（React 18 commit 是排程的，第一幀截圖會拍到空白）。存程式碼／存設定／AI 生成／生成背景後在背景自動烘焙，另有「立即更新這一頁的圖片」按鈕；沒有瀏覽器的環境回 424 並說明，失敗只記 log 不影響存檔。
- [x] **兩個轉換方向都不再讓畫面消失**（使用者要求，`feat/react-slide-conversion-visuals`）：轉成 React 頁時把原本那張 JPG **複製**成背景（`mode:'image'` ＋ 0.35 遮罩讓新文字讀得清楚）——否則轉換在視覺上等於把投影片清空，檔案還在但畫面上原本的東西全沒了；刻意複製而非引用頁面 JPG，因為烘焙會把渲染結果寫回同一個 JPG，背景若指向它就會一次次把上一次的結果疊進去。使用者若已自己選過背景則完全不動。轉回一般投影片時則**先烘焙再還原**（順序不能反，烘焙需要該頁仍是 React 頁），讓那張圖是使用者剛剛看到的 React 畫面而不是變成 React 頁之前的舊圖；烘焙失敗不影響轉換本身。另外把「測試環境不啟動瀏覽器」明確化（`MAKESLIDE_TEST_ALLOW_BROWSER=1` 才實跑），自動烘焙也可用 `REACT_SLIDE_AUTO_BAKE=0` 關閉。
- [x] 其餘限制（設計文件 §9）：React 頁不與 GSAP 動畫、手寫標註以外的圖片局部編輯共存。

## 用 audio.cpp 做本機 TTS provider，支援 CPU/GPU（使用者要求，2026-08-11）★ 使用者要求，不計入計數

使用者要求：使用 [audio.cpp](https://github.com/0xShug0/audio.cpp) 做一個本地的 TTS provider，要同時支援 CPU/GPU 模式。

- [x] **已完成**（`feat/audiocpp-local-tts`，**已 merge 回 master 與 `worktree/demo16`**）：新增第四個 TTS 供應商 `audiocpp`，在本機跑 audio.cpp 的 TTS 模型——**不需要 API key、不連外網、沒有每字成本**，因此 `hasProviderKey`／`accountHasOwnProviderKey` 一律視為可用，成本記 0（否則畫面會把「唯一一定能用的供應商」標成缺 key 而停用整組 TTS，共用金鑰的每週額度也會被本機運算白白吃掉）。
- [x] **兩種傳輸都做，因為它們各有無法取代之處**：`cli` 每段呼叫一次 `audiocpp_cli`（**CPU/GPU 就是這條路才選得動**，backend 是命令列旗標）；`server` 打本機 `audiocpp_server` 的 OpenAI 相容 `/v1/audio/speech`（模型常駐、每頁快得多，但運算裝置由該 server 自己的 `server.json` 決定）。`auto` 依「有沒有填 base URL」二選一——沒有人會替自己沒在跑的 server 填位址。
- [x] **CPU/GPU 的選法**：`AUDIOCPP_TTS_BACKEND` = `auto｜cpu｜cuda｜vulkan｜metal｜hip`。`auto` 偵測機器（macOS→Metal、有 NVIDIA 驅動→CUDA、有 AMD→HIP、其餘→CPU），並尊重 `CUDA_VISIBLE_DEVICES=''`／`-1`（那是刻意隱藏 GPU 的寫法）。`vulkan` 不會被自動選中：可攜但比原廠 backend 慢，只有明確指定才有意義。
- [x] **GPU 不可用時退回 CPU，而不是整頁失敗**：容器裡沒驅動、二進位檔沒編進該 backend 這類情況會讓**每一段都用同一種方式失敗**，整份簡報一段語音都拿不到。因此判斷 stderr 是否為硬體相關錯誤，是的話同一段改用 `cpu` 再跑一次；**模型路徑打錯這種錯誤則不重試**——它在 CPU 上會失敗得一模一樣，重試只是白花幾分鐘本機運算。找不到執行檔（ENOENT）回 424 並明講要去安裝／填路徑，不讓上層的 10 次重試迴圈跑滿。
- [x] **人設的提示詞前置預設關閉**（`AUDIOCPP_TTS_PROMPT_STEERING=false`）：Gemini／OpenRouter 沒有 `instructions` 欄位，靠的是把指示前置到文字最前面；但 audio.cpp 的家族多半是**純聲學模型**，會把那句指示直接唸出來。看得懂指示的家族（如 Qwen3-TTS）再自行打開。人設仍然影響逐字稿用字（那一步走 LLM）。
- [x] **語速改由 ffmpeg 的 `atempo` 套用**：audio.cpp 沒有可靠的速度參數（CLI 根本沒這個旗標、server 的 `speed` 各家族支援不一），照原樣做等於**簡報設定的語速被默默忽略**。改在既有的響度正規化那一步一併處理（`buildSegmentLoudnessConcatArgs` 新增 `tempo`），其他供應商仍在請求裡帶 `speed`，不會被套兩次。
- [x] **聲音欄位是自由文字而非下拉**：音色屬於安裝的模型家族，沒有可列舉的清單。填 voice id 走 `--voice-id`、填檔案路徑走 `--voice-ref`（語音複製），留空則不帶參數、用家族預設。**簡報層級殘留的 `alloy`／`Kore` 會被略過**（對本機模型沒有意義，傳下去只會出錯或隨機挑一個），回退鏈繼續往下走。
- [x] **順手修掉產生記錄的模型歸屬**：OpenRouter 產的頁一律被記成 `openaiTtsModel`，也就是一個從未被呼叫過的模型。改用共用的 `ttsModelLabelFor()`。
- [x] **`start.sh` 會自動安裝**（同分支追加，使用者要求）：新增 `scripts/audiocpp-install.sh`（由 start.sh source，也可單獨執行），啟動時檢查本機引擎、缺少就 `git clone` + 建置。**只在 `.env` 真的選了 audiocpp（或加 `--install-audiocpp`）時才動作**——建置要 clone 一個大 repo 再編十幾分鐘，無條件做等於讓每個走雲端供應商的人第一次 `./start.sh` 都被卡住。server 模式完全不建置（語音是那台 server 產的），改為探測 `/v1/models`，且「auto 何時算 server」與後端 `effectiveAudioCppMode` 同一套規則，兩邊不會各說各話。建置用的 backend 與執行期同一套偵測（否則可能編出 CPU-only 的執行檔、跑起來卻一直被要求 CUDA），**GPU 建不起來自動改用 CPU 再建一次**。建好的路徑寫回 `.env` 的 `AUDIOCPP_TTS_BIN`（僅限原本為空；否則後端仍去 PATH 找，等於裝了跟沒裝一樣），使用者自己填的值不動。**任何失敗都只警告不中斷**（缺 git／cmake／編譯器、沒網路、建置失敗），比照既有的 poppler 檢查——TTS 只是 app 的一部分，不該讓它擋住啟動。模型刻意不自動下載（每個家族數 GB，挑哪一個只有使用者能決定），改為印出下載指令。`AUDIOCPP_AUTO_INSTALL=false` 可停用自動建置但保留檢查。新增 12 組測試，涵蓋每一條「不該 clone／不該編譯」的分支（未選 provider、次要 provider 也算、server 模式、既有安裝、寫回 .env 不重複也不覆蓋、缺工具、停用開關、backend 偵測與執行期一致）。
- 驗證：前後端 `tsc`、後端 `npm run build`、前端 `vite build`；新增 29 組測試（backend 偵測與明確指定、CLI 旗標、server body 與 URL、**以假的 `audiocpp_cli` 實際 spawn 驗證 GPU→CPU 退回的呼叫順序**、假 HTTP server 驗證 server 模式、音色命名空間、atempo 範圍），`audiocpp`＋`audiocpp-cli-run`＋`audiocpp-install-script`＋既有 TTS 四檔共 142/142；前端 916/916。`provider-availability.test.ts`（用 `buildApp()`）在本機仍會卡住，**已在 master 上以相同指令重現，與本次改動無關**。
- **已 merge 回 master 與 `worktree/demo16`**（含上述修正，皆無衝突；demo16 的 `start.sh` 有一行未提交的本機客製（`cd` 到該 worktree），merge 前後以 stash 保住，合併後仍在）。合併後於兩邊各跑前後端 `tsc`，master 上另跑前端全套 916/916 與 `audiocpp`／`audiocpp-cli-run` 22+7 全過。
- [x] **修掉自己寫壞的測試，並用意外建出的引擎驗證了旗標**（`fix/audiocpp-install-test-isolation`）：`audiocpp-install-script.test.ts` 的「缺建置工具」那組把 PATH 設成 `<sandbox>:/usr/bin:/bin`，**假設開發機上沒有 git／cmake——而它們就在 `/usr/bin`**。於是那組測試越過了自己的前提，讓 `ensure_audiocpp` 真的去 clone audio.cpp 並開始編譯：這就是它連續三次逾時的原因，也在 `/tmp` 留下 **28 GB** 的 clone 與 build（已清除）。改為 sandbox 只放腳本自己需要的工具（grep／sed／awk…），「沒有 toolchain」因此是測試的性質而不是機器的性質；`AUDIOCPP_REPO` 另外指向一個不可能存在的路徑當第二道防線，並新增一組測試專門斷言 sandbox 裡真的沒有編譯器（前提本身要被守住），以及一組 clone 失敗的路徑。
- [x] **旗標已對真實的 `audiocpp_cli --help` 驗證**（就用那次意外編出來的執行檔）：`--task tts`／`--model`／`--family`／`--backend`／`--device`／`--threads`／`--load-option`／`--voice-id`／`--voice-ref`／`--text`／`--out` **全部存在且語意相符**。順帶修正兩件事：(1) `best` 是它接受的 backend，已納入選項並加測試把「我們提供的每個 backend」釘死在「它接受的集合」裡；(2) **我原本註解寫「CLI 根本沒有速度旗標」是錯的**——它有 `--speaking-rate`。改用 ffmpeg `atempo` 的真正理由是「只有部分家族會理睬它，而且兩種傳輸會不一致」，不是旗標不存在，註解與文件都已更正。另外記錄了兩個更適合的原生管道供後續改進：**`--instruct`**（voice-design 指令欄位，人設走這裡比前置到朗讀文字安全得多）與 **`--language`**。
- [x] **講清楚「模型」欄位到底要填什麼**（`docs/audiocpp-model-path`，使用者提問）：原本的提示寫「本機模型目錄」**並不正確**——那個值是原封不動傳給 `audiocpp_cli --model`，而它是目錄還是 `.gguf` 檔**依家族而定**（`qwen3_tts`／`voxcpm2`／`pocket_tts` 是目錄，`confucius4_tts`／`dramabox` 是檔案）。在這台機器上用 `model_manager_v2.py install <家族> --dry-run` 實際查出落點（它印的 `target` 那行就是要填的路徑），文件新增「模型怎麼下載、路徑怎麼填」一節與各家族對照表，設定頁提示與 `.env.example` 同步更正。另外點出兩件設定頁從來沒講的事：**上游 README 每個範例都用的 `pocket_tts` 完全沒有中文**（en／de／it／pt／es），zh-TW 簡報要挑 `qwen3_tts`／`voxcpm2`／`index_tts2` 這類；以及需要 `--session-option` 的家族（如 `miotts` 的 codec_model_path）目前不支援，我們只轉發 `--load-option`。
- [x] **第一次實機發聲成功，並因此抓到一個真 bug**（`feat/audiocpp-qwen3-speaker`，使用者指定用 qwen3_tts）：下載 `qwen3_tts_1_7b_customvoice_q8_0`（2.8 GB）後實跑，**發現內建音色不是每個家族都用同一個旗標**——PocketTTS 讀 `--voice-id`，**Qwen3-TTS 讀 `--speaker`**（名字要在模型內建的講者表裡，`src/models/qwen3_tts/talker.cpp` 找不到就丟 unsupported speaker）。我們一律送 `--voice-id`，**qwen3 簡報的每一段都會失敗**。改為 `auto` 依家族挑（`qwen3_tts*`→`--speaker`、其餘→`--voice-id`、路徑一律 `--voice-ref`），並加 `AUDIOCPP_TTS_VOICE_FLAG` 可強制指定——這個對照住在上游每個 loader 裡、新家族會一直冒出來，猜錯應該只花一個環境變數。
- [x] **順手修掉同一次實測暴露的試聽／簡報不一致**：簡報對 audiocpp 用 `atempo` 套語速，**試聽卻沒有**，於是試聽永遠是 1.0 倍速而簡報是設定值——正是 `fix/tts-preview-matches-deck` 修過的那一類。實測驗證：`OPENAI_TTS_SPEED=1.5` 讓 7.60 秒的試聽變成 5.44 秒。
- [x] **實測數據**（qwen3_tts CustomVoice、**CPU** backend、中文）：直接下 CLI 19 字→4.96 秒音檔；走 `synthesizeAudioCppSpeech()` 40 字→9.2 秒音檔／耗時 23.7 秒（**約 0.39× 即時**）；走完整試聽路徑（含 ffmpeg loudnorm+AAC）speaker1=`vivian`／speaker2=`ryan` 各約 20 秒，輸出 7.60 秒的 24 kHz mono AAC。**CPU 上比即時慢約 2.5 倍**，一頁 30 秒旁白約要一分鐘。模型內建 9 個講者（`serena`／`vivian`／`ryan`／`aiden`／`ono_anna`／`sohee`／`uncle_fu`，另 `eric`=四川話、`dylan`=北京話），支援 13 種語言含 `chinese`。
- [x] **九個講者做成選單（分男女）＋人設改走 qwen3 的 `--instruct`**（`feat/audiocpp-qwen3-speakers-and-instruct`，使用者要求）：
  - **選單**：qwen3_tts CustomVoice 內建的九個講者改為下拉選單，標註性別與語言／方言。**性別取自 Qwen 官方音色表，不是用名字猜的**——`dylan`／`eric` 是男聲但名字看不出來；我一度想用基頻量測來判定，手寫的自相關把 `uncle_fu`（福叔）測成 209 Hz 並判為女聲，改了兩版仍不可靠（第二版全部變男聲），**最後是官方文件直接給了答案**——這件事一開始就該先查文件。選單保留「自訂」選項，因為這個欄位本來就還能填參考音檔路徑（語音複製）或別的家族的 voice id；已存的非清單值會自動切到自訂，不會被選單值悄悄換掉。
  - **人設**：改走 qwen3 自己的 `--instruct`（server 模式是 body 的 `instructions`）——那是模型專門收「怎麼唸」的欄位，內容不會被唸出來。**在此之前人設對 audio.cpp 等於裝飾品**：唯一管道是把指示前置到朗讀文字，而純聲學家族會直接唸出來（所以 `AUDIOCPP_TTS_PROMPT_STEERING` 預設關）。**實測驗證**：同一句話、同一講者，無人設 4.00 秒、`非常緩慢、低沉、嚴肅地說` 5.84 秒。沒有指令欄位的家族一律不會收到（未知旗標會讓 CLI 報錯）。人設欄位標籤也改為 qwen3，並換上描述「語音指令」的 placeholder。
  - 驗證：前後端 `tsc`、`vite build`、後端 audiocpp＋tts-preview 38/38（新增 4 組 instruct／`--speaker` 測試）、前端 922/922（新增 6 組講者清單測試，其中一組把選單內容釘死在模型 `spk_id` 表上）。
- [x] **GPU（CUDA）實機跑起來了，並把擋路的三道門檻寫進安裝腳本**（`feat/audiocpp-gpu-build-prereqs`，使用者指定「下載 qwen3 tts」→「編 GPU 版」）：這台開發機其實有 RTX A5000（先前記成「沒有 GPU」是沒查就寫的）。**實測 GPU 2.68×（15 字）～4.74× 即時（65 字），同機 CPU 0.50×，快 9～12 倍**；一頁 30 秒旁白從一分鐘降到 6～11 秒。文字越短倍速越差——CLI 每次呼叫都重載模型（約 2 秒），這筆固定成本會乘上段數，在意的話要改走 server 常駐模式。
  - **建得起來的門檻比「有裝 cmake／編譯器」嚴格得多**，而 Ubuntu 20.04 三項全不合格：CMake 要 3.20（系統 3.16）、**libstdc++ 要 11**（`trace.cpp` 用了浮點版 `std::to_chars`，系統 GCC 9.4，而 apt 最高只有 g++-10，兩個都不夠）、CUDA Toolkit 要 12.0＋驅動要 525（系統 CUDA 11.5、驅動 495）。第一次建置**一路編到 258/704 才報 `std::chars_format` 未宣告**，這正是這次把檢查搬到 clone 之前的理由——不先問的代價不是失敗，是編了十幾分鐘才失敗。
  - **檢查怎麼做**：cmake／CUDA 比版本號；**編譯器則是編一小段程式來問**，因為 clang 報的是自己的版本卻用系統那份 libstdc++，比版本號會判錯。**`$CXX` 優先於 `/usr/bin/c++`**——「另外裝一份新 GCC」正是失敗時我們印的解法，而 cmake 認的就是 `$CXX`，去問系統編譯器等於否決自己建議的環境。CUDA／驅動不足**只降級成 CPU 建置**（比照執行期 GPU 退回 CPU）；驅動這項特別值得事先攔——它編得起來、卻在啟動時丟 `CUDA driver version is insufficient`，等於花 GPU 的建置時間換 CPU 的速度。每則警告都附解法，除了驅動以外都不需要 root。
  - **文件補上這台機器實際走通的配方**：CUDA 12.4 用 runfile 裝進 `$HOME`（`--toolkit`，不碰驅動、不需 root）、conda-forge GCC 12、以及**升驅動時 apt 解不開依賴的解法**（495 是從 NVIDIA local repo 裝的，`cuda`／`cuda-drivers` 這些 meta 套件把它釘死，要用 `cuda- cuda-drivers-…` 一起移除；`cuda-toolkit-11-5` 不在移除清單內，`/usr/local/cuda-11.5` 會留著）。另記兩個雷：`--build-dir` 一定要是 `build`，否則執行檔落在 `build/linux-cuda-release/` 而安裝腳本找不到、下次啟動會再編一次；`-static-libgcc` 不能加，`libcublas.so` 要 libgcc_s 裡的 `_Unwind_*`，靜態連進去會在連結階段失敗。
  - 驗證：`bash -n`、後端 `tsc`、audiocpp 三檔 60/60（新增 8 組：版本比較的驅動四段式與前導零、舊 cmake／舊編譯器不 clone、`$CXX` 優先、舊 toolkit 與舊驅動各自降級成 CPU、全部合格保持 cuda、CPU 建置不問 CUDA）。
- [x] **Voice Design ＋上傳參考音檔，並依聲音自動切換 Qwen3 模型套件**（`feat/audiocpp-voicedesign-and-voice-upload`，**已 merge 回 master**，使用者要求）：
  - **「選哪個聲音」與「用哪個模型」本來就是同一個問題**：qwen3 的三個套件不是同一個模型的三種模式——CustomVoice 不能複製、Base 沒有內建講者、VoiceDesign 只認 `--task vdes`。因此聲音欄位現在同時決定套件與 task（內建講者→CustomVoice／`tts`、參考音檔→Base／`tts`＋`--voice-ref`、Voice Design→VoiceDesign／`vdes`）。三個套件並排在同一個 models 目錄、目錄名只差一個字，所以**設定裡只要填一個路徑**，另外兩個推導得出來；缺哪個會在合成前擋下並附下載指令，而不是讓 CLI 報一句看不出所以然的錯。
  - **Voice Design 走哨兵值而不是多一個開關**：它是聲音欄位本來就在問的問題的第三個答案，多一個布林值只會允許「voice=vivian 而且 design=on」這種沒有意義的狀態。這個模式下**人設就是聲音**（不再只是風格微調），所以人設空會事先擋下；server 模式也會講明它沒有指定 task 的欄位，請改用 cli。
  - **上傳補上了一直缺的那一半**：聲音欄位一直收得了路徑，但在這台機器以外沒人生得出檔案。上傳的音檔會轉成單聲道 24 kHz WAV、截到 30 秒（複製取的是音色，多出來的長度是每一段都要重付的 prompt），存在 `accounts/<帳號>/voice-refs/`。
  - **實測抓到上游文件的錯**：Base 只給 `--voice-ref` 會直接失敗（`Qwen3 voice clone ICL mode requires reference text`），而上游把 `--reference-text` 標成 optional。逐字稿因此存在音檔旁邊（`<clip>.wav.txt`）而不是設定欄位——它屬於那個音檔，兩位講者共用同一個音檔不該把同一句話打兩次；上傳時先用 Whisper 自動辨識，設定頁可校對。順帶修掉試聽 API 的 `voice` 限長 64 字元（那是 voice id 的預算，不是路徑的），否則上傳完的路徑一律被擋。
  - **實測**（A5000、GPU）：VoiceDesign 6.16 秒音檔／1.51 秒＝**4.08× 即時**；語音複製 3.92 秒音檔／5.38 秒＝**0.73×**（要處理參考音檔，比內建講者慢）；試聽選 Voice Design 回 108 KB AAC。兩條錯誤路徑（沒逐字稿、人設空）也實跑過，回的是講清楚該去哪填的中文訊息。
  - 驗證：前後端 `tsc`、`vite build`、前端 925/925（新增 3，其中一組把哨兵值釘死在後端常數上）、後端 audiocpp 四檔 73/73（新增 11）。**另發現一個既有問題**（與本次無關、master 上同樣重現）：`backend/test/tts-preview.test.ts` 三個 case 全過，但跑完行程不會結束（event loop 有東西沒關），因此整套 `npm test` 會卡在那裡。
- **⚠ 仍未驗證的部分**：**server 模式**（只用假 HTTP server 測過；`--instruct` 對應的 `instructions` 欄位是否真被 `audiocpp_server` 接受尚未實測）、以及**整份簡報端到端生成**（只驗到單段合成與試聽）。`.env` 已設好 `AUDIOCPP_TTS_*`（模型、家族、執行檔＝CUDA 版、`AUDIOCPP_TTS_BACKEND=cuda`、兩位講者 `vivian`／`ryan`），但**刻意沒有改 `TTS_PROVIDER`**——要啟用本機引擎請在設定頁選「audio.cpp（本機）」或把該值設為 `audiocpp`。

## OpenRouter／Gemini 的人設也要參與語音合成（使用者要求，2026-08-11）★ 使用者要求，不計入計數

使用者要求：讓 openrouter 和 gemini 的人設也會參與語音合成，和試聽一樣。

- [x] **已完成**（`feat/tts-persona-in-synthesis`，**基於 `fix/tts-preview-matches-deck`，兩者要一起合併**）。原本這兩家的人設只走到**產生逐字稿**那一步（影響用字），合成時直接被丟掉——因為它們沒有 `instructions` 欄位。結果是那四個人設欄位不管填什麼，語音的**表達方式完全一樣**，連旁邊的試聽鍵也一樣。
- [x] **改走它們唯一有的管道**：本來就在前置語言指示的那段提示詞。依模式決定要放哪一種人設：
  - **獨白**，以及 OpenRouter 逐段合成時的每一段 → 指名單一朗讀者（`朗讀者的角色設定：⋯`）。
  - **一次請求涵蓋兩位講者**（`multiSpeakerVoiceConfig`）→ 依文字裡真正帶的 `Speaker N` 標籤分別指名，否則模型無從得知哪一段設定屬於誰。
- [x] **提示詞收尾的形式要跟著換**：只有語言指示時維持原本較緊湊的「指示＋冒號＋內容」；一旦多了人設行就改用明確的「以下為朗讀內容：」收尾——**人設行自己就含冒號**，再接一個會變成「⋯⋯角色設定：沉穩：」，那已經不像「以下是要唸的內容」了。
- [x] **多人模式的判斷仍讀原文**：前置區塊自己就含「Speaker 1」字樣，拿它去判斷會誤判成對話。
- 驗證：後端 `tsc`、`npm run build`、prompt 測試由 9 組增為 16 組（新增獨白人設、雙人依標籤指名、收尾形式、英文簡報也吃人設、空白人設不產生行、只設一位講者、以及「任何組合都不會出現連續兩個冒號」），TTS 相關四檔共 98/98，另五個 gemini/tts 檔單獨全過；前端 `tsc`、916/916、`vite build`。**已與 `fix/tts-preview-matches-deck` 依序 merge 回 master 與 `worktree/demo16`**（皆無衝突，合併後於兩邊各跑前後端 `tsc`、後端 98/98、前端 916/916）。

## 設定中試聽的聲音與簡報實際生成的不一樣（使用者回報，2026-08-11）★ 使用者回報 bug，不計入計數

使用者回報：選 openrouter TTS 時，設定中聽到的聲音和實際在簡報中生成的似乎不一樣。

- [x] **已完成**（`fix/tts-preview-matches-deck`）。**兩個各自獨立的原因**：
- [x] **一、聲音真的可能不同**。試聽把表單欄位當成唯一候選，所以聲音留在「沿用設定」（空字串）時，那個空值直接進 `normalizeGeminiVoiceName` 變成 **`'Kore'`**；而簡報會繼續往下走到該講者的全域聲音。**等於在試聽一個簡報根本不會用到的聲音**。改為走管線自己的 `resolveSpeakerVoice` 鏈（含 OpenRouter 的 Gemini 命名空間閘門、OpenRouter 為空時繼承 Gemini 那一對），因此請求要多帶 `speaker`——空值要繼承哪一個全域聲音，取決於是第 1 還是第 2 位講者。
- [x] **二、音量與編碼不同**。簡報音檔在播放前一律經過 EBU R128 響度正規化（`loudnorm=I=-16`）與 AAC 編碼；試聽直接回原始 WAV，兩者的響度與編碼染色都不一樣。改為同樣走一次 ffmpeg；**ffmpeg 不可用時退回未正規化的音檔而不是讓試聽失敗**——聽得到仍然比聽不到有用。
- [x] 回應加上 `x-preview-voice` 標頭回報實際採用的聲音：聲音是繼承來的時候，那個名字在表單上任何地方都看不到。
- **仍然無法完全一致的部分（設計使然，非 bug）**：雙人簡報整頁走 `multiSpeakerVoiceConfig` 一次生成，試聽是單句單聲道；語氣銜接本來就不會一樣。
- 「OpenRouter／Gemini 的人設不參與合成」這一點已於後續處理，見上方「OpenRouter／Gemini 的人設也要參與語音合成」。
- 驗證：後端 `tsc`、`npm run build`、新增 7 組聲音解析測試（空值繼承、兩位講者不同、表單值優先、OpenRouter 繼承 Gemini、外來命名空間被略過且與管線結果一致、全空時落到供應商預設、OpenAI 不套 Gemini 閘門）＋1 組 schema 測試，TTS 相關四檔共 91/91；前端 `tsc`、916/916、`vite build`。**已 merge 回 master 與 `worktree/demo16`**（與 `feat/tts-persona-in-synthesis` 依序合併，無衝突）。

## 中文 TTS 加入台灣用語提示詞（使用者要求，2026-08-11）★ 使用者要求，不計入計數

使用者要求：使用中文時，在 TTS 的提示詞中加入『請使用台灣用語的繁體中文，以親切且自然的語氣朗讀』。

- [x] **已完成**（`feat/tts-zh-tw-language-instruction`）：新增 `services/ttsLanguagePrompt.ts`，內容語言為 `zh-TW` 時把該句加進每一次 TTS 請求；`en` 完全不動。
- [x] **三家各走各的管道，因為它們的能力不同**：
  - **OpenAI** 有真正的 `instructions` 欄位，放那裡最安全（永遠不會被唸出來）。放在人設與逐段語氣**之前**，讓後面比較具體的指示去細化它而不是打架。**副作用：即使沒有設定人設，現在也會送出 instructions**（以前兩者皆空就整個不送）。
  - **Gemini／OpenRouter 沒有這個欄位**，提示詞本身是唯一管道，因此改為前置到文字最前面，並採用 Google 文件建議的「指示＋冒號＋換行＋內容」形式——**光放一句話在前面很容易被直接唸出來，加冒號才會被當成指示**。
- [x] **不影響雙人合成**：前置後 `Speaker N:` 的行結構完好（測試直接釘住），而且判斷是否走多人模式讀的是**原文**而非前置後的文字。
- [x] **試聽按鈕也套用同一套**，否則設定頁聽到的與簡報實際產生的會是兩種東西。
- **殘留風險（無法從程式端消除）**：Gemini 系列偶爾會把指示唸出來——這個 repo 本來就有前例（`stripSpokenToneTags` 就是為了 Gemini 照唸 `[seriously]` 這類標籤而存在）。冒號形式已是官方建議的最低風險寫法，但**第一次實聽仍請確認開頭沒有把那句話唸出來**。
- 驗證：後端 `tsc`、`npm run build`、新增 9 組測試（逐字比對指示句、只對中文生效、前置格式、英文完全不動、講者標籤存活、三段指示的順序、無人設時仍送出、英文無內容時仍回 undefined），`synthesize-audio`＋新測試＋`tts-preview-body` 共 83/83，另 `ttsVoiceConsistency`／`gemini-tts-diagnostics`／`synthesize-audio-notebook`／`gemini-fetch-timeout`／`gemini-contents` 單獨全過。**已 merge 回 master 與 `worktree/demo16`**（無衝突，合併後於兩邊各跑後端 `tsc`、`npm run build` 與相關三檔 83/83）。

## OpenRouter TTS Model 在設定中修改沒有用（使用者回報，2026-08-11）★ 使用者回報 bug，不計入計數

使用者回報：OpenRouter TTS Model 在設定中修改沒有用。

- [x] **已完成**（`fix/settings-save-stale-openrouter-fields`）。**根因：`onSave` 的 `useCallback` 相依陣列漏了五個欄位**。該 callback 讀約 46 個 state，相依陣列是手工維護的；當初加入 OpenRouter TTS 時，`openrouterTtsModel`／`openrouterTtsSpeaker1`／`Speaker2`／`Speaker1Voice`／`Speaker2Voice` **五個都沒有補進去**（gemini／openai 的同類欄位全都在）。於是 callback 閉包住的是「上一次被重建時」的值，**只改這幾個欄位再按儲存，送出去的是舊值，而且沒有任何錯誤訊息**。
- [x] **這也解釋了它為什麼看起來時好時壞**：同一次進入設定頁若順手改了別的欄位（例如 Gemini TTS Model），callback 會被重建並一併帶上當下的 OpenRouter 值，那次就存成功了。
- [x] **更重要的是——這才是 2026-08-10「openrouter 兩個 speaker 變同一個聲音」的真正源頭**。當時查到所有 `accounts/*/settings.env` 都沒有 `OPENROUTER_TTS_SPEAKER*_VOICE` 這幾行，我判讀為「使用者沒設過」；實際上是**這兩個欄位從 UI 根本存不進去**。當時的修法（OpenRouter 為空時繼承 Gemini 的設定）處理的是症狀，仍然是合理的行為，但這一則才是病根。
- [x] **修法是拿掉 memo，而不是把清單補齊**：`onSave` 只被 onClick 使用，沒有任何 hook 依賴它的識別性，`useCallback` 完全沒有效益，卻替之後每一個新增欄位重新佈下同一個陷阱。改為普通 async 函式後，這一整類「漏列相依」的錯誤在這個 handler 上不可能再發生。
- [x] **驗證方式**：先以實際啟動的後端 + curl 走完 GET → PATCH → GET → 檢查 settings.env，證明**後端整條鏈是好的**（值有存、有讀回、`synthesizeAudio` 也確實用 `runtime.openrouterTtsModel`），把範圍縮到前端；再從 `onSave` 的相依陣列找到缺漏。
- [x] 新增 3 組回歸測試（`SettingsPage.save.test.ts`，原始碼層斷言：save handler 不得再被 memo 包住、payload 必須含全部 TTS speaker 欄位、五個 OpenRouter 欄位各自綁到自己的 state）。順手修掉我在 `tts-preview.test.ts` 裡把 `persistEnvSettings(accountId, next)` 參數順序寫反的錯誤。
- 驗證：前端 `tsc`、前端全套 916/916、`vite build` 通過。**已 merge 回 master 與 `worktree/demo16`**（無衝突，合併後於兩邊各跑前後端 `tsc` 與前端 916/916）。**實機請重測：把 OpenRouter 兩個 speaker 聲音設好存檔後，確認 `accounts/<帳號>/settings.env` 真的出現 `OPENROUTER_TTS_SPEAKER*_VOICE` 兩行。**

## 設定畫面每個 speaker 人設旁加試聽按鍵（使用者要求，2026-08-11）★ 使用者要求，不計入計數

使用者要求：在設定畫面中每一個 speaker 人設旁加上一個測試按鍵，播放一段固定的文字。

- [x] **已完成**（`feat/speaker-persona-preview`）：六個人設欄位（gemini／openai／openrouter × speaker 1／2）各加一個「試聽」按鈕。原本要聽到人設的效果，只能存檔→重生一份簡報→再聽，等於每次調整都要付一次生成成本。
- [x] **後端新增 `POST /api/system/tts-preview`** 與 `services/ttsPreview.ts`：依 provider 走與正式管線相同的合成路徑，所以聽到的就是簡報會有的聲音——含 OpenAI 的人設是經由 `instructions` 送出（少了它，不管人設欄位寫什麼，試聽都會一模一樣，等於沒在測按鈕旁邊的那個東西），以及 OpenRouter 的 PCM 依回應回報的取樣率包 WAV 而非用猜的。
- [x] **送出的是表單上「還沒存檔」的值**（voice＋persona 都由 request 帶入，空值才回退到已存設定）：試聽已存的值等於要先把沒測過的人設存進去才聽得到，跟這個按鈕的用途正好相反。
- [x] **固定文字**（`TTS_PREVIEW_TEXT`，依 UI 語言選 zh-TW／en）：按鈕的用途是 A/B 比較兩個人設，文字每次不同就比不出來；長度也刻意夠長，兩三個字只聽得出音色，聽不出語速與語氣。
- [x] **一次只播一首**（`useSpeakerPreview`）：兩段同時講話什麼都比較不出來；再按一次同一顆可中止，不必等長音檔播完才能試下一個。blob URL 在每次播畢／失敗／換人時都會 revoke，否則每按一次就漏一個。
- [x] **沒有 API key 時回 422 `API_KEY_MISSING`**，而不是把 SDK 的原始錯誤丟到畫面上——那只是還沒設定，設定頁講得清楚。
- 驗證：前後端 `tsc`、後端 `npm run build`、前端 913/913、`vite build`、新增 5 組 schema/固定文字測試（`tts-preview-body`）全過。**路由層測試（`tts-preview.test.ts`，3 組）在本機跑不起來**——凡是 `buildApp()` 的測試在這台都會卡住，已用既有的 `admin-openai-api-key` 以相同指令重現確認為既有環境問題。**已 merge 回 master 與 `worktree/demo16`**（無衝突，合併後於兩邊各跑前後端 `tsc`、前端 913/913、後端可執行的 74/74）。**實際發聲需有對應 provider 的 key 才能驗。**

## OpenRouter 改用 multiSpeakerVoiceConfig（使用者要求，2026-08-11）★ 使用者要求，不計入計數

使用者要求：OpenRouter 改用 `multiSpeakerVoiceConfig`（承接上一則「逐段合成導致對話語氣銜接與直連 Gemini 不同」）。

- [x] **已完成**（`feat/openrouter-multi-speaker`，已 merge）：雙人頁不再逐段單獨合成，改為保留 `Speaker N:` 標籤、把兩個聲音一起送進 Gemini 的 `multiSpeakerVoiceConfig`，與直連 Gemini 同一種做法，讓整段對話一次生成。
- [x] **查證結果：OpenRouter 只公開了信封，沒公開內容物**。`provider.options.<slug>` 這個 passthrough 是有文件的，但**官方只給了 `openai` 與 `azure` 兩個例子**；Google TTS 的參數名與 provider slug 在 TTS 指南、模型頁、Audio API 公告、provider 頁都查不到（API reference 連結 404）。所以有兩件事是推定的：slug（暫定 `google-ai-studio`）與 `speechConfig` 這一層的位置。
- [x] **因此把不確定的部分做成開關，而不是埋在程式裡**：`OPENROUTER_TTS_MULTI_SPEAKER`（預設開）與 `OPENROUTER_TTS_PROVIDER_SLUG`（預設 `google-ai-studio`），猜錯時改一個環境變數就好，不用改程式。
- [x] **請求被拒時自動退回逐段合成**：請求格式被拒是 4xx，不是暫時性錯誤，原樣重送沒有意義；改為該頁改走逐段路徑重做一次（仍是設定好的兩個聲音）。**passthrough 不被支援時損失的是語氣銜接，不是整頁**。
- [x] **只有真的兩位講者都在的頁才啟用**（`hasSpeakerDialog` 兩個標籤都要有）：單人頁走多人模式會讓第二個聲音沒人用，而且那個落單的標籤會被唸出來。
- **⚠ 尚未實聽驗證，而且有一個無法自動偵測的失敗模式**：若 slug 不符，OpenRouter 會**靜默丟棄** options（文件明說只轉發 matched provider 的），此時保留在文字裡的 `Speaker 1:` 標籤會被**唸出來**。第一次實聽若聽到有人唸「Speaker 1」，就是 slug 猜錯——把 `OPENROUTER_TTS_MULTI_SPEAKER=false` 關掉即可立刻回到原本行為。
- 驗證：後端 `tsc`、`npm run build`、新增 5 組測試（雙講者偵測、passthrough 結構、slug 可換、標籤與 `splitSpeakerPrefix` 一致、4xx/暫時性錯誤的判別）、`synthesize-audio` 69/69，另四個相關檔單獨全過。**已 merge 回 master 與 `worktree/demo16`。**

## openrouter 的聲音和直連 gemini 不一樣（使用者回報，2026-08-10）★ 使用者回報 bug，不計入計數

使用者回報：選 openrouter 時，出來的聲音理論上要和 gemini 一樣，但好像不太相同。

- [x] **已完成**（`fix/openrouter-voice-parity`）。**兩個各自獨立的原因，而且都不會出錯、只會「聽起來怪」**：
- [x] **主因：兩邊預設是不同世代的 TTS 模型**。`OPENROUTER_TTS_MODEL` 預設 `google/gemini-3.1-flash-tts-preview`，`GEMINI_TTS_MODEL` 預設 `gemini-2.5-flash-preview-tts`。音色名（`Kore`、`Puck`…）在不同世代之間並不可攜——同一個名字換一代就是另一個聲音。查過所有 `accounts/*/settings.env`，**沒有任何帳號設過 `OPENROUTER_TTS_MODEL`**，全部落在預設值，所以這個差異對使用者百分之百成立。依使用者裁示往 2.5 對齊（以直連 Gemini 為基準），新增測試直接比對兩個預設的世代字串，之後再分叉會被擋下。
- [x] **次因：OpenRouter 的 PCM 取樣率是用猜的**。該路徑回的是無標頭 PCM，程式一律以 `24000` 寫進 WAV 標頭；直連 Gemini 那條**從來都是從回應的 mime type 讀真實值**。取樣率寫錯不會報錯，只會讓聲音的**音高與速度整個偏掉**——正是「同一個音色卻聽起來不一樣」的樣子。改為讀 `Content-Type` 回報的值，24 kHz mono 只留作 fallback。
- [x] `parseMimeRateAndChannels` 從 `gemini.ts` 匯出共用而非各寫一份，兩條包 PCM 的路徑不會再各自漂移。
- **逐段合成 vs 多人模式的差異已於後續處理**，見下方「OpenRouter 改用 multiSpeakerVoiceConfig」。
- 驗證：後端 `tsc`、`npm run build`、新增 4 組測試（模型世代對齊、mime 取樣率解析、無資訊時的 fallback、WAV 以回報值 round-trip）、`synthesize-audio` 64/64，另單獨跑 `synthesize-audio-notebook`／`ttsVoiceConsistency`／`gemini-tts-diagnostics`／`image-client-provider`／`account-has-own-provider-key`／`gemini-fetch-timeout` 全過。**已 merge 回 master 與 `worktree/demo16`**（無衝突，合併後於兩邊各跑 `tsc` 與 `synthesize-audio` 64/64）。**需真實 OpenRouter key 實聽比對。**

## 進入簡報後在背景預載全部圖片（使用者要求，2026-08-10）★ 使用者要求功能，不計入計數

使用者要求：進入簡報後，將所有圖片在背景載入記憶體，讓後面播放速度可以加快。

- [x] **已完成**（`feat/preload-deck-images`）：原本只預抓「目前頁」與「下一頁」（`PlayPage.tsx` 的 prefetch effect），所以往前翻、或直接跳到後面的頁，仍然要現抓，投影片會空一下。改為進場後在背景走完整份簡報。
- [x] **三件事讓它不會反而變慢**：延後 `BACKGROUND_PRELOAD_DELAY_MS` 才開始（先讓目前頁的圖與語音拿到頻寬）、同時最多 `PRELOAD_CONCURRENCY` 條連線、順序**由目前頁往外擴散且往後優先**——播放一定往後走，在第 80 頁時先去抓第 1 頁是最沒用的一張。
- [x] **不是真的「全部留在記憶體」，這是刻意的**：解碼後的點陣圖是 寬×高×4 bytes，一張 1920×1080 約 8 MB，一份 100 頁的簡報全數保留會逼近 1 GB，分頁會被瀏覽器殺掉。因此只保留最近 `RETAINED_DECODED_IMAGES`（24）張的解碼結果，其餘放掉參照——**位元組仍在瀏覽器 HTTP 快取裡**，之後顯示不必再連網路（原本的瓶頸），只多一次解碼。
- [x] **預載的網址必須跟播放時真的會請求的一致**（含 `bustUrlForPage` 的版本參數），否則抓進快取的是另一個 key，等於白抓；全螢幕看 `image_url`、一般播放看縮圖，所以跟著目前模式走。
- 驗證：前端 `tsc`、新增 15 組測試（順序、保留上限、已抓過略過、無圖頁、重複網址）、前端全套 913/913、`vite build` 通過。**已 merge 回 master 與 `worktree/demo16`**（無衝突，合併後於 master 重跑前端 913/913 與前後端 `tsc`）。實機播放體感待驗證。

## TTS 用 openrouter 時兩個講者變成同一個聲音（使用者回報，2026-08-10）★ 使用者回報 bug，不計入計數

使用者回報：TTS 使用 openrouter 時，沒有套用 gemini 的兩個 speaker，變成都是同一個聲音。

- [x] **已完成**（`fix/openrouter-dual-speaker-voices`）。**根因是一條「每一步都沒錯、合起來必壞」的回退鏈**：OpenRouter 走的就是 Gemini TTS（OpenAI 相容端點），但它的講者設定是一座孤島——使用者設好 Gemini 那一對、把供應商切成 openrouter，OpenRouter 自己的兩個欄位仍是空的，於是 `resolveSpeakerVoice` 兩位講者都一路退到「簡報的單一聲音」；那個值常是切換供應商前留下的 OpenAI 音色名，最後 `normalizeGeminiVoiceName` 把所有不認得的名字一律映成 `'Kore'`——**兩位講者收斂到同一個聲音，而且日誌上一句話都沒有**。
- [x] **三處各堵一段**：(1) OpenRouter 的講者聲音與人設在自己為空時**逐一講者**繼承 Gemini 的（不是全有全無，只填一個不會把另一個拖回去）；(2) `resolveSpeakerVoice` 新增 `isVoiceUsable` 閘門，讓別的供應商命名空間的候選被**略過**、回退鏈繼續往下走，而不是先勝出再被 normalize 抹平；(3) 雙人頁若最後仍兩位同聲，發出 warning。
- [x] **順手修掉錄下來的產生參數**：`buildAudioPromptRecord` 不論供應商一律記 `openaiTtsSpeaker1/2`，所以用 Gemini／OpenRouter 產的簡報，人設被歸到 OpenAI 的欄位。改用共用的 `speakerPersonasFor()`。
- 驗證：後端 `tsc`、新增 9 組測試（含直接釘住「deck 殘留 OpenAI 音色時兩位講者必須仍是 Puck/Kore 兩個不同聲音」這個回歸）、`synthesize-audio` 60/60，另單獨跑 `synthesize-audio-notebook`／`ttsVoiceConsistency`／`gemini-tts-diagnostics`／`image-client-provider`／`account-has-own-provider-key` 全過。**後端全套在本機跑不完**——多檔並行會卡住（load average 掉到 0.1、39 個 tsx 行程閒置），單獨跑 `start-host-mode`／`provider-availability`／`admin-cache`／`admin-openai-api-key` 會 timeout，**已在 master 上以相同指令重現，與本次改動無關**。**已 merge 回 master 與 `worktree/demo16`**（無衝突，合併後於 master 重跑 `synthesize-audio` 60/60 與前後端 `tsc`）。**需真實 OpenRouter key 實機驗證兩個聲音確實不同。**

## 「最近的簡報」沒有列出最近生成的簡報（使用者回報，2026-08-10）★ 使用者回報 bug，不計入計數

使用者回報：最近的簡報類別似乎沒有包括所有簡報，也不是所有最近生成的簡報；應改成「最近生成的 50 個簡報」之類的。

- [x] **已完成**（`fix/recent-category-newest-created`）：**根因是這個檢視篩的根本不是「最近」而是「最近播放過」**——`items.filter(isRecentlyPlayed)`，條件為 `last_played_at` 在 14 天內。於是名字承諾的兩批東西它都漏掉：**剛生成、還沒播過的簡報**（最該出現在這裡的那些，`last_played_at` 是 null 直接被濾掉），以及**久沒開過的舊簡報**。使用者看到的「不完整」是這兩者疊加的結果。
- [x] **改為取 `created_at` 最新的 50 份**（`selectRecentlyCreated()`＋`RECENT_VIEW_LIMIT`，純函式便於測試）：清單大小固定、只跟生成時間有關，不會因為有沒有播過而變動。`created_at` 缺漏或格式壞掉的排到最後，不會擠掉真的有時間的簡報。
- [x] **順手修掉排序選單在這個檢視裡失效**：分組時原本寫死 `compareByLastPlayedAtDesc`，使用者在上方選任何排序都沒有反應。改為套用 `sortItems`（既有的 `getDefaultSortModeForCategory('__recent__')` 已是 `created_desc`，預設行為不變）。
- [x] **標籤正名並顯示筆數**：`home.recentCategory` 由「最近的簡報／Recent slides」改為「最近生成的簡報／Recently created」，下拉選項比照其他類別加上（N）讓 50 這個上限看得見。卡片右上角的綠點（`isRecentlyPlayed`／`home.recentlyPlayedBadge`）語意是「最近播放過」，與本檢視無關，維持原狀。
- 驗證：前端 `tsc` 全綠、新增 5 組測試（排序、50 筆上限、未播放過的新簡報仍入列、時間缺漏排最後、不變動輸入陣列）、前端全套 898/898、`vite build` 通過。**已 merge 回 master 與 `worktree/demo16`**（兩次合併皆無衝突，demo16 上另跑 `tsc` 與該測試檔 11/11 確認）。

## 每份簡報可獨立設定產生語言（使用者要求，2026-08-09）★ 使用者要求功能，不計入計數

使用者要求：讓每一個簡報的語言可獨立設定，建立時預設為當下的系統語言、使用者可在產生前更改，並在每一個上傳畫面加上語言設定選項。

- [x] **已完成**（`feat/per-deck-content-language`）：`pdfs` 新增 `content_language` 欄位（NULL＝沿用帳號設定，1350 份既有簡報全部落在此，行為不變）。四個建立入口（PDF／YouTube／貼上文字或大綱／空白簡報）與 `POST /prompt-text` 都在建立當下寫入語言，`POST /:id/start` 以 `COALESCE(?, content_language)` 允許產生前最後一次改動，複製簡報沿用原簡報語言而非當下設定。
  - **不逐層傳參數**：讀產生語言的地方散落在整條管線（generateScript／generateTitle／generateDescription／圖片提示／TTS），逐一改簽章要動幾十個函式。改為比照 `accountContext` 疊一層 AsyncLocalStorage 覆蓋值（`services/contentLanguageContext.ts`），由 `getRuntimeAiSettings()` 讀取；pipeline／regenerate／add-pages 三個背景工作進入點與「路徑帶簡報 id」的 onRequest hook 各自在起點進入該簡報的語言情境，既有呼叫端一行都不用改。
  - **`getAccountContentLanguage()` 不吃覆蓋值**：設定頁要存回的那一份、以及詳情 API 的 `account_content_language`（UI 用來標示「沿用設定」會是哪一種），都不能因為「正在讀某份英文簡報」而跟著變。
  - **前端**：共用 `ContentLanguagePicker` 放在四個建立畫面，另加在 PromptModal——那是開始生成前的最後一關。
  - **驗證**：前後端 tsc、新增 7 組後端測試與 1 組 i18n 鍵測試、相關測試檔 124/124、後端全套 1678/1682（3 個失敗皆既有：2 個 `pages-api` 在 master 上單獨跑也同樣失敗，1 個為套件並行清理競爭）、前端 894/894，並在正式 DB 副本上實跑 migration 確認既有資料全部維持 NULL。

## MCP 增強：讓 coding agent 完全不用 webui 從零生成簡報（使用者要求，2026-08-08）★ 使用者要求功能，不計入計數

使用者要求：增強 MCP，讓 coding agent 可以自由新增／刪除頁面、設定大綱、重新生成頁面的圖片／逐字稿／語音、把頁面轉成 Jupyter notebook 並更新內容、設定頁面動畫，達成完全不開 webui 從零生成一份簡報。

規劃文件：[docs/mcp-agent-authoring-plan.md](docs/mcp-agent-authoring-plan.md)。**盤點結論：後端 API 幾乎全部已存在，缺的是 `mcp-server.ts` 沒有暴露**；唯一確定的後端缺口是 `render_type` 只有單向（一頁轉成 notebook 後無法轉回投影片）。已裁示的決策：**一動作一工具**（9 → 約 28 個）、**維持 `mcp-server.ts` 單檔零依賴**（不破壞 curl 抓單檔的部署方式）、**分 4 期 4 個分支**。

- [x] **Phase 1 — 頁面 CRUD 與從零建簡報**（`feat/mcp-page-crud`，已 merge 回 master 與 `worktree/demo16`）：`create_blank_deck`／`add_page`／`delete_page`／`move_page`／`add_pages_from_outline`（202 非同步）＋`get_add_pages_status`／`cancel_add_pages`／`get_deck_outline`／`set_deck_title`。工具數 9 → 18。
  - **一行後端程式都沒動**——九個工具全部是既有端點的包裝，權限也沒有任何繞過（token 仍解析成帳號，`delete_page` 真的走 `canDestructivelyEditPdf`）。
  - **頁碼位移**：三個會重排頁碼的工具都明講哪一段移到哪裡（「原本的第 2～3 頁……現在是第 1～2 頁」），沒有位移時就直說沒有，不誤報一個沒發生的重排。
  - **錯誤轉譯**（跨期共通工作的第一塊）：原本把 `409 {"error":{"code":"INVALID_STATE"}}` 原封丟給 agent，agent 讀不出下一步只會重送同一個呼叫；改為每個已知錯誤碼附一句點名該用哪個工具的提示。
  - **測試走真實 stdio**：`mcp-server.ts` 用 `fetch` 對外，`app.inject()`（其他路由測試的做法）根本碰不到它，所以測試改為真的 listen 一個 port、spawn MCP 子行程用 JSON-RPC 驅動。簡報以 token 建立而非匿名——匿名 deck 的 `owner_sub` 是 null，會讓每個權限 helper 短路成 true，那樣測等於沒測到權限。
  - 驗證：後端 `tsc` 全綠、`npm run build` 通過、新測試 11 組全過、後端全套 1636 項 1632 通過（3 項失敗已在 master 上重現，為既有 flaky）、stdio `tools/list` 冒煙測試確認 18 個工具都註冊。
- [x] **Phase 2 — 逐頁資產重生**（`feat/mcp-page-assets`，已 merge）：`get_page_prompt`／`set_page_prompt`／`get_page_text`／`regenerate_page_image`／`apply_image_candidate`／`replace_page_image`（multipart）／`save_page_image`／`rewrite_page_script`／`regenerate_page_audio`／`set_tts_settings`。工具數 18 → 28（比規劃多一個，原因見下）。
  - **規劃時的假設是錯的：`regenerate-image` 不會換掉圖片**。它只寫出一張「候選圖」（`NNN.candidate.<id>.jpg`），正式圖片原封不動，而後端**沒有**接受候選的端點。agent 又看不到圖，「產生了一張你看不見的候選圖」幾乎不是可行動的狀態，所以工具預設直接套用（下載候選→經 `replace-image` 上傳）；`apply: false` 保留兩段式流程供先看再決定，並新增 `apply_image_candidate`。
  - **加上 timeout**（這個檔案原本完全沒有）：生成類 5 分鐘、其餘 30 秒。逾時訊息要 agent 先用讀取工具確認——後端通常還在跑，盲目重試等於把模型費用付兩次。
  - **只改設定的工具要講出它「沒做」什麼**：`set_page_prompt` 不會重畫、`set_tts_settings` 不會重配音、`rewrite_page_script` 不會存檔。這三件事混淆起來，agent 是無聲地弄錯的。
  - 驗證：`tsc` 全綠、新測試 11 組全過（含用顏色實證候選圖套用真的換掉了頁面自己的圖片檔，而非只是 API 吐回來的內容）、stdio 冒煙確認 28 個工具。需要模型供應商的三條成功路徑（重畫圖／改寫稿／合成語音）測試環境無 API key，未涵蓋。
- [x] **Phase 3 — Jupyter Notebook**（`feat/mcp-notebook`，已 merge）：`get_page_notebook`／`set_page_notebook`／`edit_notebook_cells`／`generate_page_notebook`／`convert_page_to_slide`。工具數 28 → 33。**全案唯一真正新增的後端程式碼**：`POST /api/pdfs/:id/pages/:n/convert-to-slide`。
  - 反向端點保留 `.ipynb`、只清 `notebook_path`，所以來回轉換不會毀掉 notebook 內容；恢復的 render type 取自該頁的動畫 spec 而非寫死 `static-image`——寫死會讓動畫被無聲地拔掉，spec 檔卻還留在磁碟上。
  - `edit_notebook_cells` 存在的理由：為了改一個 cell 而重送整份 nbformat，既耗 token 又多一次弄丟 passthrough 欄位的機會。被取代的 cell 會清掉 outputs——內容換了，舊的執行結果就不再對應。
  - **順手修掉一個 Phase 1 留下的真 bug**：沒有 body 的 POST 仍宣告 `Content-Type: application/json`，Fastify 會在進入路由前就以 `FST_ERR_CTP_EMPTY_JSON_BODY` 回 400。Phase 1 的 `cancel_add_pages` 是同樣的形狀、同樣壞掉，但 Phase 1 只測了有 body 的路徑所以沒抓到。已補測試釘住。
  - 驗證：`tsc` 全綠、新測試 12 組全過（含 notebook 內容在來回轉換後仍在、動畫頁轉回來恢復成 `gsap-image`、語音總長的排除與恢復）、stdio 冒煙確認 33 個工具。
- [x] **Phase 4 — 動畫**（`feat/mcp-animation`，已 merge）：`describe_animation_spec`（純本地）／`get_page_animation`／`set_page_animation`／`add_animation_effect`／`generate_animation_script`（SSE）。工具數 33 → 38。
  - **spec 細節刻意不進工具描述**：18 種效果型別、數十個選填欄位，全部展開會讓這一個工具的描述比其他所有工具加起來還耗 context，而且每次對話都要付。改成骨架在 schema、細節由 `describe_animation_spec` 按效果型別查，agent 只為它真正用到的那一種付費。
  - **`add_animation_effect` 會順手把該頁動畫設為啟用並講明**：往 `enabled: false` 的 spec 加效果，畫面上完全看不出差別、也沒有錯誤，agent 只會以為動畫已經生效。effect 的 `id` 也由工具產生——id 只需在同一份 spec 內唯一，要求 agent 自己想一個只是把工具能可靠做到的事推出去，而撞號會無聲地覆蓋掉另一個效果。
  - **測試釘住零依賴造成的脫節風險**：本檔不能 import 後端的 `ANIMATION_EFFECT_TYPES`／`ANIMATION_EASES`，只能自帶一份；後端多一種效果而這份沒跟上時，不會壞掉，只是那個型別對 agent 而言等於不存在。測試直接讀後端常數，逐一檢查工具說明有沒有提到。
  - 驗證：`tsc` 全綠、`npm run build` 通過、新測試 14 組全過、後端全套 1675 項 1672 通過（2 項為已在 master 上重現確認的既有 flaky）、stdio 冒煙確認 38 個工具。`generate_animation_script` 需模型供應商，未涵蓋。
- [x] **跨期共通**：錯誤轉譯（Phase 1）、timeout（Phase 2）、每期同步 `docs/mcp-guide.md`（工具表 9→38、四個範例流程、頁碼位移與同步長工作的警語）、每期 `tsc`＋測試＋stdio `tools/list` 冒煙測試。

## follower 翻頁後投票框仍留在畫面上（使用者回報＋截圖，2026-08-07）★ 使用者回報 bug，不計入計數

使用者回報（截圖）：follower 在跳到下一頁後，投票頁還是存在。

- [x] **根因：停止抓取時沒有清資料**。投票清單的抓取 effect 在 `!shouldFetchPolls` 時**直接 return，完全不動 `pagePolls`**。於是 follower 上這一串動作會留下殘影：master 開投票（follower 開始抓）→ master 結束投票並翻頁 → `syncRealtimePollStarted` 轉為 false、抓取停止，但清單保留最後一次的結果 → **上一頁的投票框浮在新的投影片上**。
- [x] **清兩次，因為有兩條路會變成殘影**：
  1. **換頁**：直接清掉上一頁的投票——它們不可能還相關，需要的話下一輪抓取會立刻補上。
  2. **master 結束投票但沒翻頁**：follower 立即清空，不必等換頁。這時**後端的 poll 仍是 `is_active`**，所以光看資料分辨不出投票已經結束，只能看 master 的旗標。
- 驗證：前後端 `tsc` 全綠；前端 893/893；E2E 45 通過。分支 `fix/follower-poll-persists-after-page-change`，已 merge 回 master 與 `worktree/demo16`。**實機需以 follower 端驗證。**

## follower 仍有兩個投票框：右上小面板與置中對話框重疊（使用者回報＋截圖，2026-08-07）★ 使用者回報 bug，不計入計數

使用者回報（截圖）：還是有二個框。

- [x] **這一對與上一輪修的不是同一組**（上一輪是動畫 overlay）。截圖顯示的是：**右上角的投票面板**（題目＋票數長條）疊在**置中的 REALTIME POLL 對話框**之上，同一個題目出現兩次。
- [x] **兩者各自獨立出現**：follower 只要有進行中的投票就會**自動展開**右上面板（設計上是好意——讓聽眾直接落在投票畫面，不用自己找 🗳 按鈕）；而 master 用動畫推播投票時，置中對話框也會出現。兩個都是完整的投票介面。
- [x] **修法**：置中對話框在時收合右上面板，且**即使手動按 🗳 也不渲染**。不會少看到東西——置中對話框在「顯示結果」開啟後本來就有每個選項的票數、百分比與總票數。自動展開的邏輯**保留給沒有推播對話框的情況**（老師只是建立投票、沒用動畫），follower 仍會直接落在投票畫面。
- 驗證：前後端 `tsc` 全綠；前端 893/893；E2E 45 通過。分支 `fix/poll-results-and-question-overlap`，已 merge 回 master 與 `worktree/demo16`。**實機需以 follower 端驗證。**

## follower 上出現兩個投票對話框（使用者回報，2026-08-07）★ 使用者回報 bug，不計入計數

使用者回報：在 follower 上出現二個投票畫面的對話框。

- [x] **兩個框來自不同地方**：`realtime-poll` **動畫效果本身**會在投影片上畫一個 overlay——它的文字**就是題目**，作用是「即將投票」的預告；接著投票對話框又把同一個問題渲染一次。
- [x] **為什麼特別在 follower 顯眼**：暫停點正好是 overlay **淡入剛完成**的那一刻，退場動畫還沒開始跑，於是它就停在畫面上，對話框再疊上來。
- [x] **修法**：`SlideRenderer` 新增 `pollUiActive`，投票對話框開啟時就不渲染這一種 overlay——預告的東西已經到了，預告自然該退場。三個 `SlideRenderer` 呼叫處（全螢幕兩處、投影片面板一處）都傳入。
- [x] **測試**：釘住 `realtime-poll` 確實屬於 `OVERLAY_EFFECT_TYPES`——哪天它被改成非 overlay 型別，那個過濾會安靜地失效，症狀正是 follower 端又冒出兩個框。
- 驗證：前後端 `tsc` 全綠；前端 893/893（新增 1 組）；E2E 45 通過。分支 `fix/follower-duplicate-poll-dialog`，已 merge 回 master 與 `worktree/demo16`。**實機需以 master／follower 兩端驗證。**

## 「顯示結果」按下後馬上被關閉（使用者回報，2026-08-07）★ 使用者回報 bug，不計入計數

使用者回報：顯示結果按鍵按下後，會馬上被關閉。應該是同步造成的結果——**這個判斷是對的**。

- [x] **根因**：同步輪詢**無條件**把伺服器的 `quiz_show_answers`／`realtime_poll_started`／`active_quiz_id` 寫回本地。但 master **正是這些值的來源**：按下按鈕先改本地 state，要等下一次 heartbeat 才送上伺服器；在那段往返之間回來的輪詢帶的是**舊值**，直接蓋掉剛才那一按——畫面上就是按鈕自己彈回去。
- [x] **修法**：master 不從輪詢套用這三個欄位（`state.role !== 'master'` 才套用）。follower 照舊跟隨，那本來就是這條通道的用途。加入同步時的 join 回應仍會帶入初始值，所以中途加入既有場次的行為不變。
- [x] **測試涵蓋的是廣播那一半，不是競態**：新增 E2E——master 送出旗標，**換一個帳號**以 follower 身分讀回來。用同一帳號的第二個 `client_id` 沒有用：擁有者不論帶什麼 client_id 都會被判成 master，讀到的等於自己的狀態，證明不了任何事。
- [x] **競態本身測不到**：那是「本地 setState」與「網路往返」之間的時序，需要兩台真實裝置才觀察得到。這點在 commit 與此處都明講，不假裝測試涵蓋了它。
- 驗證：前後端 `tsc` 全綠；前端 892/892；後端 1624 項 1620 通過（既有 flaky）；E2E 45 通過（新增 1 條）。分支 `fix/poll-show-results-toggle`，已 merge 回 master 與 `worktree/demo16`。**實機需以兩台裝置驗證。**

## 動畫叫出來的投票無法結束（使用者回報，2026-08-07）★ 使用者回報 bug，不計入計數

使用者回報：動畫叫出來的投票無法顯示結束。

- [x] **條件不一致，投票被叫出來卻沒有結束的入口**：
  | | 條件 |
  |---|---|
  | realtime-poll **觸發** | `!syncEnabled \|\| syncRole === 'master'`（**含單機播放**） |
  | 全螢幕投票面板**渲染** | `syncEnabled && syncRole === 'master'`（**單機不渲染**） |

  於是沒開同步的單機播放被動畫叫出投票後，播放停住、面板卻不存在，只剩重新整理一途。面板條件改為與「誰有權控制投票」一致（`!syncEnabled || syncRole === 'master'`）——那本來就是它想問的問題。`P` 快捷鍵有同樣的不一致，一併修正。
- [x] **不在全螢幕時根本沒有面板**：「結束投票」只在側欄的課堂互動分頁裡。播放既然已經被停住，就不該再讓老師自己去找——新增 `OPEN_CLASSROOM_INTERACT_EVENT`，觸發時若不在全螢幕就請側欄切到該分頁。沿用既有的跨元件事件機制（品質面板、AI 導師都是這樣做的，因為 `notebookTab` 是側欄的內部 state）。
- [x] **測試**：釘住「事件指向的分頁確實存在」——分頁 id 改名而事件沒跟著改的話，監聽端會安靜地切到不存在的分頁，症狀正好就是這次回報的「找不到怎麼結束投票」。
- 驗證：前後端 `tsc` 全綠；前端 892/892（新增 1 組）；E2E 44 通過。分支 `fix/animation-poll-stop-button`，已 merge 回 master 與 `worktree/demo16`。**實機問答流程待真實使用驗證。**

## 最後一句上的即時問答不會出現（切頁先執行）（使用者回報，2026-08-07）★ 使用者回報 bug，不計入計數

使用者回報：當動畫是在最後一句時，跳下一頁的動作比開始問答更先被執行，所以問答不會出現。

- [x] **擋在問答前面的有兩道，不是一道**：
  - **暫停偵測整段沒跑**：偵測器開頭有 `if (!isPlaying) return`，而 `handleEnded` 在啟動動畫延長**之前**就 `setIsPlaying(false)`。於是「語音結束之後」那一段——正好是最後一句問答所在之處——從來沒有被檢查過。改為 `!isPlaying && !isExtendingAnimation` 才 return。
  - **切頁與偵測在同一個 tick 競爭，切頁必勝**：延長計時器抵達終點時**同步**呼叫 `runPageEndedAdvance()`，而暫停偵測要等下一次 render 的 effect。改為終點時先問一句「還有沒有未觸發的暫停效果」，有的話就停下計時器但**不切頁**（`isExtendingAnimation` 維持 true），讓剛才那次 `setCurrentTime` 觸發的 render 把問答叫出來。
- [x] **恢復路徑要長出第三種情況**：「結束投票」原本只重播 `<audio>`，但問答若發生在延長期間，語音早就播完了，`play()` 什麼也不會發生、頁面停在原地。改為接回延長，從目前時間跑完剩下的動畫再照常切頁。另外，暫停發生在延長期間時**必須停掉那個計時器**，否則問答才剛跳出來、計時器就跑到底把頁面翻掉。
- [x] **順帶重構**：延長邏輯抽成 `startAnimationExtension`，因為 `handleEnded` 與問答恢復路徑都要用。
- [x] **測試**：核心修復在元件內不易單測，改為釘住讓整個機制成立的**前提**——最後一句問答的暫停點必須落在動畫時間軸終點之內（否則計時器會先跑完並切頁），以及「用延長終點當偵測上界仍抓得到它、且已消費過就不再重複回報」。
- 驗證：前後端 `tsc` 全綠；前端 891/891（新增 2 組）；後端 1624 項 1621 通過（2 個為既有 flaky）；E2E 44 通過。分支 `fix/poll-on-last-sentence`，已 merge 回 master 與 `worktree/demo16`。**實機問答流程待真實使用驗證**——這次的修正涉及計時器與 render 的時序，正是自動化測試最難覆蓋、也最需要真人跑一次的部分。

## 即時問答動畫不在指定時間暫停（使用者回報，2026-08-07）★ 使用者回報 bug，不計入計數

使用者回報：使用即時問答動畫，似乎不會在指定的時間停下來進行問答直到投票結束。

- [x] **根因：它有暫停，只是晚了一整句**。`pausePlaybackTriggerSeconds` 刻意會等「效果所在的那一句講完」才暫停（避免講到一半凍結畫面），但比對條件寫成 `effect.start >= s.start`——於是**剛好落在句子邊界**的效果被算成「在下一句之中」，連下一句也一起等完。實測：0–3／3–7 的時間軸上，設在 3 秒的問答**實際 7 秒才停**。
- [x] **修法**：改用 `>` 比對，把等待限縮在「真的落在句子內部」的效果。邊界代表前一句剛講完，本來就沒有東西要打斷。落在句子中間的效果**仍然會等那一句講完**——那是原本就刻意的行為，另外補了一條測試釘住，免得之後有人順手「簡化」掉。
- [x] **與上一輪的新功能正面相撞**：「逐字稿句子結束時」錨點解析出來的時間**必然**落在句子邊界上，所以用那個錨點設的問答**一定**會晚一整句才暫停。兩個功能單獨看都對，湊在一起才顯現。
- [x] **順帶修無語音頁的恢復路徑**：那種頁面由計時器而非 `<audio>` 驅動，問答暫停時會停掉計時器，但「結束投票」只呼叫了 `audio.play()`——沒有 src 時它什麼也不做，於是投票結束後畫面**停在原地不動**。改為依是否真有音訊來源分流。
- [x] **沒有一併改的事**（避免擅自改變既有行為）：用「依秒數」把問答設在**句子中間**時，仍會等該句講完才暫停。那是既有的刻意設計，也不在這次回報的範圍內；若希望「依秒數就是精確在那一秒停」，這是產品決定，需另行裁示。
- 驗證：前後端 `tsc` 全綠；前端 889/889（新增 5 組，含「落在句中仍等整句」的對照組與 `getDuePausePlaybackEffect` 的觸發時機）；後端 1624 項 1619 通過（失敗均為既有 flaky）；E2E 44 通過。分支 `fix/quiz-animation-pause`，已 merge 回 master 與 `worktree/demo16`。**實機問答流程待真實使用驗證。**

## 動畫起始時間可錨在「逐字稿句子結束時」（使用者要求，2026-08-07）★ 使用者要求，不計入計數

使用者要求：起始時間把「依逐字稿句子」分成二項——一個是逐字稿句子開始時（和原來功能相同），一個是逐字稿句子結束時，在逐字稿播完後，先完成動畫再停止或進入下一頁。

- [x] **做成 `startTrigger.anchor` 而不是新的 trigger 類型**：既有 spec 一律維持原意。**刻意不給 `.default('start')`**——那會把 `anchor` 填進每一個既有效果，讓「這份 spec 有沒有被改過」變得看不出來，也讓 AI 產生的 spec 平白多一個沒人選過的欄位。省略即為「句子開始時」。
- [x] **「先完成動畫再停止或進入下一頁」不需要新程式碼**：錨在最後一句句尾的效果，解析後的 start 會**超過語音長度**，而 `PlayPage` 的 `handleEnded` 早就有「動畫比語音長就延長本頁、播完才切頁」的機制（`animationDurationSecondsRef`）。用測試釘住讓它成立的性質（6 秒語音＋句尾錨點＋1 秒動畫 = 7 秒時間軸），因為這是承重的一環且很容易默默壞掉。
- [x] **`exitDuration` 的自動延長對句尾錨點不適用**：那個機制存在的理由是「別讓效果在旁白講到一半消失」；錨在句尾時後面已經沒有旁白要蓋過，硬套只會把作者設定的退場時間無故拉長。有對照組測試（同一句 20 秒：錨句首會延長到 19，錨句尾維持作者設的 2）。
- [x] **UI**：下拉從兩項變三項（依秒數／逐字稿句子開始時／逐字稿句子結束時）。兩種逐字稿模式之間切換時**保留已選的句子與提前秒數**，只換錨點——重設回第 1 句的話，改個錨點就得重挑句子。選「句子結束時」會多顯示一行說明播放行為。提前秒數對句尾錨點是「從句尾往前算」。i18n 新增 3 鍵（zh-TW／en）。
- [x] **存取往返**：後端 schema 加 `anchor` 並補 4 組測試（含 `parseStoredAnimationSpec` 的往返）——這一段最容易默默壞掉：作者設定完看起來正常，重新整理後靜靜變回「句子開始時」。另補 1 條 E2E 走真實的 PUT／GET。
- 驗證：前後端 `tsc` 全綠；前端 884/884（新增 5 組）；後端 1624 項 1620 通過（3 個為既有 flaky）；E2E 44 通過（新增 1 條）。分支 `feat/animation-start-at-sentence-end`，已 merge 回 master 與 `worktree/demo16`。**實機播放體驗待真實使用驗證。**

## 下拉選單 z-index：面板改用 portal＋demo16 同步（使用者回報，2026-08-05）★ 使用者回報 bug，不計入計數

使用者回報（截圖）：下拉選單的 z-index 有問題（選單中間幾項被下方篩選列的輸入框蓋住）。另要求：worktree/demo16 同步到 master。

- [x] **根因與對話框同一家族**：header 的 `backdrop-blur` 建立 stacking context，面板的 `z-50` **只在 header 內部排名**，文件中稍後繪製的內容一律蓋在上面——把數字調大沒有用。面板改用 `createPortal` 掛到 `document.body`。
- [x] **portal 之後要自己算座標**：不再能用 `absolute` 相對觸發按鈕排版。新增純函式 [menuPosition.ts](frontend/src/components/menuPosition.ts)（9 組測試）——預設開在下方、空間不足時往上翻、水平夾回視窗內（靠右對齊的選單放在版面右緣時很容易算出超出視窗的 left）。**夾的順序不能反**：先夾上界再夾下界，否則面板比視窗寬時會得到負的 left（有測試釘住）。
- [x] **搬出原本的 DOM 位置後壞掉的兩件事**（都值得記下來）：(1) 點外面關閉是用 `containerRef.contains` 判斷，而面板已不是它的子孫——**點選單項目會先被當成點到外面而關掉**；(2) 焦點在面板量測完成前就移動，那時它還是 `visibility:hidden`、聚焦不了，**用鍵盤開啟時第一項不會拿到焦點**。
- [x] **守門測試的誠實記錄**：命中測試（`elementFromPoint` 逐項檢查）在 1440／900／620px 三種寬度下**都無法重現**原本的遮蔽——幾何是否重疊隨視窗寬度而變。因此改為**同時斷言面板的 parentElement 是 `document.body`**，直接釘住修法本身而不是某個剛好會顯現的視窗尺寸；已驗證還原改動後這條會紅。
- [x] **worktree/demo16 同步**：落後 27 個 commit，已 `git merge master`（無衝突）。該 worktree 有一個**未提交的本地修改**（`start.sh` 開頭加 `cd` 到自己的目錄），先確認 master 這 27 個 commit 都沒動過 `start.sh` 才合併，合併後該修改仍在。同步後於 demo16 實跑 `tsc`（綠）與前端測試 876/876。
- 驗證：前後端 `tsc` 全綠；前端 876/876（新增 9 組定位測試）；E2E 43 通過（新增 1 條）。分支 `fix/menu-z-index`，已 merge 回 master 與 `worktree/demo16`。

## 上傳兩個按鍵合併為單一下拉、對話框改用 portal（使用者要求，2026-08-05）★ 使用者要求，不計入計數

使用者要求：(1) 將二個按鍵合併起來，都是下拉選單；(2)（截圖）對話框位置不對，要往下移一些。

- [x] **split button 合併為一顆下拉**：四種來源全都進選單之後，主按鈕的「預設動作」就只是**選單第一項的複製品**——兩個按鍵、兩種點擊結果，卻通往同一組選擇。合併後「要建立簡報」與「用什麼素材建立」變成先後兩步，而不是要先看懂那兩半的差別。順帶讓 `Menu` 支援 `disabled`（上傳中應該整顆打不開，而不是打開後每項都是灰的）。
- [x] **對話框的根因不是位置**：使用者回報「位置不對、要往下移」，但實際上是 **`position: fixed` 的定位基準被祖先偷換了**——首頁 header 有 `backdrop-blur`，而 `backdrop-filter` 會建立 containing block，於是 `fixed inset-0` 相對於那個**只有約 70px 高的 header**：遮罩只蓋住頂端一條，對話框本身也被裁成一條。截圖佐證：背景的「首次流程導引」完全沒有被暗化。改用 **`createPortal` 掛到 `document.body`** 才真正脫離該祖先；把它往下移只會讓被裁掉的位置換一個地方而已。
- [x] **順帶處理內容過高的情況**：遮罩改為 `items-start`＋可捲動。垂直置中時只要內容比視窗高（矮視窗、瀏覽器縮放），溢出部分會平均往上下跑而把標題推出視窗，外層不能捲就救不回來。以 1280×600 的矮視窗截圖驗證修復。
- 驗證：前後端 `tsc` 全綠；前端 867/867；後端 1613 項 1609 通過（3 個為既有 flaky）；E2E 42 通過（新增 1 條：矮視窗下對話框上緣不得為負、標題必須在視野內）。分支 `feat/upload-menu-merge`，已 merge 回 master。

## 上傳 PDF 改為對話框、主按鈕改「上傳」、統計跟隨篩選（使用者要求，2026-08-05）★ 使用者要求，不計入計數

使用者三項要求：(1) 上傳 PDF 改成直接跳一個對話框，把展開的內容放在裡面；(2) 把它改成「上傳」，並把 PDF 的也放到選單中；(3)（截圖）下面的統計數字要根據 filter 出來的文件重新計算。

- [x] **上傳設定改為對話框** [UploadPdfDialog.tsx](frontend/src/components/UploadPdfDialog.tsx)：原本是按鈕下方展開的一小條，**順序是反的**——點「簡報逐頁處理」會**立刻**開啟檔案選擇器，所以「主持模式」必須在點下去之前就先設好，而它就擺在旁邊、看起來像是之後才要決定的東西。改成兩項都先選、最後才挑檔案。對話框也**終於有空間解釋**兩種匯入模式的差別（原本是兩顆光禿禿的按鈕，而它們決定的是 pipeline 要不要幫你重新分頁）。沿用既有的 `useOverlayDismiss`（Esc／點背景關閉）。i18n 新增 7 鍵。
- [x] **主按鈕改為「上傳」，PDF 也列進選單**：按鈕行為不變（仍是預設動作＝開 PDF 對話框），但選單現在顯示**完整四種來源**，不必讓使用者自己推論「預設的那個是不是也算一種」。i18n 新增 2 鍵。
- [x] **統計跟著篩選重算**：`summarizeHomeStats(items)` → `summarizeHomeStats(filteredItems)`。篩到只剩一份卻仍顯示「共 108 份簡報 · 956 頁」，那個數字對當下畫面沒有意義，還會讓人以為篩選沒生效。順帶把統計列裡的「共 N 份簡報」拿掉——改為跟隨篩選後，它與上一行的「顯示 X / Y 份簡報」講的是同一個數字。
- [x] **一條測試的教訓**：統計測試第一版寫死總頁數（3 頁），**單獨跑通過、完整套件失敗**（18 頁）——同一個 worker 的前面測試會在這個帳號留下簡報。改為斷言**連動關係本身**（記下當下的值 → 篩選後應為那一份的頁數 → 清掉後回到原值），不依賴總量。
- 驗證：前後端 `tsc` 全綠；前端 867/867；後端 1613 項 1609 通過（3 個為既有 flaky）；E2E 41 通過（新增 2 條：上傳對話框的設定與 Esc 關閉、統計跟隨篩選）。分支 `feat/upload-pdf-dialog`，已 merge 回 master。

## 首頁功能表區改造 B3＋B4：建立 split button 與選取操作列（使用者要求，2026-08-05）★ 使用者要求，不計入計數

使用者要求：請完成（[docs/home-toolbar-redesign.md](docs/home-toolbar-redesign.md) 的 B3＋B4）。

- [x] **B3 建立入口收斂成一顆 split button**：上傳 PDF 維持一鍵可達（primary），貼上 TXT／空白簡報／YouTube 匯入收進下拉。理由是它們**從來就不是四個決定**，而是「要用什麼素材建立簡報」的四個答案；平鋪的代價是手機上多佔一列、而且「YouTube 匯入」用了整頁唯一的淺綠色，看起來像另一種東西。順帶把 PDF 模式選擇器移出 split button 容器（原本夾在主按鈕與 ▾ 之間會把它拆開）。
- [x] **B4 篩選區壓成單列**：三個直式 `label+select` 改為單列，label 保留為 `sr-only`（欄位本身已看得出是什麼）。手機上該區從**獨佔近一屏縮到兩列，第一張卡片進入首屏**。
- [x] **B4 批次操作改為 contextual bar**：抽成 [HomeSelectionBar](frontend/src/components/HomeSelectionBar.tsx)，sticky 貼在清單上緣、**只在有選取時出現**。原本掛在篩選卡片底部——也就是**離被選取的卡片最遠**的位置：往下捲勾選、往上捲找操作、再捲回去確認。帶 `role="toolbar"`＋`aria-label`＋`aria-live`，輔助技術會知道進入了選取模式；刪除放最後並用警示色（該列唯一不可復原的動作）。i18n 新增 6 鍵（zh-TW／en）。
- [x] **一條既有 E2E 如預期地紅了**：「從首頁建立空白簡報」原本點的是頂部列按鈕，而該按鈕現在在下拉裡。這是**刻意的改變**，已由「從建立下拉可以做出一份空白簡報」取代——規劃裡「改版後若紅了，值得檢查而不是直接改測試」在這裡確實派上用場。另有一次測試修正也是真的：`getByRole('button', {name:'刪除'})` 抓到 4 個（卡片上也有），改為在 `role="toolbar"` 範圍內找，順帶讓那一列在輔助技術裡成為具名群組。
- [x] **新增 4 條驗收測試**：三種次要來源不再平鋪在頂部列、從下拉能做出空白簡報、**primary 樣式在頁面上只有 1 個**（改造前這一區有 5 種樣式並存）、選取後操作列出現且取消後消失。
- 驗證：前後端 `tsc` 全綠；前端 867/867；後端 1613 項 1609 通過（3 個為既有 flaky：share 可見性、sync follower、regenerate images）；E2E 39 通過（新增 4、移除 1 條被取代的）。分支 `feat/home-toolbar-b3-b4`，已 merge 回 master。至此 [docs/home-toolbar-redesign.md](docs/home-toolbar-redesign.md) 的 B1–B4 全部完成。

## 首頁功能表區改造 B1＋B2：Menu 元件與帳號選單（使用者要求，2026-08-05）★ 使用者要求，不計入計數

使用者要求：（依上一輪規劃）請開始。實作 [docs/home-toolbar-redesign.md](docs/home-toolbar-redesign.md) 的 B1＋B2。

- [x] **B1 可重用的 [Menu](frontend/src/components/Menu.tsx)**：全庫原本**沒有**選單元件——這正是每個「一堆按鈕」的地方都只能平鋪、而這一列一路長到折行的原因。鍵盤巡覽邏輯抽成純函式 [menuNavigation.ts](frontend/src/components/menuNavigation.ts)（15 組測試）。**無障礙一開始就做進去**（`role="menu"`／`aria-expanded`／方向鍵／Esc 還焦點給觸發按鈕），不留給之後補：全庫 320 個檔案只有 174 個 `aria-*`，事後補的成本高得多。
- [x] **抽純函式立刻有回報**：測試抓到 `ArrowUp` 在「尚未選定任何項目」（index 為 -1）時會落到**倒數第二項**而不是最後一項（`(-1-1+3)%3 = 1`）。這種 off-by-one 在畫面上只是「跳錯一格」，肉眼幾乎不可能發現，也不會有人回報。
- [x] **B2 帳號選單**：設定／匯入 ZIP／匯出全部 ZIP／登出收進 👤▾。實測**頂部列從兩列變一列**（header 約 120px → 70px），原本折行的四顆按鈕全部單行；手機上「上傳 PDF」從三行變一行、「YouTube 匯入」文字不再溢出邊界。登出項目現在直接顯示是哪個帳號（原本只能塞在按鈕 title 裡，滑鼠停留才看得到）。i18n 新增 3 鍵（zh-TW／en）。
- [x] **E2E 守門有先驗證過會紅**：「頂部列的按鈕不會折行」在改造前跑會失敗並**指名那四顆**（`登出 (58px > 38px)`…）。這條刻意等 `header button` 而不是新的選單按鈕——綁在特定按鈕上的話，改版後它會因為「找不到元素」而紅，看起來像抓到問題，其實根本沒量到折行。另補手機版「按鈕文字不溢出邊界」（與「頁面有無橫向捲動」是兩回事，後者當時是通過的，只量頁面寬度會漏掉這種破版）。
- [x] **還沒做的**：建立入口（上傳 PDF／貼上 TXT／空白簡報／YouTube 匯入）在手機上仍佔兩列——那是 **B3** split button 的工作；B4 的 toolbar＋contextual bar 也尚未動。
- 驗證：前後端 `tsc` 全綠；前端 867/867（新增 15 組）；後端 1613 項 1608 通過（失敗為既有 flaky：share 可見性、sync follower，master 相同）；E2E 40 條 36 通過（新增 5 條：4 條帳號選單含純鍵盤操作、1 條手機文字溢出），其餘為預設 skip 的探索用 spec。分支 `feat/home-account-menu`，已 merge 回 master。

## 首頁功能表區現代化規劃（使用者要求，2026-08-05）★ 使用者要求，不計入計數

使用者要求：用新的架構看一下首頁文件列表上方的按鍵區，規畫一個比較現代化的功能表區。

- [x] **先看實際畫面再談設計**：用上一輪建好的 E2E harness 新增 `_shots.spec.ts` 截圖（桌機／選取狀態／手機），而不是讀 HomePage.tsx 推測——版面問題只有在真的畫出來時才看得見。文件：[docs/home-toolbar-redesign.md](docs/home-toolbar-redesign.md)。
- [x] **截圖抓到的硬證據**：1440px 下「登出」「設定」「匯入 ZIP」「匯出全部 ZIP」**四顆都折成兩行**、「YouTube 匯入」被擠到第二列；手機上「上傳 PDF」壓成三行、「YouTube 匯入」**文字溢出按鈕邊界**。另有五種按鈕樣式並存（白框／深色實心／紫色實心／淺綠框／灰底 chip）＝沒有視覺層級；「匯出全部 ZIP」這種會打包整個帳號的動作與「上傳 PDF」同級；兩個搜尋入口（全域搜尋 vs 標題篩選）；批次操作 chips 出現在篩選卡片底部、離被選取的卡片很遠。
- [x] **提案為三層**：① App bar（品牌＋搜尋＋👤 帳號選單，設定／匯入 ZIP／匯出全部 ZIP／登出收進去）② Page toolbar（**一顆「＋ 建立」split button** ——上傳 PDF 為預設，貼上 TXT／空白簡報／YouTube 匯入進選單，因為它們是**一個決定的四個選項而不是四個決定**——加上類別、我的最愛、標題篩選、排序、視圖切換、⋯ 溢位）③ Contextual bar（選取時整條取代 toolbar，批次動作緊貼清單上緣）。三個原則：主要動作只有一個、罕用與破壞性收進選單（判準是誤觸的代價）、選取是一種模式。
- [x] **切成 4 批可獨立 merge**：B1 抽出可重用 `Menu`（沿用既有 `useOverlayDismiss`，一開始就帶 `role="menu"`／方向鍵／Esc——事後補無障礙成本高得多）→ B2 帳號選單（**折行問題到此就解決**）→ B3 建立 split button → B4 toolbar＋contextual bar。驗收條件全部寫成 harness 量得到的形式（不折行、手機不破字、primary 樣式只有 1 個、鍵盤可達、既有 35 條 E2E 保持全綠）。
- [x] **順帶修正 V2_PLAN 的一項推論**：`@mobile` 的橫向捲動測試是**通過**的，所以行動版的問題不是版面溢出，而是**每顆按鈕內部**被壓到無法閱讀。P0-2 原本從「PlayPage 只有 2 處響應式 class」推測會整個壞掉，論據需據此修正（已記入本文件，V2_PLAN 本身尚未改）。
- 驗證：純規劃文件＋一支截圖用 spec（預設 skip，需 `E2E_EXPLORE=1`），未改動任何產品程式碼。分支 `docs/home-toolbar-redesign`，已 merge 回 master。

## Playwright 介面測試 harness＋實測所有功能（使用者要求，2026-08-05）★ 使用者要求，不計入計數

使用者要求：規畫使用 Playwright 做更多的界面測試，讓 LLM 可以拿到後端的執行結果和前端的界面執行結果；然後自行測試所有功能。追加要求：由於需要登錄帳號，也請規畫如何自動登入以執行測試。

- [x] **規劃文件** [docs/e2e-testing-plan.md](docs/e2e-testing-plan.md)＋實作 [e2e/](e2e/)（[e2e/README.md](e2e/README.md) 是給後續寫測試的人看的）。目標刻意不只是「有 E2E」，而是**失敗時 LLM 只靠產出的檔案就能診斷**：每個測試產出 `timeline.md`，把前端動作、console、`/api` 往返與**後端自己的 log** 依同一個時鐘併成一條敘事。前端症狀（按鈕沒反應）與後端原因（zod 拒絕）並排，診斷才不會停在猜測。
- [x] **三個先決障礙**（不解就跑不動或不可信）：
  - **AI 呼叫**：`OPENAI_BASE_URL` 本來就可覆寫，故起一個 OpenAI 相容假伺服器接管 chat／images／audio／embeddings。回應**刻意做到真實**（ffmpeg 解得開的音檔、真的 PNG）——假到只是「看起來像」的話，測到的會是 harness 的 bug。chat 回**單一 superset 物件**而非逐路徑 mock：zod 非 strict 物件會忽略未知鍵，所以同一份回應同時滿足 `{script}`／`{title}`／`{pages}`／`{slides}`／出題形狀。**一開始用關鍵字路由，在輔導測試的提示詞上猜錯，症狀是後端重試兩次後回 500，看起來像產品壞了**——這正是不該讓假伺服器自作聰明的理由。
  - **自動登入**：session cookie 是 `base64url(JSON).HMAC(AUTH_SESSION_SECRET)`，harness 用測試專屬金鑰自己簽一張。**這不是繞過驗證**——後端無從區分它與真實登入，所以 `owner_sub`、每帳號設定隔離、權限判定全部照常運作；換個 `sub` 就得到老師／學生／路人三種身分，權限測試才寫得出來，不注入就是匿名。
  - **選擇器**：全庫 0 個 `data-testid` 且介面雙語。harness 鎖定 `zh-TW`，優先 `getByRole`；另附探索用 spec（盤點頁面元素、印 API 實際形狀），寫測試前跑一次比讀 3000 行 PlayPage 猜選擇器快得多。
- [x] **順手修掉的隔離漏洞**（探測 API 時發現）：E2E 會寫進**真實的 `accounts/`**，且後端載入 repo `.env` 而拿到開發者的真實 Gemini key。新增 `ACCOUNTS_DIR` 設定（預設維持原路徑，既有部署不受影響），harness 指向拋棄式目錄並覆寫所有外部憑證為假值；補 3 組後端測試釘住「位置一律由 `config.accountsDir` 推導」與 id 消毒。
- [x] **35 條測試全部通過**（存取控制／首頁／生成全流程／播放／投票／輔導測試／設定＋ `@mobile` project），約 20 秒。生成測試走完整 pipeline 到 `ready`，並斷言每頁真的取得到圖片與語音**位元組**（資料列說 ready 但檔案不在，是常見的半套失敗）。
- [x] **一個我自己的誤判，記下來免得重蹈**：探索時用 `/play/:id` 開頁面得到 404，一度判定為「分享連結與重新整理都會白畫面」的產品 bug 並動手改了 `server.ts`。實際上前端用的是 **HashRouter**，分享連結是 `/#/play/:id?share=...`，hash 根本不會送到伺服器——是我測試路徑寫錯。已還原該修改，並把 `appUrl()` 包成函式避免同樣的錯再犯。
- [x] **與預期相反的發現**：`@mobile` 的「不需要橫向捲動」**通過**了。V2_PLAN 依「PlayPage 只有 2 處響應式 class」預期它會紅——實測沒有溢出。行動版的問題可能在於資訊密度與觸控目標而非版面溢出，該節的論據需要據此修正。
- 驗證：前後端 `tsc` 全綠；後端完整套件 1610 項 1607 通過（2 個為既有 flaky，master 同樣失敗）；E2E 35/35。分支 `feat/e2e-playwright-harness`，已 merge 回 master。

## 2.0 版本重點改善方向規劃（使用者要求，2026-08-03）★ 使用者要求，不計入計數

使用者要求：重新檢討一次整個程式，規畫下一個版本（2.0）的重點改善方向，並寫成一個文件。

- [x] **文件**：新增 [docs/V2_PLAN.md](docs/V2_PLAN.md)，並掛進 README 的「文件導覽」。與既有 [FUTURE_ROADMAP.md](docs/FUTURE_ROADMAP.md) 分工明確——那份談「還可以做哪些功能」，這份談「要先解決哪些底層問題，功能才長得下去」。
- [x] **先確認健康的部分**：`tsc --noEmit` 前後端全綠；全庫僅 7 處 `any`（後端 5／前端 2）；後端 1610 項 23 秒跑完、前端 853 項全過；難邏輯抽純函式單測的習慣一致。**這些在 2.0 不要動**——結論是問題不在程式碼品質，而在規模累積出的結構性風險。
- [x] **實測出來的 12 項風險**：0 個 ErrorBoundary（上課中一個 render 例外＝白畫面）；`PlayPage.tsx` 3014 行只有 **2 處**響應式 class，而產品是發 QR code 讓學生用手機加入的；主 chunk **1.68 MB**、2420×2 個 i18n 鍵全部內嵌；`PlayPageContext` **419 個欄位**；Dockerfile runtime 跑 `npx tsx` **原始碼**而 build 出的 `dist/` 被複製進去卻沒用；`.github/workflows/` **只有 release，push／PR 不跑任何測試**；完整套件 5 項失敗但隔離全過（測試間全域狀態污染）；20 處 `setInterval` 輪詢、無 SSE；`storage/` 5.6 GB 無保留策略。
- [x] **排序依據**：先保住上課不中斷（P0 可靠性、行動版），再降低改動風險（P1 前端解構、部署與 CI、測試安全網），最後才談擴充（P2 後端邊界與 API 契約）。**CI 列為第一個要做的**——它是唯一一項會讓後面每一項都變便宜的工作。
- [x] **明確寫出不做的事**：不換框架、不追覆蓋率數字、不做微服務、不重寫播放頁（改為可隨時停下的逐步解構）。避免 2.0 變成把成本吃光的大重寫。
- [x] **可複查**：附錄記錄每個數字的量測指令與時間（2026-08-03，master `2ec2f60d`），讓後續可以重跑驗證而不是照單全收。
- 驗證：純文件變更，未動任何程式碼。撰寫過程中實跑 `npm run typecheck`（前後端皆綠）、後端完整套件 1610 項 1604 通過（5 個失敗即文中 R7，隔離重跑通過）、前端 853/853，文中數據皆為本次實測。分支 `docs/v2-plan`，已 merge 回 master。
- [x] **英文版**（使用者追加要求）：新增 [docs/V2_PLAN.en.md](docs/V2_PLAN.en.md)。**以英文重寫而非逐句直譯**——論點、排序與每一個實測數字原樣保留，但兩邊各自讀起來都像母語寫的。兩份互相連結，README 同時指向兩版。比對兩檔的數字清單確認無出入。分支 `docs/v2-plan-english`，已 merge 回 master。

## API key 對話框加上語言切換（使用者要求，2026-08-03）★ 使用者要求，不計入計數

使用者要求（截圖）：在「要現在設定 API key 嗎？」畫面加上一個 English 按鍵切換到英文畫面。

- [x] **為什麼放這裡**：這個對話框常常是新使用者看到的**第一個畫面**，而原本要換語言只能去設定頁——設定頁本身也是當前語言。切換鈕改放在對話框標題列右側。
- [x] **標籤刻意不翻譯**：按鈕顯示「要切過去的那個語言」且用該語言自己的寫法（`English`／`中文`）。翻譯它等於把出口也藏起來——看不懂目前介面語言的人正是靠這個標籤找到出口。新增純函式 `otherUiLanguage` 與 `UI_LANGUAGE_LABELS`（i18n.ts）。
- [x] **只切介面語言**：`storeLanguageSettings` 需要同時給 UI 與生成內容語言，這裡把 `contentLanguage` 原樣帶過——換介面語言不代表要改「簡報內容要用哪種語言生成」。切換後透過既有的 `makeslide:language-settings-changed` 事件即時重繪。
- 驗證：前端 `tsc`＋`vite build`；新增 2 組純函式測試；前端 853/853。後端未改動。實機操作體驗待真實使用驗證。分支 `feat/api-key-dialog-language-toggle`，已 merge 回 master 與 `worktree/demo16`。

## 課後輔導測試：已測驗過的主題依分數上色（使用者要求，2026-08-03）★ 使用者要求，不計入計數

使用者要求：已經測驗過的主題請依分數標上不同顏色。

- [x] **先解決歸因問題**：一輪練習可以同時選好幾個主題，所以 session 層級的主題清單**說不出某一題屬於哪個主題**。改為讓每題自己帶主題：出題時請模型從「可選主題」中原文照抄一個，後端以 `resolveQuestionTopic` 對回我們認得的主題；對不上就**不歸因**（回 null）。寧可少算一題，也不要讓模型自創的主題混進統計，變成一堆只有一題、又對不上 chips 的雜訊主題。
- [x] **沒選主題也累積得到成績**：未選主題（整份簡報）時，可選主題退回「整份簡報的主題清單」，所以那種練習一樣算得進主題統計。
- [x] **統計是個人的**：`GET /tutor-quiz/topics` 回傳每個主題的 `{topic, answered, correct}`，以 `client_id`／`sub` 限定為呼叫者自己的成績（有測試確認別人的作答不會算進來）。
- [x] **「沒練過」與「練過但全錯」是兩件事**：分成 `untested`／`weak`／`fair`／`strong` 四級（<50%／<80%／其餘）。兩者都塗紅色的話，使用者會以為自己考過而且考砸了；未測驗的主題不標百分比也不著色。
- [x] **前端**：chip 顯示正確率並依掌握程度著色（綠已掌握／黃普通／紅待加強），未選取時連邊框一起變色，選取時仍以 primary 樣式為主；有練習紀錄時才顯示配色說明。i18n 新增 3 鍵（zh-TW／en）。
- 驗證：前後端 `tsc`＋`vite build`；新增 3 組路由測試（各主題統計含未練過的回 0、對不上的主題不歸因、別人的作答不計入）、3 組純函式測試（歸因比對、提示詞列出可選主題並要求照抄）與 4 組前端測試（門檻與配色）；後端完整套件 1610 項 1607 通過（2 個為 master 既有失敗），前端 851/851。實機操作體驗待真實使用驗證。分支 `feat/tutor-quiz-topic-scores`，已 merge 回 master 與 `worktree/demo16`。

## 測驗答案幾乎都是 A：重排 AI 產生的選項（使用者回報，2026-08-03）★ 修 bug，不計入計數

使用者回報：測驗時答案太多是 A，請讓答案是隨機的。

- [x] **根因**：語言模型寫選擇題時，正確答案落在第一個選項的機率遠高於隨機——這是模型的系統性偏差，不是提示詞寫得不夠清楚；叫模型「隨機排列選項」並不可靠。所以改成**存檔前由我們自己重排**。
- [x] **共用純函式** [quizShuffle.ts](backend/src/services/quizShuffle.ts)：Fisher-Yates 重排選項，並把每個正解索引映射到新位置（支援複選）。亂數來源可注入，測試才能斷言「正解確實跟著移動」而不是碰運氣。索引超界或選項不足兩個時**原樣回傳**——那種資料本來就有問題，再動它只會變成「壞掉且對不起來」的題目。
- [x] **套用範圍**：課後輔導測試出題、單題草稿端點、AI 產生整份測驗。**不套用**在儲存與 AI 改題的路徑上——老師只是要求改個措辭時，選項順序跟著跳動會讓前後難以比對。
- [x] **一個會讓使用者選對卻被判錯的陷阱**：出題 API 回傳的 `options` 必須是重排後的順序。若回原順序而資料庫存的是重排後的正解索引，使用者選對了也會被判錯；已加路由測試釘住。
- [x] **既有測試的假設也一併修正**：原本的 tutor-quiz 測試寫死「正解是索引 0」，改為**用選項內容去找它現在在哪一格**（真實客戶端本來就只能這樣做）。
- 驗證：後端 `tsc`；新增 7 組純函式測試（正解跟著移動、複選、壞資料原樣回傳、不修改輸入、位置確實散開）與 2 組路由測試（選到顯示位置就判對；連續 20 題正解不落在同一格）；後端完整套件 1604 項 1600 通過（2 個為 master 既有失敗，1 個為已知 figure-reference flaky，隔離 3/3 通過），前端 847/847。分支 `fix/quiz-answer-position-bias`，已 merge 回 master 與 `worktree/demo16`。

## 課後輔導測試：主題可複選（使用者要求，2026-08-03）★ 使用者要求，不計入計數

使用者要求：讓主題可以複選。

- [x] **資料模型**：`tutor_quiz_sessions` 新增 `topics_json`，migration 把既有列的 `topic` 搬進去當單元素——不搬的話，升級當下**進行中的練習會突然變成「整份簡報」**。讀取時若 `topics_json` 為空則退回舊 `topic` 欄位（有測試涵蓋這種舊資料列）。
- [x] **提示詞**：抽出 `formatTopicFocus`——單一主題維持原措辭；多主題要**明講「在主題之間輪流」與「可跨主題整合」**，否則模型會每題都黏在第一個主題上。評估提示詞的練習主題同樣改成清單。
- [x] **後端 API**：建立 session 改收 `topics: string[]`，並沿用主題清單同一套 `normalizeTopics`（去空白／去重／截長／限 12 個）——因為使用者可以自行輸入，送進來的不會只有選單裡那些。`session` 回傳 `topics` 陣列。
- [x] **前端**：chips 改為切換選取（勾號顯示）而非取代，「整份簡報」chip 清空選取；自行輸入的主題按 Enter 或「加入」會**成為一個 chip**（否則自訂主題選了卻看不見），並顯示已選數量。選取邏輯抽成純函式 `toggleTopic`／`isTopicSelected`，含「比對前先 trim」——不然從清單點一次、自己再打一次同樣的字會變成重複兩項。i18n 新增 3 鍵、改寫 2 鍵（zh-TW／en）。
- 驗證：前後端 `tsc`＋`vite build`；新增 3 組純函式與 3 組路由測試（多主題全部進提示詞、重複與空白被正規化、舊單一主題資料列仍讀得到），前端新增 4 組；後端完整套件 1595 項 1591 通過（2 個為 master 既有失敗，1 個為 `.git` 殘留造成的 ENOTEMPTY flaky，單獨重跑 1/1 通過），前端 847/847。實機操作體驗待真實使用驗證。分支 `feat/tutor-quiz-multi-topic`，已 merge 回 master 與 `worktree/demo16`。

## 課後輔導測試：主題清單改用選的（使用者要求，2026-08-03）★ 使用者要求，不計入計數

使用者要求：第一次執行時列出所有主題並存下來，以後可以列出主題讓使用者用選的而不是自行輸入。

- [x] **第一次分析、之後讀快取**：新增 `tutor_quiz_topics` 表與 `GET /api/pdfs/:id/tutor-quiz/topics`——有快取就回快取，沒有就**就地分析並存下來**，所以前端一律打這支即可，不必自己判斷是不是第一次；每份簡報只花一次 AI 呼叫。`?refresh=1` 用於簡報改寫後重新分析（覆寫而非累加，有測試）。
- [x] **migration 陷阱**：新表**獨立於** `tutor_quiz_sessions` 的 `tableExists` 區塊判斷——寫在那個區塊裡的話，所有已經跑過前一版的資料庫（含 dev 與 demo16）永遠拿不到這張表。
- [x] **主題清單不是關卡**：抽取失敗回空清單＋200 而不是錯誤，使用者仍可自行輸入主題開始練習（有測試）。
- [x] **schema 刻意寬鬆**：模型很常回出空字串、重複、或只差空白大小寫的主題；若用 `.min(1)` 擋，多一個空字串就會讓整份主題清單抽取失敗。改由純函式 `normalizeTopics` 負責去空白／去重／截長／限量（12 個、每個 30 字），並單獨測試。
- [x] **前端**：作答視窗的開始畫面改成主題 chips（含「整份簡報」）＋「重新分析」按鈕，自行輸入降為次要路徑保留；「重新開始」改為**回到主題選擇畫面**而不是沿用舊主題直接開新一輪——換一輪練習通常就是想換個主題。主題清單只在真的要選主題時才抓，練習進行中重開視窗不會多打一次 AI。i18n 新增 7 鍵、移除 1 鍵（zh-TW／en）。
- 驗證：前後端 `tsc`＋`vite build`；新增 5 組純函式測試與 4 組路由測試（第一次產生並存下、第二次不打 LLM、refresh 覆寫、抽取失敗降級、無讀取權限 403）；後端完整套件 1590 項 1587 通過（2 個失敗在 master 以相同指令重跑同樣失敗），前端 843/843。實機操作體驗待真實使用驗證。分支 `feat/tutor-quiz-topic-list`，已 merge 回 master 與 `worktree/demo16`。

## 課後輔導測試：自適應難度選擇題（使用者要求，2026-08-03）★ 使用者要求，不計入計數

使用者要求：針對簡報中的主題出選擇題給使用者，答對就出難一點的、答錯就降低難度，每十題給一次目前的難度評估；功能放在「課堂互動」中。

- [x] **為什麼不共用既有測驗**：`quiz_sets`／`quiz_attempts` 模型的是「老師出好一整份、學生一次交卷」；這裡是**作答過程中才逐題產生題目**、而且要記住跑動中的難度，兩者生命週期與資料形狀都不同，硬塞進同一組表只會讓兩邊都變形。故新增三張表：`tutor_quiz_sessions`（主題、目前難度、已出題數、答對數、狀態）、`tutor_quiz_questions`（每題的難度、選項、正解、依據頁碼、作答結果）、`tutor_quiz_assessments`（每 10 題一次的落點、正確率、AI 評語、弱點主題）。
- [x] **難度階梯**：L1 記憶／L2 理解／L3 應用／L4 分析／L5 綜合評鑑，每一級在提示詞裡有具體的出題要求（不只是「難一點」）。從 L2 起步，答對 +1、答錯 −1，夾在 1–5；抽成純函式 [tutorQuiz.ts](backend/src/services/tutorQuiz.ts) 的 `nextLevel`／`estimateAbility`／`shouldAssess`／`buildQuestionPrompt`／`buildAssessmentPrompt`。
- [x] **每 10 題的難度評估**：落點由純函式算（答對記該題難度、答錯記難度 −1，取平均），AI 只寫那段文字回饋與弱點主題——所以 **LLM 失敗時仍寫入評估、只是評語留空**，不會因為一次 API 抖動吃掉學習者的作答進度（有測試涵蓋）。
- [x] **後端路由** [tutor-quiz.ts](backend/src/routes/pdfs/tutor-quiz.ts)：`session`（開始／取回進行中）、`next`（出下一題）、`answer`（判分＋調難度＋滿 10 題附評估）、`end`。三個安全／正確性要點：(1) **正解只留在後端**，未作答的題目不帶 `correct_index`／解說出去；(2) 權限用 `canReadPdf` 而非 `canEditPdf`——既有的 `generate-quiz-question` 要求編輯權是因為那是老師出題，學生練習若沿用會讓功能對它的目標對象整個關起來；(3) session 綁 `client_id`（或登入者 `sub`），否則自增的 session id 等於任何人都能猜號碼翻別人的紀錄與正解。
- [x] **重複出題與重複扣額度**：已出過的題目文字一併送進提示詞要求不得重複；上一題未作答時再呼叫 `next` 直接回同一題，重整或連點不會再打一次 LLM。
- [x] **長簡報的出題範圍**（分支上自己發現後修）：原本「每頁 400 字、填滿 12000 就停」在 30 頁以上的簡報會把後半整段切掉，那些頁永遠出不到題而學習者不會知道。改為依頁數均分預算（每頁至少 80 字、扣掉頁碼前綴成本），100 頁的簡報最後一頁也進得來。
- [x] **前端**：側欄「課堂互動」分頁新增入口卡 [TutorQuizSection.tsx](frontend/src/pages/play/TutorQuizSection.tsx)（顯示目前難度與進度），作答視窗 [TutorQuizDialog.tsx](frontend/src/pages/play/TutorQuizDialog.tsx)（題目、難度徽章與難度軸、作答後的對錯與解說、難度升降提示、每 10 題的評估卡）；答錯可一鍵**加入既有複習清單**、跳到依據頁、或轉給 AI 導師追問（沿用 `OPEN_AI_TUTOR_EVENT`）。開始練習前可輸入主題聚焦，留空則從整份簡報出題。i18n 50 鍵（zh-TW／en）。
- 驗證：前後端 `tsc`＋`vite build`；新增 [tutorQuiz.test.ts](backend/test/tutorQuiz.test.ts) 18 組純函式測試與 [tutor-quiz.test.ts](backend/test/tutor-quiz.test.ts) 14 組路由測試（升降級與夾界、正解不外洩、第 10 題觸發評估、不重複出題、唯讀學生可作答、別人的 session 回 404、沒有逐字稿回 409、AI 評語失敗仍記錄），前端新增 [tutorQuizProgress.test.ts](frontend/src/lib/tutorQuizProgress.test.ts) 8 組；後端完整套件 1581 項 1578 通過（2 個失敗在 master 以相同指令重跑同樣失敗），前端 843/843。**注意**：本機環境下後端測試 process 跑完不會自行退出（既有測試檔亦然），需加 `--test-force-exit` 才跑得完整份套件。實機操作體驗待真實使用驗證。分支 `feat/adaptive-tutor-quiz`，已 merge 回 master 與 `worktree/demo16`。

## 生成設定對話框可選單人／雙人模式（使用者要求，2026-08-02）★ 使用者要求，不計入計數

使用者要求（截圖）：「設定生成風格」對話框的生成部份要能選單人或雙人模式。

- [x] **背景**：主持模式原本只能在**上傳當下**選（`UploadButton`），但它其實是**生成時**的決定——它決定 pipeline 要寫單人旁白還是 Speaker 1／2 對談，而其他生成設定（聲音、語速、每頁長度、語氣、圖片風格）全都在這個對話框裡。先上傳、後決定格式的人，只能整份重新生成才能改。
- [x] **後端**：`POST /api/pdfs/:id/start` 的 body 新增 `host_mode`（`'solo' | 'dual'`，選填），在**排入 pipeline 之前**寫入（`host_mode = COALESCE(?, host_mode)`），所以第一次逐字稿生成就已套用；未傳則保留簡報既有值，不會被默默重設為 solo。
- [x] **前端**：`PromptModal` 新增主持模式切換（含說明：雙人會產生 Speaker 1／2 輪流的逐字稿並使用各自人設與聲音），初始值沿用上傳時的選擇；`startProcessing` 帶上該值。新增 4 個 i18n 鍵（zh-TW／en）。
- [x] **順帶修正**：`GET /api/pdfs` 的查詢原本沒有撈 `host_mode`，導致從首頁開啟對話框時一律顯示 solo（無論上傳時選了什麼）。
- 驗證：前後端 `tsc`＋`vite build`；新增 [start-host-mode.test.ts](backend/test/start-host-mode.test.ts) 3 組測試（指定即套用、未傳則保留、非法值回 400 且不改動）；後端完整套件 1549 項 1546 通過（2 個失敗在 master 以相同指令重跑同樣失敗），前端 835/835。分支 `feat/host-mode-in-prompt-modal`，已 merge 回 master。

## 新增「產生空白簡報」功能（使用者要求，2026-08-02）★ 使用者要求，不計入計數

使用者要求：新增一個產生空白簡報的功能，產生只有一個空白頁的簡報，之後可逐步新增頁面。

- [x] **背景**：既有的建立入口（PDF／文字大綱／YouTube／合輯／從頁面）全都要先有素材，想「從零逐頁做」得先隨便匯入一份東西才有簡報可加頁。
- [x] **後端**：新增 `POST /api/pdfs/blank`，直接建立 `status='ready'`、`page_count=1` 的簡報與一張空白頁（`audio_ready`）——因為沒有東西要生成，不進 prompt／pipeline 流程；並沿用「目前瀏覽的類別」（與其他建立端點一致）。選填 `title`（預設「空白簡報」）。
- [x] **共用空白頁產生邏輯**：把白底 16:9 JPEG＋縮圖＋空的 text／script 檔，以及該列要存的檔案路徑，抽到 [blankPage.ts](backend/src/services/blankPage.ts)（`writeBlankPageAssets`／`blankPageRowPaths`），與既有的「在簡報中插入一張空白頁」共用，避免兩邊長出形狀不同的頁面——少了那些檔案，該頁會顯示成破圖而不是空白頁。
- [x] **前端**：`UploadButton` 在匯入按鈕旁新增「空白簡報」；建立後**直接進入播放頁**（不開提示詞對話框，因為沒有要生成的東西），可立即逐頁新增。新增 3 個 i18n 鍵（zh-TW／en）。
- 驗證：前後端 `tsc`＋`vite build`；新增 [blank-deck.test.ts](backend/test/blank-deck.test.ts) 3 組測試——建立後的 pdfs／pages 資料列與磁碟檔案（含 metadata.json、縮圖）齊全、未給標題時的預設值、**建立後可立即再加一頁**（此功能的重點）；後端完整套件 1546 項 1542 通過（2 個在 master 同樣失敗、1 個為已知 figure-reference flaky，隔離 3/3 通過），前端 835/835。分支 `feat/blank-presentation`，已 merge 回 master。

## 從大綱新增多頁：對話輸入上限放寬到 10K（使用者要求，2026-08-02）★ 使用者要求，不計入計數

使用者回報（截圖）：「從大綱新增多頁投影片」對話框送出時出現 `String must contain at most 2000 character(s)`，要求把可輸入文字放寬到 10K。

- [x] **根因**：`AddPagesOutlineChatBodySchema` 的每則訊息上限 2000，而該對話歷史會把 **AI 自己產生的大綱**當成 assistant 訊息一併送回驗證——任何值得拿來新增頁面的大綱都超過 2000，等於同一支 API 拒絕了它上一輪剛產出的內容（不是邊緣案例，是必然）。同檔的 `outline_text` 早就是 10000，兩者不一致。
- [x] **修法**：新增 `MAX_ADD_PAGES_PROMPT_CHARS = 10000`，`prompt`、`outline_text` 與 chat 訊息一律套用；schema 補上中文訊息，錯誤不再以 zod 原生英文呈現（截圖中的那句）。
- 驗證：後端 `tsc` 通過；新增 1 組上限測試，add-pages 三支測試 20/20；後端完整套件 1543 項 1540 通過（2 個失敗在 master 以相同指令重跑同樣失敗）。分支 `feat/add-pages-outline-10k`，已 merge 回 master。

## openrouter 被當成 openai：聲音清單／人設落到錯的供應商（使用者回報，2026-08-02）★ 使用者回報 bug，不計入計數

使用者回報：簡報設定中的語音應該要套用 Gemini 的（選了 openrouter 卻列出 OpenAI 聲音）。

- [x] **根因**：上一輪把 `openrouter` 加成第三個 TTS 供應商，但全站仍有十餘處寫成「是不是 gemini？不是就當 openai」的二分判斷，`openrouter` 一律落到 openai 分支。可見症狀是播放頁聲音選單列出 OpenAI 聲音；連帶的還有：聲音標籤用 OpenAI 性別表、對話框「使用全域設定」顯示 OpenAI 的講者聲音、單頁與整份逐字稿改寫都注入 OpenAI 人設、`stage='audio'` 紀錄與成本估算報成 OpenAI 模型。
- [x] **修法（收斂判斷點）**：新增 `globalSpeakerVoicesFor(provider, settings)`——聲音名稱在各供應商之間不可互換（Gemini 的 `Kore` 對 OpenAI 無意義），故每個供應商只讀自己那組；詳情 API 與合成端改用之。上一輪的 `scriptStyleForTtsProvider` 擴大套用到「單頁改寫」與「整份改寫」兩條 prompt 路徑（原本各自依 provider 挑人設）。如此再新增第四個供應商也不會默默沿用 OpenAI 設定。
- [x] **前端**：`usePdfMetadata` 解析 provider 時把 `'openrouter'` 解析為自身而非退回 `'openai'`（這是聲音清單錯誤的直接原因）；聲音標籤統一走新的 `voiceLabelForProvider`；`PdfDetail`／`PromptTarget` 等型別補上 `'openrouter'`。
- 驗證：前後端 `tsc`＋`vite build`；新增 2 組 `globalSpeakerVoicesFor` 測試；後端完整套件 1542 項 1538 通過（2 個在 master 同樣失敗、1 個為已知 figure-reference flaky，隔離 3/3 通過），前端 835/835。分支 `fix/openrouter-provider-fallthrough`，已 merge 回 master。

## 新增 OpenRouter 作為 TTS 供應商（取用 Gemini 語音）（使用者要求，2026-08-02）★ 使用者要求，不計入計數

使用者要求：增加使用 OpenRouter 提供 Gemini 語音的功能。

- [x] **可行性（實測）**：OpenRouter 有 OpenAI 相容的 `POST /api/v1/audio/speech`，可取用 `google/gemini-3.1-flash-tts-preview`。實測確認：voice 用 **Gemini 名稱**（`Kore` 可用、`Puck` 182.5 Hz vs `Kore` 242.4 Hz 音色確有差異）；**只接受 `response_format=pcm`**（傳 mp3 會 400「Gemini TTS only supports response_format="pcm"」），回 `audio/pcm;rate=24000;channels=1`。
- [x] **合成策略**：比照 `openai` **逐段合成**（剝除 `Speaker N:` 前綴、逐段切換聲音），而非比照直連 gemini（保留標籤交給 `multiSpeakerVoiceConfig`）。原因：逐段路徑已支援每位講者各自聲音與逐段響度正規化，且不必依賴 OpenRouter 是否轉送 Gemini 的多講者設定（實測 `provider.options` 效果無法確認）。因此腳本走 **OpenAI 雙人格式**；新增純函式 `scriptStyleForTtsProvider(provider, runtime)` 把「provider → 腳本格式 ＋ 該用誰的人設」收斂成一處。
- [x] **貫穿設定**：`TtsProvider` 加 `'openrouter'`（含 secondary/失敗切換）；新增 `OPENROUTER_TTS_MODEL`（預設 `google/gemini-3.1-flash-tts-preview`）、`OPENROUTER_TTS_SPEAKER1/2`（人設）、`OPENROUTER_TTS_SPEAKER1/2_VOICE`，貫穿 `config.ts`／`aiSettings.ts`／系統設定 API／設定頁 UI／i18n；voice 驗證與前端選單改用 Gemini 聲音池；PCM 以 `buildWavPcm16` 包成 WAV 再交給 ffmpeg；`speed`／`instructions` 是 OpenAI 專屬欄位，該路徑不送。
- [x] **順手修掉前一輪的缺陷**：`loudnorm` 內部以 192 kHz 運作並把該取樣率往下游帶，導致 24 kHz 語音被 aac 以 **96 kHz**（編碼器上限）寫出、檔案無謂變大。改為明確 `-ar 24000`：同一頁 139,615 → 113,690 bytes，時長不變。
- 驗證：後端 `tsc`、前端 `tsc`＋`vite build`；**對真實 API 做端到端驗證**——兩段不同 Gemini 聲音回傳 PCM、包成 WAV、逐段正規化並串接成可播放的頁面音檔，量測兩位講者為 147 Hz 與 212 Hz。新增 3 組測試（`scriptStyleForTtsProvider` 對三個 provider 的格式與人設對應、`-ar` 參數）；後端完整套件 1540 項 1536 通過（2 個在 master 同樣失敗、1 個為已知 figure-reference flaky，隔離 3/3 通過），前端 835/835。分支 `feat/openrouter-tts-provider`，已 merge 回 master。
- 備註：OpenRouter 的 Gemini TTS 宣稱支援雙講者與 200+ inline audio tags（`[whispers]` 等），本次未採用；若日後要改成單次呼叫多講者，需先確認其 provider options 的實際行為。

## 深色下拉選單展開後看不見選項文字（使用者回報，2026-08-02）★ 使用者回報 bug，不計入計數

使用者回報（截圖）：語音設定對話框的聲音下拉選單展開後，選項文字看不見。

- [x] **根因**：原生下拉清單由**作業系統繪製**——它會繼承 `<select>` 的文字色，但**不會**繼承其背景色。全站約 25 個 select 是「深底＋亮字」（`bg-slate-900 text-slate-100` 之類），展開時就變成系統的白色清單配淺色文字，選項幾乎看不見。與新增的 Speaker 聲音選單無關，是既有的全站樣式漏洞，只是多了一個選單才被注意到。
- [x] **修法**：[index.css](frontend/src/index.css) 新增一條 `select option` 規則，讓選項一律採用主題色（`--color-surface`／`--color-text`），深淺色主題下都可讀，一次修好所有 select；個別 select 若要自己的配色，在 `<option>` 加 class 即可覆寫（class 選擇器特異度較高）。[TtsDialog.tsx](frontend/src/pages/play/TtsDialog.tsx) 的兩個 select 另外補上原本就缺的文字色，並以 `OPTION_CLASS` 讓其選項維持深底亮字（該對話框固定深色，不隨主題）。
- 驗證：前端 `tsc`＋`vite build` 通過、測試 835/835；確認規則已進 build 產物 CSS。**未做視覺驗證**——展開中的原生清單由 OS 繪製，headless 截圖抓不到，實際觀感待使用者確認。分支 `fix/select-option-colors`，已 merge 回 master。

## 人設 prompt 範本正名為 speaker-persona-block.md（使用者要求，2026-08-01）★ 使用者要求，不計入計數

使用者詢問語音／逐字稿提示詞定義在哪個 md 檔，發現 OpenAI 沒有自己的人設範本、直接載入 `gemini-speaker-persona-block.md`；經確認後決定改名正名（不分家）。

- [x] **問題**：該範本內容（`【雙主持人角色人設（優先遵守）】` ＋ `{{speaker1_line}}`／`{{speaker2_line}}`）本就與 provider 無關，Gemini 與 OpenAI 兩條逐字稿路徑、以及單頁逐字稿改寫都載入同一個檔（共 4 個載入點），差別只在餵進去的人設變數（`geminiTtsSpeaker1/2` vs `openaiTtsSpeaker1/2`）。舊檔名會讓人以為改它只影響 Gemini，實際上連 OpenAI 的逐字稿一起改。
- [x] **改法**：`git mv` 為 `backend/prompts/partials/speaker-persona-block.md`，同步更新 [generateScript.ts](backend/src/worker/steps/generateScript.ts) 與 [page-operations.ts](backend/src/routes/pdfs/page-operations.ts) 共 4 個載入點。純改名，行為不變。
- [x] **驗證載入而非 fallback**：`loadPromptTemplate` 找不到檔案會靜默改用內建字串，而該 fallback 內容與檔案**完全相同**，光看輸出無法分辨。故實測兩條路徑：新路徑回傳檔案內容、舊路徑回傳哨符 `__FALLBACK_USED__`，確認確實讀到檔案。
- 未做分家（新增 openai 專屬範本）：目前兩者需求一致，等真的要各自調語氣要求時再比照 `user-style-block*.md` 拆開。
- 驗證：前後端 `tsc` 通過；prompt 範本／逐字稿／TTS 相關測試 66/66；後端完整套件 1538 項 1535 通過（2 個失敗在 master 以相同指令重跑同樣失敗）。分支 `refactor/rename-speaker-persona-block`，已 merge 回 master。

## 簡報層級的雙人聲音設定，優先於全域（使用者要求，2026-08-01）★ 使用者要求，不計入計數

使用者要求：簡報的語音設定只有一個聲音；簡報的聲音應該蓋過全域設定，並加上「使用全域聲音」的選項。

- [x] **持久化**：`pdfs` 新增 `tts_speaker1_voice`／`tts_speaker2_voice`（idempotent migration，可為 NULL＝沿用全域）。
- [x] **優先序反轉**：新增純函式 `resolveSpeakerVoice({speaker, deckVoice, deck…, global…})`——**簡報層級 → 全域 → 簡報單一聲音**。原本是全域 Speaker 1／2 聲音無條件覆蓋簡報層級，才會出現「在播放頁換聲音沒有用」；現在留空該講者的聲音就等同「使用全域設定」。
- [x] **UI**：[TtsDialog.tsx](frontend/src/pages/play/TtsDialog.tsx) 在**雙人對談模式**才顯示 Speaker 1／2 兩個聲音選單，各自第一個選項是「使用全域設定（<實際會用的聲音>）」；全域也未設定時顯示「未設定，沿用上方聲音」。單人模式維持單一聲音選單（標題改為「單人／旁白聲音」）。新增 6 個 i18n 鍵（zh-TW／en）。
- [x] **端到端串接**：`PATCH /api/pdfs/:id/tts-settings` 接受並寫入兩欄；`GET` 詳情一併回傳簡報層級與**目前全域**的講者聲音（供 UI 標示「使用全域設定」實際指向誰）；`synthesizeAudio` 直接從該簡報讀取（而非要 pipeline／regenerate／addPagesFromPrompt／單頁重生四個呼叫端各自傳遞，避免漏接），opts 明確傳入時仍優先。複製簡報與 ZIP 匯入都會帶著這兩欄，`stage='audio'` 紀錄存的是套用優先序後**實際使用**的聲音。
- Gemini 路徑同樣支援：它以 `multiSpeakerVoiceConfig` 自行解析 `Speaker N:`，故簡報層級聲音是傳進該設定而非逐段套用。
- 驗證：前後端 `tsc`＋`vite build` 通過；新增 6 組 `resolveSpeakerVoice` 測試（簡報覆蓋全域、留空回退全域、兩者皆空回退簡報聲音、無講者前綴一律用簡報聲音、兩位講者互不干擾、trim）；後端完整套件 1538 項 1535 通過（2 個失敗在 master 以相同指令重跑同樣失敗），前端 835/835。分支 `feat/per-deck-speaker-voices`，已 merge 回 master。
- 備註：既有音檔不會自動改變，需重新產生語音才會套用。

## TTS：語氣／人設真的送進語音、講者音量拉齊（使用者回報，2026-08-01）★ 使用者回報 bug，不計入計數

使用者回報（簡報 `UvfBOfejHb`，dual 模式、OpenAI TTS）：Speaker 2 聲音比較小、設定中切換 voice 沒有用、人設的「活潑、語速較快」沒有生效。

- [x] **根因（人設／語氣沒生效）**：`[[ 語氣 ]]` 標記被 `splitByToneMarkers` 解析成 `instruction`、人設（`OPENAI_TTS_SPEAKER1/2`）也讀得到，但**兩者都沒離開行程**——`client.audio.speech.create` 只帶 model／voice／input／response_format／speed，`instruction` 僅寫進 log。人設因此只影響 LLM 寫出的台詞用字，完全不影響朗讀。修法：新增 `buildTtsInstructions({ tone, persona })` 組出指令並帶入 OpenAI 的 `instructions` 欄位；`supportsTtsInstructions(model)` 擋掉會拒絕該欄位的舊 `tts-1`／`tts-1-hd`。逐段的語氣與該講者的人設一起送出。
- [x] **根因（Speaker 2 較小）**：每段都是獨立 TTS 呼叫，回來的音量各憑運氣，之前直接串接、只在轉檔時整檔處理，段落間落差原樣保留。修法：新增 `buildSegmentLoudnessConcatArgs(inputs, target)`，改由 ffmpeg 以 `filter_complex` 對**每一段**各自 `loudnorm=I=-16:TP=-1.5:LRA=11` 後再 concat（單段則退回 `-af`）。實測 20 dB 落差的兩段：整檔正規化後仍是 -15.2／-35.1 dB，逐段正規化後為 -15.3／-15.4 dB。
- [x] **切換 voice 沒有用（非 bug，行為澄清）**：dual 模式下設定頁的 Speaker 1／2 聲音會**完全覆蓋**播放頁 TTS 對話框選的每份簡報聲音（該簡報設定為 speaker1=alloy、speaker2=sage），所以在播放頁換聲音對雙人簡報不會有效果；要嘛改設定頁的 Speaker 聲音，要嘛清空該兩欄讓簡報層級聲音生效。程式邏輯正確，未改。
- [x] **可稽核性**：`page_generation_prompts` 的 `stage='audio'` 紀錄改用 `buildAudioPromptRecord`，補上 speaker1／2 的 voice 與 persona——原本只記簡報層級 `voice: alloy`，會讓人誤以為整頁都是 alloy 唸的，實際 Speaker 2 是 sage。
- Gemini 路徑刻意不動：其 `synthesizeGeminiSpeech` 明確不把人設文字塞進朗讀內容（避免與 prebuilt 聲線打架而漂移），維持原設計。
- 驗證：後端 `tsc` 通過；新增 11 組測試（instructions 支援判定、指令組裝、逐段 loudnorm 參數、audio 紀錄格式），TTS 相關 60/60；後端完整套件 1532 項 1528 通過，3 個失敗皆為既有問題（2 個在 master 以相同指令重跑同樣失敗、1 個是已知的 figure-reference flaky，隔離跑 3/3 通過）。分支 `feat/tts-instructions-and-loudness`，已 merge 回 master。
- 備註：既有音檔不會自動改變，要重新產生語音才會套用新行為。

## 逐字稿最大長度輸入列：改成不合法時標紅、不自動改值（使用者要求，2026-08-01）★ 使用者要求，不計入計數

使用者要求：所有逐字稿最大長度的輸入列要讓使用者可以直接輸入，不要自動檢查結果並更改值；值不合法時用紅色顯示且不真的修改，讓使用者自己更正。

- [x] **根因**：三個輸入列都是「邊打邊正規化」——[TtsDialog.tsx](frontend/src/pages/play/TtsDialog.tsx)、[RegenAllDialog.tsx](frontend/src/pages/play/RegenAllDialog.tsx) 在 `onChange` 直接套 `normalizeScriptMaxChars`（夾 80–2000＋四捨五入），要輸入「800」時打到第一個字元「8」就被改成 80，等於無法從頭輸入；[PromptModal.tsx](frontend/src/components/PromptModal.tsx) 更是 `Number(ev.target.value) || 150`，任何無法解析的內容都會靜默跳回 150。
- [x] **判定純函式**：[scriptMaxChars.ts](frontend/src/lib/scriptMaxChars.ts) 新增 `parseScriptMaxCharsInput(raw)`——只判斷不改寫，回 `{ value, invalid }`。只接受純十進位整數且落在 80–2000（小數、負號、`1e3`、千分位逗號一律視為不合法，避免默默取整）；空字串代表「沒填」、不算不合法，由呼叫端決定是否接受。
- [x] **共用狀態**：新增 [useScriptMaxCharsInput.ts](frontend/src/hooks/useScriptMaxCharsInput.ts)，保留使用者打的原文，只在文字合法時才把值往外送；外部值被別處改掉（開啟對話框重設）才同步回輸入框，且解析結果等於外部值時刻意不覆寫，「0350」才不會被硬改成「350」。`allowBlank` 區分 TtsDialog（留空＝系統預設）與 RegenAllDialog／PromptModal（必填）。
- [x] **三處 UI**：不合法時輸入框邊框／文字／提示行全部轉紅並顯示「請輸入 {min}–{max} 之間的整數」（新 i18n 鍵 `play.scriptMaxCharsInvalid`，zh-TW／en），外部值維持不動，對應的送出按鈕（TtsDialog 儲存、RegenAllDialog 確認、PromptModal 開始生成／使用預設）一併停用，讓使用者自己更正。RegenAllDialog 只在真的勾選「重生逐字稿」時才因此擋住確認。`normalizeScriptMaxChars` 保留給 `PlayPageSidebar`（用既存 metadata 帶入對話框初始值，非使用者輸入）。
- 驗證：前端 `tsc --noEmit`＋`vite build` 通過；`scriptMaxChars` 測試新增 5 組（上下界、空白、超界不夾值、非十進位整數、前導零不改寫），前端測試 835/835（含 i18n parity）。分支 `fix/script-max-chars-input-validation`，已 merge 回 master。

## 新增簡報時應歸入目前所在的類別（使用者要求，2026-08-01）★ 使用者要求，不計入計數

使用者要求：新增任何簡報時，應該要新增到目前的類別中。

- [x] **盤點**：原本只有「首頁上傳 PDF」有這行為，且是**事後補救**——`HomePage.handleUploaded` 在上傳成功後再打一次 `PATCH /api/pdfs/:id/category`（多一次往返、且中間會短暫落在 `general`）。其餘所有建立簡報的入口都完全忽略目前類別，一律進 `general`：文字匯入（[ImportTextPage.tsx](frontend/src/pages/ImportTextPage.tsx) 貼上大綱／AI 對話產生大綱）、YouTube 任務、`POST /api/prompt-text`、ZIP 匯入、首頁批次「建立合輯」、全域搜尋「用選取頁面建立複習簡報」。後端 7 處 `INSERT INTO pdfs` 中有 6 處寫死 `DEFAULT_PDF_CATEGORY` 或漏帶 category 欄位（走 DB 預設）。
- [x] **後端**：建立類端點改為接受用戶端傳入的類別，並在**建立當下**就寫進資料列（不再需要補打 PATCH）——`POST /api/pdfs`（multipart 欄位）、`/api/prompt-text`、`/api/youtube`、`/api/pdfs/collections`、`/api/pdfs/from-pages`（body），`/api/pdfs/import.zip` 用 query string（該路由把 zip 直接串流落地、不會解析同批 multipart 欄位）。ZIP 匯入的優先序為「用戶端指定 > 匯出檔 metadata 記錄的類別 > 預設」（原本連匯出檔記的類別都丟掉）。複製簡報維持沿用來源類別。
- [x] **共用正規化**：新增 [shared.ts](backend/src/routes/pdfs/shared.ts) 的 `normalizeNewPdfCategory(value)`——空白／非字串／超過 80 字／保留的檢視篩選值（`__all__`、`__recent__` 等 `__` 開頭）一律退回預設類別，而不是讓整個上傳失敗（類別只是分類，不該擋掉建立）。
- [x] **前端**：新增 [activeCategory.ts](frontend/src/lib/activeCategory.ts)（`categoryForNewItem(filter)` 純函式＋`readActiveCategoryForNewItem()` 讀 localStorage 版本），把「首頁篩選值 → 新簡報類別」的規則收斂成一處，供 `HomePage`（state）、`UploadButton`（新增 `category` prop）、`ImportTextPage`、`GlobalSearchBox`（不在首頁、讀 localStorage）共用。`uploadPdf`／`createYoutubeTask`／`importPdfZip`／`createCollection`／`createPdfFromPages` 都加上選填類別參數。
- 驗證：前後端 `tsc --noEmit`、`vite build` 通過；新增測試 `new-pdf-category` 5/5（保留篩選值、超長、非字串、空白皆退回預設）與前端 `activeCategory` 4/4；前端測試 830/830；後端完整套件 1521 項 1518 通過，唯二失敗（`pages-api` 的 share 可見度、shared sync join）在 master 上以相同指令重跑同樣失敗，屬既有問題、與本次無關。分支 `feat/new-presentation-inherits-active-category`，已 merge 回 master。
- 備註：MCP 的 `upload_txt`／`upload_pdf` 未納入——MCP 沒有「目前瀏覽的類別」這個概念，若要支援需改成由 agent 明確指定類別參數，屬另一個決策。

## 逐字稿語氣標記：單括號英文標籤（[seriously] 等）被 TTS 唸出來（使用者回報，2026-07-15）★ 修 bug，不計入計數

使用者回報：逐字稿中的語氣標記 `[seriously]` 經常被 TTS 當成文字唸出來。經確認決定：**一律移除**（Gemini 與 OpenAI 皆過濾）。

- [x] **根因**：系統存在兩套語氣標記——OpenAI 路徑用雙括號 `[[ 語氣 ]]`（由 [synthesizeAudio.ts](backend/src/worker/steps/synthesizeAudio.ts) 的 `splitByToneMarkers` 拆成 TTS 指令、不朗讀）；Gemini 路徑的 prompt（`backend/prompts/generate-script-gemini*.md`）則要求插入**單括號英文標籤** `[seriously]`／`[excitedly]`／`[very fast]` 作為「具語意理解的 TTS」情緒指令。但送 TTS 前只清掉 `{{...}}` 與 `[[ ]]`，**單括號標籤完全沒被處理**——Gemini 偶爾照唸（程式碼原註解自承「TTS 不保證會略過、偶爾照唸」），且以 Gemini 生腳本後切到 OpenAI TTS 時（其 split 只認 `[[ ]]`）必被唸出。字幕 `splitScriptIntoSentences`（前後端鏡像）同樣只濾雙括號，故標籤也會顯示在螢幕逐字稿上。
- [x] **修法（TTS）**：新增 exported 純函式 `stripSpokenToneTags(script)`，送任何 TTS provider 前一併移除舊版 `{{...}}` 與單括號英文標籤（regex `/\[[A-Za-z][A-Za-z ]*\]/g`），並收合殘留空白。雙括號 `[[ 中文語氣 ]]`（緊接 `[` 的是 `[`／空白而非字母）與數字引註 `[1]` 皆不受影響，前者仍交給 `splitByToneMarkers`。
- [x] **修法（字幕）**：前後端鏡像 [textSentences.ts](backend/src/services/textSentences.ts)／[subtitles.ts](frontend/src/lib/subtitles.ts) 的 `splitScriptIntoSentences` 同步加入 `INLINE_TONE_TAG_RE` 移除單括號標籤並收合空白（不改變斷句邊界，故 sentence index／`transcript-line` 動畫觸發對齊不變）；`subtitleSplitConsistency` 一致性測試擴充比對新 regex 字面與新增案例。
- 消費端移除（而非改 prompt）的好處：對**既有已生成的腳本**也立即生效，不需重新生成。Gemini prompt 仍會產生標籤（現被當安全網濾掉）；日後若要簡化 prompt 或恢復 Gemini 情緒表現屬後續優化。
- 驗證：後端 `tsc`、前端 `tsc`＋`vite build` 通過；`synthesize-audio` 30/30（新增 6 組 `stripSpokenToneTags`）、`textSentences`／`subtitleSplitConsistency`／`subtitleAlignment` 等 26/26、前端 `subtitles` 17/17（新增單括號與 `[1]` 案例）全綠。分支 `fix/strip-inline-tone-tags-tts`，已 merge 回 master。

## 測驗監考：切換視窗 10 秒內返回不計違規（使用者要求，2026-07-19）★ 使用者要求，不計入計數

使用者要求：切換視窗時，如果在 10 秒內回來，就不算次數。

- [x] **修法**：[QuizProctorGate.tsx](frontend/src/components/QuizProctorGate.tsx) 把「離開即計違規」改為「離開—返回」寬限模型。離開（切換視窗/分頁、失焦、離開全螢幕）時記下時間戳並啟動 10 秒計時器（桌機分頁被背景時仍會觸發，故一直沒回來也能在寬限後計入）；返回時以**時間差**判定（`shouldCountAfterReturn`）——未達 10 秒不計、達到才計。以「時間差為主、計時器為輔」是為了正確處理手機：手機切背景時 JS 被凍結、計時器不會跑，回來時才用 wall-clock 時間差補判。同一次離開最多計一次（`episodeCountedRef`）；同一動作連帶觸發的多事件由 `awaySinceRef` 併為一次。門檻 `RETURN_GRACE_MS`＋純判斷 `shouldCountAfterReturn` 放在 [quizProctor.ts](frontend/src/lib/quizProctor.ts)（可單元測試）。
- 驗證：前端 `tsc`＋`vite build`＋quizProctor 測試 9/9（新增 `shouldCountAfterReturn`：9999ms 不計、10000ms 起計、自訂寬限）。實機返回時序待真實裝置驗證。分支 `feat/quiz-return-grace`，已 merge 回 master。

## 測驗監考：作答期間保持螢幕常亮（Screen Wake Lock）（使用者要求，2026-07-19）★ 使用者要求，不計入計數

使用者問：是否有辦法防止考試期間手機進入背景。已說明純網頁無法真正阻止背景（OS 控制），現有機制是「偵測到離開就警告／鎖卷＋錄影」；經確認方向為只加 Wake Lock（降低意外背景）。

- [x] **修法**：[QuizProctorGate.tsx](frontend/src/components/QuizProctorGate.tsx) 在 `testing` 階段請求 Screen Wake Lock（`navigator.wakeLock.request('screen')`）保持螢幕常亮，避免螢幕逾時自動休眠→鎖屏→頁面被判 hidden 而誤觸違規；系統會在頁面隱藏時自動釋放，故返回可見時重新取得，離開 testing／卸載時釋放。不支援的瀏覽器（如 iOS 舊版）靜默略過，監控邏輯不變。僅降低「意外」離開，擋不了使用者主動切 App。
- 備註：真正能「鎖住單一 App」需裝置端設定（iOS 引導使用模式、Android 螢幕固定／Kiosk）或專用鎖定瀏覽器，屬後續可在規則頁補充說明的方向（本次未做）。
- 驗證：前端 `tsc`＋`vite build`＋quizProctor 純邏輯測試 8/8（未動該檔）。Wake Lock 屬瀏覽器裝置行為，實機常亮效果待真實裝置驗證。分支 `feat/quiz-screen-wake-lock`，已 merge 回 master。

## 測驗問答題閱卷：修正評分標準提示（使用者要求，2026-07-18）★ 使用者要求，不計入計數

使用者要求：問答題閱卷加一個「修正標準提示」，讓老師給 AI 評分指示，收緊或放寬評分標準與項目。

- [x] **持久化**：`quiz_sets` 新增 `grading_instruction` 欄位（idempotent migration，[db.ts](backend/src/db.ts)），存老師的評分指示。
- [x] **閱卷服務**：[quizEssayGrading.ts](backend/src/services/quizEssayGrading.ts) 的 `buildEssaySystemPrompt`／`gradeEssayAnswer` 接受 `gradingInstruction`，作為「優先於預設準則」的評分指示（仍不得超過本題滿分）。
- [x] **後端路由**（[quizzes.ts](backend/src/routes/pdfs/quizzes.ts)）：(1) essay 上傳路徑帶入已存指示，之後學生新上傳的作答也套用同一標準；(2) GET essay-answers 回傳 `grading_instruction`；(3) 新增 `POST .../essay-regrade`——存指示並用磁碟上的照片對所有作答重新閱卷（只刷新 AI 分數／評語，老師手動改分保留）；抽出 `loadEssayPhotoDataUrls`／`listEssayAnswersForQuiz` 共用。
- [x] **前端**：[EssayAnswersPanel.tsx](frontend/src/components/EssayAnswersPanel.tsx) 加「修正評分標準」文字框（載入時預填）＋「以此標準重新閱卷」按鈕；API 加 `regradeEssayAnswers`、`fetchEssayAnswers` 改回傳含指示。新增 i18n 7 鍵（zh-TW／en）。
- 驗證：前後端 `tsc`＋前端 `vite build`＋i18n 24/24；後端新增測試「essay-regrade saves the grading instruction and re-grades answers with it」（上傳初評 3→帶指示重評 9、指示持久化並於 GET 回傳）＋測驗測試 30/30、quizEssayGrading 3/3 全綠。分支 `feat/essay-grading-instruction`，已 merge 回 master。

## 測驗問答題：多張照片無法上傳（使用者回報 bug，2026-07-18）★ 修 bug，不計入計數

使用者回報：問答題可以拍多張照片，但多張時無法上傳。

- [x] **根因**：全域 `@fastify/multipart` 註冊（[server.ts](backend/src/server.ts)）設 `limits: { files: 1 }`。essay 上傳路由用 `request.parts()` 沿用此上限，迭代到第 2 個檔案時 busboy 丟 `FilesLimitError`，被路由的 `catch` 轉成 413——所以只要超過 1 張就一定失敗。
- [x] **修法**：essay 上傳路由（[quizzes.ts](backend/src/routes/pdfs/quizzes.ts)）改用 `request.parts({ limits: { files: MAX_ESSAY_PHOTOS } })`（比照 [page-operations.ts](backend/src/routes/pdfs/page-operations.ts) 的 `files: 2` 寫法）把單次張數上限拉到 10；`fileSize` 仍由全域 limits 深合併保留。前端 [EssayAnswerUploader.tsx](frontend/src/components/EssayAnswerUploader.tsx) 單題也對齊上限 10，避免組出後端會拒的請求。
- 驗證：前後端 `tsc`＋前端 `vite build`；後端新增測試「POST essay-answers accepts multiple answer photos in one request」（用 sharp 造兩張可解碼 PNG、真的走 multipart inject，回 201、`photo_count=2`）＋測驗測試共 29/29 全綠。分支 `fix/essay-multi-photo-upload`，已 merge 回 master。

## 測驗 AI 產生／修改：空 id 或 essay 導致 500（使用者回報 bug，2026-07-18）★ 修 bug，不計入計數

使用者回報：`POST /quizzes/generate` 回 500，實際錯誤為 `changed_questions[0].id` → `String must contain at least 1 character(s)`。

- [x] **根因**：編輯模式 prompt 要求「新增題目時 id 留空即可」，模型就回傳 `id: ""`；但 `changed_questions` 用的 `GeneratedQuizQuestionSchema` 的 `id` 是 `.min(1).optional()`——`.optional()` 只放行「省略」不放行空字串，`.min(1)` 對 `""` 報錯 → `callChatJSON` 重試 2 次仍失敗 → 拋例外 → generate 路徑無 try/catch → **500**。同一 schema 又要求 options ≥2，模型也無法回傳／保留 essay 題。
- [x] **修法**：(1) 新增編輯專用 `EditedQuizQuestionSchema`——`id` 允許空／空白字串（合併時視為新題）、`options` 可為空（支援 essay）；選擇題選項數在存檔時才嚴格把關。(2) `normalizeGeneratedQuestion` 支援 essay（不再硬塞預設答案索引）。(3) 編輯 prompt 改成「新增題目請省略 id 欄位（不要填空字串）」並說明 essay 題型。(4) generate 路徑的 LLM 呼叫包 try/catch，任何 LLM／解析失敗回乾淨的 502（`AI_GENERATION_FAILED`）而非 500。
- 驗證：後端 `tsc`＋新增測試「edit mode: a new question with an empty id and an essay both merge (no 500)」（模型回空 id 新題＋essay，合併後 3 題、id 皆非空且唯一、essay 無選項）＋既有測驗測試共 28/28 全綠。分支 `fix/quiz-edit-empty-id-500`，已 merge 回 master。

## 測驗問答題：存不下來（使用者回報 bug，2026-07-18）★ 修 bug，不計入計數

使用者回報（附截圖）：新增一題「問答題（拍照）」、填好分數與參考答案後，存檔出現 `String must contain at least 1 character(s)`，問答題存不下來。

- [x] **根因一（前端殘留空選項）**：編輯器所有題型共用同一份題目結構，`emptyQuestion` 會帶 4 個空字串選項 `{ text: '' }`。切換題型為「問答題（essay）」時（[QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx) 的 `<select>` onChange）只改了 `type`／`answer_indices`，**沒清掉那些空選項**。存檔時後端 `QuizOptionSchema` 的 `text.min(1)` 對空選項報 `String must contain at least 1 character(s)`（400）。
- [x] **根因二（存檔正規化不支援 essay）**：即使繞過空選項，POST/PUT 存檔會把題目丟進 `normalizeQuestions`，其 `GeneratedQuizQuestionsSchema` 要求 `options` **min(2)**，essay 無選項會直接丟例外（500）。
- [x] **修法**：(1) 後端 [quizzes.ts](backend/src/routes/pdfs/quizzes.ts) `SaveQuizBodySchema` 以 `z.preprocess`（`stripEssayOptionFields`）在驗證前把 essay 題的 `options`／`answer_indices` 清空，任何來源（手動切換、匯入 JSON、AI 生成）的殘留選項都不再擋存檔；(2) 新增 essay-aware 的 `normalizeSavedQuestions` 供 POST/PUT 存檔用（essay 強制無選項與正解、選擇題照舊正規化 answer_indices），不再走要求 ≥2 選項的生成用 schema；(3) 前端切題型為 essay 時清空選項、切回選擇題時補回空白選項。
- 驗證：前端 `tsc`＋`vite build`、後端 `tsc` 通過；後端新增測試「POST /quizzes saves an essay question that still carries blank placeholder options」（帶 4 個空選項的 essay 回 201、儲存後 options／answer_indices 皆為空）＋既有測驗測試共 27/27 全綠。分支 `fix/essay-question-save`，已 merge 回 master。

## 測驗問答題：加上 App 內即時相機拍照作答（使用者要求，2026-07-18）★ 使用者要求，不計入計數

使用者要求：測驗功能加上問答題（essay）功能，答案請學生寫在紙上後再用相機拍攝。

- 現況盤點：問答題功能其實**已存在**且完整——後端有 AI 視覺閱卷（[quizEssayGrading.ts](backend/src/services/quizEssayGrading.ts)）、上傳路由（`POST /quizzes/:quizId/essay-answers`）、老師覆核改分；前端有出題（題型選單「問答題」＋參考答案）、學生 [EssayAnswerUploader.tsx](frontend/src/components/EssayAnswerUploader.tsx) 拍照上傳、老師 [EssayAnswersPanel.tsx](frontend/src/components/EssayAnswersPanel.tsx) 閱卷。**唯一缺口**：學生端上傳用 `<input capture="environment">`，只有手機會叫出相機，桌機／筆電會退化成「選檔案」、沒有即時相機——經與使用者確認，方向為「加 App 內即時相機」。
- [x] **即時相機**：`EssayAnswerUploader` 新增 getUserMedia 拍照路徑（優先後鏡頭 `facingMode: { ideal: 'environment' }`）——「開啟相機」顯示即時 `<video>` 預覽，「拍照」把當前影格畫到 canvas、`toBlob` 轉 JPEG File。相機拍的與「選擇檔案」選的照片累積到同一份清單、可逐張移除，最後一起走既有 `uploadEssayAnswer` 上傳。關閉／卸載時停止串流並釋放 object URL；相機不支援／被拒絕有明確退回提示（仍可用選檔）。手機維持原體驗。
- [x] i18n：新增 `quiz.essay.pickFile`／`cameraOpen`／`cameraCapture`／`cameraClose`／`cameraUnsupported`／`cameraDenied`／`removePhoto`（zh-TW／en）。
- 驗證：前端 `tsc`＋`vite build`＋i18n 24/24 通過。相機為瀏覽器裝置行為，實機拍照上傳待真實裝置驗證。分支 `feat/essay-in-app-camera`，已 merge 回 master。

## 頁面評論：放寬長度上限＋可調字型大小（使用者要求，2026-07-18）★ 使用者要求，不計入計數

使用者回報：(1) 頁面評論有長度限制，無法完整顯示內容；(2) 評論字型偏小，請加上字型大小的選擇。

- [x] **長度上限**：評論字數上限原為 **2000**，較長內容（尤其把「AI 導師」問答存成評論）會被截斷、無法完整保留。放寬至 **20000**，仍保留上限以防濫用。後端 [comments.ts](backend/src/routes/pdfs/comments.ts) 抽出 `MAX_COMMENT_LENGTH` 常數（`CreateCommentBodySchema`／`PatchCommentBodySchema` 共用）；前端新增共用常數 [commentLimits.ts](frontend/src/lib/commentLimits.ts) 的 `MAX_COMMENT_LENGTH`，[PlayPageSidebar.tsx](frontend/src/pages/play/PlayPageSidebar.tsx) 的新增／編輯 `maxLength` 與長度提示、[PageAskPanel.tsx](frontend/src/pages/play/PageAskPanel.tsx) 存筆記的截斷點都改用之（前後端數字一致，避免「前端擋不住、後端 400」）。
- [x] **字型大小選擇**：評論列表原寫死 `text-[11px]`。加入 A－／A＋ 字級控制（11–24px、預設 13、存 localStorage，比照 Notebook 面板 `changeFontSize` 模式），以 inline `fontSize` 套用到每則評論卡片與輸入框；頁碼／作者／時間等中繼資料改用 `em` 相對字級隨之縮放，`MarkdownMath` 內容本就以相對字級渲染故一併縮放。新增 i18n 鍵 `commentsFontSize`／`commentsFontSmaller`／`commentsFontLarger`（zh-TW／en）。
- 驗證：前後端 `tsc` 通過；前端 `vite build`＋全套 825/825 通過；後端新增測試「POST accepts long text up to the raised limit and rejects beyond it」（5000 字接受、20001 字回 400），page-comments／comments-csv／page-comments-all 共 28/28 通過。分支 `feat/comment-length-and-fontsize`，已 merge 回 master。

## 測驗修改：AI 改題不再整組覆寫，只更新指定題目（使用者要求，2026-07-15）★ 使用者要求，不計入計數

使用者要求：修改現有測驗時，有時會把原有測驗全部刪除；請改成只讓大模型傳回要修改哪些題目，並只更新這些題目。

- [x] **根因**：`POST /api/pdfs/:id/quizzes/generate`（[quizzes.ts](backend/src/routes/pdfs/quizzes.ts)）不論建立或修改，都讓 LLM 依 `existing_questions` 重寫**整份**題目列表（`{title, questions}`），前端 [QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx) 的 `handleGenerate` 再 `setQuestions(generated.questions)` 全量取代。老師只想改幾題時，LLM 常回傳較短或改寫過的整組，未被輸出的題目就被「刪掉」。
- [x] **修法**：generate 路由改為在 `existing_questions` 非空（＝修改既有測驗）時走 **patch 模式**——system prompt 要求 LLM「只」輸出要新增或修改的題目與要刪除的題目 id，回傳 `{title, changed_questions[], removed_question_ids[]}`（新 schema `QuizEditResponseSchema`）。後端以 `mergeEditedQuestions()` 併回既有列表：`changed_questions` 內帶既有 id 者就地更新該題、帶空/新 id 者視為新增附加於末；`removed_question_ids` 刪除；**其餘題目（含 generate schema 無法表達的 essay 問答題）原樣、原位保留**。建立模式（無既有題目）行為不變。API 契約仍為 `{title, questions}`、合併在後端完成，故前端無需改動。
- [x] 重構：抽出 `normalizeGeneratedQuestion(q, id)` 供 `normalizeQuestions` 與合併共用；`nextFreeId()` 為新增題目配不衝突的 `q<n>` id。
- 驗證：後端 `tsc`、前端 `tsc` 通過；新增測試「edits an existing quiz by patch」（改寫 q2、刪 q3、加一新題，q1 與 essay q4 原樣保留）通過，quizzes 測試 26/26 全綠。完整後端套件 1463/1466（2 個 `pages-api` 的 share/sync 失敗經確認在 master 上即已存在、與本改動無關）。分支 `feat/quiz-edit-partial-update`，已 merge 回 master。

## 測驗入口：「進入測驗」按鈕在淺色模式文字對比不足（使用者回報，2026-07-13）★ 修 bug，不計入計數

使用者回報：進入測驗（入口按鈕）在淺色模式字的對比不足。

- [x] **根因**：header 的「測驗生成」（[PlayPageHeader.tsx](frontend/src/pages/play/PlayPageHeader.tsx)）與 sidebar 的「進入測驗」（[PlayPageSidebar.tsx](frontend/src/pages/play/PlayPageSidebar.tsx)）兩顆測驗入口按鈕都用 `text-fuchsia-100` 且無 `dark:` 變體，但兩者都位於 `bg-surface`——淺色模式為白底。近白的 fuchsia 文字疊在半透明 `bg-fuchsia-500/15` 藥丸底（≈#f9e3fd on white）上，實測對比僅 **1.04:1**，幾乎看不見。
- [x] **修法**：改用專案既有的主題化強調藥丸樣式 `text-fuchsia-700 dark:text-fuchsia-200`（比照 [AnimationEditorTab.tsx](frontend/src/pages/play/AnimationEditorTab.tsx)／[PlayPageSlidePanel.tsx](frontend/src/pages/play/PlayPageSlidePanel.tsx)）。以 WCAG 公式驗證：淺色 **5.25:1**、深色 **8.58:1**，皆過 AA（≥4.5）。
- 驗證：前端 `tsc`＋`vite build` 通過；對比比值以 WCAG 相對亮度公式數值計算確認。分支 `fix/quiz-entry-light-contrast`，已 merge 回 master。
- 備註：測驗頁本身（[QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx)）整頁寫死深色（`bg-slate-950`＋slate 系、零語意 token），不隨主題切換，故在淺色 app 中呈深色但內部對比一致；若要讓該頁也支援淺色主題（改用語意 token）屬較大範圍的後續優化。

## 測驗入口：follower（唯讀學生）header「測驗生成」被禁用而進不去測驗頁（使用者回報，2026-07-13）★ 修 bug，不計入計數

使用者回報：follower 的「生成測驗」入口是 disable 的，根本進不去測驗頁面。

- [x] **根因**：header 的測驗入口（[PlayPageHeader.tsx](frontend/src/pages/play/PlayPageHeader.tsx)）是「導航到測驗頁」的 `Link`，卻被放進「生成」按鈕群組、套用了和「生成影片／改圖風格」相同的 `isReadOnlyProcessing` 禁用（`pointer-events-none opacity-40`）。`isReadOnlyProcessing = 生成中 || shareIsReadOnly`，而唯讀分享進來的學生（follower）恰是 `shareIsReadOnly=true`，於是入口被禁用。學生作答的另一條路——[PlayPage.tsx](frontend/src/pages/PlayPage.tsx) 的自動導航——又只在 `imageOnlyFullscreen`（全螢幕播放）模式才觸發，因此非全螢幕的學生兩條路都不通，完全進不去測驗頁。
- [x] **修法**：header 測驗入口不再隨 `isReadOnlyProcessing` 禁用，改為只在缺 `pdfId` 時禁用（比照 sidebar 的「進入測驗」入口 [PlayPageSidebar.tsx](frontend/src/pages/play/PlayPageSidebar.tsx)）。唯讀學生進入測驗頁只會看到作答／複習介面（QuizBuilderPage 內部本就以 `canEditQuiz` 把關編輯功能），不會誤生成測驗。
- 驗證：前端 `tsc`＋`vite build` 通過（純 UI 條件改動，無對應單元測試；唯讀分享實機情境待真實使用驗證）。分支 `fix/follower-quiz-entry-enabled`，已 merge 回 master。
- 備註：header 標籤仍為「測驗生成」，對學生語意略不精準（sidebar 另有語意正確的「進入測驗」入口）；若要可再依權限顯示不同標籤，屬後續優化。

## 測驗監考：閒置學生從 master 作答名單消失（使用者回報，2026-07-13）★ 修 bug，不計入計數

使用者回報：學生停止作答一陣子後會從 master 的作答名單中消失；應讓所有進入過作答畫面的學生在測驗結束前都留在名單上。

- [x] **根因**：後端 [sync.ts](backend/src/routes/pdfs/sync.ts) 的 `pruneExpiredClients` 在 client 超過 30 秒（`CLIENT_TTL_MS`）沒輪詢時，會連同 `quizProgress` 一併刪除。學生分頁被背景節流（切走正是違規/鎖定情境）、關閉分頁或斷線都會停止輪詢，30 秒後就從名單上消失，老師看不到該學生、也無法按「允許重新進入」。
- [x] **修法**：新增 `deleteQuizProgressUnlessActive`——`pruneExpiredClients` 與 `/sync/leave` 只在進度**不屬於進行中測驗**時才刪除；進行中測驗的進度生命週期改由測驗本身管理（開始/切換測驗、`quiz_session_reset`、`resetSyncMode` 原本就會 `quizProgress.clear()`），故測驗結束照常清空、不跨輪外洩。
- 驗證：後端 `tsc`；新增 `sync-quiz-progress-persist` 測試 3/3（TTL 逾時仍在名單、`/sync/leave` 仍在名單、測驗結束照常清空），連同既有 sync 測試（prune-per-client-state／round-reset／attendees）共 14/14 通過（需 `--test-force-exit`）。分支 `fix/quiz-progress-persist-until-end`，已 merge 回 master。

## 測驗監考：測驗結束後進度回報翻回「作答中」導致無法解鎖（使用者回報，2026-07-13）★ 修 bug，不計入計數

使用者回報：測驗模式學生離開兩次被鎖定後，master 端會出現「允許重新進入」；但學生停在「本次測驗已結束」畫面再按鍵，master 端會翻回「作答中」，而學生端仍被鎖死進不去。

- [x] **根因**：學生端自動進度回報 effect（[QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx)）以「已答題數 ≥ 總題數」重算 `submitted`。鎖定強制交卷後，若 effect 因 `focus`/`visibilitychange` 重抓測驗清單（`activeQuiz` 物件換新）而重新執行，未答完的學生會被重算為 `submitted:false` 並覆寫回報——master 端翻回「作答中」，「允許重新進入」按鈕（原本只在已交卷時顯示）消失，學生端 localStorage 鎖定仍在，形成死結。
- [x] **修法一（學生端）**：`quizProctor.ts` 新增純函式 `isQuizSessionEnded(sessionKey)`（被鎖定或已完成離開即為已結束）；進度回報 effect 在本次測驗已結束時直接跳過，不再處理按鍵/重新整理引發的回報。老師允許重新進入時 `clearQuizProctorState` 清旗標，回報自動恢復。
- [x] **修法二（master 端）**：「允許重新進入」按鈕改為作答中也顯示（不再限已交卷），即使狀態已被翻掉也能救援。
- 驗證：前端 `tsc`、`quizProctor` 測試 8/8（含新增 1 組）、全套測試 823/823、`vite build` 通過。分支 `fix/quiz-proctor-ended-progress-flip`，已 merge 回 master。

## 簡報改寫即時同步：通知所有客戶端並自動更新目前頁（使用者要求，2026-07-10）★ 使用者要求功能，不計入計數

使用者要求：當簡報被改寫時通知所有客戶端；若剛好改在客戶端目前所在頁面，則自動更新畫面。經確認的行為：目前頁被改寫且正在播放語音時，圖/字幕立即更新但**不打斷語音**（新語音下次進入該頁才生效）；**非目前頁**被改寫時完全不驚動目前畫面（不通知）。

- [x] **後端**：`PdfDetailPage` 序列化加入每頁 `updated_at`（作為 per-page cache-bust 鍵）；新增輕量 `GET /api/pdfs/:id/revision`（回 `{updated_at, page_count, status}`，與 detail 相同讀取守門，含 share token），供客戶端低頻輪詢偵測改寫。所有內容改寫路由本就會 bump `pdfs.updated_at`，故為可靠聚合訊號。
- [x] **前端**：圖片/音訊 cache-bust 由「deck 層級 `updated_at`」改為「該頁自己的 `updated_at`」——主投影片圖與音訊版本鍵改用 `currentPage.updated_at`，側邊縮圖維持 deck 層級（避免換頁時全部縮圖重抓）。新增 `useLiveContentUpdate` hook：可見且 ready 時每 6 秒輪詢 `/revision`，deck `updated_at` 變化即背景重抓 detail（`reloadDetailContent`，不覆寫標題/標籤等編輯中欄位）。因音訊 effect 只依 `page_number`、per-page bust 只在該頁 `updated_at` 變時換 URL，故僅真正改動的頁會刷新、語音不被中斷。
- 驗證：前後端 `tsc` 通過；後端 revision 3/3＋detail-permission 92/92；前端 811/811＋vite build 通過。分支 `feat/live-content-update`。

## 合輯簡報：多份簡報整合＋跨簡報生成測驗（使用者要求，2026-07-10）★ 使用者要求功能，不計入計數

使用者要求：原本生成測驗只能用一份簡報。設計一個方法讓使用者在首頁選多份簡報，生成一份「合輯簡報」，其每一頁是一份來源簡報的摘要與指向該簡報的連結；用這份合輯簡報生成測驗時，會使用所有來源簡報的內容來出題。

- [x] **後端資料模型**：`pages` 新增 `link_pdf_id TEXT`（idempotent migration，非 FK——合輯需在來源被刪後仍存活）；`pdfs.source_type` union 擴充 `'collection'`；`PageRow.link_pdf_id`／`PdfDetailPage.link_pdf_id`＋`link_pdf_title`（前後端型別同步）；detail SELECT 帶出新欄；`shared.ts` 序列化解析每頁連結來源標題。
- [x] **後端端點** `POST /api/pdfs/collections`（`registerCollectionRoutes`）：驗證每份來源讀取權限→建立 `source_type='collection'` 新簡報→每份來源以 LLM 產生 3-5 句摘要為一頁（封面複製來源第一頁圖、摘要寫入 text/script、`link_pdf_id` 指向來源）。LLM 失敗以標題退回。
- [x] **跨簡報測驗聚合**：`quizzes/generate` 的 `readQuizContext` 偵測 `source_type='collection'` 時，改為聚合所有 `link_pdf_id` 來源的完整內容（依來源數平均分配並整體上限 60000 字）；`generate-quiz-question`（單題）於合輯頁改用連結來源內容。
- [x] **前端**：API `createCollection`；首頁批次工具列（已選 ≥1 份）新增「生成合輯簡報」按鈕，完成後導向新合輯播放頁；PlayPage 於有 `link_pdf_id` 的頁面顯示「🔗 開啟原簡報」連結（連至來源播放頁）。新增 zh-TW/en 各 5 個 i18n 鍵。
- 驗證：前後端 `tsc` 通過；i18n parity/nonempty 27 測試全綠；後端 from-pages／generate-quiz-question／quizzes 回歸測試通過。分支 `feat/collection-presentation-quiz`。

## Jupyter Notebook 整合（使用者要求 /loop，2026-07-07）★ 使用者要求功能，不計入計數

使用者以 `/loop` 要求：依 [docs/jupyter-integration-plan.md](docs/jupyter-integration-plan.md) 逐步完成 Jupyter 整合（一頁＝一個 `.ipynb`＝一個 kernel、一次顯示一個 cell、可就地執行、結果寫回 `.ipynb`）。分階段推進，每階段一個獨立分支。

- [x] **階段 0：後端資料模型基礎**（計畫 §2.3 核心）。`SlideRenderType` 增 `'notebook'`（前後端型別同步）；`pages` 新增 `notebook_path TEXT` 欄位（比照 `animation_spec_path` 的 idempotent migration）；`PageRow.notebook_path`／`PdfDetailPage.notebook_url`；detail SELECT 帶出新欄；`shared.ts` 序列化保留 `render_type='notebook'` 並輸出 `notebook_url`；`loadExportedAnimations` 收斂為只取 `gsap-image`，避免 notebook 的 render_type 被寫進 `animations.json` 而讓 import 的 zod enum 拒絕（notebook 匯出屬後續階段）。
    - 驗證：前後端 `tsc` 通過；`detail-permission`（92 子測試）、`page-animation`（123 子測試）全綠；`add-pages-metadata-resync` 通過。分支 `feat/notebook-render-type-model`，已 merge 回 master。
- [x] **階段 1a：後端設定 ＋ 連線端點**（計畫 §2.1／§2.2）。config 新增 `JUPYTER_ENABLED`（預設 false，整功能隱藏至營運者開啟）／`JUPYTER_BASE_URL`（空＝同源＋`NB_PREFIX`）／`JUPYTER_TOKEN`（僅 dev/desktop）。新增 `GET /api/jupyter/connection`（session 保護）：停用時 404、未登入 401，否則回 `{ enabled, baseUrl, wsUrl, nbPrefix, token }`；token 只在顯式 URL（dev/desktop）模式回，同源正式環境靠 cookie 回空字串（不寫進前端 bundle）。`deriveWsUrl` 做 http→ws／https→wss。
    - 驗證：`jupyter-connection` 測試 5/5（deriveWsUrl、停用 404、未登入 401、同源無 token 形狀、dev/desktop URL+token 形狀）；後端 `tsc` 通過。分支 `feat/jupyter-connection-endpoint`，已 merge 回 master。
- [x] **階段 1b：`.ipynb` 資產 CRUD**：`GET/PUT /api/pdfs/:id/pages/:n/notebook`（取／存 nbformat JSON，account 隔離，比照 page-operations／animation spec 路由），並在寫入時同步 `pages.notebook_path`／`metadata.json`。
    - **驗證服務** [notebookAsset.ts](backend/src/services/notebookAsset.ts)：`validateNotebook`（zod `.passthrough()` 保留 `outputs`／`execution_count`／`kernelspec` 等所有欄位，只驗證 `cells` 陣列、cell_type∈{code,markdown,raw}、`source`、必要頂層鍵，並補 `nbformat`/`nbformat_minor`/`metadata` 預設值）＋大小上限（`MAX_NOTEBOOK_BYTES` 10MB／`MAX_NOTEBOOK_CELLS` 1000）；`defaultNotebook`（單一空 code cell）／`parseStoredNotebook`。`.ipynb` 是 notebook 頁的真相來源，故驗證刻意寬鬆且無損。
    - **路由** [notebook.ts](backend/src/routes/pdfs/notebook.ts)：`GET`（`canReadPdf`，無檔時回 defaultNotebook，`no-store`；解析優先用 `notebook_path` 欄位再退回 `<page_uid>.ipynb`，比照 animation spec 對 ZIP import 改 uid 的處理）／`PUT`（`canEditPdf`，寫 `.ipynb`→更新 DB `render_type='notebook'`＋`notebook_path`→best-effort 同步 `metadata.json`）。於 [index.ts](backend/src/routes/pdfs/index.ts) 註冊。
    - **一致性**：`PdfMetadataPage` 增 `render_type`／`notebook_path`（[types.ts](backend/src/types.ts)）；`rebuildAddPagesMetadataFromDb`（[addPagesFromPrompt.ts](backend/src/worker/addPagesFromPrompt.ts)）SELECT 帶出並映射兩欄，使 metadata resync 與 DB 保持一致。新增 storage helper `pageNotebookPath`。
    - 驗證：`notebook-asset` 8/8（驗證純函式 4＋路由 CRUD：GET 預設、PUT 寫檔/翻 render_type/同步 DB+metadata/無損往返/detail 帶 notebook_url、400 非法、account 隔離含 share token 讀寫）、`add-pages-metadata-resync` 回歸 2/2、後端 `tsc` 通過。分支 `feat/notebook-asset-crud`，已 merge 回 master。
- [x] **階段 1c（前端）**：`NotebookPanel` 單 cell 視圖（捲軸容器、command/edit 雙模式）＋`@jupyterlab/services` 連線 hook（lazy-load）＋`↑`/`↓` 切 cell、`Ctrl/Shift+Enter` 執行；在 `SlideRenderer` 的 `renderType` 分流新增 `notebook` 分支。（子項 1c-i–1c-iii 全部完成，見下。）
    - [x] **1c-i：互動式 nbformat 核心純函式** [nbformatModel.ts](frontend/src/lib/nbformatModel.ts)（計畫 §3.2／§5）：`parseNbNotebook`（無損保留完整 nbformat 供寫回、malformed 退回預設）／`cellText`／`clampCellIndex`（`↑`/`↓` 導覽）／`applyIopub`＋`iopubToOutput`（把執行時串流的 iopub 訊息 reduce 成 nbformat outputs，同名 stream 併接、`clear_output` 清空、非輸出訊息略過、全程 immutable）／`withCellExecution`／`clearCellOutputs`／`clearAllOutputs`（寫回用不可變更新）／`displayOutput(s)`（每個 output 選最豐富可呈現 MIME：image→html→latex→plain，stream/error）。有別於既有唯讀 `notebook.ts`（lossy 顯示用），此模型無損以支援編輯/執行寫回。驗證：`nbformatModel` 13/13、前端 `tsc` 通過。分支 `feat/notebook-nbformat-model`，已 merge。
    - [x] **1c-ii：`NotebookPanel` 單 cell 顯示 ＋ SlideRenderer 分流 ＋ 接線**（計畫 §3.2／§3.3）：[NotebookPanel.tsx](frontend/src/components/slide/NotebookPanel.tsx) 單 cell 視圖（固定高度捲軸容器、`↑`/`↓` 切 cell 並 `stopPropagation`＋`preventDefault` 不干擾全域 `Space`/`←`/`→` 換頁、頁腳顯示 `cell N/總數·型別`＋上下鈕、markdown 走 `MarkdownMath`、code 顯示原始碼＋以 `displayOutputs` 呈現儲存的 outputs、error/image/latex 分類）；API [fetchPageNotebook](frontend/src/lib/api/pdfs.ts)／`savePageNotebook`（GET 帶 `?share=`）；[SlideRenderer](frontend/src/components/slide/SlideRenderer.tsx) 加 `pdfId`／`pageNumber`／`shareToken` props，於所有 hooks 之後（避免 hook 順序改變）新增 `renderType==='notebook'` 分支渲染 `NotebookPanel`，缺 pdfId/pageNumber 時安全退回圖片；`PlayPageSlidePanel`／`PlayPageFullscreen`（兩處）傳入 `currentShareToken`。i18n `play.notebook.*` 7 鍵（zh-TW／en）。驗證：前端 `tsc`、i18n parity 38/38、`vite build` 通過。分支 `feat/notebook-panel-view`，已 merge。
    - [x] **1c-iii-a：連線層可測核心**（計畫 §1／§2.2）：純函式 [jupyterConnection.ts](frontend/src/lib/jupyterConnection.ts)——`resolveJupyterUrls`（顯式 URL 模式直接用；空字串＝同源，以 origin＋`nbPrefix` 組 baseUrl、`http→ws`／`https→wss` 推 wsUrl）／`httpToWs`／`iopubMessageFrom`（把 `@jupyterlab/services` 風格的 raw kernel 訊息 `{header.msg_type, content}` 映射成 `nbformatModel` 的 `IopubMessage` 供 `applyIopub` reduce，與重相依解耦故可單元測試）／`kernelStatusFrom`（status 訊息取 `execution_state` 供狀態列）；API client [fetchJupyterConnection](frontend/src/lib/api/jupyter.ts)（打 `GET /api/jupyter/connection`）。驗證：`jupyterConnection` 6/6、前端 `tsc` 通過。分支 `feat/jupyter-kernel-core`，已 merge。
    - [x] **1c-iii-b：`useJupyterKernel` hook ＋ cell 執行 ＋ 執行結果寫回**（計畫 §1.2／§1.3；使用者授權安裝相依）：加相依 `@jupyterlab/services@^7.6.1`（前端 workspace）。[useJupyterKernel.ts](frontend/src/components/slide/useJupyterKernel.ts)——`import('@jupyterlab/services')` 動態 lazy-load（vite code-split，不進主 bundle）、`fetchJupyterConnection`→`resolveJupyterUrls`→`ServerConnection.makeSettings`、**module-level per-file kernel registry**（`${pdfId}:${pageNumber}` 跨頁保暖，離開整頁才 shutdown）、`requestExecute` 的 `onIOPub` 經 `iopubMessageFrom`→回呼；`statusChanged`／`kernelStatusFrom` 供狀態列。[NotebookPanel](frontend/src/components/slide/NotebookPanel.tsx)：deck `access_level==='edit'`（新增 `editable` prop、由 SlideRenderer `notebookEditable` 從兩處播放檢視傳入）時，`Ctrl/⌘+Enter` 執行當前 code cell、`Shift+Enter` 執行並切下一個、頁腳「▶ 執行」鈕；執行時以 `applyIopub` 即時累積輸出顯示，完成後 `withCellExecution` 併回並經 `savePageNotebook` 寫回 `.ipynb`（同時涵蓋 1c-iii-c／1d-iii）。唯讀觀看者不連 kernel、不可執行（§4 安全）。i18n `play.notebook.*` 執行/kernel 狀態 8 鍵。驗證：前端 `tsc`＋i18n parity 38/38＋`vite build`（@jupyterlab/services 切出 lazy chunk）通過；純核心 `jupyterConnection` 6/6、`nbformatModel` 13/13 已涵蓋執行訊息與寫回邏輯。**端到端 kernel 執行需啟動 Jupyter server＋設 `JUPYTER_ENABLED`/`JUPYTER_BASE_URL`/`JUPYTER_TOKEN` 手動驗證**（測試 server 已備：Anaconda `jupyter server`）。分支 `feat/jupyter-kernel-execute`，已 merge。
    - [x] **1c-iii-c／1d-iii：執行結果寫回 `.ipynb`**（併於 1c-iii-b）：每次執行完成把 outputs＋execution_count 經 `savePageNotebook` PUT 寫回（後端 phase 1b 端點同步 DB/metadata）。
- [x] **階段 1d**：無音訊頁處理（TTS／播放計時／就緒判定把 `render_type==='notebook'` 視為無語音頁略過）；執行結果即時寫回 `.ipynb`。（1d-i TTS 略過、1d-ii 不自動換頁、1d-ii-c 不載入 audio、1d-iii 寫回全部完成；**唯 1d-ii-b 同步/上課模式的互動頁行為待接真實 kernel 後實機觀察**。）
    - [x] **1d-i：TTS 產生略過 notebook 頁**（計畫 §2.3）：[synthesizeAudio](backend/src/worker/steps/synthesizeAudio.ts) 選頁 query 帶出 `render_type`，對 `render_type==='notebook'` 的頁在 queue 內短路為 benign skip（`skipped:true`、`error:null`、不呼叫 TTS、不寫音檔），避免 notebook 頁被當成「缺音訊待產生」而觸發 TTS 或標記失敗。驗證：`synthesize-audio-notebook` 1/1（seed 純 notebook 頁→skipped 無 error 無音檔、progress 回報 skip）、後端 `tsc` 通過。分支 `feat/notebook-silent-tts`，已 merge。
    - [x] **1d-ii：notebook 頁不自動換頁、不殘留前頁音訊**（計畫 §2.3）：`PlayPage` 的「換頁時交換音訊 src」effect 原本在 `!currentPage.audio_url` 時提早 return，導致落在 notebook（無音訊）頁時仍留著前一頁的 `<audio>` src——若正在播放，前頁音訊播畢會觸發 `handleEnded`→自動換頁，把互動的 notebook 頁自動跳過。改為：無 `audio_url` 時主動 `pause()`＋`removeAttribute('src')`＋`load()`＋重置 time/duration/error 並使 token 失效（擋競態 retry），使 notebook 頁不播放、不觸發 `ended`、不自動換頁，停在該頁等待手動操作。總時長統計 `sumAudioDurationSeconds` 本就忽略 null，notebook 頁自然排除（無需改）。驗證：前端 `tsc`＋`vite build` 通過（互動頁自動換頁行為屬 effect 邏輯，實機播放待真實使用驗證）。分支 `fix/notebook-no-audio-autoadvance`，已 merge。
    - [x] **1d-ii-c：notebook 頁一律不載入 audio**（使用者對話要求，2026-07-08）：1d-ii 只在 `!audio_url` 時清掉 `<audio>`，但用「轉成 Notebook」把一頁翻成 notebook 後，該頁在 DB/detail 仍帶著舊 `audio_url`，於是換頁時 `<audio>` 仍載入並播放前身的旁白。新增純函式 [pageAudio.ts](frontend/src/lib/pageAudio.ts) `playablePageAudioUrl(page)`：`render_type==='notebook'` 一律回 `null`（不論是否殘留 `audio_url`），比照後端 `synthesizeAudio` 的 TTS skip。`PlayPage` 5 個載入路徑（換頁交換 src、下一頁 prefetch、`handleRetry`、`onError`／`onplay` catch 的 `scheduleAudioReload`）全部改走此 helper，故 notebook 頁不 attach、不 prefetch、不 retry audio。驗證：`pageAudio` 3/3、前端 `tsc`＋`vite build` 通過（實機播放待真實使用驗證）。分支 `fix/notebook-no-audio-load`，已 merge 回 master。
    - [ ] 1d-ii-b（後續）：`playbackReadiness.ts` 動畫就緒判定目前僅涉圖片/逐字稿觸發，notebook 頁無動畫故不受影響；待接 kernel 後再一併檢視互動頁在同步/上課模式的行為。
    - [x] 1d-iii：執行結果即時經 `savePageNotebook` 寫回 `.ipynb`（已於 1c-iii-b 完成）。
- [x] **階段 2**：完整輸出（markdown/raw cell、image/html/latex、kernel 狀態列、重啟/清除）。（子項 2a 重啟/清除＋狀態列、2b-i ANSI traceback、2b-ii sandbox HTML 全部完成。）
    - [x] **2a：kernel 重啟／清除輸出 ＋ 狀態列**（計畫 §1.1／§1.3）：`NotebookPanel`（editable 時）新增工具列「⟳ 重啟 kernel」「清除輸出（當前 cell）」「清除全部輸出」——重啟接 `useJupyterKernel.restart()`、清除接純函式 `clearCellOutputs`／`clearAllOutputs`（已測）並經 `savePageNotebook` 寫回；頁腳 kernel 狀態列（連線中／就緒／執行中／無法連線）已於 1c-iii-b 具備。i18n 3 鍵（restart／clearOutputs／clearAllOutputs）。markdown／raw cell 與 image/latex 輸出已由 `CellBody`／`displayOutputs` 呈現。驗證：前端 `tsc`＋i18n 38/38＋`nbformatModel` 13/13＋`vite build` 通過。分支 `feat/notebook-kernel-controls`，已 merge。
    - [x] **2b-i：ANSI traceback 上色**（計畫 §1.1「error 顯示 traceback，ANSI 上色可後續加」）：純函式 [ansi.ts](frontend/src/lib/ansi.ts)——`parseAnsi`（解析 SGR escape：前景色 30–37／90–97 亮色映射基礎色、bold 1／22、reset 0／空、39 清色，其餘 escape 剝除，回傳 `{text,color?,bold?}` 段陣列）／`stripAnsi`。`NotebookPanel` 的 error OutputBlock 以 `AnsiText`（色碼→Tailwind class）渲染 traceback，取代原本連 ANSI 亂碼一起 pre 的做法。驗證：`ansi` 7/7、前端 `tsc`＋`vite build` 通過。分支 `feat/notebook-ansi-traceback`，已 merge。
    - [x] **2b-ii：HTML 輸出改走 sandbox iframe**（計畫 §1.1；使用者要求 /loop，2026-07-08）：notebook 的 `text/html` 輸出（pandas 表格、plotly、repr HTML）原以逸出文字顯示，改為在 `<iframe sandbox="allow-scripts">`（**無** `allow-same-origin`）內渲染，任意內嵌 markup／script 於 opaque origin 執行、碰不到父頁／cookie／storage（與自訂腳本動畫沙箱同款隔離）。純函式 [notebookHtmlSandbox.ts](frontend/src/lib/notebookHtmlSandbox.ts) `buildNotebookHtmlSrcDoc`（把片段原樣嵌入最小主題中性文件，內嵌 script 量測 `scrollHeight` 並 postMessage 回父層）＋共用常數 `NOTEBOOK_HTML_HEIGHT_MESSAGE`；`NotebookPanel` 新增 `NotebookHtmlOutput` 元件監聽高度訊息（以 `event.source` 比對來源）自動撐高 iframe、`OutputBlock` 的 `html` 分支改用之。驗證：`notebookHtmlSandbox` 4/4、前端 `tsc`＋`vite build` 通過（sandbox 內實際渲染待真實 notebook 輸出驗證）。分支 `feat/notebook-html-sandbox-2bii`，已 merge 回 master。
- [x] **階段 3**：cell 內容編輯、語法 highlight（CodeMirror）。（子項 3a textarea 雙模式編輯、3b CodeMirror 語法 highlight 全部完成。）
    - [x] **3a：cell 內容編輯（textarea＋command/edit 雙模式）**（計畫 §1.2／§3.1）：純函式 `withCellSource`（[nbformatModel.ts](frontend/src/lib/nbformatModel.ts)，immutable、越界 no-op，含測試）。`NotebookPanel`（editable）command/edit 雙模式：command 下 `Enter` 進入編輯、`↑`/`↓` 切 cell；edit 下顯示 `<textarea>`（自動聚焦、隨行數增高）、`Esc` 或「✓ 完成」提交存回、其餘鍵交給 textarea；雙擊 cell 亦可編輯；切換 cell／執行前會先提交草稿。執行（Ctrl/⌘/Shift+Enter）在編輯中會先 commit draft 再跑最新原始碼。i18n 5 鍵。驗證：`nbformatModel` 14/14、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-cell-edit`，已 merge。
    - [x] **3b：CodeMirror 語法 highlight**（使用者授權安裝相依，2026-07-08）：code cell 編輯模式的 textarea 換成 CodeMirror 6（Python 模式、行號、JupyterLab 同款），以 `React.lazy` 動態載入切成獨立 chunk（`codeMirrorEditor-*.js` 471KB/gzip 158KB，不進主 bundle）；markdown cell 維持 textarea，textarea 亦作為 chunk 載入中的 Suspense fallback。CodeMirror 刻意不綁 `Ctrl/⌘+Enter`／`Shift+Enter`／`Esc`，使其冒泡到 `NotebookPanel` 容器 `onKeyDown`，沿用既有 run／commit-edit 鍵盤模型；編輯器主題以 `MutationObserver` 跟隨 app 的 `html.dark` class。相依 `@uiw/react-codemirror`／`@codemirror/lang-python`／`@codemirror/view`／`@codemirror/state`（前端 workspace）。驗證：前端 `tsc`＋`vite build` 通過（CodeMirror 切出 lazy chunk；實際編輯體驗待真實使用驗證）。分支 `feat/notebook-codemirror`，已 merge 回 master。
- [x] **階段 4**：AI 由主題產生可執行 notebook 頁、匯出時包含 notebook。（4a 匯出/匯入、4b 後端 AI 產生、4b-ii 前端入口、4c 轉成 notebook、4d 單頁 .ipynb 匯入匯出全部完成；**唯真實 cgu gateway 的端到端產生待實機驗證**。）
    - [x] **4a：匯出／匯入包含 notebook 頁**（計畫 §5）：`.ipynb` 檔本已隨 `pdfDir()` 打包，但「這頁是 notebook」記在 `pages.render_type`／`notebook_path`，`import.ts` 重建時不帶到（且重生 `page_uid`）。比照 `animations.json`：[export.ts](backend/src/routes/pdfs/export.ts) 新增 `loadExportedNotebooks`＋`notebooks.json` sidecar；[import.ts](backend/src/routes/pdfs/import.ts) 加 `ImportedNotebookSchema`、`notebooks.json` 入 `SIDECAR_FILES`、依 `page_number` 還原 `render_type='notebook'`／`notebook_path`（`.ipynb` 隨儲存目錄原樣複製故路徑沿用）。驗證：新測 `export-import-notebook` 2/2（`loadExportedNotebooks` 只回 notebook 頁；export→import roundtrip 還原 render_type/notebook_path、`.ipynb` 存活、sidecar 被消費、notebook 端點回還原內容）、既有 export/import 回歸 7/7、後端 `tsc` 通過。分支 `feat/notebook-export-import`，已 merge。
    - [x] **4b：AI 由主題產生可執行 notebook 頁（後端）**（計畫 §5；使用者要求 /loop，2026-07-08）：新增 `POST /api/pdfs/:id/pages/:n/notebook/generate`（`canEditPdf`）。model 回一份刻意收窄、易驗證的大綱（有序 markdown/code cell＋純文字 source），[notebookGeneration.ts](backend/src/services/notebookGeneration.ts) 的 `outlineToNotebook` 轉成真正的 nbformat（code cell 帶空 `outputs`＋`execution_count:null` 故可乾淨執行），寫入前再經 `validateNotebook`。寫回與 PUT 路由共用新抽出的 `writeNotebookForPage`（[notebook.ts](backend/src/routes/pdfs/notebook.ts)），兩者以相同方式翻 `render_type='notebook'`＋resync metadata。純函式核心（`outlineToNotebook`／`buildNotebookGenMessages`／`GeneratedNotebookSchema`）與 LLM 呼叫（`generateNotebookFromTopic`）分離以便單元測試。驗證：`notebook-generation` 5/5（純核心）＋`notebook-generate` 3/3（mock LLM 路由：寫回/翻 render_type、400 空 topic、403 非擁有者）；`notebook-asset`＋`export-import-notebook`＋`add-pages-metadata-resync` 回歸 17/17、後端 `tsc` 通過。分支 `feat/notebook-ai-generate`，已 merge 回 master。
    - [x] **4b-ii：前端 AI 產生入口**（使用者要求 /loop，2026-07-08）：播放頁「投影片管理」工具列新增紫色「AI 產生 Notebook」鈕：`useSlideManagement` 加 `handleGenerateNotebookForCurrentPage`（`window.prompt` 取得主題→`generatePageNotebook` POST `/notebook/generate`→`reloadDetail`），API client [generatePageNotebook](frontend/src/lib/api/pdfs.ts)；經 `PlayPageContext`／`PlayPageSidebar` 接線；i18n 4 鍵（zh-TW／en）。read-only／busy 時 disabled。驗證：前端 `tsc`＋i18n parity 38/38＋`vite build` 通過（真實 cgu gateway 端到端待手動驗證）。分支 `feat/notebook-ai-generate-ui`，已 merge 回 master。
    - [x] **4d：單頁 `.ipynb` 檔匯入／匯出**（使用者對話要求，2026-07-08）：有別於階段 4a 的「整份簡報 ZIP 含 notebook」，這是**單頁 `.ipynb` 檔**的標準 Jupyter 交換，純前端重用既有 GET／PUT notebook 端點。純函式 [notebookFile.ts](frontend/src/lib/notebookFile.ts)：`notebookDownloadFilename`（deck 標題 slug＋`-p<N>.ipynb`）／`serializeNotebookFile`（indent 1＋換行，同後端格式）／`parseNotebookFile`（JSON parse＋基本 shape 檢查，權威驗證仍在後端 `validateNotebook`）。`useSlideManagement` 加 `handleExportCurrentPageNotebook`（`fetchPageNotebook`→Blob 下載，讀取權限即可）＋`handleImportNotebookFile`（讀檔→`savePageNotebook`，需編輯權限、10MB 上限、非法檔提示）。工具列加「匯入 .ipynb」（hidden file input）／「匯出 .ipynb」（僅 notebook 頁可用）鈕；經 PlayPage 傳 `deckTitle`、Context／Sidebar 接線；i18n 9 鍵（zh-TW／en）。驗證：`notebookFile` 4/4、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-ipynb-file`，已 merge 回 master。
    - [x] **4c：手動「轉成 Notebook」UI 入口**（使用者要求，2026-07-08）：在此之前把一頁翻成 notebook 只能靠 API PUT／ZIP import，前端無入口。於播放頁「投影片管理」工具列（新增／多頁／刪除 那排）新增一顆「轉成 Notebook」鈕：`useSlideManagement` 加 `handleConvertCurrentPageToNotebook`（`window.confirm` 後以 `defaultNbNotebook()` 呼叫 `savePageNotebook` PUT，後端端點自動翻 `render_type='notebook'`＋記 `notebook_path`，`reloadDetail` 後 `SlideRenderer` 改用 `NotebookPanel`；原圖片資產保留只是不再呈現）。按鈕在 `isReadOnlyProcessing`／`slideBusy`／無當前頁／該頁已是 notebook 時 disabled。經 `PlayPageContext`／`PlayPageSidebar` 接線；i18n 5 鍵（`play.slideManagement.convertToNotebook*`／`alreadyNotebook`，zh-TW／en）。驗證：前端 `tsc` 通過、i18n parity 38/38、`vite build` 通過（按鈕點擊→翻頁呈現的實機互動待真實使用驗證；底層 `savePageNotebook` PUT 端點已由 phase 1b `notebook-asset` 8/8 涵蓋）。分支 `feat/notebook-convert-ui`，已 merge 回 master。

- [x] **階段 5：後續加強**（2026-07-08 分析既有 notebook 程式後新增；核心階段 0–4 已完成，以下為體驗／一致性強化）。**5a–5e 全部完成。**
    - [x] **5a：sidebar 縮圖標示 notebook 頁**（2026-07-08）：slide 縮圖列表中 notebook 頁與圖片頁在視覺上無從分辨。於 `render_type==='notebook'` 的縮圖右上角加天藍「📓 Notebook」badge，使用者可一眼辨識互動頁。[PlayPageSidebar](frontend/src/pages/play/PlayPageSidebar.tsx) 條件渲染＋i18n 2 鍵（zh-TW／en）。驗證：前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-sidebar-badge`，已 merge 回 master。
    - [x] **5b：總播放時長排除 notebook 頁殘留 audio_duration**（2026-07-08）：一頁轉成 notebook 後其 DB `audio_duration_seconds` 仍在，`regenerate.ts` 重算 `total_audio_duration_seconds` 時會把它算入，與「notebook 頁無語音」（1d）矛盾。新增純函式 [sumPageAudioDurations](backend/src/worker/audioDurationSum.ts)（對 `render_type='notebook'` 頁視為 silent），`regenerate.ts` SELECT 帶 `render_type` 並改用之；`writeNotebookForPage`（[notebook.ts](backend/src/routes/pdfs/notebook.ts)）在翻頁後即時重算 total 並更新 DB＋metadata，使轉成／AI 產生／匯入 notebook 都立即修正快取。驗證：`audioDurationSum` +2（notebook 排除、僅 notebook 回 null）、`notebook-generate` 補斷言（頁變 notebook 後 total→null）、相關回歸 18/18、後端 `tsc` 通過。分支 `fix/notebook-total-audio-duration`，已 merge 回 master。
    - [x] **5c：AI generate 帶入頁面既有內容作 context**（2026-07-08）：後端 generate 端點已支援 `context` 參數（`buildNotebookGenMessages` 附「參考內容」），但前端未帶。`useSlideManagement` 加 `currentPageScript` 參數，`handleGenerateNotebookForCurrentPage` 以 `cleanTranscriptForReview` 清理後的當前頁逐字稿作 context 傳給 `generatePageNotebook`（後端再截斷至 2000 字），使 AI 產生的 notebook 更貼合該頁主題；`PlayPage` 傳入 `scripts[currentPage.page_number]`。驗證：前端 `tsc`＋`vite build` 通過（後端 context 已由 `notebook-generation` 測試涵蓋）。分支 `feat/notebook-generate-context`，已 merge 回 master。
    - [x] **5d：notebook cell 增／刪 UI**（2026-07-08）：原本只能編輯既有 cell。`nbformatModel` 加 `newCell`／`insertCell`／`deleteCell` 純函式（immutable、回下一個選取 index；`deleteCell` 保留 ≥1 cell 且越界 no-op）；[NotebookPanel](frontend/src/components/slide/NotebookPanel.tsx)（editable）工具列加「＋程式碼」「＋Markdown」（於當前 cell 下方插入並選取）「刪除 cell」（confirm、最後一個 cell 時 disabled），皆先以 runCell 的 base-from-draft 模式 commit 進行中編輯再經 `savePageNotebook` 寫回。i18n 4 鍵（zh-TW／en）。驗證：`nbformatModel` 18/18、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-cell-add-delete`，已 merge 回 master。
    - [x] **5e：kernel 執行逾時／連線失敗的使用者提示**（2026-07-08）：kernel 狀態列原本執行中只有靜態「Kernel 執行中…」，執行卡住或異常久時無區別訊號。把狀態列優先順序抽成純函式 [kernelStatusLabelKey](frontend/src/lib/jupyterConnection.ts)（unavailable/error→connecting→slow→busy→ready；回傳精確 i18n key union），`NotebookPanel` 加 `runTimedOut` state＋以執行中 cell 為鍵的 30s 計時器，逾時後狀態列改顯示「仍在執行中…（可重啟 kernel）」。i18n `play.notebook.kernelSlow`（zh-TW／en）。驗證：`jupyterConnection` 7/7（含優先順序與 slow-run）、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-kernel-timeout`，已 merge 回 master。**至此階段 5（5a–5e）全部完成。**

- [x] **階段 6：notebook 編輯器 cell 操作強化**（2026-07-08 依 LOOP.md 第 2 條分析後新增；接續 5d 的 cell 增／刪）。**6a–6e 全部完成。**
    - [x] **6a：cell 上下移動**（2026-07-08）：`nbformatModel` 加純函式 `moveCell`（immutable、回移動後 index、邊界／越界 no-op）；`NotebookPanel` 工具列加 ⬆／⬇ 鈕（端點 disabled），先 commit 進行中編輯、選取跟隨移動的 cell、清除執行中高亮（index 位移），經 `savePageNotebook` 寫回；為避免與既有「切換選取」的 local `moveCell` 撞名，純函式以 `moveCellPosition` 別名匯入。i18n 2 鍵。驗證：`nbformatModel` 20/20、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-cell-reorder`，已 merge 回 master。
    - [x] **6b：cell 型別切換（code ↔ markdown）**（2026-07-08）：`nbformatModel` 加純函式 `changeCellType`（保留 source；code→markdown 去除 `outputs`/`execution_count`，markdown→code 補 runnable 預設；同型別／越界 no-op）；`NotebookPanel` 工具列加「轉為 Markdown」／「轉為程式碼」鈕（依當前 cell 型別變換標籤），先 commit 進行中編輯、離開 code 型別時清執行高亮，經 `savePageNotebook` 寫回。i18n 2 鍵。驗證：`nbformatModel` 22/22、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-cell-type-toggle`，已 merge 回 master。
    - [x] **6c：執行全部 code cell（Run all）**（2026-07-08）：`nbformatModel` 加純函式 `codeCellIndices`（依序回所有 code cell 的 index）；`NotebookPanel` kernel 工具列加「全部執行」鈕，依序執行每個 code cell、以 local `working` 串接（每格寫回對下一格可見）、逐格即時串流輸出、遇第一個出錯的 cell 停止（比照 Jupyter stop-on-error），最後一次寫回 `.ipynb`；執行中或無 code cell 時 disabled。i18n 1 鍵。驗證：`nbformatModel` 25/25、前端 `tsc`＋i18n 38/38＋`vite build` 通過（端到端執行需 `JUPYTER_ENABLED` ＋ Jupyter server 實機驗證）。分支 `feat/notebook-run-all`，已 merge 回 master。**至此階段 6（6a–6e）全部完成。**
    - [x] **6d：複製 cell 原始碼／輸出到剪貼簿**（2026-07-08）：`nbformatModel` 加純函式 `outputsToPlainText`（stream 文字＋result 的 `text/plain`＋error traceback 去 ANSI、退回 `ename: evalue`；純圖片輸出略過）；`NotebookPanel` 頁腳加「複製原始碼」／（code cell 有輸出時）「複製輸出」鈕（`navigator.clipboard`，唯讀觀看者亦可用、best-effort）。i18n 2 鍵。驗證：`nbformatModel` 24/24、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-copy-cell`，已 merge 回 master。
    - [x] **6e：長輸出折疊**（2026-07-08）：巨量 stream 輸出或 traceback 會把固定高度的單 cell 視圖撐爆。純函式 [collapseText](frontend/src/lib/collapseText.ts)（截前 N 行＋回報隱藏行數，fits／maxLines 無效時 no-op）；`NotebookPanel` 新增 `CollapsibleOutput` 元件，text／error 輸出超過 16 行時折疊並顯示「顯示其餘 {n} 行」／「收合」切換，短輸出與 image/html/latex 不受影響。i18n 2 鍵。驗證：`collapseText` 3/3、前端 `tsc`＋i18n 38/38＋`vite build` 通過。分支 `feat/notebook-collapse-output`，已 merge 回 master。**階段 6 已完成 6a／6b／6d／6e；6c（Run all）需連 kernel 依序執行，此環境 `JUPYTER_ENABLED` 未開、無法端到端驗證，暫緩至實機。**

- [x] **階段 7：notebook 顯示層強化**（2026-07-09 依 LOOP.md 第 2 條分析後新增；核心 0–6 已完成，以下為顯示／可用性強化；子項 7a–7e 全部完成）。
    - [x] **7a：顯示 cell 執行編號 `In [n]`**（2026-07-09）：`execution_count` 已存但未呈現。純函式 `executionCountLabel`（已執行 `[n]`／未執行 `[ ]`）；`NotebookPanel` code cell 原始碼上方顯示 `In [n]:`（JupyterLab 同款），使用者可看出執行順序／狀態。驗證：`nbformatModel` 26/26、前端 `tsc`＋`vite build` 通過。分支 `feat/notebook-execution-count`，已 merge 回 master。
- [x] **同源後端反向代理到本機 Jupyter server**（使用者對話要求，2026-07-09）：讓營運者不必外接 JupyterHub／nginx 也能啟用就地執行。後端把 `<NB_PREFIX><JUPYTER_PROXY_PREFIX>/*`（HTTP＋WebSocket）代理到 `JUPYTER_PROXY_TARGET`（本機 Jupyter，如 http://127.0.0.1:8888），瀏覽器同源連線（無 CORS／混合內容、cookie 認證），內部 Jupyter 不對外。掛載路徑用獨立的 `JUPYTER_PROXY_PREFIX`（預設 `/jupyter`，與 MakeSlide 自身 base `NB_PREFIX` 區隔，避免 Jupyter `/api/*` 與 MakeSlide 路由/static 衝突）；connection 端點回該掛載路徑作為同源 prefix，前端無需改。**安全**：HTTP（preHandler）與 WebSocket 握手（wsServerOptions.verifyClient）都以有效 MakeSlide session 為門檻，未登入請求打不到可執行任意程式碼的目標。相依 `@fastify/http-proxy@^9`；config 加 `JUPYTER_PROXY_TARGET`／`JUPYTER_PROXY_PREFIX`；純函式 `jupyterProxyEnabled`／`jupyterProxyMountPath`／`sessionSubFromCookieHeader`（[jupyterProxy.ts](backend/src/routes/jupyterProxy.ts)）。驗證：`jupyter-proxy` 5/5（啟用判定／掛載路徑／session cookie 驗證含竄改拒絕）、`jupyter-connection` 回歸 4/4、後端 `tsc` 通過（真實 Jupyter＋瀏覽器 WebSocket 端到端待部署實機驗證）。分支 `feat/jupyter-backend-proxy`，已 merge 回 master。
    - [x] **7b：markdown cell 編輯時即時預覽切換**（2026-07-11）：編輯 markdown cell 時可切換「原始碼／預覽」。split 版面本就會把 textarea 與 `MarkdownMath` 渲染結果並排顯示（沿用既有輸入/輸出比例控制，無需另建 side-by-side 控制項）；stack 版面沒有並排空間，改為在編輯區上方加「原始碼／預覽」小按鈕，切換顯示 raw textarea 或即時渲染的 in-progress draft（`MarkdownMath content={editing ? draft : source}`）。新增 `markdownPreview` state（每次 `beginEdit` 重置為原始碼視圖，避免殘留上一個 cell 的預覽狀態）。i18n 2 鍵（`markdownShowSource`／`markdownShowPreview`）。驗證：前端 `tsc`＋i18n parity 818/818＋`vite build` 通過（實機切換體驗待真實使用驗證）。分支 `feat/notebook-markdown-live-preview`，已 merge 回 master。
    - [x] **7c：cell 執行耗時顯示**（2026-07-09）：執行完在 cell 顯示耗時（如「1.2s」），純函式格式化＋執行前後計時。`nbformatModel` 加純函式 `formatCellTiming(ms)`（<1000ms→整數 ms、<60000ms→一位小數 s、>=60000ms→「Xm Y.Ys」）；`NotebookPanel` 加 `cellTimings` state（`Record<number,number>`），`runCell`/`runAll` 執行前後以 `Date.now()` 計時並更新，code cell 下方顯示「耗時 X.Xs」（唯讀時不進入編輯仍顯示）。驗證：`nbformatModel` 27/27、前端 `tsc --noEmit` 通過。分支 `feat/notebook-cell-timing`，未 merge 回 master（保留於獨立分支）。
    - [x] **7d：notebook 內文字搜尋**（2026-07-11）：跨 cell 搜尋 source／輸出文字並跳到命中 cell。新增純函式 `searchNotebookCells(notebook, query)`（[nbformatModel.ts](frontend/src/lib/nbformatModel.ts)）：不分大小寫比對每個 cell 的原始碼（`cellText`）與攤平後的輸出文字（既有 `outputsToPlainText`，涵蓋 stream／執行結果／錯誤 traceback），空白查詢一律回空陣列。`NotebookPanel` 工具列新增「🔍 搜尋」切換鈕，開啟後顯示搜尋列（輸入框＋「第 N / 共 M 項」計數＋◀▶上一筆/下一筆＋✕關閉）；輸入即跳到第一個命中 cell，Enter/Shift+Enter 也可循環切下一筆/上一筆，Esc 關閉搜尋。新增 `jumpToCell` 共用函式（先提交進行中編輯再切換 cell index，供搜尋跳轉與既有 ↑/↓ 共用邏輯）。i18n 7 鍵（zh-TW／en）。驗證：`nbformatModel` 新增 4 測試（原始碼命中／輸出命中／空白查詢／無命中）、前端 `tsc`、前端測試 783/783、`vite build` 通過。分支 `feat/notebook-text-search`，已 merge 回 master。
    - [x] **7e：鍵盤快捷鍵說明面板**（2026-07-11）：列出 command/edit 模式的快捷鍵（↑↓ 切 cell、Enter 編輯、Ctrl/Shift+Enter 執行等）。工具列新增「⌨ 快捷鍵」按鈕，點擊開啟彈出視窗列出 5 條實際生效的快捷鍵（比照 `handleKeyDown` 的真實邏輯，非憑空列出）：↑/↓ 切換 cell（未編輯時）、Enter 進入編輯、Esc 提交並離開、Ctrl/⌘+Enter 執行、Shift+Enter 執行並移至下一個。UI 樣式沿用既有播放頁 header 的 `ShortcutsButton` 彈窗（同款表格＋關閉鈕），但刻意不綁全域 `?` 熱鍵——header 已用 `?` 開啟自己的快捷鍵總覽，避免兩個彈窗搶同一個按鍵。i18n 12 鍵（zh-TW／en）。驗證：前端 `tsc`、前端測試 779/779、`vite build` 通過。分支 `feat/notebook-keyboard-shortcuts-panel`，已 merge 回 master。

- [x] **唯讀觀看者試跑模式（ephemeral trial run）**（使用者對話要求，2026-07-10）：唯讀觀看者也能在瀏覽器內連 kernel 執行 cell、修改 cell 原始碼並看到更新後的文件，但**一律不寫回**共用 `.ipynb`——所有變更只存在該瀏覽器的元件 state，重新載入即還原。`NotebookPanel`：kernel key 不再依 `editable`；執行／全部執行／重啟／清除輸出／kernel 環境選單與 cell 原始碼編輯對所有人開放，結構性編輯（增／刪／搬移／轉型 cell、上傳）仍限 `editable`；`persistNotebook` 與執行後寫回只在 `editable` 時 PUT。唯讀者一有本地變更即在工具列顯示「試跑模式」徽章（hover 說明不會儲存）；kernelspecs 對唯讀者延遲到第一次使用 kernel 才載入（被動觀看不拉 `@jupyterlab/services` chunk、不打 connection 端點）。`kernelStatusLabelKey` 移除 editable 參數（試跑也要看 kernel 狀態）。i18n `trialMode`／`trialModeHint` 2 鍵（zh-TW／en）。驗證：前端 `tsc`、前端測試 811/811（含更新後的 `jupyterConnection`）、`vite build` 通過（真實 kernel 試跑待實機驗證；匿名 share-token 觀看者無 session、連線會顯示無法使用屬預期）。分支 `feat/notebook-readonly-ephemeral-run`，已 merge 回 master。
- [x] **Kubeflow／k8s 部署方案設計文件**（使用者對話要求，2026-07-10）：新增 [docs/jupyter-kubeflow-plan.md](docs/jupyter-kubeflow-plan.md)——MakeSlide 部署於 Kubeflow 叢集內時，以**使用者指定的 Kubeflow Notebook**（Pod 內即完整 JupyterLab server）作為 kernel 後端，取代單一共用 Jupyter server。涵蓋：動機（共用 server 的檔案系統／kernel 命名空間／資源無隔離與長任務孤兒問題）、架構（同源走 Istio gateway、connection 端點回 `/notebook/<ns>/<name>` 作 nbPrefix、前端零改動）、`JUPYTER_MODE=kubeflow` 設定、RBAC（get/list/patch notebooks）、使用者 notebook 指定 UX、stopped notebook 喚醒、認證安全（Kubeflow cookie、只回本人 namespace）、長任務配套（session reattach、PVC 持久化）、與現行 proxy／url 模式並存對照、分階段實作（7a–7e）。並於 jupyter-integration-plan.md 開頭加上連結。分支 `docs/jupyter-kubeflow-notebook-plan`，已 merge 回 master。
    - [x] **7a：`JUPYTER_MODE=kubeflow` 設定＋connection 端點**（依 docs/jupyter-kubeflow-plan.md §7 分階段實作，2026-07-10／11）：`config.ts` 加 `JUPYTER_MODE`（`proxy`/`url`/`kubeflow`）、`KUBEFLOW_USERID_HEADER`、`KUBEFLOW_DEFAULT_NAMESPACE_TEMPLATE`、`KUBEFLOW_NOTEBOOK_PREFIX`、`KUBEFLOW_DEFAULT_RUNTIME_IMAGE`、`KUBEFLOW_DEFAULT_RUNTIME_RESOURCES`。新增極簡 Kubeflow Notebook CR REST client（[kubeflowClient.ts](backend/src/services/kubeflowClient.ts)）：`getNotebook`（get，404→`null`）與純函式 `notebookState`（running/pending/stopped/not_found，依 `readyReplicas`／`kubeflow-resource-stopped` annotation 判定）；in-cluster API server／ServiceAccount token 走預設值，測試以 `setKubeflowClientOptionsForTest` 注入 fake fetch（免叢集）。`GET /api/jupyter/connection`（[jupyter.ts](backend/src/routes/jupyter.ts)）在 `kubeflow` 模式新增分支：由 session email 經樣板推導 namespace（純函式 `namespaceForUser`／`sanitizeDnsLabel`）、`?runtime=` 經 DNS-label 白名單（`isValidRuntimeToken`）解析出 `<prefix><runtime>` notebook 名稱（`notebookNameForRuntime`）、依 CR 狀態回應：running→現行同源 cookie 模式形狀（`nbPrefix=/notebook/<ns>/<name>`，前端零改動）、pending→`202 {starting:true}`、stopped→`503 NOTEBOOK_STOPPED`、not_found→`404 NOTEBOOK_NOT_FOUND`；namespace 一律由 server 端 session 推導、不信任前端輸入，故不同帳號永遠只能碰到自己的 notebook。stopped 喚醒（patch annotation）與零設定自動建立 `makeslide-jupyter-cpu` 留待 7c。驗證：新測 `jupyter-kubeflow-connection` 12/12（DNS 清洗／namespace 推導／runtime 白名單／running-pending-stopped-notfound 四態／跨帳號絕不外洩／未登入 401）、既有 `jupyter-connection` 5/5＋`jupyter-proxy` 5/5 回歸、後端 `tsc` 通過（真實 Kubeflow 叢集端到端待部署實機驗證）。分支 `feat/kubeflow-connection-endpoint`，已 merge 回 master。
    - [x] **7b：`GET /api/jupyter/runtimes` 探索端點＋前端 runtime 選單**（依 docs/jupyter-kubeflow-plan.md §7 分階段實作，2026-07-11）：`kubeflowClient.ts` 新增 `listNotebooks`（GET collection，回該 namespace 全部 Notebook CR）與純函式 `notebookImage`／`notebookHasGpu`（依 `spec.template.spec.containers[].resources.limits` 是否有 `*.com/gpu` 鍵判定，不解讀是哪種 GPU／多少數量）。`jupyter.ts` 新增純函式 `runtimeFromNotebookName`（`notebookNameForRuntime` 的反函式）與 `GET /api/jupyter/runtimes`：非 kubeflow 模式或未啟用時 404（讓前端可把 404 當「不需要選單」處理，無需另開錯誤分支）；已登入時列出呼叫者 namespace 中前綴匹配的 notebook，回 `{runtimes:[{runtime,status,gpu,image}]}`，不符前綴的 notebook 一律不出現。前端：`fetchJupyterConnection`／`listKernelSpecs`／`useJupyterKernel` 都加上選填 `runtime` 參數並串起——kernel registry key 追加 runtime 維度（換 runtime＝換 Pod＝全新 kernel）；`NotebookPanel` 新增 runtime 下拉選單（與既有「執行環境（Conda）」選單並列，>1 個 runtime 才顯示，GPU 者標示 🖥），選擇以 localStorage 持久化（`makeslide.nbRuntime`）並直接帶入每次 connection 請求，故不需計畫原提的 `user_settings.jupyter_runtime` DB 欄位。i18n `play.notebook.runtime` 2 鍵（zh-TW／en）。驗證：新測 `jupyter-kubeflow-runtimes` 5/5（前綴過濾／狀態／GPU／image／跨帳號絕不外洩／404／401）、既有 kubeflow／proxy 回歸 21/21、前後端 `tsc`、前端測試 791/791、`vite build` 通過（真實叢集多 runtime 切換待部署實機驗證）。分支 `feat/kubeflow-runtimes-endpoint`，已 merge 回 master。
    - [x] **7c：stopped notebook 喚醒＋零設定自動建立 CPU 預設＋前端 starting 輪詢**（依 docs/jupyter-kubeflow-plan.md §7 分階段實作，2026-07-11）：`kubeflowClient.ts` 新增 `wakeNotebook`（merge-patch 移除 `kubeflow-resource-stopped` annotation 觸發喚醒）、`createNotebookIfMissing`（POST 建立，409 AlreadyExists 視為成功以容錯雙分頁同時首次連線的競態）、純函式 `parseResourceString`（解析 `cpu=1,memory=2Gi` 這種設定字串）與 `buildDefaultNotebookManifest`（組出零設定 `makeslide-jupyter-cpu` 的 Notebook CR）。`jupyter.ts` 的 connection 端點：stopped 狀態不再只回 503，改為喚醒後回 `202 {starting:true}`；not_found 狀態新增零設定判斷——**只有**當解析出的 runtime 是預設值（`cpu`，從未是使用者明確指定的 GPU／自訂 runtime）**且**該 namespace 一個 `makeslide-jupyter-*` notebook 都沒有時才自動建立，已有其他 runtime 就維持純 404（不搶著幫已在管理自己 runtime 的使用者多生資源）。**發現並修正一個前端既有缺口**：`202` 屬 2xx／`resp.ok`，7a 當初的 `fetchJupyterConnection` 從未特判它，會把 `{starting:true}` 誤當成連線資訊解析、下游 `resolveJupyterUrls` 存取 `undefined` 的 `nbPrefix` 會炸掉——本輪修正為明確拋出 202 型別的錯誤（`isJupyterStartingError`），`useJupyterKernel` 改為有界輪詢（每 3 秒、上限 40 次≈2 分鐘）並新增獨立的 `'starting'` phase（區別於 `'connecting'`，footer 顯示「Notebook 啟動中，請稍候…」而非看起來卡住）。i18n `play.notebook.kernelStarting` 2 鍵。驗證：新測 `jupyter-kubeflow-wake-autocreate` 5/5（喚醒 PATCH payload／零設定自動建立 manifest／已有其他 runtime 不搶建／明確指定非預設 runtime 不搶建／409 競態容錯）、既有 kubeflow／proxy 回歸（依新語意調整 3 個舊測試斷言）全綠、`jupyterConnection` 新增 2 測試、前後端 `tsc`、前端測試 812/812、`vite build` 通過（真實叢集喚醒/自動建立/輪詢端到端待部署實機驗證）。分支 `feat/kubeflow-notebook-wake-and-autocreate`，已 merge 回 master。
    - [x] **7d：session reattach（`SessionManager`）**（依 docs/jupyter-kubeflow-plan.md §7／§5.1 分階段實作，2026-07-11；對 `proxy`/`url`/`kubeflow` 三種模式皆有益，非 kubeflow 專屬）：`useJupyterKernel.ts` 的 `connectKernel` 從直接 `KernelManager.startNew({name})` 改為透過 `SessionManager`——先 `findByPath(path)` 找既有 session，找到就 `connectTo({model})` 接回其 kernel，找不到才 `startNew({path,type:'notebook',name:path,kernel:{name}})`。純函式 `sessionPathForNotebookKey(notebookKey, kernelName)`（[jupyterConnection.ts](frontend/src/lib/jupyterConnection.ts)）組出 session path `makeslide/<notebookKey>/<kernelName>`——刻意把 `kernelName` 一併編進 path（而非只用 notebookKey），確保切換執行環境（既有的「switch env＝全新 kernel」語意）不會誤接回另一個環境還在跑的 session。**效果**：瀏覽器整頁重新整理會讓模組層級的 `kernelRegistry`（純記憶體 Map）瞬間清空，但從未真正呼叫過 `kernel.shutdown()`，故 server 端 kernel 仍活著；重新整理後回到同一頁會經 `findByPath` 接回執行中的 kernel 而非多開一個（原架構做不到，是本計畫解鎖的長任務配套之一）。app 內切換頁面／環境仍維持原本明確 `shutdown()` 的行為不變。驗證：`jupyterConnection` 新增 `sessionPathForNotebookKey` 測試（含「切環境即不同 path」的斷言）、前端測試 791/791、前端 `tsc`、`vite build` 通過（真實瀏覽器重新整理後的 reattach 待實機驗證）。分支 `feat/kubeflow-session-reattach`，已 merge 回 master。
    - [x] **7e：部署文件**（依 docs/jupyter-kubeflow-plan.md §7 分階段實作，2026-07-11；純文件，`JUPYTER_MODE=kubeflow` 分階段實作 7a–7e 至此全部完成）：新增 [docs/jupyter-kubeflow-deployment.md](docs/jupyter-kubeflow-deployment.md)——(1) **RBAC manifest**：ServiceAccount 對 `notebooks.kubeflow.org` 只需要 `get`/`list`/`patch`/`create`（分別對應讀狀態／7b 探索／7c 喚醒／7c 零設定自動建立），附 ClusterRole+ClusterRoleBinding（簡單版）與逐 profile namespace Role+RoleBinding（較嚴格版）兩種 YAML，並列出不需要的權限（`pods/*` 等）。(2) **與既有 Istio 路由的關係**：說明 `/notebook/<ns>/<name>/` 是 Kubeflow 平台本身既有的路由（notebook-controller 自動產生），MakeSlide 不需要也不該自己管理，只需要 MakeSlide 自己這個服務掛在同一個 Istio gateway 之後即可，附 VirtualService 範例。(3) **`KUBEFLOW_DEFAULT_RUNTIME_IMAGE` 挑選指引**：建議沿用 Kubeflow Notebook UI 本身的預設 image、需求 `jupyter_server>=2`、釘住明確 tag（避免 `latest`）、只做 CPU-only。(4) **`proxy` 模式警語**：明確標示 `JUPYTER_MODE=proxy`（現行預設）只適合單人/桌面，多使用者部署（教室/公司內部/對外 SaaS）必須用 `kubeflow` 模式，並回引 §1 動機一一列出共用 server 的安全/隔離問題。(5) **已知限制**：記錄 `KUBEFLOW_USERID_HEADER` 這個 7a 就加的設定其實從未被程式讀取——目前 namespace 完全由 MakeSlide session email 推導，若兩邊帳號體系不同源需要額外設計才能接上這個 header，本輪刻意不在文件審查階段順手改動未經設計的身分邏輯。同時把 `KUBEFLOW_*` 環境變數補進 `.env.example`（呼應既有 `JUPYTER_*` 文件風格），並更新 `jupyter-kubeflow-plan.md` §7 分階段列表標記 7a–7e 皆已完成＋各自分支連結。分支 `docs/jupyter-kubeflow-deployment-guide`，已 merge 回 master。

> 註：既有的 NEW_FEATURE「Jupyter notebook 支持」漸進線已完成唯讀基礎（`parseNotebook` 純函式＋`NotebookView` 唯讀渲染，見下方第一九二／一九三輪），本計畫的階段 0 資料模型與其相容，後續階段將把互動執行接上。

## AI 導師工具調用顯示 ＋ 取得頁面圖片工具（使用者要求，2026-07-07）★ 使用者要求功能，不計入計數

使用者要求：(1) 調用工具時前端也要顯示調用訊息；(2) 新增「取得指定頁面圖片」的工具。工作於分支 `feat/tutor-tool-call-indicator`。

- [x] 工具調用即時顯示：`streamChatText` 加 `onToolCall` callback；`/ask` handler 把每次工具呼叫轉成新的 SSE `tool` 事件（`{name,args}`）。
    前端 `askPageQuestion` 加 `onTool`、`usePageAsk` 把工具呼叫轉成本地化說明（`describeToolCall`）累加到待答泡泡的 `toolNotes`，
    `PageAskPanel` 在答案泡泡頂端以「🔍 查看第 N 頁畫面」逐條顯示。新增 7 個 i18n 鍵（zh-TW／en，parity 38/38）。
- [x] `get_page_image` 唯讀工具：讀該頁 `image_path`、sharp 縮到寬 1024 的 JPEG data URL 回傳。因 `role:'tool'` 只能帶文字，
    tool 迴圈改為在工具回傳圖片時，補一則 vision `user` 訊息（image_url）讓模型真的看得到。`AiTool` handler 可回 `{ text, images }`、
    `executeAiTool` 正規化；兩個 wrapper 的迴圈都以 `appendToolImages` 附圖。
- [x] 測試：`ai-tools`（新增 get_page_image 回 jpeg data URL＋跨帳號拒絕）8/8、`ai-tool-loop` 續綠、page-ask 回歸 6/6、i18n 38/38、前後端 `tsc`。
    真實端到端驗證（cgu gateway）：模型主動呼叫 `get_page_image(11)` → `tool` SSE 事件送達 client → 看圖後答案逐段串流（397 deltas）。

## 在 AI 呼叫中提供 MCP（唯讀）工具給 LLM（使用者要求，2026-07-07）★ 使用者要求功能，不計入計數

使用者要求：makeslide 自己呼叫 LLM 時，也把它定義的 MCP 工具傳出去，讓模型能主動查更多簡報資訊做更好的生成。先寫設計文件（[docs/mcp-tools-in-ai-design.md](docs/mcp-tools-in-ai-design.md)）再實作。經確認採：**只暴露唯讀工具**、v1 接 **AI 導師問答＋逐頁腳本生成**、**只支援 OpenAI 相容 provider**。工作於分支 `feat/mcp-tools-in-ai`。

- [x] 設計文件 `docs/mcp-tools-in-ai-design.md`（目標／非目標／工具登錄表／tool-loop／安全／分階段）。
- [x] `aiTools.ts`：行程內唯讀工具登錄表（`list_presentations`／`get_presentation`／`get_page_text`／`get_page_script`），
    handler 直接查 DB/檔案、**scope 到當前帳號**（跨帳號拒絕）、結果截斷；不走 HTTP、無副作用。排除會變更的工具。
- [x] `openai.ts`：`callChatJSON`／`streamChatText` 加選填 `tools`/`toolContext` 與**上限 5 輪的 tool-calling 迴圈**。
    `callChatJSON` 保持 `response_format=json_object` 並在 `tool_calls` 時迴圈；`streamChatText` 於工具輪串流、最終答案逐段串流。
    gateway 不支援 tools 時退化為無工具生成。Gemini 於 v1 略過。以 `config.aiMcpToolsEnabled`（`AI_MCP_TOOLS_ENABLED`，預設開）控制。
- [x] 接線：AI 導師 `/ask`（streamChatText）與逐頁腳本生成（generateScript 的 per-page callChatJSON）。
- [x] 測試：`ai-tools.test.ts`（schema／帳號 scope／跨帳號拒絕／錯誤處理）、`ai-tool-loop.test.ts`（兩個 wrapper 都會執行工具輪並把結果回填）。
    另以 raw curl 驗證 cgu-air gateway 確實支援 function-calling（回 `finish_reason: tool_calls`）。後端 `tsc` 通過、page-ask 回歸 6/6。
- [ ] Phase 2（後續）：Gemini function-calling；`mcp-server.ts` 與 `aiTools.ts` 去重；擴大到更多生成流程；每帳號工具白名單 UI。

## 測試隔離：測試不再污染 dev 資料庫（使用者回報 dev worker ENOENT，2026-07-06）★ 修 bug，不計入計數

使用者回報 dev worker 反覆出現 `ENOENT … storage/orphan-recovery-processing-01/metadata.json`。根因：後端測試直接透過 `../src/db` 對真實 dev DB 塞列、並在 `config.storageRoot` 下寫 fixture，且無測試後清理，長期污染 dev DB。其中 `add-pages-orphan-recovery.test.ts` 塞了一列 status=`processing` 的 PDF，運行中的 dev worker 把它當成中斷的 pipeline 工作重排，但該 PDF 的 storage 目錄從未建立 → `persistMetadata → writeMetadata` ENOENT 迴圈。

- [x] 測試隔離：`MAKESLIDE_TEST=1`（由後端 `test` npm script 與 `scripts/run-tests.sh` 設定）時，`config.ts` 將
    `DB_PATH`／`STORAGE_ROOT` 導向 gitignored 的 `data/test.db`／`data/test-storage`，不再碰 `data/app.db`／`storage/`。
    dev `.env` 的 `DB_PATH` 在 dotenv 載入「之前」先捕捉（`shellDbPath`），使 `.env` 不會把測試拉回 dev DB；但真正由 shell
    匯出的覆寫仍優先（CI/呼叫者可自訂）。
  - 驗證：orphan-recovery 測試改在 `data/test.db` 落地、dev `app.db` 不再新增列；後端全套 1353/1358 通過（4 個為既有的
    並行執行 flakiness，單獨跑各檔皆綠；歷史基準曾記錄「18 個既有失敗」，故未新增回歸）。前端 `tsc` 無涉、後端 `tsc` 通過。
    分支 `fix/test-db-isolation`。
  - [x] 清除 dev `app.db` 既存測試殘列（經使用者授權）：以「無對應 `storage/<id>/` 目錄」為判準（真實簡報 id 為
    10 碼 nanoid 如 `-nM_vsV4xc`、且必有 storage 目錄；殘列全為可讀測試前綴如 `csv-test`/`embed-pdf`/`sim-*`/`wp-*`/
    `orphan-recovery-*` 等且無 storage），確認 0 筆殘列符合真實 nanoid 樣式後，連同 22 個帶 `pdf_id` 的子表一併刪除
    共 524 列（1845→1321，剛好等於原本「有 storage 目錄」的數量，即只刪無 storage 的測試列）。`processing` 狀態列歸零、
    ENOENT 元凶 `orphan-recovery-processing-01` 已移除。備份：`data/app.db.bak-20260706-234611`、`…bak-purge-20260706-235841`。

## AI 導師問答逐字（串流）顯示（使用者要求，2026-07-06）★ 使用者要求功能，不計入計數

使用者要求：AI 導師問答（PageAskPanel）能一個字一個字（逐 token）顯示，而非等整段答案生成完才一次出現。採「真串流（SSE）」方案，降低首字延遲。工作完成於分支 `feat/tutor-ask-streaming`。

- [x] 後端 `POST /api/pdfs/:id/pages/:n/ask` 由「等整包 JSON `{answer}` 再回傳」改為 SSE（`text/event-stream`）串流：
    改用既有 `streamChatText`（純文字輸出，不再包 JSON），system prompt 由「只輸出 JSON」改為「直接輸出純文字」。
    事件：`delta`（`{text}` 每段新生成片段）／`done`（`{answer}` 經 `finalizeTutorAnswer` 換行正規化＋空答保底的最終答案）／
    `error`（`{code,message}`）。權限檢查與 corpus/來源全文組裝仍在 hijack 之前，保留一般 JSON 錯誤回應；移除已不用的
    `AskPageResponseSchema`。比照 animation custom-script 的 hijack/斷線處理。
  - **前端 API**：`askPageQuestion` 改為讀 SSE stream（`getReader`＋`TextDecoder`，比照 `generateCustomScriptCode`），
    新增 `onDelta` 回呼、以 `done` 的 answer 為最終值。
  - **前端 hook/UI**：`usePageAsk` 送出後先塞空的 assistant 泡泡，`onDelta` 即時累加內容、`done` 以正規化後答案取代；
    錯誤時回滾使用者訊息＋assistant 佔位（`slice(0,-2)`）。`PageAskPanel` 於首個 token 前才顯示「思考中…」提示、
    空的 assistant 佔位泡泡不渲染。
  - 後端 `page-ask.test.ts` 更新為串流 mock（async-iterable 吐 delta）＋SSE 解析；6/6 以 Node 22 `--test-force-exit` 通過。
    前後端 `tsc` 通過。分支 `feat/tutor-ask-streaming`。

## 點擊投票圖示即開始投票並開啟即時投票視窗（使用者要求，2026-07-05）★ 使用者要求功能，不計入計數

使用者要求：讓（投影片上方的）投票圖示可點擊，按下即打開 realtime poll 視窗並開始投票。

- [x] 🗳 徽章改為可互動按鈕（📝／💬 維持純指示），點擊複用既有「開始即時投票」模式
    （`setPollStarted(true)` ＋開啟控制面板，見 [PlayPage.tsx:1000](frontend/src/pages/PlayPage.tsx#L1000)、
    [2163](frontend/src/pages/PlayPage.tsx#L2163)）：
  - **全螢幕**：`handleStartPoll()` ＋ `setFullscreenPollControlOpen(true)`（即時投票控制視窗，master 時渲染）。
  - **一般檢視**：`handleStartPoll()` ＋ `setPollSettingsOpen(true)`（側欄投票控制面板）。
  - 以 `stopPropagation` 避免觸發投影片本身的點擊（全螢幕＝播放/暫停、一般＝進全螢幕）。沿用 i18n
    `play.fullscreen.startPoll`（未新增鍵）。前端 `tsc`＋`vite build` 通過。分支 `feat/poll-icon-click-starts-poll`。
- [x] 修正（使用者回報「掃 QR 進入後不會自動出現投票選項」）：`fetchPagePolls`／`votePagePoll` 未帶
    `?share=<token>`，但後端 GET `/polls`、POST `/votes` 都以 `canReadPdf(aclCtx)` 授權、而 `aclCtx` 的 token
    能力是從 `?share=` query 解析。匿名掃碼 follower 因此在抓 poll 時 403 → `pagePolls` 恆空 → 投票面板永不
    自動展開（連投票也會失敗）。修法：把 `currentShareToken` 經 `usePagePolls` 傳入兩個 API（比照
    `fetchPdfDetail` 的 `?share=` 處理）。前端 `tsc`＋`vite build` 通過。分支 `fix/poll-fetch-vote-share-token`。

## 頁面筆記／留言也顯示指示圖示（使用者要求，2026-07-05）★ 使用者要求功能，不計入計數

使用者要求：延續投票圖示，若頁面有「筆記（page_notes）」或「留言（comments）」也各顯示不同圖示。

- [x] 投影片上方指示圖示擴充為圖示列：🗳 投票 / 📝 筆記 / 💬 留言。
  - **後端**：deck detail 再加每頁 `has_comment` 旗標（`detail.ts` 以 `SELECT DISTINCT page_number FROM
    page_comments` 查出、穿過 `rowToDetail` 新參數 `commentPageNumbers`）；筆記沿用既有 `page_notes`。
  - **前端**：`PlayPageSlidePanel` 與 `PlayPageFullscreen` 的徽章改為並排圖示列——🗳（`has_poll`）／
    📝（`page_notes` 非空）／💬（`has_comment`），各自不同顏色（fuchsia／amber／sky）。全螢幕 poll 圖示仍在
    投票進行中時隱藏（避免與 top-right 投票鈕重複）。新增 i18n `play.slidePanel.noteDefinedBadge`／
    `commentDefinedBadge`（parity 2194/2194）。
  - 端到端驗證（Node 22 對真實資料 `-nM_vsV4xc`）：有 `page_notes` 的頁→📝；注入留言頁→`has_comment:true`。
    前後端 `tsc`＋前端 `vite build` 通過、i18n 24/24。分支 `feat/page-note-comment-indicators`。

## 有 poll 定義的頁面顯示投票指示圖示（使用者要求，2026-07-05）★ 使用者要求功能，不計入計數

使用者要求：在「有 polling 定義的頁面」上方顯示一個投票圖示。

- [x] 投影片上方置中顯示投票指示徽章（目前頁有 poll 定義時）。
  - **判斷**：沿用既有 `pagePolls`（[usePagePolls](frontend/src/pages/play/usePagePolls.ts) 依當前頁載入的該頁
    poll 清單），`pagePolls.length > 0` 即該頁有投票定義。無批次端點，故以「目前顯示頁」為準。
  - **UI**：[PlayPageSlidePanel](frontend/src/pages/play/PlayPageSlidePanel.tsx) 的投影片影像 overlay 新增一個
    非互動（`pointer-events-none`）徽章，置中於影像上方（與 🔖／★／版本／播放中等既有角標同層 z-20），
    顯示 🗳；同頁多個 poll 時附數量。新增 i18n `play.slidePanel.pollDefinedBadge`（zh-TW／en，parity 2192/2192）。
  - 前端 `tsc`＋`vite build` 通過、i18n 24/24。分支 `feat/poll-page-indicator-icon`。
- [x] 修正（使用者回報「有 poll 的頁面仍不顯示圖示」）：前一版以 `pagePolls` 判斷，但
    [usePagePolls](frontend/src/pages/play/usePagePolls.ts) 只在特定互動情境（投票進行中／設定面板開啟／互動模式／
    follower sync）才抓該頁 poll，單純翻頁不會載入，故圖示幾乎不出現。改為在 deck detail 回應為每頁附
    `has_poll` 旗標（`detail.ts` 以單一 `SELECT DISTINCT page_number FROM page_polls` 查出、穿過 `rowToDetail`
    的新參數 `pollPageNumbers`），徽章條件改為 `currentPage.has_poll || pagePolls.length > 0`（後者保留投票面板
    開啟時的即時性）。以真實資料 `rgHBiyrbZf` 端到端驗證：第 24 頁（有 poll）→ `has_poll:true`、第 25 頁→`false`。
    前後端 `tsc`＋前端 `vite build` 通過。分支 `fix/poll-indicator-uses-has-poll-flag`。
- [x] 修正（使用者回報「全螢幕時圖示未出現」）：徽章原只加在一般投影片檢視；全螢幕（[PlayPageFullscreen](frontend/src/pages/play/PlayPageFullscreen.tsx)）
    既有的 poll UI 不是 master-only 就是需投票進行中，單純翻頁不顯示。於全螢幕新增 top-center 指示徽章
    （`currentPage.has_poll && !hasActivePoll`，投票進行中已有 top-right 🗳 投票鈕故不重複）。前端 `tsc`＋`vite build`
    通過。分支 `fix/poll-indicator-fullscreen`。

## 存取權限 UI 移出分享連結對話框（使用者要求，2026-07-05）★ 使用者要求功能，不計入計數

使用者回報：目前「存取權限」（身分權限：預設權限＋名單/群組 ACL）UI 位置不合理——它被藏在
「建立分享連結／QR」的 `ShareDialog` 內當第三個分頁，導致「管理誰能存取」得先按「建立分享連結」
產生一條 QR/連結、才在跳出的對話框裡找到。存取管理是身分層次的事，不該以「先建立分享連結」為前提。

- [x] 把「存取權限」從 `ShareDialog` 抽出，改為分享下拉選單內獨立的（僅擁有者可見）對話框入口。
  - **抽出**：新增 [AccessControlDialog.tsx](frontend/src/pages/play/AccessControlDialog.tsx)——獨立 modal
    （標題＋關閉＋backdrop dismiss）包住既有 [AccessControlPanel](frontend/src/pages/play/AccessControlPanel.tsx)。
  - **入口**：Header「群組分享」下拉選單頂部新增「🔑 存取權限」按鈕（gate 在 `!currentShareToken && detail.is_owner`），
    點擊開 `AccessControlDialog`；不再需要先建立分享連結。狀態 `accessDialogOpen` 由 `usePdfMetadata` 提供、
    經 `PlayPageContext` 傳遞、於 [PlayPageDialogs](frontend/src/pages/play/PlayPageDialogs.tsx) 渲染。
  - **簡化**：[ShareDialog](frontend/src/pages/play/ShareDialog.tsx) 移除 `access` 分頁與 `pdfId`/`visibility`/
    `canManageAccess` props，退回「連結／嵌入」兩個分頁，回歸單一職責（產生分享連結／QR／嵌入碼）。
  - 沿用既有 i18n `play.access.tab`／`play.access.description`（未新增鍵，parity 2195/2195）。前端
    `tsc --noEmit`＋`vite build` 通過、ShareDialog 測試 2/2。分支 `refactor/access-control-out-of-share-dialog`。
- [x] 後續：移除分享下拉選單裡多餘的「設為 private」按鈕（使用者提問後決定移除）。
  - **原因**：把預設權限設為 private 現已由「存取權限」對話框的「預設權限」下拉（含「只有我」）涵蓋；留著等於
    同一 visibility 設定散落兩處。且在兩套系統模型下該按鈕名稱誤導——它只動系統一（visibility），**不會撤銷已發出的
    分享連結 token**（系統二在 token 到期前仍有效）。移除 `handleMakeSharePrivate`、按鈕、及已無人使用的
    `play.share.makePrivate*` 4 個 i18n 鍵（含 `i18n.test.ts` 引用）。前端 `tsc`＋`vite build` 通過、i18n 24/24、
    parity 2191/2191。分支 `refactor/remove-make-private-button`。
- [x] 修正（使用者回報「無論預設權限改成什麼，header 徽章都顯示私密」）：header 的 visibility 狀態徽章讀
    `detail.visibility`（載入時抓一次），但 [AccessControlPanel](frontend/src/pages/play/AccessControlPanel.tsx)
    改預設權限只寫後端與自身 local state、未回寫共用 `detail`，故徽章停在載入值（private）直到重新整理。修法：
    新增 `onVisibilityChange` 回呼，由 `AccessControlPanel`→`AccessControlDialog`→`PlayPageDialogs` 一路傳上，
    存檔成功後 `setDetail` 更新 `visibility`，徽章即時反映。前端 `tsc`＋`vite build` 通過。分支
    `fix/access-visibility-badge-live-update`。

## 投票進行中顯示「掃描加入」QR（使用者要求，2026-07-05）★ 使用者要求功能，不計入計數

使用者要求：**polling（投票進行）時在螢幕上顯示 QR code，讓聽眾掃描進入簡報並自動開啟同步模式**。

- [x] 投票進行中自動顯示可掃描的「加入」QR（掃描以分享連結進入→自動同步模式→投票）。
  - **原理串接**：既有行為——帶 `share` token 的分享連結進入播放頁時，會自動開啟同步模式
    （[PlayPage.tsx](frontend/src/pages/PlayPage.tsx) `currentShareToken` 分支）。本功能在投票開始時
    產生唯讀分享連結並轉成 QR，聽眾掃描後即落在同步中的簡報並可投票。
  - **純函式**：新增 [joinQr.ts](frontend/src/lib/joinQr.ts) `buildJoinQrImageUrl(data,size?)`（產生
    api.qrserver.com QR 圖 URL，floor/clamp size），並把 `usePdfMetadata` 既有的內聯 QR URL 建構改用之（去重）。
    測試 [joinQr.test.ts](frontend/src/lib/joinQr.test.ts) 3 組。
  - **hook**：新增 [usePollJoinQrCode.ts](frontend/src/pages/play/usePollJoinQrCode.ts)——依
    `pollStarted`（投票中）＋`isSyncMasterEligible`（擁有者）啟用，惰性 `createPdfShare(read_only)` 產生
    分享連結與 QR；投票結束即清空，不殘留。
  - **接線/UI**：`pollJoinQrImageUrl`／`pollJoinShareUrl` 經 `PlayPage`→`PlayPageContext` 提供；
    [PlayPageFullscreen](frontend/src/pages/play/PlayPageFullscreen.tsx) 左下角 QR 卡、
    [PlayPageSlidePanel](frontend/src/pages/play/PlayPageSlidePanel.tsx) 即時票數卡下方 QR。
    新增 `play.fullscreen.pollJoinQr{Title,Hint,Alt}` i18n（zh-TW／en，parity 24/24）。
  - 前端 `tsc --noEmit` 通過；joinQr 3/3、i18n 24/24、poll 相關回歸 7/7。分支 `feat/poll-join-qrcode`。
- [x] 修正（使用者回報「掃碼進入後似乎沒有進入投票頁面」）：
  - **根因**：(1) QR 原本只要「擁有者＋投票中」就顯示，未要求自己處於同步主控（master）。但側邊欄的
    「開始投票」按鈕未 gate 在同步模式，擁有者可在**未開同步**時開始投票並看到 QR；掃碼者雖以分享連結
    進入並自動開啟同步，卻沒有 master 可跟隨、收不到 `realtime_poll_started`，故看不到投票。
    (2) 即使有 master，follower 同步到投票頁後只看到右上角 🗳 小按鈕、需自己點開，易誤以為「沒有投票」。
  - **修法**：(1) [PlayPage](frontend/src/pages/PlayPage.tsx) 把 QR 顯示條件收緊為
    `pollStarted && syncEnabled && syncRole === 'master'`——只有自己確實在廣播（master）時才顯示，確保掃碼
    必然有 master 可跟隨（fullscreen 的投票控制本就要求 master，正常演示流程不受影響）。
    (2) [PlayPageFullscreen](frontend/src/pages/play/PlayPageFullscreen.tsx) 新增 effect：follower 端一有
    進行中的投票就**自動展開投票面板**，讓掃碼者直接落在投票畫面；投票結束自動收合。
  - 前端 `tsc --noEmit` 通過；joinQr 3/3、i18n 24/24。分支 `fix/poll-join-qr-requires-sync-master`。

## 簡報旁白進階功能（使用者要求，2026-07-05）★ 多任務逐步推進

使用者要求把旁白升級為：分段錄音、可調整段順序、可重錄某段、段列表顯示每段用過的頁面、語音轉
逐字稿並同步顯示、逐字稿編輯界面（逐段逐頁、選段自動跳頁）、記錄游標與繪圖並同步重播、最後影片輸出。
拆成 9 個小任務逐一完成。**皆為使用者要求的功能整合，不計入 100 輪計數。**

- [x] **T1+T2：分段錄音（後端多段模型 + 前端 UI）**（2026-07-05）
  - **後端**：narration 由「單段」改為**多段 segment 模型**——`<pdf>/narration/manifest.json`（有序 segment 清單，
    每段含 `durationMs`／`slideTimeline`／`createdAt`）＋逐段音檔 `<segId>.webm`。改寫 [narration.ts](backend/src/routes/pdfs/narration.ts)：
    `GET /narration`（回段清單，每段附 `pages` 去重頁碼）、`POST /narration/segments`、`PUT /narration/segments/:segId`
    （重錄）、`DELETE /narration/segments/:segId`、`PUT /narration/order`（排序）、`GET /narration/segments/:segId/audio`。
    storage 改為 `narrationManifestPath`／`narrationSegmentAudioPath`。`narration.test.ts` 重寫（新增→列表(含頁面)→
    排序→重錄→串流→刪除、非擁有者 403、非法時間軸 400 共 3 組）。
  - **前端**：`api/pdfs.ts` 改為段導向（`getNarration`／`addNarrationSegment`／`reRecordNarrationSegment`／
    `deleteNarrationSegment`／`reorderNarrationSegments`／`narrationSegmentAudioUrl`）。`useNarrationRecorder` 支援
    `startRecording(null=新增 | segId=重錄)`。[NarrationPanel](frontend/src/pages/play/NarrationPanel.tsx) 改為段列表
    （「第 N 段 · 頁 x,y · 秒數」＋播放/上下移/重錄/刪除）＋「錄一段」；逐段播放依該段時間軸自動翻頁。i18n parity 24/24。
  - 前後端 `tsc` 通過、`narration` 3/3。分支 `feat/narration-segments`，已 merge 回 master。
- [x] T3：跨段同步播放（2026-07-05）：`NarrationPanel` 新增「▶ 播放全部」——從第 1 段連續播放，`onEnded`
  自動接下一段；播放中依當段時間軸自動翻頁（改用 `playingId` effect `load()`+`play()`）。i18n 加 `playAll`（24/24）。
  前端 `tsc` 通過。分支 `feat/narration-playall`。
- [x] T4/T5/T6：逐字稿（STT + 同步顯示 + 編輯）（2026-07-05）
  - **T4 後端**：純函式 [narrationTranscript.ts](backend/src/routes/pdfs/narrationTranscript.ts) `splitWordsByPage`
    （Whisper 逐字時間戳依段翻頁時間切逐頁）；segment meta 加 `transcriptByPage`；端點 `POST …/segments/:segId/transcribe`
    （`transcribeAudioBufferWithWordTimestamps`）、`PUT …/segments/:segId/transcript`（手動編輯）；GET 回 `transcript_by_page`。
    測試 `narration-transcript` 4 組 + `narration` 新增轉錄(mock Whisper)→逐頁→編輯整合，共 8/8。
  - **T5 前端**：播放時記 `syncedPage`，音檔下方同步顯示當下頁逐字稿。
  - **T6 前端**：每段「📝 逐字稿」展開 `SegmentTranscriptEditor`——逐頁 textarea、聚焦即跳到該頁、「🗣 語音轉文字」
    一鍵轉錄、「儲存逐字稿」。i18n 6 鍵（24/24）。前後端 `tsc` 通過。分支 `feat/narration-transcript`。
- [x] T7/T8：記錄+重播游標軌跡與繪圖（2026-07-05）
  - **統一擷取**：錄音時投影片上蓋一層擷取層（`PlayPageSlidePanel` overlay，經 `PlayPageContext.narrationCapture`
    由 `useNarrationRecorder.onCapturePointer` 接收）——指標移動記游標（節流 40ms）、按住拖曳記成一筆繪圖（內建紅筆），
    不動既有繪圖子系統。座標正規化 0–1。停止時連同 `cursorTrack`／`drawTrack` 上傳。
  - **後端**：narration `TimelineSchema`／segment meta／manifest 加 `cursorTrack`／`drawTrack`（zod 驗證、上限保護），
    add/re-record 儲存、GET 回 `cursor_track`／`draw_track`；重錄時清掉舊逐字稿。測試加「tracks 往返」（narration 5 組）。
  - **重播**：純函式 [narrationTracks.ts](frontend/src/lib/narrationTracks.ts) `cursorAtTime`（相鄰點內插）／`strokesUntil`
    （漸進顯示）＋測試 4 組。播放時 `NarrationPanel` 依音訊秒數算出疊加送進 `narrationOverlay`，`PlayPageSlidePanel`
    以 SVG polyline 畫筆跡、div 圓點畫游標，隨播放同步。前後端 `tsc` 通過、後端 9/9、前端 tracks 4/4。
    分支 `feat/narration-cursor-draw`。
- [x] STT 修正（使用者回報「語音轉錄失敗」）（2026-07-05）：原因為 STT 硬打 `openai` provider，但使用者用
  cgu-air（OpenAI 相容）、未設純 openai 金鑰。修法：`openai.ts` 的 `transcribeAudioBuffer`／
  `transcribeAudioBufferWithWordTimestamps` 加 `provider` 參數；新增 `resolveTranscriptionProvider()`（回目前設定的
  LLM provider、gemini→openai）；narration 轉錄改用該 provider（與 chat 同端點）。並加韌性：word-timestamps 失敗/
  無字時退回純文字轉錄（掛第一頁，`assignPlainTranscript` + 測試），兩者皆失敗才回錯誤並**帶出真正原因訊息**；
  前端逐字稿編輯器顯示該訊息。後端 11/11、前後端 `tsc`。分支 `fix/narration-stt-provider`。
- [x] STT 修正②（使用者回報 `invalid_audio: Unable to determine audio duration`）（2026-07-05）：
  MediaRecorder 的 webm/opus 常缺時長 metadata，Whisper 400。修法：新增
  [audioTranscode.ts](backend/src/services/audioTranscode.ts) `transcodeToMp3`（ffmpeg 轉單聲道 16kHz mp3、
  時長明確），narration 轉錄前先轉檔再送 Whisper（轉檔失敗則退回原檔）。新增 `audio-transcode.test.ts`
  （產生 webm→轉 mp3→驗證，ffmpeg 不可用時 skip）。後端 12/12、`tsc` 通過。分支 `fix/narration-stt-transcode`。
- [x] 全螢幕擷取/重播修正（使用者回報「畫筆重播不顯示、沒抓全螢幕動作」）（2026-07-05）：錄音實際在**全螢幕**
  進行，但擷取層與重播疊加只存在於一般投影片面板（`PlayPageSlidePanel`），導致全螢幕錄製時筆跡從未被記錄
  （故無法重播）、游標擷取亦不一致。修法：抽出共用元件
  [NarrationSlideOverlay.tsx](frontend/src/pages/play/NarrationSlideOverlay.tsx)（擷取層 z-50＋游標圓點/SVG 筆跡
  重播 z-40，讀 `PlayPageContext.narrationCapture`／`narrationOverlay`），同時掛進**一般面板與兩處全螢幕
  `SlideRenderer`**，使擷取與重播在各檢視共用同一 `inset-0` 座標空間。前端 `tsc` 通過、i18n 24/24。
  分支 `fix/narration-fullscreen-capture`。
- [x] 筆畫漸進重播＋錄製即時顯示（使用者回報「筆畫像一次全部畫出、錄的時候看不到筆畫」）（2026-07-05）：
  原本 `NarrationStroke` 只有一個筆畫級 `tMs`（起筆時間），點沒有各自時間，`strokesUntil` 起筆時間一到就
  整筆回傳→重播一次畫完。修法：擷取時每個點記自己的 `tMs`（recorder），`strokesUntil` 改為**依點時間裁切、
  末端內插筆尖**使筆畫隨時間長出來（舊資料無點時間→整筆顯示，向後相容）；後端 `StrokeSchema` 的點加 optional
  `tMs`。另外 [NarrationSlideOverlay](frontend/src/pages/play/NarrationSlideOverlay.tsx) 在**錄製時**用同一批
  指標事件維護本地即時筆跡/游標並畫出來，講者邊畫邊看得到紅線。加漸進重播測試；前後端 `tsc`、narrationTracks
  6/6、後端 narration 5/5、i18n 24/24。分支 `fix/narration-progressive-strokes`。
- [x] 旁白改用原生畫筆（顏色/橡皮擦/粗細）＋快照重播（使用者要求「全螢幕用原有畫筆，保留換色橡皮擦」）（2026-07-05）：
  放棄先前的內建紅筆擷取層，改為錄音時直接用原有 [DrawingCanvas](frontend/src/components/DrawingCanvas.tsx)——
  它的 `onLocalChange` 每次筆劃變化回報完整 `{strokes}` 快照（含 color/lineWidth/isEraser）。recorder 為這些快照
  打時間戳（節流 80ms，但筆畫數改變＝完成一筆/橡皮擦刪除時一律記錄）並上傳 `drawSnapshots`；重播用**唯讀
  DrawingCanvas（remoteData 模式）**還原對應時間的快照，故顏色/橡皮擦/粗細全數保留。游標改由 `SlideRenderer`
  新增的 `onWrapperPointerMove`（掛在畫筆 canvas 與 overlay 的共同祖先外框，靠事件冒泡收到移動而不攔截畫筆）
  擷取，重播畫成**十字游標**。後端 narration timeline/segment/manifest 新增 `drawSnapshots`（DrawingData zod
  schema，含上限保護），GET 回 `draw_snapshots`；舊 `drawTrack` 保留相容。純函式 `drawingSnapshotAtTime`＋測試。
  前後端 `tsc`、narrationTracks 7/7、後端 narration 5/5（加 drawSnapshots 往返）、i18n 24/24。分支 `feat/narration-native-pen`。
- [x] 錄音時記錄並重播原有合成語音（TTS）＋切換語音字幕（使用者要求）（2026-07-05）：講者戴耳機，錄音時按播放
  讓系統念某頁 TTS（不進麥克風）。錄音時把這些播放記成 `audioCues {startMs,endMs,page,fromSec}`——recorder 的
  `ttsPlayStart/ttsPlayStop` 開關區間，[NarrationPanel](frontend/src/pages/play/NarrationPanel.tsx) 在錄音期間監聽
  主播放器的 `isPlaying`＋當前頁來驅動（換頁自動關舊開新）。重播時用**獨立隱藏 `<audio>`** 在各區間播放該頁
  `audio_url`（帶 share token、seek 到 `fromSec`＋已過秒數），暫停/結束/離開區間即停；純函式 `audioCueAtTime`。
  字幕在 TTS 區間切成該頁逐字稿（一般播放字幕），其餘用旁白逐字稿。後端 timeline/segment/manifest 加 `audioCues`
  （zod、上限保護），GET 回 `audio_cues`。前後端 `tsc`、narrationTracks 8/8、後端 narration 5/5（audio_cues 往返）、
  i18n 24/24。分支 `feat/narration-record-tts`。
- [x] 修正：一般檢視錄音也要擷取游標/畫筆＋擷取更穩健（使用者回報某段完全沒錄到游標與畫筆）（2026-07-05）：
  native-pen 改版只在**全螢幕**接了擷取佈線，**一般投影片檢視**（`PlayPageSlidePanel`）在移除舊擷取層後沒補上，
  導致在一般檢視錄音時 `cursorTrack`／`drawSnapshots` 全空。修法：`PlayPageSlidePanel` 也接 `onWrapperPointerMove`
  ＋ `onLocalChange`；並改為**不再用單一 `active` 旗標開關 handler**——`NarrationPanel` 一律把 recorder 的
  `onCursorMove`／`onDrawSnapshot` 提供出去（其內部以 `recordingRef` 自我把關、非錄音期間 no-op），兩個檢視都
  無條件呼叫，避免旗標與實際錄音狀態不同步。前端 `tsc`、i18n 24/24、narrationTracks 8/8。分支
  `fix/narration-capture-normal-view`。
- [x] 修正：換頁時畫筆殘留（使用者回報換頁畫筆更新有問題、應相對頁開頭）（2026-07-05）：畫筆是**逐頁**的
  （`DrawingCanvas` 換頁清空、且換頁當下不記快照），但重播用 `drawingSnapshotAtTime` 只按時間找最後一份快照、
  不分頁，導致沒畫東西的新頁**殘留上一頁的筆畫**（實測某 2 段錄音：page 10 畫的一筆殘留顯示到 page 11）。修法：
  每個畫筆快照記下**所屬頁碼**（recorder 以 `currentPageRef` 標記），重播改用 `drawingSnapshotForPage(snaps, ms, page)`
  只取「當前頁、<=ms 的最後一份」快照、否則空白，使每頁畫筆各自獨立、從空白開始（即相對頁開頭）；無頁碼舊資料
  退回不分頁行為。後端 `DrawSnapshotSchema` 加 optional `page`。加逐頁＋舊資料相容測試。前後端 `tsc`、
  narrationTracks 10/10、後端 narration 5/5、i18n 24/24。分支 `fix/narration-draw-per-page`。
- [x] 修正：旁白重播時隱藏頁面原有的已存手繪標註（使用者要求）（2026-07-05）：重播旁白時，投影片主
  `DrawingCanvas` 仍會載入並顯示該頁存在伺服器的手繪標註，疊在旁白重播筆畫上。加 `narrationPlaying` 旗標
  （由 `NarrationPanel` 依 `playingId` 設定），播放中時 `PlayPageSlidePanel` 與 `PlayPageFullscreen` 皆不渲染
  編輯用 `DrawingCanvas`，只顯示旁白自己錄到的筆畫。前端 `tsc`、i18n 24/24。分支 `fix/narration-hide-saved-drawing`。
- [x] 修正：旁白重播只顯示「錄製期間新增」的筆畫；新增筆畫永久留在頁面（使用者要求）（2026-07-05）：原本畫筆快照
  存的是 `DrawingCanvas` **完整** strokes（含錄製前既有），重播看到的「原有筆畫」其實是快照裡複製的既有部分。改為
  只記**增量**：`DrawingCanvas` 載入頁面後回報既有筆數 baseline（並於 `baselineSignal`＝錄製開始時再回報一次以鎖定當前
  頁），recorder 記各頁 baseline、只存 `strokes.slice(base)`。重播（唯讀 canvas）因此只顯示這段錄製新增的筆畫；
  重播中隱藏編輯用 canvas（既有標註不顯示）。永久保存不變——錄製時原生 `DrawingCanvas` 仍把既有＋新增存回該頁，
  故新增筆畫錄完後留在每頁。前端 `tsc`、i18n 24/24、narrationTracks 10/10。分支 `fix/narration-draw-delta-only`。
- [x] T9：影片輸出（ffmpeg）（2026-07-11 盤點勾）：這是初版 MVP 規劃清單的殘留項目（本節標題本就註明「下方為初版 MVP 記錄，已被上方分段模型取代」）。查證確認早已完整實作且持續維護：[generateVideo.ts](backend/src/worker/steps/generateVideo.ts) 把各頁圖片＋音檔以 ffmpeg 合成單一影片（含混合頁面尺寸的 scale/pad 處理、逾時保護、同一 pdfId 併發生成的鎖防止輸出檔案損毀等，均有對應 BLOG.md 記錄的修正歷程）；上傳流程（`upload.ts`）自動排入生成，`PlayPageHeader` 提供「生成／重新生成影片」按鈕與完成後的下載連結。純盤點關檔，無新增程式碼。

### （下方為初版 MVP 記錄，已被上方分段模型取代）
## 簡報旁白錄音 MVP（使用者要求，2026-07-05）★ 大功能整合

使用者要求把 NEW_FEATURE.md 的「錄音模式」真正做成可用功能。先前 loop 已完成資料層純函式
（`buildSlideTimeline`／`slideAtTime`／`recordingSession`）；本次接上實際的**錄音、儲存、UI、同步播放**，
交付 MVP（**不含影片輸出**，列為後續）。**本項為使用者要求的功能整合，不計入 100 輪計數。**

- [x] 簡報旁白 MVP：播放頁錄旁白（音檔＋翻頁時間軸）→ 上傳 → 同步播放（自動翻頁）。
  - **後端**：`services/storage.ts` 新增 `narrationDir`／`narrationAudioPath`／`narrationTimelinePath`；新增
    [narration.ts](backend/src/routes/pdfs/narration.ts) 四端點——`POST /api/pdfs/:id/narration`（multipart：音檔＋
    `timeline` JSON，編輯權限、zod 驗證時間軸）、`GET /narration`（metadata：exists／duration／segments，讀取權限）、
    `GET /narration/audio`（串流 webm，讀取權限）、`DELETE /narration`（編輯權限）；於 `index.ts` 註冊。每份簡報
    一段旁白、存檔於 `<pdf>/narration/`（audio.webm＋timeline.json），不需 DB migration。新增
    `narration.test.ts`（3 組：owner round-trip 上傳→get→串流→刪除、非擁有者上傳 403、時間軸非法 400）。
  - **前端**：`api/pdfs.ts` 新增 `getNarration`／`uploadNarration`（FormData）／`narrationAudioUrl`／`deleteNarration`
    ＋型別；新增 hook [useNarrationRecorder.ts](frontend/src/hooks/useNarrationRecorder.ts)（`MediaRecorder` 錄音＋
    `recordingSession` 記錄翻頁，停止時 `stopRecording` 產時間軸並上傳；含麥克風釋放、不支援時 no-op）；新增
    [NarrationPanel.tsx](frontend/src/pages/play/NarrationPanel.tsx)（擁有者/協作者可錄/重錄/刪；任何可讀者可播放，
    播放時 `onTimeUpdate` → `slideAtTime` → `setCurrentIdx` **自動翻頁**），掛在播放頁側邊欄「slides」分頁。新增
    13 個 `play.narration.*` i18n 鍵（zh-TW／en，parity 24/24）。
  - **測試/驗證**：後端 `narration` 3/3；前後端 `tsc --noEmit` 通過；`recordingSession` 7/7、`slideTimeline` 13/13
    回歸；i18n parity 24/24。錄音/播放的瀏覽器行為（`getUserMedia`／`MediaRecorder`／`<audio>`）屬瀏覽器端、無法
    於 sandbox 單元測，改由端到端 API round-trip＋純函式測試覆蓋資料流。分支 `feat/narration-recording`，已 merge
    回 master。BLOG.md 新增對應 section。
  - **後續（未做）**：影片檔輸出（ffmpeg 合成畫面＋音訊）；多段旁白／逐頁重錄；錄音時的暫停/續錄；行動裝置相容性測試。

## 未完成項目（待使用者決定）

以下兩項屬範圍大或涉 CI 行為變更，**不宜於自動 loop 中逕行**，需使用者裁示後再進行：

- [ ] 系統性採用 `mapApiErrorToHumanMessage`：目前約 55 處 catch 區塊直接 `setError(err.message)` 顯示後端原始 message、繞過既有的錯誤訊息映射（前端僅 2 處 `UploadButton`、`ImportTextPage` 使用 mapper）。全面改造屬較大工程，且各 catch 上下文不同、許多後端 message 已是中文（未必都是英文洩漏），逐點需產品判斷顯示風格，故列為待使用者決定。
- [ ] 把前端測試納入 root `npm test`：目前 root 測試腳本未涵蓋前端 `node:test` 測試。納入涉及 CI 行為變更與 `npm install`（sandbox 無法驗證），列為待使用者決定。

## AI 導師錯誤與空答處理（第一八八輪，2026-07-04）

推進 §「AI 導師（PageAskPanel）回答品質改善」backlog 的「錯誤與空答處理」項：強化 prompt 防杜撰、
空答保底，並把前端錯誤改走 `mapApiErrorToHumanMessage`。

- [x] AI 導師禁止杜撰 + 空答保底 + 前端錯誤走人性化 mapper。
  - 修改說明（2026-07-04）：
    - **禁止杜撰（prompt）**：`/ask` system prompt 的「查無資訊」條款由「請誠實說明」強化為「只能依
      提供內容作答、嚴禁杜撰／臆測，找不到時明確回『找不到相關資訊』並建議換個問法或查看相關頁面」。
    - **空答保底 + 換行正規化收斂（可測純函式）**：新增 [tutorAnswer.ts](backend/src/routes/pdfs/tutorAnswer.ts)
      的 `finalizeTutorAnswer(raw)`——把原本內聯於 `/ask` 的「字面 `\n`→真換行（保留 `\nabla` 等 LaTeX
      指令）」正規化抽出並固化，且在 trim 後為空字串時回傳固定提示 `TUTOR_NO_ANSWER_FALLBACK`（避免前端
      出現空白導師泡泡、涵蓋模型回空的情況）。route 改用之。
    - **前端錯誤人性化**：`usePageAsk` 的 catch 由 `err.message`／`askFailed` 改為
      `mapApiErrorToHumanMessage(err, t).message`（code-aware、已在地化，與 UploadButton／ImportTextPage 一致）。
  - 測試：後端新增 `tutor-answer.test.ts`（7 組：字面 `\n\n`/`\n`/`\r\n`→換行、保留 `\nabla`/`\rho`/
    `\right`/`\times`、trim、空/空白/`\n\n`→fallback、正常答案不變）+ `page-ask.test.ts` 新增 2 整合測試
    （prompt 含「禁止杜撰／找不到相關資訊」、模型回空白→回應為 fallback 文案）。前後端 `tsc --noEmit` 通過；
    後端 ask 相關 13/13（Node 22）、前端錯誤映射 7/7、i18n parity 不變。分支 `feat/ask-error-and-empty-answer`，
    已 merge 回 master。BLOG.md 新增對應 section。
  - 說明：「偵測『查無資訊』語句給固定提示」一項，改以**空答保底**（模型回空→固定提示）實作，刻意不做
    脆弱的自然語言片語偵測（易誤判傷 UX）；防杜撰改由 prompt 從源頭處理。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 67 個完成項目（67/100，未達上限）。

## AI 導師回答長度精簡／詳細切換（第一八七輪，2026-07-04）

推進 §「AI 導師（PageAskPanel）回答品質改善」backlog 的「輸出長度／結構控制」項：原 system prompt
一律要求「完整、不刻意精簡」，長答常過度冗長且無進度感。新增每次提問可選「精簡／詳細」。

- [x] AI 導師新增「精簡／詳細」回答長度切換（可測純函式 + 前後端接線）。
  - 修改說明（2026-07-04）：後端新增純函式 [askVerbosity.ts](backend/src/routes/pdfs/askVerbosity.ts)
    的 `askVerbosityInstruction(verbosity)`——`brief` 回精簡指示（結論先行、1～3 句重點、避免冗長）、
    `detailed`（含未指定）回詳盡指示（同樣「結論先行、先給重點摘要再展開」以改善長答可讀性）。
    `AskPageBodySchema` 新增 `verbosity: z.enum(['brief','detailed']).optional()`；`/ask` 把該指示接到
    system prompt 末尾，並把原硬編的「盡量解釋透徹、不要刻意精簡」改為中性的「清楚、有條理」（長度改由
    verbosity 控制）。前端：`askPageQuestion` 新增 `verbosity` 參數；`usePageAsk` 新增 `pageAskVerbosity`
    狀態（預設 detailed）+ setter 並隨每次提問送出；`PlayPageContext` 型別同步；`PageAskPanel` 於輸入框
    上方加「回答長度：精簡｜詳細」分段切換。新增 i18n 三鍵（zh-TW／en，parity 24/24）。
  - 測試：後端 `ask-verbosity.test.ts`（4 組純函式）+ `page-ask.test.ts` 新增整合測試（未指定→prompt 帶
    「本次回答長度：詳細」、`verbosity:'brief'`→帶「精簡」且不含「詳細」）。前後端 `tsc --noEmit` 通過；
    後端 ask 相關 8/8（Node 22）、前端 i18n 24/24。分支 `feat/ask-verbosity-toggle`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 66 個完成項目（66/100，未達上限）。

## AI 導師回答的引用頁碼可點擊跳頁（第一八六輪，2026-07-04）

推進 §「AI 導師（PageAskPanel）回答品質改善」backlog 的「引用頁碼可點擊」項：AI 導師回答會依
prompt 規則以「（第 N 頁）」標示跨頁引用，但先前是純文字，讀者得自行手動翻頁查證。

- [x] AI 導師回答下方新增「引用頁碼」可點擊捷徑（可測純函式解析 + 點擊跳頁）。
  - 修改說明（2026-07-04）：新增前端純函式 [extractCitedPages.ts](frontend/src/lib/extractCitedPages.ts)
    的 `extractCitedPages(text)`——以「第 N 頁」寬鬆樣式（容許空白變化）掃描回答全文，回傳升冪、
    去重、正整數的頁碼清單（是否有效／排除當前頁交由呼叫端）。[PageAskPanel.tsx](frontend/src/pages/play/PageAskPanel.tsx)
    在每則 AI 導師答案下方（非答案本身、不動 `MarkdownMath` 渲染路徑）新增一列「引用頁碼」晶片，
    僅顯示實際存在於 `deckPages` 且非目前頁的頁碼，點擊以 `setCurrentIdx` 對應索引跳頁。新增 i18n 鍵
    `play.sidebar.pageAsk.citedPagesLabel`／`jumpToPage`（zh-TW／en，parity 24/24）。新增
    `extractCitedPages.test.ts`（7 組：單頁、多頁升冪去重、空白變化、忽略原始來源、忽略第 0 頁、
    空／無引用回空、重複呼叫穩定不受 regex lastIndex 影響）。前端 `tsc --noEmit` 通過、新測試 7/7、
    i18n 24/24。分支 `feat/ask-clickable-page-citations`，已 merge 回 master。BLOG.md 新增對應 section。
  - 同輪順帶更新：確認「Markdown 渲染」項已由 `MarkdownMath` 於先前輪次解決，補記為完成（**不計入**）。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 65 個完成項目（65/100，未達上限）。

## AI 導師多輪對話脈絡字數上限管理（第一八五輪，2026-07-04）

推進 §「AI 導師（PageAskPanel）回答品質改善」backlog 的「保留對話脈絡的上限管理」項：`/ask`
端點原本把 history 全量帶入 prompt，schema 僅限輪數（20）與單則長度（8000），最壞約 160,000 字，
會反過來把 corpus（14000）/來源全文（12000）擠出 token 預算。

- [x] AI 導師 `/ask` history 加字數上限（保留最新連續數輪 / 可測純函式）。
  - 修改說明（2026-07-04）：新增 `backend/src/routes/pdfs/askHistoryBudget.ts` 純函式
    `budgetChatHistory(history, maxChars)`——由新到舊累加 content 長度、保留能放入預算的最新連續
    數輪（先丟最舊）；最新一則單獨超標時截斷保留（前綴「……（前略）……」、保留尾段）而非整段
    丟棄；`maxChars ≤ 0`／空歷史回空、不改動輸入。`page-operations.ts` 新增常數
    `ASK_HISTORY_MAX_CHARS = 8000`，`/ask` 在送入模型前先 `budgetChatHistory` 收斂再 `.map`；
    輪數上限仍由 schema 把關。新增 `ask-history-budget.test.ts`（7 組）。後端 `tsc --noEmit` 通過；
    新測試 7/7 + `page-ask` 整合測試回歸（Node 22，共 10 綠）。分支 `feat/ask-history-char-budget`，
    已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 64 個完成項目（64/100，未達上限）。

## 修復 export/import round-trip 測試（第二二一輪，2026-07-05）★ 第 100 項 · 達上限

第二二〇輪發現的既有失敗——`export-import-zip-interactive.test.ts` 的
`export.zip -> import.zip round-trips polls, quizzes and slide animations` 在 master 即 `ReferenceError:
pageUid is not defined`。本輪修復之，作為本次計數的第 100（最後）項。

- [x] 修 `export-import-zip-interactive` 測試的未定義 `pageUid`（測試 bug、非產品 bug）。
  - 修改說明（2026-07-05）：根因為測試第 202 行斷言「import 保留原始 page_uid」時引用 `pageUid`，但第 139 行
    `const { animationRelPath } = seedPdfWithInteractiveData(id)` 只解構了 `animationRelPath`、漏了 `pageUid`
    （seed 函式回傳 `{ pageUid, animationRelPath }`，`pageUid = 'uidpage001'`）。改為
    `const { pageUid, animationRelPath } = …`。純測試修正、未動產品碼。後端 `tsc --noEmit` 通過；該檔 1/1 通過，
    並確認產品行為正確（import 依 `page-uids.json`／metadata 沿用匯出端 page_uid，而非重新產生）。分支
    `fix/export-import-test-pageuid`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 **100** 個完成項目（**100/100，已達上限**）。

> ⛔ **已達 100 項門檻（LOOP.md 第 3 條）。** 自動 loop 就此**停止新增與執行新項目**。等待使用者裁示：
> (a) **重設計數**——在本檔最後新增一行 `---- 計數重設 ----`，之後從 0 重新起算；或
> (b) **調整／取消門檻**（例如改為 200）。在收到指示前，後續 cron 觸發時不再開新項目。
> 另有兩項**待裁示的既有議題**保留於下方各輪記錄：`buildContentDisposition` 兩份不同實作待統一（需決定採哪套、屬行為變更）。

## zip 下載回應標頭收斂為 sendZipDownload（去重）+ 發現既有失敗（第二二〇輪，2026-07-05）

延續盤點：`export.zip` 與批次匯出下載都以相同 4 個標頭（content-type/length、cache-control、content-disposition）
回傳 zip buffer，逐字重複。

- [x] 抽出 `sendZipDownload(reply, buffer, filename)`（去重 2 處 / 行為等價）。
  - 修改說明（2026-07-05）：`export.ts` 新增 `sendZipDownload`（設 4 標頭＋`buildContentDisposition`＋`reply.send`）。
    `export.ts` 單份匯出與 `batch-export.ts` 批次下載改用之（batch 原 import 的 `buildContentDisposition` 改為
    `sendZipDownload`）。後端 `tsc --noEmit` 通過；`export-zip-cjk-filename`＋`batch-export` 共 7/7 通過（涵蓋
    sendZipDownload 兩條路徑）。分支 `refactor/send-zip-download`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 99 個完成項目（99/100，未達上限）。

### 本輪順帶發現（**待處理**，非本輪修）

- [x] **（既有失敗，已於第二二一輪修復）`export-import-zip-interactive.test.ts` 的 round-trip 測試**
  `ReferenceError: pageUid is not defined`。**根因為測試 bug、非產品 bug**：第 202 行斷言「import 保留原始
  page_uid」用到 `pageUid`，但第 139 行 `const { animationRelPath } = seedPdfWithInteractiveData(id)` 漏解構
  `pageUid`（seed 函式回傳 `{ pageUid, animationRelPath }`）。修法：改為 `const { pageUid, animationRelPath } = …`。
  修復後該檔 1/1 通過，且確認產品行為正確（import 確實沿用匯出端 page_uid）。見下方「修復 export/import
  round-trip 測試」section。
- [ ] **（既有重複，待收斂需裁示）`buildContentDisposition` 有兩份不同實作**：`downloadFilename.ts`（asciiFallback
  將 `"`、`\` 換成 `_`；`filename*` 用 `encodeURIComponent`）與 `export.ts`（`"`→`'`；`filename*` 另把 `'()`
  百分比轉義）。兩者對含引號/括號的檔名輸出不同，統一屬**行為變更**、需決定採哪一套，故未於自動 loop 逕改。

## 後端 group id regex 收斂到 shared（去重）（第二一九輪，2026-07-05）

延續第二一八輪：group id 格式 regex `/^grp-[A-Za-z0-9_-]{8,64}$/` 在 `pdfPermissions.ts` 與 `groups.ts`
各寫一份（兩檔以不同方式包裝：bare string vs `{groupId}` 物件參數）。

- [x] 抽出共用 `GROUP_ID_RE` 到 `shared.ts`（去重 2 處）。
  - 修改說明（2026-07-05）：`routes/pdfs/shared.ts` 新增 `export const GROUP_ID_RE`。`pdfPermissions.ts`
    （`z.string().regex(GROUP_ID_RE)`）與 `groups.ts`（`z.object({ groupId: z.string().regex(GROUP_ID_RE, ...) })`）
    改用共用常數，各自的包裝維持不變。後端 `tsc --noEmit` 通過；`pdf-permissions-api`＋`groups-api` 10/10 回歸。
    分支 `refactor/shared-group-id-re`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 98 個完成項目（98/100，未達上限）。

## 後端 EmailSchema 收斂到 shared（去重）（第二一八輪，2026-07-05）

延續盤點（後端）：`z.string().trim().toLowerCase().email().max(320)` 這個 email zod schema 在
`pdfPermissions.ts` 與 `groups.ts` 各定義一份（ACL/群組成員管理）。

- [x] 抽出共用 `EmailSchema` 到 `shared.ts`（去重 2 處）。
  - 修改說明（2026-07-05）：`routes/pdfs/shared.ts` 新增 `export const EmailSchema`（trim＋lowercase＋email＋
    max 320）。`pdfPermissions.ts`／`groups.ts` 移除各自的本地 `EmailSchema`、改 import 共用版（兩檔的
    `GroupIdSchema` 形狀不同、維持各自定義不動）。後端 `tsc --noEmit` 通過；`pdf-permissions-api`＋`groups-api`
    共 10/10 回歸通過。分支 `refactor/shared-email-schema`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 97 個完成項目（97/100，未達上限）。

## Email 驗證正規表示式收斂為共用純函式（第二一七輪，2026-07-05）

延續盤點：`EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/` 在 `AccessControlPanel` 與 `GroupsManager` 各定義一份、
用於「加入名單/成員」的可加入判斷，無測試。

- [x] 抽出 `isValidEmail`（去重 2 處 / 可測）。
  - 修改說明（2026-07-05）：新增 [isValidEmail.ts](frontend/src/lib/isValidEmail.ts) 的 `isValidEmail(email)`
    （沿用同一寬鬆規則：本地部分＋`@`＋網域＋`.`＋TLD）。`AccessControlPanel`（`canAdd`）與 `GroupsManager`
    （`canAddMember`）移除本地 `EMAIL_RE`、改用之。新增 `isValidEmail.test.ts`（3 組：一般 email、缺 @/網域/TLD、
    空白/含空格）。前端 `tsc --noEmit` 通過、3/3 通過。分支 `refactor/is-valid-email`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 96 個完成項目（96/100，未達上限）。

## 最近搜尋統一到共用模組（修跨檔不一致）（第二一六輪，2026-07-05）

延續盤點：發現 `HomePage` 自行實作了一套「最近搜尋」（讀/存/移除/清除），與 `GlobalSearchBox` 使用的
共用 [recentSearches.ts](frontend/src/lib/recentSearches.ts) **寫入同一個 localStorage key `makeslide.recentSearches`**，
但規則不一致（HomePage 上限 5、大小寫敏感去重；lib 上限 8、大小寫不敏感）——兩處交錯使用會互相覆寫、行為不
一致，屬**跨檔不一致的潛在 bug**。

- [x] `HomePage` 最近搜尋改用共用 `recentSearches.ts`（修不一致 / 去重）。
  - 修改說明（2026-07-05）：`recentSearches.ts` 新增 `removeRecentSearch(query)`（精確移除一筆、持久化、回更新
    清單；補 2 測試）。`HomePage` 移除本地 `readRecentSearches`／`saveRecentSearch`／`removeRecentSearch` 與
    `RECENT_SEARCHES_STORAGE_KEY`／`MAX_RECENT_SEARCHES`，改用 lib 的 `getRecentSearches`／`addRecentSearch`／
    `removeRecentSearch`／`clearRecentSearches`（清除全部原本是內聯 `removeItem`，改用 `clearRecentSearches`）。
    **行為統一**：HomePage 的最近搜尋現與 GlobalSearchBox 一致（上限 8、大小寫不敏感），消除同 key 兩套規則的
    不一致。前端 `tsc --noEmit` 通過、recentSearches 8/8。分支 `refactor/unify-recent-searches`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 95 個完成項目（95/100，未達上限）。

## user_code 讀取去重（重複 async 函式 + magic string 收斂）（第二一五輪，2026-07-05）

延續盤點：`resolveConfiguredUserCode`（讀 localStorage user_code、登入則以後端 settings 覆蓋）在 `play/utils.ts`
已匯出且有 3 個消費者，但 `QuizBuilderPage` 另存了一份**完全相同**的本地複本；magic string `'makeslide.user_code'`
更在 `play/utils`／`QuizBuilderPage`／`SettingsPage` 各定義一次。

- [x] 去重 `resolveConfiguredUserCode` 複本 + 收斂 `LOCAL_USER_CODE_KEY`（3→1）。
  - 修改說明（2026-07-05）：`play/utils.ts` 的 `LOCAL_USER_CODE_KEY` 改為 `export`。`QuizBuilderPage` 移除本地
    複本的 `resolveConfiguredUserCode` 與 `LOCAL_USER_CODE_KEY`，改 `import { resolveConfiguredUserCode } from './play/utils'`，
    並移除因此不再使用的 `getAuthStatus`／`getSystemAiSettings` 匯入。`SettingsPage` 移除元件內重複的
    `LOCAL_USER_CODE_KEY`，改 import `play/utils` 的。行為等價（複本與正本 byte-identical）；由 `tsc --noEmit`
    把關（此函式為整合性、原本即無單元測試）。前端 `tsc --noEmit` 通過。分支 `refactor/dedupe-user-code`，
    已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 94 個完成項目（94/100，未達上限）。

## localStorage JSON 陣列讀取通用化 + 去重（第二一四輪，2026-07-05）

延續第二一三輪：`HomePage` 的 `readStoredCustomCategories`／`readRecentSearches` 也各自內聯同一段 localStorage
「讀值→`JSON.parse`→確認陣列」safe-parse（僅元素後處理不同），無測試。

- [x] 抽出通用 `readJsonArrayFromStorage` 並讓數字/字串讀取共用（去重 3 處 / 可測）。
  - 修改說明（2026-07-05）：[storageNumberArray.ts](frontend/src/lib/storageNumberArray.ts) 新增通用
    `readJsonArrayFromStorage(key, storage?)`（回 `unknown[]`，非法/缺值/非陣列/拋錯皆 `[]`）；`readNumberArrayFromStorage`
    改為 `readJsonArrayFromStorage(...).filter(isNumber)`。`HomePage` 的 `readStoredCustomCategories`（map trim+filter）
    與 `readRecentSearches`（filter string + slice）改用通用版、移除各自的 try/catch 與 SSR guard（helper 已涵蓋）。
    測試新增 2 組 `readJsonArrayFromStorage`（原始陣列原樣、壞 JSON/非陣列/缺值/拋錯回空），共 7/7。前端
    `tsc --noEmit` 通過。分支 `refactor/read-json-array-storage`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 93 個完成項目（93/100，未達上限）。

## localStorage 數字陣列安全讀取抽出純函式（第二一三輪，2026-07-04）

延續盤點：`PlayPage` 的 bookmarks／importantPages 兩個 useState 初始化，內聯相同的「localStorage 讀 JSON→
確認陣列」safe-parse、無測試。

- [x] 抽出 `readNumberArrayFromStorage`（去重 2 處 / 可測 / DI）。
  - 修改說明（2026-07-04）：新增 [storageNumberArray.ts](frontend/src/lib/storageNumberArray.ts) 的
    `readNumberArrayFromStorage(key, storage?)`——讀值→`JSON.parse`→是陣列才回、非法/缺值/getItem 拋錯皆回 `[]`；
    並過濾非數字元素（比原 `as number[]` 轉型更穩健），可注入 storage 供測試。`PlayPage` 兩個 useState 初始化改用
    之。新增 `storageNumberArray.test.ts`（5 組：讀數字陣列、濾非數字、缺值/壞 JSON/非陣列回空、無 storage 回空、
    getItem 拋錯回空）。前端 `tsc --noEmit` 通過、5/5 通過。分支 `refactor/read-number-array-storage`，已 merge
    回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 92 個完成項目（92/100，未達上限）。

## 課程包下載改用 api client + 檔名解析純函式（第二一二輪，2026-07-04）

延續盤點：`PlayPageHeader` 課程包下載用元件內 raw `fetch` POST + 內聯 content-disposition 檔名 regex，繞過
api client 錯誤處理、且檔名解析無測試。

- [x] 課程包下載改用 api client `fetchCoursePackage` + 抽出 `filenameFromContentDisposition`（可測）。
  - 修改說明（2026-07-04）：新增 [contentDisposition.ts](frontend/src/lib/contentDisposition.ts) 的
    `filenameFromContentDisposition(header, fallback)`（取 `filename="..."`、缺則 fallback）。`api/pdfs.ts` 新增
    `fetchCoursePackage(id)`（POST、`parseErrorBody`、回 `{blob, filename}`，檔名走該純函式）。`PlayPageHeader`
    改用之並以 `downloadBlob` 下載；失敗維持原本靜默行為（!ok→throw→空 catch，與原 `!ok return` 等價）。新增
    `contentDisposition.test.ts`（4 組：取引號檔名、缺標頭 fallback、無引號 fallback、CJK 檔名）。前端
    `tsc --noEmit` 通過、4/4 通過。分支 `refactor/course-package-api`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 91 個完成項目（91/100，未達上限）。

## 設定頁快取清除改用 api client（第二一一輪，2026-07-04）

延續盤點：`SettingsPage` 以直接 `fetch` 打 `system/thumbnail-cache`、`admin/cache`（DELETE），各自寫
`if(!resp.ok){setMsg;return}`＋`catch{setMsg(null)}`，繞過 api client 一致的錯誤處理。

- [x] 縮圖/產物快取清除改用 api client `clearThumbnailCache`／`clearArtifactCache`。
  - 修改說明（2026-07-04）：`api/system.ts` 新增 `clearThumbnailCache()`／`clearArtifactCache()`（DELETE、
    走 `parseErrorBody`、回各自的 JSON 形狀）。`SettingsPage` 兩個 handler 改用之、移除元件內 raw fetch 與
    `resp.ok` 判斷。行為微調（更佳）：原本網路錯誤（catch）不顯示訊息，現與 !ok 一致改顯示按鈕標籤 fallback
    訊息，讓失敗都有回饋；成功路徑不變。前端 `tsc --noEmit` 通過（api HTTP 包裝一向不另做單元測試）。分支
    `refactor/settings-cache-api-client`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 90 個完成項目（90/100，未達上限）。

## 課後報告面板改用 api client（去重型別/直呼 fetch）（第二一〇輪，2026-07-04）

延續盤點：`PostClassReportPanel` 自行定義 `StudentRecord`／`StudentAttempt`／`StudentQuestionResult`（與
api client 既有的同名/結構完全一致者重複），且以直接 `fetch` 讀 `report/students`、`report/ai-suggestions`，
繞過 api client 一致的 `parseErrorBody` 錯誤處理。

- [x] 課後報告面板改用 api client：去重型別 + 收斂直呼 fetch。
  - 修改說明（2026-07-04）：`api/pdfs.ts` 新增 `fetchReportAiSuggestions(id)`（比照 `fetchPdfStudentRecords`、
    走 `parseErrorBody`）。`PostClassReportPanel` 移除 3 個與 api client 結構相同的本地 interface，改 `import`
    api 的 `StudentRecord`；學生名單改用既有 `fetchPdfStudentRecords(pdfId)`、AI 建議改用 `fetchReportAiSuggestions(pdfId)`，
    移除元件內兩段 ad-hoc `fetch`＋`r.ok ? … : reject` 樣板。前端 `tsc --noEmit` 通過（型別相容由 tsc 保證）。
    分支 `refactor/report-panel-api-client`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 89 個完成項目（89/100，未達上限）。

## 檔案下載樣板收斂為共用工具（第二〇九輪，2026-07-04）

延續盤點：`document.createElement('a')` + 設 href/download + click（+object URL 建/釋放）的下載樣板在 5 處
重複（首頁匯出/批次匯出、報告摘要、測驗 JSON、課程包），無測試。

- [x] 抽出檔案下載共用工具 `triggerDownload`／`downloadBlob`（去重 5 處 / 可測 / DI）。
  - 修改說明（2026-07-04）：新增 [download.ts](frontend/src/lib/download.ts)——`triggerDownload(href, filename)`
    下載已知 URL（伺服器端點或 object URL）；`downloadBlob(blob, filename)` 建 object URL 後下載並 `revoke`。
    沿用 `clipboard.ts` 的依賴注入風格（可注入 document／URL 供測試、無 DOM 環境為 no-op）。5 處改用之：
    `HomePage` 匯出＋批次匯出（`triggerDownload`）、`PostClassReportPanel` 報告摘要、`QuizBuilderPage` 測驗
    JSON、`PlayPageHeader` 課程包（`downloadBlob`）。blob 路徑統一加上 appendChild/remove（更穩健、對既有行為
    無害）。新增 `download.test.ts`（3 組：triggerDownload 設屬性/append/click/remove、downloadBlob 建 URL→下載
    →revoke、無 DOM/URL 時 no-op）。前端 `tsc --noEmit` 通過、3/3 通過。分支 `refactor/download-helper`，已 merge
    回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 88 個完成項目（88/100，未達上限）。

## [0,1] 內聯夾界改用共用 clamp（第二〇八輪，2026-07-04）

延續盤點：`PlayPage`／`AnimationEditorTab` 尚有 6 處以 `Math.min(1, Math.max(0, value))` 內聯夾界到 [0,1]
（游標座標、spotlight/overlay/pointer 透明度），未使用既有且已測的 `clamp`。

- [x] 6 處 [0,1] 內聯夾界改用共用 `clamp`（一致性 / 復用已測 helper）。
  - 修改說明（2026-07-04）：`PlayPage`（cursor_x/cursor_y 各 1）與 `AnimationEditorTab`（spotlightOpacity、
    overlayImageOpacity、pointerOpacity×2）的 `Math.min(1, Math.max(0, …))` 改為 `clamp(…, 0, 1)`（兩檔皆已
    import clamp）。與原式位元等價、無行為變更；`clamp` 已有測試故不另加。屬一致性清理（消除內聯 min/max、
    收斂到單一 helper）。前端 `tsc --noEmit` 通過。分支 `refactor/reuse-clamp-opacity`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 87 個完成項目（87/100，未達上限）。

## 指標正規化座標收斂為共用純函式（第二〇七輪，2026-07-04）

延續盤點：播放頁/遙控頁多處 onPointerMove/Up 內聯 `Math.min(1, Math.max(0, (clientX-rect.left)/rect.width))`
（x、y 各一份）計算「元素內正規化 [0,1] 座標」，重複且無測試。

- [x] 抽出指標正規化座標純函式 `normalizedPointerPosition`（去重 4 處 / 可測 / 復用 clamp）。
  - 修改說明（2026-07-04）：新增 [normalizedPointerPosition.ts](frontend/src/lib/normalizedPointerPosition.ts) 的
    `normalizedPointerPosition(clientX, clientY, rect)`——回 `{x, y}`、各以既有 `clamp(..,0,1)` 夾界（與原
    `Math.min(1,Math.max(0,..))` 位元等價、含 width/height=0 的 NaN 行為）。`PlayPageSlidePanel`（2 處影像框選）、
    `RemoteControllerPage`（`getNormCoords`）、`PlayPage`（游標推送）共 4 處改用之。新增
    `normalizedPointerPosition.test.ts`（4 組：中心、左上/右下角、超界夾 0/1）。前端 `tsc --noEmit` 通過、4/4
    通過。分支 `refactor/normalized-pointer-position`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 86 個完成項目（86/100，未達上限）。

## 投票選項清理收斂為共用純函式（第二〇六輪，2026-07-04）

延續盤點（轉後端）：`detail.ts` 建立投票有 2 處內聯 `options.map(o=>o.trim()).filter(Boolean)`（AI 版另
`.slice(0,6)`），送出前清理無測試。

- [x] 抽出投票選項清理純函式 `sanitizePollOptions`（去重 2 處 / 可測）。
  - 修改說明（2026-07-04）：在 [pollOptions.ts](backend/src/routes/pdfs/pollOptions.ts) 新增
    `sanitizePollOptions(options, limit?)`——去空白、濾空項，並在有 `limit` 時清理後取前 N 個。`detail.ts` 手動
    建立投票改用 `sanitizePollOptions(body.data.options)`、AI 產生投票改用 `sanitizePollOptions(generated.data.options, 6)`，
    行為等價。`poll-options.test.ts` 新增 4 組（去空白濾空、清理後夾 limit、無 limit 保留全部、全空/空回空）。
    後端 `tsc --noEmit` 通過、poll-options 9/9 通過。分支 `refactor/sanitize-poll-options`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 85 個完成項目（85/100，未達上限）。

## 標籤字串解析收斂為共用純函式（第二〇五輪，2026-07-04）

延續既有程式碼盤點：`HomePage`／`PdfCard` 有 5 處內聯相同的「逗號分隔標籤字串 → 去空白非空陣列」解析、
無測試。

- [x] 抽出標籤解析純函式 `parseTags`（去重 5 處 / 可測）。
  - 修改說明（2026-07-04）：新增 [parseTags.ts](frontend/src/lib/parseTags.ts) 的 `parseTags(raw)`——
    `(raw ?? '').split(',').map(trim).filter(Boolean)`，null/undefined/空回空陣列。`HomePage` 4 處（標籤晶片、
    標籤過濾、加標籤）與 `PdfCard` 1 處改用之。其中標籤過濾原變體未 filter 空字串，但因比對的 tagFilter 皆非
    空、`includes` 結果不受影響，改用 filter 版行為等價。新增 `parseTags.test.ts`（4 組：split+trim、濾空項、
    null/undefined/空回空、單一標籤）。前端 `tsc --noEmit` 通過、4/4 通過。分支 `refactor/parse-tags`，已 merge
    回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 84 個完成項目（84/100，未達上限）。

## 逐字稿朗讀時間預估抽出純函式（第二〇四輪，2026-07-04）

延續既有程式碼盤點：`PlayPageSlidePanel` 逐字稿編輯區即時預估「字數 → 朗讀時間 mm:ss」的內聯邏輯
（`Math.round(chars/4)` 再手組字串）無測試。

- [x] 抽出朗讀時間預估純函式 `estimateSpeakingSeconds`／`estimateSpeakingTimeLabel`（可測 / 固化 chars/4 heuristic）。
  - 修改說明（2026-07-04）：新增 [speakingTimeEstimate.ts](frontend/src/lib/speakingTimeEstimate.ts)——
    `estimateSpeakingSeconds(chars)`（每秒約 4 字、四捨五入、非正/非有限回 0）與 `estimateSpeakingTimeLabel(chars)`
    （組成 m:ss、分不補零、秒補兩位，沿用原格式）。`PlayPageSlidePanel` 改用之，行為完全等價。新增
    `speakingTimeEstimate.test.ts`（4 組：chars/4 四捨五入、非正/NaN 回 0、m:ss 格式、空輸入 0:00）。前端
    `tsc --noEmit` 通過、4/4 通過。分支 `refactor/speaking-time-estimate`，已 merge 回 master。BLOG.md 新增對應
    section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 83 個完成項目（83/100，未達上限）。

## 錄音 session 模型純函式（第二〇三輪，2026-07-04）

推進錄音功能的資料層：銜接「錄音期間逐次切頁通知」與已固化的 `buildSlideTimeline`／`slideAtTime`
（第一九〇、一九四輪），補上中間的 session 累積層。仍不含 MediaRecorder／儲存／UI。

- [x] 抽出錄音 session 模型 `startRecording`／`recordSlideSwitch`／`stopRecording`（可測 / 錄音資料層中間層）。
  - 修改說明（2026-07-04）：新增 [recordingSession.ts](frontend/src/lib/recordingSession.ts)——`startRecording(page, now)`
    以起始頁建立 session；`recordSlideSwitch(session, page, now)` append 事件（切到同頁則回原參考 no-op、
    不改輸入）；`stopRecording(session, now)` 以 `max(0, now−start)` 為時長交給 `buildSlideTimeline` 產出時間軸。
    新增 `recordingSession.test.ts`（7 組：起始事件、切頁 append、同頁 no-op 同參考、不改輸入、停止產出時間軸、
    無切頁單一整段、停止時間 ≤ 起點回空）。前端 `tsc --noEmit` 通過、7/7 通過。分支 `feat/recording-session`，
    已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 82 個完成項目（82/100，未達上限）。

## 後端測驗分數加總驗證補單元測試（第二〇二輪，2026-07-04）

延續盤點，轉後端：`explicitScoreSum` 支撐 `POST /quizzes` 伺服器端「自訂分數加總不得超過 100 分」的權威
驗證（zod superRefine），但為 module-local、無單元測試。

- [x] 匯出並為 `explicitScoreSum` 補單元測試（伺服器權威計分驗證的覆蓋）。
  - 修改說明（2026-07-04）：`quizzes.ts` 的 `explicitScoreSum` 改為 `export`（用途/風險見既有註解：兩題各
    80 分會讓滿分被撐到 160/100）。新增 `explicit-score-sum.test.ts`（5 組：加總有效分數、缺/null 視為 0、
    負數/NaN/Infinity 視為 0、空清單回 0、偵測加總超過 100）。未改行為、僅加匯出與測試。後端 `tsc --noEmit`
    通過、5/5 通過。分支 `test/explicit-score-sum`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 81 個完成項目（81/100，未達上限）。

## 測驗題目完整性檢查抽出純函式（第二〇一輪，2026-07-04）

延續既有程式碼盤點：`QuizBuilderPage` 的 `canSave` 內聯一段非平凡的「每題是否完整」判斷、無測試。

- [x] 抽出測驗題目完整性檢查純函式 `allQuestionsComplete`（可測 / 固化可儲存規則）。
  - 修改說明（2026-07-04）：新增 [quizValidation.ts](frontend/src/lib/quizValidation.ts) 的
    `allQuestionsComplete(questions)`——每題須有非空題幹，且申論題（essay）免選項、其餘題型至少 2 個非空
    選項（空陣列回 true，呼叫端另檢查「至少一題」）。`QuizBuilderPage` 的 `canSave` 改用之。新增
    `quizValidation.test.ts`（6 組：選擇題合格、空題幹不合格、選項不足不合格、申論題免選項、需每題皆完整、
    空陣列回 true）。前端 `tsc --noEmit` 通過、6/6 通過。分支 `refactor/quiz-questions-complete`，已 merge 回
    master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 80 個完成項目（80/100，未達上限）。

## 已作答題數計算抽出共用純函式（第二〇〇輪，2026-07-04）

延續既有程式碼盤點：`QuizBuilderPage` 有 3 處內聯相同的「已作答題數」計算、無測試。

- [x] 抽出已作答題數純函式 `countAnsweredQuestions`（去重 3 處 / 可測）。
  - 修改說明（2026-07-04）：新增 [countAnsweredQuestions.ts](frontend/src/lib/countAnsweredQuestions.ts) 的
    `countAnsweredQuestions(questions, answers)`——一題只要有至少一個選取答案即算已作答（泛型）。
    `QuizBuilderPage` 三處（送出前檢查、進度顯示）改用之。新增 `countAnsweredQuestions.test.ts`（5 組：計已答、
    缺/空視為未答、無題回 0、全答、忽略無對應題目的答案）。前端 `tsc --noEmit` 通過、5/5 通過。分支
    `refactor/count-answered-questions`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 79 個完成項目（79/100，未達上限）。

## 書籤/重點頁切換抽出共用純函式（第一九九輪，2026-07-04）

延續既有程式碼盤點：`PlayPage` 的 `toggleBookmark`（書籤頁）與 `toggleImportantPage`（重點頁）內聯同一段
「切換數字於升冪清單」邏輯、無測試。

- [x] 抽出升冪數字切換純函式 `toggleSortedNumber`（去重 2 處 / 可測）。
  - 修改說明（2026-07-04）：新增 [toggleSortedNumber.ts](frontend/src/lib/toggleSortedNumber.ts) 的
    `toggleSortedNumber(list, value)`——存在→移除、不存在→加入並保持升冪（沿用原 filter/append 語意、不改
    輸入）。`PlayPage` 兩個 handler 改用之。新增 `toggleSortedNumber.test.ts`（5 組：加入保持升冪、移除已存在、
    空集合加入、移除唯一值變空、不改輸入）。前端 `tsc --noEmit` 通過、5/5 通過。分支
    `refactor/toggle-sorted-number`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 78 個完成項目（78/100，未達上限）。

## 首頁繁中排序比較器收斂為共用純函式（第一九八輪，2026-07-04）

延續既有程式碼盤點：`HomePage` 有 5 處分類/標籤排序重複同一個 `localeCompare(b, 'zh-Hant', {…})`，
字串字面易打錯、且排序規則無測試。

- [x] 抽出繁中排序比較器 `compareZhHant`（去重 5 處 / 可測）。
  - 修改說明（2026-07-04）：新增 [compareZhHant.ts](frontend/src/lib/compareZhHant.ts) 的
    `compareZhHant(a, b, { numeric })`——`sensitivity:'base'`（大小寫/腔調不敏感）、`numeric` 預設 `true`
    （自然數排序）。`HomePage` 4 處 `{numeric:true,…}` 改用 `.sort(compareZhHant)`、標籤排序（無 numeric）改用
    `.sort((a,b)=>compareZhHant(a,b,{numeric:false}))`，行為等價。新增 `compareZhHant.test.ts`（5 組：基本大小
    與符號一致、numeric 自然數排序、numeric:false 字典序、大小寫視為相等、可直接當 sort 比較器）。前端
    `tsc --noEmit` 通過、compareZhHant 5/5＋groupItemsByCategory 5/5＋HomePage.sort 6/6 回歸通過。分支
    `refactor/compare-zh-hant`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 77 個完成項目（77/100，未達上限）。

## 課後報告作答時間軸攤平排序抽出純函式（第一九七輪，2026-07-04）

延續既有程式碼盤點：`PostClassReportPanel` 的「作答時間軸」區塊在 JSX 內聯 IIFE 攤平所有學生的作答並依
送出時間排序，無測試。

- [x] 抽出作答時間軸攤平排序純函式 `flattenAttemptsChronologically`（可測）。
  - 修改說明（2026-07-04）：新增 [reportAttemptsTimeline.ts](frontend/src/lib/reportAttemptsTimeline.ts) 的
    `flattenAttemptsChronologically(students)`——把每位學生的 `attempts` 攤平、逐筆掛上該學生 `client_id`、
    依 `submitted_at` 升冪排序（泛型、不改輸入）。`PostClassReportPanel` 時間軸區塊改用之。新增
    `reportAttemptsTimeline.test.ts`（4 組：跨學生攤平＋依時間排序、掛 client_id、空學生/空 attempts 回空、
    不改輸入）。前端 `tsc --noEmit` 通過、4/4 通過。分支 `refactor/attempts-timeline`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 76 個完成項目（76/100，未達上限）。

## 「複製全部逐字稿」Markdown 組裝抽出純函式（第一九六輪，2026-07-04）

延續既有程式碼盤點：`PlayPageHeader` 的「複製全部逐字稿」按鈕在 onClick 內聯了「依頁碼排序＋每頁組
`## 第N頁` 標題接逐字稿＋join」的組裝，無測試。

- [x] 抽出「複製全部逐字稿」Markdown 組裝純函式 `buildAllScriptsMarkdown`（去重雛形 / 可測）。
  - 修改說明（2026-07-04）：新增 [allScriptsMarkdown.ts](frontend/src/lib/allScriptsMarkdown.ts) 的
    `buildAllScriptsMarkdown(pages, scripts, {pagePrefix, pageSuffix})`——依 `page_number` 排序（不改輸入）、
    每頁輸出 `## <前綴>N<後綴>\n<逐字稿>`（缺稿留空）、頁間空一行。`PlayPageHeader` 的按鈕改用之。新增
    `allScriptsMarkdown.test.ts`（5 組：排序＋格式、缺稿留空、空頁回空字串、不改輸入、自訂前後綴）。前端
    `tsc --noEmit` 通過、5/5 通過。分支 `refactor/all-scripts-markdown`，已 merge 回 master。BLOG.md 新增對應
    section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 75 個完成項目（75/100，未達上限）。

## 測驗選項勾選切換抽出共用純函式（第一九五輪，2026-07-04）

轉回既有程式碼盤點（掃描確認：前端 lib 除 `api.ts`（HTTP/re-export）外皆有測試、後端 route 的 JSON.parse
皆已防護，無補漏測/防護的低垂果實）。於 `QuizBuilderPage` 發現一處**真實重複且無測試**的邏輯並收斂。

- [x] 抽出測驗選項勾選切換純函式 `toggleAnswerIndex`（去重 / 可測）。
  - 修改說明（2026-07-04）：`QuizBuilderPage` 的 `toggleAnswer`（設定正解）與 `toggleStudentAnswer`（學生
    作答）各自內聯同一段「單選→只留該選項；複選→用 Set 加/減後升冪排序」邏輯、無測試。新增
    [toggleAnswerIndex.ts](frontend/src/lib/toggleAnswerIndex.ts) 的
    `toggleAnswerIndex(current, index, single)`（單選回 `[index]`、複選加/減後去重升冪、不改輸入），兩處
    handler 改用之、各收斂為一行。新增 `toggleAnswerIndex.test.ts`（7 組：單選忽略現況、複選加/減、空集合加、
    移除最後一個、去重、不改輸入）。前端 `tsc --noEmit` 通過、7/7 通過。分支 `refactor/toggle-answer-index`，
    已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 74 個完成項目（74/100，未達上限）。

## 錄音模式播放讀取側純函式 slideAtTime（第一九四輪，2026-07-04）

接續第一九〇輪的 `buildSlideTimeline`（寫入側：把切頁事件正規化為時間軸），補上讀取側：同步播放時
依目前播放秒數查出「當下該顯示哪一頁」。這是「同步播放簡報+錄音」不可或缺的一環。

- [x] 新增時間軸讀取純函式 `slideAtTime(segments, ms)`（可測 / 錄音同步播放基礎）。
  - 修改說明（2026-07-04）：在 [slideTimeline.ts](frontend/src/lib/slideTimeline.ts) 新增
    `slideAtTime(segments, ms)`——回傳相對錄音起點 `ms` 當下顯示的頁碼，區段為半開區間 `[startMs, endMs)`
    （剛好落在某段 endMs 者屬下一段）；落在時間軸外（早於第一段、到達/超過結尾）或 `ms` 非有限值回 `null`。
    擴充 `slideTimeline.test.ts` 新增 4 組（區間內取頁、邊界半開歸屬、時間軸外/結尾回 null、空時間軸/NaN 回
    null），全檔 13/13。前端 `tsc --noEmit` 通過。分支 `feat/slide-at-time`，已 merge 回 master。BLOG.md 新增
    對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 73 個完成項目（73/100，未達上限）。

## Jupyter Notebook 唯讀渲染元件（第一九三輪，2026-07-04）

接續第一九二輪的 `.ipynb` 解析純函式，完成 NEW_FEATURE「Jupyter notebook 支持」首步 b 的**渲染元件**部分
（頁面接線拆為步驟 c 待續）。

- [x] 新增 Jupyter Notebook 唯讀渲染元件 `NotebookView`（建立在 `parseNotebook` 之上）。
  - 修改說明（2026-07-04）：新增 [NotebookView.tsx](frontend/src/components/NotebookView.tsx)。吃
    `ParsedNotebook`：markdown cell 走既有 `MarkdownMath`（標題／粗體／條列／表格／LaTeX）、code/raw cell 以
    等寬 `<pre><code>` 區塊顯示原始碼（空白 source 略過）、code cell 的 outputs 依三類呈現——text/error 用
    `<pre>`（error 以 rose 色系並粗體標 `ename: evalue`＋traceback）、image 以 `data:` URI `<img>`；空 notebook
    回 `null`。沿用專案 surface/border 色票、深色模式相容。前端 `tsc --noEmit` 通過（專案無 React 元件測試框架，
    元件以 tsc 驗證；解析邏輯已於步驟 a 的 `notebook.test.ts` 覆蓋）。分支 `feat/notebook-view`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 72 個完成項目（72/100，未達上限）。

## Jupyter Notebook 解析純函式（第一九二輪，2026-07-04）

接續第一八九輪拆分的 NEW_FEATURE「Jupyter notebook 支持」首步。原「解析＋唯讀渲染」拆為 a（解析純函式，
本輪）與 b（前端唯讀渲染＋頁面接線，待續），先固化可測的解析核心。

- [x] 抽出 `.ipynb` 解析純函式 `parseNotebook`（可測 / Notebook 頁面基礎）。
  - 修改說明（2026-07-04）：新增 [notebook.ts](frontend/src/lib/notebook.ts) 的 `parseNotebook(raw)`（＋
    `ParsedNotebook`／`NotebookCell`／`NotebookOutput` 型別）。把 .ipynb 原始 JSON 正規化為依序 cell：
    `cell_type` 映射為 `markdown`／`code`／`raw`（未知歸 raw）、`source`（字串或字串陣列）併為單一字串；
    僅 code cell 解析 `outputs`，收斂三類——`stream`→text、`execute_result`／`display_data`→優先 image（`image/*`）
    否則 `text/plain`、`error`→{ename,evalue,traceback}（traceback 併行）。全程防護：損壞 JSON／非物件／
    無 cells 陣列→空 notebook，非物件 cell／無法呈現的 output 跳過但保留該 cell。新增 `notebook.test.ts`
    （9 組：md/code+陣列 source、stream→text、image 優先、text/plain fallback、error 併 traceback、未知型別歸
    raw 且忽略 outputs、丟棄無法呈現 output 保留 cell、損壞/缺 cells→空、跳過非物件 cell）。前端 `tsc --noEmit`
    通過、9/9 通過。分支 `feat/notebook-parser`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 71 個完成項目（71/100，未達上限）。

## 測驗錄影人頭偵測提示狀態機純函式（第一九一輪，2026-07-04）

接續第一八九輪拆分的 NEW_FEATURE「測驗錄影加人頭偵測」首步：逐幀偵測會有單幀誤判，若每次抓不到臉就
閃提示會很干擾。先固化「偵測結果序列 → 是否提示」的去抖狀態機，作為之後接偵測迴圈／UI 的可測基礎。

- [x] 抽出人頭偵測提示去抖狀態機 `updateHeadDetectionState`（可測 / 人頭偵測基礎）。
  - 修改說明（2026-07-04）：新增 [headDetectionPrompt.ts](frontend/src/lib/headDetectionPrompt.ts) 的
    `updateHeadDetectionState(state, headDetected, missThreshold)`（＋`HeadDetectionState` 型別與
    `initialHeadDetectionState`）。遲滯設計避免閃爍：開啟提示需「連續 `missThreshold` 幀未偵測」（on-delay
    去抖、threshold 夾為至少 1 並向下取整），偵測到人頭則立即清除提示並歸零計數（快速恢復）；提示開啟後維持
    到偵測到人頭為止。detect 為 no-op 時回傳同一物件參考。新增 `headDetectionPrompt.test.ts`（8 組：未達門檻
    不提示、達門檻提示、單幀偵測不觸發、偵測即清除提示、提示持續到偵測、門檻夾 ≥1、非整數門檻向下取整、
    no-op 同參考）。前端 `tsc --noEmit` 通過、8/8 通過。分支 `feat/head-detection-prompt`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 70 個完成項目（70/100，未達上限）。

## 錄音模式簡報切換時間軸純函式（第一九〇輪，2026-07-04）

接續第一八九輪拆分的 NEW_FEATURE「錄音模式」首步：先固化「錄音時記錄簡報切頁時間點 → 正規化時間軸」
的資料模型與純函式，作為未來「同步播放簡報+錄音」或「合成影片」的共同基礎（尚不含錄音 UI／儲存／
MediaRecorder 接線）。

- [x] 抽出簡報切換時間軸純函式 `buildSlideTimeline`（可測 / 錄音模式基礎）。
  - 修改說明（2026-07-04）：新增 [slideTimeline.ts](frontend/src/lib/slideTimeline.ts) 的
    `buildSlideTimeline(recordingStartMs, events, recordingDurationMs)`（＋`SlideSwitchEvent`／
    `SlideTimelineSegment` 型別）。把原始切頁事件（絕對時間戳、可能亂序）換算成相對錄音起點的 0-based
    連續區段 `{page, startMs, endMs}`：夾到 `[0, duration]`（濾掉錄音前/後雜訊）、依偏移穩定排序、合併
    連續同頁、第一段回溯到 0 覆蓋整段錄音、濾除零長度區段（同一時間點以較晚事件勝出）；空事件或
    `duration ≤ 0` 回空。沿用既有 `clamp`。新增 `slideTimeline.test.ts`（9 組：連續區段、首段回溯、亂序
    排序、同頁合併、真實回看前頁保留、前後雜訊夾界、同刻零長度濾除、空/非正 duration、忽略非整數頁/
    非有限時間）。前端 `tsc --noEmit` 通過、9/9 通過。分支 `feat/recording-slide-timeline`，已 merge 回 master。
    BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 69 個完成項目（69/100，未達上限）。

## 規畫輪：批次匯出進度條 + 依 NEW_FEATURE 補充項目（第一八九輪，2026-07-04）

盤點：AI 導師（PageAskPanel）品質 backlog 已幾乎清空（僅剩 SSE 串流，屬大項、不宜自動 loop 逕行）；
其餘未完成 `[ ]` 多為**待使用者決定**（系統性 mapApiErrorToHumanMessage、前端測試納入 root）、
**需產品／身分裁示**（課後報告個人層級——`quiz_attempts.client_id`／`page_poll_votes.voter_id`／
`page_watch_progress.viewer_id`／`page_comments.author` 身分鍵不統一，跨表彙整需先定義「同一人」）、
或 **§8.1.5 header 分組需產品確認**。乾淨、低風險、可自動完成的既有 backlog 已實質見底。依 LOOP.md
第 2 條，分析後參考 [NEW_FEATURE.md](NEW_FEATURE.md) 方向新增五個項目，並完成其一（匯出進度條）。

- [x] **批次匯出「匯出全部 ZIP」顯示視覺進度條**（NEW_FEATURE「匯出時顯示進度條」）：`HomePage` 的批次
  匯出（`/api/export/batch` job + `pollBatchExport`）原本只在按鈕文字顯示「打包中… N/total」，無視覺
  進度條。
  - 修改說明（2026-07-04）：`HomePage` 在匯入 ZIP 進度條區塊旁新增批次匯出進度條（僅
    `batchExportJobId !== null && batchExportTotal > 0` 時顯示），沿用既有 `batchExportProgress`/
    `batchExportTotal` 狀態與已測純函式 `progressPercent(current,total)`（clamp 0–100、防 NaN）計算寬度與
    `aria-valuenow`，樣式比照既有 importZip 進度條（emerald 色系、`role="progressbar"`）。新增 i18n 鍵
    `home.batchExportProgressAriaLabel`（zh-TW／en）。純前端、無新邏輯風險（百分比走既有測試覆蓋的
    helper）。前端 `tsc --noEmit` 通過、i18n parity 24/24。分支 `feat/batch-export-progress-bar`，已 merge
    回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 68 個完成項目（68/100，未達上限）。

以下為本輪新增、待後續 loop 接續的四個項目（依 NEW_FEATURE.md 方向，已拆成 autonomous-friendly 首步）：

- [x] **單份簡報匯出（export.zip）進度回報**（NEW_FEATURE「匯出進度條」延伸，2026-07-11）：新增
  `POST /api/pdfs/:id/export-job`／`GET .../export-job/:jobId`／`GET .../export-job/:jobId/download`
  ([export-job.ts](backend/src/routes/pdfs/export-job.ts))，比照 `batch-export.ts` 的 job+poll+download
  三段式（in-memory job map、10 分鐘逾時清掃），權限沿用既有 `canReadPdf`/`aclCtx`（poll／download 每次都
  重新檢查，故 share token 自然適用）；固定 8 步進度（zip＋6 個 sidecar 檢查＋最終讀檔驗證），不受該份簡報
  是否真的有投票／測驗等 sidecar 資料影響，前端進度條穩定可預期。**原本同步的 `GET /api/pdfs/:id/export.zip`
  完全不變**（HomePage 單顆匯出鈕與既有測試都繼續打這條路由），新 job 端點是額外加的，不是取代。前端
  `PlayPageHeader` 下載選單新增「匯出簡報（含進度）」鈕＋進度條（此前 PlayPage 完全沒有 export.zip 入口），
  複用既有 `progressPercent`／`triggerDownload`。i18n 4 鍵。驗證：新測 `single-export-job` 5/5、既有
  `batch-export`／`export-zip-cjk-filename`／`export-zip-timeout`／`export-import-notebook`／
  `export-import-zip-sources`／`export-import-zip-interactive` 逐檔重跑共 15/15 無回歸（此環境完整後端套件
  以單一 `npm test` 併發跑 200+ 檔會卡住不動，逐檔跑正常，故改採逐檔驗證）；前後端 `tsc`、前端測試
  818/818、i18n parity、`vite build` 通過。分支 `feat/single-export-progress`，已 merge 回 master。
- [x] **錄音模式——第一步：簡報切換時間軸純函式**（NEW_FEATURE「錄音模式」）：定義「錄音 session + 簡報
  切換事件」資料結構，抽出可測純函式把 `(recordingStartMs, pageSwitchEvents[])` 正規化為 `{page, startMs,
  endMs}` 連續區段（處理亂序、同頁連續、結尾以錄音長度收尾），供未來「同步播放簡報+錄音」或「產生影片」使用。
  先做時間軸模型與測試，不含錄音 UI／儲存／MediaRecorder 接線。（第一九〇輪完成，見下方「錄音模式簡報切換時間軸純函式」section）
- [x] **測驗錄影人頭偵測——第一步：提示狀態純函式**（NEW_FEATURE「測驗錄影加人頭偵測」）：在既有
  `useQuizRecorder` 錄影流程加 in-browser 人臉/人頭偵測（優先用瀏覽器原生 `FaceDetector`，退回輕量模型），
  偵測不到時提示並顯示鏡頭預覽。先抽出「偵測結果序列 → 是否提示」的純函式（連續 N 次未偵測才提示、含去抖，
  避免單幀誤報造成閃爍），可測；再接 UI／偵測迴圈。（第一九一輪完成，見下方「測驗錄影人頭偵測提示狀態機純函式」section）
- [x] **Jupyter Notebook 頁面型別——第一步 a：解析純函式**（NEW_FEATURE「Jupyter notebook 支持」）：把 `.ipynb`
  原始 JSON 解析成正規化 cell 模型（markdown／code／raw，code 的 outputs 收斂為 text／image／error，防護損壞
  JSON 與缺欄位）。（第一九二輪完成，見下方「Jupyter Notebook 解析純函式」section）
- [x] **Jupyter Notebook 頁面型別——第一步 b：前端唯讀渲染元件**（NEW_FEATURE「Jupyter notebook 支持」）：
  以第一步 a 的 `parseNotebook` 模型做唯讀渲染元件（markdown 走 `MarkdownMath`、code 以等寬樣式、outputs 支援
  text／image／error）。（第一九三輪完成，見下方「Jupyter Notebook 唯讀渲染元件」section）
- [x] **Jupyter Notebook 頁面型別——第一步 c：頁面接線**（NEW_FEATURE「Jupyter notebook 支持」）：定義
  「.ipynb 如何成為一個頁面」的上傳/載入/儲存接線，並在播放/檢視流程把 notebook 檢視接上實際資料。
  （2026-07-08：已由新的 Jupyter 整合計畫**完全且超額**涵蓋——階段 0 資料模型 `render_type='notebook'`／1b `.ipynb` GET/PUT CRUD／1c-ii `SlideRenderer` 的 notebook 分流接 `fetchPageNotebook`／4c 轉成 notebook／4d 單頁 `.ipynb` 匯入匯出；且以**可執行**的 `NotebookPanel` 取代原唯讀 `NotebookView`，「在頁面中執行代碼」亦已於 1c-iii 完成。此舊項目就此收束。）

## 測驗監考錄影只錄影不錄音（使用者要求，2026-07-02）

使用者要求：測驗錄影時不要錄音，只錄影就好。

- [x] 監考錄影改為只擷取影像、不請求麥克風。
  - 修改說明（2026-07-02）：[useQuizRecorder.ts](frontend/src/hooks/useQuizRecorder.ts) 的
    `getUserMedia` 由 `{ video, audio: true }` 改為 `audio: false`，避免收錄考場環境音或學生說話；
    串流無音軌後，即使 MediaRecorder 用含 opus 的 mime 字串，產出仍為純視訊 webm。更新模組與
    呼叫處註解。無測試斷言 `audio: true`，前端 `tsc --noEmit` 通過。分支
    `feat/quiz-recording-video-only`，已 merge 回 master。
  - 本項為使用者要求的功能變更，**不計入** 100 輪計數。

## 身分式分享權限：只讀/讀寫名單 + 預設權限（使用者要求，2026-07-03）

使用者要求：更改分享模式，可設定特定使用者為只讀或讀寫，並設定一個預設權限；不在名單中的人套用
預設權限。後續補充：名單提供 search（email／display name／群組名稱）挑選、可把名單存成群組、
系統設定加群組定義；預設權限沿用現有 `visibility`。分成多個步驟推進：

- [x] 步驟 1：ACL 資料層 + 權限解析核心。新增 `pdf_permissions` 表（principal user／預留 group、
  access read_only/read_write）與 [pdfAccess.ts](backend/src/routes/pdfs/pdfAccess.ts) 的
  `resolvePdfAccessLevel`／純函式 `decidePdfAccessLevel`（擁有者永遠 edit、名單命中覆蓋預設、
  未列名回退 visibility、email 不分大小寫）。11 單元測試。分支 `feat/pdf-acl-step1-resolver`（已 merge）。
- [x] 步驟 2a：`canReadPdf`/`canEditPdf` 加可選 ACL context（不傳則行為不變）；接線 detail 的列表過濾與
  GET 讀取閘門，detail 回應加 `access_level`。新增 `sessionEmail()`。5 HTTP 測試 + 既有 92 權限測試無回歸。
  分支 `feat/pdf-acl-step2a-read-gate`（已 merge）。
- [x] 步驟 2b：新增 `aclCtx(request, id)` 並接線全站約 130 個 `canReadPdf`/`canEditPdf` 呼叫點（detail、
  page-operations、figures、drawings、page-animation、comments、watchProgress、subtitles、quizzes、
  generate-*、regenerate、add-pages、from-pages、versioning、search、匯出/報告類、sync follower/名單）。
  保留 admin.ts／upload.ts（建立流程、不同 auth helper）與 `canDestructivelyEditPdf`（owner-strict）——
  未接線者 fail-closed、安全。權限套件無回歸。分支 `feat/pdf-acl-step2b-wire-routes`（已 merge）。
- [x] 步驟 3：管理 API [pdfPermissions.ts](backend/src/routes/pdfs/pdfPermissions.ts)——擁有者
  GET/PUT/DELETE `/api/pdfs/:id/permissions`（名單增刪查、email 正規化小寫）＋ `GET /api/accounts/search`
  （依 email／display name 比對已知帳號，供挑選）。預設權限沿用既有 visibility PATCH。5 API 測試。
  分支 `feat/pdf-acl-step3-admin-api`（已 merge）。
- [x] 步驟 4：前端分享對話框新增「存取權限」分頁（僅擁有者可見）——
  [AccessControlPanel.tsx](frontend/src/pages/play/AccessControlPanel.tsx)：預設權限選擇（對應 visibility）、
  含 search 的加入框（帳號 search 或直接輸入 email）、名單逐項改權限/移除。新增 API client 與 zh-TW/en
  文案（i18n parity 24/24）。前端 typecheck + ShareDialog 測試通過。分支 `feat/pdf-acl-step4-share-ui`（已 merge）。
- [x] 步驟 5：群組。DB 表 `groups`/`group_members` + 後端 owner-scoped CRUD
  [groups.ts](backend/src/routes/pdfs/groups.ts)（POST 可帶 seed emails 供「存成群組」；4 測試）；
  resolver `fetchMatchedGrants` 展開群組成員（成員繼承群組授權、直接與群組取最高）；管理 API 的
  PUT/DELETE/list 支援 group principal（回傳群組名稱＋人數）。前端：系統設定新增「群組」分類
  [GroupsManager.tsx](frontend/src/components/GroupsManager.tsx)（建群組/成員增刪含 search）；分享
  「存取權限」分頁 search 納入群組、名單顯示群組（👥＋人數）、「把目前名單存成群組」。分支
  `feat/pdf-acl-step5-groups-backend`／`-step5c-groups-ui`／`-step5d-share-groups`（皆已 merge）。
- [x] 步驟 6：收尾。前端 `PdfDetail` 加 `access_level`，`PlayPage` 的 `shareIsReadOnly` 納入
  `access_level==='read'`——只讀名單使用者顯示唯讀 UI（不再出現會被後端擋下的編輯鈕）；讀寫授權
  仍解析為 edit、可編輯。前後端 typecheck 通過；ACL/群組/權限測試 42 綠（pdf-access 13、
  permissions-api 6、groups-api 4、read-gate 5、sync-join 14）。分支 `feat/pdf-acl-step6-readonly-ui`
  （已 merge）。

本功能（身分式分享權限：只讀/讀寫名單＋群組＋預設權限）**六步驟全部完成**。保留項：admin.ts／
upload.ts 的權限判斷仍為 visibility-only（建立流程／管理情境，fail-closed 安全，非核心分享路徑）。

## 分享權限模型統一：兩套系統＋分享連結成為能力憑證（使用者要求，2026-07-04）

先前檢討發現「誰能存取簡報」由三套語意重疊的機制決定：`visibility`、分享連結 token（`pdf_shares`）、
身分式 ACL（`pdf_permissions`／群組）。其中分享連結並非真正的能力憑證——建立連結時會**偷偷翻動
全域 `visibility`**（read_only→public、editable→public_editable），token 本身不具保密力，且 editable
連結的編輯能力其實來自 visibility 而非 token；`hasShareAccess` 也未檢查到期。使用者要求：把三套整併成
**兩套一致的系統**，每個動作都以兩套系統的**較高權限**為準。

- [x] 統一為兩套系統：
  - **系統一（身分權限）**：`visibility` 預設 ＋ per-user/group ACL，合併由 `resolvePdfAccessLevel` 解析。
    前端「存取權限」分頁即此設定（預設權限＋名單），與分享連結分頁分離呈現。
  - **系統二（Token 能力憑證）**：新增 `resolveTokenAccessLevel`（含到期檢查），任何持有有效 token 的人
    （含未登入）取得 token 內含的 read／edit 能力；建立連結**不再改動 visibility**（後端移除翻動、前端
    移除送出 `visibility` 與本地誤設 public）。
  - **合併決策**：`aclCtx` 帶入 token 能力，`canReadPdf`/`canEditPdf` 內部以 `max(身分, token)` 決策；
    全站約 146 個讀寫閘門呼叫點無需改動即同時吃兩套系統。清掉 40 處多餘且有到期 bug 的
    `hasShareAccess`／`shareAccessForPdf` 讀取前綴，收斂為單一路徑。detail 回應的 `access_level` 改為
    **有效權限**（身分 max token），前端 `shareIsReadOnly` 隨之一致。
  - **破壞性操作**：刪頁／刪測驗／刪投票／刪畫板等改以 `canDestructivelyEditPdf`＋合併 context，需解析出
    edit（不論來源）**且已登入**；**刪除整份簡報**限縮為**僅擁有者**（`isPdfOwner`）。
  - 後端 tsc 通過；既有權限套件無回歸（delete 測試更新為 owner-only）＋新增 `token-capability` 測試；
    前端 tsc 通過、i18n 文案更新以區分兩套概念。分支 `feat/unified-access-capability-tokens`。
  - 測試缺口補齊（使用者要求）：後端 `token-capability` 擴充至 **22 測試**——`resolveTokenAccessLevel`
    邊界（無 token／格式錯／對到別份／read↔edit／過期）、detail `access_level` 為**有效權限**（editable
    token→edit、read_only token→read）、破壞性操作**經 read_write 名單授權**（非 visibility）＋整合
    DELETE drawing 驗證接線、editable token 於第二條編輯路由（PATCH title）賦權。前端把 `shareIsReadOnly`
    抽成純函式 [deckAccess.ts](frontend/src/pages/play/deckAccess.ts) 的 `resolveDeckReadOnly` 並接回
    `PlayPage`，新增 7 測試（`deckAccess.test.ts`）。後端各權限套件與前端 tsc／deckAccess＋ShareDialog＋i18n
    全綠。備註：多個 buildApp 整合檔並跑會遇 SQLite 檔鎖競爭，分組序跑即正常。
  - 二次矩陣覆核（使用者要求，2026-07-04）發現並修復一個**提權漏洞**：`PATCH /api/pdfs/:id/visibility`
    的閘門原為 `canEditPdf(...aclCtx)`，新模型下匿名 editable-token 持有者或 read_write 名單使用者可
    改「預設權限」（如改成 public_editable 讓全世界永久可編輯、token 過期後仍有效）。visibility 變更屬
    **存取管理**而非內容編輯，改為 owner-only（`hasOwnerOrLegacyAccess`），與 ACL 管理 API／建立分享
    連結一致。`token-capability` 擴充至 **27 測試**，補齊矩陣：建立分享連結 owner-only（非擁有者／
    token 持有者 403）、visibility owner-only（read_write 名單與匿名 token 皆 403、owner 200）、
    read_write 名單刪整份簡報 403、只讀名單＋editable token→有效 edit（反向 max）、群組授權 HTTP
    端對端（read_only 群組可讀不可編、升 read_write 可編、陌生人 403）。相關 9 套件序跑全綠。分支
    `fix/access-admin-owner-only`。

## 同步 master/follower 定義改為以擁有者為準（使用者要求，2026-07-02）

使用者要求變更 master/follower 的定義：「自己的簡報按下同步模式會變成 master，不是的會變成 follower」。
原本 master 是「第一個以編輯權限（owner 或 public_editable 協作者）加入同步的人」，導致有編輯權限的
協作者也能搶下主控權。新定義收斂為：**只有簡報擁有者**按下同步會成為 master，其他所有人（分享連結
訪客、public 唯讀觀看者、public_editable 協作者）一律為 follower。

- [x] 同步 master 角色改以「簡報擁有者」為判準（取代「有編輯權限且先搶先贏」）。
  - 修改說明（2026-07-02）：後端 [sync.ts](backend/src/routes/pdfs/sync.ts) 的 `/sync/join` 與 `/sync/state`
    取得主控權的門檻由 `canEditPdf` 改為 `isPdfOwner`——非擁有者（含 public_editable 協作者）呼叫
    master 路徑回 403，只能以 follower 走 `/sync/share-join`。前端 [PlayPage.tsx](frontend/src/pages/PlayPage.tsx)
    新增 `isSyncMasterEligible = Boolean(detail?.is_owner)`，加入路徑（join vs share-join）、自動跟隨、
    master 失效後是否自動重奪，全部改以此判準（取代原本的 `currentShareToken || shareIsReadOnly`）。
    更新 `sync-join-permission.test.ts`：原「public_editable 協作者可取得 master」改為「被拒（403）、
    但可以 follower 身分 share-join」，並新增「非擁有者協作者無法於 /sync/state 空窗期搶 master」測試。
    前後端 `tsc --noEmit` 通過；sync 權限 13/13 測試 + 其餘 sync 測試 7/7 回歸通過（以 Node 22 執行）。
    分支 `feat/sync-master-follower-by-ownership`，已 merge 回 master。
  - 本項為使用者要求的功能變更，**不計入** 100 輪計數。

## AI 導師（PageAskPanel）回答品質改善（使用者要求，2026-06-28）

背景：AI 導師回答先前把換行輸出成字面 `\n`，已於後端 `/pages/:n/ask`（[page-operations.ts](backend/src/routes/pdfs/page-operations.ts)）回傳前正規化成真換行（分支 `fix/ai-tutor-newline-readability`）。以下為可進一步提升回答可讀性與品質的後續項目：

- [x] **Markdown 渲染**：~~回答含 `**粗體**`、`##` 標題、`-`/數字條列，但目前以純文字顯示~~。**已完成**（非本輪）：`PageAskPanel` 現以自寫的輕量渲染器 [MarkdownMath.tsx](frontend/src/components/MarkdownMath.tsx) 呈現 AI 導師回答，支援標題／粗體／斜體／行內碼／條列／表格與 LaTeX（katex），文字走 React text node、不用 innerHTML（僅 katex 產出的受信任 HTML 例外）。此項於先前輪次隨 MarkdownMath 導入而解決，僅補記狀態、**不計入**計數。
- [x] **串流輸出（streaming）**（2026-07-11）：本項其實已於分支 `feat/tutor-ask-streaming`（見「AI 導師問答逐字（串流）顯示」section）完成 SSE 逐段顯示，僅此舊條目未同步勾掉；經比對確認唯一真正缺口是「可中途取消」——當時與其範本 `animation/custom-script` 都只做了「偵測斷線、停止寫入」，並未真的中止上游 LLM 呼叫。本輪補上：`streamChatText`／`callGeminiTextStream`（[openai.ts](backend/src/services/openai.ts)／[gemini.ts](backend/src/services/gemini.ts)）新增可選 `signal`，轉發進 OpenAI SDK 呼叫的 `RequestOptions`（Gemini 則與既有逾時 signal 以 `AbortSignal.any` 合併）；`/ask` 路由既有的 `request.raw.on('close')` 斷線偵測，現在同時 `abort()` 一個逐次請求的 `AbortController`，讓取消/斷線真正停止耗費 token，而不只是停止對已斷線連線寫入。前端 `askPageQuestion` 新增 `signal` 參數；`usePageAsk` 每次請求建立 `AbortController` 並提供 `cancelAskPage()`；`PageAskPanel` 忙碌時把送出鈕換成「停止生成」，取消時保留已串流的部分內容作為最終答案（不回滾）。i18n 1 鍵。驗證：新測 `streamChatText forwards an AbortSignal...` 1/1、既有 `ai-tool-loop` 3/3＋`page-ask` 6/6＋`gemini-contents`／`gemini-fetch-timeout`／`gemini-tts-diagnostics` 17/17 無回歸；前後端 `tsc`、前端測試 818/818、`vite build` 通過。分支 `feat/ai-tutor-ask-cancel`，已 merge 回 master。
- [x] **輸出長度／結構控制**：system prompt 要求「完整、不刻意精簡」常導致過長。新增「精簡／詳細」切換或長度上限，並引導模型先給重點摘要再展開。（第一八七輪完成，見下方「AI 導師回答長度精簡／詳細切換」section）
- [x] **引用頁碼可點擊**：回答中的「（第 N 頁）」目前是純文字。解析成可點連結，點擊跳到該頁，提升跨頁查證效率。（第一八六輪完成，見下方「AI 導師回答的引用頁碼可點擊跳頁」section）
- [x] **錯誤與空答處理**：當所有內容皆無相關資訊時，模型偶爾仍杜撰；強化 prompt 與後處理（偵測「查無資訊」語句時給固定提示），並把後端原始錯誤改走 `mapApiErrorToHumanMessage`。（第一八八輪完成，見下方「AI 導師錯誤與空答處理」section）
- [x] **保留對話脈絡的上限管理**：`history` 全量帶入長對話會超出 token 預算；加上輪數/字數截斷與必要的摘要壓縮。（第一八五輪完成，見下方「AI 導師多輪對話脈絡字數上限管理」section）

## add-pages 失敗導致 metadata 與 DB 分歧 + Uhga6bY0Bm 修復（使用者回報 bug，2026-06-27）

使用者回報：簡報 `Uhga6bY0Bm` 第 42 頁以後資料因前一次失敗的「多面產生」而像是不見了。

- 診斷：`runAddPagesFromPrompt` 的 `runAddPagesJob` 會**先**就地改動 DB 結構（把既有頁碼整批位移、`pdfs.page_count` +N、插入新頁列），卻只在**成功路徑**才重寫 `metadata.json`。那次任務在產圖/逐字稿/語音途中失敗（第 42 頁僅產出圖、43/44 全空），重啟後 `recoverOrphanedAddPagesPages()` 把這 3 頁半成品標成 `failed`。結果 DB 是位移後的 86 頁（原 42–83 → 45–86，外加 42–44 三筆 failed），但 `metadata.json` 仍停在舊的 83 頁佈局 → **DB 與 metadata 分歧**，使信任 metadata 的消費端（匯出／GitHub 同步／重新匯入）呈現殘缺或整份壞掉的簡報，但其實沒有任何頁面真的遺失（原始 83 頁檔案完整）。
- 實例修復：依使用者裁示「保留 3 頁並重新產生」，把 `Uhga6bY0Bm/metadata.json` 重建為與 DB 一致的 86 頁（原 83 頁時間戳保留、新增 42/43/44 三頁 failed 條目），消除分歧。三頁的實際內容重產（LLM 產圖／TTS，計費且需後端執行）保留給使用者於 UI 觸發。
- 程式碼修復（分支 `fix/add-pages-failure-metadata-consistency`，已 merge）：抽出 `rebuildAddPagesMetadataFromDb(pdfId)`（從 DB 重建 metadata 的 pages/page_count），在**成功與失敗（含取消）兩條終結路徑都呼叫**，使 DB↔metadata 永不分歧；best-effort（寫入失敗只記 log，不掩蓋原始錯誤）。新增 `add-pages-metadata-resync.test.ts`（2 測試），前後端 typecheck 通過、新測試 + orphan-recovery 5 回歸全綠。
- 本項為使用者回報 bug 修復，**不計入** 100 輪計數。

### 後續可執行項目（本輪盤點新增）

- [x] **`regenerate-image` 對「無底圖」頁面退而用文字→圖生成**：原本單頁 `POST /api/pdfs/:id/pages/:n/regenerate-image`（[page-operations.ts](backend/src/routes/pdfs/page-operations.ts)）與「重生」批次 job 的圖檔步驟（[regenerate.ts](backend/src/worker/regenerate.ts)）都一律以 `client.images.edit` 拿現有圖當基底；像 `Uhga6bY0Bm` 第 42/43/44 頁這種失敗後底圖檔不存在的頁面，會在讀檔時 `ENOENT` 整個任務失敗、無法於 UI 重產（使用者實際遇到）。
  - 修改說明（2026-06-27）：兩處都改為「底圖檔缺失時不丟錯、改走文字→圖生成」——讀底圖以 `try/catch` 包覆（僅吞 `ENOENT`、其餘照拋並記 warn）；有 figure 參考圖則 `images.edit`（以參考圖為輸入、用 base prompt）、否則純 `images.generate`，比照初次產圖 `renderTextPagesWithLlm` 的選擇邏輯；有真底圖時行為完全不變（仍用 edit + edit 模板）。新增 `regenerate-image-missing-base.test.ts`（單頁路由 + 重生 job 各驗證缺底圖時呼叫 generate 而非 edit、且 job 完成並寫出新圖）。後端 typecheck 通過，新測試 2/2 + figure-reference/image-edit-timeout 回歸通過。分支 `fix/regenerate-image-missing-base`（已 merge）。
  - 本項為使用者回報 bug 修復，**不計入** 100 輪計數。

- [x] **Uhga6bY0Bm 第 42/43 頁焦點動畫紅框位置全錯（使用者回報，2026-06-27）**：使用者回報「AI 產生動畫時似乎沒看到正確的圖片，紅框位置都差很多」，以第 42 頁為例。
  - 診斷（2026-06-27）：經完整查證，**目前的程式碼是正常的**——圖片有正確送出、模型也看得到。(1) 第 42 頁 `image_path` 指向的 `gVY2JLjpeT.jpg`（1920×1080）內容正確、`sharp` 能正常載入成 1024px data URL；(2) 該帳號用 `LLM_PROVIDER=cgu-air`、`CGU_AIR_LLM_MODEL=gpt-5.5`，直接把圖片送該端點問它看到什麼，它精準描述出版面（左 5 項目卡片、右側矩陣 A×x=y 與展開式、底部說明框），證實 gpt-5.5 支援 vision 且圖片有被處理；(3) 用真正的 `generateAiFocusEffects` 程式路徑對第 42 頁重跑 4 次，全部產生**貼合版面、多樣**的方框（左欄穩定落在 xPct≈16、底部展開式框在右下、無視覺元素的句子被正確略過），從未退化。對照存檔的壞規格：第 42/43 頁全是 `xPct:10`、`yPct` 機械遞增（10/25/40/55/70/85/95…）、幾乎每句都顯示——這是**純文字模型「看不到圖片」時平均分散方框**的典型特徵。結論：第 42/43 頁是先前 add-pages 失敗後那批補產動畫的**舊殘留**，當時圖片未被模型使用（推測為當下用了不具 vision 的模型或閘道暫時性丟棄圖片），與現行程式碼無關。
  - 資料修復（2026-06-27）：以現行 gpt-5.5 設定，透過真正的持久化路徑 `generateAnimationForPage` 重產第 42、43 頁焦點動畫並寫回 `animation.json` + `pages` 資料表。重產後 distinct xPct 由 1（全 x10）變為 4–5、效果數由 13/6 收斂為 8/5、方框位置貼合實際版面。第 44 頁為 `static-image`、本就無動畫規格（非壞殘留），未變動。
  - 程式碼修復（分支 `fix/autofocus-image-provider-comment`，已 merge）：修正 [animationAutoFocus.ts](backend/src/services/animationAutoFocus.ts) `generateAiFocusEffects` docstring 中**已過時且會誤導排查的註解**——原稱圖片「only actually used when `LLM_PROVIDER=openai`」（因 Gemini 會剝除非文字內容）。此說法已不正確：`buildGeminiContents` 會把 data URL 轉成 `inlineData`、OpenAI 相容 provider（openai/cgu-air/openrouter）直接透傳 `image_url`，故圖片在**所有現行 provider 都會送達模型**；改寫為依實際逐 provider 行為描述，並點明「結果看似純文字（方框機械排成一欄、無視版面）代表模型/閘道未套用 vision，而非本程式碼把圖片丟掉」。僅改註解，後端 `tsc --noEmit` 通過。
  - 本項為使用者回報 bug 修復，**不計入** 100 輪計數。

## 品質檢查面板徽章狀態抽出純函式（第一八四輪，2026-06-28）

推進 §7.2（品質檢查自動化）的前端基礎：`QualityCheckPanel` 三個分析區塊（品質/逐字稿/圖片）的標題徽章顯示判斷以巢狀三元運算式重複了三份、無獨立測試，且為 §7.2 後續「側邊欄分頁品質徽章」所需。

- [x] 抽出品質檢查徽章狀態純函式 `analysisBadgeState`（去重 / 可測 / §7.2 基礎）。
  - 修改說明（2026-06-28）：`lib/qualityCheckSelection.ts` 新增 `analysisBadgeState(hasRun, running, issueCount)`，回傳判別聯集 `{kind:'hidden'} | {kind:'ok'} | {kind:'issues',count}`（未執行/執行中→hidden、完成無問題→ok、否則→帶數量 issues）。`QualityCheckPanel` 三區塊改用之（品質區塊問題數用過濾後的 `issuePages.length`），移除三份重複巢狀三元；顏色仍由各區塊 JSX 依語意自選、顯示行為等價。新增 4 組測試。前端 `tsc --noEmit` 通過、qualityCheckSelection 9 測試通過。分支 `refactor/analysis-badge-state`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 63 個完成項目（63/100，未達上限）。

## 首頁分類分組組裝抽出純函式（第一八三輪，2026-06-27）

延續前端：`HomePage` 的 `categoryGroups` 內聯了「find-or-create 分組+組內排序+組間排序+預設分類 fallback」，比較器本身已測但分組組裝無測試。

- [x] 抽出首頁分類分組純函式 `groupItemsByCategory`（可測 / 固化分組與排序組裝）。
  - 修改說明（2026-06-27）：新增 `lib/groupItemsByCategory.ts` 泛型 `groupItemsByCategory(items, defaultCategory, sortItemsInGroup)`（依 category 分組、空白/缺失歸預設、組內用傳入排序器、組間依分類名 locale-aware/numeric、不可變）。`HomePage` `categoryGroups` 改用之（「最近播放」特例維持）。新增 `groupItemsByCategory.test.ts`（5 組：分組排序、缺分類歸預設、套用排序器、不改輸入、空回空）。前端 `tsc --noEmit` 通過、groupItemsByCategory + HomePage.sort 共 11 測試通過。分支 `refactor/group-items-by-category`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 62 個完成項目（62/100，未達上限）。

## 範本庫分類/搜尋/排序抽出純函式（第一八二輪，2026-06-27）

延續前端：`TemplatesPage` 的分類晶片衍生與「依分類+搜尋過濾、依模式排序」內聯在 useMemo、無測試；newest 保留 API 序、popular 套用次數降冪（穩定排序）等細節易在改動時壞掉。

- [x] 抽出範本庫過濾/排序純函式 `templateCategories`／`filterAndSortTemplates`（可測 / 固化排序規則）。
  - 修改說明（2026-06-27）：新增 `lib/templateFilter.ts`（`templateCategories` 回 `['all', ...去重排序]`；`filterAndSortTemplates(templates, {category, query, sortMode})` 依分類+搜尋名稱/說明/提示詞過濾，newest 保留原序／popular 套用次數降冪，不可變）。`TemplatesPage` 兩 useMemo 改用之。新增 `templateFilter.test.ts`（5 組：分類去重含空、分類過濾、搜尋三欄位含 CJK/大小寫、newest/popular 排序、不改輸入）。前端 `tsc --noEmit` 通過、5/5 通過。分支 `refactor/template-filter`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 61 個完成項目（61/100，未達上限）。

## 測驗歷史平均分抽出純函式 + flaky 調查結論（第一八一輪，2026-06-27）

- [x] 抽出測驗歷史平均分純函式 `averageAttemptScore`（可測）：`QuizBuilderPage` 作答歷史平均分 IIFE（過濾未評分 null→取平均→全空回 null）內聯無測試。
  - 修改說明（2026-06-27）：`lib/quizScoring.ts` 新增 `averageAttemptScore(attempts)`（只計有分數者、回未四捨五入平均、無評分回 null），`QuizBuilderPage` 改用之（四捨五入仍於呼叫端）。新增 4 測試（quizScoring 15）。前端 `tsc --noEmit` 通過。分支 `refactor/average-attempt-score`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 60 個完成項目（60/100，未達上限）。

- 調查結論（第一八一輪）：完整後端套件併跑的 `render-text-pages-figure-injection`（`renderTextPagesWithLlm uses images.edit…`）為**非確定性** flaky——隔離跑 2/2 穩定通過，與既有 figure-reference/llmUsage 同屬跨檔全域狀態污染（image client/provider 設定）。多次嘗試以單檔組合重現皆未穩定觸發，依特定交錯順序才發生。**結論：不值得在自動 loop 中盲修**（危害低、隔離下全綠、修復需可靠重現特定交錯）；建議若要修，於各受影響測試「測試開頭顯式重設所依賴的全域 AI 設定」由人工專輪處理。併入既有 line「完整後端套件零星 flaky」觀察。

## 完整套件基線檢查 + 修自引入測試回歸（第一八〇輪，2026-06-27）

本輪跑完整前後端套件確認基線：**前端 575/575 全綠**；後端 1247 測試 3 失敗。逐一查證：
- 後端 2 個（`figure-reference-image-generation`、`llmUsage`）為**既有 flaky**——隔離跑 10/10 通過，僅完整套件併跑因全域狀態污染失敗（即 TODO 既有觀察項，非本輪引入）。
- 後端 1 個（templates「corrupt skill_data」）是**第一七五輪自引入的測試回歸**。

- [x] 修 templates「corrupt skill_data」測試的固定 id 致 DB 持久化衝突：第一七五輪該測試以固定 id `tmpl-corrupt` 直接 INSERT，但後端測試 DB 跨次持久化 → 第二次跑 `UNIQUE constraint failed: templates.id`（首次寫入時通過、之後皆失敗）。
  - 修改說明（2026-06-27）：改用每次 run 隨機後綴 id `tmpl-corrupt-<hex>`（沿用 `similar-pages.test.ts` 既有模式），測試可重複執行。連跑兩次 templates 8/8 通過。分支 `fix/templates-test-unique-id`，已 merge 回 master。純測試修正。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 59 個完成項目（59/100，未達上限）。

## 動畫效果合併選取計算抽出純函式（第一七九輪，2026-06-27）

延續前端 AnimationEditorTab：「合併選取效果」的計算（最早 start／最晚 end／挑最早效果／組合併效果）內聯在 handler、無測試；合併語意（保留哪個效果設定、duration 算法、保留 startTrigger）值得固化。

- [x] 抽出動畫效果合併純函式 `mergeEffectRanges`（可測 / 固化合併語意）。
  - 修改說明（2026-06-27）：`lib/animationSpec.ts` 新增 `mergeEffectRanges(ranges)` + `SelectedEffectRange` 介面（輸入效果+已解析 start/end，回傳合併效果：起點最早 start、長度=最晚 end−最早 start、沿用最早效果設定與 id，<2 回 null）。`AnimationEditorTab` 合併處理改用之（逐字稿→秒數解析仍留元件）、移除內聯。新增 3 測試（<2 回 null、跨最早到最晚並沿用最早 id/設定、保留 startTrigger 並以解析最早秒數更新 start）。前端 `tsc --noEmit` 通過、animationSpec 61 測試通過。分支 `refactor/merge-effect-ranges`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 58 個完成項目（58/100，未達上限）。

## 焦點動畫框拖曳/縮放幾何抽出純函式（第一七八輪，2026-06-27）

延續前端：`AnimationEditorTab` 的 `onPointerMove` 內聯了焦點框拖曳/縮放幾何（9 把手、邊界夾界、最小尺寸、西/北把手連動原點、四捨五入），多分支座標運算最易在邊界出錯卻無測試、最難手動驗證。

- [x] 抽出焦點框拖曳/縮放幾何純函式 `resizeFocusBox`（可測 / 固化邊界行為）。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/focusBoxResize.ts`（`resizeFocusBox(handle, start, dxPct, dyPct, moveOnly?)` + `FocusBoxHandle` 型別 + `FOCUS_BOX_MIN_SIZE_PCT` 常數）。`AnimationEditorTab` 的 `onPointerMove` 改用之、本地 `DragHandle` 改為 `FocusBoxHandle` 別名（單一來源）。新增 `focusBoxResize.test.ts`（7 組：移動夾角落、moveOnly、東把手放大夾界、西把手連動原點、南北對稱、夾最小尺寸、四捨五入）。前端 `tsc --noEmit` 通過、7/7 通過。分支 `refactor/focus-box-resize`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 57 個完成項目（57/100，未達上限）。

## 品質檢查面板挑選邏輯抽出純函式（第一七七輪，2026-06-27）

轉向前端：`QualityCheckPanel`（290 行元件）內聯「有問題頁」與「缺/空逐字稿可批次補頁」的挑選邏輯，後者含 LLM fan-out 上限（10 頁）這種安全相關邏輯卻無測試。

- [x] 抽出品質檢查面板頁面挑選純函式（可測 / 固化 fan-out 上限）：`selectIssuePages`／`selectEmptyScriptFillPages(results, max)`。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/qualityCheckSelection.ts`（`selectIssuePages` null-safe 篩有問題頁；`selectEmptyScriptFillPages` 挑缺/空逐字稿頁碼、保序、夾 `max`、`max≤0` 回空避免無上限 fan-out）。`QualityCheckPanel` 改用之、移除內聯邏輯（行為等價）。新增 `qualityCheckSelection.test.ts`（5 組）。前端 `tsc --noEmit` 通過、新測試 5/5 通過。分支 `refactor/quality-check-selection`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 56 個完成項目（56/100，未達上限）。

## 相似頁面 embedding 防護解析（第一七六輪，2026-06-27）

延續無防護 JSON.parse 盤點，發現 `GET …/similar` 對目標與每個候選 embedding 直接 `JSON.parse(...) as number[]`、無防護；候選比對跨整個帳號教材庫，**任一筆** embedding 損壞會 500 整個相似頁面面板（爆炸半徑大）。

- [x] 相似頁面 embedding 解析加防護（一筆損壞不再拖垮整個面板）：新增匯出純函式 `parseEmbedding(raw)`（非法/非陣列/含非有限數字回 `null`），目標損壞→`indexed:false`、候選損壞→跳過。
  - 修改說明（2026-06-27）：`services/embeddings.ts` 新增 `parseEmbedding`。`similar-pages.ts` 目標向量改用之（損壞回 `{similar:[],indexed:false}`、優雅隱藏區塊）、候選 `.map` 改用之（損壞該筆回 null 後過濾、其餘照常排名）。新增 `parse-embedding.test.ts`（5 組）+ similar-pages 2 整合測試（損壞候選被略過仍 200、損壞目標 indexed:false；以獨立 owner 隔離跨測試教材庫累積）。後端 `tsc --noEmit` 通過；parse-embedding／similar-pages／cosineSimilarity 共 16 測試回歸全通過。分支 `fix/similar-pages-guard-embedding-parse`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 55 個完成項目（55/100，未達上限）。

## 範本清單 skill_data 防護解析（第一七五輪，2026-06-27）

延續無防護 JSON.parse 盤點，發現 `GET /api/templates` 逐列 `rowToTemplate` 中 `JSON.parse(row.skill_data) as Record<...>` 無防護——**任一筆**範本 skill_data 損壞會 500 整份公開範本清單（一壞全壞）。

- [x] 範本 `skill_data` 解析加防護（修一筆損壞 500 整份清單）：新增匯出純函式 `parseSkillData(raw)`（非法 JSON／非物件回 `{}`），`rowToTemplate` 改用之，損壞範本退化為空 skill_data 而非整份 500。
  - 修改說明（2026-06-27）：`templates.ts` 新增 `parseSkillData`（try/catch + 型別檢查：非物件/陣列/null 回 `{}`）。新增 2 測試：純函式各種輸入降級、以及整合測試（直接插入非法 JSON skill_data 列後 GET 仍回 200、該列仍在清單且 skill_data 為 `{}`）。後端 `tsc --noEmit` 通過、templates 8/8 通過。分支 `fix/templates-guard-skill-data-parse`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 54 個完成項目（54/100，未達上限）。

## 投票選項 JSON 防護解析收斂（第一七四輪，2026-06-27）

延續匯出/投票路由盤點，發現 `page_polls.options_json` 有三處解析、行為不一致：`rowToPoll` 已穩健（try/catch + 過濾），但投票結果 CSV 匯出與投票端點為**無防護** `JSON.parse(...) as string[]`，單筆損壞資料會 500。

- [x] 抽出共用 `parsePollOptions(optionsJson)`（去重 + 修無防護解析致 500）：非合法 JSON／非陣列回 `[]`、過濾非字串，三處（`rowToPoll`／`detail.ts` 投票端點／`poll-results-csv.ts`）統一改用。
  - 修改說明（2026-06-27）：新增 `backend/src/routes/pdfs/pollOptions.ts` 的 `parsePollOptions`。`rowToPoll` 移除重複防護邏輯改用之；`detail.ts` 投票端點與 `poll-results-csv.ts` 兩處無防護解析改用之（損壞時投票端點 `option_index` 驗證回 400 而非 500、CSV 該段不輸出列但整份匯出仍成功）。新增 `poll-options.test.ts`（5 組：合法陣列、損壞 JSON 回 []、非陣列回 []、過濾非字串、null/undefined）。後端 `tsc --noEmit` 通過；poll-options／poll-results-csv／detail-permission(92)／figures-polls-permission／page-poll-realign／generate-poll 共 100+ 測試回歸全通過。分支 `refactor/parse-poll-options`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 53 個完成項目（53/100，未達上限）。

## CSV 下載檔名邏輯收斂為共用純函式（第一七三輪，2026-06-27）

延續匯出/報告路由盤點，發現 CSV 下載檔名「標題優先、否則退回 ID」模式在 6 個路由各自內聯重複（report 3 處還重複呼叫 `safeDownloadBaseName` 兩次）、且無針對該取捨的獨立測試。

- [x] 抽出共用 `csvDownloadFilename(title, id, {titleSuffix, fallbackPrefix})`（去重 / 可測）：原 `quiz-results-csv`／`poll-results-csv`／`comments`／`report`(學生/逐頁/題目) 各自內聯「標題基底→`<基底>-<類別>.csv`、否則 `<類別>-<id>.csv`」。
  - 修改說明（2026-06-27）：`downloadFilename.ts` 新增純函式 `csvDownloadFilename`，6 處呼叫點改用之（檔名輸出完全等價；report 3 處順帶消除重複呼叫 `safeDownloadBaseName`，import 由 `safeDownloadBaseName` 改為 `csvDownloadFilename`）。`download-filename.test.ts` 新增 4 組測試（標題版含 CJK、空白/null/undefined 退回 ID、對齊先前內聯模式）。後端 `tsc --noEmit` 通過；download-filename／poll-results-csv／quiz-results-csv／comments-csv／report-pages-csv／report-questions-csv／report-summary 共 37 測試回歸全通過。分支 `refactor/csv-download-filename`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 52 個完成項目（52/100，未達上限）。

## 課後報告最難題目排序抽出純函式（第一七二輪，2026-06-27）

依 §7.1 課後報告補強，完成其「題目答錯率彙整」後端聚合子項：把摘要 API 的「最難前 5 題」排序邏輯抽成可測純函式。

- [x] 課後報告摘要「最難題目」排序抽出為純函式 `selectHardestQuestions`：原 `report.ts` 的 `report/summary` 路由內嵌「過濾未作答→依正確率升冪（並列時答錯數多者優先）→取前 5→補 wrong_rate」的排序邏輯，與 DB 查詢綁在一起、無獨立測試。
  - 修改說明（2026-06-27）：`reportMetrics.ts` 新增純函式 `selectHardestQuestions(stats, limit=5)`（含 `QuestionDifficultyStat` 輸入／`HardestQuestion` 輸出型別），收斂上述排序＋`wrong_rate`（`safeRatio` 防除以 0）邏輯；`report.ts` 摘要路由改為 `selectHardestQuestions(questionStats, 5)`，行為完全等價、對外 API 格式不變。新增 4 組單元測試（基本排序＋答錯率、正確率並列以答錯數多者優先、排除未作答題並遵守 limit、全未作答／空陣列回空陣列）。後端 `tsc --noEmit` 通過；`report-metrics`／`report-question-stats`／`report-summary` 共 21 測試回歸全通過。分支 `refactor/select-hardest-questions`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 51 個完成項目（51/100，未達上限）。

## 品質檢查回應新增摘要計數（第一七一輪，2026-06-27）

依 §7.2 品質檢查自動化，完成其「後端摘要」子項：為品質檢查 API 加上播放頁徽章所需的彙總計數。

- [x] 品質檢查回應新增 `summary` 摘要（pagesChecked/pagesWithIssues/totalIssues）：原本只回有問題的頁清單，前端得自行彙總；為播放頁徽章「N 頁有品質問題」提供單一可測來源。
  - 修改說明（2026-06-27）：`quality-check.ts` 新增純函式 `summarizeQualityResults(results, pagesChecked)`（回傳 `QualityCheckSummary` 介面：pagesChecked=已檢查 audio_ready 頁數、pagesWithIssues=有問題頁數、totalIssues=問題總數），route 以 `pageRows.length` 呼叫並把 `summary` 併入回應（`pages`/`checkedAt` 不變、純附加、向後相容）。前端 `pdfs.ts` 的 `QualityCheckResponse` 新增 `summary: QualityCheckSummary`。新增 `summarizeQualityResults` 單元測試 + 在既有整合測試斷言 summary（2 頁各 3 問題→{2,2,6}、rendered 頁→{0,0,0}）。前後端 `tsc --noEmit` 通過、quality-check 5/5 通過。分支 `feat/quality-check-summary`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 50 個完成項目（50/100，未達上限）。

## 課後報告頁面困難度後端聚合（第一六九輪，2026-06-27）

依 §7.1 課後報告補強，完成其「後端聚合」子項：為逐頁分析加上綜合困難度指標。

- [x] 課後報告 pages.csv 新增「頁面困難度」聚合（完成率低／投票分歧高／提問多）：原 pages.csv 已有完成率/投票分歧/聆聽比例，但缺一個綜合難度訊號。
  - 修改說明（2026-06-27）：`reportMetrics.ts` 新增純函式 `pageDifficultyScore(signals)`（`PageDifficultySignals` 介面 + 0–1 clamp）——把完成率（取未完成 1−rate）、投票分歧、每位觀看者提問率三個正規化訊號取平均，只計當下有資料者、全缺回 null。`report.ts` 的 `report/pages.csv` 新增每頁 `page_comments` 計數查詢，於每列輸出 `question_count` 與 `difficulty_score`（附加於原欄位之後、不動既有欄位順序；完成率/分歧僅在有觀看者/有票時納入，無資料頁輸出空白）。新增 `report-metrics.test.ts` 4 組 `pageDifficultyScore` 測試（三訊號平均、最易 0/最難 1、忽略 null/全 null 回 null、超範圍 clamp），更新 `report-pages-csv.test.ts`（新增 page_comments fixture + 新欄位斷言）。backend `tsc --noEmit` 通過；report-metrics/report-pages-csv 11/11 + report-summary/questions-csv/students/question-stats 18/18 回歸通過。分支 `feat/report-page-difficulty`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 48 個完成項目（48/100，未達上限）。

## 點擊投影片改為進入全螢幕（第一六七輪，2026-06-27）

使用者指定的新功能：把播放頁「點擊投影片」的動作從暫停／播放改為切換全螢幕。經詢問確認範圍為
「僅非全螢幕：點圖進全螢幕」、且「移除點擊暫停、改用獨立按鈕」。

- [x] 播放頁一般檢視點擊投影片改為進入全螢幕（取代點擊 playPause）：原本 `PlayPageSlidePanel` 的 `onImgClick` 呼叫 `playPause()`，改為進入圖片全螢幕。
  - 修改說明（2026-06-27）：`PlayPageSlidePanel` 自 `PlayPageContext` 取用 `setFullscreenLayout`／`setImageOnlyFullscreen`，`onImgClick` 改為 `setFullscreenLayout('image'); setImageOnlyFullscreen(true)`（沿用 `PlayPageHeader` 全螢幕按鈕的相同機制，保留「影像編輯選取／繪圖模式」時不觸發的守衛）；移除點擊暫停（playPause 仍由獨立播放控制按鈕與空白鍵負責）。aria-label 改用新 i18n 鍵 `play.slidePanel.enterFullscreenOverlay`（zh-TW「進入全螢幕」／en「Enter fullscreen」）。全螢幕模式內點擊行為不變。前端 `tsc --noEmit` 通過、i18n parity/nonempty 27 測試通過（`pauseAudioOverlay`/`resumeAudioOverlay` 仍由 `PlayPageFullscreen` 使用而保留）。分支 `feat/click-slide-toggle-fullscreen`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 46 個完成項目（46/100，未達上限）。

## ZIP 匯入頁面狀態正規化（第一六五輪，2026-06-27）

延續 from-pages 的「非法 page 狀態」bug 類，盤點所有建立 pages 的入口：page-operations(audio_ready✓)、pipeline(各正確狀態✓)、addPagesFromPrompt(script_ready→audio_ready 流程✓)、upload(不設 status✓)、from-pages(已修✓)、**import(ZIP) 有問題**。

- [x] ZIP 匯入時 page 狀態 fallback 為非法 `'ready'` 且不驗證：`import.ts` 以 `p.status || 'ready'` 設定匯入頁狀態；缺 status 或舊匯出含非法 'ready'（如 round-164 前的 from-pages 匯出）時，匯入頁會帶非法狀態 → 被 quality-check/匯出略過、且重啟時被 orphan-recovery 標 failed。
  - 修改說明（2026-06-27）：改為 `isPageStatus(p.status) ? p.status : 'audio_ready'`（用 statusMachine 的 `isPageStatus` 驗證；有效則保留、無效/缺失正規化為終態 audio_ready）。backend `tsc --noEmit` 通過；export/import ZIP round-trip（有效狀態保留）+ import-unzip-timeout + status-machine（isPageStatus 已測）共 13 測試回歸通過。匯入用系統 unzip、無 jszip 依賴，自製含非法狀態的 zip fixture 成本高且脆弱，故不另造 fixture 測試（由 round-trip + isPageStatus 測試 + 一行 guard 邏輯共同保證）。分支 `fix/import-page-status-normalize`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 44 個完成項目（44/100，未達上限）。

## from-pages 頁面狀態 bug（第一六四輪，2026-06-27）

稽核 `from-pages`（從多份簡報選頁組「複習簡報」）：複製頁面用新 page_uid、循序 page_number、uid 路徑——大致正確。但發現**嚴重真 bug**。

- [x] from-pages 建立的頁面用非法 page 狀態 `'ready'` → 伺服器重啟後整批被標 failed：`from-pages.ts` INSERT pages 時 status 寫死 `'ready'`，但 `'ready'` 不是合法 page 狀態（終態為 `audio_ready`）。後果：(1) quality-check/匯出（filter audio_ready）抓不到；(2) **`recoverOrphanedAddPagesPages()`（server.ts 啟動時呼叫）會把 ready PDF 中 status NOT IN ('audio_ready','failed') 的頁標成 failed** → 每次重啟後複習簡報全頁變 failed。
  - 修改說明（2026-06-27）：from-pages 的 pages INSERT 改用終態 `'audio_ready'`（pdfs.status='ready' 為合法 PDF 狀態、不動）。新增測試：from-pages 頁面為 audio_ready，且呼叫 `recoverOrphanedAddPagesPages()` 後仍維持 audio_ready（不被標 failed）。backend `tsc --noEmit` 通過、`from-pages` 6/6。分支 `fix/from-pages-page-status`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 43 個完成項目（43/100，未達上限）。
- [ ] （觀察，待處理）完整後端套件有零星 flaky 測試：`figure-reference-image-generation`、`llmUsage` 在完整套件併跑時偶發失敗、隔離下穩定通過，屬測試間全域狀態（setOpenAIClientForTest mock／setSystemAuthSettings／共用 DB/fs）污染。建議後續加強測試隔離（每檔自帶 setup/teardown 還原全域），非單一 bug。
  - 進度（2026-07-11）：**已修好其中一個具體成因，非單一 bug 的整體問題仍未完全解決**。`llmUsage.test.ts` 原本每個測試都直接備份／覆寫／還原**同一份真實共用**的 `LLM_REQUEST_LOG_FILE`，且多處斷言用不帶 filter 的 `summarizeLlmUsage()`（統計整份檔案的每一行）——只要有其他測試檔在同一視窗內觸發真實的 `appendLlmRequestLog`/`appendLlmResponseLog`（例如經 mock 的 OpenAI client），這兩種寫法都會被連帶弄壞。修法：`appendLlmRequestLog`／`appendLlmResponseLog`／`summarizeLlmUsage`／`summarizeLlmUsageByRunIds`（[llmUsage.ts](backend/src/services/llmUsage.ts)）新增可選的 `logFilePath` 參數（預設仍是原本的共用檔案，所有 production 呼叫端不受影響、無需改動），`llmUsage.test.ts` 改為每個測試用 `os.tmpdir()` 底下自己的一次性檔案，完全不再碰真實共用 log。**尚未解決、範疇更大的另一半**：`setOpenAIClientForTest`／`setSystemAuthSettings` 是模組層級的全域單例、沒有依測試檔案或 `AsyncLocalStorage` 情境隔離，任兩個並行跑的測試檔案只要都 mock LLM client 就可能互相搶跑（例如某檔案在 `finally` 呼叫 `setOpenAIClientForTest(null)` 時，另一檔案的非同步呼叫可能還在使用同一個 mock），這才是 `figure-reference-image-generation` 真正的殘留風險來源，牽涉到把這些全域 setter 改成情境化（AsyncLocalStorage 或每檔案獨立 client 注入），影響面較廣，留待後續一輪處理。另外 `pipeline-runs.test.ts` 也有一模一樣「覆寫真實共用 log 檔」的寫法，但因為它是透過真實的 `GET /api/pdfs/:id/runs` 路由（不接受路徑覆寫參數）驗證，這次沒有一併修（不想為了測試把測試專用參數硬塞進 production 路由邏輯），留下來作為已知的同類風險紀錄。驗證：`llmUsage` 8/8、`pipeline-runs` 4/4（回歸）、`figure-reference-image-generation` 3/3（回歸）、後端 `tsc` 通過。分支 `test/llm-usage-log-isolation`，已 merge 回 master。
  - 進度（2026-07-12）：補上前一輪特意留下的 `pipeline-runs.test.ts` 同類風險。做法不是硬塞測試參數進路由，而是在 [llmUsage.ts](backend/src/services/llmUsage.ts) 新增 `withLlmLogFileOverride(logFilePath, fn)`：以 `AsyncLocalStorage` 情境化的覆寫，`appendLlmRequestLog`／`appendLlmResponseLog`／`summarizeLlmUsage`／`summarizeLlmUsageByRunIds` 在呼叫端未顯式帶 `logFilePath` 時，優先讀取此情境覆寫、否則才退回真實共用檔——production 呼叫端（`openai.ts`／`gemini.ts`／`runs.ts`／`monthly-cost.ts`／`observability.ts`）從未帶入覆寫，行為不變。`pipeline-runs.test.ts` 改把 fixture 直接寫進 `os.tmpdir()` 底下的一次性檔案，並將 `app.inject()` 整段包進 `withLlmLogFileOverride(tmpPath, async () => { ... })`，不再備份/覆寫/還原真實共用 log。**尚未解決的另一半（`setOpenAIClientForTest`／`setSystemAuthSettings` 全域單例無情境隔離）依然存在，範疇較大，留待後續一輪**。驗證：`pipeline-runs` 4/4、`llmUsage` 8/8、後端 `tsc` 通過；完整後端套件兩次全跑（各 1449 項）皆僅 3 個既有已知 flaky／不相關失敗（`figure-reference-image-generation` 系列的非確定性全域污染，另新發現 `pages-api.test.ts` 兩個測試——`should publish with per-presentation read-only/read-write visibility`、`shared sync join grants temporary follower access`——在**乾淨 test DB、單檔隔離跑**下仍穩定失敗，與本次改動無關，記錄供後續一輪排查），`pipeline-runs`／`llmUsage` 兩檔在两次全跑中皆全綠。分支 `test/pipeline-runs-llm-log-isolation`，已 merge 回 master。

## addPagesFromPrompt 補 defer FK（第一六三輪，2026-06-27）

延續稽核：`addPagesFromPrompt`（AI 批次加頁）在中間插頁時也位移頁碼並呼叫 `shiftChildPageNumbers`，但**缺 `defer_foreign_keys = ON`**——與 page-operations 修前同樣的 FK-timing bug：先 `UPDATE pages` 即讓 polls 變孤兒 → 在後續頁有投票時 FK 500。

- [x] `addPagesFromPrompt` 中間插頁缺 defer FK → 後續頁有投票時 FK 失敗：在其 page-shift 交易開頭加 `db.pragma('defer_foreign_keys = ON')`（`shiftChildPageNumbers` 已涵蓋 polls/comments/drawings）。
  - 修改說明（2026-06-27）：於 `addPagesFromPrompt.ts` 的「中間插頁」交易加 defer pragma。worker 難以端到端單元測，以重現腳本驗證（在第 3 頁有 poll/comment、insertAfter=1/insertCount=2 → 交易成功、poll/comment 正確移到第 5 頁、無 FK error）；既有 `add-pages-permission`/`add-pages-orphan-recovery` 17 測試回歸通過。backend `tsc --noEmit` 通過。分支 `fix/addpages-defer-fk`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 42 個完成項目（42/100，未達上限）。

## 擴展頁面重排的子表對齊（第一六二輪，2026-06-27）

延續 round-161：盤點所有以 `page_number` 關聯 pages 的子表，發現除 polls 外，**comments 與 drawings 在增刪移頁時也會錯位**（無 FK 故不崩、但附到錯頁；drawings 刪頁時甚至不會被清掉而殘留）。embeddings 以 `page_uid` 為鍵不受影響；watch_progress/timings/events 屬歷史分析、刻意不重排。

- [x] 頁面增/刪/移時 comments 與 drawings 未隨頁碼對齊（錯位 / 殘留）：`shiftChildPageNumbers` 僅位移 page_polls；comments/drawings 的 FK 只到 pdfs（非 pages），故不會 cascade，重排後錯附到別頁、刪頁時殘留。
  - 修改說明（2026-06-27）：`shiftChildPageNumbers` 擴為位移三個「每頁使用者內容」子表（`page_polls`/`page_comments`/`page_drawings`，以常數 `PAGE_CONTENT_CHILD_TABLES` 表列、附註說明為何排除分析表與 uid 化的 embeddings）；move handler 的 per-page 迴圈一併移動三表；delete handler 顯式刪除被刪頁的 comments/drawings（polls 由 FK cascade）。新增測試涵蓋刪/插/移頁後三表對齊、以及刪頁移除該頁 comments/drawings 不殘留。backend `tsc --noEmit` 通過；相關 86 測試回歸；**完整後端套件 1203/1203 全綠**。分支 `fix/realign-page-content-children`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 41 個完成項目（41/100，未達上限）。

## 修正頁面增刪移的 FK/投票對齊真 bug（第一六一輪，2026-06-27）

延續 round-157 的 page renumber 稽核，發現並修復一個真實 production bug：

- [x] 頁面增/刪/移時 page_polls 未跟著重編號 → `foreign_keys=ON` 下 FK 失敗（500）且投票錯位：`page_polls` 以 FK `(pdf_id, page_number) REFERENCES pages` 關聯，但 delete handler **完全沒有**位移子表；insert/move 雖呼叫 `shiftChildPageNumbers`，卻在「先 `UPDATE pages +100000`、後 shift 子表」的順序下、於子表 shift 前就讓投票變孤兒 → FK 立即失敗。實測：在第 3 頁有投票時刪第 2 頁 → `FOREIGN KEY constraint failed`（刪頁 500）；insert/move 同類。
  - 修改說明（2026-06-27）：三個 renumber 交易（insert/move/delete）開頭加 `db.pragma('defer_foreign_keys = ON')`（FK 延到 commit 檢查、交易內可安全分步重排父子表，SQLite 於 commit 後自動關閉此 pragma）；delete handler 補上 `shiftChildPageNumbers` 兩步 lockstep 位移（與 pages 的 +100000/-100001 offset 同步），使後續頁的投票正確跟隨（刪第 2 頁後，原第 3 頁→第 2 頁、其投票也→第 2 頁）。新增 `page-poll-realign.test.ts`（2 測試：刪頁/插頁後投票對齊且無 FK error）。backend `tsc --noEmit` 通過；`pages-api`/`page-operations-permission` 50/50 回歸；**完整後端套件 1201/1201 全綠**。分支 `fix/page-renumber-fk-defer-and-poll-shift`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 40 個完成項目（40/100，未達上限）。

## 規畫輪：補充可執行項目（第一六〇輪，2026-06-27）

前後端測試套件皆全綠；後端權限/分享/身分去重、既有失敗修復、前端 lib 測試覆蓋皆完成。乾淨且低風險的「純函式抽出／補測試」自動 backlog 已實質見底。依 LOOP.md 第 2 條，分析後依 `docs/STATUS_REPORT_2026_06_27.md` §7–§8 與 `docs/FUTURE_ROADMAP.md` 補充以下優先項目。這些多為需 UI／後端整合的功能，**單輪可完成但較難在現有測試框架自動驗證 UI**，部分建議由使用者確認方向後再投入：

- [ ] （驗證確認）round-136 品質檢查狀態修正已驗證完整：頁面終態為 `audio_ready`（`addPagesFromPrompt.ts` 的 normalization 與 pipeline 註解均證實 ready PDF 全頁為 audio_ready/failed），`script_ready` 僅為 require_script_confirmation 流程的暫態。**無需再擴充狀態集合**。（本項為分析結論，非待辦。）
- [x] （P0，§7.2）品質檢查自動化：生成完成後自動跑一次 quality-check，於播放頁以徽章顯示「N 頁有品質問題」摘要，點擊開啟既有 `QualityCheckPanel`。延伸 `quality-check` route 與前端面板，屬前端整合。
  - 進度（第一七一輪，2026-06-27）：**後端摘要子項已完成**（見下方「品質檢查回應新增摘要計數」section，計數第 50 項）——`quality-check` 回應新增 `summary`（`pagesChecked`/`pagesWithIssues`/`totalIssues`），前端型別同步。
  - 完成（2026-07-11）：**播放頁 header 徽章＋自動觸發全數補完**。`PlayPageHeader` 新增 effect：`detail?.status` 變成 `'ready'`（且尚未為這個 pdfId 查過）時呼叫一次 `fetchQualityCheck`，取 `summary.pagesWithIssues` 存成 `qualityIssueCount`（以 `qualityFetchedForRef` 確保每份簡報只自動查一次，之後內容再變動由使用者自行點「重新檢查」，不背景重跑）；用既有純函式 `analysisBadgeState` 統一「未查/查中→隱藏、查完無問題→ok、查完有問題→issues」的判斷（與 `QualityCheckPanel` 內三個分析區共用同一套邏輯）。有問題時在頁碼旁顯示「⚠ N 頁有問題」徽章（沿用既有 `play.quality.issueCount` 文案），點擊 dispatch 新的 `makeslide:open-quality-panel` window CustomEvent（[notebookTabs.ts](frontend/src/pages/play/notebookTabs.ts)，比照既有 `makeslide:notebook-cell-nav` 的跨元件訊號模式，因 `notebookTab`/`aiSubTab` 是 `PlayPageSidebar` 的 local state、非 context）；`PlayPageSidebar` 監聽此事件，收到即切到「AI 助手」分頁的「品質報告」子分頁，開啟既有 `QualityCheckPanel`（面板本身沿用既有手動「重新檢查」按鈕取得詳細清單，header 只負責摘要徽章與導覽，不重複面板邏輯）。新增 i18n `play.header.qualityBadgeHint`（zh-TW／en）。驗證：前端 `tsc`、前端測試 813/813、`vite build` 通過（真實瀏覽器點擊徽章跳轉分頁的互動待實機驗證）。分支 `feat/quality-check-header-badge`，已 merge 回 master。
- [x] （§8.1.4）首頁／播放頁搜尋結果加入「加入複習清單」動作：`GlobalSearchBox` 結果列加入按鈕，複用既有 `reviewList.addReviewItems`（已有測試）。純前端 UI 整合。（第一七〇輪，2026-06-27 完成）
  - 修改說明（2026-06-27）：`GlobalSearchBox` 選取模式原僅有「建立新簡報」批次動作，新增「加入複習清單（N 頁）」按鈕。新增純函式 `lib/searchResultsToReviewItems.ts`（過濾無頁碼標題結果、snippet 去空白作 questionText、null 標題回空字串）；`handleAddToReviewList` 將勾選結果轉換後交 `addReviewItems`（沿用其 pdfId+頁碼+文字 去重）並收合選取狀態。新增 i18n 鍵 `home.search.addToReviewList`（zh-TW/en）。新增 `searchResultsToReviewItems.test.ts` 3 測試；前端 `tsc --noEmit` 通過、helper 3/3 + i18n parity/nonempty + 既有 GlobalSearchBox 測試回歸通過（共 35）。分支 `feat/search-add-to-review-list`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 49 個完成項目（49/100，未達上限）。
- [ ] （P0，§7.1）課後報告個人層級報表：後端 `computeStudentRecords` 已彙整每位學生作答；補前端「個人」分頁顯示每位學生完成率／提問／投票參與。前端為主、後端視需要補欄位。
  - 盤點（2026-07-11）：檢查後發現本項與下方「報告面板個人層級延伸（方向，需使用者裁示）」（依 `docs/FUTURE_ROADMAP.md` 2.1 新增）實為同一件事的兩份重複記錄，只是分別由 §7.1（STATUS_REPORT）與 FUTURE_ROADMAP 兩份來源各自新增、優先級標註不一致（此項標 P0 可執行、彼項標「較大項目，列為待使用者決定方向」）。技術上確認困難點：`computeStudentRecords` 目前的「學生」鍵是 `quiz_attempts.client_id`——這是**每次同步工作階段隨機產生**的 `sync-<timestamp>-<random>` 字串（存在 `sessionStorage`，換分頁/裝置就變），跟完成率所用的 `page_watch_progress.viewer_id`、投票所用的 `page_poll_votes.voter_id`（兩者皆優先採用使用者自設的 `user_code`、否則退回匿名 `viewer-xxx`）**不是同一個身分命名空間**。要把完成率／提問／投票參與併入「個人」分頁，必須先決定用哪一種身分當作跨資料源的合併鍵（例如一律要求／退回 `user_code`），這牽涉到匿名學生的身分可否合併、以及合併錯誤時的隱私風險，屬於需要產品判斷的方向性決定，不是單純的前端呈現工作。保留兩份記錄不合併刪除，避免遺失兩邊來源的脈絡；一併請使用者對照下方 FUTURE_ROADMAP 2.1 項目裁示方向後再執行。
- [ ] （§8.1.5／§4.1）播放頁 header 入口分組為「製作／授課／自學／報告／匯出」任務流：降低功能密度造成的新手阻力（資訊架構調整，純前端、需產品確認分組）。
- [x] （§7.5）生成前成本估算覆蓋確認：確認 PDF／文字／YouTube 三個生成入口皆於 `PromptModal` 顯示 `costEstimate` 估算；補缺口並為 pageCount 傳遞補測試。（第一六八輪，2026-06-27 完成）
  - 修改說明（2026-06-27）：盤點發現**真缺口**——`PromptModal` 僅在 `pageCount > 0` 顯示成本估算，但剛上傳的 PDF／文字／YouTube 在 DB 的 `page_count` 皆為 `null`（pipeline 分頁後才有），故三入口在**首次生成前都不顯示估算**（只有已生成簡報重生時才有）。修法：上傳 PDF 時後端計算來源 PDF 實體頁數（slides 模式用 `getPdfPageCount()`、document 模式用 `pageTexts.length`），於 `POST /api/pdfs` 回應新增 `source_page_count`（**不寫入** persisted `page_count`，純作估算依據；TXT 為 null）。前端 `UploadResponse` 加 `source_page_count?: number | null`，新增純函式 `lib/promptTargetPageCount.ts`（優先真實 `page_count`、否則 `source_page_count`、皆非正數回 null），`HomePage.openPromptFor` 改用之 → 首次上傳 PDF 即可在生成前看到成本估算。**確認結論**：文字／YouTube 的投影片數於生成前由 AI 分頁才定、本就無從估算，維持不顯示（非缺口）。新增 `upload-source-page-count.test.ts`（PDF 回實體頁數 7、TXT 為 null，poppler 不可用時跳過）與 `promptTargetPageCount.test.ts`（優先序/fallback/無值回 null 共 3 測試）；前後端 `tsc --noEmit` 通過、相關上傳路由回歸通過。分支 `feat/upload-source-page-count-cost-estimate`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 47 個完成項目（47/100，未達上限）。

## 前端補測試 debugLog（第一五九輪，2026-06-27）

前後端套件皆全綠；盤點前端 lib 僅 `api.ts`（HTTP/re-export）與 `debugLog.ts` 無測試。補後者：

- [x] 為 `debugLog.ts` 補單元測試（覆蓋）：`debugLog`/`debugWarn` 依 `localStorage['makeslide.debug']==='1'` 開關、含 try/catch 防呆，原無測試。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/debugLog.test.ts`（3 測試：旗標='1' 才經 `console.info`/`warn` 輸出且帶原引數、旗標非 '1' 不輸出、localStorage 存取拋錯時靜默不拋）。以可還原的 console 與 globalThis.localStorage 注入測試、finally 清理避免污染。未動產品碼。前端 `tsc --noEmit` 通過、3/3；完整前端 532/532 全綠。至此前端 lib 中含邏輯的模組皆有測試（僅 api.ts 屬 HTTP/re-export 未測）。分支 `test/debug-log`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 39 個完成項目（39/100，未達上限）。

## 前端去重 hasLocalStorage（第一五八輪，2026-06-27）

確認後端 1199/1199、前端 551/551 全綠（全棧綠燈基線）。掃描前端後完成一個小去重：

- [x] 抽出共用 `hasLocalStorage`（去重）：`recentSearches.ts`、`commentAuthor.ts` 各有相同的 `typeof window !== 'undefined' && !!window.localStorage` 守衛。抽成 `lib/hasLocalStorage.ts` 並補測試。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/hasLocalStorage.ts`（window-based 穩健版）+ `hasLocalStorage.test.ts`（3 測試：無 window、有 window.localStorage、有 window 無 localStorage；每次清理 globalThis.window 避免污染）。`recentSearches`/`commentAuthor` 移除本地定義改 import。**`reviewList.ts` 刻意不動**——其守衛為 `typeof localStorage !== 'undefined'`（bare localStorage），且其測試注入 bare `localStorage`（非 window），改用 window-based 版會使測試 mutator no-op（已實測 4 失敗）；為零行為變更，保留 reviewList 自身守衛。前端 `tsc --noEmit` 通過；相關 lib 測試 23/23；完整前端 551/551 全綠。分支 `refactor/shared-has-local-storage`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 38 個完成項目（38/100，未達上限）。

## 完整後端測試套件基線 + 既有失敗盤點（第一五四輪，2026-06-27）

本輪以 `scripts/run-tests.sh backend` 跑完整後端套件：**1199 測試，18 失敗**。經抽查與在去重前 commit（`e0d9db8`）比對，**18 個全為既有失敗、與近期去重無關**。逐一分類並修復其一：

- [x] 修 `input-security.test.ts`（4 失敗）：4 個 upload/youtube 驗證測試全回 **401**（未授權）——測試未呼叫 `setSystemAuthSettings({ googleAuthEnabled: false })`，請求在到達驗證邏輯前就被 auth 擋下（驗證邏輯本身正常）。確認無任何測試把 `googleAuthEnabled` 設 true（無全域順序衝突），於檔頭加上該設定。`input-security.test.ts` 4/4 通過。純測試修正。分支 `fix/input-security-test-auth`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 34 個完成項目（34/100，未達上限）。
- [x] （既有失敗）`pages-api.test.ts`（7 失敗）：測試預期連號 `pages/002.png`，實際為 uid 化 `pages/<uid>.jpg`。
  - 修改說明（2026-06-27）：確認 uid 化為現行設計（page-operations.ts 註解明言「檔案以 page_uid 為鍵、不重命名」、前端/storage 皆 uid 化），測試過時。重寫 `seedReadyPdfFor`（uid 路徑 `pages/u<i>.jpg/.text.txt/.script.txt/.m4a` + 建檔 + 設 page_uid）與 `assertDeckAligned`（改為斷言 page_number 連續 1..N），並更新 670/672/673/675 的內聯路徑斷言為 uid 契約（既有頁保留 uid 路徑、僅 page_number 連續；刪除只移除被刪頁 uid 檔）。
  - **順帶修真實潛在 bug**：重寫後 test 676 暴露 delete handler 的 `UPDATE page_number = page_number - 1` 在多次增刪後（rowid 與 page_number 分歧）會暫態違反 `UNIQUE(pdf_id, page_number)` → 500。改用與 insert 一致的 +offset 兩步 renumber（+100000 再 -100001）。此為 production 也可能觸發的真 bug（增頁後刪頁）。
  - 驗證：backend `tsc --noEmit` 通過；`pages-api` 19/19；page-operations/delete 相關 51/51 回歸通過。**完整後端套件 1199/1199 全綠（exit 0）**。分支 `fix/pages-api-uid-tests-and-delete-renumber`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 37 個完成項目（37/100，未達上限）。
- [x] （既有失敗）`skills.test.ts`（1）：`updateUserSkill` 回傳物件與磁碟 round-trip 形狀不符。
  - 修改說明（2026-06-27）：根因為 `createUserSkill`（條件 spread、省略 undefined 模板鍵）與 `updateUserSkill`（**總是**寫入 4 個模板鍵，即使值 undefined）不一致——回傳物件帶 `imageStylePrompt:undefined` 等鍵，但 JSON.stringify 丟棄 undefined，讀回後缺鍵，`deepStrictEqual(回傳, 磁碟)` 失敗。修法：`updateUserSkill` 改為先解析各欄位值、再以條件 spread 僅在 truthy 時納入（行為不變、與 create 形狀一致）。順帶修掉這個 create/update 形狀不一致。`skills.test.ts` 5/5 通過。分支 `fix/update-skill-omit-undefined-template-fields`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 35 個完成項目（35/100，未達上限）。
- [x] （既有失敗）`timing.test.ts`(1) + `regenerate-matrix.test.ts`(4)：同 input-security 的 401 根因——兩檔皆缺 `setSystemAuthSettings({ googleAuthEnabled: false })`，HTTP 請求被 auth 擋下回 401。兩檔加上該設定後，timing 12/12、regenerate-matrix 4/4 通過（連跑 3 次穩定 16/16；首次觀察到的 regenerate test 2 一次性 flake 未再現）。純測試修正。分支 `fix/timing-regen-test-auth`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 36 個完成項目（36/100，未達上限）。
- [x] （既有失敗）`figure-reference-image-generation.test.ts`(1)：隔離下穩定通過、僅在完整套件中失敗，屬測試順序污染。第一五四–一五六輪新增多個 `setSystemAuthSettings` 改變全域順序後，重跑完整套件已自然通過，無需改動。

## 後端去重 canDestructivelyEditPdf（第一五三輪，2026-06-27）

- [x] 抽出共用 `canDestructivelyEditPdf`（去重 / 可測 / 安全一致）：破壞性動作（刪簡報/頁/測驗/投票/手寫）的嚴格編輯權限（`Boolean(sub) && public_editable`，禁止匿名）在 4 檔以 `canDestructivelyEditPdf` 重複、且 `delete.ts` 以同邏輯的 local `canEditPdf` 存在（同名不同 body 易混淆）。抽成共用並補測試。
  - 修改說明（2026-06-27）：在 `permissions.ts` 新增 `canDestructivelyEditPdf`（含註解說明與 canEditPdf 的差異）。4 檔（page-operations/detail/quizzes/drawings）移除本地定義並併入既有 `./permissions` import。`delete.ts` 移除其 local stricter `canEditPdf`、改 `import { canDestructivelyEditPdf }` 並把呼叫點改名（消除同名不同 body 的混淆）。`permissions.test.ts` 新增測試（匿名於 public_editable 不可破壞性編輯、與 canEditPdf 對比）。backend `tsc --noEmit` 通過；`delete-permission`/`delete-pdf-job-cleanup`/`permissions`/`quizzes`/`drawings`/`page-operations-permission`/`detail-permission` 共 177 測試回歸通過（嚴格匿名行為保留）。分支 `refactor/shared-can-destructively-edit`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 33 個完成項目（33/100，未達上限）。

## 後端去重 share 存取群（第一五〇輪，2026-06-27）

- [x] 抽出共用 share 存取工具（去重 / 可測）：`ShareTokenParamSchema`、`getShareToken`、`hasShareAccess` 在約 10 個路由檔成組逐字重複。抽成共用 `share.ts` 並補測試。
  - 修改說明（2026-06-27）：新增 `backend/src/routes/pdfs/share.ts` 匯出三者（含註解）。以腳本移除 10 個一致檔（add-pages/runs/drawings/watchProgress/quizzes/figures/slow-artifacts/page-operations/versioning/page-animation）的本地三定義並改 `import { ShareTokenParamSchema, getShareToken, hasShareAccess } from './share'`，清理因此未使用的 `FastifyRequest` import。過程中腳本一度誤把 share.ts 自身納入（grep 命中）導致毀損，已重寫修復。新增 `share.test.ts` 6 組測試（getShareToken header/query/優先序/trim/陣列、ShareTokenParamSchema 長度與字元）。backend `tsc --noEmit` 通過；share 相關路由回歸約 263 測試全通過（quizzes/drawings/page-animation/權限類 watch/runs/versioning/page-operations…）。分支 `refactor/shared-share-access`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 30 個完成項目（30/100，未達上限）。
- [x] 收斂 `getPdfPermissionRow`（10 標準）至 permissions.ts；`report.ts` 的 title 變體保留。
  - 修改說明（2026-06-27）：在 `permissions.ts` 新增 `getPdfPermissionRow(id)`（`SELECT owner_sub, visibility`，加 `db` import）。以腳本移除 10 個標準檔（watchProgress/regenerate/versioning/figures/add-pages/drawings/quizzes/page-animation/sync/page-operations）的本地定義並合併進其既有 `./permissions` import。`report.ts` 另含 `title` 的變體維持不動（註解標明）。backend `tsc --noEmit` 通過；migrated 路由回歸約 274 測試全通過（quizzes/drawings/page-animation/sync/regenerate/add-pages/figures/各權限測試）。分支 `refactor/shared-get-pdf-permission-row`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 31 個完成項目（31/100，未達上限）。
- [x] 收斂 share 群剩餘變體：`detail.ts`（getShareToken + object schema，無 hasShareAccess）、bare-string schema + `shareTokenFromRequest` 的 outlier 檔。評估改用共用版本。
  - 修改說明（2026-06-27）：`detail.ts` 的 `getShareToken` 與 object 版 `ShareTokenParamSchema` 與共用版完全相同，改 `import { getShareToken, ShareTokenParamSchema } from './share'` 並移除本地定義；其獨有的 `shareAccessForPdf`/`isShareTokenExpired`（含到期判斷、回傳 access level）保留並改用 imported 版本。經評估，`sync.ts`/`server.ts` 的 `shareTokenFromRequest` 為 **header-only 變體**（不讀 `?share=` query、用 bare-string schema），行為與 `getShareToken` 不同，若替換會改變行為，故**刻意不統一**。backend `tsc --noEmit` 通過；`detail-permission`(92)、`share-expiry`(3)、`share`(6) 共 101 測試回歸通過。分支 `refactor/detail-reuse-share`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 32 個完成項目（32/100，未達上限）。

## 後端去重 canEditPdf（第一四八輪，2026-06-27）

- [x] 抽出共用 `canEditPdf` 權限函式（去重 / 可測）：標準 `canEditPdf`（owner / public_editable）在 21 個路由檔逐字重複。抽成共用並補測試；**delete.ts 的版本刻意更嚴格**（`Boolean(sub) && public_editable`，禁止匿名刪除），不替換。
  - 修改說明（2026-06-27）：在 `permissions.ts` 新增 `canEditPdf`（標準版，含註解說明 delete.ts 例外）。以腳本移除 21 檔標準本地定義並合併 import（已有 `import { canReadPdf } from './permissions'` 的 12 檔改為 `{ canReadPdf, canEditPdf }`、其餘 9 檔新增 import）。delete.ts 的嚴格版維持不動。新增 `permissions.test.ts` 的 canEditPdf 測試（見下）。修正腳本誤把 permissions.ts 自身納入而加的自我 import。backend `tsc --noEmit` 通過；抽查約 12 個路由測試檔回歸全通過（quizzes 24、drawings、page-comments、detail-permission 92、figures-polls-permission、add-pages…）；標準本地定義 0。分支 `refactor/shared-can-edit-pdf`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 28 個完成項目（28/100，未達上限）。
- [x] （既有失敗，待修）`page-animation.test.ts` 1/123 失敗：`validateAnimationSpec rejects a shape effect with an invalid shape kind`。在 master 即失敗、與權限重構無關。待查 `validateAnimationSpec` 對 shape kind 的驗證。
  - 修改說明（2026-06-27）：又一個 mirror drift——測試用 `shape: 'triangle'` 當「不合法」案例，但 `ANIMATION_SHAPE_KINDS` 早已新增 `triangle`/`star`/`hexagon`（前端 `types.ts` 與 i18n 三角形/五角星/六角形齊備、為**已支援**形狀），故 triangle 實為合法、測試斷言過時。確認 enum 正確、測試過時後，將測試改用真正不在清單的 `'octagon'`。`page-animation.test.ts` 123/123 通過（先前 122/123）。純測試修正、未動產品碼。分支 `fix/animation-shape-kind-test`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 29 個完成項目（29/100，未達上限）。

## 後端大量去重 sessionSub（第一四六輪，2026-06-27）

- [x] 抽出共用 `sessionSub` 工具（大量去重 / 可測）：`sessionSub(request)`（解 session cookie 取 account sub）在 **40 個** PDF 路由檔逐字重複定義（38 同名 + 2 個 `sessionSubFromRequest` 同 body）。抽成共用並補測試。
  - 修改說明（2026-06-27）：在 `backend/src/routes/auth.ts` 新增 `export function sessionSub(request)`（與既有 `decodeSession`/`parseCookies` 同模組）。以腳本移除 38 個 `sessionSub` 同名定義並改 `import { sessionSub } from '../auth'`（其中 admin.ts 保留其 `SESSION_COOKIE, clearCookie` 匯入）；同時清理 26 個因移除而未使用的 `FastifyRequest` type import。2 個 `sessionSubFromRequest`（命名不同）暫不動。新增 `session-sub.test.ts` 4 組測試（無 cookie/竄改/有效/無關 cookie）。backend `tsc --noEmit` 通過；抽查約 14 個路由測試檔回歸全通過（detail-permission 92、quizzes 24、quality/h5p/report-summary…）；殘留本地定義 0。分支 `refactor/shared-session-sub`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 26 個完成項目（26/100，未達上限）。
- [x] 收斂 2 個 `sessionSubFromRequest` 同 body 函式：與共用 `sessionSub` 實作相同但命名不同，評估改用共用版本或統一命名。
  - 修改說明（2026-06-27）：`export.ts`、`subtitles.ts` 的 `sessionSubFromRequest`（與共用 `sessionSub` 實作完全相同）移除本地定義、4 處呼叫改用 `import { sessionSub } from '../auth'`，並清掉因此未使用的 `decodeSession`/`parseCookies`/`FastifyRequest` import。backend `tsc --noEmit` 通過；`subtitles`/`export-import-zip-sources`/`batch-export`/`export-zip-cjk-filename` 共 10/10 回歸通過；全 repo 已無 `sessionSubFromRequest`。分支 `refactor/collapse-session-sub-from-request`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 27 個完成項目（27/100，未達上限）。

## 後端去重 + 發現既有失敗（第一四三輪，2026-06-27）

- [x] 抽出共用 `canReadPdf` 權限函式（大量去重 / 可測）：`canReadPdf(sub, row)` 在 **27 個** PDF 路由檔案中**逐字重複**定義（grep 確認 27 份實作完全一致），維護風險高。抽成共用模組並補測試。
  - 修改說明（2026-06-27）：新增 `backend/src/routes/pdfs/permissions.ts` 匯出 `canReadPdf`（含註解說明規則：無 owner 公開、owner 可讀、其餘僅 public/public_editable）。以腳本機械式移除 27 檔的本地定義並改 `import { canReadPdf } from './permissions'`（移除後各檔 `PdfRow` 仍有其他用途、且未啟用 `noUnusedLocals`，無未使用 import 問題）。新增 `permissions.test.ts` 3 組測試（無 owner、owner、非 owner×可見度）。backend `tsc --noEmit` 通過；抽查 30 個路由測試檔回歸（detail-permission 92、quality/h5p/script/image/report-summary 等）全通過，殘留本地定義 0。分支 `refactor/shared-can-read-pdf`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 23 個完成項目（23/100，未達上限）。
- [x] （既有失敗，待修）`notes-txt.test.ts` 4/5 失敗：`NOT NULL constraint failed: pages.page_notes`——測試插入 pages 未給 `page_notes`，但該欄為 NOT NULL。在 master 即失敗、與權限重構無關。評估是測試 fixture 漏給欄位、或 schema 應給預設值。
  - 修改說明（2026-06-27）：根因為**測試 fixture 與 schema 不符**——`pages.page_notes` 是 `NOT NULL DEFAULT ''`（production 不會是 NULL），但測試 2 處明確塞 `NULL`（seedPdf 第 2 頁、fallback 測試的 `UPDATE ... SET page_notes = NULL`），違反 NOT NULL。路由本身用 `COALESCE(page_notes,'')` + `.trim()` 對 ''/NULL 行為相同，無需改。將兩處 `NULL` 改為 `''`（代表「無備註」、符合 schema）。`notes-txt.test.ts` 5/5 通過（先前 1/5）。純測試修正、未動產品碼。分支 `fix/notes-txt-test-page-notes-not-null`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 24 個完成項目（24/100，未達上限）。
- [x] （既有失敗，待修）`quizzes.test.ts` 1/24 失敗：`POST /quizzes/:quizId/copy-to/:targetId` 預期 201 卻得 **400**。
  - 修改說明（2026-06-27）：以隔離重現腳本確認——copy-to 端點本身**正常回 201**；400 並非來自 `safeParse`，而是 Fastify 的 JSON body parser。測試用共用 `OWNER_HEADERS`/`OTHER_HEADERS`（含 `content-type: application/json`）但此 POST **無 body**，Fastify 對「宣告 application/json 卻空 body」回 400（在 handler 之前）。前端 `copyQuizSetTo` 用 `fetch(url, { method: 'POST' })`（不帶 content-type），production 不會觸發。屬**測試 bug**：將 copy-to 測試的 3 個無 body 請求改為只帶 `cookie`（移除 content-type）。`quizzes.test.ts` 24/24 通過（先前 23/24）。未動產品碼。分支 `fix/quizzes-copyto-test-headers`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 25 個完成項目（25/100，未達上限）。

## 後端分析新增可執行項目（第一四〇輪，2026-06-27）

前端小型純函式 backlog 接近見底，依 LOOP.md 第 2 條轉向後端（受重構關注較少）分析。新增以下項目並完成其一：

- [x] 抽出課後報告共用比例／四捨五入純函式（去重 / 防呆 / 可測）：`report.ts` 多處內聯 `denom > 0 ? num/denom : 0`（correct_rate、wrong_rate、participation_rate、completion_rate×2）、`round4` 重複定義兩次、投票分歧 `1 - max/total`，散落且無針對純邏輯的測試。抽成後端共用純函式並補測試。
  - 修改說明（2026-06-27）：新增 `backend/src/routes/pdfs/reportMetrics.ts`（`safeRatio(num, denom)` 分母非正回 0、`round4(n)`、`pollDivergence(maxVotes, totalVotes)` 無票回 0）。收斂 `report.ts`：correct_rate/wrong_rate/participation_rate/completion_rate(×2) 改用 `safeRatio`、兩處 local `round4` 改用共用、頁面 CSV 投票分歧改用 `pollDivergence`。新增 `report-metrics.test.ts` 4 組測試（safeRatio 正常/除以 0、round4、pollDivergence 共識/分裂/無票）。backend `tsc --noEmit` 通過；新測試 4/4 + 既有 `report-pages-csv`/`report-questions-csv`/`report-summary`/`report-question-stats` 共 16/16 回歸通過（行為等價）。分支 `refactor/report-metrics-helpers`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 20 個完成項目（20/100，未達上限）。
- [x] 抽出 `avg_listened_ratio` 的 SQL 聚合為共用片段或測試：`report.ts` 兩處（pages.csv 與 summary）重複同一段 `AVG(CASE WHEN w.duration_ms ... MIN(listened_ms/duration_ms, 1.0) ...)` SQL，易漂移。評估抽成共用常數字串或補一個針對該聚合的整合測試固化語意。
  - 修改說明（2026-06-27）：兩處 watch 聚合查詢實質相同（僅空白/別名差異），抽成模組層級函式 `queryWatchPages(pdfId): WatchPageRow[]`（含完整 SQL 與註解說明 avg_listened_ratio 語意），pages.csv 與 summary 兩處 `const watchPages = db.prepare(...).all(id)` 改為 `queryWatchPages(id)`，整段 SQL 收斂為單一來源。backend `tsc --noEmit` 通過；既有 `report-pages-csv`/`report-summary` 共 7/7 回歸通過（行為等價）；殘留 inline watch SQL 由 2 降為 1（即共用函式內）。分支 `refactor/query-watch-pages`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 22 個完成項目（22/100，未達上限）。
- [x] 後端搜尋語意索引上限可設定：`search.ts` 的 `MAX_SEMANTIC_PDFS = 20`（STATUS_REPORT §4.4）為硬編，教材知識庫成長後需要更大或可調。評估改為可由系統設定調整並補測試。（第一六六輪，2026-06-27 完成）
  - 修改說明（2026-06-27）：改為每帳號可調設定 `semanticSearchMaxPdfs`（預設 20、範圍 1–200），沿用既有 per-account `settings.env` 機制（同 `monthlyBudgetUsd` 模式）。`aiSettings.ts` 新增常數 + `clampSemanticSearchMaxPdfs`（取整 + 夾範圍 + 非有限值回退預設）+ interface 欄位 + base 預設 + override 解析（`SEMANTIC_SEARCH_MAX_PDFS`）+ env pair；`admin.ts` GET 回傳 `semantic_search_max_pdfs`、PATCH 解析 clamp；`shared.ts` schema 加 `z.number().int().min(1).max(200).optional()`；`search.ts` 改用 `getRuntimeAiSettings().semanticSearchMaxPdfs`（request 範圍帳號情境、讀取時再夾一次防呆）。前端 `system.ts` 兩 interface、`SettingsPage` 數字輸入欄位（留空維持預設）、zh-TW/en 三個 i18n 鍵。新增 `semantic-search-max-pdfs.test.ts` 4 測試（clamp 行為、GET 預設 20、PATCH 持久化到 settings.env + 讀回、超範圍 schema 擋 400）。前後端 `tsc --noEmit` 通過；新測試 4/4、search/admin/i18n 相關回歸通過。分支 `feat/configurable-semantic-search-limit`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 45 個完成項目（45/100，未達上限）。
- [x] 抽出學生平均分計算純函式：`report.ts` 的 `computeStudentRecords` 內聯 `scores.reduce((a,b)=>a+b,0)/scores.length`（平均分），與其他平均邏輯重複，抽成可測純函式（含空陣列回 null）。
  - 修改說明（2026-06-27）：於 `reportMetrics.ts` 新增 `average(values): number | null`（空陣列回 null），`report.ts` 的 `computeStudentRecords` 學生平均分改用之（行為等價）。`report-metrics.test.ts` 補 1 組測試（平均/單值/空陣列回 null/小數）。backend `tsc --noEmit` 通過；新測試 5/5 + 既有 `report-students`/`student-report` 共 15/15 回歸通過。分支 `refactor/report-average-helper`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 21 個完成項目（21/100，未達上限）。

## 修正既有失敗測試（第一三七輪，2026-06-27）

- [x] 修正 `status-machine.test.ts` 的 PROGRESS_STEPS 鏡像 drift（上輪跑測試時發現的既有失敗）：測試期望的 `PROGRESS_STEPS` 只有 7 個，但 `statusMachine.ts` 已新增 3 個 YouTube 相關步驟（`downloading_captions`／`downloading_audio`／`transcribing_audio`，於 `youtubeCaptions.ts`／`pipeline.ts` 實際使用、前端 `types.ts` 亦已鏡像），導致 `deepEqual` 失敗。確認 source 正確、test 過時，更新測試期望陣列（依 backend 陣列順序）並補 `isProgressStep('transcribing_audio')` 斷言。後端 `tsc --noEmit` 通過、`status-machine.test.ts` 5/5 通過（以 `scripts/run-tests.sh` 執行）。分支 `fix/progress-steps-test-mirror`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 17 個完成項目（17/100，未達上限）。

## 依 STATUS_REPORT 新增可執行項目（第一三五輪，2026-06-27）

使用者提示產生新項目時應參考 `docs/STATUS_REPORT_2026_06_27.md`（該檔此前因檔名問題不存在、現已補上）。依其 §4.2／§7.2／§9 的優先建議，新增以下項目（P0 bug 列首，已初步以 grep 驗證）：

- [x] **（P0 bug）修正品質檢查／匯出漏頁**：`quality-check.ts`、`image-quality.ts`、`script-quality.ts`、`h5p.ts` 皆以 `pages WHERE status = 'ready'` 取頁，但主 pipeline 完成後**頁面層級**停在 `audio_ready`（[`pipeline.ts:1260`]）、`pipeline.ts:1299` 只把 **pdfs**.status 設為 `'ready'`，頁面從不設 `'ready'`（grep 全 backend 確認頁面無 `status:'ready'` 賦值）。結果這些功能對正常生成的簡報可能回傳空頁清單。修正方向：改以「完成狀態集合（`audio_ready`／`ready`）」過濾，並先寫一個重現測試再修，補後端測試涵蓋 audio_ready 頁面被納入。屬後端、需測試、跨 4 路由，建議單獨一輪謹慎處理。
  - 修改說明（2026-06-27）：根因確認——`'ready'` **根本不是合法 page 狀態**（`statusMachine.ts` 的 `PAGE_STATUSES` 無 `ready`，終態為 `audio_ready`；`'ready'` 僅為 PDF 狀態），故 4 路由的 `WHERE status = 'ready'` 對 `pages` 永遠匹配 0 列。將 4 路由的頁面查詢一律改為 `status = 'audio_ready'` 並加註解說明。修正既有 3 個測試（image-quality/script-quality/h5p）的 fixture——原本用**不存在的** `'ready'` page 狀態（所以測試過但 production 壞），改為 `'audio_ready'`，使其反映真實狀態並成為回歸測試（pdfs INSERT 的 `'ready'` 為正確 PDF 狀態，維持不動）。為原本無測試的 quality-check 新增 `quality-check.test.ts`（4 子測試：audio_ready 頁面被檢查〔回歸〕、非完成頁〔rendered〕不檢查、404、403）。backend `tsc --noEmit` 通過；4 個路由測試以 Node 22（`.nvmrc`）+ `--test-force-exit` 執行，子測試全通過（quality-check 4/4、image-quality 4/4、script-quality 5/5、h5p 4/4）。分支 `fix/quality-export-page-status`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 16 個完成項目（16/100，未達上限）。
- [x] **（P0）課後報告補強**：依 §7.1，`registerReportRoutes()`／`PostClassReportPanel` 補上頁面困難度（完成率低／提問多／投票分歧高）、題目答錯率與 CSV 下載入口。可分拆為純函式（前端彙總）+ 後端聚合兩個子項。
  - 進度（第一六九輪，2026-06-27）：**後端聚合子項「頁面困難度」已完成**（見下方「課後報告頁面困難度後端聚合」section，計數第 48 項）——`reportMetrics.ts` 新增純函式 `pageDifficultyScore`，`report/pages.csv` 新增 `question_count`／`difficulty_score` 欄位。
  - 進度（第一七二輪，2026-06-27）：**「題目答錯率彙整」後端聚合已收斂為可測純函式**（見下方「課後報告最難題目排序抽出純函式」section，計數第 51 項）——`reportMetrics.ts` 新增 `selectHardestQuestions`，`report/summary` 的最難前 5 題排序＋答錯率改用之。
  - 完成（2026-07-11）：**盤點發現既有 `PostClassReportPanel` 其實已有題目答錯率排行／投票分歧排行／完成率排行三榜單與五個 CSV 下載入口**（`questions.csv`／`pages.csv`／`students.csv`／`quiz-results.csv`／`poll-results.csv`），並非從零開始。真正缺口有二：(1) 綜合完成率＋投票分歧＋提問數的「頁面困難度」單一分數（`pageDifficultyScore`）雖已在 `pages.csv` 匯出多時，但從未透過 `report/summary` JSON 曝露、面板裡完全沒有呈現任何排行；(2) **意外發現一個既有 bug**——前端型別／`getMostDivergentPollPages` 選擇器早就在讀 `polls.most_divergent_pages`，但檢查後端 `report/summary` route 發現**這個欄位從來沒有任何路由寫入過**，導致「投票分歧最高頁面」這個排行區塊上線以來一直是空的（`Array.isArray(undefined)` 為 false，選擇器永遠回空陣列，無 fallback）。本輪一併修正：後端新增 `queryPagePollAggregates`（每頁票數合計/最大值/最新一次投票題目文字）與 `computePageDifficulties`（整合進 `pageDifficultyScore`，**與 `pages.csv` 共用同一份查詢**，取代原本內嵌重複邏輯，避免兩處日後再度分岔）；`reportMetrics.ts` 新增純函式 `selectMostDivergentPages`／`selectHardestPages`；`report/summary` 回應新增 `polls.most_divergent_pages`（修好那個死欄位）與 `page_difficulty.pages`（新的困難度排行）。前端：`PdfReportPageDifficultySummary` 型別、`getHardestPages` 選擇器、`PostClassReportPanel` 新增「頁面困難度排行」區塊（完成率＋分歧＋提問數併陳）並納入複製/下載 Markdown 匯出。驗證：後端新測 `report-metrics` +5（`selectMostDivergentPages`／`selectHardestPages` 排序/併列/排除規則）、`report-summary` 整合測試新增斷言（真實 DB 資料驗證分歧修好＋困難度排序正確）、既有 `report-pages-csv`／`report-question-stats` 回歸；前端 `reportSummary.test.ts` +2；前後端 `tsc`、前端測試、`vite build` 皆通過（完整後端套件另跑 1442 項僅 2 個既有已知 pre-existing 失敗，與本次改動無關）。分支 `feat/post-class-report-difficulty-ranking`，已 merge 回 master。
- [x] **（P1）生成前成本估算 modal 串接**：已有 `lib/costEstimate.ts` helper 與 `PromptModal` 估算，依 §7.5 確認是否已於所有來源（PDF／文字／YouTube）生成前顯示，補齊缺口並加測試。（與上方 §7.5「生成前成本估算覆蓋確認」為同一工作，已於第一六八輪一併完成；不重複計數。詳見該項與工作記錄。）
- [x] **（P1）教材知識庫：搜尋結果加入動作**（2026-07-11）：依 `docs/STATUS_REPORT_2026_06_27.md` §7.4／§8.1。盤點發現「加入新簡報」半句其實早於此待辦被寫下就已完成（`GlobalSearchBox.handleCreateFromPages` ＋ `POST /api/pdfs/from-pages`，提交 `69018bc6`），此條目只是未同步更新；真正缺口是「收藏頁」——全庫沒有任何 bookmark／collection 資料表或跨簡報收藏清單，僅播放頁內有 per-deck 的 `toggleBookmark`（`makeslide.bookmarks.<pdfId>` localStorage），首頁搜尋結果完全沒接上。採最小可行方案：不新建跨簡報收藏清單頁面（那需要另外的產品範疇決策），而是讓 `GlobalSearchBox` 選取模式新增「加入書籤（{n} 頁）」批次動作，直接寫入各筆結果所屬 `pdf_id` 對應的既有 `makeslide.bookmarks.<pdfId>` key（依 pdf_id 分組、每個 deck 各讀寫一次），如此稍後在該簡報播放頁即可看到書籤標記（沿用既有 `PlayPageSidebar`／`PlayPageSlidePanel` 顯示邏輯，無需改動）。此為**冪等新增**（不像播放頁內 `toggleBookmark` 是切換式），符合批次「加入」動作的語意。純前端改動，複用既有已測純函式 `readNumberArrayFromStorage`。i18n 2 鍵。驗證：前端 `tsc`、前端測試 818/818（含 i18n parity）、`vite build` 通過。分支 `feat/search-add-to-bookmarks`，已 merge 回 master。
- [x] **（P1）AI 導師自學模式入口正式化**（2026-07-11）：依 `docs/STATUS_REPORT_2026_06_27.md` §7.3。盤點發現字面上兩個子項「測驗後個人化複習清單」「答錯題自動推薦回看頁面」其實早於此待辦被寫下就已完成（提交 `0ee87935`：教師公布答案時自動把答錯且有頁碼的題目寫入 `reviewList`；`QuizBuilderPage` 複習清單區塊本就有 `?page=N` 連結）——此條目只是未同步勾掉。**盤點過程意外發現一個影響面更廣的既有 bug**：`PlayPage.tsx` 從未讀取過 `?page=` 這個 query string（`currentIdx` 恆以 0 初始化，只由 localStorage 播放進度回復），導致全站至少 5 處既有的 `?page=N` 深連結（測驗答錯回看、`QualityCheckPanel` 跳頁連結、`GlobalSearchBox` 開新分頁、`PlayPageSidebar` 觀看紀錄跳頁）全部靜默失效、一律停在第 1 頁。修正：既有的「一次性播放進度回復」effect 新增先檢查 `?page=`（複用既有已測純函式 `parseGotoPage`），若有則優先套用並略過 localStorage 回復（顯式深連結代表明確目的地，應蓋過「續播上次進度」）。另外把複習清單真正接上 AI 導師分頁（§7.3「自學入口」字面上唯一真正缺的部分）：新增 `OPEN_AI_TUTOR_EVENT`（比照既有 `OPEN_QUALITY_PANEL_EVENT` 的跨元件訊號模式），複習清單項目新增「問 AI 導師」鈕，一鍵跳頁＋把該題題目文字預填進 `usePageAsk` 輸入框＋切到側欄 AI 助手分頁的導師子分頁，把「跳頁後還要自己找 AI 分頁」的兩步操作收斂成一步。i18n 1 鍵。驗證：前端 `tsc`、前端測試 818/818（含 i18n parity）、`vite build` 通過。分支 `fix/playpage-page-query-param`，已 merge 回 master。

## 新增可執行項目（第一三四輪，2026-06-27）

第一二九輪新增的 4 個可執行項目已全部完成（計數 9–13），TODO 僅剩 2 個待使用者決定項目。依 LOOP.md 第 2 條再次分析前端程式，新增以下小顆粒、可單輪完成、可加測試、低風險項目（並參考 `docs/FUTURE_ROADMAP.md` 的「教學閉環」方向，惟其主要功能多需後端與產品判斷，故此批先聚焦純前端可測收斂）：

- [x] 模板字串內插（`{key}` 取代）收斂為共用純函式（去重 / 可測性）：`ImportTextPage`(`formatTemplate`)、`AddPagesFromPromptModal`、`PlayPageSidebar`、`SystemDataPage`、`QuizBuilderPage`、`PlayPageFullscreen` 六處各自內嵌 `Object.entries(values).reduce((acc,[k,v]) => acc.replaceAll('{k}', String(v)), template)`（或等價 `for...of`）的內插邏輯，重複且無測試。抽成共用純函式並補測試。純前端、不動後端、不需新 i18n。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/interpolateTemplate.ts`（`interpolateTemplate(template, values)`：以 `replaceAll` 取代所有 `{key}`、值以 `String()` 轉換、無對應 key 的佔位符原樣保留）。六處收斂：`ImportTextPage`／`AddPagesFromPromptModal` 以 `import { interpolateTemplate as formatTemplate/formatMessage }` 取代本地函式（呼叫點不變）；`PlayPageSidebar`／`SystemDataPage`／`QuizBuilderPage`／`PlayPageFullscreen` 的 `formatMessage` 改為 `interpolateTemplate(t(key), values)` 薄包裝（保留各自 `useCallback`/簽章）。新增 `interpolateTemplate.test.ts` 6 組測試。前端 `tsc --noEmit` 通過、測試 6/6 通過、全專案已無殘留內聯內插寫法。分支 `refactor/interpolate-template`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 14 個完成項目（14/100，未達上限）。
- [x] 抽出音訊時長加總純函式：`PlayPageSlidePanel`(`futurePages.reduce(...audio_duration_seconds??0)`)、`play/formatters.ts` 等多處重複「累加各頁 `audio_duration_seconds ?? 0`」。抽成 `sumAudioDurationSeconds(pages)` 純函式並補測試。純前端。
  - 修改說明（2026-06-27）：盤點後實際只剩 `PlayPageSlidePanel` 一處用到「未來頁音訊加總」，且它與目前頁剩餘、邊界（`duration>0` 守衛、`total>0?null`）合成一段未測的 `useMemo`。比起只抽加總，改抽出整段「剩餘播放秒數」計算更有價值：新增 `frontend/src/lib/remainingTime.ts` 的 `computeRemainingSeconds(pages, currentIdx, currentTime, duration)`（pages 為 null 回 null、目前頁剩餘 = `duration>0 ? max(0, duration-currentTime) : 0`、加上之後各頁 `audio_duration_seconds ?? 0`、總和 0 回 null），`PlayPageSlidePanel` 的 `useMemo` 改委派之（行為等價）。新增 `remainingTime.test.ts` 7 組測試（null、目前頁+後續加總、只計後續頁、duration<=0、currentTime 超界夾 0、缺值以 0 計、總和 0 回 null）。前端 `tsc --noEmit` 通過、7/7 通過。分支 `refactor/remaining-seconds`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 19 個完成項目（19/100，未達上限）。
- [x] 比例條百分比收斂為共用純函式：`HomePage` 用量比例條 `max > 0 ? Math.round((value / max) * 100) : 0` 與其他比例顯示重複。抽成 `ratioPercent(value, max)`（除以 0 回 0、clamp 0–100）純函式並補測試。純前端。
  - 修改說明（2026-06-27）：發現既有 `lib/progressPercent.ts` 的 `progressPercent(current, total)` 已正是此「比例→百分比（`total<=0`/非有限值回 0、clamp 0–100）」函式且有完整測試，故**重用之而非新增 `ratioPercent`**（避免重複工具）。收斂 2 處內聯：`HomePage` 用量比例條 `max > 0 ? Math.round((value/max)*100) : 0` → `progressPercent(value, max)`（行為等價）；`SettingsPage` 嵌入索引進度條 `Math.round((indexed_pages/total_pages)*100)` + `Math.min(pct,100)` → `progressPercent(indexed_pages, total_pages)`，順帶修掉 `total_pages` 為 0 時會渲染 `NaN%` 的潛在 bug（progressPercent 回 0）。前端 `tsc --noEmit` 通過、`progressPercent` 既有 4 測試續通過、pages/components 已無殘留通用比例百分比內聯寫法。分支 `refactor/reuse-progress-percent`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 15 個完成項目（15/100，未達上限）。
- [x] 抽出測驗計分加總純函式：`QuizBuilderPage` 多處 `reduce` 計算總分／滿分／平均分（含 `roundToTwoDecimals`），邏輯分散且無獨立測試。抽成可測純函式。純前端。
  - 修改說明（2026-06-27）：於既有 `lib/quizScoring.ts` 新增 `calcAttemptScore(questions, answersById)`（以 `normalizeQuestionScores` + `calcQuestionScore` 累加單次作答總分，回傳未四捨五入原始值）與 `maxAttemptScore(questions)`（normalized 分數加總＝滿分）。收斂 `QuizBuilderPage` 兩處重複的「`normalizeQuestionScores` + `reduce(calcQuestionScore)`」計分內聯（提交作答、同步顯示分數/滿分），呼叫端仍各自 `roundToTwoDecimals`；其餘 per-question 用途（答錯偵測等）不動。`quizScoring.test.ts` 新增 3 組測試（maxAttemptScore、calcAttemptScore 依 id 加總含缺答、回傳未四捨五入原始值），共 11/11 通過。前端 `tsc --noEmit` 通過（以 `scripts/run-tests.sh` 執行測試）。分支 `refactor/quiz-attempt-score`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 18 個完成項目（18/100，未達上限）。
- [ ] 報告面板個人層級延伸（方向，需使用者裁示）：依 `docs/FUTURE_ROADMAP.md` 2.1，目前課後報告為班級層級，roadmap 建議延伸到個人層級報表（每位學生答題完成率、提問次數、投票參與率）。涉後端聚合與隱私呈現，屬較大項目，列為待使用者決定方向。

## 新增可執行項目（第一二九輪，2026-06-27）

依 LOOP.md 第 2 條（剩餘兩項皆待使用者決定、不宜自動逕行），分析前端程式後新增以下小顆粒、可單輪完成、可加測試、低風險項目：

- [x] 逐字稿每頁字數上限正規化收斂為共用純函式（去重 / 可測性）：`PlayPageSidebar`、`RegenAllDialog`、`TtsDialog` 三處各自內嵌 `Math.max(80, Math.min(2000, Math.round(x)))`，magic number 80/2000 散落三檔、易漂移且無測試。抽成共用常數與純函式並補測試。純前端、不動後端、不需新 i18n。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/scriptMaxChars.ts`（`SCRIPT_MAX_CHARS_MIN=80`、`SCRIPT_MAX_CHARS_MAX=2000`、`normalizeScriptMaxChars(value)` = `clamp(Math.round(value), MIN, MAX)`，沿用既有 `clamp` helper，行為與原內聯完全一致：`NaN` 照樣傳遞，呼叫端維持各自的 `Number.isFinite` 防呆）。三處呼叫點改用此函式。新增 `scriptMaxChars.test.ts` 5 組測試（範圍內含上下界、超界拉回、四捨五入、與舊內聯輸出一致、NaN 傳遞）。前端 `tsc --noEmit` 通過、測試 5/5 通過、全專案已無殘留內聯寫法。分支 `feat/normalize-script-max-chars`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 9 個完成項目（9/100，未達上限）。
- [x] 逐字稿字數上限範圍說明 i18n：三處輸入框（TtsDialog / RegenAllDialog / PlayPageSidebar regen）未向使用者標示 80–2000 的允許範圍，輸入超界會被靜默正規化。可加上以 `SCRIPT_MAX_CHARS_MIN/MAX` 組出的 helper 文字與 `min/max` HTML 屬性，並補 i18n 鍵。
  - 修改說明（2026-06-27）：新增共用 i18n 鍵 `play.scriptMaxCharsRange`（zh-TW「允許範圍 {min}–{max} 字」／en「Allowed range: {min}–{max}」，內插 `SCRIPT_MAX_CHARS_MIN/MAX`）。`TtsDialog` 與 `RegenAllDialog`（即 PlayPageSidebar 開啟的批次重生輸入）的字數上限 `<input>` 下方新增範圍提示，並把原本硬編的 `min={80} max={2000}` HTML 屬性改用 `SCRIPT_MAX_CHARS_MIN/MAX` 常數，與正規化邏輯共用同一來源。前端 `tsc --noEmit` 通過、i18n parity + nonempty 等 27 測試全通過（新鍵兩語系 placeholder 集合一致）。分支 `feat/script-max-chars-range-hint`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 13 個完成項目（13/100，未達上限）。
- [x] 投影片縮放比例（slideImageScale）邊界收斂：`PlayPageHeader` 兩處 `Math.max(0.65, ...)`／`Math.min(1.35, ...)` 與 0.1 步進散落且 magic number 重複。抽成共用常數與 `stepSlideScale(scale, delta)` 純函式並補測試。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/slideImageScale.ts`（`SLIDE_IMAGE_SCALE_MIN=0.65`、`MAX=1.35`、`STEP=0.1`、`stepSlideImageScale(scale, delta)`：先 `toFixed(2)` 消浮點誤差再以共用 `clamp` 夾範圍，與原寫法行為一致）。`PlayPageHeader` 放大／縮小按鈕 onClick 改用 `stepSlideImageScale(scale, ±STEP)`，兩處 disabled 判斷改用 `MIN`/`MAX` 常數，header 內已無 magic number。新增 `slideImageScale.test.ts` 4 組測試（步進消浮點誤差、不低於下限、不高於上限、與舊內聯一致）。前端 `tsc --noEmit` 通過、測試 4/4 通過。分支 `feat/slide-scale-helper`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 12 個完成項目（12/100，未達上限）。
- [x] 抽出首頁音訊總時長彙總純函式：`HomePage` 內聯 `Math.round(items.reduce(...total_audio_duration_seconds...) / 60)` 計算總分鐘數，無測試且與單卡片 `/60` 換算重複。抽成可測純函式。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/homeStats.ts`（`summarizeHomeStats(items)` 回傳 `{totalPdfs, totalPages, totalPlays, totalAudioMin}`，單次遍歷取代原本 3 次 reduce、音訊總秒數 `/60` 後四捨五入，各欄位缺值以 0 計入與原 `?? 0` 一致）；輸入採 `Pick<PdfListItem, …>` 結構型別降低耦合。`HomePage` 的 `homeStats` useMemo 改為 `summarizeHomeStats(items)`（行為等價）。新增 `homeStats.test.ts` 4 組測試（空清單、正常彙總含四捨五入、缺值以 0 計入、與舊 reduce 寫法一致）。前端 `tsc --noEmit` 通過、測試 4/4 通過。分支 `feat/home-stats-helper`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 11 個完成項目（11/100，未達上限）。
- [x] 抽出上傳進度百分比計算純函式：`UploadButton`、`ImportTextPage`、`HomePage`(zip)、`AddPagesFromPromptModal` 多處重複 `Math.round((loaded/total)*100)`（且 total 為 0 時行為不一）。收斂為帶除以 0 防呆的共用純函式並補測試。
  - 修改說明（2026-06-27）：新增 `frontend/src/lib/uploadProgress.ts`（`uploadProgressPercent(loaded, total)`：`total <= 0`／`NaN` 回 0 避免除以 0 產生 `NaN`/`Infinity`，其餘四捨五入後以既有 `clamp` 夾在 [0,100]）。收斂 5 處內聯（`UploadButton`、`ImportTextPage` 2 處、`HomePage` zip 匯入、`AddPagesFromPromptModal`），各呼叫端保留原本的外層 fallback 語意（位元組進度點維持 `if (total > 0)` 略過更新、`AddPagesFromPromptModal` 維持 `null` 顯示）。新增 `uploadProgress.test.ts` 4 組測試（一般換算、分母無效回 0、超界夾 100、與舊內聯一致）。前端 `tsc --noEmit` 通過、測試 4/4 通過、無殘留上傳進度內聯寫法。`HomePage` 第 1441 行的音訊用量比例條語意不同（非上傳進度），未納入。分支 `feat/upload-progress-percent`，已 merge 回 master。BLOG.md 新增對應 section。
  - 計數：自上次「---- 計數重設 ----」(2026-06-27) 起算，本項為第 10 個完成項目（10/100，未達上限）。

## 頁面備註支援多層縮排的條列（使用者回報，2026-09-08）★ 使用者回報，不計入計數

使用者回報：目前頁面備註不支援多層級的縮排。

- [x] **原因**：備註、留言、提問與頁面元素共用的輕量 Markdown 渲染器（[MarkdownMath.tsx](frontend/src/components/MarkdownMath.tsx)）解析條列時把行首空白整個丟掉，所有項目都壓成同一層。
- [x] **修法**：條列改成依縮排建樹——比上一個項目縮得深（2 或 4 個空格、Tab 都算）就是它的子清單，退回縮排就回到對應的那一層，退到兩層之間（例如 4 格退到 2 格）歸到剛離開的較深層；有序與無序可以互相巢狀，同一層換種類就在同一個父項底下另起一個清單（最外層換種類仍像以前一樣另起區塊）。子清單沿用既有的 `pl-5` 縮排與圓點／數字樣式。伺服器端的雙胞胎 [markdownMathHtml.ts](backend/src/services/markdownMathHtml.ts)（頁面元素合成用）套同一套演算法，純文字投影本來就保留行首空白不用改。
- [x] 測試：前端新增 [MarkdownMath.lists.test.ts](frontend/src/components/MarkdownMath.lists.test.ts) 4 項（三層巢狀與退層、四格／Tab／中間縮排、有序無序互巢、行內語法與平清單不變）；後端 `page-elements.test.ts` 新增 1 項（同樣的巢狀輸出＋純文字投影保留縮排），該檔 15/15。前端 `tsc`＋`vite build`、後端 `tsc` 通過。分支 `feat/markdown-nested-lists`，已 merge 回 master 並同步 `worktree/demo16`（重建其前端）。
- 環境備註：本機預設 Node 是 v26，`better-sqlite3` 卻是用 Node 22 編譯的，後端測試要以 `PATH=~/.nvm/versions/node/v22.12.0/bin:$PATH` 執行才載得起來。

## 全螢幕畫筆在最上層、備註與留言也能標注（使用者要求＋截圖，2026-09-14）★ 使用者要求，不計入計數

使用者在全螢幕開著「第 6 頁留言」（AI 導師的回答）時要求「請讓畫筆在最上層」，接著補充「讓頁面說明也可以標注」。

- [x] **原因**：全螢幕的 `DrawingCanvas` 是 `SlideRenderer` 的 child、住在 GSAP 的 stage 裡；stage 有 `will-change: transform`、自成 stacking context，畫布在裡面設再大的 z-index 也壓不過外層 z-40 的留言／備註／提問／投票面板，筆跡全被面板蓋住。
- [x] **修法**：新增 [ImageAlignedLayer.tsx](frontend/src/components/slide/ImageAlignedLayer.tsx)——放在全螢幕容器層、每一幀量 `<img>` 的 bounding box 貼齊（縮放動畫時 box 跟著 transform 走，筆跡仍對得上投影片；亞像素抖動不重繪）。非分割版面的畫布搬到這一層、z-[45]：面板維持 z-40 在畫筆之下，所以筆跡能畫在備註、留言與 AI 回答上；頂端徽章列、畫筆工具列、提問徽章、暫停指示抬到 z-[46]，畫筆開著時仍按得到；接管整個畫面的對話框（z-[120] 以上）不受影響。React／notebook 頁沒有 `<img>`，`SlideRenderer` 新增 `wrapperRef`（四種頁面型別都掛在最外框）作為對齊的備援。分割／編輯／動畫版面的畫布不動。取捨：畫筆工具選著時，面板本身（捲動、關閉鈕）會被畫布擋住，切回游標工具即可操作。
- [x] 測試：[imageAlignedLayer.test.ts](frontend/src/components/slide/imageAlignedLayer.test.ts) 2 項（相對座標含 letterbox 與縮放、抖動門檻）、[fullscreenPenLayer.test.ts](frontend/src/pages/play/fullscreenPenLayer.test.ts) 3 項守門（畫布在圖層裡而不在 stage、面板 z < 畫筆 < UI 按鈕 < 對話框、`wrapperRef` 四處都掛）；相關套件 32/32、前端 `tsc`＋`vite build` 通過。分支 `fix/fullscreen-pen-above-panels`，已 merge 回 master 並同步 `worktree/demo16`（重建其前端）。未做實機驗證。

## 合併 origin/master（2026-09-14）

使用者把 origin/master（pptx 分步匯入、MCP OAuth、旁白預算等 126 個 commit）merge 進本地 master 時卡在兩個衝突，由本輪接手解決並提交（`51f39f89`）：
- TODO.md：兩邊各自新增的段落與工作記錄列全部保留。
- 全螢幕步驟徽章：origin 改用同時涵蓋動畫規格與 pptx 分步的 `slideStepBadgePosition`，本地則有「第一個效果不在第 0 秒或第一句開頭時空白頁算第一步」的規則。合併結果是 helper 多收 `firstSentenceStart`，全螢幕與側欄徽章都傳 `sentenceTimeline[0]?.start`，與方向鍵同一套算法（兩邊的守門測試都改成新的呼叫形狀）。
- 兩條在 origin/master 上本來就會失敗的原始碼守門（逐字稿分頁條件多了分步分支、context 解構順序）順手修正。前端全套 1219/1219、後端 `tsc`、前端 `vite build` 通過；後端測試沒有全跑。
- **demo16 已同步**（使用者確認後，2026-09-14）：fast-forward 到 master、重建前端；新相依 `jszip` 已在 root `node_modules` 提升安裝，不需重跑 `npm install`；後端 tsx watch 自動重載後 API 與首頁都正常回應。

## 測驗題目支援 Markdown 與公式（使用者要求，2026-09-15）★ 使用者要求，不計入計數

使用者要求：測驗的題目允許使用 Markdown 以方便顯示公式。

- [x] **顯示**：題目、選項與解析原本都是純字串。所有顯示題目的地方——作答畫面、答錯複習清單、作答紀錄展開、測驗預覽（[QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx)）、課後報告的題目統計與逐題紀錄（[PostClassReportPanel.tsx](frontend/src/pages/play/PostClassReportPanel.tsx)）、AI 導師測驗（[TutorQuizDialog.tsx](frontend/src/pages/play/TutorQuizDialog.tsx)）——改走與備註、留言共用的 `MarkdownMath`（行內 `$…$`／`\(…\)`、區塊 `$$…$$`／`\[…\]`，加上粗體、條列、表格等）。作答畫面的「第 N 題（x 分）：題目」原本把題目塞進翻譯字串，會把標記壓平，改成標題只留題號與分數、題目另起一塊；解析同樣拆成標籤＋渲染（新增 `quiz.explanationLabel`）。
- [x] **編輯器**：維持文字框，下方加一行語法提示（`quiz.markdownHint`），題目含 Markdown 或公式時才顯示即時預覽（純函式 [quizMarkdown.ts](frontend/src/lib/quizMarkdown.ts) `hasMarkdownOrMath`，單獨的 `$5` 不算公式），免得每一題都多一份自己的複本。選項與解析欄不加預覽，作答預覽區就看得到。
- [x] 測試：[quizMarkdown.test.ts](frontend/src/lib/quizMarkdown.test.ts) 2 項（偵測規則；守門：五處題目、三處選項、三處解析都走 `MarkdownMath`、標題不再內嵌題目、編輯器有提示與條件式預覽、報告與導師測驗同樣處理）；i18n 測試通過；前端 `tsc`＋`vite build` 通過。分支 `feat/quiz-markdown-questions`，已 merge 回 master 並同步 `worktree/demo16`（重建其前端）。未做實機視覺驗證。
- 未做：「複製題目」的純文字輸出（`quizQuestionsText.ts`）仍原樣輸出 Markdown 原始碼；AI 出題的提示詞沒有特別要求用 `$…$` 寫公式。

## 測驗離開後 10 秒內返回不算失敗，離開畫面顯示倒數與次數（使用者要求，2026-09-15）★ 使用者要求，不計入計數

使用者要求：偵測到考生離開測驗，但在 10 秒內回到測驗，不算一次失敗；在警告畫面中顯示秒數／次數。

- [x] **查證**：10 秒寬限（`RETURN_GRACE_MS`、`shouldCountAfterReturn`，離開時開背景計時器、返回時以時間差補判）已在 origin/master 合併進來的版本裡，但離開期間畫面上什麼都沒有——退出全螢幕還看得到頁面的學生只看到一切正常的作答畫面，10 秒後才突然跳出「最後一次警告」；返回按鈕也只在計入違規後才出現。
- [x] **修法**（[QuizProctorGate.tsx](frontend/src/components/QuizProctorGate.tsx)）：離開當下就蓋一層倒數畫面——大字秒數（純函式 `remainingGraceSeconds`，用離開時間差重算而非遞減，分頁被節流也不跑偏）、「倒數結束前返回就不記為離開」、「已記離開 {count} 次（上限 {max} 次）」與返回全螢幕按鈕；按鈕同時呼叫 `handleReturn`，在拒絕全螢幕的行動瀏覽器上一樣能結束離開狀態。10 秒內回來（按鈕、重新進入全螢幕、切回分頁）倒數消失、不計次；達到 10 秒才計入並換成原本的警告畫面，警告也加上次數行。違規次數改為同時放進 state 供顯示。規則說明檔 `quiz-rules.md` 補上「10 秒內返回不算違規」。
- [x] 測試：`quizProctor.test.ts` 新增 1 項（倒數秒數進位與下限）；新增 [quizProctorGate.test.ts](frontend/src/components/quizProctorGate.test.ts) 2 項守門（離開即倒數、返回清除且不計、計入後換警告、兩個畫面都顯示次數、按鈕即返回、兩語系字串含佔位）；i18n 測試通過；前端 `tsc`＋`vite build` 通過。分支 `feat/quiz-proctor-away-countdown`，已 merge 回 master 並同步 `worktree/demo16`（重建其前端）。未做實機驗證。

## `PnefnAntiK` 小考一沒有作答記錄（使用者回報，2026-09-15）★ 使用者回報 bug，不計入計數

使用者回報：小考一應該有帳號 `114300698798528798686` 的一筆作答記錄，但完全沒有。

- [x] **查證**（demo16 的 `data/app.db`）：quiz 23 沒有任何 `quiz_attempts`、申論答案或錄影；該帳號（wycc@homescenario.com）2026-09-14 20:20 UTC 登入、20:21 在這份簡報開過 AI 導師測驗，確實在場。後端子程序自 13:43 UTC 起未重啟，排除「重啟弄丟 quiz session id」。決定性線索：該帳號的 `settings.env` 是 `USER_CODE=`（沒有學號），而資料庫 123 筆作答**全部**帶有學號、沒有一筆 code 為 NULL。
- [x] **根因**：前端交卷把學號解析成 `null` 送出（`(await resolveConfiguredUserCode()) || null`），後端 `SubmitQuizAttemptBodySchema` 的 `code` 是 `z.string().trim().max(80).optional()`——zod 的 optional 只接受 undefined，`null` 回 400「Expected string, received null」；前端 `.catch(() => { submittedAttemptRef.current = null })` 把錯誤靜默吞掉，畫面沒有任何提示。所以**沒有設定學號的學生，作答從來不會被記錄**；有學號的學生都正常，才一直沒被發現。這筆作答內容已無法救回（從未寫入）。
- [x] **修法**：後端 schema 改 `.nullish()`（[quizzes.ts](backend/src/routes/pdfs/quizzes.ts)，原本就以 `?.trim() || null` 正規化）；前端（[QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx)）沒有學號時乾脆不送這個欄位，失敗時每 1.5 秒重試 3 次，仍失敗才顯示「作答紀錄上傳失敗，請保持在此頁面…」（`quiz.attemptSubmitFailed`）並讓下一個觸發點（交卷、公布答案、結束測驗）再送。申論照片與錄影上傳走 multipart、`code` 本來就是寬鬆解析，不受影響。
- [x] 測試：後端 `quizzes.test.ts` 新增 1 項（`code: null` 回 201 且存成 NULL），該檔 31/31；前端新增 [quizAttemptSubmit.test.ts](frontend/src/pages/quizAttemptSubmit.test.ts) 守門 1 項（不送 null、有重試、失敗有提示、靜默 catch 已移除）；i18n 測試、前後端 `tsc`、前端 `vite build` 通過。分支 `fix/quiz-attempt-null-code`，已 merge 回 master 並同步 `worktree/demo16`（後端重啟、重建前端）。
- 建議：請該帳號在設定頁填學號後再測一次；或直接用沒有學號的帳號重跑一次小考，確認現在會留下紀錄。

## 問答題沒上傳作答時直接計 0 分（使用者要求，2026-09-15）★ 使用者要求，不計入計數

承上（小考一）：作答紀錄補上後，閱卷面板仍顯示「尚無作答」——查證 `storage/PnefnAntiK/quiz-essay` 目錄根本不存在，代表 q6（問答題，25 分）從未有任何上傳請求走到寫檔那一步；使用者確認「的確是沒有上傳，但這種情況也應該直接打 0 分」。

- [x] **修法**（[quizzes.ts](backend/src/routes/pdfs/quizzes.ts)）：交卷（`POST …/attempts`）時對每一題問答題檢查 `(session_id, client_id, question_id)` 有沒有 `quiz_essay_answers`，沒有就插入一筆佔位紀錄——`file_names '[]'`、`ai_score 0`、`ai_feedback`「未上傳作答，自動計 0 分」、`teacher_score NULL`，以 `ON CONFLICT DO NOTHING` 保證交卷被多個觸發點重送也只有一筆。之後真的上傳會經上傳路由的 `ON CONFLICT DO UPDATE` 取代佔位；重新閱卷本來就略過沒有照片的列；老師仍可在面板改分。閱卷面板（[EssayAnswersPanel.tsx](frontend/src/components/EssayAnswersPanel.tsx)）對 `photo_count === 0` 顯示「未上傳作答（自動計 0 分，可在下方改分）」。
- [x] 測試：`quizzes.test.ts` 新增 1 項（交卷後出現 0 分佔位、重送不重複、真上傳取代），該檔 32/32；前端 i18n 測試、前後端 `tsc`、前端 `vite build` 通過。分支 `feat/quiz-essay-missing-zero`，已 merge 回 master 並同步 `worktree/demo16`（重建前端；tsx watch 這次沒偵測到 `quizzes.ts` 的變更，`touch backend/src/server.ts` 後才重啟——之後同步後端變更要確認子程序的啟動時間）。
- [x] **既有資料**：小考一那筆修正前送出的作答（attempt 137）以同樣規則手動補上 q6 的 0 分佔位，閱卷面板現在看得到。
- 範圍外：從未交卷（連作答紀錄都沒有）的學生仍不會出現在閱卷面板。

## 作答時顯示使用者代碼（使用者要求，2026-09-15）★ 使用者要求，不計入計數

使用者要求：在作答時把使用者代碼也顯示出來方便識別。

- [x] 作答畫面標題下方多一列身分：以與交卷相同的來源（`resolveConfiguredUserCode`：帳號設定的代碼，否則本機快取）解析使用者代碼，顯示「使用者代碼：xxx」徽章；另以 `getAuthStatus` 取登入名稱顯示「作答者：名稱」。沒有設定代碼時徽章改成琥珀色「未設定使用者代碼」並提示到「設定」填寫——閱卷與報表都靠代碼認人，這正是前一輪那筆作答差點認不出來的原因。只在 follower 作答時解析，換角色或離開就清掉。
- [x] 測試：新增 [quizTakerIdentity.test.ts](frontend/src/pages/quizTakerIdentity.test.ts) 守門 1 項（代碼、缺代碼提示、名稱、與交卷同一個代碼來源、兩語系佔位）；i18n 測試通過；前端 `tsc`＋`vite build` 通過。分支 `feat/quiz-taker-identity`，已 merge 回 master 並同步 `worktree/demo16`（重建前端，純前端變更不需重啟後端）。未做實機視覺驗證。

## 老師端「測驗中的學員」顯示使用者代碼而非 Google 名稱（使用者回報，2026-09-15）★ 使用者回報，不計入計數

承上：作答畫面加了代碼後，使用者回報老師端的學員清單「顯示的還是 google 帳號的名稱」。

- [x] **原因**：清單顯示 `code || display_name`，代碼來自同步 session 的 `userCodes`，但那只在簡報擁有者走的 `/sync/join` 帶 `user_code` 時登記；學生走 `share-join` 沒有這個欄位，進度回報也沒帶，所以 follower 的代碼從來沒有機會進到 session，只能退回顯示登入名稱。
- [x] **修法**：`POST /sync/quiz/progress` 多收選填 `user_code`，有值就登記到 `session.userCodes`（[sync.ts](backend/src/routes/pdfs/sync.ts)）；前端（[QuizBuilderPage.tsx](frontend/src/pages/QuizBuilderPage.tsx)）學生自己的四個回報點（去抖動進度、交卷、允許重進後的重設、清除作答）改走 `reportOwnProgress`，每次都以交卷同一個來源解析代碼附上；老師代學生按「允許重進」送的那一筆不附，免得老師瀏覽器的代碼蓋掉學生的。
- [x] 測試：後端 `sync-quiz-progress-persist.test.ts` 新增 1 項（帶代碼登記、之後不帶的回報不覆蓋），4/4；前端守門補 1 項（四處走 helper、master 那筆不帶）；前後端 `tsc`、前端 `vite build` 通過。分支 `fix/quiz-progress-user-code`，已 merge 回 master 並同步 `worktree/demo16`（後端重啟、重建前端）。未做實機驗證。

## 擁有者可指定「共同擁有者」與自己有相同權限（使用者要求，2026-09-17）★ 使用者要求，不計入計數

使用者要求：「目前只有檔案的 owner 才有寫的能力，在檔案設成只讀後，其它人可以有讀的能力。但有時我們會希望特定人有寫的能力，這樣他才能做為 master 執行一些只有 owner 才能做的動作，例如開始測驗等。請設計一個方法讓 owner 可以指定特定使用者可以和 owner 有相同的權限。」

- [x] **原況**：既有的個別授權（ACL）只有「只讀／讀寫」兩級。「讀寫」能改內容，但所有 owner-only 的閘門——取得同步主控（`/sync/join`、`/sync/state`，「開始測驗」就是走這裡）、變更預設權限、建立分享連結、管理 ACL、檢視測驗錄影——一律用 `isPdfOwner()` 只認 `pdfs.owner_sub`，所以被授權讀寫的人仍然當不了 master。
- [x] **設計：ACL 多一級 `owner`（共同擁有者）**，不另建資料表，沿用 `pdf_permissions` 與既有的授權介面。新的 `hasOwnerAccess(request, id, row)`（[permissions.ts](backend/src/routes/pdfs/permissions.ts)）＝真正擁有者（比 sub）或 ACL 裡帶 `owner` 授權的使用者（比 email，不分大小寫）；上述所有 owner-only 閘門改用它。分享連結永遠不會給到 owner 權。
- [x] **刻意保留給原擁有者的只有一件事：刪除整份簡報**（`delete.ts` 仍用 `isPdfOwner`）。使用者說的是「相同的權限」，但共同擁有者是在別人的簡報上行事，把整份簡報連儲存一起銷毀不該是可以被委派的動作；其餘全部一致。若真的希望共同擁有者也能刪，改一行即可。
- [x] **只有使用者可以是共同擁有者，群組不行**（API 對 `group_id` + `owner` 回 400）。群組成員之後會變動，把 owner 權綁在群組上等於把信任交給未來的名單。
- [x] **前端**：`GET /api/pdfs/:id` 對共同擁有者回 `is_owner: true`（所以同步主控、存取權限按鈕、測驗錄影等所有「只有擁有者看得到」的控制項自動打開，不必逐處改）並多回 `is_co_owner` 供標示。存取權限面板的授權下拉多出「共同擁有者」（選群組時不顯示），面板加一段說明它包含哪些權限、以及「你是這份簡報的共同擁有者」提示。被授權的簡報本來就會出現在首頁列表（列表用 ACL 判讀）。
- 測試：[co-owner-permission.test.ts](backend/test/co-owner-permission.test.ts) 8 條——純函式（owner 授權＝edit 內容權；owner 判斷只認 owner 授權、email 不分大小寫、未登入永遠不是）、detail 回 `is_owner`/`is_co_owner`、共同擁有者可取得 master 並推 `quiz_mode`＋`quiz_session_reset` 而 read_write 使用者仍被擋、可改 visibility 與管理 ACL、擁有者可授予與撤銷、群組不可、共同擁有者不能刪簡報。相關既有套件（permissions、pdf-acl-read-gate、sync-join-permission、delete-permission、pdf-access）50/50；前端 i18n 與 deckAccess 26/26；兩邊 tsc 通過。
- 未做：首頁列表卡片的分享數量摘要仍只給原擁有者看（共同擁有者的卡片不顯示）；沒有做「共同擁有者不得撤銷另一位共同擁有者」之類的階層限制——依「相同權限」的要求，共同擁有者可以管理整份名單，包含把自己移除。

## 測驗 AI 出題失敗：提示詞沒點名 `question` 欄位（使用者回報，2026-09-18）★ 使用者回報 bug，不計入計數

使用者問「上一次在測驗中用 AI 產生問題為什麼會失敗」。從 demo16 的 journal 與 `llm-requests.log.jsonl` 查到：9/18 09:25「小考一」用 gpt-5.6-luna 出 5 題多選，模型回的每一題都有 type、options、answer_indices、explanation，**就是沒有題目本文 `question`**，重試一次仍一樣，回 502。

- [x] **根因在提示詞**：[quizzes.ts](backend/src/routes/pdfs/quizzes.ts) 的 quiz-generate system prompt 把每個欄位都描述了，唯獨沒說題幹要放 `question`；模型把那串當成完整規格就整題不寫題幹。修改模式（quiz-edit）同理，只在「選擇題 type 為…」順帶提到 type，模型改題時就省掉了。journal 自 8/16 以來 14 次呼叫有 7 次這樣失敗，gpt-4o-mini 與 gpt-5.6-luna 都會中；單頁的「AI 出一題」因為提示詞給了完整 JSON 範本，從沒出過事。
- [x] **兩段提示詞都改成給完整的每題 JSON 範本**（`QUIZ_QUESTION_TEMPLATE`／`QUIZ_EDIT_QUESTION_TEMPLATE`），明列 type、question、options、answer_indices、explanation（修改模式加 id），並寫明全部必填、改一個欄位也要整題輸出。
- [x] **重試不再原封不動重送**：[openai.ts](backend/src/services/openai.ts) 的 `callChatJSON` 在 JSON 解析／schema 驗證失敗後，第二次嘗試會把模型上一次的輸出當 assistant 回合、再加一則 user 回合引用 zod 的錯誤（例如 `questions.0.question Required`）並要求重新輸出完整 JSON。以前第二次只是把 token 上限調高，模型多半重複同樣的遺漏。引用的長度封頂 8000 字元。這個改法所有走 `callChatJSON` 的路由都受惠；finish_reason=length 的重試維持原樣（那不是格式問題）。
- 測試：[quiz-generate-prompt-fields.test.ts](backend/test/quiz-generate-prompt-fields.test.ts) 3 條（兩段 system prompt 都必須含全部欄位名稱；第一次回應缺 `question` 時第二次請求的最後一則訊息必須點名該欄位並最終 200）、[callChatJSON-validation-feedback.test.ts](backend/test/callChatJSON-validation-feedback.test.ts) 2 條（第一次請求原封不動、第二次多出 assistant＋user 兩則且引用被拒內容與錯誤；超長輸出會被截斷）。所有使用 OpenAI mock 的 38 個測試檔 345/346，唯一失敗的 `page-chat-concurrency` 在未修改的 master 上也同樣失敗，與本次無關。
- 未做：沒有改用 `response_format: json_schema`（並非所有相容閘道都支援）；Gemini 路徑（`callGeminiJson`）有自己的重試，沒有加同樣的回饋。`page-chat-concurrency` 的既有失敗另案處理。

## 所有 LLM 預設（OpenAI／OpenRouter）也改成 gpt-5.6-luna，並更新既有帳號檔（使用者要求，2026-09-18）★ 使用者要求，不計入計數

使用者接著要求「把所有使用 gpt-4o-mini 都改成 gpt-5.6-luna」。

- [x] **程式預設**：[config.ts](backend/src/config.ts) 的 `OPENAI_LLM_MODEL` → `gpt-5.6-luna`、`OPENROUTER_LLM_MODEL` → `openai/gpt-5.6-luna`；[SettingsPage.tsx](frontend/src/pages/SettingsPage.tsx) 的兩個初始 state 與 OpenRouter 載入退值、[PromptModal.tsx](frontend/src/components/PromptModal.tsx) 的初始 state、`accounts.example/test/settings.env`。守門測試改名為 [default-llm-models.test.ts](backend/test/default-llm-models.test.ts)，三個預設各一條（環境變數有覆寫時跳過）。
- [x] **既有資料（依使用者指示批次修改）**：demo16 的 `.env` 與 71 個帳號檔、本機開發環境的 `.env` 與帳號檔，`OPENAI_LLM_MODEL`／`CGU_AIR_LLM_MODEL` 由 `gpt-4o-mini` 改為 `gpt-5.6-luna`，`OPENROUTER_LLM_MODEL` 由 `openai/gpt-4o-mini` 改為 `openai/gpt-5.6-luna`。上一節「待使用者同意」的那 62 個 CGU Air 值也在這一輪一併處理。
- **刻意不改**：`OPENAI_TTS_MODEL=gpt-4o-mini-tts` 是語音模型，沒有 luna 對應；`llmUsage.ts`／`costEstimate.ts` 價目表裡的 `gpt-4o-mini` 是歷史用量計價要用的；註解與測試裡作為範例的 `gpt-4o-mini`（例如參數形狀測試刻意拿舊模型當對照）；docs 與 BLOG 的歷史敘述。
- 未做：`gpt-5.6-luna` 沒有價目，成本估算為 null；OpenRouter 端的 slug 是否真的叫 `openai/gpt-5.6-luna` 沒有實測（本機沒有 OpenRouter key）。

## CGU Air 預設 LLM 改成 gpt-5.6-luna（使用者要求，2026-09-18）★ 使用者要求，不計入計數

- [x] **三處預設值**：[config.ts](backend/src/config.ts) 的 `CGU_AIR_LLM_MODEL` 預設、[SettingsPage.tsx](frontend/src/pages/SettingsPage.tsx) 的初始 state 與載入退值、[PromptModal.tsx](frontend/src/components/PromptModal.tsx) 顯示模型名稱的退值，全部從 `gpt-4o-mini` 改成 `gpt-5.6-luna`。守門測試 [cgu-air-default-model.test.ts](backend/test/cgu-air-default-model.test.ts) 1 條。
- [ ] **demo16 的既有帳號還沒改**：設定頁每次儲存都會把所有欄位（含沒動過的 CGU Air 模型）寫回 `accounts/<sub>/settings.env`，所以 71 個帳號有 62 個檔案裡躺著 `CGU_AIR_LLM_MODEL=gpt-4o-mini`，光改程式預設對他們沒有效果（其中 1 個是真的以 CGU Air 為主要供應商的帳號；另 2 個帳號手動填了 gpt-5.6-luna）。這 62 個值是 UI 自動寫回的舊預設、不是使用者的選擇，但批次改使用者設定檔需要使用者同意，尚未執行。要做的話在 demo16 執行 `sed -i 's/^CGU_AIR_LLM_MODEL=gpt-4o-mini$/CGU_AIR_LLM_MODEL=gpt-5.6-luna/' accounts/*/settings.env` 再 `touch backend/src/server.ts`（清掉每帳號設定快取）。
- 未做：設定頁仍會把預設值寫死進帳號檔，下次改預設又得再做一次資料修正。長期做法是「留空＝沿用系統預設」（像 CGU Air 圖片模型那樣有 placeholder 並允許空值），但那會改變既有欄位語意，留待使用者決定。`gpt-5.6-luna` 沒有在 `MODEL_PRICE_PER_1M_TOKENS` 的價目表裡，成本估算欄會是 null。

## PageUp／PageDown 改成直接翻頁（使用者要求，2026-09-21）★ 使用者要求，不計入計數

使用者要求：將 PgUp/PgDn 的功能改成上一頁／下一頁，目前是和左右鍵相同功能。

- [x] [PlayPage.tsx](frontend/src/pages/PlayPage.tsx) 鍵盤處理把 PageUp/PageDown 從方向鍵的分支獨立出來，一律 `goPrev()`／`goNext()`：不走全螢幕的動畫步驟、不走 pptx 分步頁的步驟、不需要 Shift。方向鍵維持原本行為（全螢幕逐步、分步頁逐段、Shift 直接翻頁）。全螢幕動畫徽章的提示文案改為「PageDown／PageUp 或 Shift+←／→ 直接翻頁」。
- [x] 測試：`pageElementsWiring.test.ts` 的守門改為驗證 PageUp/PageDown 有獨立分支、直接翻頁、沒有步驟判斷與修飾鍵，方向鍵分支不再判斷這兩個鍵；相關套件 44/44、i18n 通過；前端 `tsc`＋`vite build` 通過。分支 `feat/pageup-pagedown-turn-page`，已 merge 回 master 並同步 `worktree/demo16`（重建前端）。未做實機驗證。

## 圖片模型設定：OpenAI／Gemini（Nano Banana 2）／Qwen-Image 2.1（使用者要求，2026-09-22）★ 使用者要求，不計入計數

使用者要求：新增一個 image model 的設定，可以在 openai／gemini／qwen image 2.1 之間做選擇；OpenAI 用 gpt-image-2.5，Gemini 用 Nano Banana 2。

- [x] **設定**（[aiSettings.ts](backend/src/services/aiSettings.ts)）：新增 `IMAGE_PROVIDER`（`''` = 跟著 LLM 供應商走，即原本 `getImageClient` 的規則：OpenAI／CGU Air 自己產圖、Gemini／OpenRouter 退回 OpenAI；`openai`／`gemini`／`qwen` 則固定用該服務）、每帳號的 `OPENAI_IMAGE_MODEL`（空 = 環境變數，預設 `gpt-image-2.5-flare`——2026-09-12 實測過裸的 `gpt-image-2.5` 不存在，只有 flare／sunburst 兩個變體，選單標示為 gpt-image-2.5）、`GEMINI_IMAGE_MODEL`（預設 `gemini-3.1-flash-image` = Nano Banana 2）、`QWEN_API_KEY`／`QWEN_BASE_URL`（預設 DashScope 國際端點 `https://dashscope-intl.aliyuncs.com/api/v1`）／`QWEN_IMAGE_MODEL`（預設 `qwen-image-2.1`）。`providerApiKeyOf`／`accountHasOwnProviderKey` 認得 `qwen`；設定 API 與 schema 補上六個欄位與 `has_qwen_key`。
- [x] **架構**：全 codebase 十個左右的產圖／修圖呼叫點都直接用 OpenAI SDK 的 `images.generate`／`images.edit`，不改它們。新增 [imageAdapters.ts](backend/src/services/imageAdapters.ts) 定義同形狀的 `ImageApiClient`：OpenAI 相容供應商包 SDK client；Gemini 走 `generateContent`（`responseModalities: ['TEXT','IMAGE']`，尺寸換算成最接近的 `imageConfig.aspectRatio`，舊模型拒絕 imageConfig 就重送一次不帶）；Qwen 走 DashScope `multimodal-generation`（尺寸換成 `w*h` 並夾在 512²–2048² 內，回傳的 24 小時 URL 立刻下載成 base64）。兩家都不支援遮罩：修圖時把遮罩當第三張輸入圖並在提示加註「只改透明區域」，屬盡力而為，精準 inpaint 仍以 OpenAI 為佳（設定頁提示有寫）。固定了圖片供應商後，`resolveImageProviderFailover` 回 null——LLM 的次要供應商跟圖片無關；`describeFailoverExhausted` 與 `providerLabel` 接受新的供應商名。
- [x] **設定頁**（[SettingsPage.tsx](frontend/src/pages/SettingsPage.tsx)）：供應商區塊多一個「圖片供應商」選單（跟著 LLM／OpenAI（gpt-image-2.5）／Gemini（Nano Banana 2）／Qwen-Image 2.1，缺金鑰一樣加「缺 key」後綴），OpenAI／Gemini 圖片模型欄位與 Qwen 的金鑰、端點、模型欄位依 [providerFieldVisibility.ts](frontend/src/pages/settings/providerFieldVisibility.ts) 新增的 `image(provider)` 規則顯示（固定供應商就顯示它的；跟著 LLM 走就顯示 LLM 角色那幾家的）。
- [x] 測試：後端 [image-adapters.test.ts](backend/test/image-adapters.test.ts) 7 項（尺寸換算、回應解析、`toFile` 轉 data URL、以假 fetch 驗證 Gemini／Qwen 的請求形狀、遮罩提示、imageConfig 重試、URL 下載、錯誤狀態）＋ `image-client-provider.test.ts` 新增 3 項（固定供應商與模型、缺金鑰即報 API_KEY_MISSING、固定後不失效轉移），17/17；前端可見性測試補 1 項、新增 [imageProviderWiring.test.ts](frontend/src/pages/settings/imageProviderWiring.test.ts) 守門 1 項，含 i18n 33/33；前後端 `tsc`、前端 `vite build` 通過。分支 `feat/image-provider-setting`，已 merge 回 master 並同步 `worktree/demo16`。
- **未做／待確認**：沒有對真的 Gemini 與 DashScope 打過請求（沒有金鑰）。DashScope 官方文件列的託管模型是 `qwen-image-3.0`／`3.0-pro`／`2.0-pro`／`plus`／`max`，`qwen-image-2.1` 是開源權重的名字，託管端不一定有這個代號——若 API 回「model not found」，到設定頁把 Qwen 圖片模型改成文件列的代號即可（設定頁提示已寫）。Gemini 的 `imageConfig` 欄位名是依既有的 generateContent 文件，若被拒會自動退回不帶尺寸。

## Qwen-Image-2.1 改為本機／遠端獨立服務（使用者要求，2026-09-22）★ 使用者要求，不計入計數

使用者要求：qwen-image-2.1 請使用本地模型（https://github.com/QwenLM/Qwen-Image-2.1）；把本地模型設計成分離的服務，本地不夠時可以部署在其它機器；提供一個在其它機器啟動的腳本，可以自動檢查並安裝需要的套件和環境。

- [x] **獨立服務** [scripts/qwen-image-server/server.py](scripts/qwen-image-server/server.py)：只用 Python 標準庫＋Pillow 起 HTTP 服務，載入官方 Diffusers 的 `QwenImage21Pipeline`（`Qwen/Qwen-Image-2.1`，bf16；`--cpu-offload`、`--dtype float16`、`--device cpu` 供低 VRAM／無 GPU）。API：`GET /health`、`POST /v1/images/generations`、`POST /v1/images/edits`（圖片與遮罩以 data URL 傳、最多 10 張參考圖、回 OpenAI 形狀的 `{data:[{b64_json}]}`）。遮罩沿用 OpenAI「透明＝可改」的慣例：模型不吃遮罩，服務把模型輸出貼回原圖、只覆蓋遮罩透明處，其餘像素原封不動——局部修圖邊界因此是精確的。可選 `--token` 要求 Bearer 驗證（對外開放埠時用）；一次只跑一張。`--stub` 不載模型、回寫著提示詞的佔位圖，給接線測試與無 GPU 的開發機。
- [x] **可攜的啟動腳本** [scripts/qwen-image-server/run.sh](scripts/qwen-image-server/run.sh)：整個目錄複製到任何機器即可用。檢查 Python ≥ 3.10 與 venv／ensurepip、git；讀 `nvidia-smi` 的 CUDA 驅動版本自動選 torch wheel index（cu118／124／126／128／130，沒有 GPU 退回 CPU 版並警告）；VRAM < 20 GB 提醒加 `--cpu-offload`；`HF_HOME` 所在磁碟不足 40 GB 警告；建 `.venv`、只裝缺的套件（torch、transformers、diffusers(git)、accelerate、pillow）並驗證 `QwenImage21Pipeline` 可匯入；`--check` 只檢查、`--download` 先抓 ~30 GB 權重、`--stub` 只需 pillow。文件 [docs/qwen-image-local.md](docs/qwen-image-local.md)（硬體需求表、部署到別台的步驟、MakeSlide 端設定、API 規格）。
- [x] **後端**：`QWEN_IMAGE_BACKEND`（`local` 預設｜`dashscope`）；local 走新的 `qwenLocalImageClient`（[imageAdapters.ts](backend/src/services/imageAdapters.ts)，JSON 協定、有 token 才帶 Bearer、遮罩原樣交給服務），`QWEN_BASE_URL` 留空 = `http://127.0.0.1:8765`，不需要金鑰；dashscope 維持上一輪的雲端轉接器，需金鑰。設定 API 與 schema 多 `qwen_image_backend`。
- [x] **設定頁**：Qwen 區塊多「Qwen 執行方式」選單（本機／遠端服務、DashScope 雲端），網址與金鑰欄位的 placeholder 與提示跟著切換；本機模式不加「缺 key」後綴。
- [x] 測試：後端 `image-adapters.test.ts` 新增本機轉接器（假 fetch）與**真的起 stub 服務的端到端測試**（生成 512x320、遮罩修圖只改透明半邊、無 token 回 401；用 python3 + pillow，沒有就 skip），9/9；`image-client-provider.test.ts` 本機模式免金鑰、DashScope 缺金鑰即報錯，11/11；前端守門補 Qwen 執行方式選單，33/33；前後端 `tsc`、前端 `vite build` 通過；`run.sh --stub` 實跑通過。分支 `feat/qwen-image-local-service`，已 merge 回 master 並同步 `worktree/demo16`。
- **這台機器的現實**：Quadro P4000 只有 8 GB VRAM 且是 Pascal（無 bf16），7B 生成模型＋Qwen3-VL 8B 文字編碼器約 30 GB 權重，在這裡只能 `--cpu-offload --dtype float16` 而且會非常慢；**沒有在這裡實際載入模型跑過**（權重也未下載）。建議依文件部署到有 24 GB 以上 VRAM 的機器，MakeSlide 端只要填網址與 token。

## 測驗防弊可關閉、老師端列出離開次數與時間、問答題只能用相機拍（使用者要求，2026-09-22）★ 使用者要求，不計入計數

使用者要求：線上測驗防弊還是很容易失誤，請讓它變成選項、可以完全關閉；關閉時只警告、還是可以回到頁面，但在 owner 列表中顯示離開的次數和時間。另外移除問答題的上傳檔案選項，只能用相機拍攝。

- [x] **防弊開關**：`quiz_sets.strict_proctor`（預設 1，舊測驗維持原本的嚴格行為），測驗編輯表單「防弊：離開作答畫面會自動交卷」勾選框，隨測驗儲存／複製／整份簡報複製。
- [x] **關閉時**（`QuizProctorGate` 的 `strict=false`）：離開就顯示警告與「返回全螢幕繼續作答」鈕，不倒數、不計違規、不自動交卷，重整後也不因「已開始過」而鎖定；規則頁改載 [quiz-rules-lenient.md](frontend/public/quiz-rules-lenient.md)（原規則寫著第二次違規自動交卷）。
- [x] **離開紀錄（兩種模式都記）**：離開當下記一筆 `{left_at, away_ms: null}`，返回時補上離開毫秒數，連同作答進度回報；後端以 `left_at` 合併（`mergeQuizLeaves`，每人最多 100 筆），學生重整後送的新清單不會洗掉先前的紀錄。老師端「測驗中的學員」每列顯示「離開 N 次」與每次的時刻（離開幾秒／尚未返回）。
- [x] **問答題只能用相機**：`EssayAnswerUploader` 拿掉「選擇檔案」（`<input type="file" capture>`），只保留 App 內相機拍照；移除 `quiz.essay.pickFile` 字串。
- [x] 測試：前端新增 `quizLeaveLog.test.ts`、`quizProctorGate.test.ts` 補寬鬆模式與離開紀錄守門、更新兩條因原始碼形狀改變的既有守門，相關 49/49；後端新增 `quiz-strict-proctor.test.ts`（預設值、存取、合併、進度 API 帶離開紀錄與日期驗證），連同 sync 進度、shuffle、duplicate 13/13；前後端 `tsc` 通過。分支 `feat/quiz-proctor-optional-leave-log`，已 merge 回 master。
- **注意**：嚴格模式的行為沒變（仍是 10 秒寬限、第二次違規交卷）；「失誤」若是指嚴格模式下誤判，關閉開關是這次的解法，並未調整偵測本身。

## 小考分析：選項錯誤人數、解析完整顯示、全螢幕逐題講評（使用者要求，2026-09-23）★ 使用者要求，不計入計數

使用者要求：修改答案與解析，新增一個小考分析的功能，把每一題回答狀態做分析、標出每一個選項錯誤的人數；讓解答可以完整顯示出來；並提供一個全螢幕模式，把問題和解答逐題用全螢幕顯示。使用者裁示：分析單一場次、可切換（含全部場次合計）；沿用原有解析顯示的功能，把統計資料疊上去。

- [x] **統計純邏輯** [quizAnalysis.ts](frontend/src/lib/quizAnalysis.ts)：`analyzeQuestion`／`analyzeQuiz` 算出每題的作答人數、完全答對人數、答錯人數、未作答人數與**每個選項被選的人數與佔比**；`attemptsForAnalysis(sessions, sessionId)`（`null`＝全部場次合計）、`correctPercent`（沒人作答回 `null`，不是 0%）。多選題以「選項集合完全相同」才算對（沿用既有 `isCorrectAnswer`），同一人重複選同一選項或超出範圍的索引都不會灌水。
- [x] **疊在原有的「答案與解析」上**（`QuizBuilderPage` 編輯區）：打開時才抓作答紀錄（`fetchQuizAttempts`，無新 API），工具列多一列場次選單（預設最近一場、可切其他場次或全部合計）與作答份數；每個選項右側顯示「N 人選對／N 人答錯」（正解綠、被選到的錯誤選項紅），每題下方顯示答對率、答錯人數與未作答人數。
- [x] **解析完整顯示**：解析輸入框原本 `rows={2}`，長解析被切掉。新增 [AutoGrowTextarea](frontend/src/components/AutoGrowTextarea.tsx)（量測前先把高度歸零，否則縮短內容不會縮回去）取代。
- [x] **全螢幕講評** [QuizReviewFullscreen.tsx](frontend/src/components/QuizReviewFullscreen.tsx)：逐題投影，大字題目、選項標出正解與被選人數（底色長條顯示比例）、完整解析；← → PageUp／PageDown／空白鍵換題，離開全螢幕即關閉（`fullscreenchange`），被瀏覽器拒絕全螢幕時退回覆蓋整個視窗並由 Esc 關閉。沒有作答紀錄時仍可當作純講評模式用。
- [x] 測試：`quizAnalysis.test.ts` 8 條（含多選、未作答不拉低答對率、重複／越界索引、問答題空統計）、`quizAnalysisWiring.test.ts` 4 條接線守門，測驗相關前端測試 66/66；前端 `tsc` 與 `vite build` 通過。分支 `feat/quiz-answer-analysis`，已以 `--no-ff` merge 回 master，並於 2026-09-23 隨 master 同步到 `worktree/demo16`。
- [x] **全螢幕解析字型放大**（2026-09-23，使用者要求）：`QuizReviewFullscreen` 的解析文字由 `text-lg/sm:text-xl` 放大到與選項同級的 `text-xl/sm:text-2xl`，「解析」標籤與區塊內距一併放大。分支 `feat/quiz-review-larger-explanation`，已 merge 回 master 並同步到 `worktree/demo16`。
- [x] **全螢幕點選項列出是誰選的**（2026-09-23，使用者要求）：`QuizOptionStat` 新增 `pickers`（每個選項依作答順序記下代碼，無代碼用登入名稱，都沒有為 null）；全螢幕講評點任一選項展開「選了這個選項的 N 人」代碼標籤（錯誤選項即答錯的人，紅；正解綠；匿名顯示「匿名」），再點收起、換題自動收起、無作答紀錄時不可點。分支 `feat/quiz-review-option-pickers`，已 merge 回 master 並同步到 `worktree/demo16`。
- [x] **全螢幕每題分兩段**（2026-09-23，使用者要求）：進入每題先只顯示題目與選項（含正解與人數），解析區換成虛線提示；按「顯示解析」／→／PageDown／空白鍵才揭曉解析，再按一次才換下一題（新題再從隱藏開始）；← 先收起解析、再按回上一題（解析為揭曉狀態）。按鈕文字隨階段變成「顯示解析」／「下一題」。分支 `feat/quiz-review-two-stage`，已 merge 回 master 並同步到 `worktree/demo16`。
- [x] **出題提示詞補上 LaTeX 說明**（2026-10-20，使用者回報 `XawAFaNBf6` 的題目沒有用 Markdown 渲染）：查證後渲染器正常，是題目資料本身只有純文字的 `A^T`、`x_p`、`n−r`——四條出題路徑（整份出題、修改、單頁單題草稿、課後輔導）的提示詞都沒說顯示端支援 Markdown／LaTeX。新增 `quizPromptFormat.ts` 的 `QUIZ_MARKDOWN_PROMPT`（數學一律 `$...$`／`$$...$$`、不要純文字上下標、JSON 內反斜線要跳脫）接進四條提示詞；編輯頁的選項與解析在含 Markdown／公式時顯示預覽（原本只有題目有）；課後輔導對話框的選項與解析改走 `MarkdownMath`。既有的題目不會自動改寫，需重新出題或用修改指示請模型改成 LaTeX。分支 `fix/quiz-prompt-latex-format`，已 merge 回 master 並同步到 `worktree/demo16`。
- [x] **修改指示不再清掉參考答案／分數／頁碼**（2026-10-20，使用者回報改寫後問答題的參考答案不見了）：修改樣板與提示詞沒提 `reference_answer`，模型回傳改寫後的 essay 就不帶它，schema 補成空字串後整題覆蓋原題；自訂 `score` 與 `page_number` 同樣被清掉。修正：`keepUntouchedFields()` 在合併時沿用原題的參考答案、分數、頁碼（模型有給非空值才採用）；樣板補上 `reference_answer`，提示詞要求問答題連參考答案一起輸出、score／page_number 不用輸出。分支 `fix/quiz-edit-keep-reference-answer`，已 merge 回 master 並同步到 `worktree/demo16`。
- [x] **學生換了分頁／瀏覽器後仍能重新進入測驗**（2026-10-20，使用者回報防弊關掉後學生出去仍進不來，查證後要求四項都做）：(1) 後端重進許可除了 client_id 也以學生代碼記（`quizReentryAllowedCodes`），狀態回應代碼相符即許可；同代碼的舊進度列併進新 client（離開紀錄合併、許可延續），老師名單一人一列；`GET sync/state` 接受 `user_code`，學生端輪詢帶上代碼。(2) 已結束畫面仍回報一次進度（固定 submitted:true），新 client 才會出現在老師名單。(3) 作答內容暫存 localStorage（`quizAnswersStorage.ts`，鍵 quizId:quizSessionId，先還原再寫入，測驗結束清除）。(4) PlayPage 以 sessionStorage 記住追隨者全螢幕與分享 token（`followerSession.ts`），回到沒帶參數的簡報網址仍自動全螢幕並導回測驗；自己退出全螢幕才清掉。分支 `fix/quiz-reentry-by-code`，已 merge 回 master 並同步到 `worktree/demo16`。
- **未做**：沒有在瀏覽器實際操作過（本機資料庫沒有帶作答紀錄的測驗）；問答題只標示「不列入選項統計」，沒有做 AI 閱卷分數的分布。

## 學生離開測驗後回不到測驗中（使用者回報，2026-11-02）★ 使用者回報 bug，不計入計數

今天的課堂上有人離開後回不到測驗中。**與防弊無關**——當天兩份測驗的 `strict_proctor` 都是 0。日誌（journalctl）與 `data/app.db` 對出來的真正原因：老師的分頁停止推狀態後 master 租約（10 分鐘）到期，`getSession()` 就跑 `resetSyncMode()`，把 `quiz_mode`／`active_quiz_id`／`quiz_session_id`／`quizProgress` 全部清掉 → 還在作答的學生被強制交卷（有人交出空白卷）、要回來的人 `share-join` 吃 409、老師的「測驗中的學員」也變空而按不到「允許重新進入」。當天 share-join 的 409 共 **387 次**；老師只推過 9 次狀態（09:13–09:14、09:44、09:58），`wpsexHjPRA` 的 master 輪詢在 09:44:06 停止（老師切去另一份簡報開第二份測驗），租約 09:54:22 到期，**09:54–09:57 就出現 39 次 409**，M1461034 也在 09:54 被強制交出 0/10（25 分，多選題對「正確未選」給部分分，所以空白卷也有分）。使用者補述：第二份測驗其實是同一份題目，作答的四個人就是第一份沒辦法完成的人。

- [x] **測驗進行中不因 master 逾期拆場**（[sync.ts](backend/src/routes/pdfs/sync.ts) `quizInProgress()`）：租約只維持逾期狀態，由老師的下一次輪詢或推狀態重新取得。
- [x] **測驗進行中 share-join 一律放行**：學生回自己的考卷不該被老師端的租約狀態擋住。
- [x] **擁有者的輪詢可以救回已逾期的租約**：原本 `masterExpiresAt > nowMs()` 讓逾期不可逆，老師分頁被凍結超過 TTL 後即使恢復輪詢也救不回來。
- [x] **投影頁的心跳不得清掉進行中的測驗**：即時投票借用同一組欄位（`active_quiz_id` 載投票 id、`quiz_show_answers` 載是否公布結果）且從不送 `quiz_mode`；老師同時開著投影頁與測驗頁時兩個分頁互搶 master，投影頁心跳就把 `active_quiz_id` 推成 null。改為測驗進行中只接受明確帶 `quiz_mode` 的推送。
- [x] **作答草稿** [quizAnswerDraft.ts](frontend/src/lib/quizAnswerDraft.ts)：以 sessionKey 存本機，重整／切 App／重新進入時接回答案（原本重整就全部歸零，老師看到的 answered_count 也掉回 0）；完成作答與老師「重設作答」會清掉。
- [x] **不再寫入空白卷**：`submitFollowerAttempt` 遇到一題都沒答就不送。那些空白卷不是學生交的，是場次被重設／測驗被結束時每個還開著的頁面被連帶送出的。
- [x] **播放頁加「回到測驗」按鈕**：自動導回只在學生的全螢幕模式下發生，學生按過 ESC 離開全螢幕後就再也不會被導回，而畫面上原本沒有任何入口（整份 PlayPage 只有一處 `navigate` 到 `/quizzes`）。
- [x] **允許重新進入改成也認學員代碼**：`client_id` 存在 sessionStorage，學生關掉分頁再開就換一個，老師按的是舊的 client_id，學生永遠收不到。
- [x] **`quiz_session_id` 落地**（`pdf_sync_sessions.quiz_session_id`）：`quiz_mode`／`active_quiz_id` 本來就從 DB 還原，場次 id 歸零會讓 sessionKey 從 `<quizId>:qs-…` 退化成 `<quizId>:`，與舊場次的 proctor 旗標撞鍵而顯示「你已完成作答」。
- [x] 測試：後端新增 `quiz-session-survives-master-expiry.test.ts` 7 條（逾期保場、逾期仍可重新加入、非測驗時照舊 409 與重置、擁有者輪詢救回租約而 follower 不行、投影頁心跳不動測驗欄位、允許重進跨分頁認代碼、重啟後場次 id 不變），sync＋quiz 後端 132/132；前端新增 `quizAnswerDraft.test.ts` 4 條與 `quizReturnPaths.test.ts` 3 條接線守門，相關 133/133；前後端 `tsc`、前端 `vite build` 通過。分支 `fix/quiz-survives-master-expiry`（後端四項）與 `fix/quiz-return-and-answer-recovery`（其餘，含前者），均已 merge 回 master。
- **未做／仍待處理**：(1) 子代理盤點出的其他路徑尚未修——按過「完成作答並離開」就永久 completed（不分防弊）、follower 看到 master 空缺會自己關掉同步並停止輪詢、`public_editable` 簡報的學生 `/sync/join` 吃 403 而 gate 根本不掛載、`QuizProctorGate` 的 phase effect 沒有「正在作答就不要重算」的保護（老師中途改 `strict_proctor` 會把學生打回規則頁）。(2) 投票與測驗長期應該各有自己的同步欄位，目前是靠「有沒有帶 `quiz_mode`」區分。(3) 沒有在真的課堂環境驗證過。

## 測驗功能的踩坑記錄文件（使用者要求，2026-11-02）★ 使用者要求，不計入計數

使用者要求：查整個 commit log，寫一個文件說明測驗功能從頭到現在踩了多少坑，說明 AI 寫程式其實和人一樣會犯很多沒有想像到的問題。

- [x] [docs/quiz-pitfalls.md](docs/quiz-pitfalls.md)：資料來自 `git log --grep=quiz`（2026-05-18～2026-11-02 共 374 個 commit，121 功能／重構、55 修 bug、110 個合併分支）、TODO.md 的工作記錄（每條修正留下的根因）與 11/02 當天的日誌與資料庫。
- [x] **坑依性質分十類**：信任客戶端（分數在前端算、十幾個端點沒權限檢查）、共用資料結構的隱性契約（essay 殘留空選項、空 id、zod `optional` 不吃 `null` 導致沒設學號的學生作答從未被記錄且錯誤被靜默吞掉）、同一同步欄位被測驗與投票借用、狀態生命週期沒人負責（master 租約 10 分鐘／client 30 秒／場次 id 不落地／localStorage 旗標永久）、模型的系統性偏差（答案都是 A、提示詞沒點名 `question`、重試原樣重送）、開發環境與教室的差距（手機凍結、分頁節流、ESC 退出全螢幕、換分頁換 clientId、老師兩個分頁互搶 master）、防弊誤判傷到無辜、看得見的小事也會完全擋住人（對比 1.04:1、入口被 disabled）、根本不是程式的坑（前端沒重建、watch 沒偵測到、資料在另一台機器）、測試釘住錯的行為（寫死正解是索引 0、AutoGrowTextarea 沒把列數傳下去）。
- [x] **AI 與人的對照**：相同處（看不見跨檔案的隱性契約、對真實情境想像不足、對剛寫的程式過度自信）；AI 特有（產出快所以坑累積快、每次對話沒有「被咬過」的記憶故須把記憶外化、文件漂亮不等於驗證過）；人特有（懶得寫測試與文件）。最後列出真正有效的六件事。
- [x] **校正過的數字**：原稿把六月寫成「60 幾個 commit」，實際是 185 個（其中 26 個修 bug），已改並補上每月分布表——功能集中在 6–7 月，bug 一路修到 11 月。
- 分支 `docs/quiz-pitfalls`（純文件），已 merge 回 master。

## CGU Air 故障時自動改用下一個 LLM 供應商（使用者回報，2026-11-12）★ 使用者回報 bug，不計入計數

使用者回報：檢查 CGU Air 現在是否有問題，有問題時自動使用下一個策略而不是停下來。

- [x] **查證**：demo16 日誌 16:51–16:58 的「提示詞大綱對話」連續失敗，CGU Air 回 `503 Service Unavailable`（HTML 維護頁）。直接以帳號 `105666534953208121774` 的金鑰測 `gpt-6-luna`、`gpt-5.6-luna`、`gpt-6-sol`、`gpt-oss-120b`，全部 503——是 CGU Air 整個 gateway 暫停服務，不是單一模型。
- [x] **根因**：`callChatJSON`／`streamChatText` 只在「永久性錯誤」（金鑰、額度）時切換，而且只切到手動設定的次要供應商；5xx 被視為暫時錯誤直接丟回。該帳號沒設次要供應商，所以停住，雖然伺服器有系統 OpenRouter 金鑰可用。
- [x] **修正**（`services/openai.ts`）：新增 `llmFailoverChain`——依序為選定（或本次 run 已切過去的）供應商、次要供應商、再依 openrouter → openai → gemini → cgu-air 列出有金鑰者（帳號自己的金鑰優先，系統金鑰計入每週共用額度）。`isProviderUnavailableError`：SDK 重試後仍 5xx／429、連線錯誤與逾時、模型不存在（404）也會換下一個；使用者取消（`APIUserAbortError`）與格式驗證失敗不換。剛失敗的供應商 2 分鐘內排到最後，避免每個請求都先等 CGU Air 再失敗一次。換到別家時不沿用呼叫端指定的模型名；串流在已輸出文字後仍不切換。全部失敗時錯誤訊息列出每一家的原因。
- [x] 測試：新增 `llm-auto-failover.test.ts` 3 條（錯誤分類、候選順序、以本機假伺服器讓 CGU Air 回 503 → 實際由 OpenRouter 回答且 CGU Air 進入冷卻），`llm-provider-failover.test.ts` 13/13、後端 tsc 通過。`provider-availability.test.ts`／`image-client-provider.test.ts` 有 5 條在 master 上同樣失敗（本機 `.env` 有系統金鑰），與本次無關。
- 分支 `fix/llm-auto-failover`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（純後端，後端 17:04 自動重新載入）。
- [x] **調整（使用者要求，2026-11-12）**：次要供應商之後只改用系統預設、受每週共用額度限制的 OpenRouter，不再自動挑 openai／gemini／cgu-air。`LLM_AUTO_FALLBACK_ORDER` 改為 `LLM_AUTO_FALLBACK_PROVIDER = 'openrouter'`；沒有任何 OpenRouter 金鑰時就不再往下試。若帳號自己設了 OpenRouter 金鑰，會用自己的（不計額度）。`llm-auto-failover.test.ts` 改為驗證只接 OpenRouter、無 OpenRouter 金鑰時不替代，3/3、既有 failover 13/13、後端 tsc 通過。分支 `fix/llm-failover-system-openrouter`，已 merge 回 master、同步 `worktree/demo16`（tsx watch 未偵測變更，以結束主行程完整重啟，17:09:44 上線）。
- **未做**：圖片產生的 failover（`resolveImageProviderFailover`）仍只看次要供應商與永久性錯誤；CGU Air 圖片本來就由 `CGU_AIR_IMAGE_FALLBACK` 代替。其他直接呼叫 `getOpenAIClient` 的路徑（STT 等）未納入。

## 二頁簡報花費核對：LLM 共用額度依 OpenRouter 回報金額計（使用者要求，2026-11-12）★ 使用者要求，不計入計數

使用者要求：檢查剛產生的二頁簡報（`BGwrwes5_N`，09:11–09:13 UTC）花費是否正確，只用了 0.08 USD。

- [x] **逐項核對**（帳號 `105666534953208121774`，CGU Air 503 期間，LLM 全部自動改走系統 OpenRouter）：
  - LLM `openai/gpt-5.6-luna` 5 次（大綱對話、標題、兩頁講稿、整份改寫），共輸入 9,309／輸出 2,024 tokens。OpenRouter 牌價 $0.20／$1.20 每百萬 → 實際約 **$0.0043**；但該模型不在價格表，額度以備用價 $1.25／$10 計 **$0.0319**（高估約 7.4 倍）。
  - 圖片 `openai/gpt-image-2` low ×2：額度用 OpenRouter 回報的 `usage.cost`，正確（約 $0.011–0.013）。
  - 語音 OpenRouter `google/gemini-3.1-flash-tts-preview`，523 字、75.7 秒：額度計 $0.0384；牌價輸入 $1／音訊輸出 $20 每百萬、約 25 token／秒 → 約 $0.038，正確。
  - 合計記入約 **$0.08**（與使用者所見相符），實際約 **$0.054**；多記的約 $0.028 全來自 LLM 估價。
  - 系統 OpenRouter 金鑰今日（UTC）實扣 $0.3897，帳號本週額度 $0.3809；OpenRouter 只提供已結束日期的逐筆活動，無法再細分今天其他簡報。
- [x] **修正**（`services/openai.ts`）：`TokenUsage` 新增 `cost_usd`，一般與串流回應都保留 OpenRouter 的 `usage.cost`（實測兩者都有）；`defaultSourceLlmCostUsd` 有回報金額就用回報值，沒有才用 token 估價——與圖片既有規則一致。回應日誌也因此帶有 `cost_usd`。
- [x] **順手修**：冷卻期間排到前面的供應商成功後也設為本次 run 的固定供應商（日誌顯示冷卻剛過時第 1 頁講稿又先試 CGU Air，多等 6 秒）。
- [x] 測試：新增 `llm-quota-reported-cost.test.ts` 2 條；`llm-auto-failover` 3、`llm-provider-failover` 10、`default-source-quota` 9、`image-fallback-quota` 7、`llmUsage` 8、`tts-quota-pricing` 5 全部通過，後端 tsc 通過。
- 分支 `fix/llm-quota-reported-cost`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（純後端，17:18 自動重新載入）。
- **未做**：已記入的多收約 $0.028 未回溯調整；工具呼叫多輪（tool rounds）時只計最後一輪的 usage，前幾輪的 token 與費用都沒計入。

## 上傳 PDF 失敗：LLM 改走 OpenRouter 後產圖被送到沒有金鑰的 OpenAI（使用者回報，2026-11-12）★ 使用者回報 bug，不計入計數

使用者回報：剛才上傳 PDF（`qaRqxrGaaF`，`2103.10626v2`，17 頁）失敗。

- [x] **查證**：錯誤為 `OPENAI_API_KEY is not set — cannot call OpenAI`。流程：全文大綱先打 CGU Air 得 503 → 自動改走系統 OpenRouter，15 頁大綱成功（$0.0058，這次已依 OpenRouter 回報值計）→ 產第 1 頁圖時失敗。
- [x] **根因**：`resolveImageTarget` 讓圖片跟著本次 run 實際使用的 LLM 供應商走；LLM 為 Gemini／OpenRouter 時圖片一律交給 OpenAI（舊規則）。帳號與系統都沒有 OpenAI 金鑰，於是 `ApiKeyMissingError`。原本 CGU Air 的圖片替代（→ OpenRouter）只在 LLM 仍是 CGU Air 時生效，自動切換後就不適用了。
- [x] **修正**：圖片只因 LLM 是 Gemini／OpenRouter 才要送 OpenAI、而 OpenAI 沒有任何金鑰且 OpenRouter 有時，改用 OpenRouter（`openai/gpt-image-2`），系統金鑰照樣計入每週共用額度；有 OpenAI 金鑰時維持原規則。
- [x] 測試：`image-client-provider.test.ts` 新增 1 條重現此情境，15/16 通過（失敗的「pinned Gemini／Qwen 無金鑰」在 master 上同樣失敗，本機 `.env` 有系統金鑰所致）；`image-fallback-quota` 7、`renderTextPagesHelpers` 8 通過，後端 tsc 通過。
- 分支 `fix/image-follow-openrouter-failover`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`；tsx watch 未偵測變更，以結束主行程完整重啟（17:29:18 上線）。
- **未做**：`qaRqxrGaaF` 未代為重新產生（會再花費額度），需使用者重試。

## 無語音頁的自訂動畫播到一半跳回第一點（使用者回報，2026-11-12）★ 使用者回報 bug，不計入計數

使用者回報：`XWa9U7auJD`（空白簡報、1 頁、只有一個 custom-script 動畫：點沿 y=x² 移動，9.3 秒）播到一半又跳回第一點。

- [x] **查證**：動畫程式本身正確（進度 `min(t/duration, 1)`）。在瀏覽器實測：該頁講稿為空、沒有音檔，但後端仍回傳 `audio_url`（`GET …/pages/1/audio` 為 404）。播放器每約 0.83 秒換 `?retry=` 重載音檔，每次重載瀏覽器都送出 `emptied` → `timeupdate@0` → `loadstart` → `error`；`<audio onTimeUpdate>` 把播放時間設回 0，動畫計時器下一拍又推回去，於是點反覆被拉回起點。是音檔失敗造成的。
- [x] **根因一（後端）**：空白頁建立時就預先登記 `audio_path = pages/<uid>.m4a`（`blankPageRowPaths`），檔案從未產生；詳情 API 只看 `audio_path` 是否有值就給 `audio_url`。修正：`rowToDetail` 只在音檔實際存在（且非空）時才給 `audio_url`（`pageAudioExists`）。
- [x] **根因二（前端）**：語音不可用時播放時間由動畫計時器推進，但 `onTimeUpdate` 仍照收。修正：`!currentPageAudioUsable` 時忽略 `timeupdate`。
- [x] **連帶修正**：拿掉 `audio_url` 後，共用播放按鈕走「沒有語音」分支被停用，動畫反而無法播放。改為只有「沒有語音且沒有可播放動畫」才停用。
- [x] 測試：`blank-deck.test.ts` 新增「空白頁在音檔存在前沒有 audio_url」，相關後端（blank-deck、mcp-pptx-tools、page-steps、step-script-edit）30/30；前端新增 `missingAudioTimeupdate.test.ts`，更新 `stepAudioWiring`／`playbackButtonWiring` 的條件，`pages/play` 200/200，前後端 tsc 通過。瀏覽器實測：`audio_url` 為 null、音檔不再重試，按播放約 9.2 秒由左端連續走到 (3.00, 9.00) 停住，中途截圖 (1.03, 1.07)，未再跳回。
- 分支 `fix/missing-audio-resets-animation`、`fix/play-button-animation-only-page`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 18:54 自動重新載入。
- **未做**：其他「`audio_path` 有值但檔案不在」的頁面（TTS 失敗或略過）同樣受惠於後端修正，未逐一盤點；音檔 404 時的無限重試（每 0.8 秒）本身沒有加上限。

## CGU Air TTS 失敗時沒有改用 OpenRouter（使用者回報，2026-11-13）★ 使用者回報 bug，不計入計數

使用者回報：剛生成的簡報 `utnkoIhzum`（帳號 `111891044144240617135`，TTS 選 `cgu-air`）全部 8 頁沒有語音，沒有自動改用 OpenRouter。

- [x] **查證**：demo16 日誌每頁都是 `404 not_found: MercuryAPI_PJ_CGU 不支援 POST /v1/audio/speech`（CGU Air gateway 已不提供 TTS）。帳號有自己的 CGU Air、OpenRouter、OpenAI、Gemini key，沒有設定次要 TTS。
- [x] **根因**：`ttsAutoFallbackProvider` 只在選定 provider「沒有 key」時替補；執行期 failover（`synthesizeAudio`）只切到「有設定」的次要 TTS。有 key 但呼叫失敗、又沒設次要時，沒有任何替補（LLM 在 11/12 已有 `LLM_AUTO_FALLBACK_PROVIDER`，TTS 沒跟上）。
- [x] **修正**：新增 `ttsRuntimeFallbackProvider`。主要（及次要）用完重試仍失敗時，依 `TTS_AUTO_FALLBACK_ORDER`（openrouter → openai → gemini）找下一個有 key、還沒試過的 provider，帳號自己的 key 優先，並設為本次執行的 sticky provider；全部失敗時錯誤訊息列出每一次嘗試。另修正 log 的 `attempts` 一律寫成 10，改為實際嘗試次數。
- [x] 測試：`tts-auto-fallback.test.ts` 新增 2 項（有 key 但執行期失敗仍會換 OpenRouter；跳過已試過的並以自有 key 優先），相關測試（tts-auto-fallback、cgu-air-tts）全過；backend tsc 通過。`provider-availability.test.ts` 有 4 項在 master 上本來就失敗（本機系統 `.env` 有 OpenRouter key 影響），與本次修改無關。
- 分支 `fix/tts-runtime-auto-fallback`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`，後端 08:41 自動重新載入（只改後端，未重建前端）。
- **未做**：沒有讓 `cgu-air` 一開始就直接換掉（仍會先失敗一次，404 很快）；講稿風格仍依原 provider 撰寫。`utnkoIhzum` 需要重新產生語音。

## 學生沒切到 CGU Air 時圖片生成失敗不會自動切換（使用者回報，2026-11-13）★ 使用者回報 bug，不計入計數

使用者回報：學生忘了把 provider 切到 CGU Air 時，失敗後不會自動改用備援。要求：只要失敗都自動切換。

- [x] **查證**：demo16 當天上午十多份簡報（`M99utPJbLn`、`JKJlqSzKF5`、`ZmSsq4Lj7w`、`6VjlVm2BBU`…）都在「Text image generation」失敗：學生停在預設 OpenAI，OpenAI 欄位填的是 CGU key（`sk-mercu…`）或 MCP 網址 → `401 Incorrect API key`；另有 OpenAI 帳號 `429 You have no credits remaining`。LLM 已會自動切到 OpenRouter，TTS 上午已修，只剩圖片。
- [x] **根因**：圖片 failover（`resolveImageProviderFailover`）只在「永久錯誤」時切到「有設定的次要 LLM」；沒設次要、429 no credits、或釘選了圖片供應商時都直接失敗。
- [x] **修正**：新增 `failOverImageTarget`：除了取消之外，任何失敗都依序改試次要 LLM 對應的圖片 provider，再試 openrouter → openai → gemini 中有 key、還沒試過的（自有 key 優先），成功的設為本次執行的 sticky 圖片 provider（新增 `activeImageProvider`）。批次生成（`renderTextPagesWithLlm`）、重新生成（`regenerate`）、互動編輯（`withImageProviderFailover`）都改成一路試到成功或沒有可試的，全失敗時錯誤訊息列出每次嘗試。釘選圖片供應商也會自動替補。LLM 的 `shouldFailOverLlm` 也改為任何 provider 回的錯誤（含 400／404）都切換，只排除取消和本程式自己的 JSON 驗證錯誤。
- [x] 測試：`image-client-provider.test.ts` 改寫 failover 測試（401 先試次要、429 再換 OpenRouter 並 sticky、取消不切、試完回 null；釘選時也會換），`llm-auto-failover.test.ts` 補 400／404／取消／JSON 驗證；相關測試（image-client-provider、llm-auto-failover、llm-provider-failover、tts-auto-fallback、render-text-pages、regenerate-image-*）通過，backend tsc 通過。`image-client-provider` 第 9 項與 `provider-availability` 4 項在 master 上本來就失敗（本機系統 `.env` 的 Gemini／OpenRouter key 影響），與本次無關。
- 分支 `fix/image-auto-fallback`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`，後端 12:07 自動重新載入（只改後端）。
- **未做**：已失敗的簡報不會自動重跑；學生把 CGU key 填進 OpenAI 欄位的設定本身沒有在設定頁提示（可考慮偵測 `sk-mercu` 前綴提醒）。另發現 `GET /api/pdfs/eH8EuXhcOk/export.h5p` 500：`Invalid character in header content ["content-disposition"]`（檔名含非 ASCII 字元），未處理。

## PDF 頁數上限只限系統額度，超過時開始前先確認（使用者要求，2026-11-13）★ 使用者要求，不計入計數

使用者要求：頁數上限只在使用系統 quota 時檢查，用自己 key 的不限制；但頁數超過時要一開始就告訴使用者會產生多少頁，確認後才開始產生。

- [x] **起因**：demo16 `SYPLekMtGO`（53 頁）跑完轉圖、抽字、標題後才在寫講稿前失敗，訊息「PDF 頁數超過 LLM 處理上限 (50)，請聯絡管理員或分批上傳」。`OPENAI_MAX_PAGES` 是每週共用額度出現前的全站上限，連用自己 key 的帳號也擋。
- [x] **修正**：新增 `services/pageCap.ts`：`systemQuotaPageCap` 只在帳號的主要 LLM provider 沒有自己的 key 時回傳上限。`POST /api/pdfs/:id/start` 在開工前檢查 PDF 頁數（TXT／YouTube／文件模式頁數要等 AI 分頁，不檢查）：系統額度且超過 → 400 `PAGE_LIMIT_EXCEEDED`（訊息含頁數與上限、提示刪減／分批或填自己的 key）；自己的 key 且超過 → 409 `PAGE_COUNT_CONFIRMATION_REQUIRED`，帶 `confirm_page_count: true` 重送才開始。pipeline 的檢查保留為系統額度的後備（舊簡報重試、之後移除 key）。前端「設定生成風格」對話框收到 409 時在按鈕上方顯示確認框（「這份 PDF 有 N 頁，將產生 N 頁投影片與講稿…」），按「確定產生」以同樣設定重送；MCP `define_prompt` 新增 `confirm_page_count`。
- [x] 測試：新增後端 `start-page-cap.test.ts` 4 條（系統額度擋下且確認也不放行、自己 key 先 409 確認後 202、未超過直接開始、`systemQuotaPageCap`），既有 `start-host-mode` 通過；前端 `startPageConfirm.test.ts` 3 條＋`PromptModal.scroll`／`common` 共 14/14；前後端 tsc 通過。
- 分支 `feat/page-cap-system-quota-only`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 17:57 自動重新載入。
- **注意**：`accountHasOwnProviderKey` 只看欄位非空，帳號 `106613003945100057951`（就是 53 頁那位）的 CGU Air 金鑰存成 51 個「●」遮罩字元，會被當成「自己的 key」而只要求確認、不會擋。設定頁把遮罩值存回去的 bug 尚未處理。列表卡片在 `progress_step` 非空時不顯示失敗提示，也未處理。

## 同步測驗課堂壓力模擬：找出測驗還可能失敗的原因（使用者要求，2026-11-13）★ 使用者要求，不計入計數

使用者要求：寫測試程式用瀏覽器模擬 40 人以上同時作答，混合退出、重新進入、長時間 idle、斷線後重連等意外，找出 quiz 還可能失敗的原因。

- [x] **模擬程式** `e2e/specs/quiz-classroom-stress.spec.ts`（Playwright，獨立後端／DB／假 LLM，不碰 demo16）：每位學生獨立 browser context、各自登入，老師以 API 操作（主控續租、開始／結束、允許重進）。情境輪流分配：正常、idle 70 秒、作答中斷線 40 秒、交卷那一刻斷線、重整、關分頁再開（新 client_id）、短／長離開、沒設代碼、晚到、同一人開兩個分頁、老師結束時還沒交卷。結束後以伺服器作答紀錄與老師名單逐人核對，報告寫到 `e2e/artifacts/<run>/quiz-stress-report.md`。另有 API 探測：學生能否自行取得重進許可。預設跳過，`E2E_STRESS=1` 才跑；`E2E_QUIZ_STUDENTS`、`E2E_QUIZ_PERSONA`（只跑某情境）、`E2E_QUIZ_DEBUG`（開前端 debug log）。
- [x] **45 人實跑**（2.6 分鐘）：45 人都有作答紀錄、老師名單 45 列、後端 0 個 error；idle、作答中斷線、重整、關分頁重開、沒設代碼、晚到、老師結束時未交卷都正確（紀錄筆數 1、逐題與實際勾選一致）。
- **找到的問題**（皆已重現，未修）：
  1. **交卷後可在第二個分頁重考**（嚴重）：同一學生開兩個分頁，在 A 交卷後 B 仍停在規則畫面，按「開始測驗」可再作答並交卷——5/5 重現，伺服器存 2 筆（不同 client_id），最後一筆全對 100 分。原因：gate 只在 sessionKey／allowReentry 變動時讀 localStorage 的完成旗標；後端作答以 `(session_id, client_id)` 為鍵、不檢查同代碼是否已交卷。
  2. **學生能自己給自己「允許重新進入」**（嚴重）：`POST /sync/quiz/progress` 只要求呼叫者是 follower，學生用自己的登入送 `reentry_allowed:true` 就會把自己的 client_id 與代碼加入許可，被鎖卷後可自行解鎖。探測測試重現。
  3. **按「返回全螢幕繼續作答」後 0.9 秒內再離開，整次離開不計**：`enterFullscreen` 設 900 ms 的 `GRACE_MS`，`handleLeave` 在寬限內直接 return（不記 awaySince），之後離開多久都不會計違規、也不鎖卷。20 人全跑離開情境：第三次離開前間隔 ≤0.8 秒的 11/11 沒被計入、≥0.9 秒的 9/9 正確鎖卷。
  4. **交卷那一刻斷線：畫面顯示「你已完成作答」但伺服器沒有紀錄**：前端重試 3×1.5 秒後放棄，完成旗標已設，連回網路也不補送；只有分頁一直開著、等到老師按「結束」或「顯示答案」時才補送（45 人實跑 5/5 都在老師結束那一刻才寫入）。小規模試跑時則完全遺失。學生若交卷後關掉分頁，作答就沒了。
  5. **分享連結進來的學生，播放頁從不輪詢同步狀態**（45/45）：`syncEnabled` 在 detail 載入前就為 true，輪詢 effect 跑時 `syncClientIdRef` 還是空的就 return；之後 join 設好 ref，但 effect 的相依（`syncRole` 仍是 'follower'）都沒變，不會再跑。結果學生看不到老師換頁、測驗開始時也不會被自動導向測驗頁（也不會出現「回到測驗」按鈕），只能自己點進測驗頁。demo16 11/3 那堂課一小時約 56k 次 sync/state，量級符合測驗頁的 1.2 秒輪詢而非播放頁的 0.25 秒，與此一致。
  6. 重整（嚴格模式）後被鎖的畫面寫「因多次離開測驗畫面，系統已自動交卷」，但學生只是重整、也沒有被交卷——訊息誤導。
- [x] 順帶：本機 `node_modules` 的 `playwright`／`@playwright/test` 漂到 1.62.1 而 `playwright-core` 仍是 1.60.0，worker 一出錯就崩潰（`filteredStackTrace is not a function`）。以 `npm install --no-save playwright@1.60.0 @playwright/test@1.60.0` 還原成 lockfile 的版本（未改 package.json／lockfile）。
- [x] 順帶修正：上一個工作新增的 `frontend/src/lib/api/startPageConfirm.test.ts` 不過 strict tsc（`noUncheckedIndexedAccess`），而前端 build 會先跑 `tsc --noEmit`，等於 demo16 下次重啟重建前端就會失敗。已修正（分支 `fix/page-confirm-test-types`），merge 回 master 並同步 demo16。
- 分支 `test/quiz-classroom-stress`（只有測試檔，預設跳過），以 `--no-ff` merge 回 master。**上述 6 個問題尚未修正**。

## 同步測驗可靠性與防弊：逐一修正壓力模擬與討論找到的問題（使用者要求，2026-11-14）★ 使用者要求，不計入計數

使用者要求：作答中因手勢回到上一頁時自動導回測驗頁並載回答案；檢討做法與漏洞後，把所有發現的問題寫成單獨文件並逐一修正；另加「作答中的答案存到伺服器，沒交卷也有部份答案，結束測驗時自動提交」。問題清單、做法、各組驗證與仍存在的限制見 [docs/quiz-robustness-fixes.md](docs/quiz-robustness-fixes.md)。

- [x] **A 伺服器為準**（`fix/quiz-server-authority`）：重進許可限老師（#1）；一人一份作答、`quiz_attempt_submitted`、第二分頁即時切換（#2、#3）；作答草稿表與 API，場次結束自動提交（#16）。
- [x] **B 斷網**（`fix/quiz-offline-submit`）：交卷佇列與補送（#5、#6）、監考區塊內離線／待上傳橫幅（#14）、連線恢復補報（#15）、錄影上傳重試（#7）；#8 查證後端接受結束後送到的作答。
- [x] **C 作答鎖**（`feat/quiz-navigation-lock`）：作答中 App 路由固定渲染測驗頁、守門歷史紀錄、Navigation API 取消返回（#9）；關掉下拉重整、離開前確認（#10）；鎖卷訊息分原因（#11）。#12 為平台限制，不修，見文件。
- [x] **D**（`fix/quiz-grace-and-play-polling`）：全螢幕寬限內的離開改為寬限結束時重新檢查（#4）；分享連結學生的播放頁輪詢（#13）。
- [x] **F 新發現 #18**（`fix/quiz-share-token-requests`）：私人簡報經分享連結進來的學生，測驗頁請求沒帶分享 token 而無法作答；fetch 層自動補上。
- [x] **E**（`refactor/quiz-answer-storage`）：合併兩套作答暫存（#17）。
- [x] **收尾**（`fix/quiz-lock-not-overridden`）：壓力模擬抓到 A 組造成鎖卷畫面被蓋成「已完成」，已修。
- 驗證：後端新測試 5/5＋相關既有 11 檔全過；前端測驗相關 166＋守門測試全過、`tsc` 通過；新 e2e `quiz-navigation-lock.spec.ts` 4/4（作答鎖與 #13 的測試在拿掉修正時會失敗，確認測得到）；45 人課堂壓力模擬 0 個發現。
- 未做：iOS／Android 實機驗證（上一頁手勢、`overscroll-behavior`、`beforeunload`）；匿名（沒登入也沒代碼）學生仍無法跨分頁辨識；一題未答就被鎖卷的學生清掉瀏覽器資料可重新開始。

## AWS Device Farm 實機測試（使用者要求，2026-11-14）★ 使用者要求，不計入計數

使用者要求：設定 AWS Device Farm 來做測試（補上一節「未做：iOS／Android 實機驗證」）。使用者選擇：目標 demo16＋專用測試帳號、本機以 client-side Appium 驅動遠端手機、AWS 憑證由使用者自己 `aws configure`。

- [x] **測試套件 `devicefarm/`**（`feat/devicefarm-real-device-tests`）：建立遠端操作工作階段 → 取 `endpoints.remoteDriverEndpoint` → WebdriverIO 控制 Android Chrome／iOS Safari 當學生；老師端（建測驗、開始／結束、讀作答）在本機直接打 demo16 API。情境 `nav-lock`（系統返回鍵／iOS 左緣右滑、連按、改網址、伺服器草稿、交卷後解除）、`pull-refresh`（實機下拉）、`teacher-end`。真實手勢走 NATIVE_APP context。專用帳號 `devicefarm-teacher`／`devicefarm-student-*` 以 demo16 的 session 金鑰在本機簽 cookie（不進 repo、不上傳 AWS）；建立的簡報每個情境結束必刪，`npm run cleanup` 另停掉遺留工作階段並刪遺留簡報；Ctrl-C 先停工作階段。最小權限 [iam-policy.json](devicefarm/iam-policy.json)、[README](devicefarm/README.md)。AWS CLI v2 裝在 `~/.local/bin/aws`。
- 驗證：`tsc` 通過；`npm run test:local`（本機 Chrome 行動版模擬）對 demo16 17/17 通過，結束後測試帳號名下 0 份簡報；沒有憑證時 `devices`／`run` 給出設定提示並結束。
- [x] **AWS 帳號**（2026-11-14）：使用者設定 profile；先是 Access Key ID 填成使用者名稱，再來帳號所屬 AWS Organizations 的 SCP 明確拒絕 devicefarm（IAM 政策蓋不過），使用者於管理帳號放行後可用。
- [x] **實機執行與修正**（`fix/devicefarm-ios-safari-navigation`）：iOS 27 上 Device Farm 的 Appium（2.11.5／xcuitest 9.10.5）`url()` 送 `Page.navigate` 被拒、停在 about:blank → 改用 `location.href`／網址列輸入，`location.reload()`，設定 script 逾時；Appium 左緣右滑**不會**觸發 Safari 上一頁，造成上一頁檢查假通過 → 每情境先校正，無效改按 Safari 返回鍵；未登入首頁自動導向 Google 與寫 cookie 搶時間（Pixel Tablet 失敗）→ 先在 `/api/health` 寫 cookie；新增平板 `android-tablet`／`ios-tablet`；記錄是否進入全螢幕；工作階段一建立就登記（中斷時連排隊中的也停掉）。
- 實機結果：Pixel 10（Android 17）21/21；iPhone 18 Pro Max（iOS 27）作答鎖 15/15＋下拉 3/3＋老師結束 2/2；iPad 2022（iPadOS 27）18/18；Pixel Tablet（Android 17）作答鎖 16/16＋下拉 3/3＋老師結束 2/2。結束後無遺留簡報與工作階段。10 個工作階段共 108.98 裝置分鐘（iOS 每輪 15–19 分鐘，大多是停止階段）。
- [ ] **實機發現：Android 返回鍵先退出全螢幕**：作答中按返回鍵不會換頁（作答鎖有效），但會先離開全螢幕，學生看到「你已離開測驗畫面」10 秒倒數，需按「返回全螢幕繼續作答」。10 秒內回來不計違規。是否要讓這種情況不出現警告，待使用者決定。
- [ ] **實機發現：iPhone 與 iPad 都沒有進入全螢幕**：iPhone Safari 本來就不支援元素全螢幕；iPad 應支援，可能是只呼叫了標準 `requestFullscreen` 而沒用 `webkitRequestFullscreen`，待查。iOS 上因此沒有「離開全螢幕」的監考訊號。
  - 2026-12-15：已查明。iPad 2022（iPadOS 27）標準與 webkit 全螢幕 API 都支援；之前「沒進入」是腳本用 WebDriver click（合成事件，Safari 不當成使用者手勢）。改用作業系統層觸控按「開始測驗」後確實進入全螢幕（分支 `test/devicefarm-ipad-fullscreen`）。
- [ ] **新發現**：新帳號第一次登入時，測驗頁上先跳出「要現在設定 API key 嗎？」提示，蓋住測驗規則與「開始測驗」按鈕——第一次登入就來考試的學生也會遇到（測試腳本目前先按「暫時不設定」）。未修。

## 老師開始測驗後離開頁面（使用者詢問，2026-11-15）★ 使用者回報 bug，不計入計數

使用者詢問「老師打開測驗後離開頁面會有問題嗎？」，並要求修正及以瀏覽器測試：打開測驗、數位學生進入後老師離開畫面，超過十分鐘後讓學生離開再進入或重新整理。

- [x] **修正**（`fix/quiz-teacher-away-visibility`）：老師離開不會結束測驗，但測驗清單判斷「正在進行」要求老師主控權未過期（10 分鐘）。老師關分頁／切別份簡報／休眠超過 10 分鐘，非公開測驗就從學生清單消失，學生切回分頁、重整、重開或晚到時畫面變成「尚未儲存測驗」，題目不見也無法交卷。改為測驗進行中一律視為進行中（`getLiveActiveQuizId`），與學生重新加入的判斷一致。主控權租約可用 `SYNC_MASTER_TTL_MS` 縮短（只給測試）。docs/quiz-robustness-fixes.md #19。
- 驗證：後端 `quizzes.test.ts` GET /quizzes 相關 10/10（新增老師離開過租約的測試）；新 e2e `quiz-teacher-away.spec.ts`（老師用瀏覽器開始測驗後關分頁；5 位學生：留在原頁、切走 3 秒、重整、關分頁重開、晚到）——修正前切走回來的學生題目消失（重現），修正後 30 秒租約版 1.5 分鐘通過、**真實 10 分鐘租約版（離開 645 秒）11 分鐘通過**；重整／重開的學生依嚴格規則鎖卷，老師回來按「允許重進」後接續原答案，5 人各 1 筆正確作答，0 個 JS 例外。
- [x] **考試時間**（`feat/quiz-exam-duration`，使用者決定：預設二小時）：每份測驗新增「考試時間（分鐘）」（`exam_duration_minutes`，預設 120、1–1440），按「開始測驗」起算、結束時刻存在同步場次（`quiz_ends_at`，重啟後仍有效）；時間到伺服器自動結束測驗，效果同老師按「結束」（清掉測驗欄位、草稿自動提交），每 15 秒檢查一次，沒人輪詢也會結束。老師的學員名單與學生作答畫面顯示結束時刻。草稿查詢加 rowid 作為同毫秒的次排序。
- 驗證：後端新增 `quiz-exam-duration.test.ts` 4 項，相關測試（quiz-exam-duration、quiz-server-authority、quizzes、sync-*）逐檔執行 82/82 ×3；前端 i18n／測驗相關 165/165；新 e2e `quiz-exam-duration.spec.ts`（UI 預設 120、改 1 分鐘存檔、開始後老師離開，時間到留在頁面的學生被帶回播放頁、關掉分頁的學生草稿自動提交）通過，回歸 e2e 老師離開／作答鎖 6/6。
- 附註：後端測試檔平行執行時共用 `data/test.db`，任三個檔同時跑就會偶發失敗（修改前的程式也一樣，例如 quiz-server-authority＋quizzes＋quizEssayGrading），單檔或 `--test-concurrency=1` 穩定。

## 考場驗證碼：防止遠端作答（使用者要求，2026-11-15）★ 使用者要求，不計入計數

使用者要求：開考後老師測驗頁右方改成顯示 QR code（考試連結）和一個六位數字，學生要輸入這個數字才能按開始考試，數字每二分鐘換一次，防止有人從遠端進來考試；同時顯示現在時間，時間和數字用較大的字體。

- [x] **實作**（`feat/quiz-access-code`）：測驗設定新增「開考時需要考場驗證碼」（`require_access_code`，預設開，遠距上課可關）。開考後老師右側改為考場畫面：唯讀分享連結的 QR code、六位數驗證碼（72px）、現在時間（60px，每秒更新）、換碼倒數與考試結束時刻，可切回題目編輯。驗證碼＝HMAC(伺服器金鑰, 場次 id, 2 分鐘時段)，不另存、重啟不變；接受目前與上一時段的碼。學生規則頁需輸入六位數才能按開始，伺服器驗證通過記在 `quiz_access_grants`（同帳號換分頁也算）；未驗證者送草稿／交卷一律 403（直接打 API 也擋）；輸錯每人 8 次、每 IP 40 次後要等換碼。驗證碼只有擁有者能讀，學生的同步狀態只帶「需要／已驗證」。
- 驗證：後端新增 `quiz-access-code.test.ts` 5 項，相關測試逐檔 101/101；前端 i18n／測驗相關＋新 wiring 測試全過；新 e2e `quiz-access-code.spec.ts`（老師右側 QR／驗證碼／時鐘、字級、切換編輯；學生沒輸入或不足六位不能按、錯碼被拒、正確碼可作答交卷；遠端直接打 API 草稿／交卷／讀碼都 403；換碼後新舊碼都可用）——20 秒換碼版與真實 2 分鐘換碼版都通過；回歸 e2e 考試時間／作答鎖／老師離開 7/7。既有 e2e 與 Device Farm 測驗改為建立時關閉驗證碼。
- [ ] **待辦**：Device Farm 實機尚未跑驗證碼情境（手機輸入六位數、QR 掃描）。
- [x] **延長 30 分鐘按鍵**（`feat/quiz-exam-extend`，使用者要求）：`POST /sync/quiz/extend`（擁有者、測驗進行中），結束時刻往後 30 分鐘（從現在起最多 24 小時）並寫入資料庫；按鈕在考場畫面結束時刻旁與學員名單「自動結束」旁，學生畫面經輪詢同步更新。驗證：後端延長測試（學生 403、未開考／時間已到 409、資料庫同步）；e2e「老師按延長 30 分鐘」兩個位置各 +30 分、學生畫面同步。
- [x] **修正：考場畫面驗證碼不會換**（同分支）：重抓排程綁在 `expires_at` 變化上，同一時段內重抓後排程停止，畫面停在舊碼、約 4 分鐘後學生輸不進去。改為每次抓完都排下一次（換碼時刻、最多 15 秒）。由 e2e 真實 2 分鐘換碼檢查抓到（先前通過是剛好在換碼前開始）；加 wiring 測試防回歸。
- [x] **學生離開畫面時老師名單換底色**（`feat/quiz-away-highlight`，使用者要求）：學生最後一筆離開紀錄尚未返回且未交卷時，老師學員名單該列改為玫瑰紅底色＋紅框並標「離開畫面中」，回來後恢復。驗證：`isStudentAway` 單元測試、前端 tsc；新 e2e `quiz-away-highlight.spec.ts`（切走時該列 `data-away` 與底色改變、另一位不變，回來後恢復）通過。
- [x] **修正：學生明明回來了，老師端仍顯示「尚未返回」**（`fix/quiz-leave-return-lost`，使用者回報）：(1) 回來時的「已返回」回報只送一次，失敗（手機從背景切回、網路未恢復）就丟掉，之後的進度回報也不帶離開紀錄 → 改為失敗以退避重送（最多 12 次），一般進度回報也帶最新離開紀錄；(2) 監考元件的事件 effect 依賴會隨測驗頁 callback 變新的 handleLeave／handleReturn，離開期間一重繪就重掛事件並清掉離開狀態，回來被略過、寬限違規也不計 → 改用 ref 呼叫、只依 phase；離開期間被鎖卷時回來仍補上返回時間。驗證：e2e `quiz-away-highlight.spec.ts` 新增「回來時回報失敗一次」情境（修正前失敗、修正後通過）；回歸 e2e 作答鎖／老師離開／考試時間／考場驗證碼 7/7；前端相關測試通過（順帶修正 `proctorExemption.test.ts` 過時的 regex）。
- [x] **學員全螢幕一屏顯示 50 人**（`feat/quiz-students-fullscreen-dense`，使用者要求）：全螢幕名單由兩欄改為自動排滿欄數（每卡至少 10.5rem：1280 寬 7 欄、1920 寬 10 欄）；名字獨佔一行完整顯示（可換行、不截斷）；進度條縮到最寬 3rem；「離開畫面中」與離開次數併到名字那一行（離開時間清單改為滑鼠提示）；標題區縮小。驗證：新 e2e `quiz-students-fullscreen.spec.ts`（API 模擬 50 位學生，含長名字、離開紀錄、離開中，1280×720 與 1920×1080 都在一屏內、名字未截斷、進度條 ≤ 48px）通過；離開底色 e2e 通過；前端相關測試 47/47、tsc 通過。
- [x] **修正：離開後重新載入被鎖，老師允許重進、學生回來後仍顯示「尚未返回」**（`fix/quiz-leave-closed-on-reload`，使用者回報）：舊頁面留下的未返回離開不會有人補。進度回報改帶 `page_loaded_at`（作答頁打開時刻），伺服器把更早開始、仍未返回的離開以該時刻補上返回時間（`closeLeavesBeforePageLoad`），新頁面自己的離開不受影響。驗證：後端單元測試＋相關 3 檔 17/17、前後端 tsc；e2e `quiz-away-highlight.spec.ts` 新增此情境（修正前失敗、修正後通過），已列入 e2e 測試並記入 docs/quiz-robustness-fixes.md #21。
- [x] **60 人同時上線考試模擬（demo16 進行中的測驗 76）**（`test/live-quiz-load`，使用者要求）：新增 `e2e/scripts/live-quiz-load.ts`，兩輪各 60 位學生（LT-11～LT-130，30 秒內陸續進場，手機尺寸、Chrome 假相機）經分享連結→自動進測驗→考場驗證碼→作答→交卷：兩輪都 60/60 完成、伺服器 60 份無重複、0 個 JS 例外、0 個超過 3 秒的 API。
- [x] **學生看到完成畫面後關分頁會遺失監考錄影 → 上傳進度與請勿關閉提示**（`fix/quiz-upload-progress`，使用者要求）：上傳改用 XMLHttpRequest 回報進度。交卷後錄影上傳中，畫面頂端固定顯示「監考錄影上傳中 NN%，請勿關閉此頁面」（另有重試倒數、失敗提示），上傳中關頁瀏覽器會確認，傳完完成畫面顯示「已上傳，可以關閉」。問答題拍照：拍了沒上傳提醒按上傳；上傳中顯示進度條與「請勿關閉頁面」，傳完後顯示伺服器處理中。驗證：新 e2e `quiz-upload-progress.spec.ts`（限速 40 KB/s 看到百分比上升、關頁確認、傳完提示；拍照提醒與進度）；前端相關 144/144；回歸 e2e 9/9。
- [x] **XHR 上傳沒帶分享 token：分享連結進來的學生錄影與拍照上傳全部 403**（`fix/xhr-upload-share-token`，60 人重跑時發現，上一項造成的回歸）：`installShareTokenFetch` 只包 fetch，上傳改用 XMLHttpRequest 後沒有 `x-makeslide-share-token`；私人簡報經分享連結作答的學生錄影 0/60。`postFormWithProgress` 改為自己帶 token。驗證：新單元測試 `uploadShareToken.test.ts`（修正前 2/3 失敗）；demo16 60 人重跑：前端完成 60/60、伺服器交卷 60 份且每份 5 題齊全、畫面與伺服器不一致 0 人、錄影 60/60（完成畫面後 0.5～1.0 秒傳完）、老師名單 60 人皆「已交卷 5/5」。
- [ ] **待修：前端主程式未壓縮**：`index-*.js` 2.1 MB 以未壓縮傳送，60 人同時開頁中位 12.6 秒、最慢 23 秒。
- [ ] **待清：測試資料**：測驗 76 該場次有 LT-01、LT-02、LT-11～LT-135、LT-141～LT-200 的交卷紀錄與錄影（共 187 人），待使用者決定是否刪除。
- [x] **修正：60 人同時作答時交卷少題、老師名單顯示作答中**（`fix/quiz-attempt-stale-snapshot`，使用者回報）：交卷快照每次改答案都先 await 代碼查詢（兩個 API）才寫入，回應慢時亂序完成、舊快照蓋新快照，交卷送出舊答案（60 人中 33 人少 1～4 題，學生畫面全部答完）；代碼查詢還沒回來時快照是空的，交卷直接略過。進度回報同樣亂序，交卷前的舊回報晚到把名單翻回作答中。修正：答案同步寫入快照、代碼每場查一次；進度回報依序送出；伺服器有正式作答就維持已交卷，交卷本身也把名單標成已交卷。驗證：後端新測試＋e2e `quiz-submit-latest-answers.spec.ts`（代碼查詢延遲 0.3～3 秒）修正前皆失敗；回歸 e2e 13/13；demo16 上 60 人重跑：交卷與畫面不一致 0 人、名單 60 人皆 5/5 已完成。
- [x] **修正：老師離開超過 10 分鐘後伺服器重啟，進行中的測驗被結束**（`fix/quiz-survives-restart-with-expired-master`，部署時在 demo16 實際發生）：重啟後第一次從 DB 還原場次時，`clearPersistedMasterIfExpired` 因主控權租約過期連 quiz_mode／active_quiz_id 一起清掉，學生 share-join 409、草稿未自動提交。測驗進行中改為保留場次。新後端測試修正前失敗；sync／quiz 相關 35 個測試檔全過。測驗 76 已因此在 12:50 被結束，需要時請老師重新開始。
- [x] **壓測工具**：`e2e/scripts/live-quiz-setup.ts`（`test/live-quiz-setup`）以 loadtest-teacher 建立測試簡報、複製測驗設定並開考，跑完 `--cleanup` 刪除，不動真實測驗；`live-quiz-load.ts` 加入「交卷內容與畫面不一致」檢查。
- [x] **Device Farm 拍照上傳情境 `essay-photo`**（`test/devicefarm-essay-photo`，使用者要求）：開啟 App 內相機、按系統權限對話框、拍兩張、上傳；權限對話框不算離開；老師端拿得到照片。Pixel 11 Pro XL（Android 17）實機：按了「Allow this time」→「While using the app」、相機 480×640 有畫面、沒有離開倒數或鎖卷、上傳成功、老師端 2 張 JPEG、無離開紀錄（照片全黑：機房手機鏡頭被遮住）；開相機時會退出全螢幕。iPhone 18 Pro Max：腳本校正上一頁時退回 /api/health，沒進到測驗（已修腳本，未重跑）。
- [ ] **待辦：Device Farm iPhone 重跑 `essay-photo`**（約 15～19 裝置分鐘）。

## 從試卷 PDF 新增測驗（使用者需求，2026-11-16）★ 使用者需求，不計入計數

使用者需求：在「自動測驗生成」頁新增「從 PDF 新增測驗」——自動把 PDF 分題，逐題依單選／多選／問答加入測驗；後續要求「提供依原配分的選項，不要更改原始配分」。

- [x] **後端**：`POST /api/pdfs/:id/quizzes/import-pdf`（`routes/pdfs/quiz-import-pdf.ts`、`services/quizFromPdf.ts`）。PDF 限 20 頁、20 MB；每頁同時給 LLM 文字層（pdfjs）與頁面圖片（pdftoppm 100 dpi → JPEG），掃描卷與公式亂碼的文字層也能分題。提示詞要求依原卷順序、不增不漏；題型參考全卷作答說明（例：「除了標單選的外都是多選」）；有 (a)(b) 小題且各自配分時拆成獨立題並保留共用敘述；選項去掉 (A)/B./Ｃ、代號（`stripOptionLabel`，`1.5` 這類小數不會被誤刪）；選項保留原順序不打亂；有答案卷照答案卷，沒有就由 AI 作答並回傳 `ai_answered_ids`；配分照原卷回傳不換算。不存檔，題目回到編輯器由老師確認後儲存。
- [x] **前端**：測驗編輯器新增「從 PDF 匯入題目」按鈕＋配分選單（依原卷配分（不更改，預設）／換算成 100 分／平均分配，`lib/quizPdfImport.ts`）。題目接在現有題目後面（取代空白的預設題、id 不重複），標題仍是預設時改成試卷名稱；訊息列出 AI 判斷答案的題號、超過 50 題的提醒。
- [x] **滿分可超過 100**：每題都有自訂分數時，測驗滿分＝各題加總（如 115），存檔不再拒絕；只有部分題目有分數時維持「其餘平分 100 分、加總不得超過 100」。作答分數上限、成績單合計改夾在 `quizFullMark`，作答後的總分顯示改為「{score} / {滿分}」，分數超過的錯誤訊息說明兩種規則。舊測試（加總 160 被拒、夾到 100）改為部分題目有分數的情境。
- [x] 測試：後端新增 `quiz-import-pdf.test.ts`（分題正規化、選項代號、配分照原卷、50 題上限、路由送出每頁文字＋圖片、403、超過 20 頁 422 且不呼叫 AI、115 分可存、部分有分數超過 100 被拒、成績單不砍到 100），相關（quizzes、quiz-score-sheet、quizScoring*、quiz-results-csv）66/66；前端新增 `quizPdfImport.test.ts`，quiz／i18n 相關 125＋86 通過；前後端 tsc 通過。
- [x] **實測**（demo16，`ZXVloaUh3d`「期中考範圍」，使用者提供的 `2026_mid_term.ipynb - Colab.pdf`，5 頁）：約 45 秒匯入 20 題——選擇題 10 題（第 6 題標「單選」為單選，其餘依卷首說明為多選）、計算／證明題拆成 11(a)(b)、12、13(a)(b)、14、15(a)(b)(c)、16 共 10 題問答題；配分照原卷（5×10＋10、5、10、5、5、10、3、3、4、10＝115）；選項代號已去除、LaTeX 正常顯示。試卷沒附答案，20 題都標為 AI 判斷；抽驗選擇題 9 題答案正確，第 7 題 (E)「用誤差更新」語意模糊需老師判斷。未代為儲存（題目留在編輯器）。
- 分支 `feat/quiz-import-from-pdf`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 16:01 自動重新載入。
- **未做**：題目附圖只以文字描述並註明「附圖見原試卷第 N 頁」，不會把圖片放進題目（題目格式不支援圖片）；超過 20 頁的試卷要分批匯入；本機 master 沒有可用的 LLM key，未在本機用真實 LLM 跑過（實測在 demo16）。

## 試卷 PDF 匯入：問答題小題不拆開、漏標配分（使用者回報，2026-11-16）★ 使用者回報，不計入計數

使用者回報：問答題有子題時，請不要分成兩題。

- [x] **修正**：提示詞改為問答題的 (a)(b) 小題整題保留成一題——題幹放大題敘述與所有小題（分行、保留標號），配分為小題加總，參考答案依小題分段並標各小題配分。
- [x] **連帶發現**：重跑期中考時第 10 題原卷沒標「(5%)」，AI 照規則留空，測驗變成部分有分數（滿分回到 100），其餘 105 分讓存檔被擋。修正：提示詞要求漏標時沿用同類題目的配分；前端在「依原卷配分」模式下若仍有匯入題沒分數，訊息列出題號請老師補上（`unscoredImportedNumbers`）。
- [x] 測試：`quiz-import-pdf.test.ts` 檢查提示詞要求小題不拆開、6/6；`quizPdfImport.test.ts` 新增漏標提醒；前後端 tsc、i18n 測試通過。demo16 實測同一份期中考：16 題（11(a)(b)→第 11 題 15 分、13→10 分、15→10 分），第 10 題補為 5 分，全部有配分、合計 115，儲存按鈕可用、無超過 100 的警告。
- 分支 `fix/quiz-pdf-keep-subquestions`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端。tsx watch 這次又沒反應（touch 也無效），確認唯一在線的同步場次是測試用的測驗頁（無進行中測驗）後 kill MainPID 完整重啟，約 35 秒恢復。
- **注意**：第一次同步時檢查到一個在線場次卻仍接著同步了（指令串沒有在檢查後停下）；那是「期中考範圍」測驗頁、沒有進行中的測驗，未造成影響。

## 拍照批改紙本答卷（使用者需求，2026-11-16）★ 使用者需求，不計入計數

使用者需求：可以用手機拍問答題答卷，自動找姓名和學號、自動評分，然後存成一份作答記錄。

- [x] **後端**（`routes/pdfs/quiz-paper-sheets.ts`、`services/paperAnswerSheet.ts`）：兩步。① `POST /quizzes/:quizId/paper-sheets`（老師限定）上傳一位學生答卷照片（最多 10 張），一次視覺 LLM 呼叫找出姓名、學號（只留英數字轉大寫）、讀卷上的選擇題答案（例如卷首答案格，字母轉選項索引）、依題目／參考答案／配分逐題評問答題（沿用老師的評分指示），結果暫存一小時回傳 token，**不寫入**。② `POST …/paper-sheets/:token/confirm` 老師確認或更正姓名學號後才寫入；`GET …/paper-sheets/match?student_id=` 讓前端在老師改學號時重新比對。分兩步是因為學號讀錯若剛好是別人的學號，自動併入會蓋掉那位學生的問答題成績。
- [x] **寫入規則**：依學號找這份測驗的既有作答——有線上作答就把問答題成績併入那一份（線上的選擇題答案不動、補上姓名）；沒有就在「紙本答卷」場次（`paper-<quizId>`）建立作答，選擇題答案用卷上讀到的並計分；同一位學生重拍覆寫紙本那一份。每題問答題都附整份答卷的照片，老師可在問答題閱卷面板看照片、改分數。新增 `quiz_attempts.student_name`／`quiz_essay_answers.student_name`（手寫姓名），作答歷史、問答題列表、成績單 CSV 沒有帳號名稱時顯示它。重新閱卷的提示詞加上「照片含其他題目時只評本題」。
- [x] **前端**：「問答題閱卷」面板上方新增「拍照批改紙本答卷」（`components/PaperSheetGrader.tsx`）：手機直接開相機（`capture=environment`，可多拍幾張），上傳前縮成長邊 2000px；顯示 AI 讀到的學號／姓名（可改，改了會重新比對並顯示「併入線上作答／覆寫紙本／新增」）、卷上的選擇題答案、各問答題分數與評語、合計；「確認並存檔」後清空，可接著拍下一份，下方列表自動重新載入。
- [x] 測試：後端新增 `quiz-paper-sheets.test.ts`（學號正規化、字母轉索引、分數夾在滿分、找不到的題目 0 分；確認前不寫入、非老師 403、併入線上作答時選擇題不動、token 只能用一次；新學生建立紙本作答並計選擇題分數、更正學號、顯示手寫姓名、重拍覆寫不重複），相關後端 65 項、前端 i18n／quiz 86 項通過，前後端 tsc 通過。
- [x] **實測**（demo16，已存的期中考測驗 id 83，用印刷字模擬的兩頁答卷）：正確讀出學號 B11223344、姓名林小美、10 題選擇題答案；6 題問答題評分合理（11 題 15/15、12 題 6/10、13 題 10/10、14 題 0/10、15 題 9/10、16 題空白 0/10，合計 40/65），比對結果「新增一份紙本作答」。只做第一步、按「放棄」，資料庫確認沒有寫入。AI 在第 14 題的評語指出題目本身有問題：$I-P$ 投影到的是左零空間 $N(A^T)$ 而不是 $N(A)$。
- 分支 `feat/paper-answer-sheet-grading`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 16:42 自動重新載入並完成 `student_name` 欄位遷移。
- **未做**：沒用真正手寫答卷測過（只有印刷字模擬）；按「放棄」只清前端，伺服器暫存的照片要等一小時後下一次拍照時才刪；學號只比對這份測驗作答的代碼，不比對帳號設定的 USER_CODE；已存的紙本作答沒有刪除功能（重拍同學號會覆寫）。

## 紙本答卷：手機拍、電腦訂正；成績依學號分組（使用者需求，2026-11-16）★ 使用者需求，不計入計數

使用者需求：手機拍照後，其他電腦也同步顯示拍進的照片，讓老師在電腦上訂正評分；顯示所有歷史評分、依每個學號分開；平常只顯示學號列表和總分。

- [x] **待確認答卷改存資料庫**：新增 `quiz_paper_sheets`（pending→saved／discarded），取代原本只在記憶體、只有拍照手機拿得到 token 的暫存；伺服器重啟不會遺失，也不再一小時過期。新增 `GET …/paper-sheets`（列出待確認）、`GET …/paper-sheets/:token/photo/:index`（照片）、`DELETE …/paper-sheets/:token`（放棄並刪照片）。確認時可帶 `essay_scores`，和 AI 不同的分數存成老師分數；確認以 `UPDATE … WHERE status = 'pending'` 搶占，兩台裝置同時存檔時後到的整筆交易撤回並回 404。
- [x] **前端**：拍照區塊只負責拍照上傳；新的「待確認答卷」（`PendingPaperSheets`）每 5 秒輪詢，任何裝置拍的都會出現：看照片（點開原圖）、改學號姓名（即時重新比對併入／新建）、逐題改分數（顯示「AI 原本給 N 分」）、合計即時更新、確認存檔；放棄要按兩次（會刪照片）。
- [x] **成績依學號分組**：新增 `GET …/student-results`（`quiz-student-results.ts`）——每一份作答（線上、紙本，含只有問答題的）依學號分組（沒學號依姓名），每份附選擇題／問答題／總分與是否有未評的問答題（算法同成績單 `buildQuizScoreSheet`），新到舊。問答題閱卷面板改成學號列表（學號、姓名、最新總分／滿分、作答次數），點開才看每一次作答的明細與各題照片、AI 分數、老師評分；改分數或重新閱卷後總分自動更新，面板開著時每 10 秒重抓（其他裝置存的也會出現）。題目顯示「第 N 題」而不是內部 id。問答題列表 API 多回 `session_id`／`client_id` 以便對回作答。
- [x] 測試：`quiz-paper-sheets.test.ts` 新增 2 項（另一台裝置列得到待確認、讀照片、非老師 403、改分數只有改過的存成老師分數、手機晚到的存檔 404、放棄後列表清空且照片刪除；student-results 依學號分組、新到舊、選擇＋問答＝總分、老師分數優先、未評標記、紙本來源），共 5/5；相關後端 61、前端 169 項通過，前後端 tsc 通過。
- [x] **實測**（demo16 期中考 id 83，兩個分頁模擬手機與電腦）：手機分頁上傳模擬答卷後約 7 秒，未操作的電腦分頁自動出現待確認答卷（2 張照片、學號姓名、各題分數）；電腦上把第 14 題改成 5 分，顯示「AI 原本給 0 分」、合計 44/65；放棄需按兩次，放棄後列表清空、資料庫狀態 discarded。學生成績列出既有的 2 位（使用者稍早用舊流程存的 B1428004、B1428008），點開顯示「紙本 選擇題 21.75 ＋ 問答題 30 ＝ 51.75」與各題照片。未動到使用者的記錄。
- 分支 `feat/paper-sheets-shared-review`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 17:18 自動重新載入並建立 `quiz_paper_sheets`。
- **未做**：「歷史評分」解讀為每位學生在這份測驗的每一次作答（不同場次、線上與紙本）；同一份作答被重拍覆寫或重新閱卷時不保留舊分數的版本。即時同步用輪詢（5 秒／10 秒），不是推播。

## 學生成績點開後逐題顯示答案與照片（使用者需求，2026-11-16）★ 使用者需求，不計入計數

使用者需求：點下學號後，要顯示每一題的答案和照片。

- [x] `student-results` 每份作答多回 `answers`（學生選的選項）與 `question_scores`（依題目順序的每題得分，未評的問答題為 null）。
- [x] 問答題閱卷面板點開學號後，每一次作答依測驗順序列出全部題目：題號、題型、題目（Markdown／LaTeX）、得分／該題滿分；選擇題顯示學生作答（✓／✗、未作答）與正解；問答題顯示 AI 分數、評語與老師評分欄（可改分）。紙本答卷的照片是整張答卷，改為在該次作答上方顯示一次，不在每題重複；線上作答的問答題照片仍附在各題。面板改收 `questions`（原 `questionIds`）。
- [x] 測試：`quiz-paper-sheets.test.ts` 檢查 `answers`、`question_scores`（含未評問答題為 null）5/5；前端 i18n／quiz 169 項、前後端 tsc 通過。demo16 實測點開 B1428004：16 題依序列出、2 張答卷照片在上方、選擇題顯示作答與正解、問答題顯示分數評語。
- 分支 `feat/student-results-per-question`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 17:29 自動重新載入。
- **發現、待使用者決定**：B1428004 的紙本答卷上沒有選擇題答案（全部「未作答」），卻得到選擇題 21.75 分——多選題逐選項給分，空白時「不該選的沒選」也算對。對紙本答卷（卷上完全沒有選擇題答案）是否應改成選擇題不計分／計 0 分，等使用者決定。

## 選擇題與問答題分別計分；照片中沒有選擇題則不計分（使用者需求，2026-11-16）★ 使用者需求，不計入計數

使用者需求：請將選擇題和問答題分別計分；照片中沒有選擇題則不要計分。起因：紙本答卷 B1428004 卷上沒有選擇題答案，卻因多選題逐選項給分（不該選的沒選也算對）拿到選擇題 21.75 分。

- [x] **計分規則**（`buildQuizScoreSheet`）：每份作答分成 `choice_total`、`essay_total`；一題選擇題都沒作答時 `choice_total` 與各選擇題分數為 null＝未作答、不計分；有作答時漏答的單題仍算 0（保留原「不留空」的用意）。另回 `choice_max`／`essay_max`。
- [x] **各處套用**：成績單 CSV 新增「選擇題（N 分）」「問答題（N 分）」小計欄（未作答留空）；`student-results` 改用這兩個小計並回各自滿分；問答題閱卷面板學生列表改為「選擇題 x / 50　問答題 y / 65」並列（選擇題未作答顯示「選擇題 未作答」），點開每題時選擇題顯示「這次只有問答題，沒有選擇題作答」；確認紙本答卷時卷上沒有任何選擇題答案則作答分數存 NULL。
- [x] **既有資料**：`db.ts` 啟動時把「紙本場次、answers_json = '{}'」作答的已存分數清成 NULL（可重複執行）；demo16 影響 3 筆（B1428004、B1428008、B1428014，原本都存 21.75），其他作答不動。
- [x] 測試：`quiz-score-sheet.test.ts` 新增「分開計分、選擇題完全未作答不計分」，原「未作答給 0」改為部分作答時漏答給 0；CSV 預期值加上兩個小計欄；`quiz-paper-sheets.test.ts` 新增「只有問答題的紙本答卷選擇題為 null、空白多選題不得分」，`student-results` 回逐題分數。相關後端 65＋6、前端 169 項與前後端 tsc 通過。demo16 實測：3 位學生皆顯示選擇題未作答、問答題 30／24／50（滿分 65），點開每題選擇題顯示 — / 5。
- 分支 `fix/separate-choice-essay-scores`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 17:35 重新載入並清掉 3 筆舊分數。
- **未做**：線上作答若有作答但某些多選題空白，仍照原規則逐選項給部分分數（使用者只要求「沒有選擇題就不計分」）；「歷史紀錄」以外沒有另做合計總分顯示（兩部分並列，未加總）。

## 問答題「修正評分標準」加儲存按鈕（使用者回報，2026-11-16）★ 使用者回報，不計入計數

使用者回報：修正評分標準輸入後應該記下來；請加上一個儲存按鍵。

- [x] **原因**：評分標準只有按「以此標準重新閱卷」才會寫進 `quiz_sets.grading_instruction`；只打字就關面板會遺失，之後拍照批改的答卷也讀不到。
- [x] **修正**：新增 `PUT /quizzes/:quizId/grading-instruction`（只存、不重評，不動 `updated_at` 以免測驗列表跳動）。面板加「儲存評分標準」按鈕（內容沒變時停用），旁邊顯示「尚未儲存」／「已儲存，之後的評分都會沿用」／失敗訊息；關閉面板時若還有未存的內容也會存。說明文字改為說明儲存與重新閱卷的差別。
- [x] 測試：`quiz-paper-sheets.test.ts` 新增「單獨儲存評分標準、重開面板讀得回、下一份拍照批改的提示詞帶著它、非老師 403」，7/7；前端 i18n 43 項、前後端 tsc 通過。demo16 實測：輸入後顯示「尚未儲存」→ 按儲存 → 資料庫寫入 → 重新整理後仍在；測完已清空並存回原本的空值。
- 分支 `fix/save-grading-instruction`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端；tsx watch 又沒反應，確認沒有進行中的測驗後 kill MainPID 重啟（約 30 秒）。

## 學生成績列表可修改學號與姓名（使用者需求，2026-11-16）★ 使用者需求，不計入計數

使用者需求：請提供修改學號和姓名之方法。

- [x] **後端**：`PATCH /quizzes/:quizId/students`（`quiz-student-results.ts`），帶這位學生的每份作答（session_id／client_id），把學號（只留英數字轉大寫）與姓名寫進 `quiz_attempts` 與其 `quiz_essay_answers`。紙本作答的 client_id 一併改成 `paper-<新學號>`（之後用新學號重拍才會覆寫同一份）；新學號已有別的紙本作答時回 409、整筆不變。`student-results` 每組多回 `has_account`。
- [x] **前端**：學生成績每一列右側加「修改」按鈕，展開學號、姓名欄（預填目前值）、儲存／取消；有多份作答時提示「會套用到這位學生的 N 份作答」；有登入帳號的學生姓名以帳號為準、姓名欄停用只能改學號。存檔後列表重新載入。待確認答卷在存檔前本來就可以改學號姓名。
- [x] 測試：`quiz-paper-sheets.test.ts` 新增「更正學號姓名套用到作答與問答題、紙本 key 跟著換、非老師 403、新學號已有紙本作答時 409 且不變、student-results 回 has_account」，8/8；前後端 tsc、i18n 通過。demo16 實測：7 位學生每列都有「修改」，打開 B1228007 預填學號、姓名可輸入，按取消未改資料。
- 分支 `feat/edit-student-id-name`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端自動重新載入。

## 投影片管理「刪除」改為刪除所有選取的頁面（使用者回報，2026-11-29）★ 使用者回報，不計入計數

- [x] 縮圖以 Ctrl/Shift 多選後，「刪除」改為刪除所有選取的頁面（沒選取時仍只刪目前頁），按鈕顯示選取頁數。確認框列出每一頁的頁碼與逐字稿前 40 字。由頁碼大到小逐頁刪除，避免重新編號刪錯頁；不能刪光所有頁；中途失敗會顯示已刪幾頁並重新載入。多選提示文字改為「重生或刪除」。
- 前端 tsc 通過；未做瀏覽器實測。
- 分支 `feat/delete-selected-slides`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端（僅前端變更）。

## 「從大綱新增多頁投影片」把目前頁與前後三頁送給 LLM（使用者需求，2026-12-01）★ 使用者需求，不計入計數

- [x] 原本送的是開頭 2 頁＋插入點前後各 5 頁，整段截到 8000 字（會先截掉插入點之後的頁），也沒告訴 LLM 哪一頁是目前頁，所以「把這一頁拆成三頁」只能用猜的（截圖中 AI 挑了「最後提到的」內容）。改為送目前頁＋前後各 3 頁，目前頁標明「使用者說的『這一頁』就是此頁」，其後加插入點標記；每頁各自截到 2500 字；空白頁也列出並註明沒有文字。對話與直接產生大綱兩處 prompt 都寫明插入頁碼。
- 驗證：後端 tsc；addPagesOutline＋add-pages 三支測試 28/28（新增 3 組：前後三頁的範圍與標記、簡報邊界、逐頁截斷）。prompt-language 的 1 個失敗在 master 上相同（cutoutDetect 等 4 檔，與此無關）。
- 分支 `feat/add-pages-neighbor-context`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（僅後端變更）。

## AI 導師面板「根據對話新增頁面」（使用者需求，2026-12-13）★ 使用者需求，不計入計數

- [x] 「AI 導師問這一頁」面板的追問按鈕下方新增「📑 根據對話新增頁面」（只有可編輯簡報的人看得到，有導師對話或輸入框有字才可按）。按下後把導師對話（逐則截到 3000 字、整段超過 9500 字時從最舊的開始省略）＋輸入框裡的需求（沒輸入時用「把對話重點整理成新投影片」）組成第一則訊息，直接開啟既有的「從大綱新增多頁投影片」對話框、進入 AI 大綱對話並自動送出；之後可照原介面繼續追問、修改大綱、開始生成，插在目前頁之後。對話框中第一則顯示為「（附上 AI 導師對話 N 則）＋需求」；大綱對話超過後端 20 則上限時保留第一則與最近的訊息。
- 驗證：前端 tsc；新增 `tutorAddPagesSeed.test.ts` 5 條，連同 i18n 等相關測試 167/167。未做瀏覽器實測。
- 分支 `feat/tutor-add-pages`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端（僅前端變更）。

## 新增多頁可「只新增頁面與圖片」，逐字稿與語音之後一次產生（使用者需求，2026-12-13）★ 使用者需求，不計入計數

- [x] 「從大綱新增多頁投影片」確認大綱步驟新增勾選「只新增頁面與圖片（先不產生逐字稿與語音）」（瀏覽器記住上次選擇）。勾選時 `POST /add-pages-from-prompt` 帶 `images_only: true`，任務畫完圖就結束、跳過逐字稿與語音；任務狀態多 `imagesOnly`，完成訊息與預覽卡片標明「逐字稿稍後產生」，關閉後投影片管理顯示提示。投影片管理在有頁面沒有逐字稿時出現「🎙 產生逐字稿與語音（N 頁）」：選取所有沒有逐字稿的頁（不含集合連結頁；只缺語音的頁不列入，避免蓋掉既有講稿），開啟既有「重新生成」對話框並預先只勾逐字稿＋語音，確認後同一批產生（講稿整批寫、前後連貫）。MCP `add_pages_from_outline` 也接受 `images_only`。
- 驗證：前後端 tsc；後端新增 `add-pages-images-only.test.ts` 2 條，add-pages 相關 30/30；前端新增 `missingNarrationPages.test.ts` 2 條，相關 206/206。未做瀏覽器實測、未實際跑一次只產圖的任務。
- 分支 `feat/add-pages-images-only`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 13:01 自動重新載入。

## AI 產生 React 頁面輸出被截斷而失敗（使用者回報，2026-12-13）★ 使用者回報，不計入計數

- [x] `IKXBCnJ4pf` 第 15 頁「用 AI 產生 React 頁面」失敗，錯誤為「Generated code must assign the component to window.SlideComponent」。查 LLM 請求紀錄：帳號的 OpenAI 額度用完（429）→ 自動改走系統 OpenRouter `openai/gpt-5.5`，兩次嘗試都用滿 `max_completion_tokens` 4000（`finish_reason: length`，輸出 1.2～1.4 萬字），JSX 寫到一半被截斷、沒寫到最後一行，驗證才報這個誤導的錯；第二次重試還被要求「補上 window.SlideComponent」，同樣被截斷。兩次共花約 $0.27。修正：輸出上限改為 16000（推理模型會先用掉部分 token 思考）；system prompt 要求程式碼精簡（約 200 行內、重複區塊用 `.map()`）；被截斷時改以「輸出超過長度上限，請精簡重寫」重試、不再回傳整段截斷內容；兩次都被截斷時丟 `ReactSlideTruncatedError`，前端顯示「AI 產生的程式碼太長，寫到一半被截斷，請把描述縮小後再試」。
- 驗證：後端 tsc；新增 `react-slide-truncated-output.test.ts` 3 條（本機假串流伺服器：截斷後重試成功並檢查上限與重試訊息、兩次截斷丟截斷錯誤、一般驗證失敗維持原行為），React 相關 42 條中 39 通過，`react-slide-conversion.test.ts` 3 條失敗在 master 上相同（424，與本次無關）。未代使用者重新產生該頁。
- 分支 `fix/react-slide-truncated-output`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（僅後端變更），後端 18:17 自動重新載入。

## 更換底圖改用貼上（使用者需求，2026-12-13）★ 使用者需求，不計入計數

- [x] 元素分頁「🗔 更換底圖」不再直接開檔案選擇器，改為展開貼上面板：自動聚焦的虛線框可按 Ctrl+V／⌘V 或右鍵「貼上」，也可拖放圖片；另有「📋 從剪貼簿貼上」（async Clipboard API，瀏覽器拒絕時提示改按 Ctrl+V）與「📁 選擇檔案…」備援。貼上後先顯示預覽，按「確認更換底圖」（或 Enter）才套用（照舊先存元素草稿再換圖），Esc／取消關閉。貼上框會攔住事件，不會同時被頁面層的 Ctrl+V 加成圖片元素。剪貼簿取圖邏輯抽到 `lib/clipboardImage.ts`，與頁面層貼上共用（支援直接的圖片檔與 HTML 內 `<img>` 的 data URL／網址）。
- 驗證：前端 tsc；新增 `clipboardImage.test.ts` 4 條通過。未做瀏覽器實測。
- 分支 `feat/replace-base-paste`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端（僅前端變更）。

## 大綱不一定要制式條列（使用者需求，2026-12-13）★ 使用者需求，不計入計數

- [x] 使用者在 `IKXBCnJ4pf` 以自訂／編輯過的大綱新增多頁，22:25、22:26 兩次都失敗於「每頁至少需要標題與 2 個重點」（只認 `-`/`•`/`*` 開頭的行）。`parseOutlineText` 放寬：每頁一行標題＋至少 2 行內容即可，內容可以是條列、編號（`1.`、`(1)`、`①`）或直接寫的句子；另外認得 `## 標題`、`Slide N:`、`第 N 頁：`、`**標題**`、`標題：` 與 `---` 分隔。沒有空行時，條列之後的一般行（或在 `-` 條列之後的編號行）仍視為下一頁標題，舊的緊湊格式照常可用。錯誤訊息改為「每頁要有一行標題，下面至少 2 行內容，各頁之間空一行」，手動模式說明同步更新。
- 驗證：後端 tsc；`addPagesOutline.test.ts` 新增 3 條（純句子、單行內容仍被捨棄、markdown／編號標題混合），11/11；add-pages 相關 33/33。使用者那份大綱沒有留存（未進 LLM 紀錄），無法用原文重跑。
- 分支 `feat/outline-relaxed-bullets`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端，後端 22:31 重新載入。

## 大綱含數學式被拆成很多頁（使用者回報，2026-12-13）★ 使用者回報，不計入計數

- [x] `IKXBCnJ4pf` 22:44 新增多頁一次插入 11 頁（第 18–28 頁，使用者在第一張圖後取消）。原因：大綱是一題 SVD 例題，段落之間空行、中間夾多個 `\[ … \]` 顯示數學式；上一版放寬條件後，每個空行分隔的段落都被當成一頁，`\[` 成了標題、矩陣的每一列成了內容，一題拆成 11 頁。修正 `parseOutlineText`：顯示數學（`\[ … \]`、`$$ … $$`、`\begin{…} … \end{…}`）收成一行、永遠跟著所在頁；沒有明確頁標記時，以數學式、條列或句尾標點（。，. 等）開頭的段落視為上一頁的延續，只有標題還沒有內容時下一段也併入；有 2 個以上明確標記（`Slide N:`、`##`、`第 N 頁`、`**粗體**`）或 `---` 時只依標記分頁、空行只是間距。新增 `POST /api/pdfs/:id/add-pages-outline-parse`（只解析、不呼叫 LLM），確認大綱步驟即時顯示「這份大綱會新增 N 頁」與各頁標題／行數，按鈕顯示「開始生成（N 頁）」，解析不到任何頁時不能開始。
- 驗證：前後端 tsc；`addPagesOutline.test.ts` 新增 3 條（以使用者例題重建的數學式大綱為 2 頁、明確標記下空行不分頁、只有標題的段落併入下一段），新增端點測試 2 條；相關 31/31。已插入的第 18–28 頁（1 張已出圖、10 張 pending）未代為刪除。
- 分支 `fix/outline-math-blocks`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端，後端 22:49 重新載入。

## 大綱有 Slide 標記時只依 Slide 分頁（使用者需求，2026-12-13）★ 使用者需求，不計入計數

- [x] 只要大綱任何一行是 `Slide:` 或 `Slide N:`（冒號必須有，可包在 `##`、`**` 裡），就只用這些行分頁：兩個標記之間的空行、`##` 小標、`---`、數學式、一般段落都屬於同一頁；`Slide 3:` 單獨一行時下一行當標題；有標題且至少 1 行內容就成頁；第一個標記之前的文字略過。沒有 Slide 標記才沿用前一版規則（`##`／`第 N 頁`／粗體標記、空行分段＋延續判斷）。`Slides:` 或句中出現的 Slide 不算標記。手動模式說明同步補上。
- 驗證：後端 tsc、前端 tsc；`addPagesOutline.test.ts` 改寫 1 條、新增 2 條，相關 31/31。
- 分支 `feat/outline-slide-marker-only`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端，後端 23:00 重新載入。

## 平板往下滑跑出網址列被當成離開測驗（使用者回報，2026-12-15）★ 使用者回報，不計入計數

- [x] 觸控為主的裝置（`pointer: coarse`）在作答中退出全螢幕、但頁面仍可見且沒失焦（往下滑跑出網址列）時，不再算離開、不倒數：上方顯示不遮作答的提示「已退出全螢幕，點畫面任一處回到全螢幕」，下一次點畫面就回到全螢幕。真的切到別的 App 仍有 blur／visibilitychange，照常計算；桌機退出全螢幕照舊算離開。純邏輯 `isBenignFullscreenExit()`（`lib/quizProctor.ts`）。順帶把相機豁免後的「點畫面回到全螢幕」改聽 `pointerup`——觸控的 `pointerdown` 不算使用者手勢，`requestFullscreen` 會被拒。
- 尚未在實體平板驗證；若平板往下滑同時觸發 blur（例如拉出通知欄），仍會算離開。
- 驗證：前端 tsc；新增 2 條測試，監考相關 23/23。
- 分支 `fix/proctor-tablet-fullscreen-swipe`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端（純前端改動）。

## 測驗全螢幕：桌機鎖 Esc、平板改用主畫面 App 作答（使用者需求，2026-12-15）★ 使用者需求，不計入計數

- [x] 桌機 Chrome／Edge 進入全螢幕後以 Keyboard Lock API 鎖住 Esc：按一下不會退出，長按才會（防誤觸，擋不住刻意離開）；離開作答階段解除。Firefox／Safari 不支援，照舊。
- [x] manifest 加 `display_override: ["fullscreen", "standalone"]`，從主畫面圖示開啟沒有網址列，往下滑不會退出全螢幕；`index.html` 加 `mobile-web-app-capable` meta。
- [x] 主畫面 App 一律從首頁開啟，所以測驗規則頁記下測驗路徑（`lib/installedApp.ts`，12 小時有效，作答結束即清除），App 裡顯示「回到測驗」（`InstalledAppQuizResume`，瀏覽器分頁不顯示）。平板／手機在瀏覽器裡作答時，規則頁提示加入主畫面。
- 限制：Android 安裝的 App 與 Chrome 共用 localStorage 與登入，「回到測驗」可用；iPad／iPhone 主畫面 App 的儲存與登入和 Safari 分開，需要重新登入，也讀不到記下的測驗。iOS 主畫面 App 只有 standalone，沒有網址列但不是真全螢幕。老師若裝了 App 也會以全螢幕開啟。尚未在實體平板驗證。
- 驗證：前端 tsc；新增 `installedApp.test.ts` 4 條，監考相關 31/31。
- 分支 `feat/proctor-keyboard-lock-pwa-fullscreen`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端（純前端改動）。

## iPad 作答改善：webkit 全螢幕、加入主畫面直接開到測驗（使用者需求，2026-12-15）★ 使用者需求，不計入計數

- [x] 新增 `lib/fullscreenCompat.ts`（`webkitRequestFullscreen`／`webkitFullscreenElement`／`webkitfullscreenchange`／`:-webkit-full-screen`），監考全面改用，舊版 iPadOS Safari 也能進入全螢幕並收到退出事件。
- [x] iOS 在測驗頁暫時拿掉 manifest：Safari「加入主畫面」改記目前的測驗網址（含分享 token），從圖示開啟直接進到這份測驗、沒有網址列，不必靠讀不到的「回到測驗」。離開測驗頁就放回。規則頁改顯示 iOS 專用的加入主畫面說明。
- 限制：iOS 主畫面 App 的登入與 Safari 分開，沒有分享 token 的測驗要在 App 裡再登入一次；iPhone 不支援元素全螢幕；Safari 是否在按「加入主畫面」時才讀 manifest 尚未在實機確認。
- 驗證：前端 tsc；新增 `fullscreenCompat.test.ts` 5 條，監考相關 36/36。
- 分支 `feat/proctor-ipad-fullscreen-homescreen`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端（純前端改動）。

## Device Farm iPad 實測：全螢幕與加入主畫面（使用者要求，2026-12-15）★ 使用者要求，不計入計數

- [x] 新增情境 `ipad-fullscreen`：記錄全螢幕 API 環境、以作業系統層觸控按「開始測驗」、全螢幕中從最上緣往下滑、iOS 測驗頁是否拿掉 manifest、Safari「加入主畫面」後從圖示開啟。
- [x] 修正腳本：`gotoSite()` 只比網域，iOS 返回校正把頁面留在 `/api/health` 時誤以為已到達而不導覽（前兩輪因此失敗）；改為路徑也要對，並確認真的到了測驗頁。
- 實測結果（iPad 2022、iPadOS 27，6/6 通過）：測驗頁已拿掉 manifest、顯示 iOS 加入主畫面說明；開始作答後進入全螢幕（Safari 顯示「Swipe down to exit」）；往下滑沒有離開倒數、沒有鎖卷、答案仍在、老師端 0 筆離開紀錄。往下滑後畫面被拉到下半部、露出桌布，但頁面仍回報在全螢幕中。
- [ ] 未完成：「加入主畫面」第一次在全螢幕中找不到分享按鈕；改在開始作答前做之後，Device Farm 40 分鐘內都沒有可用的 iPad，待重跑 `npm run test:device -- --devices ios-tablet --scenarios ipad-fullscreen`。也要確認往下滑後畫面會不會彈回。
- 費用：iPad 3 輪。
- 分支 `test/devicefarm-ipad-fullscreen`，以 `--no-ff` merge 回 master（只動 devicefarm/，demo16 不需重建）。

## 課後報告「最容易答錯的題目」加複製按鈕（使用者需求，2026-12-16）★ 使用者需求，不計入計數

- [x] 報告摘要的 hardest_questions／question_stats 多回 `options`、`answer_indices`、`explanation`；每題右上角加「複製」，把題目、(A)(B)… 選項、答案與解析複製到剪貼簿（舊後端只複製題目）。
- [x] 順手修正「複製摘要」失敗時仍顯示「已複製」（把結果物件當成 boolean）。
- 驗證：前後端 tsc；前端 reportSummary 10/10、後端 report 相關 27/27（各新增測試）。
- 分支 `feat/report-copy-hardest-question`，以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端，後端已確認重新啟動。
## 課後輔導測試：開始前可選擇是否包含多選題（使用者要求，2026-12-02）★ 使用者要求，不計入計數

- [x] 開始練習的主題選擇畫面新增「包含多選題」勾選框（預設不勾，行為與原本相同）。勾選後出題提示詞改要求回傳 `correct_indices`，整輪約三分之一為多選題（二到三個正解），題幹不得寫出正解個數。
- [x] 資料：`tutor_quiz_sessions.allow_multi`；`tutor_quiz_questions.correct_indices_json`／`answered_indices_json`（僅多選題填寫）。`correct_index`／`answered_index` 仍寫入第一個，所以既有「已作答」查詢、使用記錄與合併測驗記錄都不必改；舊資料一律視為單選題。
- [x] 判分：集合完全相同才算對（不部分給分、與順序無關），共用純函式 `normalizeAnswerIndices`／`isSameAnswerSet`。單選題送多個答案回 400；沒勾選多選題的練習若模型多給正解，只留一個。作答端點同時接受舊的 `answer_index` 與新的 `answer_indices`。
- [x] 前端：多選題顯示「多選題」標籤與「可選多個答案」提示，選項可勾選多個（沿用 `toggleAnswerIndex`）；作答後逐選項標示，選錯的標紅、漏選的正解標綠。使用記錄逐題列出所有選擇與所有正解。
- 驗證：前後端 `tsc`＋`vite build`；後端新增 3 組路由測試（多選完整集合判對且不外洩正解、重整還原、部分選對判錯、未勾選時維持單選並擋多個答案）與 3 組純函式測試，課後輔導相關後端測試 73/73；前端相關測試 28/28、i18n 43/43。未做瀏覽器實測，也未實際呼叫 LLM 確認多選題的比例。
- 分支 `feat/tutor-quiz-multi-select`，以 `--no-ff` merge 回 master（尚未同步 `worktree/demo16`）。

## 課後輔導測試：多選題比例提高到一半（使用者要求，2026-12-02）★ 使用者要求，不計入計數

- [x] 勾選「包含多選題」時，多選題比例由約三分之一提高到約一半。做法改為後端逐題抽籤（`pickQuestionType`，`TUTOR_MULTI_QUESTION_RATIO = 0.5`），在出題 user 訊息加上「本題題型：單選題／多選題」；system 提示詞不再寫比例。原因：每題都是獨立的 LLM 呼叫，模型看不到整輪題型分布，在提示詞寫比例並不可靠。勾選框說明文字同步改為「約一半」。
- 驗證：前後端 `tsc`；新增 1 組純函式測試（抽籤邊界、提示詞帶入題型、未指定時不帶），課後輔導相關後端測試 67/67。未實際呼叫 LLM 確認模型遵守指定題型。
- 分支 `feat/tutor-quiz-multi-half`，以 `--no-ff` merge 回 master（尚未同步 `worktree/demo16`）。

## React 頁面的程式在全螢幕收不到點擊與按鍵；MCP 說明互動頁寫法（使用者回報，2026-12-18）★ 使用者回報，不計入計數

- [x] **原因**：全螢幕的兩個 `SlideRenderer` 都沒有傳 `interactive`，React 頁的 iframe 一直是 `pointer-events: none`；一般面板只在有 `data-ms-href` 連結時才開放。按鍵則完全沒有路徑進到 sandbox。
- [x] **滑鼠**：新增 `reactSlideWantsInput()`，程式碼裡有點擊、滑鼠或按鍵處理（或有連結）就算互動頁，在沒有檢視元素、沒有繪圖、沒有選取區域時拿到滑鼠。一般面板和全螢幕兩種版面都套用。
- [x] **按鍵**：沿用 custom-script 動畫的宣告式協定。投影片用 `MS_CAPTURE_KEYS([...])`／`MS_RELEASE_KEYS()` 宣告，播放器把宣告的鍵以真正的 `KeyboardEvent` 送進 sandbox，Escape 永遠保留給播放器。焦點在投影片裡時，沒宣告、也沒 `preventDefault()` 的 keydown 會送回播放器，換頁和 Esc 照常運作。`registerCustomScriptFrame` 新增初始 `active`，避免一般面板與全螢幕兩份互相關掉。
- [x] **MCP 說明**（使用者追加要求）：`set_page_react_slide` 新增「互動頁面」一節，說明點擊與按鍵的寫法、範例、自動換頁會等待、匯出只看初次渲染等限制。`generate_page_react_slide` 註明它只產生靜態頁。設計文件新增 §10.4。
- 驗證：前後端 `tsc`；前端相關測試 98/98（新增判斷函式、按鍵 payload、active 登記、sandbox 文件內容等測試）；後端新測 3 條（說明內容、範例能通過檢查並編譯），`mcp-react-slide` 14/14。用 Playwright 在真實 Chromium 載入 sandbox 文件，確認點擊、轉送進來的按鍵（`onKeyDown` 和 `window` 都收到）、送回未處理的鍵都正確。**尚未**在完整 app 的全螢幕實測。
- 未做：AI 生成的系統提示詞仍要求靜態元件（使用者的文字覆寫要套在固定的 DOM 上），所以互動頁要用 `set_page_react_slide` 手寫。
- 分支 `fix/react-slide-fullscreen-input`，2026-12-19 以 `--no-ff` merge 回 master。

## 問答題批改顯示完整答案，並說明得分與扣分的點（使用者要求，2026-12-24）★ 使用者要求，不計入計數

- [x] **後端**：新增 `essayFeedback.ts`，由學生上傳照片、重新閱卷、拍照批改紙本答卷共用。模型分欄回傳完整答案、得分的點、扣分的點（各附分數）與總評，後端組成 Markdown 存進原本的評語欄位，不改資料庫。有參考答案時以它為準、只有重點時補成完整答案；紙本答卷沒作答的題目也會列出完整答案。回覆長度上限同步調高（單題 6000、整份答卷 16000 tokens）。
- [x] **前端**：問答題閱卷面板與待確認紙本答卷的評語改用 `MarkdownMath` 顯示，標題、條列與公式會正常呈現。
- 驗證：前後端 tsc；後端相關測試 49/49（新增 3 條）。未實際呼叫 LLM，也未做瀏覽器實測。
- 限制：已評過的作答仍是舊評語，要按「以此標準重新閱卷」才會更新；線上完全沒上傳照片的題目不經 AI，不會有完整答案。
- 分支 `feat/essay-grading-full-answer`，2026-12-24 以 `--no-ff` merge 回 master。

## 測驗歷史紀錄合併問答題成績（使用者回報，2026-12-25）★ 使用者回報，不計入計數

- [x] **原因**：同一份作答的選擇題存在 `quiz_attempts`、問答題存在 `quiz_essay_answers`，歷史紀錄只讀前者。
- [x] **後端**：`GET /quizzes/:quizId/attempts` 對老師多回每份作答的 `essay_answers`。交了問答題、選擇題沒交的學生也列出來（id 為負、score 為 null）。
- [x] **前端**：每列顯示選擇題、問答題與總分，未評完會標示，平均改用總分；展開可看每題問答題的分數、照片與評語，紙本答卷的照片只顯示一次。關閉「問答題閱卷」時會重抓還開著的歷史紀錄。選項統計不計入只有問答題的列。
- [x] **學生也看得到（使用者追加要求）**：學生在歷史紀錄看得到自己的問答題最後分數、評語與照片。評語含完整答案，所以只在測驗已公開、且沒有正在進行時才回傳；不含 AI 原始分數、老師改分與逐項修正紀錄。照片路由放行本人（依登入帳號比對）。編輯器的「公開給學生」與參考答案說明同步更新。
- 限制：紙本答卷若沒有併入有登入帳號的線上作答，就沒有帳號可比對，學生看不到（不用學號比對，因為代碼是自己填的，可以冒用）。
- 驗證：前後端 tsc；後端相關 58/58、前端測驗相關 144/144、i18n 43/43；新增 e2e `quiz-history-essays.spec.ts`（老師與學生畫面、開考中學生拿不到）通過並看過截圖。
- 分支 `feat/quiz-history-essays`，2026-12-25 以 `--no-ff` merge 回 master。

## 工作記錄

| 日期 | 工作內容 | 分支 |
|------|---------|------|
| 2026-09-07 | （使用者要求）註冊後首個畫面（API key 引導對話框）的語言切換鈕改為一鍵選定工作語言：原本只改本機的介面語言、不動內容語言也不寫回帳號，而設定頁載入時以伺服器值為準回寫 localStorage，所以一進設定頁就被蓋回中文。新增 `lib/languageChoice.ts` 的 `applyLanguageChoice`：介面與內容語言一起設成所選語言並 PATCH 寫回帳號設定，先本機再伺服器，伺服器失敗不影響已切換的畫面。驗證：新增 3 條單元測試、前端 tsc 通過 | feat/onboarding-language-sets-both（已 merge 回 master） |
| 2026-09-07 | （使用者要求）設定頁只顯示所選供應商的欄位：AI 分頁原本把四家 API key、base URL、model、講者與整段 audio.cpp 設定一次列出約 40 個欄位。改成以四個供應商下拉的選擇決定顯示——金鑰／base URL 跟任一角色，LLM model 跟 LLM 下拉，TTS model／講者／引擎跟 TTS 下拉，備援算有選；規則抽成純函式 `providerFieldVisibility.ts`。state 與存檔 payload 不動，藏起來的值照樣保存。另加「顯示所有供應商的設定欄位」勾選框，因為語意搜尋的 embeddings 固定用 OpenAI key，沒選 OpenAI 的人也得有地方填。驗證：新增 5 條單元測試、既有 save 測試照過、前端 tsc 通過 | feat/settings-provider-fields（已 merge 回 master） |
| 2026-09-07 | （使用者要求）AI 導師改用**發問者自己的** API key：使用者發現沒設 key 也能用導師，查出 [server.ts](backend/src/server.ts) 的 `resolveAccountIdForRequest` 讓所有帶 `:id` 的請求都跑在簡報 `owner_sub` 的帳號情境下（對 pipeline／regenerate 是刻意設計），而導師路徑 `/api/pdfs/:id/pages/:n/ask` 也帶 `:id`——於是任何讀得到簡報的人（含分享連結）問導師，花的都是擁有者的 key、每週額度與計費。改成把守門與 `streamChatText` 包進 `runWithAccountId(askerAccountId, …)`，沒 key 回 400 `API_KEY_MISSING`（前端既有的 `parseErrorBody` 已會轉成「請先設定 API key」對話框，前端不必改）。`toolContext.accountId` 刻意仍用擁有者——唯讀工具靠它比對 `owner_sub` 授權讀取，換人會讓導師查不到跨頁資料。新增 3 條測試（讀者沒 key 被擋／讀者有 key 時模型收到讀者的 model id／擁有者照樣可用），前兩條先驗證在修正前會失敗。驗證：後端 tsc 全綠、導師相關 36/36、測驗與權限 146/146、完整套件 2122 項 2093 通過，26 個失敗與 master 基線逐字相同。 | fix/tutor-uses-asker-key（已 merge 回 master） |
| 2026-09-07 | （使用者回報缺陷）修好手機首次進入設定頁的破版：412px 手機上設定頁 `scrollWidth` 為 954px（溢出 542px），行動瀏覽器因此把 layout viewport 撐大、整頁看起來被縮放且能左右拖，`fixed` 定位的 API key 提示卡片也跟著跑到畫面外。真因是分類側欄 `<aside>` 作為單欄 grid item 沒有 `min-w-0`，track 取了內容的 min-content——六個 `min-w-44` 按鈕橫排，而 `overflow-x-auto` 不縮小 intrinsic size（桌機因為 track 固定 `16rem` 而看不出來）。補上 `min-w-0` 後六個分類都回到 412px。另修兩處同情境問題：對話框在橫拿手機（640×360）比視窗高且外層無捲動容器，「暫時不設定」按不到（外層 `overflow-y-auto`＋內層 `my-auto`）；設定頁 header 標題折兩行把右側連結也擠成兩行（窄畫面縮一級字＋`whitespace-nowrap`）。新增 2 條 `@mobile` e2e 並先驗證其在修正前會失敗。驗證：typecheck 全綠、前端 1147/1147、mobile e2e 6/6、桌機 settings e2e 3/3。 | fix/settings-mobile-overflow（已 merge 回 master） |
| 2026-09-05 | 修好「後端測試 process 永遠不退出」（承接上一輪記下的待辦，但**上一輪的歸因是錯的**）：原本記為 `worker/regenerate.ts` 的 `persistRegenerateJob` 遇到 `FOREIGN KEY constraint failed` 沒正確結束——那個錯誤其實已被 catch 並 log，只是剛好是最後一行輸出而看起來像卡在那。真因是 `export-job.ts` 與 `batch-export.ts` 兩個 module-level 的 5 分鐘清理 `setInterval` 沒有 `.unref()`，它們清的只是記憶體中的 job Map，卻讓 event loop 永遠有 handle；因為路由是 `buildApp()` 內 `await import()` 載入的，**全部 136 個會 buildApp 的測試檔都會掛住**，而非原本點名的兩個。查法：patch 全域 `setTimeout`／`setInterval` 記錄建立堆疊，在 `app.close()` 後印出仍存活的 timer，直接指到那兩行。修法補上 `.unref()`（與 `server.ts` rescan timer、`page-operations.ts` SSE keep-alive 的既有慣例一致）。新增 `process-exits-after-import.test.ts`：spawn 一個 child 建立並關閉 app、斷言它自己退出；**第一版探針只 `import server.ts` 是無效的**（路由動態載入，拿掉 `unref` 也照樣通過），改為真的 `buildApp()` 後實測「拿掉會失敗、補回來會通過」。驗證：後端 tsc 全綠、原本掛住的兩檔 23/23 且正常退出、export 相關 29/29、**後端全套從無限掛住變成 37 秒跑完 2071 項（2043 通過、25 失敗）**，25 個失敗逐一核對皆為既有無關失敗，並切回未修的 master 抽樣重跑得到完全相同的結果。 | fix/export-timers-block-process-exit（已 merge 回 master） |
| 2026-09-03 | （使用者要求）全螢幕模式的頁面評論標記改為可點擊查看：原本 💬 只是靜態標記（外層 `pointer-events-none`），要讀內容得離開全螢幕回側邊欄。改成可點按鈕（`pointer-events-auto`＋`stopPropagation`，比照旁邊的 🗳 按鈕）並顯示則數、有未解決留言時加脈動外環；新增 `FullscreenCommentsPanel.tsx`，以 `useFullscreenPageComments` 走既有 `listPageComments`（帶 share token，分享連結觀看者也讀得到）載入本頁留言，徽章則數與面板共用同一份狀態不重抓，面板未解決在前列出作者／相對時間／`MarkdownMath` 內容、已解決者淡化刪除線，附重新整理與關閉；全螢幕刻意只做唯讀（新增／編輯／解決仍在側邊欄）。換到沒有留言的頁面自動收合面板。新增 8 個 `play.fullscreen.comments*` i18n 鍵（zh-TW／en）並納入既有 PlayPageFullscreen locale 測試清單。驗證：前端 tsc＋vite build 通過、前端全套 1065/1065 | feat/fullscreen-comment-badge（已 merge 回 master） |
| 2026-08-23 | 修好使用者回報＋截圖的「設定生成風格」對話框按「開始生成」報 `String must contain at least 1 character(s)`：追到 `TTS_VOICES_BY_PROVIDER.audiocpp` 一直是空陣列，本機語音選單只剩一個空字串的「使用設定中的聲音」選項，而這個空字串撞上後端 `z.string().min(1)` 驗證被拒。使用者追問「audiocpp 其實有 speaker 列表，為什麼沒有被使用」後查出：`AUDIOCPP_QWEN3_VOICES`（本專案 audio.cpp 用的 Qwen3-TTS CustomVoice 9 個內建 speaker）早就存在，卻只接給了設定頁的 `AudioCppVoiceField`，沒有回頭接進每份簡報可選音色的 `TTS_VOICES_BY_PROVIDER`。修法：(1) 把清單接上，並讓「使用設定中的聲音」改成固定顯示（不只在清單為空時），使用者可在挑 speaker 與繼承預設間選；(2) 放寬 `/start` 與 `PATCH /tts-settings` 的 `tts_voice` schema，移除不必要的 `min(1)`；(3) 意外抓到獨立 bug：`isSupportedVoiceByProvider` 對 audiocpp 誤用 Gemini 音色清單比對，選真正的 speaker 送出仍會被 400 拒絕，已加上 audiocpp 短路；(4) 修正一句過時文案。測試過程中在**未改動的原始 master 程式碼**上也重現「`provider-availability.test.ts`／`upload-pipeline-control-permission.test.ts` 因 `worker/regenerate.ts` 一個背景 job 未正確處理錯誤而讓 process 卡住不退出」的既有問題（與本次改動無關，已記入未完成項目），用 `--test-timeout` 限時重跑確認兩檔全部 23/23 子測試（含 `/start`、tts_voice 相關）皆通過。驗證：前後端 tsc 全綠、前端 vite build 成功、前端測試 1059/1059、上述兩檔子測試 23/23。 | fix/audiocpp-voice-list（已 merge 回 master） |
| 2026-08-22 | 新增 MCP `upload_slide`（使用者追問「upload_txt 能否先不產生簡報，讓 agent 先傳素材」後決定新增）：查證 `upload_txt` 本來就不會馬上生成，但空窗期完全無法掛素材——`pages` 資料列要等 `define_prompt` 觸發 pipeline 分頁後才建立，`define_prompt`／`/start` 也沒有任何檔案輸入管道。確認使用者要的效果是「AI 生成每頁圖片時參考素材」後，發現大綱裡的 `Slide N:` 編號不保證等於最終頁碼（`splitTextWithLlm` 可能整份重新規劃），無法做「這張圖給第 N 頁」的精準綁定。使用者裁示：`upload_slide` 大綱直接傳結構化 JSON（陣列索引＝最終頁碼，不會被 AI 重排）。新增 REST `POST /api/pdfs/from-slides`：依陣列順序直接建立 `pages` 資料列＋寫入 `figures.json`（以真正 page_number 為 key）與 `split-figure-map.json`（identity mapping）存放每頁參考圖。**關鍵發現**：`pipeline.ts` 既有的「重用既有分頁」分支本來就會讀這些檔案並把參考圖傳給 AI 生圖，`pipeline.ts`／`renderTextPagesWithLlm.ts` 零修改；也因沿用同一套 `figures.json` 格式，上一輪的 `get_page_figures`／`set_page_figure_selection` 直接對這些素材生效。新增 `upload-slide.test.ts`（4 組，REST）與 `mcp-upload-slide.test.ts`（7 組，真實 stdio），並額外驗證 pipeline 會用到的資料組裝邏輯（`loadSplitPageFigureMap`／`getFigureReferencesForPages`）確實查得到參考圖。`docs/mcp-guide.md` 同步（工具數 41→42）。驗證：後端 tsc、新測試 11/11、相關既有測試 25/25 無回歸、後端全套 2020 項（23 失敗與上一輪核對過的既有無關失敗同一批）。 | feat/mcp-upload-slide（已 merge 回 master） |
| 2026-08-22 | 新增 MCP 頁面圖表素材工具（使用者提問「MCP 有沒有上傳/檢查投影片素材的功能」後決定補齊）：確認播放頁編輯區「圖表素材」分頁（`extractPdfFigures` 自動從來源 PDF 抽取、供 `regenerate_page_image` 挑參考圖，使用者只能勾選排除、無法上傳新增）只有 REST API 與網頁前端支援，`mcp-server.ts` 完全沒有對應工具。新增 `get_page_figures`／`set_page_figure_selection`／`save_page_figure_image` 三個工具，純包裝既有 `GET/PUT /api/pdfs/:id/pages/:n/figures[/selection]`、`GET /api/pdfs/:id/figures/:figureId/image` 端點，後端路由未動；工具說明明講圖表無法手動上傳。新增 `mcp-figures.test.ts`（8 組，真實 stdio transport）。`docs/mcp-guide.md` 同步（工具表＋工具數 38→41）。驗證：後端 tsc、新測試 8/8、`mcp-*.test.ts` 71/71、`*figure*.test.ts` 無新增失敗、後端全套 2009 項（23 失敗皆為既有無關的環境相依失敗，已逐一核對） | feat/mcp-page-figure-tools（已 merge 回 master） |
| 2026-08-19 | 查修「切到 CGU Air 後 AI 動畫還是用 OpenAI」（使用者回報並附截圖）：**查證結論是切換其實已生效**——該帳號的動畫呼叫確實以 gpt-5.6 打 CGU Air，但 gateway 額度已用盡、每次都回 429 `credit_balance_exhausted`，且錯誤文案是上游 OpenAI 的原文（帶 platform.openai.com 儲值網址），而 custom-script SSE 端點把真實錯誤吞掉、只回泛用的「Failed to generate custom-script animation code」——看不到原因的失敗＋OpenAI 字樣的錯誤，自然被解讀成「還在用 OpenAI」。兩個修正：(1) 新增 `describeLlmFailure()`（仿既有 `describeImageEditFailure` 模式）把常見可行動的失敗（額度用盡／金鑰無效／金鑰未設定／模型不存在／rate limit／逾時／連不上）分類成固定的消毒中文字串——刻意不轉述 provider 原始訊息（OpenAI 的 401 會帶 API key 前綴、gateway 錯誤可能洩漏內部 URL），端點回錯時**指名 provider**（「CGU Air：LLM 服務額度已用盡，請儲值或改用其他 LLM 供應商」）——「額度用盡」不說是誰的額度，對剛切換 provider 的人反而是誤導；(2) LLM request/response log 補記 `provider` 欄位——OpenAI 與 CGU Air 的預設模型同名（gpt-4o-mini），光看 model 欄位無法回答「這通打到誰」，而那正是本案的關鍵問題。**驗證**：在該帳號情境下實跑 `streamChatText` 打 CGU Air 的真實 429 → 分類出正確訊息且 log 記到 `provider: cgu-air`；單元測試 llm-failure-message 9/9（含 gateway 真實回應 body）、llm-provider-failover 10/10、animationCustomScript 8/8、tsc 通過。`page-animation.test.ts` 在 master 上同樣卡死（既有環境問題：多個 dev server 佔著 DB），非本次回歸。查證中另發現兩個待辦（多 process 設定快取不同步、LLM log 路徑假設 cwd）已記於未完成項目。 | fix/animation-ai-error-transparency（已 merge 回 master） |
| 2026-08-19 | 修好「浮動視窗會被 header 擋住」（使用者回報並附截圖）：分離出去的編輯視窗是 `fixed z-[135]`，而播放頁 header 是 `z-[1000]`——把視窗拖到畫面上緣，整段標題列連同「⤓ 靠回原位」的按鈕就沉到 header 底下，看起來像視窗壞了，而且**收不回來**。使用者自己拖去哪的視窗就該待在哪：視窗改成 `z-[1010]`，浮在 header 之上。有兩層必須跟著移動才不會反過來出問題：(1) 元素編輯面板 `z-[140]`→`z-[1020]`，它標註的就是這個視窗底下的投影片，被蓋住就沒得看；(2) header 裡的快捷鍵對話框原本 `z-50`，被 header 自己的 `z-[1000]` stacking context 封住——寫多大的 z-index 都只在那個 context 內比較，於是一個帶全螢幕遮罩的對話框會被編輯視窗蓋掉一半，改成 portal 到 `<body>` 並用 `z-[1100]`（與 `AnimationEditorTab` 既有的做法一致）。**驗證**：Playwright 實跑——分離視窗、拖到 y=30，該點最上層的元素就是視窗自己的標題列；把 z 改回 135 同一個測試會命中 `<header>`（先重現失敗再修）。新增的 e2e 留在 `playback.spec.ts`，另加 4 組原始碼層級單元測試把「編輯視窗 > header、面板 > 編輯視窗、對話框 > 全部」這個相對順序釘住——問題是跨檔案的相對關係，任何一邊單獨改動都會再壞一次。前端 1059/1059（新增 4）、tsc＋vite build、播放頁 e2e 8/8。 | fix/detached-editor-above-header（已 merge 回 master） |
| 2026-08-18 | 新增「只有動畫」的進入點 `#/preview/:id?page=N`（使用者要求：可直接指定播放的頁面和動畫、不顯示其它部份）：播放頁做不到這件事——頁首、面板、控制列每一張截圖都會拍到，播放狀態也只能靠按鈕驅動、按鈕一換位置自動化就壞。新頁面只渲染投影片與它的動畫。`?effect=<id>` 只播其中一個效果，且**保留原本的 start 時間**（把它挪到 0 會把人正要看的時間行為藏起來）；指定不存在的效果會明講，因為空白畫面跟壞掉的動畫長得一模一樣。播放用單純的 rAF 時鐘而不是 `<audio>`：這個頁面不播語音，走音訊元素只會把自動播放政策與「音檔不存在」那條失敗路徑拖進唯一該單純顯示動畫的地方。另有 `?loop=1` 重播、`?hud=1` 角落顯示秒數，以及 `[data-preview-state="done"]` 讓自動化**等狀態而不是 sleep**。**截圖驗證抓到一個真的問題**：全域的 API key 對話框整個蓋住預覽頁——那正是這個進入點要避免的事（自動化拍到的會是對話框），已在 `/preview/` 路由下停用全域對話框。MCP `get_page_preview_url` 預設改指向這個路由（`bare: false` 才給完整播放頁），並把 effect/loop/hud 帶過去、對不存在的 effect id 先擋下來。**驗證**：用打包後的前端＋stub 後端在 Chromium 實跑——全頁預覽播到 done（2.50s、2 個效果）、單一效果只剩 1 個效果且時鐘確實在走（0.27→2.30）、找不到的效果顯示對應訊息、頁面上 header 與 button 皆為 0；MCP 端另測 bare 的各種選項組合與兩種錯誤。前端 1055/1055（新增 8 組預覽純函式）、後端 mcp-animation 18/18、前後端 tsc＋vite build。 | feat/bare-animation-preview（已 merge 回 master） |
| 2026-08-18 | 新增 MCP `get_page_preview_url`：回傳一個可直接在瀏覽器開啟、停在指定頁面的播放頁網址（使用者要求，供 Playwright／VSCode 內建瀏覽器除錯用）。先前要除錯一段動畫只能讀 spec 然後想像結果。**兩個讓這個連結對自動化瀏覽器真正可用的預設**：(1) 預設附上**唯讀分享 token**——沒有它 Playwright 只會停在登入頁；後端對同一個 access 會重用既有 token，所以重複呼叫不會一直長出新的分享連結，`share: false` 可退出。(2) 新增播放頁參數 **`?autoplay=1`** 並預設開啟——否則自動化那端得自己找播放鍵、按鈕換位置就壞掉。autoplay 的難點在**時機**：`playPause` 的無語音分支會檢查動畫總長，太早呼叫等於按了個空的，所以條件抽成 `shouldStartAutoplay()` 放在其他播放規則旁邊並測起來（要嘛語音可用、要嘛動畫長度已算出；只觸發一次；已在播就不再按，否則下一輪 effect 會把剛啟動的頁面按成暫停）。工具會**先讀該頁動畫**再組網址，頁碼錯誤會直接說，而不是回一個開起來空白的連結，回覆也會講明這一頁是不是動畫頁、有幾個效果。前端是 HashRouter，所以路徑放在 `#` 之後。**驗證**：用 stub 後端 spawn 真正的 MCP server——URL 可解析、走 hash 路由、帶對 page/autoplay，分享 token 含需跳脫的字元也能正確還原；`share: false` 時完全不會打 share API。前端 1047/1047（新增 2 組 autoplay 條件）、後端 mcp-animation 18/18（41 個工具）、前後端 tsc＋vite build。 | feat/mcp-page-preview-url（已 merge 回 master） |
| 2026-08-18 | 還原「MCP 啟動指令加 fallback」那次修改（使用者告知：先前抓不到 `raw.githubusercontent.com` 是 **GitHub 網站當時的問題**，不是指令的問題）：`curl … && exec …` 那段回到原始版本。**保留**另一項修正——本地 checkout 用的 `npx --prefix … tsx src/mcp-server.ts` 改為絕對路徑，那是使用者自己實測拿到 ERR_MODULE_NOT_FOUND、我也在無關的 cwd 下重現過的真缺陷，與 GitHub 無關。順帶把執行期寫在 repo 根目錄的暫存檔 `.tmp-<deck>-page-<n>.jpg` 從版控移除並加進 `.gitignore`（它被 `git add -A` 掃進了前一個 commit）。後端 mcp-animation 18/18、tsc、實跑 MCP server 確認仍正常回應。 | revert/mcp-launch-fallback（已 merge 回 master） |
| 2026-08-17 | 修正 MCP「本地 checkout」啟動指令（使用者照抄後拿到 ERR_MODULE_NOT_FOUND）：`mcp-server.ts` 註解裡寫的是 `npx --prefix /path/to/backend tsx src/mcp-server.ts`——**這個寫法不可能成立**：`--prefix` 只告訴 npm 去哪裡找套件，**不會改變工作目錄**，所以 `src/mcp-server.ts` 是相對 MCP client 的 cwd 解析，server 在印出任何有用資訊之前就以 ERR_MODULE_NOT_FOUND 死掉。（我上一輪把這段建議原樣抄給使用者，沒有先實測——這正是「文件裡的指令也要當成程式碼驗證」的例子。）改成**兩個路徑都用絕對路徑**（`node_modules/.bin/tsx` + 檔案全路徑），那其實正是專案自己的 `mcp-animation.test.ts` 一直在用、也就是唯一被驗證過的形式；另附「不想寫死 tsx 路徑」的替代寫法（`sh -c "cd <backend> && exec npx tsx src/mcp-server.ts"`），並把「為什麼那個看起來合理的版本會失敗」寫進註解。**驗證**：在不相關的 cwd（/tmp）下實跑——文件原本的指令重現了使用者回報的 ERR_MODULE_NOT_FOUND；修正後的指令正確回應 `initialize`，`tools/list` 列出全部 40 個工具（含 `update_animation_effect`／`delete_animation_effect`）；`cd` 替代寫法同樣可行。後端 mcp-animation 18/18、tsc。 | docs/mcp-local-launch（已 merge 回 master） |
| 2026-08-17 | 修正 MCP 啟動指令在下載失敗時「靜默消失」（使用者回報「raw.githubusercontent.com 好像拿不到，導致 MCP 不會動」）：先確認狀況——匿名 `git ls-remote` 成功，所以 repo 是 public、遠端可讀（本機沙箱對 GitHub 的 429/504 只是代理限制，測不出真實可及性）；而 `origin/master` 停在使用者自己 21:39 push 的版本，**新加的兩個 MCP 工具那個 commit 還沒 push**，所以即使抓得到檔案也不會有 `update_animation_effect`／`delete_animation_effect`。真正該修的是啟動指令本身：文件推薦的 `curl … && exec npx tsx …`，一旦下載失敗 `&&` 就把 `exec` 跳過——程序沒有輸出、直接結束，MCP client 只看到「這個 server 不存在」，完全沒有線索指向「下載失敗」，這正是它表現成「MCP 不會動」而不是「抓不到檔案」的原因。改為下載到 `.new` 再 `mv` 就位、失敗時**沿用上次抓到的版本**並在 stderr 說一聲，`exec` 不再掛在 `&&` 後面。**用 stub server 實測新舊指令**：舊指令遇到 404 時 exit 22 且從未啟動 server；新指令印出提示並成功跑起上次的版本。而且實測推翻了我自己原本寫進註解的一半說法——HTTP 錯誤**不會**弄壞快取檔案（`curl -f` 不動既有檔案），`.new` + `mv` 真正防的是**傳輸中途斷線**留下的半個檔案，註解已改成實測到的版本而不是我原先的假設。順帶記錄：本地 master 目前領先 origin 4 個 commit（含兩個 MCP 工具），要走 GitHub 那條路的話需要 push。後端 mcp-animation 18/18、tsc。 | docs/mcp-launch-fallback（已 merge 回 master） |
| 2026-08-17 | MCP 補上 `update_animation_effect` 與 `delete_animation_effect`（使用者問「動畫可以用 MCP 修改嗎」後決定補齊）：原本 MCP 有 5 個動畫工具，但**只能整份覆寫**——要改一個既有效果（調 duration、換掉某個 custom-script 的 code）只能用 `set_page_animation` 把整份 spec 重打一次，最多 20 個效果、其中一個可能帶著 20 KB 產生出來的 JavaScript，漏掉一個就等於把它刪掉。`add_animation_effect` 早就是為了避開這件事而存在，這次補上缺的另外兩半。`update_animation_effect` 只需送要改的欄位：`params` **逐欄合併**（「把方框往右移」只送 `xPct`，淺層合併會順手把方框大小重設掉）、`unset` 用來**移除**欄位（合併表達不了「沒有設定」——拿掉 `exitDuration` 正是讓效果不再自動淡出的方法）、`id`/`target` 不可改、找不到 id 時**列出實際存在的 id**（agent 下一步就是挑一個真的 id）、並比照 `add_animation_effect` 一併啟用該頁動畫（改了卻不會播是最難察覺的失敗）。`delete_animation_effect` 刪掉最後一個效果時會把 `enabled` 關掉——`renderTypeForSpec()` 只看那個旗標，不關的話這一頁仍被標成 `gsap-image` 卻沒有任何效果可播，播放頁會為它多走一趟動畫路徑；**這是照著工具說明寫的測試抓出來的**（說明宣稱會變回 static-image，實際不會）。兩個操作都**內聯**在 `mcp-server.ts` 而不是 import 後端 service：這個檔案刻意是「curl 一個 .ts 就能跑」的單檔，不能碰 monorepo 的其他部分。後端 mcp-animation 18/18（新增 4 組端到端 subtest：只改一個效果且其他不動、移除欄位、拒絕未知 id/受保護欄位/空 patch、刪到最後一個變回 static-image）、tsc。（順帶記錄：這支測試在本機「跑不完」其實是**測試結束後程序不退出**，實際只跑 1.2 秒——用 `> log` 導出再讀就看得到結果。） | feat/mcp-animation-effect-edit（已 merge 回 master） |
| 2026-08-17 | 修正「第二頁無法播放，只停在一開始」（使用者回報 deck `dyp31H5T0t` 第 2 頁）：去看那一頁的資料就發現了——DB 的 `audio_path` 指著 `F8PXH9kToZ.m4a`，但**那個檔案不在磁碟上**（TTS 失敗或檔案被刪）。**有網址不等於有語音**，而這剛好落進最糟的組合：播放器把它當成「有語音的頁面」，於是一直等一個永遠不會載入的音檔的 metadata；而「無語音動畫計時器」偏偏就是因為「這頁有語音」被跳過——結果沒有任何東西在推進 `currentTime`，動畫停在第一格，按播放也沒反應（`playPause` 走有語音分支，`audio.play()` 直接失敗）。改為：**一旦這一頁的語音載入失敗過，就把它當成沒有語音**（那也正是它實際的狀態）——動畫計時器接手、`playPause` 走無語音分支、句子時間軸退回估算值。三處判斷收斂成同一個 `isPageAudioUsable()`：先前正是因為「這頁到底有沒有語音」在不同地方答案不一致，才卡成一個誰都不動的狀態。載入成功（含手動/自動重試成功）會清掉標記，所以暫時性的失敗不會變成永久，既有的重試機制照常運作。順帶一提：DB 記錄與磁碟不一致這件事本身還在（前端現在只是能容錯），若常發生值得回頭查 TTS 失敗時為什麼仍寫了路徑。前端 1045/1045（新增 3 組：檔案缺失視為無語音、失敗標記只對該頁生效、沒有網址一律不可用）、tsc＋vite build。 | fix/missing-audio-file-playback（已 merge 回 master） |
| 2026-08-17 | 修正「沒有語音時動畫不能用」（使用者回報）：只要有任何效果錨定逐字稿（`startTrigger`——**AI 產生的動畫全都是**），沒有旁白語音的頁面就**完全看不到動畫**。根因是一個閉環：就緒判斷 `shouldResolvePageAnimationSpec` 要等音檔 metadata（`duration > 0`），而無語音頁的 `duration` 是**從動畫時間軸總長回推**的，那個總長要先解析 spec 才知道，而 spec 能不能解析正是這個判斷在決定——`ready` 於是永遠是 false。判斷現在知道「這頁到底有沒有語音」，沒有就直接解析；解析所依據的時間軸改用 `estimateNarrationSeconds()`（把 `buildSentenceTimeline` 內部那套「每句朗讀秒數＋句後停頓」的估時模型抽出來共用，本來只用於縮放字幕），讓錨定逐字稿的效果仍照句子順序播放——否則它們會全部退回字面 `start`（AI 產生的每一個都是 0）而在同一瞬間一起播完。**另一個坑**：無語音頁必須**固定**用估算值、不能改用那個回推的 `duration`——拿它回頭縮放時間軸會把每個效果的 start 推後 → 動畫總長變長 → duration 再變大，每次 render 拉長一點、永不收斂（實作時先寫成會震盪的版本，模擬 render loop 才看見）。**驗證**：以 AI 會產生的那種「三句、每句一個效果、字面 start 全為 0」的 spec 模擬 render loop——修正前 `ready` 每一輪都是 false、頁面長度恆為 0（動畫永遠不出現）；修正後第一輪就解析，效果落在 0 / 1.49 / 3.43 秒（依句序），連續六輪完全相同不震盪。前端 1042/1042（新增 5 組：無語音直接解析、有語音仍要等自己的 metadata、圖片仍是前提、估算長度、估算時間軸嚴格遞增）、tsc＋vite build。 | fix/animation-without-narration（已 merge 回 master） |
| 2026-08-17 | 修改既有動畫改走 **patch**，不再每次整份重新產生（使用者要求）：一份自訂腳本很快就到 20 KB，為了「把圓形改成藍色」重新輸出全部——慢、按輸出 token 計費，而且每次重生都是一次「把原本已經對的細節弄丟」的機會。有 `previousCode` 時（也就是最常見的「調整我現有的動畫」），第二階段改請 LLM 只輸出 search/replace 片段（`<<<<<<< SEARCH` … `=======` … `>>>>>>> REPLACE`）。**刻意不用 unified diff**：行號與 hunk 標頭正是 LLM 最會寫錯的東西，而逐字引用舊內容它最可靠。套用也刻意嚴格（`backend/src/services/codePatch.ts`）：每個 SEARCH 必須在現有程式碼中**恰好出現一次**，找不到或出現多次都算失敗——猜「他指的是第幾個」正是 patch 悄悄改到錯的地方的方式；任一區塊失敗就**整個不套用**，因為半套用的結果既不是使用者原本的版本也不是他要的版本（模型輸出被截斷造成的半個區塊同樣算失敗）。失敗自動**回退**成整份重新產生，並用 SSE 說一聲（不說的話使用者只會看到「明明只改一點卻整份重寫」）；套用後的程式碼仍走與全量產生相同的 unsafe／契約／長度檢查才送 `done`。patch 的串流走**獨立事件**（`patch-delta`／`patch-done`／`patch-fallback`）而不共用 `delta`：把 patch 片段灌進程式碼編輯器會看起來像程式碼被弄壞了，前端改顯示在對話區的進行中泡泡。輸出上限 6000 tokens（全量是 24000），省下的就是這一段。**驗證**：拿那個 deck **真實的 22.6 KB 動畫**實測——逐字引用檔案的 patch 套用成功且只改動它指名的 13 個字元、其餘完全不動，而過時的 SEARCH 會被拒絕而不是猜。後端 code-patch 13/13（新，含多區塊依序套用、後一個區塊改前一個的結果、prose/markdown 包裹、找不到、出現多次、半套用、空 SEARCH、刪除、半寫完的區塊）、前端 api SSE 2/2（新，斷言 patch 不會被當成 code delta，以及 fallback 必須在整份重寫之前先送出），前端 1037/1037、前後端 tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | AI 自訂動畫編輯器可附加參考圖片（使用者要求「用 paste 或直接從 local 載入檔案」）：描述版面遠比給一張圖難，而提示詞只有 300 字上限——現在對話框可附最多 3 張圖（貼上 ⌘/Ctrl+V、拖到輸入框、或按 🖼 從本機選檔），規劃與程式碼**兩個階段**都以 vision 輸入送給模型，提示詞並要求「依圖片重現版面/位置/形狀/配色」且**不要把圖片或任何外部網址載入程式碼**（sandbox 無網路，只能用 DOM/Canvas/SVG 自己畫）。圖片在瀏覽器端先縮圖再送（最長邊 1280、重新編碼為 JPEG）：現代螢幕的一張截圖動輒數 MB，而每一輪對話都會把附圖重送一次（也重複計費）。附圖只屬於這一次請求——對話紀錄留下「（附了 N 張參考圖片）」的痕跡但**不存圖片本身**，否則會撞上每則訊息 2000 字的上限並讓 spec 膨脹。**安全**：`usableReferenceImages()` 在後端重新檢查每個附件，只放行支援格式的 inline `data:` 圖片——這個欄位的內容會直接交給模型，若放進 `http:`／`file:` 網址，「附加圖片」就變成「叫伺服器去抓你指定的東西」（透明 PNG 轉 JPEG 會變黑，因此縮圖時先填白底）。**驗證**：Chromium 實跑——從本機選一張 3000x1800 PNG 與真正的 paste 事件，兩條路都得到 1280x768 的 JPEG data URL，且把瀏覽器實際產出的那串 data URL 餵給後端驗證函式會被接受（確認前後端兩邊的格式檢查一致，不是各寫一套 regex 各自過關）。前端 1035/1035（新增 4 組縮放/格式）、後端 animation-reference-images 5/5（新，含遠端網址/SVG/超大圖一律拒絕、數量上限）＋動畫與語言相關 59/59、前後端 tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 浮動編輯視窗記住**大小**（使用者要求「大小位置應該記在 localStorage」）：位置本來就有記（拖曳走 React state，`makeslide.editorDetachedRect` 早就存在），**大小沒有**——尺寸是用原生 `resize: both` 拉的，瀏覽器直接改 inline style，React state 完全不知道，所以既沒寫進 localStorage，下一次 re-render 還會用舊的 width/height 把它彈回去。加 `ResizeObserver` 把量到的尺寸餵回 `editorRect`（寫入 localStorage 是既有的 effect 順帶完成）。還原也要考慮視窗：在大螢幕存的 rect 直接套用會讓視窗大半跑到畫面外，那等於沒記——這段邏輯抽成純函式檔 `detachedEditorRect.ts`（夾進視窗、不小於可用尺寸、標題列必須留在畫面內），parse 遇到殘缺或非數值就退回預設而不是把視窗放到 `NaN`。**踩到一個值得記的坑**：observer 比較的 `offsetWidth` 是 border-box 量測，而 style 設的是 width——在 content-box 下兩者每次 render 都差 border 的 2px，被當成 resize 寫回去，視窗每次重繪就長大 2px（實測 reload 後 1123→1165）。因此在該視窗顯式寫上 `box-sizing: border-box`，不依賴全域 reset。**驗證**：Chromium 實跑——拖右下角把視窗放大會存下新尺寸，reload 回來**完全同尺寸**（修正前每次 render 長 2px），observer 只在拖曳過程中各步觸發、之後停止（沒有迴圈），另外把視窗縮到 520x380 時，存著 1083x603 的視窗會被縮成 504x364 並留在畫面內。前端 1031/1031（新增 7 組：原尺寸還原、大螢幕存的 rect 縮進小視窗、不低於可用尺寸、視窗比最小尺寸還小、殘缺/壞掉的儲存值退回預設、非數值拒絕、預設值本身也要能塞進小視窗）、tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 修完暫停指示還是會在動畫播到一半冒出來——第二輪（使用者回報，並指出關鍵線索「**實際時間超過動畫時長時** pause 就會出現」）：前一輪把指示改成 `isPlaying \|\| isExtendingAnimation` 只修到「有語音、動畫較長」那條路。實際上頁面的**兩個時鐘都在動畫的名目 `duration` 結束**：有語音的走延長計時器，沒語音的走 `startAnimationOnlyTimer`——而後者**從頭到尾不會設 `isExtendingAnimation`**，所以前一輪對它完全無效。而互動動畫用自己的時鐘跑，時間一定會超過 `duration`，於是兩個時鐘都停了、`isPlaying` 是 false，畫面卻還在動。指示改用新的 `isPlaybackIndicatorActive()`，聯集再加上「互動動畫仍握著輸入」（沿用 `hasActiveCustomScriptCapture()` 與它的訂閱，訂閱掛上時先同步一次目前狀態——它只在狀態翻轉時通知）。**刻意與餵給 renderer 的 `slideAnimationPlaying` 分成兩個值**：互動期間投影片時間軸確實是停的，若讓 GSAP timeline 自己往前跑，而 `currentTime` 站在原地不動，就會與 drift 校正互相拉扯（每次偏差超過 0.3 秒被 seek 回來，畫面抖動）。前端 1024/1024（新增 1 組，同時斷言互動期間 `isSlidePlaybackActive` 仍為 false——兩個意思必須分開）、tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 修正「語音一播完就冒出暫停圖示，但動畫還沒播完」（使用者回報）：頁面長度是 `max(語音長度, 動畫時間軸總長)`，動畫較長時 `handleEnded` 會在語音結束的**當下**把 `isPlaying` 設為 false，然後把剩下的時間交給延長計時器——投影片還在動。問題是**所有顯示播放狀態的 UI 都讀 `isPlaying`**：播放/暫停按鈕、全螢幕的「已暫停」指示、一般面板右上角的暫停圓標，於是它們在動畫還在跑的時候宣告已暫停。這裡有兩個不同的「正在播放」被混用了：語音在播 vs. 畫面在動。`slideAnimationPlaying`（`isPlaying || isExtendingAnimation`）其實早就存在、也正確地餵給了 renderer（所以動畫本身會繼續跑），但**只餵給 renderer**，三處 UI 都沒用到。三處改用它，並把這個聯集抽成 `isSlidePlaybackActive()` 放到 `playbackReadiness.ts`（與其他播放就緒規則放在一起），讓兩種「playing」有各自的名字、不會再被誰順手寫回 `isPlaying`。按鈕行為本來就已經正確（`playPause` 在延長期間視為提前結束延長＝暫停），所以只有圖示與標籤要改。前端 1023/1023（新增 1 組）、tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 動畫對話框改用 portal 疊到最上層＋產生的動畫程式碼跟隨輸出語言（使用者回報＋截圖）：(1) **z-index**：對話框明明寫著 `z-[1100]`、註解也說「要高於播放頁 header（z-[1000]）」，截圖卻是被 header 與右側欄蓋住。原因不在數字而在 **stacking context**——編輯區在「獨立視窗」模式下是 `fixed z-[135]`（`PlayPageSlidePanel`），那建立了一個新的 stacking context，對話框寫多大的 z-index 都只在那個 context 內比較，整塊仍以 135 去跟 header 的 1000 比，所以永遠輸。把兩個對話框（自訂腳本對話框、焦點放大檢視）改用 `createPortal` 畫到 `document.body`，脫離該 context 才真的是最上層；動畫版面刻意不用瀏覽器原生全螢幕（只是一層 CSS 覆蓋層），所以 portal 到 body 在全螢幕下同樣看得到。(2) **輸出語言**：`animationCustomScript.ts` 先前被輸出語言守衛列為豁免，理由是「產生的是 JavaScript 不是給人讀的散文」——但那段 JavaScript **會在畫面上畫出觀眾要讀的字**（座標軸標籤、說明、提示語如「按任意鍵繼續」、結果文字），而且和烘進圖片裡的文字一樣，使用者事後改不掉、只能重新產生。新增 `animationTextLanguageRule()`，規劃階段與程式碼階段兩個提示詞都帶入 deck 的輸出語言（手動對話框與 auto-focus 自動產生兩條路都涵蓋），並明確排除變數/函式名稱（照英文命名慣例，改成中文只會更難手改）。守衛的豁免清單移除這兩個檔案（`animationAutoFocus.ts` 因為要把語言轉交給程式碼產生器，現在也查了設定），未來新的呼叫點漏掉語言會直接讓測試失敗，而不是等某個使用者發現英文簡報裡冒出中文。後端 content-language 8/8（新增 1 組）、prompt-language 4/4、animationCustomScript 8/8、animation-custom-script 9/9，前端 1022/1022，前後端 tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 互動進行中不自動換頁＋修正「在畫面上」的判定（使用者提問時發現）：使用者問「語音一定比動畫短，甚至根本沒有，那這頁應該算還沒播完吧？動畫的時間是拿來做什麼的？」——前半答案是既有機制已經對了（頁面長度取 `max(語音長度, 動畫時間軸總長)`：語音先播完就用計時器延長到動畫跑完，完全沒有語音則整頁改用計時器當播放引擎），後半也如他所推測：`duration` 對 custom-script 就是**速度旋鈕**，腳本內部拿 `Math.min(t/api.duration, 1)` 算 0~1 的一輪進度，實際要幾秒由 `duration` 決定。**但這個模型被互動動畫打破**，而且是上一輪改動留下的缺口：互動要跑多久由觀眾決定、一定超過 `duration`，頁面卻仍用 `duration` 算長度，於是自動換頁會在觀眾玩到一半時把頁面換走。改為 `runPageEndedAdvance()` 在還有動畫握著輸入時不前進、只記下「這頁想換頁了」，等動畫 `releaseKeys()`/`releasePointer()`（或效果離開畫面）再補做——**release 於是成為動畫說「我玩完了」的訊號**，提示詞也明講不呼叫的後果是這頁不會自己往下。順帶修掉一個會讓症狀重演的判定錯誤：capture 用的「效果是否在畫面上」原本算成 `start + duration + exitDuration`，但 `buildGsapTimeline` **只有設了 `exitDuration` 才加淡出**，沒設的 custom-script 會一直顯示到換頁——所以一個仍然顯示在畫面上、觀眾正在操作的互動動畫，會在名目長度一到就停止收到輸入（而沒設 `exitDuration` 正是常見情況）。改用 `customScriptVisibleUntilSeconds()`，沒有 `exitDuration` 時回傳 `Infinity`，與時間軸實際行為一致。前端 1022/1022（新增 6 組：互動進行中的判定含 pointer-only、訂閱只在狀態翻轉時通知、效果離開畫面即結束互動、無 exitDuration 視為永遠可見）、前後端 tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 修正「互動動畫播到一半就停」（使用者回報，同一頁）：階段時間是從 host 送的 `t` 來的，而那個 `t` 有**兩個上限，對互動內容都是錯的**——(1) 它被 `Math.min(customScriptDurationSeconds(effect), ...)` 夾在效果長度內（這頁 30 秒），但互動要花多久**取決於觀眾按多快**，一定會超過；一超過 `t` 就凍結，動畫停在半路，症狀完全吻合（那頁 8 個階段、每段 3.75 秒，只要觀眾每段多想兩秒，第五段左右就到頂了）；(2) 它來自 `currentTime`，**投影片一暫停就完全不動**——而觀眾常常正是為了互動才按暫停。原本的夾住邏輯對非互動動畫是對的（播完維持最後一格畫面），錯在把互動內容也套進同一個時間模型。改為：**動畫一旦宣告任何 capture，sandbox 就切換到自己的 rAF 本地時鐘**，host 的 `sync` 只剩兩個用途——設定初始基準、以及在觀眾**倒退**時跟著回去；倒退的判定要比對 **host 自己的前一個 `t`**（夾在上限不動的 `t` 距離本地時鐘已經很遠，但那不是倒退，用「比本地時鐘小」判會每幀誤判成倒退、把動畫一直拉回 30 秒）。沒有宣告 capture 的動畫維持原本由 host 驅動的行為，零影響。單幀時間差夾在 0.5 秒，分頁切回來時不會一次跳過一大段。提示詞補上這個契約：互動動畫**不可以**假設 `t` 不超過 `api.duration`、也不要拿 `t / api.duration` 當整體進度，要記下每個階段開始時的 `t` 再算差值。**驗證**：用那一頁真實的動畫程式碼在 Chromium 照簡報者的方式玩完整輪（每段等它跑完再按鍵）——第 7、8 階段時 host 時鐘已經釘死在 30，動畫自己的 `t` 仍走到 31.6 與 36.0，動畫沒有停；另外單獨驗證暫停播放後動畫仍持續前進（host `t` 停在 1.5，動畫 1.53→3.55→5.55）。前端 1017/1017（新增 5 組時鐘測試：非互動走 host 時鐘、互動在 clamp＋暫停後仍前進、倒退時跟隨、背景分頁不跳一大段、release 後交還 host 時鐘）、前後端 tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 修正「按鍵還是收不到」（使用者回報，deck `dyp31H5T0t` 第一頁）：實際去讀那一頁存下來的動畫程式碼，**一行就看到了**——它寫的是 `api.captureKeys(["*"])`，而我的實作只把**裸字串** `"*"` 當萬用字元，包在陣列裡的就被當成「一個名字叫 `*` 的按鍵」，於是宣告了全部等於一個都沒宣告，播放器照常翻頁。這是**我的 API 設計問題不是動畫寫錯**：參數本來就是按鍵陣列，提示詞又寫「也可傳 `"*"`」，寫成 `["*"]` 至少和 `"*"` 一樣自然。sandbox 與 host **兩端都**正規化（sandbox 管新的宣告，host 管已經存起來的舊動畫），單一按鍵也允許用裸字串（且不會被拆成一個個字元），提示詞改成明講兩種寫法皆可。順帶修掉另一個會造成同樣症狀、但還沒被誰踩到的缺陷：宣告只在 iframe 載入時送一次並存在「註冊」上，而 frame 會在**播放中**被重新註冊（`currentAnimationSpec` 會在字幕時間軸重算時換掉物件參照，例如音檔 metadata 到齊那一刻），iframe 不會因此重載、也就不會再宣告一次——動畫會在簡報中途悄悄失去按鍵而且再也拿不回來。改為宣告以 effect 為單位**記憶**、套用到該 effect 的每一個 frame（面板/全螢幕兩份只有一份是宣告來源），換頁時清掉（effect id 只在頁內唯一），且動畫載入後**一定**宣告一次（即使什麼都不要），新動畫才能覆蓋前一個同 id 效果留下的記憶。另加 debugLog 診斷（`localStorage.makeslide.debug='1'`）：印出 frame 是否註冊、是否在畫面上、宣告了什麼、每個按鍵去了哪裡——「動畫收不到按鍵」時要問的就是這幾件事。**驗證**：用**那一頁真實的 19 KB 動畫程式碼**在 Chromium 實跑——按一次 ArrowRight，動畫的 `onKey` 收到 2 次（keydown＋keyup）、播放器收到 0 次，且在模擬過「播放中重新註冊」之後仍然有效（先前這一步就會讓宣告消失）。前端 1012/1012（新增 5 組：陣列萬用字元、裸字串單鍵、重新註冊保留宣告、換頁清除、宣告套用到同 effect 的所有 frame）、tsc＋vite build。 | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 讓自訂腳本動畫在播放器**之前**收到鍵盤／滑鼠事件（使用者要求）：原本動畫**一個事件都收不到**，而且是三層各自擋住——overlay 一律 `pointer-events: none`（滑鼠根本不會落到 iframe 上）、sandboxed iframe 永遠不會取得焦點（鍵盤事件不會送進去）、`PlayPage` 又在 `window` 的 capture 階段就把 `keydown` 接走。所以 AI 產生的程式碼裡任何 `addEventListener('keydown'/'click')` 都是死碼，寫了也不會執行。**關鍵設計取捨是「宣告式」而不是「先轉發再問它用了沒」**：host 必須**同步**決定要不要 `preventDefault()` 並跳過自己的快捷鍵，但 `postMessage` 是非同步的、跨 opaque origin 也沒有同步詢問的辦法，「轉發後等回覆」在瀏覽器裡做不到。改為動畫用 `api.captureKeys([...])`／`api.capturePointer()` **事先宣告**要處理什麼，sandbox 把宣告 post 回 host，host 每次事件同步查表：命中就轉發進 iframe 並吃掉事件，沒命中就完全不碰——**沒有宣告任何 capture 的動畫行為與改動前一模一樣**，這是「零回歸」的來源。四個細節值得記：(1) **`Escape` 是播放器保留鍵**，連宣告 `'*'` 也拿不到，否則一個寫壞的動畫可以把簡報者鎖在全螢幕裡出不來；(2) 宣告**只在該效果顯示於畫面上的期間有效**（依 `currentTime` 是否落在效果區間），否則一個早就淡出的動畫會佔住方向鍵直到換頁；(3) 滑鼠座標要換算成 iframe 內部座標——舞台在一般面板/全螢幕/編輯器預覽的 CSS 縮放各不相同，直接送 `clientX/clientY` 會對不上腳本畫出來的東西（驗證時舞台 `scale(0.5)`，點在視窗 (200,112) 要變成框內 (200,111.5)）；(4) 鍵盤**廣播給同一個 effect 的所有 frame**，因為一般面板與全螢幕各掛一個 `SlideRenderer`，同一效果可能同時存在兩份，只送一份會讓兩邊動畫狀態分歧。編輯器的即時預覽也接上同一套（互動動畫若在預覽裡試不了，就只能存檔回播放頁才知道按鍵有沒有效）。程式碼產生器的提示詞新增「互動輸入」段落（API 說明、`Escape` 保留、自行 `addEventListener` 收不到事件、只宣告真正用到的按鍵——被宣告的按鍵會讓翻頁/播放暫停在該效果顯示期間失效），規劃階段的提示詞也要求把「要處理哪些按鍵/滑鼠操作」寫進實作步驟。**驗證**：Chromium 實跑（單元測試用假物件驗不到真正的事件流與跨 origin 轉發）——動畫宣告 ArrowRight/a＋pointer＋wheel 時，播放器只看到 ArrowLeft、Escape 與框外的 click，動畫則收到宣告的按鍵（含 keyup）、框內的 pointermove/down/up/click 與 wheel，座標正確還原縮放。前端 1007/1007（新增 30 組：`customScriptInput` 21 組、sandbox runtime 9 組——後者用 stub window/document/parent **真的執行**產生出來的 bootstrap，不只比對字串）、後端 animation-custom-script 9/9、animationCustomScript 8/8、animationSpecValidate 15/15、animationConstantsConsistency 10/10、prompt-language 3/3、前後端 tsc＋vite build。（`page-animation`／`mcp-animation` 兩支在這台機器上跑不完，在 master 上同樣跑不完，與本次改動無關。） | feat/animation-input-capture（已 merge 回 master） |
| 2026-08-17 | 把守衛列出的**11 處**輸出語言缺口全部補完（使用者要求「全部改一下」）：測驗生成、投票生成、`detail.ts` 的即時投票題、tutor quiz 的主題清單與回合評語、作文評分評語、notebook 生成、React 頁生成、upload 的兩個大綱 prompt、YouTube 字幕轉大綱。幾個值得記的細節：tutor quiz 的兩個 prompt 是**模組層常數**（無法在建立時取得語言），改成接受語言的函式，其中評語 prompt 還直接寫著「summary 用**繁體中文**兩到三句話」；notebook 只有 markdown 說明跟隨語言，程式碼與識別字不動；React 頁生成的「文字」就是投影片上的字，補第 10 條規則；upload 與 YouTube 兩處大綱用 `outlineLanguageRule`（title/bullets 會變成投影片文字，語言錯了也會把錯的語言交給圖片模型去畫）；兩個品質檢查另外還寫著「（中文，不超過 60 字）」——那不只指定語言，還把**長度單位**釘死成字元數，對英文應該是 words，一併改成跟隨語言。四個呼叫點維持豁免並註明理由（座標、圖片 OCR、產生的 JavaScript、底層 plumbing）。掃完之後守衛的已知缺口清單**清空**並保持空的：新的呼叫點若忽略設定會直接讓測試失敗，而不是等某個使用者發現輸出語言不對——先前修掉的三個全是那樣被發現的。驗證：兩種設定下各處 prompt 的實際輸出都正確切換（繁體中文／英文（English））。後端 prompt-language 3/3、quizzes 30/30、tutor-quiz 26/26、detail-permission 92/92、upload-pipeline-control-permission 17/17、image-quality 4/4、script-quality 5/5、generate-poll 5/5、generate-quiz-question 3/3、notebook-generate 3/3、reactSlide 22/22、collections 2/2、course-package 3/3、sync-attendees 7/7、page-ask 7/7、page-chat-tools 5/5、tsc | fix/all-prompt-languages（已 merge 回 master） |
| 2026-08-17 | 「從大綱新增多頁投影片」跟隨輸出語言＋把語言守衛改成結構性檢查（使用者回報＋截圖：英文簡報卻產生中文大綱與中文回覆）：那兩處 prompt 的角色句是「你是簡報**內容企劃**助理」「你是簡報**大綱規劃**助理」——**完全沒有提到語言**，所以先前那個比對「你是…繁體中文…助理」的守衛看不到它們，這也是它們躲過上一次全面清掃的原因。兩處都補上 `outlineLanguageRule`（與 pipeline 自己的大綱步驟同一條規則：title 與 bullets 會變成投影片上的文字，語言錯了也會把錯的語言交給圖片模型去畫）；對話的 `assistant_message` 同樣跟隨設定——那是**原樣顯示給使用者**的回覆，英文簡報不該用中文向他描述大綱。**更有價值的是守衛的改法**：比對某一種措辭本來就不可能守得住，改為問一個結構性的問題——「這個呼叫 LLM 的檔案到底有沒有查過 `contentLanguage`」。它立刻找出**另外 11 個**舊檢查完全看不到的呼叫點（測驗生成、投票生成、兩個品質檢查、notebook 生成、React 頁生成、YouTube 字幕轉大綱等）。其中 4 個確認真的不適用（座標、圖片 OCR、產生的 JavaScript、底層 plumbing），其餘列為**已知缺口**並由測試印出來，讓這筆債看得見，而不是像目前為止修掉的三個那樣、一次一個使用者回報才浮現。後端 prompt-language 3/3（+1 結構性檢查）、add-pages-metadata-resync 2/2、add-pages-orphan-recovery 5/5、add-pages-permission 13/13、tsc | fix/outline-output-language（已 merge 回 master） |
| 2026-08-17 | 修正本頁問答「串流開了卻什麼都沒送」（使用者回報「好像沒有完全修好」＋截圖顯示 `Stream ended without an answer`，以及助教反問「哪個標示區域」像是沒收到區域）：先確認後端進程確實是新版（18 秒前才被 tsx watch 重載），再用 **curl 對執行中的服務**重現——SSE 標頭正確、**body 完全空**。根因是可寫判斷：`sendEvent` 依一個由 `request.raw` 的 `'close'` 設定的旗標決定要不要寫，而那個旗標在客戶端根本還在的時候就被設起來了（這個 handler 在 hijack 之後**立刻 await 讀檔**，等第一個事件該送時旗標早已為真）。於是串流開啟、整個模型呼叫期間保持沉默、然後結束——沒有任何東西失敗，也沒有任何東西被送出。改為直接問**回應本身**（`!writableEnded && !destroyed`），而不是從請求端的事件去推論。（`/ask` 也用請求端旗標，但它同時拿它驅動 AbortController、而且**實測是正常的**，所以不依推測去改它。）另外補上 SSE 的開場與每 15 秒心跳註解幀：這裡在模型跑完前不會送出任何東西（有工具時十幾秒起跳），而長時間沒有位元組的連線可能被中間層關掉，抵達瀏覽器同樣是「串流沒有答案」。**`app.inject` 重現不了這個**（沒有真實 socket），所以用執行中的服務端到端驗證：一般提問回得到 `done`；「請把這一頁的逐字稿改得更精簡」依序送出 `tool` 與帶著提案的 `done`（2059→1859 字）；而該頁逐字稿檔案的 md5 前後完全相同——提案仍然什麼都不寫。後端 page-chat-tools 5/5、image-edit-region 7/7、page-ask 7/7、tsc | fix/chat-sse-silent-stream（已 merge 回 master） |
| 2026-08-17 | 有拉區域時改圖走 inpaint、沒有才整張重繪（使用者要求）：被要求「把標示區域中的線重畫」時，工具跑的是整張重繪、根本沒看到選取框——那個框是**瀏覽器端的狀態**，後端不知道。整張重繪會把畫面上其他每一個東西都換成略有不同的版本，而使用者沒有要求那些改變。改為：選取框跟著提問一起送到後端，工具依它決定路徑（有可用區域→inpaint、否則→整張重繪），遮罩在後端依四個比例產生（「修改圖片」按鈕維持它自己那條前端遮罩的路）。區域要**真的是區域**才採用：一次誤點產生的 2×2px 框會把編輯遮到什麼都不剩、模型原樣回傳，那是等了很久又付了錢卻看不到任何變化；超出投影片範圍的框直接拒絕而不是默默夾回去，因為那來自量錯的拖曳，夾回去會很有自信地改到錯的地方。遮罩有一個**看起來什麼事都沒有**的失敗模式：`dest-out` 是用來源的 alpha 去減目標，挖洞的矩形必須**不透明**——用透明矩形會什麼都減不掉、遮罩沒有洞，模型於是重畫整張圖，症狀正好就是「區域被忽略」。以直接斷言像素 alpha 的測試把關（與 2026-08-14 那次踩到同一個坑時的做法一致）。後端 image-edit-region 7/7（新）、page-chat-tools 5/5、tutor-proposal-tools 6/6、page-ask 7/7，前端 977/977，前後端 tsc＋vite build | feat/chat-image-region（已 merge 回 master） |
| 2026-08-17 | 修正「下了改圖指令後跑了一陣子、什麼都沒產生也沒錯誤」（使用者回報）：先查磁碟——**候選圖確實產生了**（時間就在回報前幾分鐘），所以工具成功、問題在後面。寫一個先前缺的測試（既有案例只斷言過 `proposals: []`，從來沒有涵蓋「提案真的抵達回應」）立刻失敗在 `no done frame`，正是回報的症狀。兩個缺陷：(1) **提案被丟掉**——工具成功之後模型還要產出 `{answer:"…"}`，那一則若不符 schema 就整個請求拋錯，catch 只送 error，把**已經生成也已經付過錢**的候選圖一起丟了。改為：失敗時若已有提案，仍以空 answer 送出 `done`；有結果卻沒有描述它的句子，好過帳單有了而什麼都沒有。(2) **錯誤看不見**——面板用 `text-rose-300`（淺粉紅）畫在白底上、又放在輸入框下方遠離視線，所以使用者說「似乎也沒有顯示錯誤」；改為深紅字＋淡底色＋外框（深色模式反過來）。後端 page-chat-tools 5/5（+2：提案是否抵達 done、以及最終答案解析失敗時提案是否倖存），前端 977/977，前後端 tsc＋vite build | fix/chat-proposal-lost（已 merge 回 master） |
| 2026-08-17 | 本頁問答顯示「圖片產生中」動畫與完成後的縮圖（使用者要求）：產生圖片要十幾秒，而本頁問答原本是**單一 JSON 回應**——從送出問題到答案回來之間，對話區什麼都沒有，與當掉無法區分。改為 SSE（沿用 `/ask` 既有的形狀：工具開始送 `tool`、完成送 `done` 並帶答案與提案）；`callChatJSON` 補上串流版本早就有的 `onToolCall`，路由才看得到「工具開始了」這件事。面板顯示一個轉圈動畫並**指名正在跑什麼**（圖片／逐字稿／一般思考中），圖片提案完成後在卡片裡顯示候選圖縮圖——與「修改圖片」流程顯示的是同一張、點下去也是同一個預覽對話框。驗證：`page-chat-tools` +1，斷言 `tool` 事件**排在答案之前**（與結果同時抵達的進度不算進度）；既有那則改為解析串流 body。後端 page-chat-tools 3/3、page-ask 7/7、tool-reasoning-retry 3/3、ai-tools 6/6，前端 977/977，前後端 tsc＋vite build | feat/page-chat-progress（已 merge 回 master） |
| 2026-08-17 | 採用逐字稿提案時一併重新產生語音（使用者要求）：接受改寫後的逐字稿卻留著舊語音，等於那一頁的旁白還在唸舊的字——而這種不一致只有在**播放時**才會發現，是最糟的發現地點。改為走 `regeneratePageAudio`（存稿＋合成一次完成），也就是逐字稿編輯器自己儲存時走的同一條路，讓「逐字稿進到頁面」只有一種方式而不是兩種會各自漂移的方式。沒有設定 TTS 時退回只存逐字稿（與逐字稿編輯器的取捨一致）——直接拒絕這次編輯會讓沒有 TTS key 的簡報連改個用字都不行；留下舊語音是**看得見**的不一致，使用者可以處理，比悄悄不一致好。patch 對話框在按下之前就說明會發生哪一種，因為採用現在要花一點時間也會用掉一次 TTS 呼叫。前端 977/977、前後端 tsc＋vite build | master（直接修） |
| 2026-08-17 | 導師問答改回唯讀＋**修好「工具從來沒真的執行過」**（使用者要求移除導師問答的編輯工具「不希望學生不小心做了修改」；追查時發現更大的問題）：(1) `/ask` 是**學生的**面板——任何看得到這份簡報的人都進得去，包含分享連結——所以會主動說「我幫你改好了要套用嗎」的工具不該在那裡，學生隨手一按就會改到老師的教材。編輯能力只留在本頁問答且仍要通過 `canEditPdf`；一併移除 SSE 的 `proposal` 事件、導師面板的提案卡片、以及已無呼叫者的 `streamChatText.onToolResult`。(2) 使用者接著回報「本頁問答的工具還是沒作用」，用**真實模型實測**（stub 掉 handler，只花一次 chat completion、不產圖）確認模型三種問法都不呼叫工具，再從 log 找到根因：**gpt-5.6 拒絕在推理開啟時使用 function tools**（`400 Function tools with reasoning_effort are not supported for gpt-5.6 in /v1/chat/completions … or set reasoning_effort to 'none'`），而既有處理是**靜默退回無工具生成**——於是這個部署裡**所有**工具呼叫從來沒有執行過，包含導師問答查別頁那些既有的唯讀工具（`get_page_text` 等），唯一的痕跡是每次一行 warn。修法：遇到這個特定拒絕時**帶 `reasoning_effort: 'none'` 重試一次**再退回；以訊息文字比對，因為送這個錯的 provider 用不同的狀態碼、也沒有機器可讀的 code，而無關的錯誤（rate limit、schema 拒絕、`reasoning_effort must be one of…`）不會匹配，才不會把真正的失敗重試成看不見。驗證：修正前三種問法全部「(none)」；修正後「請把這一頁的逐字稿改得更精簡」與英文版都確實呼叫 `propose_script_edit`（語意含糊的 "please modify script to include it" 仍不觸發——"it" 沒有指涉，不動作才是對的）。後端 tool-reasoning-retry 3/3（新）、page-chat-tools 2/2、page-ask 7/7、tutor-proposal-tools 6/6、ai-tools 6/6，前端 977/977，前後端 tsc | fix/tutor-readonly-and-tool-reasoning（已 merge 回 master） |
| 2026-08-17 | 修正改圖／改逐字稿工具接錯面板（使用者回報：本頁問答裡工具沒作用、仍只用文字回答）：工具加在了 `/ask`（**導師問答**）上，但使用者從一開始要的就是**本頁問答**（`/chat`）——而那個面板自己的說明還寫著「此面板用於 AI 問答與生圖／改圖」。我把「本頁問答」讀成了「這一頁的問答」，結果做在隔壁的分頁上，使用者打字的那個面板一個工具都沒有。修法：`callChatJSON` 本來就支援 function calling，所以把同一組工具（含同樣的編輯權限閘門）交給它即可；它的非串流工具迴圈原本不回報 proposal，補上與串流版相同的 `onToolResult`，路由收集後與答案一起回傳（這個端點是單一 JSON 回應而不是 SSE）。UI 完全重用已經做好的提案卡片、圖片預覽對話框與逐字稿 patch viewer；`TutorProposal` 移到 `types.ts` 讓兩個面板共用一份定義。驗證：新增 `page-chat-tools` 2/2——直接斷言**模型真的被交付了這兩個工具**（而且是加在唯讀工具之外、不是取代），以及沒有編輯權的觀看者不會被交付。後端 tutor-proposal-tools 6/6、page-ask 7/7、prompt-language 2/2，前端 977/977，前後端 tsc＋vite build | fix/page-chat-edit-tools（已 merge 回 master） |
| 2026-08-17 | 把**另外九個** AI prompt 寫死的繁體中文改為跟隨輸出語言（使用者回報＋截圖：「本頁問答」面板用中文回答英文簡報）：那個面板的 system prompt 開頭是「你是繁體中文簡報與逐字稿助理」、完全沒讀設定——與先前修好的導師問答是同一個缺陷、不同面板。這次**不只修被指出的那一個**，而是掃過整個 `src/` 找同一個形狀，找到九處：本頁問答、測驗生成、測驗編輯、課堂助教的回答與問題摘要、簡報摘要、課程包、教學建議。全部改為經共用的 `assistantLanguage()` 取得語言名並在 prompt **頭尾各講一次**（結尾一行不夠——上面那些規則本身就是中文寫的，`tutorRoleLine` 已經學過這個教訓）。兩處查證後**維持原樣**：標題生成與大綱生成本來就有中英分支。使用者同時要求的「改圖與改逐字稿也要考慮輸出語言」查證後**本來就成立**——那兩個提案工具是從既有路由抽取的，而那些路由本來就有傳 `contentLanguage`（圖片經 `imageTextLanguageRule` 到達圖片模型、逐字稿經 `buildRewriteScriptUserPrompt`）。新增 `prompt-language.test.ts`：掃描 `src/` 找「你是（一位）繁體中文…助理／助教／顧問」這個一再重複的角色句形狀，並且**同時把該 pattern 釘在幾個已知的壞字串上**，避免日後被「整理」成一個在它該抓的那些行上反而通過的版本。加這個守衛的理由是：這已經是第三次被發現，而每一次都是使用者看到輸出語言不對才回報的——這種錯誤不會讓任何東西失敗，所以沒有測試會抓到。後端 prompt-language 2/2（新）、tutor-language 4/4、page-ask 7/7、tutor-answer 8/8、tutor-proposal-tools 6/6、quizzes 30/30、collections 2/2、course-package 3/3、sync-attendees 7/7、tsc | fix/prompt-output-language（已 merge 回 master） |
| 2026-08-17 | 本頁問答新增「改圖」與「改逐字稿」工具（使用者要求，規格書 [`docs/tutor-edit-tools.md`](docs/tutor-edit-tools.md)）：AI 導師可以在使用者剛描述完問題的地方直接提出修改，但**它不改，它提案**——每個工具產生一份待確認的東西，使用者檢視後才決定。這條界線比工具本身重要：模型會把「這張圖好像少了箭頭」當成指令而不是觀察，而錯的那次代價是使用者的內容被覆蓋。因此頁面的 JPG 與 `.script.txt` 在按下套用前一個位元都不會變——改圖工具寫的是**候選檔**（與「修改圖片」按鈕產生的是同一種東西），改逐字稿工具連檔案都不寫。`propose_page_image_edit` 走既有的 regenerate-image 路徑並回傳候選；**一次問答最多一張**，上限寫在 handler 而不是 prompt 裡（每次呼叫是真的花錢，而且是模型自己決定要花的），而且計數在生成**之前**就遞增，所以呼叫失敗也不能拿來繞過上限。`propose_script_edit` 改寫逐字稿並連同**當下的原文**一起回傳——diff 必須對照「提案產生當時」的內容，因為使用者可能在讀的時候自己改過。兩個工具都不在 `getReadonlyAiTools()` 裡，而且只有在提問者有編輯權時才給：對唯讀觀看者提出他拿不到的修改是沒有意義的。套用一律重用既有路徑：圖片開的是「修改圖片」按鈕本來就會開的預覽對話框（只有一條套用路徑，不會漂移），逐字稿則進**patch viewer**——用 diff 而不是只給新文字，因為「這是更好的逐字稿」不看變更根本無從判斷，而逐字稿通常是使用者已經調過的文字。逐行 diff 自己寫（約 60 行 LCS）而不引入套件：輸入是幾百字的短文。為了不重複實作而做了兩個重構：改寫 prompt 移到 `services/scriptRewritePrompt.ts`、候選圖生成移到 `services/pageEditProposals.ts`（regenerate-image 路由改為呼叫它）——第二份實作會安靜地漏掉圖表參考與簡報風格提示。驗證：新增 `tutor-proposal-tools` 6/6（工具集分離／成本警語／上限真的擋得住第二次／缺少參數與簡報時的拒絕／OpenAI function 形狀）與 `textDiff` 6/6（含空字串、整段重寫、只有尾端空白不算變更）；重構由既有的 figure-reference／image-edit-error／image-edit-timeout／image-client-provider／page-ask／tutor-answer 套件把關，全綠。前端 977/977、前後端 tsc＋vite build。**未實跑**：真的讓模型呼叫這兩個工具會產生圖片生成費用並改動使用者的簡報 | feat/tutor-edit-tools（已 merge 回 master） |
| 2026-08-17 | 修正分頁後的重生工作在步驟 1/3 失敗「圖檔提示詞不可為空」（使用者回報＋截圖）：分頁傳的是 `images: { prompt: '' }`，而 `runRegenerateImages` 對空字串直接擲錯。空字串錯了兩層——那個欄位是**使用者的調整要求**，會被接在一個「已經含有該頁大綱」的 prompt 後面，而且該步驟是**編輯該頁既有的圖片**而不是從零畫。對一個剛被重新規劃的頁面來說，什麼都不說會讓圖片繼續呈現已經搬到另一頁的概念；改為明講「這一頁已重新規劃，請依上面的大綱重畫整張投影片，移除不再屬於它的內容，保留簡報的視覺風格」。`scripts` 的 prompt 是選填、`audio` 沒有這個檢查，所以只有圖片這一步會這樣失敗。常數移到 `pageSplit.ts` 與其他分頁邏輯放在一起並加測試釘住（非空、且確實在講重新規劃）。後端 pageSplit 6/6、page-split-endpoint 4/4、tsc。**未實跑完整重生**——那會實際產生兩張圖與兩段語音的費用並改動使用者的簡報 | master（直接修） |
| 2026-08-16 | 修正「分成兩頁」實機呼叫 LLM 失敗（使用者貼 log）：兩次嘗試都在 `first`／`second` 為 undefined 上驗證失敗。根因是 **prompt 從來沒有寫出 JSON 的結構**——`callChatJSON` 用的是 `response_format: json_object`，那只保證回傳**合法**的 JSON，對鍵名毫無約束；zod schema 只在事後驗證。於是模型回了格式正確、但用它自己取的鍵名的 JSON，兩次都被擋下。這個 repo 其他的 `callChatJSON` 呼叫（如 `animationAutoFocus`）都在 prompt 裡明講格式，只有這個漏了。**mock 掉 LLM 的端點測試不可能抓到這個**——回應是測試自己給的；因此改用真實模型對出問題的那一頁（lxoM4nhHm2 第 5 頁 Newton's method）實跑驗證，現在回傳正確結構並分成「Gradient, Curvature, and the Hessian」與「Deriving the Newton Step」，各有自己的標題與能獨立讀懂的重點。另補一個測試把 JSON 格式範例釘在 prompt 裡。後端 pageSplit 5/5、tsc | master（直接修） |
| 2026-08-16 | 「分成兩頁」改為**重新規劃**而不是硬切（使用者要求，接續下一列）：硬切逐字稿看起來像分頁，實際上留下兩頁「各自都是照一頁寫的」——第一頁講到一半停住、第二頁沒有開場就接下去，而且圖片還是原來那張、上面畫著全部的概念。改為：LLM 為兩頁**各寫一份新的大綱**（標題＋要點），以 pipeline 既有的格式（`Slide N: 標題` ＋ 條列）寫進兩頁的 text，然後呼叫**既有的批次重生 job**（`startRegenerateJob`，指定這兩個頁碼）依新大綱重新產生圖片、逐字稿與語音——不另寫一套流程。由此而來、且刻意如此的幾件事：舊逐字稿在兩頁都**清空**而非分配（它是為一個不再存在的頁寫的，其中一半哪一頁都不屬於）；動畫 spec **整個刪掉**而不是過濾（效果綁在即將被重寫的逐字稿句子索引上，留任何一個都會在錯的句子上觸發）；舊圖先留著當佔位，工作跑完才被換掉，縮圖列不會中途變成空白方框；語音只在 TTS 真的有設定時才要求，否則整個 job 會倒在一個這台機器跑不了的步驟上，連帶把圖片與逐字稿的重生一起拖垮。前端把**伺服器啟動的 job 接手**進既有的重生 hook——沒有這一步進度橫幅不會出現、簡報也不會隨完成而更新，兩頁就只是共用一張圖、沒有語音、也沒有任何說明，症狀與「分頁壞掉」一模一樣。若簡報已有另一個重生工作在跑，分頁**仍然完成**並明說要稍後自己重生，而不是把分頁回滾。驗證：`page-split-endpoint` 斷言兩份大綱都以 pipeline 的格式寫入且頁碼是新位置、兩頁逐字稿清空、圖片複製、audio 清掉、狀態回到 `text_ready`；半邊只有空白字元的大綱會被拒絕且不留下任何東西。後端 pageSplit 4/4、page-split-endpoint 4/4，前端 971/971，前後端 tsc＋vite build | feat/split-page-replan（已 merge 回 master） |
| 2026-08-16 | 新增「分成兩頁」：一頁概念太多時把它拆成兩頁（使用者要求）：切點由 AI 決定——「講到哪裡不再是同一件事」是關於語意的判斷，取逐字稿中點會切在句子的半途。新增 [`services/pageSplit.ts`](backend/src/services/pageSplit.ts)（規劃切點，純函式易測）與 `POST /api/pdfs/:id/pages/:n/split`（實際搬動資料，與重新編號同一個 transaction）。各半邊拿到什麼、以及為什麼：**逐字稿**依選定的句子切開、**絕不重寫**（prompt 明講，程式只依回傳的索引切）；**投影片文字**由模型依同一條概念界線分配；**圖片**新頁先複製一份，兩頁都不會是空白，而且「同一張圖出現兩次」是看得出來的誠實狀態——自動生成兩張新圖等於替使用者花他沒要求花的錢；**語音兩頁都清掉**，因為逐字稿改了之後那段旁白哪一半都不符，留著會得到「播放的內容跟頁面上的字不一樣」的頁；**動畫**把綁在「已經搬到新頁的句子」上的效果從原頁移除——`startTrigger.line` 會指到現在坐在那個索引的另一句話，變成在錯的字上觸發，那比不觸發更難發現。模型若回「全部留在第一頁」等於拒絕分割，數值會被夾回真的能產生兩頁的範圍，而不是照做出一個空白頁讓使用者自己去發現並刪除。React 與 notebook 頁不提供（按鈕停用）：React 的畫面是程式碼、notebook 是文件，都無法在句子處對半分，硬分會產生兩頁共用同一份程式碼、假裝彼此不同。驗證：新增 `pageSplit.test.ts` 4 項（prompt 編號句子／輸出語言／動畫效果過濾）與 `page-split-endpoint.test.ts` 4 項——後者實際打端點，斷言重新編號正確（原本的第 2 頁往後移而不是被覆蓋）、逐字稿與文字各自落在正確的半邊、新頁的圖是複製來的、兩頁的 audio 都被清空、單句頁面回 409 CANNOT_SPLIT 且不建任何東西、React 頁回 409。前端 971/971、前後端 tsc＋vite build | feat/split-page（已 merge 回 master） |
| 2026-08-16 | React 頁的畫布改為「跟隨該份簡報」，不再固定 1920×1080（使用者發現：同一份簡報第 4 頁與第 5 頁解析度不同，並問是不是 React 頁造成的——是）：頁面圖片以 `size: '1536x1024'`（3:2，圖片模型的原生 landscape 尺寸）生成，而 React 畫布寫死 16:9，兩個常數比例不同。實測該份簡報：第 1–4、6–7 頁 `static-image` 1536×1024，第 5 頁 `react` **1920×1080**。這也是使用者最早說「React 頁看起來過大」的真正來源之一——3:2 的圖在寬螢幕上左右留黑邊、16:9 的 React 頁填得更滿，那部分不是縮放 bug 而是形狀本來就不同。而且**烘焙會把這個尺寸寫死進該頁 JPG**，fusion 轉回圖片頁也會留著，所以問題會擴散：16 份含 React 頁的簡報已有 2 份比例不一致，其中一份的 1920×1080 那組還混著 `gsap-image`（＝被 fusion 轉回去的頁）。修法：新增 [`services/deckCanvas.ts`](backend/src/services/deckCanvas.ts)，由該簡報既有頁面圖片的**眾數尺寸**推導畫布——取眾數而不是第一頁，是因為簡報裡本來就可能夾著一兩張用舊畫布烘焙過的頁面，它們不該重新定義整份簡報；尺寸明顯不合理的（過小的佔位圖、過大的掃描檔）不給票，全部不可讀才退回 1920×1080；結果快取 60 秒（編輯器每次載入頁面都會問，而它只在圖片重生時才變）。畫布串到所有假設過它的地方：烘焙文件與截圖 clip、沙箱文件與拖曳的座標換算、外框的 fit scale 與 aspectRatio、以及**生成 prompt 的第 5 條**（原本明講 1920×1080，等於叫模型照錯的形狀排版）。驗證：對回報的那份簡報實跑——推導出 1536×1024，重新烘焙第 5 頁後 JPG 從 1920×1080 變成 1536×1024，與鄰頁一致（跑完已還原原始 JPG，那是診斷不是改使用者的資料）。既有 React 頁若用百分比排版會自動適應，用固定 px 的會偏移，且只有在下次編輯時才會重新烘焙。後端 deckCanvas 5/5（新）、reactSlideBake 9、reactSlide 22、pageOverlayAndFusion 14、reactSlideEdit 22，前端 971/971（+2），前後端 tsc＋vite build。設計文件 §3.2「固定 1920×1080 畫布」已補上這次的更新說明 | feat/deck-native-canvas（已 merge 回 master） |
| 2026-08-16 | 修正 AI 導師不跟隨「輸出語言」設定（使用者回報：帳號設定 `CONTENT_LANGUAGE=en`、用英文提問，導師卻用繁體中文回答）：`/ask` 的 system prompt 第一句寫死「你是繁體中文課堂 AI 導師」，而且**整條路徑從來沒有讀過 `contentLanguage`**。這正是 [`contentLanguage.ts`](backend/src/services/contentLanguage.ts) 檔頭描述的那個坑（「prompt 用繁體中文寫、內容也在講繁體中文」）在唯一漏掉的地方留下的殘留。修法：語言字串一律放回 `contentLanguage.ts`（新增 `tutorRoleLine`／`tutorLanguageInstruction`／`tutorNoAnswerFallback`），端點改讀 `getRuntimeAiSettings().contentLanguage`。語言**在 prompt 頭尾各講一次**——該檔案已經記取過教訓：一堆中文規則之後只附加一行【輸出語言】會輸，所以角色句直接換成該語言的版本，結尾再重申一次並說明「上面的中文規則只描述格式」。另外兩個會強制中文的地方一併修掉：(1) prompt 裡「請直接明確回答『找不到相關資訊』」是在指定**要模型輸出的字面中文**，改為「請說明找不到（用你回答的語言表達即可）」；(2) `TUTOR_NO_ANSWER_FALLBACK` 是**原樣顯示給學生**的文字（不是 prompt），改為依語言，否則英文對話會以中文句子收尾。驗證：新增 `tutor-language.test.ts` 4 項（角色句／結尾重申／fallback 語言／英文版不得含中文），並在 `page-ask.test.ts` 加一項**端點層級**測試——實際打 `/ask`、攔截送給模型的 messages，斷言 en 與 zh-TW 兩個方向的 system prompt 都正確，且不再指定中文字面。測試過程踩到兩個坑：設定是**每帳號快取**的，改 `process.env` 或對「當前帳號」設定都到不了那個請求所服務的帳號，要用 `accountIdFromOwnerSub(OWNER_SUB)`；`page-ask` 套件需要 `--test-force-exit`。後端 page-ask 7/7、tutor-answer 8/8（+1）、tutor-language 4/4（新）、ask-verbosity 4/4、tsc | master（直接修） |
| 2026-08-16 | 修正 React 頁在超寬螢幕（32:9）被放大、與其他頁大小不一致（使用者回報，接續上一列；上一列的 `max-height` 修好了「外框溢出」，但這是另一個症狀）：`slideFitScale` 沒有上限，於是在 5120×1440 這種螢幕上 `min(5120/1920, 1440/1080) = 1.33` → React 頁渲染成 2560×1440，而**同一份簡報的圖片頁只有 1920×1080**——圖片頁是 `<img>` ＋ `object-contain`，它會縮小以 fit 但**永遠不會放大超過自己的像素**。這正是「react page 和一般頁的解析度不同、變得過大」。修法：`slideFitScale` 加上 1:1 上限，與圖片路徑一致。驗證（真實 `SlideRenderer` ＋ app 實際編譯出的 CSS，圖片頁與 React 頁並排比較）：3840×1080／5120×1440／3440×1440／2560×1080 四種超寬比例下兩者現在都是 1920×1080 完全一致；一般編輯面板（有 `maxHeight`）不受影響。**診斷過程的教訓**：前一輪我的重現漏了載入 tailwind CSS，全螢幕根容器的 `fixed inset-0 flex items-center justify-center` 因此完全沒生效——那個測試量的是 app 從來不存在的佈局，一路顯示「通過」，害我以為修正無效而往錯方向找了兩輪；改載 `dist` 裡真正編譯出來的 CSS 之後，立刻重現出使用者截圖的確切數字（1024×511 視窗下 React 頁 1024×576、上下各切 33px）。另外一次 `git stash` 在工作區乾淨時什麼都沒存，讓「修正前」的對照其實跑的是修正後——要對照舊版得用 `git checkout <sha>~1 -- <檔案>`。前端 969/969（+1）、tsc＋vite build | master（直接修） |
| 2026-08-16 | 修正 React 頁在全螢幕時過大、四邊被切掉（使用者回報）：根因是 `ReactSlideFrame` 的外框用 `width: 100%` ＋ `aspect-ratio: 1920/1080`——**高度由寬度推導出來，完全不看還有多少高度可用**。於是任何「投影片區域比 16:9 矮」的情況（也就是 16:9 螢幕扣掉工具列之後的每一種）外框都會長得比視窗高，被 `overflow: hidden` 裁掉。圖片頁沒有這個問題，因為 `object-contain` 本來就會同時對兩軸 fit。更糟的是元件裡那個「兩軸取小」的 `scale` 在這個情況下**是失效的**：它量的是外框自己的 rect，而外框高度恆等於寬度×9/16，所以 `height/1080` 與 `width/1920` 永遠相等，`Math.min` 取不到任何東西。修法是外框加 `max-height: 100%`（呼叫端有給 `maxHeight` 時仍以它為準）：外框因此停在被分配到的空間內，兩軸縮放才有真實的高度可量，投影片縮小並置中。刻意選這個而不是改成 `height: 100%` 填滿——沒有祖先具有確定高度時，百分比 `max-height` 只是解析不出來、退回原本的行為，而 `height: 100%` 會直接塌成 0。順手把外框樣式與縮放抽成純函式 `slideFrameBoxStyle()`／`slideFitScale()` 好讓修法本身測得到。診斷與驗證都用真實 Chrome＋真實元件跑：修正前 1920×1080 與 1366×768 兩種 16:9 視窗下投影片各被切 28px、修正後三種視窗（含 1680×1050）全部完整落在可用區內（1920×1024 → 投影片 1820×1024）；過程中還先排除了自己重現腳本的一個 bug——同一個 page 重複 `setContent` 會拿到第一次的佈局，讓四種方案看起來一模一樣。前端 968/968（+2）、tsc＋vite build | master（直接修，分支已 merge） |
| 2026-08-16 | 連結加上底線（使用者要求）：帶 `data-ms-href` 的元素加底線表示它是連結（`text-underline-offset: 0.15em`——投影片字級大，貼著文字的底線太擠）。刻意**不改顏色**：投影片的色盤是作者的，強制藍色會蓋掉他的設計，底線用 `currentColor` 是仍讀得出「這是連結」的最小標記；寫成 stylesheet 規則而非 inline，所以作者自己在 JSX 裡寫 `textDecoration: 'none'` 仍然優先（實測確認）。**沙箱與烘焙用同一條規則**——畫面上有底線、匯出的 JPG 沒有，正是烘焙存在的意義所要防的不一致，加測試同時比對兩份原始碼都帶著它。驗證：真實 Chrome 量 computed style（有連結 underline+pointer／無連結 none+auto／作者關掉 none+pointer 三種都對），再對真實烘焙出來的 JPG 量像素——有連結那行底下有 **180px 連續**深色（正好是三個 60px 中文字寬），無連結與作者關掉的兩行只有 39/45px（單一筆畫，非連續底線）。順帶修正規格 §4.3 一句與實作不符的描述（原寫「加上 cursor: pointer 與一個焦點外框」，焦點外框從未實作）。後端 pageOverlayAndFusion 14/14（+1）、reactSlideBake 9、reactSlide 22，前端 966/966、前後端 tsc＋vite build | feat/page-overlay-and-fusion（已 merge 回 master） |
| 2026-08-16 | 加上移動元素的功能（使用者要求，接續上一列）：在點選模式下直接**拖曳**元素即可移動，方向鍵微調 1px、Shift＋方向鍵 10px。座標不需要換算——iframe 本身固定 1920×1080、縮放是套在元素上的 `transform`，所以沙箱內的指標位移**就是**畫布位移。三個各自都會無聲失敗的點：(1) **只有絕對定位的元素能拖**，其餘寫 `left`/`top` 上去要嘛沒效果（static）要嘛相對版面位置偏移（relative），兩種都會讀成「拖曳壞了」——這些改為在面板上說明原因並提供「改成可自由擺放」（把當前矩形寫成 `position:absolute`＋`left`/`top`，按下去的瞬間畫面不會跳，因為使用者要的是「能移動它」不是「移動它」）；(2) **單位跟著元素走**，拖曳前先讀 inline 的 `left`/`top` 用的是 px 還是 %，算完換算回同一種，否則一份用百分比寫的投影片只要有人微調過一次就會變成像素；(3) **位移超過 3px 才算拖曳**，否則每一次「點一下選取它」都會順手把元素挪動一兩個像素。移動走與其他面板調整同一條路（先進未儲存 config、按儲存才寫進 JSX），所以拖過頭直接拖回來就好，不會每動一次就重編譯。**順帶修掉上一列留下的一個 bug：連結其實從來點不到**——沙箱 iframe 在非點選模式下是 `pointer-events: none`，加上手寫畫布那層覆蓋整個舞台，點擊根本進不了沙箱；新增 `interactive`，由呼叫端在「沒有別人要這個點擊」時（非點選、非手寫、非區域選取）且**該頁程式碼真的含 `data-ms-href`** 才開，否則一般 React 頁會白白把點擊從手寫畫布手上搶走。**另修一個既有的無聲漂移**：前端的可編輯 CSS 白名單少了後端 2026-08-15 補上的 `position`/`left`/`top`/`right`/`bottom`/`white-space`/`overflow`，前端 `normalizeStyleOverrides` 會在送出前把 `left`/`top` 丟掉，於是拖曳會看起來完全沒作用；補齊後加了一個**直接讀前端原始碼比對兩份清單**的測試，因為這種漂移兩個方向都不會有東西壞掉、也不會有任何回報（有一個前端斷言拿 `position` 當「會被擋掉」的例子，那個斷言只是因為漂移才成立，一併改掉）。驗證：真實 Chrome 實跑——px 元素拖曳精確落在 350px/380px、% 元素拖完仍是 20%/20%（單位保留）、版面排列的元素完全不動、拖曳後點擊仍能選取（門檻沒吃掉點擊）、方向鍵 +1 與 Shift +10 都對、`movable:false` 與 rect 正確回報。前端 966/966（+2）、後端 pageOverlayAndFusion 13/13（+1）、reactSlide 22／edit 22／bake 9、前後端 tsc＋vite build | feat/page-overlay-and-fusion（已 merge 回 master） |
| 2026-08-16 | 往頁面加入額外的文字與圖片＋融合回圖片頁（使用者先要求評估「一般頁面加這個功能」vs「加東西時自動轉 React 頁」，選定顯式轉換，並提出把「轉回圖片頁」當成 fusion；規格書 [`docs/page-overlay-and-fusion.md`](docs/page-overlay-and-fusion.md)）：評估的關鍵事實是**所有匯出只吃 `<page_uid>.jpg`**（[pptx.ts:67](backend/src/routes/pdfs/pptx.ts#L67)、[generateVideo.ts:102](backend/src/worker/steps/generateVideo.ts#L102)），因此加上去的東西要嘛進 JPG、要嘛只活在播放器裡——GSAP 的 `text-callout`／`overlay-image` 正是後者（既有缺陷，未在本輪修）。否決自動轉換：它的三個後果都是「畫面上正常、結果錯了」。改為顯式轉換，並依使用者追加要求把三件事做硬：(1) **烘焙不可用時不允許進入 React 模式**（`PUT` 對非 React 頁回 424；已經是 React 頁的存檔不擋，否則環境問題會變成既有頁面全部不能編輯）；(2) **fusion 烘焙失敗不再照樣轉換**——原本只記一行 warn 就還原，結果是頁面顯示轉換前的舊圖、使用者加的東西全部從畫面消失，改為維持 React 頁並讓前端問「重試／放棄更改仍轉回／留在 React」；(3) 轉換前回報會停播的 GSAP 效果數。圖片走**檔案＋`MS_ASSET("asset-….png")`**：不存 URL（換部署位址就失效）、不存 data URL（超過程式碼長度上限），沙箱與烘焙各自解析；兩邊都用**內嵌 data URL**，因為沙箱是 opaque origin、它自己發的請求不帶 session cookie 會 403（這正是背景圖當初被移到沙箱外的原因，差點又踩一次）。上傳以 sharp 實際解碼驗證（副檔名不是證據），SVG 一律拒絕（沙箱以 `<img>` 載入，而 SVG 是可帶腳本的文件）。連結做成元素上的 `data-ms-href` 而非包一層 `<a>`：沙箱沒有 `allow-popups`／`allow-top-navigation`，`<a>` 點下去會被瀏覽器直接擋掉，改為 postMessage 給父視窗、父視窗再驗一次 http(s) 才 `window.open(…, 'noopener')`（沙箱端的檢查防意外，父視窗端的才防惡意——程式碼可以手改）。順帶把採用頁面圖當背景的遮罩預設從 0.35 改為 0（那個值是為「整頁重寫」設計的，只加一個註記卻讓整頁變暗）。另修一個會讓功能無聲失效的點：烘焙原本只等元件產出 DOM，但 `<img>` 有 DOM 與有像素是兩回事，截圖會**時有時無**地漏掉圖片——加 `whenImagesSettled`（load/error 都算，5 秒上限，一張載不出的圖不該讓整份簡報匯不出去）。驗證：真實 Chrome 跑沙箱——`MS_ASSET` 已知素材回 data URL、未知回 ''、圖片實際載入渲染（naturalWidth 2／寬 200px）、真實點擊送出 `ms-slide-link` 且 iframe 未導航；真實烘焙的 JPG 在圖片位置量到紅色像素（255,0,0）、外側白色——即「加的圖確實進得了匯出」。後端新增 `pageOverlayAndFusion.test.ts` 12/12，既有 reactSlide 22／edit 22／bake 9／textExtract 23／deckOutline 4／textDetect 3 全綠，前端 964/964（+3）、前後端 tsc＋vite build。`reactSlideImportRecompile` 與 `react-slide-conversion` 兩個測試檔在**未改動的 master 上也會超時**，屬既有狀況 | feat/page-overlay-and-fusion（已 merge 回 master） |
| 2026-08-02 | （使用者要求）「設定生成風格」對話框可選單人／雙人模式。主持模式原本只能在上傳當下選，但它其實是生成時的決定（決定 pipeline 寫單人旁白或 Speaker 1／2 對談），且其他生成設定都在該對話框；先上傳後決定格式的人只能整份重生才能改。`POST /start` body 新增選填 `host_mode`，於排入 pipeline 前以 `COALESCE(?, host_mode)` 寫入（第一次生成即套用；未傳則保留既有值不被重設為 solo）。PromptModal 新增主持模式切換並沿用上傳時的選擇，`startProcessing` 帶上該值，補 4 個 i18n 鍵。順帶修正 `GET /api/pdfs` 查詢漏撈 `host_mode`，否則從首頁開啟對話框一律顯示 solo。驗證：前後端 tsc＋build、新增 3 組測試（指定即套用／未傳保留／非法值 400 且不改動）、後端 1546/1549（2 個失敗皆既有）、前端 835/835 | feat/host-mode-in-prompt-modal（已 merge） |
| 2026-08-02 | （使用者要求）新增「產生空白簡報」：`POST /api/pdfs/blank` 直接建立 `ready`、單一空白頁的簡報（沒有東西要生成，故不進 prompt／pipeline），並沿用目前瀏覽的類別、選填標題（預設「空白簡報」）。把白底 16:9 JPEG＋縮圖＋空 text／script 及其資料列路徑抽到 `services/blankPage.ts`，與既有「插入一張空白頁」共用，避免兩邊長出形狀不同的頁面（缺檔會顯示破圖而非空白頁）。前端在匯入按鈕旁加「空白簡報」，建立後直接進播放頁可立即逐頁新增，補 3 個 i18n 鍵。驗證：前後端 tsc＋build、新增 3 組測試（資料列與磁碟檔案齊全、預設標題、建立後可立即再加一頁）、後端 1542/1546（3 個失敗皆既有）、前端 835/835 | feat/blank-presentation（已 merge） |
| 2026-08-02 | （使用者要求）「從大綱新增多頁投影片」的對話輸入上限由 2000 放寬到 10000。根因不是邊緣案例：`AddPagesOutlineChatBodySchema` 每則訊息上限 2000，而對話歷史會把 AI 自己產生的大綱當 assistant 訊息送回驗證，任何堪用的大綱都超過 2000——等於同一支 API 拒絕它上一輪剛產出的內容；同檔 `outline_text` 早已是 10000，兩者不一致。新增 `MAX_ADD_PAGES_PROMPT_CHARS = 10000` 套用於 prompt／outline_text／chat 訊息，並補上中文錯誤訊息（原本直接吐 zod 英文原句，即截圖那句）。驗證：後端 tsc、新增 1 組測試、add-pages 20/20、後端 1540/1543（2 個失敗皆既有） | feat/add-pages-outline-10k（已 merge） |
| 2026-08-02 | （使用者回報 bug）選了 openrouter 供應商，簡報設定的語音卻列出 OpenAI 聲音。根因：上一輪新增第三個供應商後，全站仍有十餘處「是不是 gemini？不是就當 openai」的二分判斷，openrouter 一律落到 openai 分支——連帶影響聲音標籤、「使用全域設定」顯示的講者聲音、單頁與整份逐字稿改寫的人設、audio 紀錄與成本估算的模型名。修法：新增 `globalSpeakerVoicesFor(provider, settings)`（聲音名稱跨供應商不可互換，各讀各的）供詳情 API 與合成端使用；把上一輪的 `scriptStyleForTtsProvider` 擴大套用到兩條改寫 prompt 路徑；前端 `usePdfMetadata` 將 'openrouter' 解析為自身而非退回 'openai'，標籤統一走 `voiceLabelForProvider`，相關型別補上該值。驗證：前後端 tsc＋build、新增 2 組測試、後端 1538/1542（3 個失敗皆既有）、前端 835/835 | fix/openrouter-provider-fallthrough（已 merge） |
| 2026-08-02 | （使用者要求）新增 OpenRouter 作為 TTS 供應商以取用 Gemini 語音。實測確認 OpenRouter 的 OpenAI 相容 `/audio/speech` 可跑 `google/gemini-3.1-flash-tts-preview`：voice 用 Gemini 名稱、只接受 `response_format=pcm`、回 24 kHz 單聲道 PCM。合成比照 openai 逐段進行（剝 `Speaker N:` 前綴、逐段換聲音），不依賴 OpenRouter 是否轉送 Gemini 多講者設定；腳本因此走 OpenAI 雙人格式，新增純函式 `scriptStyleForTtsProvider` 收斂「provider → 腳本格式＋人設來源」。`TtsProvider` 加 `'openrouter'`，新增 `OPENROUTER_TTS_MODEL`／`_SPEAKER1/2`／`_SPEAKER1/2_VOICE` 並貫穿 config／aiSettings／系統設定 API／設定頁／i18n；PCM 包成 WAV 再交 ffmpeg。順手修掉前一輪缺陷：loudnorm 內部 192 kHz 會把取樣率帶到下游，使 24 kHz 語音被 aac 以 96 kHz 寫出，改為明確 `-ar 24000`（同頁 139,615→113,690 bytes、時長不變）。驗證：前後端 tsc＋build、對真實 API 端到端驗證（兩段不同聲音 → 可播放頁面，量測 147 Hz／212 Hz）、新增 3 組測試、後端 1536/1540（3 個失敗皆既有）、前端 835/835 | feat/openrouter-tts-provider（已 merge） |
| 2026-08-02 | （使用者回報 bug）深色下拉選單展開後看不見選項文字。根因：原生下拉清單由 OS 繪製，會繼承 `<select>` 的文字色但不繼承背景色，全站約 25 個「深底＋亮字」的 select 展開後都變成系統白底配淺字。修法：`index.css` 加一條 `select option` 規則讓選項採用主題色（`--color-surface`／`--color-text`），一次修好全站、深淺主題皆可讀，個別 select 仍可在 `<option>` 加 class 覆寫；TtsDialog 兩個 select 另補上原本缺的文字色並以 `OPTION_CLASS` 維持深底亮字。驗證：前端 tsc＋vite build、835/835、確認規則已進 build 產物；展開中的清單由 OS 繪製、headless 截圖抓不到，故未做視覺驗證 | fix/select-option-colors（已 merge） |
| 2026-08-01 | （使用者要求）把 `gemini-speaker-persona-block.md` 正名為 `speaker-persona-block.md`。該範本內容與 provider 無關，Gemini／OpenAI 兩條逐字稿路徑加上單頁改寫共 4 個載入點都用它，差別只在餵入的人設變數；舊檔名會讓人誤以為只影響 Gemini。純改名並更新 4 個載入點。因 `loadPromptTemplate` 找不到檔案會靜默退回內建 fallback，而 fallback 內容與檔案完全相同、無法從輸出分辨，故實測驗證：新路徑回傳檔案內容、舊路徑回傳哨符，確認真的讀到檔案。未做分家（等兩者需求分歧再比照 `user-style-block*.md` 拆）。驗證：前後端 tsc、prompt／逐字稿／TTS 測試 66/66、後端 1535/1538（2 個失敗皆既有） | refactor/rename-speaker-persona-block（已 merge） |
| 2026-08-01 | （使用者要求）簡報層級的雙人聲音設定，並讓它優先於全域。`pdfs` 新增 `tts_speaker1_voice`／`tts_speaker2_voice`（NULL＝沿用全域）；新增純函式 `resolveSpeakerVoice` 把優先序改為「簡報 → 全域 → 簡報單一聲音」（原本全域無條件覆蓋簡報，才會出現在播放頁換聲音沒作用）。TtsDialog 於雙人模式顯示 Speaker 1／2 兩個選單，各自首選項為「使用全域設定（<實際聲音>）」，全域未設時顯示「未設定，沿用上方聲音」；單人模式維持單一選單。`PATCH /tts-settings` 寫入兩欄、`GET` 詳情一併回傳簡報層級與目前全域值供 UI 標示；`synthesizeAudio` 直接從簡報讀取（避免四個呼叫端漏接），複製與 ZIP 匯入均帶著這兩欄，`stage='audio'` 紀錄存套用優先序後實際使用的聲音。Gemini 走 `multiSpeakerVoiceConfig` 一併支援。驗證：前後端 tsc＋vite build、新增 6 組測試、後端 1535/1538（2 個失敗在 master 同樣失敗）、前端 835/835 | feat/per-deck-speaker-voices（已 merge） |
| 2026-08-01 | （使用者回報 bug）TTS：語氣／人設沒進語音、Speaker 2 音量偏小。查 `UvfBOfejHb` 的 `page_generation_prompts` 發現送給 OpenAI 的只有 text／voice／speed——`[[ 語氣 ]]` 解析出的 `instruction` 只寫進 log、人設只影響 LLM 台詞用字，朗讀完全不受影響。修法：`buildTtsInstructions({tone, persona})` 把逐段語氣與該講者人設帶進 OpenAI `instructions` 欄位（`supportsTtsInstructions` 擋掉會拒絕該欄位的 tts-1／tts-1-hd）。音量則因每段是獨立 TTS 呼叫、之前直接串接後只整檔處理而落差保留，改用 `buildSegmentLoudnessConcatArgs` 以 `filter_complex` 對每段各自 loudnorm 再 concat（單段退回 `-af`）；實測 20 dB 落差的兩段由 -15.2／-35.1 dB 變成 -15.3／-15.4 dB。另把 speaker1／2 的 voice 與 persona 寫進 `stage='audio'` 紀錄（原本只記簡報層級 voice，會誤導）。「切換 voice 沒用」查證為既有設計：dual 模式下設定頁的 Speaker 聲音本就覆蓋簡報層級聲音，未改。Gemini 路徑刻意不動（其設計不把人設塞進朗讀內容）。驗證：後端 tsc、新增 11 組測試、TTS 相關 60/60、完整套件 1528/1532（3 個失敗皆既有） | feat/tts-instructions-and-loudness（已 merge） |
| 2026-08-01 | （使用者要求）逐字稿最大長度的三個輸入列改成「不合法標紅、不自動改值」。原本 TtsDialog／RegenAllDialog 在 `onChange` 直接套 `normalizeScriptMaxChars`（打「8」立刻變 80，無法從頭輸入 800），PromptModal 更是 `Number(v) || 150`（無法解析就靜默跳回 150）。新增純函式 `parseScriptMaxCharsInput`（只判斷不改寫：純十進位整數且 80–2000，小數／`1e3` 等一律不合法而非取整；空字串＝未填）與共用 hook `useScriptMaxCharsInput`（保留原文、僅在合法時往外送值、外部值變更才同步回輸入框且不改寫等價文字如「0350」，`allowBlank` 區分留空＝系統預設與必填）。三處 UI 於不合法時輸入框與提示轉紅並顯示新 i18n 鍵 `play.scriptMaxCharsInvalid`，對應送出按鈕停用（RegenAllDialog 只在勾選重生逐字稿時擋）；`normalizeScriptMaxChars` 保留給 PlayPageSidebar 帶入對話框初始值。驗證：前端 tsc＋vite build、新增 5 組測試、前端 835/835（含 i18n parity） | fix/script-max-chars-input-validation（已 merge） |
| 2026-08-01 | （使用者要求）新增任何簡報時一律歸入目前所在的類別。原本只有首頁上傳 PDF 有此行為、且是上傳完再補打 `PATCH /category`（多一次往返、中間短暫落在 general），其餘入口（文字匯入、YouTube、`/api/prompt-text`、ZIP 匯入、批次建立合輯、搜尋頁建立複習簡報）全部忽略目前類別。改法：建立類端點接受用戶端傳入的類別並在**建立當下**寫入資料列——`POST /api/pdfs`（multipart 欄位）、`/api/prompt-text`、`/api/youtube`、`/api/pdfs/collections`、`/api/pdfs/from-pages`（body）、`/api/pdfs/import.zip`（query，因 zip 直接串流落地不解析同批欄位；優先序為用戶端指定 > 匯出檔記錄 > 預設）。新增後端 `normalizeNewPdfCategory`（空白／非字串／>80 字／保留篩選值 `__all__`、`__recent__` 皆退回預設，不擋建立）與前端 `activeCategory.ts`（`categoryForNewItem` 純函式＋`readActiveCategoryForNewItem`），供 HomePage／UploadButton（新 `category` prop）／ImportTextPage／GlobalSearchBox 共用；複製簡報維持沿用來源類別。驗證：前後端 tsc＋vite build、新增測試 5/5＋4/4、前端 830/830、後端 1521 項 1518 通過（唯二失敗在 master 重跑同樣失敗，屬既有問題） | feat/new-presentation-inherits-active-category（已 merge） |
| 2026-07-26 | （使用者要求）MCP 新增 `upload_txt` 與 `define_prompt` 兩個工具，讓 agent 不需 PDF、不開瀏覽器即可從純文字大綱端到端建立並生成簡報。`upload_txt`：以 multipart `text/plain` 上傳大綱到 `POST /api/pdfs` 建立 `awaiting_prompt` 簡報，工具說明中詳述建議大綱格式（`Slide N: 標題`＋`- 重點`、頁間空行；也接受自由格式由 AI 分頁）；選填 `title`，省略時用約定檔名 `prompt-outline.txt` 交由 AI 命名。`define_prompt`：設定簡報風格（`prompt`）、圖片風格（`image_style_prompt`）、逐字稿長度（`script_max_chars_per_page` 80–2000）與單／雙人模式（`host_mode`）並正式啟動生成——`host_mode` 不在 `/start` body，故先 `PATCH /script-settings` 再 `POST /start`（在 pipeline 排入佇列前生效）。同步更新 docs/mcp-guide.md（工具表新增兩列、工具數 7→9、新增文字大綱範例流程）。驗證：backend tsc 通過、`npm --workspace backend run build` 通過、stdio `tools/list` 冒煙測試確認兩工具皆註冊 | feat/mcp-upload-txt-define-prompt | 把「離開即計」改為「離開—返回」寬限模型：離開時記時間戳＋啟 10 秒計時器（桌機背景仍觸發，一直沒回來也能在寬限後計入），返回時以 wall-clock 時間差判定（`shouldCountAfterReturn`，未達 10 秒不計）——時間差為主是為了正確處理手機（背景時 JS 凍結、計時器不跑，回來才補判）。同次離開最多計一次、連帶多事件併為一次。門檻 `RETURN_GRACE_MS`＋純函式 `shouldCountAfterReturn` 放 quizProctor.ts。驗證：前端 tsc＋vite build＋quizProctor 9/9（新增寬限測試） | feat/quiz-return-grace（已 merge） |
| 2026-07-19 | （使用者要求）測驗監考作答期間保持螢幕常亮（Screen Wake Lock）。使用者問能否防止考試期間手機進背景——已說明純網頁無法真正阻止（OS 控制），現有為「偵測到離開就警告／鎖卷」，經確認只加 Wake Lock 降低意外背景。QuizProctorGate 於 testing 階段請求 `navigator.wakeLock.request('screen')` 保持螢幕常亮，避免螢幕逾時鎖屏誤觸違規；頁面隱藏被系統釋放後於返回可見時重新取得，離開 testing／卸載釋放，不支援瀏覽器靜默略過。真正鎖住單一 App 需裝置端（iOS 引導使用模式／Android 螢幕固定）屬後續。驗證：前端 tsc＋vite build＋quizProctor 8/8 | feat/quiz-screen-wake-lock（已 merge） |
| 2026-07-18 | （使用者要求）問答題閱卷加「修正評分標準提示」，讓老師給 AI 評分指示（收緊／放寬標準與項目）。`quiz_sets` 新增 `grading_instruction` 欄位（idempotent migration）；`buildEssaySystemPrompt`／`gradeEssayAnswer` 接受該指示作為優先準則；essay 上傳路徑帶入已存指示（新上傳作答也套用）；GET essay-answers 回傳指示；新增 `POST .../essay-regrade`（存指示＋用磁碟照片對所有作答重新閱卷、只刷新 AI 分數/評語、保留老師改分），抽出 `loadEssayPhotoDataUrls`／`listEssayAnswersForQuiz`。前端 EssayAnswersPanel 加指示文字框（預填）＋「以此標準重新閱卷」按鈕，API 加 `regradeEssayAnswers`，新增 i18n 7 鍵。驗證：前後端 tsc＋vite build＋i18n 24/24＋後端 regrade 測試（初評 3→重評 9、指示持久化）＋測驗 30/30、quizEssayGrading 3/3 | feat/essay-grading-instruction（已 merge） |
| 2026-07-18 | （使用者回報 bug）測驗問答題多張照片無法上傳。根因：全域 `@fastify/multipart` 設 `limits:{files:1}`，essay 上傳路由沿用之，迭代第 2 個檔案時 busboy 丟 `FilesLimitError`，被 catch 轉成 413，故超過 1 張必失敗。修法：essay 路由改用 `request.parts({ limits:{ files: MAX_ESSAY_PHOTOS(=10) } })`（比照 page-operations 的 files:2），fileSize 由全域深合併保留；前端 EssayAnswerUploader 單題也對齊上限 10。驗證：前後端 tsc＋vite build＋後端新增真 multipart 多照片上傳測試（sharp 造 2 張 PNG→201、photo_count=2）＋測驗測試 29/29 全綠 | fix/essay-multi-photo-upload（已 merge） |
| 2026-07-18 | （使用者回報 bug）測驗「AI 產生／修改問題列表」回 500，實錯為 `changed_questions[0].id` → `String must contain at least 1 character(s)`。根因：編輯模式 prompt 叫模型「新增題目 id 留空」，模型回 `id:""`，但 `changed_questions` 的 `GeneratedQuizQuestionSchema.id` 是 `.min(1).optional()`（只放行省略、不放行空字串），驗證失敗→callChatJSON 重試 2 次仍拋例外→路徑無 try/catch→500；同 schema 又要 options≥2，無法回傳/保留 essay。修法：(1) 新增編輯專用 `EditedQuizQuestionSchema`（id 允許空字串＝新題、options 可空＝支援 essay，選項數留待存檔把關）；(2) `normalizeGeneratedQuestion` 支援 essay；(3) prompt 改「新增題目請省略 id 欄位」並說明 essay 型別；(4) generate 的 LLM 呼叫包 try/catch，失敗回乾淨 502（AI_GENERATION_FAILED）而非 500。驗證：後端 tsc＋新增空 id/essay 合併測試＋測驗測試 28/28 全綠 | fix/quiz-edit-empty-id-500（已 merge） |
| 2026-07-18 | （使用者回報 bug）測驗問答題存不下來，存檔報 `String must contain at least 1 character(s)`。根因一：編輯器共用題目結構，`emptyQuestion` 帶 4 個空選項 `{text:''}`，切成問答題時只改 type 沒清選項，後端 `QuizOptionSchema.text.min(1)` 對空選項報錯（400）。根因二：POST/PUT 存檔用 `normalizeQuestions`，其生成用 schema 要求 options≥2，essay 無選項會丟例外（500）。修法：(1) `SaveQuizBodySchema` 以 `z.preprocess` 在驗證前清空 essay 的 options/answer_indices（任何來源殘留選項都不再擋存檔）；(2) 新增 essay-aware 的 `normalizeSavedQuestions` 供存檔用，不走 ≥2 選項的生成 schema；(3) 前端切題型為 essay 時清空選項、切回選擇題補回空白選項。驗證：前端 tsc＋vite build、後端 tsc＋新增空選項 essay 存檔測試＋測驗測試 27/27 全綠 | fix/essay-question-save（已 merge） |
| 2026-07-18 | （使用者要求）測驗問答題加上 App 內即時相機拍照作答。盤點後發現問答題（essay）功能其實已完整（後端 AI 視覺閱卷＋上傳路由＋老師覆核改分；前端出題／學生 EssayAnswerUploader 拍照上傳／老師 EssayAnswersPanel 閱卷），唯一缺口是學生端 `<input capture="environment">` 只有手機會開相機、桌機退化成選檔。經與使用者確認方向為「加 App 內即時相機」：EssayAnswerUploader 新增 getUserMedia 即時預覽＋「拍照」把影格畫到 canvas→toBlob JPEG File，相機拍的與選檔的照片累積成同一份清單、可逐張移除，走既有 uploadEssayAnswer 上傳；關閉／卸載釋放串流與 object URL，不支援／被拒有退回提示，手機維持原體驗。新增 i18n pickFile／cameraOpen／cameraCapture／cameraClose／cameraUnsupported／cameraDenied／removePhoto（zh-TW／en）。驗證：前端 tsc＋vite build＋i18n 24/24（相機屬裝置行為，實機拍照上傳待真實裝置驗證） | feat/essay-in-app-camera（已 merge） |
| 2026-07-18 | （使用者要求）頁面評論放寬長度上限＋可調字型大小。(1) 長度：評論字數上限原為 2000，較長內容（尤其把 AI 導師問答存成評論）被截斷、無法完整保留；放寬至 20000（仍留上限防濫用）。後端 comments.ts 抽出 `MAX_COMMENT_LENGTH` 常數（create／patch schema 共用），前端新增共用常數 `commentLimits.ts` 的 `MAX_COMMENT_LENGTH`，PlayPageSidebar 的新增／編輯 maxLength＋長度提示、PageAskPanel 存筆記截斷點都改用之（前後端一致避免前端擋不住→後端 400）。(2) 字型：評論列表原寫死 `text-[11px]`，加入 A－／A＋ 字級控制（11–24px、預設 13、存 localStorage，比照 Notebook 面板），以 inline fontSize 套用到評論卡片與輸入框、中繼資料改 em 相對字級隨之縮放，MarkdownMath 內容本就相對字級故一併縮放；新增 i18n 鍵 commentsFontSize／FontSmaller／FontLarger（zh-TW／en）。驗證：前後端 tsc、前端 vite build＋825/825、後端新增長度測試（5000 字接受、20001 字 400）＋評論相關 28/28 全綠 | feat/comment-length-and-fontsize（已 merge） |
| 2026-07-15 | （使用者回報）逐字稿語氣標記 `[seriously]` 被 TTS 當文字唸出來。根因：系統有兩套標記——OpenAI 用雙括號 `[[ 語氣 ]]`（`splitByToneMarkers` 拆成指令、不朗讀），Gemini 的 prompt 要求插入單括號英文標籤 `[seriously]`／`[excitedly]` 作情緒指令，但送 TTS 前只清 `{{...}}` 與 `[[ ]]`，單括號標籤原封送進 TTS——Gemini 偶爾照唸、切 OpenAI TTS 必被唸出；字幕 `splitScriptIntoSentences` 同樣只濾雙括號故標籤也顯示在螢幕上。經確認決定一律移除。修法：新增 exported 純函式 `stripSpokenToneTags`，送任何 TTS 前一併移除 `{{...}}` 與單括號英文標籤（`/\[[A-Za-z][A-Za-z ]*\]/g`）並收合空白，雙括號中文語氣與數字引註 `[1]` 皆不誤傷；前後端鏡像 `textSentences.ts`／`subtitles.ts` 的 split 同步加 `INLINE_TONE_TAG_RE`（不改斷句邊界故 sentence index／transcript-line 觸發對齊不變）。採消費端移除故既有已生成腳本也即時生效、不需重生。驗證：前後端 tsc＋vite build、`synthesize-audio` 30/30、字幕相關 26/26、前端 `subtitles` 17/17 全綠 | fix/strip-inline-tone-tags-tts（已 merge） |
| 2026-07-15 | （使用者要求）測驗修改 AI 改題不再整組覆寫、只更新指定題目。原本 `quizzes/generate` 不論建立或修改都讓 LLM 依 `existing_questions` 重寫整份 `{title, questions}`，前端再全量 `setQuestions` 取代，老師只想改幾題時未被輸出的題目就被刪除。修法：`existing_questions` 非空時走 patch 模式，system prompt 要求 LLM 只輸出要新增/修改的題目與要刪除的 id（`{title, changed_questions[], removed_question_ids[]}`，新 schema `QuizEditResponseSchema`），後端以 `mergeEditedQuestions()` 併回——帶既有 id 就地更新、空/新 id 附加、`removed_question_ids` 刪除，其餘（含 essay）原樣原位保留；建立模式不變、API 契約仍 `{title, questions}` 故前端零改動。抽出 `normalizeGeneratedQuestion`／`nextFreeId` 共用。驗證：前後端 tsc、新增 patch 編輯測試、quizzes 26/26；完整後端 1463/1466（2 個既存於 master 的 pages-api share/sync 失敗與本改動無關） | feat/quiz-edit-partial-update（已 merge） |
| 2026-07-13 | （使用者回報 bug）測驗入口按鈕淺色模式對比不足：header「測驗生成」與 sidebar「進入測驗」兩顆按鈕用 `text-fuchsia-100` 無 `dark:` 變體，位於 `bg-surface`（淺色為白底），近白 fuchsia 字疊在 `bg-fuchsia-500/15` 藥丸底上實測僅 1.04:1、幾乎不可見。修法：改用專案既有主題化樣式 `text-fuchsia-700 dark:text-fuchsia-200`（比照 AnimationEditorTab／PlayPageSlidePanel），WCAG 驗證淺色 5.25:1、深色 8.58:1 皆過 AA。驗證：前端 tsc＋vite build 通過，對比以 WCAG 公式數值確認 | fix/quiz-entry-light-contrast（已 merge） |
| 2026-07-13 | （使用者回報 bug）follower（唯讀學生）進不去測驗頁：header 測驗入口是導航 `Link`，卻被放進「生成」群組並套用 `isReadOnlyProcessing`（含 `shareIsReadOnly`）禁用，唯讀分享的學生恰被 `pointer-events-none opacity-40` 擋下；而自動導航只在 `imageOnlyFullscreen` 觸發，非全螢幕學生兩條路皆不通。修法：header 測驗入口不再隨 `isReadOnlyProcessing` 禁用，改為只在缺 `pdfId` 時禁用（比照 sidebar「進入測驗」入口），唯讀學生進去只見作答／複習介面（編輯功能由 `canEditQuiz` 把關）。驗證：前端 tsc＋vite build 通過 | fix/follower-quiz-entry-enabled（已 merge） |
| 2026-07-13 | （使用者回報 bug）閒置學生從 master 作答名單消失：`pruneExpiredClients` 在 client 超過 30 秒 CLIENT_TTL_MS 沒輪詢（背景分頁節流／關閉分頁／斷線）時連同 `quizProgress` 一併刪除，老師看不到該學生也無法允許重新進入。修法：新增 `deleteQuizProgressUnlessActive`，`pruneExpiredClients` 與 `/sync/leave` 保留屬於進行中測驗的進度，其生命週期由開始/切換/結束測驗與 `resetSyncMode` 管理（照常清空、不跨輪外洩）。驗證：後端 tsc；新增 sync-quiz-progress-persist 3/3＋既有 sync 測試共 14/14 通過 | fix/quiz-progress-persist-until-end（已 merge） |
| 2026-07-13 | （使用者回報 bug）測驗監考死結修正：學生離開兩次被鎖定強制交卷後，master 端顯示「允許重新進入」；但學生在「本次測驗已結束」畫面按鍵/切回視窗會觸發 `focus`/`visibilitychange` 重抓測驗清單，使進度回報 effect 以「已答題數 ≥ 總題數」重算出 `submitted:false` 並覆寫回報，master 端翻回「作答中」、解鎖按鈕消失，而學生端 localStorage 鎖定仍在。修法：(1) `quizProctor.ts` 新增 `isQuizSessionEnded`（鎖定或已完成即結束），進度回報 effect 於已結束時跳過，允許重新進入清旗標後自動恢復；(2) master 端「允許重新進入」按鈕改為作答中也顯示以供救援。驗證：前端 tsc、quizProctor 8/8、全套 823/823、vite build 通過 | fix/quiz-proctor-ended-progress-flip（已 merge） |
| 2026-07-10 | （使用者對話要求）修正複製簡報失敗與受控資源外洩。根因：合輯簡報（collection）與複習簡報（from-pages）建立時只寫 DB 與頁面檔、**未寫 `metadata.json`**，而 `/duplicate` 硬要求 `metadata.json` 存在（缺檔即 throw「metadata not found」→ 500）。修法：(1) shared.ts 新增 `buildMetadataFromDb(pdfId)`（由 pdfs+pages 重建 metadata）；collections.ts／from-pages.ts 建立後即寫 metadata.json。(2) `/duplicate` 在 `metadata.json` 缺失時改由 DB 合成（`readMetadata(id) ?? buildMetadataFromDb(id)`），並保留 `source_type`（合輯仍是合輯）與每頁 `link_pdf_id`／render_type／animation_spec／notebook_path；讀取權限檢查補上遺漏的 `aclCtx`（唯讀分享的私有簡報先前會誤 403）。(3) 受控資源：`fs.cp` 後一律刪除複本的 `quiz-recordings/`、`quiz-essay/`（學生監考錄影與問答照片，屬 PII，任何人複製都不帶走）；quiz_sets／page_polls 的「定義」只有在複製者具**編輯權限**（`canEditPdf`）時才複製，唯讀複製者只得投影片，且學生作答資料（attempts/votes/recordings/essays）一律不複製。驗證：後端 tsc；新增 duplicate 3/3＋collections/from-pages/quizzes/revision/detail-permission 回歸 131/131 全綠 | fix/duplicate-collection-metadata-and-controlled-resources |
| 2026-07-10 | （使用者對話要求）Jupyter notebook 頁面唯讀模式保留「與寫入權限無關」的檢視控制項。原本整條頂部工具列以 `{editable ? (...) : null}` 包住，唯讀時連下載、字型大小、版面切換、輸出比例都消失。改為工具列一律渲染：左側新增/移動/刪除 cell 群組與右側 kernel 選擇/執行/重啟/清除輸出/上傳等**寫入類**控制項仍以 `editable` 個別包住；下載 `.ipynb`（📥）、字型 A－/A＋、版面 split/stack 切換、split 時的輸出比例滑桿一律顯示。頁腳的複製原始碼/複製輸出、上一/下一 cell 導覽與鍵盤 ↑/↓ 導覽本就不受 editable 限制，維持可用。相關 handler（downloadNotebook/changeFontSize/toggleCellLayout/changeOutputShare）本就無 `!editable` 早退，安全暴露。驗證：前端 tsc＋vite build＋811/811 測試全綠 | fix/notebook-readonly-view-controls |
| 2026-07-10 | （使用者對話要求）簡報改寫即時同步：當簡報被他人改寫時，所有開著該簡報的客戶端自動更新；只有「目前頁」被改寫才更新畫面，且不打斷正在播放的語音，非目前頁改寫完全不驚動。後端：`PdfDetailPage` 序列化加每頁 `updated_at`；新增輕量 `GET /api/pdfs/:id/revision`（`{updated_at,page_count,status}`，與 detail 同讀取守門含 share token）。前端：圖片/音訊 cache-bust 由 deck 層級改為 per-page（主圖與音訊版本鍵用 `currentPage.updated_at`，側邊縮圖維持 deck 層級以免換頁全刷）；新增 `useLiveContentUpdate` hook 每 6 秒輪詢 revision、變更即背景 `reloadDetailContent`（不覆寫編輯中欄位）。因音訊 effect 只依 `page_number`＋per-page bust，只有真正改動的頁刷新、語音不中斷。驗證：前後端 tsc、後端 revision 3/3＋detail-permission 92/92、前端 811/811＋vite build 全綠 | feat/live-content-update |
| 2026-07-10 | （使用者對話要求）合輯簡報：在首頁選多份簡報生成一份「合輯簡報」，每頁為一份來源簡報的 AI 摘要＋指向該簡報的連結；用它生成測驗時聚合所有來源簡報的內容出題。後端：`pages` 新增 `link_pdf_id`（idempotent migration，非 FK）、`source_type` union 加 `'collection'`、型別/序列化（含 `link_pdf_title`）；新端點 `POST /api/pdfs/collections`（`registerCollectionRoutes`，逐份來源以 LLM 產生摘要為一頁、封面複製來源首頁圖、`link_pdf_id` 指向來源，LLM 失敗以標題退回；id 用 `nanoid(PDF_ID_SIZE)` 以通過下游 `PDF_ID_RE` 參數守門）；`quizzes/generate` 的 `readQuizContext` 於 `source_type='collection'` 時聚合所有 `link_pdf_id` 來源內容（依來源數平均分配、整體上限 60000 字），`generate-quiz-question` 單題於合輯頁改用連結來源內容。前端：API `createCollection`、首頁批次工具列（已選 ≥1）「生成合輯簡報」按鈕（完成導向新合輯播放頁）、PlayPage 於 `link_pdf_id` 頁顯示「🔗 開啟原簡報」連結；zh-TW/en 各 5 鍵。驗證：前後端 tsc 通過；後端 collections 2/2＋from-pages／quizzes／generate-quiz-question 回歸 34/34；前端 HomePage＋i18n 37/37 全綠 | feat/collection-presentation-quiz |
| 2026-07-10 | （使用者對話要求）AI 動畫編輯器 z-index 提高避免被 header 擋住。播放頁 header 為 `z-[1000]`，而 AI 自訂動畫編輯器對話框（及焦點框放大編輯對話框）只有 `z-50`，全螢幕 modal 頂部被固定 header 蓋住。兩者提高至 `z-[1100]` 使其疊在 header 之上。驗證：前端 tsc＋vite build 通過 | fix/animation-editor-zindex |
| 2026-07-10 | （使用者對話要求）沒有聲音檔的頁面動畫無法播放＋自訂動畫播完應定格。根因：整個播放引擎綁在 `<audio>`（currentTime 靠 timeupdate、播放靠 audio.play()），無音訊頁 audio.play() 直接失敗、timeupdate 不觸發，GSAP timeline 與 custom-script 都無從推進。改為：無可播放音訊且有動畫的頁面以計時器推進 currentTime（比照 handleEnded 動畫延長機制），由 isPlaying 驅動的 effect 啟停、playPause 切換、seek／preview 改走計時器、進度條 duration 取動畫總長、pause-playback 效果會停下計時器；只有 sync master 本地推進，follower 仍依廣播 currentTime/isPlaying。另夾住送進 custom-script sandbox 的 `t` 至該效果 `api.duration`，未設消失時間時動畫定格在最後一幀而非循環／空白。驗證：前端 tsc＋vite build＋animationSpec/playbackReadiness 測試 65/65 通過 | fix/animation-plays-without-audio |
| 2026-07-10 | （使用者對話要求）AI 動畫編輯器（custom-script 的「AI 自訂動畫編輯器」對話框）視窗大小固定，不因內容增加而變高。原外層用 `max-h-[90vh]`，視窗高度會隨聊天訊息／串流程式碼累積從小長到 90vh，造成視窗忽高忽低。改為固定 `h-[90vh]`；內部各區塊本就以 `min-h-0 flex-1 + overflow-y-auto` 自行捲動，溢出內容於各自容器捲動而非撐高對話框。驗證：前端 tsc＋vite build 通過 | fix/ai-animation-editor-fixed-height |
| 2026-07-09 | （使用者實機回饋，UI 對比）NotebookPanel 工具列／頁腳按鈕在淺色主題下用 `text-text-muted`（上下移動／導覽鈕甚至無文字色）太淺看不到；統一提升為主文字色 `text-text`（狀態文字保留 muted）。前端 tsc＋vite build 通過。★ 使用者截圖同時證實 **notebook 就地執行在瀏覽器實機成功**（`In[1]` 輸出＋traceback＋耗時 483ms 皆正常顯示）。備註：本輪發現另一 agent 並行於 master commit（Gemini TTS 47aa531）致我的工作落 detached HEAD，已保存 `jupyter-integration-work` 分支並 merge 回 master（保留雙方工作、無衝突） | master（NotebookPanel）；備份分支 jupyter-integration-work |
| 2026-07-09 | （使用者實機回饋「按執行看不到輸出」）根因＝jupyter_server 版本過舊。前端 `@jupyterlab/services@7.6` 的 kernel WebSocket 用 `v1.kernel.websocket.jupyter.org` binary subprotocol（jupyter_server 2.0+），但機器只有 jupyter_server **1.4.1**（舊 JSON protocol）——cell 有執行但前端收不到 iopub 訊息故無輸出（手寫舊 protocol 的驗證會過、前端 lib 不會，正是此差異）。修法：start.sh 加 `ensure_jupyter_bin()` 挑 jupyter_server ≥ 2（優先專用 `.jupyter-venv`／系統夠新則用之／都不行自動建 venv 裝 jupyter_server＋ipykernel），`start_jupyter` 改用之；`.jupyter-venv/` 入 gitignore。**實機驗證**：建 venv 裝 jupyter_server 2.14.2→start_jupyter 起它→前端同一套 `@jupyterlab/services` 執行 `print(1+1)` 收到 `2`（JLAB RESULT: PASS）。至此 notebook 就地執行對前端真實可用 | master（start.sh） |
| 2026-07-09 | （使用者對話要求）本機 Jupyter server 改用 https。`JUPYTER_PROXY_TARGET` 可用 `https://`；後端代理對 loopback 自簽憑證於 HTTP（undici `connect.rejectUnauthorized:false`）與 WebSocket（`wsClientOptions.rejectUnauthorized:false`）略過驗證；`start.sh` 的 `start_jupyter` 偵測 https target 時以自簽憑證啟動 Jupyter（`--ServerApp.certfile/keyfile`，共用抽出的 `ensure_self_signed_cert`，重用 --https 憑證路徑），無 openssl 則明確警告。**實機驗證**：start_jupyter 起 https Jupyter→curl -k 直連 200→後端代理端到端（未認證 401、帶 session 200 回真實資料）。**★ 完整執行鏈端到端通過**：經後端代理建 kernel（HTTP）＋連 kernel WebSocket（含 session 握手驗證）送 `execute_request`，`print(1+1)` 於真實 kernel 執行回傳 `2`（RESULT: PASS）——證實 HTTP＋WebSocket 代理＋session gate＋kernel 執行全鏈可用。備註：後端到 Jupyter 屬 loopback server-to-server，http 本已安全；改 https 為依使用者要求 | master（jupyterProxy.ts＋start.sh） |
| 2026-07-09 | （使用者對話要求）把啟動本機 Jupyter server 整合進 `start.sh`。新增 `read_env_var`（讀 .env）＋`start_jupyter`（依 JUPYTER_ENABLED/JUPYTER_PROXY_TARGET，base_url 對齊 `<NB_PREFIX><JUPYTER_PROXY_PREFIX>`、host/port 取自 target、綁 localhost 無 token 啟動；port 已佔用則沿用、找不到 jupyter 只警告）；兩個 cleanup 路徑於 INT/TERM 一併回收 Jupyter；僅 backend/all 模式啟動。**實機端到端驗證通過**：真實 .env→start_jupyter 起 Jupyter Server 1.4.1→後端同源代理 `/jupyter/api/*`（未認證 401、帶 session 200 回真實 kernel 資料）。順帶修正 .env 分行（JUPYTER_ENABLED/JUPYTER_PROXY_TARGET）與一個 commit 誤落殘留分支的問題 | master（start.sh；含前述 feat/jupyter-backend-proxy） |
| 2026-07-09 | （使用者對話要求）同源後端反向代理到本機 Jupyter server——營運者不必外接 JupyterHub/nginx 即可啟用就地執行。後端把 `<NB_PREFIX><JUPYTER_PROXY_PREFIX>/*`（HTTP＋WS）代理到 `JUPYTER_PROXY_TARGET`（本機 Jupyter），瀏覽器同源連線、內部 Jupyter 不對外；掛載路徑用獨立 `JUPYTER_PROXY_PREFIX`（預設 /jupyter）避免與 MakeSlide 路由衝突；connection 端點回掛載路徑，前端不改。安全：HTTP preHandler＋WS verifyClient 都以有效 session 為門檻。相依 @fastify/http-proxy@^9；純函式 jupyterProxyEnabled／jupyterProxyMountPath／sessionSubFromCookieHeader。驗證：jupyter-proxy 5/5＋jupyter-connection 回歸 4/4＋後端 tsc（端到端待部署實機）。修正先前 commit 意外落在殘留分支的問題，已正確 merge master | feat/jupyter-backend-proxy（已 merge） |
| 2026-07-09 | （依 LOOP.md 第 2 條分析 notebook 顯示層，新增階段 7「顯示層強化」5 項並完成 7a）7a：顯示 cell 執行編號 `In [n]`——`execution_count` 已存但未呈現。純函式 `executionCountLabel`（已執行 `[n]`／未執行 `[ ]`）；NotebookPanel code cell 原始碼上方顯示 `In [n]:`（JupyterLab 同款）。驗證：nbformatModel 26/26、前端 tsc＋vite build。另診斷使用者實機 `/api/kernels` 失敗：`.env` `JUPYTER_ENABLED=true` 已生效但 `JUPYTER_BASE_URL` 未設＝同源，而同源 app server 無 Jupyter，需運維層接 Jupyter server（反向代理或顯式 URL），非程式 bug。另新增 7b（md 預覽）／7c（耗時）／7d（搜尋）／7e（快捷鍵說明）待後續。**使用者要求本輪後暫停 loop** | feat/notebook-execution-count（已 merge） |
| 2026-07-09 | （Jupyter 整合階段 6c，階段 6 全部完成）Run all——`nbformatModel` 加純函式 `codeCellIndices`；NotebookPanel kernel 工具列加「全部執行」鈕，依序執行所有 code cell、local `working` 串接、逐格串流、遇錯停止（stop-on-error）、最後寫回；執行中/無 code cell disabled；i18n 1 鍵。驗證：nbformatModel 25/25、前端 tsc＋i18n 38/38＋vite build（端到端需 kernel 實機）。另診斷並修正使用者 404：`.env` 的 `JUPYTER_ENABLED` 由 false 改 true（後端 dotenv 讀 .env，非 start.sh），移除 start.sh 無效 shell 變數 | feat/notebook-run-all（已 merge）；chore start.sh |
| 2026-07-08 | （Jupyter 整合階段 6e）長輸出折疊。純函式 `collapseText`（截前 N 行＋隱藏行數、fits/無效 no-op）；NotebookPanel 加 `CollapsibleOutput`，text／error 輸出超過 16 行折疊並「顯示其餘 {n} 行／收合」，image/html/latex 不受影響；i18n 2 鍵。驗證：collapseText 3/3、前端 tsc＋i18n 38/38＋vite build。階段 6 餘 6c（Run all）需 kernel、暫緩至實機 | feat/notebook-collapse-output（已 merge） |
| 2026-07-08 | （Jupyter 整合階段 6d）複製 cell 原始碼／輸出到剪貼簿。`nbformatModel` 加純函式 `outputsToPlainText`（stream＋result text/plain＋error 去 ANSI／退回 ename:evalue、圖片略過）；NotebookPanel 頁腳加「複製原始碼／輸出」鈕（navigator.clipboard、唯讀可用、best-effort）；i18n 2 鍵。驗證：nbformatModel 24/24、前端 tsc＋i18n 38/38＋vite build。註：本次 feature commit 8f489c7 因工作目錄隔離不乾淨，誤含使用者既有未提交改動 LOOP.md／NEW_FEATURE.md／start.sh（待使用者決定是否拆出） | feat/notebook-copy-cell（已 merge） |
| 2026-07-08 | （使用者實機回饋 fix）notebook 頁 `GET /api/jupyter/connection` 404（後端 JUPYTER_ENABLED 預設關閉）原被前端當成一般「Kernel 無法連線」，訊息誤導。新增獨立 `disabled` kernel phase：純函式 `isJupyterDisabledError`（duck-type status===404）＋`kernelStatusLabelKey` 加 disabled 分支（先於一般錯誤判斷），`useJupyterKernel` connect catch 區分 404→`disabled`，狀態列改顯示「Jupyter 執行功能未啟用（請洽管理員開啟）」。i18n `kernelDisabled`。驗證：jupyterConnection 8/8（disabled 優先＋isJupyterDisabledError）、前端 tsc＋i18n 38/38＋vite build | fix/jupyter-disabled-status（已 merge） |
| 2026-07-08 | （Jupyter 整合階段 6b）cell 型別切換 code↔markdown。`nbformatModel` 加純函式 `changeCellType`（保留 source、code→md 去 outputs/exec_count、md→code 補預設、同型別/越界 no-op）；NotebookPanel 工具列加「轉為 Markdown／程式碼」鈕（依當前型別變標籤、先 commit、離開 code 清執行高亮）經 savePageNotebook 寫回；i18n 2 鍵。驗證：nbformatModel 22/22、前端 tsc＋i18n 38/38＋vite build | feat/notebook-cell-type-toggle（已 merge） |
| 2026-07-08 | （依 LOOP.md 第 2 條分析 notebook 編輯器，新增階段 6「cell 操作強化」5 項並完成 6a）6a：cell 上下移動——`nbformatModel` 加純函式 `moveCell`（immutable、回移動後 index、邊界 no-op），NotebookPanel 工具列加 ⬆／⬇ 鈕（端點 disabled、先 commit 編輯、選取跟隨、清執行高亮）經 savePageNotebook 寫回，純函式以 `moveCellPosition` 別名避免與導覽用 local moveCell 撞名；i18n 2 鍵。驗證：nbformatModel 20/20、前端 tsc＋i18n 38/38＋vite build。另新增 6b（型別切換）／6c（Run all）／6d（複製 cell）／6e（長輸出折疊）待後續 | feat/notebook-cell-reorder（已 merge） |
| 2026-07-08 | （Jupyter 整合狀態校正）TODO 多個已完成的頂層階段仍謊報為 `[ ]`，校正反映真實：階段 1c／1d／2／3／4 標為完成（各子項均已 merge），舊 NEW_FEATURE「第一步 c：頁面接線」項目確認已被新計畫階段 0／1b／1c-ii／4c／4d 完全且超額涵蓋（可執行 `NotebookPanel` 取代唯讀 `NotebookView`）故收束。**結論：Jupyter 整合階段 0–5 於本環境可完成的程式工作全部結束；剩餘僅 `1d-ii-b`（同步/上課模式互動頁）與真實 cgu gateway 端到端等需啟動 Jupyter server／gateway 的實機驗證項，自動 loop 無法推進。** | master（僅文件校正） |
| 2026-07-08 | （Jupyter 整合階段 5e，階段 5 全部完成）kernel 執行逾時／連線失敗提示。狀態列優先順序抽成純函式 `kernelStatusLabelKey`（回精確 i18n key union），NotebookPanel 加 runTimedOut＋30s 計時器（鍵於執行中 cell），逾時後顯示「仍在執行中…（可重啟 kernel）」；i18n kernelSlow。驗證：jupyterConnection 7/7、前端 tsc＋i18n 38/38＋vite build。至此 Jupyter 整合階段 0–5 於此環境可完成的程式工作全部結束，剩餘為需 Jupyter server＋gateway 的實機驗證項 | feat/notebook-kernel-timeout（已 merge） |
| 2026-07-08 | （Jupyter 整合階段 5c）AI generate 帶入頁面既有內容作 context。後端 generate 已支援 context 參數但前端未帶；useSlideManagement 加 currentPageScript，handler 以 cleanTranscriptForReview 清理當前頁逐字稿作 context 傳 generatePageNotebook（後端截 2000 字），PlayPage 傳 scripts[page]。驗證：前端 tsc＋vite build（後端 context 已由 notebook-generation 測試涵蓋） | feat/notebook-generate-context（已 merge） |
| 2026-07-08 | （Jupyter 整合階段 5d）notebook cell 增／刪 UI。原只能編輯既有 cell。`nbformatModel` 加 newCell／insertCell／deleteCell 純函式（immutable、回下一選取 index、保留 ≥1 cell、越界 no-op）；NotebookPanel 工具列加「＋程式碼」「＋Markdown」（下方插入並選取）「刪除 cell」（confirm、最後一 cell disabled），先 commit 進行中編輯再 savePageNotebook 寫回；i18n 4 鍵。驗證：nbformatModel 18/18、前端 tsc＋i18n 38/38＋vite build | feat/notebook-cell-add-delete（已 merge） |
| 2026-07-08 | （Jupyter 整合階段 5b）總播放時長排除 notebook 頁殘留 audio_duration。轉成 notebook 的頁其 DB audio_duration 仍在，regenerate 重算 total 時算入，與「notebook 頁無語音」矛盾。新增純函式 `sumPageAudioDurations`（notebook 頁視為 silent），regenerate SELECT 帶 render_type 改用之；`writeNotebookForPage` 翻頁後即時重算 total＋更新 DB/metadata，使轉成/產生/匯入 notebook 立即修正。驗證：audioDurationSum +2、notebook-generate 補斷言（total→null）、回歸 18/18、後端 tsc | fix/notebook-total-audio-duration（已 merge） |
| 2026-07-08 | （依 LOOP.md 第 2 條分析 notebook 程式，新增階段 5「後續加強」5 項並完成 5a）5a：sidebar 縮圖標示 notebook 頁——`render_type==='notebook'` 縮圖右上角加「📓 Notebook」badge，使用者一眼辨識互動頁。PlayPageSidebar 條件渲染＋i18n 2 鍵。驗證：前端 tsc＋i18n 38/38＋vite build。另新增 5b（總時長排除 notebook）／5c（generate 帶頁面 context）／5d（cell 增刪 UI）／5e（kernel 逾時提示）待後續 | feat/notebook-sidebar-badge（已 merge） |
| 2026-07-08 | （使用者授權安裝相依，Jupyter 整合階段 3b）CodeMirror 語法 highlight。code cell 編輯 textarea 換 CodeMirror 6（Python、行號），React.lazy 切獨立 chunk（471KB 不進主 bundle）；markdown 維持 textarea＋作 Suspense fallback。CodeMirror 不綁 Ctrl/⌘/Shift+Enter／Esc 使其冒泡到容器沿用既有鍵盤模型；主題以 MutationObserver 跟隨 html.dark。相依 @uiw/react-codemirror／@codemirror/lang-python／view／state。驗證：前端 tsc＋vite build 通過（編輯體驗待實機驗證） | feat/notebook-codemirror（已 merge） |
| 2026-07-08 | （使用者對話要求，Jupyter 整合階段 4d）單頁 `.ipynb` 檔匯入／匯出（有別於 4a 整份 ZIP）。純前端重用既有 GET／PUT notebook 端點：純函式 `lib/notebookFile.ts`（notebookDownloadFilename／serializeNotebookFile／parseNotebookFile）＋`useSlideManagement` 匯出（fetchPageNotebook→Blob 下載，讀取權限）／匯入（讀檔→savePageNotebook，編輯權限、10MB 上限、shape 檢查）handler＋工具列「匯入/匯出 .ipynb」鈕＋i18n 9 鍵。驗證：notebookFile 4/4、前端 tsc＋i18n 38/38＋vite build 通過 | feat/notebook-ipynb-file（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 4b-ii）前端 AI 產生入口。播放頁「投影片管理」工具列加紫色「AI 產生 Notebook」鈕：`handleGenerateNotebookForCurrentPage`（window.prompt 取主題→`generatePageNotebook` POST /notebook/generate→reloadDetail）＋API client＋PlayPageContext／Sidebar 接線＋i18n 4 鍵。驗證：前端 tsc＋i18n 38/38＋vite build 通過（真 gateway 端到端待手動驗證） | feat/notebook-ai-generate-ui（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 4b）AI 由主題產生可執行 notebook 頁（後端）。新增 `POST .../notebook/generate`（canEditPdf）：LLM 回收窄大綱（markdown/code cell）→ `outlineToNotebook` 轉 nbformat（code cell 帶空 outputs＋null execution_count）→ `validateNotebook` → 寫回。寫回與 PUT 共用新抽出的 `writeNotebookForPage`（翻 render_type＋resync metadata）。純核心（outlineToNotebook／buildNotebookGenMessages／GeneratedNotebookSchema）與 LLM 呼叫分離。驗證：notebook-generation 5/5（純核心）＋notebook-generate 3/3（mock LLM：寫回/翻型別、400 空 topic、403 非擁有者）＋回歸 17/17＋後端 tsc。前端入口＋真 gateway 端到端留 4b-ii | feat/notebook-ai-generate（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 2b-ii）HTML 輸出改走 sandbox iframe。notebook `text/html` 輸出（pandas 表格／plotly／repr）原以逸出文字顯示，改為在 `<iframe sandbox="allow-scripts">`（無 allow-same-origin）內渲染，於 opaque origin 隔離。純函式 `lib/notebookHtmlSandbox.ts` `buildNotebookHtmlSrcDoc`（片段原樣嵌入＋內嵌 script 量 scrollHeight postMessage 回父層）＋共用常數；`NotebookPanel` 加 `NotebookHtmlOutput` 監聽高度訊息（event.source 比對）自動撐高。驗證：notebookHtmlSandbox 4/4、前端 tsc＋vite build 通過（sandbox 實際渲染待真實輸出驗證） | feat/notebook-html-sandbox-2bii（已 merge） |
| 2026-07-08 | （使用者對話要求，Jupyter 整合階段 1d-ii-c）notebook 頁一律不載入 audio。1d-ii 只在無 audio_url 時清 `<audio>`，但用「轉成 Notebook」翻頁後該頁仍帶舊 audio_url，換頁時仍載入播放前身旁白。新增純函式 `lib/pageAudio.ts` `playablePageAudioUrl`（render_type==='notebook' 一律回 null），`PlayPage` 5 個載入路徑（換頁交換 src／下一頁 prefetch／handleRetry／onError／onplay catch）全改走 helper。驗證：pageAudio 3/3、前端 tsc＋vite build 通過（實機播放待驗證） | fix/notebook-no-audio-load（已 merge） |
| 2026-07-08 | （使用者對話要求，Jupyter 整合階段 4c）手動「轉成 Notebook」UI 入口。此前把一頁翻成 notebook 只能靠 API PUT／ZIP import，前端無入口。於播放頁「投影片管理」工具列新增「轉成 Notebook」鈕：`useSlideManagement` 加 `handleConvertCurrentPageToNotebook`（confirm 後以 `defaultNbNotebook()` 呼叫 `savePageNotebook` PUT，後端自動翻 render_type='notebook'＋記 notebook_path，reloadDetail 後 SlideRenderer 改用 NotebookPanel），read-only／busy／無頁／已是 notebook 時 disabled；經 PlayPageContext／PlayPageSidebar 接線；i18n 5 鍵（zh-TW／en）。驗證：前端 tsc、i18n parity 38/38、vite build 通過（按鈕點擊實機互動待真實使用驗證，底層 PUT 端點已由 phase 1b notebook-asset 8/8 涵蓋） | feat/notebook-convert-ui（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 4a）匯出／匯入包含 notebook 頁。`.ipynb` 隨 pdfDir 打包，但 render_type/notebook_path 記在 pages 欄位、import 重建不帶到，比照 animations.json：export 加 `loadExportedNotebooks`＋`notebooks.json` sidecar；import 加 `ImportedNotebookSchema`＋入 SIDECAR_FILES＋依 page_number 還原 render_type='notebook'/notebook_path。新測 export-import-notebook 2/2（含完整 roundtrip：還原欄位、.ipynb 存活、sidecar 消費、端點回內容）、既有 export/import 回歸 7/7、後端 tsc 通過。階段 4 尚餘 AI 產生 notebook（4b） | feat/notebook-export-import（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 2b-i）ANSI traceback 上色。純函式 `ansi.ts`：`parseAnsi`（解析 SGR：前景色 30–37／90–97 亮色→基礎色、bold 1／22、reset 0／空、39 清色，其餘 escape 剝除）／`stripAnsi`。`NotebookPanel` error OutputBlock 以 `AnsiText`（色碼→Tailwind class）渲染 traceback，取代連 ANSI 亂碼一起顯示。ansi 7/7、前端 tsc＋vite build 通過。階段 2 尚餘 HTML sandbox iframe（2b-ii） | feat/notebook-ansi-traceback（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 3a）cell 內容編輯（textarea＋command/edit 雙模式）。純函式 `withCellSource`（immutable、越界 no-op＋測試）。`NotebookPanel`（editable）：command 下 Enter 進編輯／↑↓ 切 cell；edit 下 textarea（自動聚焦/隨行高）、Esc 或✓完成 提交存回、其餘鍵給 textarea；雙擊亦可編輯；切 cell/執行前先提交草稿；Ctrl/⌘/Shift+Enter 在編輯中先 commit 再跑最新原始碼。i18n 5 鍵。nbformatModel 14/14、前端 tsc＋i18n 38/38＋vite build 通過。階段 3 尚餘 CodeMirror 語法 highlight（3b）。另本輪一併提交上輪的測試 server script `scripts/jupyter-test-server.sh` | feat/notebook-cell-edit（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 2a）kernel 重啟／清除輸出＋狀態列。`NotebookPanel`（editable）新增工具列：⟳ 重啟 kernel（接 `useJupyterKernel.restart()`）、清除輸出（當前 cell）、清除全部輸出（接已測純函式 `clearCellOutputs`／`clearAllOutputs`＋`savePageNotebook` 寫回）；頁腳 kernel 狀態列已於 1c-iii-b 具備；markdown/raw 與 image/latex 輸出已由 CellBody/displayOutputs 呈現。i18n 3 鍵。前端 tsc＋i18n 38/38＋nbformatModel 13/13＋vite build 通過。階段 2 尚餘 HTML sandbox iframe、ANSI traceback 上色 | feat/notebook-kernel-controls（已 merge） |
| 2026-07-08 | （使用者授權安裝相依，Jupyter 整合階段 1c-iii-b＋1c-iii-c/1d-iii）code cell 連真實 kernel 執行＋結果寫回。加相依 @jupyterlab/services@^7.6.1。`useJupyterKernel.ts`：動態 `import('@jupyterlab/services')` lazy-load（vite code-split）、連線參數走 `fetchJupyterConnection`+`resolveJupyterUrls`+`ServerConnection.makeSettings`、module-level per-file kernel registry（跨頁保暖、離開整頁才 shutdown）、`requestExecute.onIOPub`→`iopubMessageFrom`→回呼、`statusChanged`→狀態列。`NotebookPanel`：`access_level==='edit'`（新 `editable` prop、SlideRenderer `notebookEditable` 由兩處播放檢視傳入）時 Ctrl/⌘+Enter 執行、Shift+Enter 執行並前進、▶執行鈕；執行時 `applyIopub` 即時顯示、完成 `withCellExecution`+`savePageNotebook` 寫回。唯讀者不連 kernel。i18n 8 鍵。前端 tsc＋i18n 38/38＋vite build 通過。端到端執行需啟 Jupyter server（Anaconda 已備）＋設 JUPYTER_ENABLED/BASE_URL/TOKEN 手動驗證 | feat/jupyter-kernel-execute（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 1d-ii）notebook 頁不自動換頁、不殘留前頁音訊（計畫 §2.3）。`PlayPage` 換頁交換音訊 src 的 effect 原本 `!audio_url` 提早 return，留著前頁 `<audio>` src→落在 notebook 頁若播放中，前頁音訊播畢觸發 `handleEnded` 自動換頁把互動頁跳過。改為無 audio_url 時主動 pause＋removeAttribute('src')＋load＋重置狀態＋token 失效，使 notebook 頁不播放/不觸發 ended/不自動換頁。總時長 `sumAudioDurationSeconds` 本就忽略 null 自然排除。前端 tsc＋vite build 通過（互動頁自動換頁屬 effect 邏輯，實機播放待真實使用驗證） | fix/notebook-no-audio-autoadvance（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 1d-i）TTS 產生略過 notebook 頁（計畫 §2.3）。`synthesizeAudio` 選頁 query 帶 `render_type`，對 `render_type==='notebook'` 的頁在並行 queue 內短路為 benign skip（skipped:true、error:null、不呼叫 TTS、不寫音檔、progress 照常回報），避免 notebook 頁被當成缺音訊而觸發 TTS 或標記失敗。測試 synthesize-audio-notebook 1/1（seed 純 notebook 頁，若 skip 回歸會嘗試真 TTS）、後端 tsc 通過。1d 尚餘前端計時/就緒判定（notebook 已無 audio_url 故播放自然略過，待接 kernel 驗證自動換頁）、執行寫回 | feat/notebook-silent-tts（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 1c-iii-a）kernel 連線層可測核心。純函式 `jupyterConnection.ts`：`resolveJupyterUrls`（顯式 URL 直用；空＝同源以 origin＋nbPrefix 組 baseUrl、http→ws/https→wss 推 wsUrl）、`httpToWs`、`iopubMessageFrom`（把 @jupyterlab/services 風格 raw kernel 訊息 `{header.msg_type,content}` 映射成 nbformatModel 的 `IopubMessage`，與重相依解耦故可單測）、`kernelStatusFrom`（status 取 execution_state）；API client `fetchJupyterConnection`（打 `/api/jupyter/connection`）。測試 jupyterConnection 6/6、前端 tsc 通過。剩 1c-iii-b（useJupyterKernel hook＋@jupyterlab/services lazy-load，需真實 server 驗證）、1c-iii-c（執行寫回，屬 1d） | feat/jupyter-kernel-core（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 1c-ii）`NotebookPanel` 單 cell 顯示＋SlideRenderer 分流＋接線。`NotebookPanel.tsx`（固定高度捲軸容器、`↑`/`↓` 切 cell 並 stopPropagation/preventDefault 不干擾全域換頁、頁腳 `cell N/總數·型別`＋上下鈕、markdown 走 MarkdownMath、code＋`displayOutputs` 呈現儲存 outputs）；API `fetchPageNotebook`／`savePageNotebook`（GET 帶 `?share=`）；`SlideRenderer` 加 pdfId/pageNumber/shareToken props，於所有 hooks 之後新增 `notebook` 分支（缺參數安全退回圖片）；`PlayPageSlidePanel`／`PlayPageFullscreen` 兩處接線。i18n `play.notebook.*` 7 鍵。前端 tsc、i18n 38/38、vite build 通過。1c 尚餘 1c-iii（useJupyterKernel 執行）；kernel 執行寫回屬 1d | feat/notebook-panel-view（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 1c-i）互動式 nbformat 核心純函式 `frontend/src/lib/nbformatModel.ts`（計畫 §3.2／§5）：`parseNbNotebook`（無損保留完整 nbformat 供寫回、malformed 退回預設）、`cellText`、`clampCellIndex`（↑/↓ 導覽）、`applyIopub`＋`iopubToOutput`（執行時串流 iopub→nbformat outputs，同名 stream 併接、clear_output 清空、非輸出略過、immutable）、`withCellExecution`／`clearCellOutputs`／`clearAllOutputs`（寫回不可變更新）、`displayOutput(s)`（每 output 選最豐富 MIME：image→html→latex→plain＋stream/error）。有別於既有唯讀 lossy `notebook.ts`，此模型無損以支援編輯/執行寫回。測試 nbformatModel 13/13、前端 tsc 通過。1c 尚餘 NotebookPanel／useJupyterKernel／SlideRenderer 分支 | feat/notebook-nbformat-model（已 merge） |
| 2026-07-08 | （使用者要求 /loop，Jupyter 整合階段 1b）`.ipynb` 資產 CRUD。新增驗證服務 `notebookAsset.ts`（`validateNotebook` 以 zod `.passthrough()` 無損保留 outputs／execution_count／kernelspec，僅驗結構＋補頂層預設，10MB／1000 cell 上限；`defaultNotebook`／`parseStoredNotebook`）與路由 `notebook.ts`（`GET/PUT /api/pdfs/:id/pages/:n/notebook`：GET `canReadPdf`＋無檔回預設＋`no-store`、路徑優先 notebook_path 再退回 `<page_uid>.ipynb`；PUT `canEditPdf`→寫 .ipynb→更新 DB `render_type='notebook'`＋`notebook_path`→best-effort 同步 metadata.json），於 index.ts 註冊。一致性：`PdfMetadataPage` 增 render_type/notebook_path、`rebuildAddPagesMetadataFromDb` 帶出映射兩欄；新增 storage helper `pageNotebookPath`。測試 notebook-asset 8/8、add-pages-metadata-resync 回歸 2/2、後端 tsc 通過 | feat/notebook-asset-crud（已 merge） |
| 2026-07-07 | （使用者要求）AI 導師工具調用即時顯示＋新增 get_page_image 工具。`streamChatText` 加 `onToolCall`→`/ask` 送 SSE `tool` 事件；前端 `askPageQuestion(onTool)`／`usePageAsk` 累加本地化 `toolNotes`／`PageAskPanel` 泡泡頂端顯示「🔍 查看第 N 頁畫面」（7 i18n 鍵）。`get_page_image`：sharp 縮圖成 JPEG data URL，因 tool 訊息只能帶文字故由迴圈補 vision user 訊息（`AiTool` 可回 `{text,images}`、`appendToolImages`）。測試 ai-tools 8/8、ai-tool-loop 綠、page-ask 6/6、i18n 38/38；真實 cgu e2e 確認模型呼叫 get_page_image、`tool` 事件送達、答案 397 deltas 串流 | feat/tutor-tool-call-indicator |
| 2026-07-07 | （使用者要求，先設計後實作）在 makeslide 自身 AI 呼叫中提供唯讀 MCP 工具給 LLM。設計文件 `docs/mcp-tools-in-ai-design.md`。實作：`aiTools.ts` 行程內唯讀工具登錄表（帳號 scope、跨帳號拒絕、無副作用）；`callChatJSON`／`streamChatText` 加 `tools`/`toolContext` 與上限 5 輪 tool-calling 迴圈（串流版工具輪＋最終答案逐段串流，gateway 不支援時退化）；接 `/ask` 與 per-page `generateScript`；`config.aiMcpToolsEnabled` 開關。測試 ai-tools／ai-tool-loop 全綠、page-ask 回歸 6/6、raw curl 確認 cgu-air 支援 function-calling。Gemini／去重列 Phase 2 | feat/mcp-tools-in-ai |
| 2026-07-07 | （修 bug，接續下列診斷）**找到 AI 導師不逐字的真正根因**：`getOpenAIClient` 給 OpenAI SDK 的自訂 `debugFetch`（[openai.ts](backend/src/services/openai.ts)）對每個回應都 `resp.clone()`＋`await clone.arrayBuffer()`（為了 log body preview／brotli 自動修正），把**整條 SSE 讀到結束才 return** 給 SDK → 52/54 段 delta 全卡到最後一次湧出。以真實端到端 probe 重現（修前全部 +4129ms 同時到；修後 delta 6002→6652ms trickle）。修法：偵測 `content-type: text/event-stream` 時原樣 pass-through、只 log headers、不讀 body；一般 JSON 回應維持原本 buffer＋preview＋brotli。此 bug 同時影響動畫 custom-script 串流。後端 `tsc` 通過 | fix/streaming-debugfetch-buffer（已 merge） |
| 2026-07-07 | （診斷，使用者回報線上 AI 導師「後端→前端似乎沒串流」）先以本機 real-socket 探針證明 Fastify→client 的 SSE 逐段抵達正常（mock 每 300ms 一段、client 端 315/615/914/1215/1516ms 收到），排除 app 內緩衝。為判斷線上主因，在 `/ask` 的 `onDelta` 加輕量 `ask-page stream stats` log（`deltaCount`／`firstDeltaMs`／`spanMs`／`totalMs`／`answerChars`）：`deltaCount≈1`＋`spanMs≈0`＝上游 LLM/gateway 整包不串流；`deltaCount` 高但 client 仍一次收到＝外層代理/CDN 緩衝。已合併 master 待部署後看 log。後端 `tsc` 通過 | diag/ask-stream-delta-logging（已 merge） |
| 2026-07-06 | （修 bug，使用者回報 dev worker `ENOENT … orphan-recovery-processing-01/metadata.json`）根因為測試無隔離、直接寫真實 dev DB 且不清理，其中 orphan-recovery 測試塞入 status=`processing` 的 PDF 列，dev worker 當成中斷工作重排卻無對應 storage 目錄而 ENOENT 迴圈。修法：`MAKESLIDE_TEST=1` 時 `config.ts` 把 `DB_PATH`／`STORAGE_ROOT` 導向 gitignored 的 `data/test.db`／`data/test-storage`（dev `.env` 值在 dotenv 前捕捉、不再拉回 dev DB，shell 覆寫仍優先）；`test` npm script 與 `run-tests.sh` 設該旗標。後端全套 1353/1358（4 為既有並行 flakiness）。dev DB 既存殘列待使用者授權後清除 | fix/test-db-isolation |
| 2026-07-06 | （使用者要求）AI 導師問答改為逐字（SSE 串流）顯示：後端 `/ask` 由 `callChatJSON` 等整包改用 `streamChatText` 純文字串流，回 SSE（`delta`/`done`/`error`），`done` 仍過 `finalizeTutorAnswer`；system prompt 改為直接輸出純文字、移除 `AskPageResponseSchema`。前端 `askPageQuestion` 改讀 SSE 加 `onDelta`；`usePageAsk` 串流累加 assistant 泡泡、`PageAskPanel` 首 token 前才顯示「思考中…」。`page-ask.test.ts` 改串流 mock，6/6 通過（Node 22 `--test-force-exit`），前後端 `tsc` 通過 | feat/tutor-ask-streaming |
| 2026-07-05 | （使用者回報掃 QR 進入後不出現投票選項）修正 poll fetch/vote 未帶 share token：`fetchPagePolls`／`votePagePoll` 未附 `?share=<token>`，但後端 GET `/polls`、POST `/votes` 以 `canReadPdf(aclCtx)` 授權（token 能力來自 `?share=` query），匿名掃碼 follower 因此 403、`pagePolls` 恆空、投票面板永不自動展開。把 `currentShareToken` 經 `usePagePolls` 傳入兩個 API（比照 `fetchPdfDetail`）。前端 `tsc`＋`vite build` 通過 | fix/poll-fetch-vote-share-token |
| 2026-07-05 | （使用者要求）點擊投票圖示即開始投票並開啟即時投票視窗：🗳 徽章改為按鈕（📝／💬 維持純指示），複用既有「開始即時投票」模式——全螢幕 `handleStartPoll()`＋`setFullscreenPollControlOpen(true)`、一般檢視 `handleStartPoll()`＋`setPollSettingsOpen(true)`，`stopPropagation` 避免觸發投影片點擊。沿用 i18n `play.fullscreen.startPoll`。前端 `tsc`＋`vite build` 通過 | feat/poll-icon-click-starts-poll |
| 2026-07-05 | （使用者要求）頁面筆記／留言也顯示不同圖示：指示徽章擴為圖示列 🗳 投票／📝 筆記（`page_notes`）／💬 留言。後端 detail 加每頁 `has_comment`（`SELECT DISTINCT page_number FROM page_comments`，穿過 `rowToDetail`）；一般檢視與全螢幕皆更新。新增 i18n note/commentDefinedBadge。Node 22 對真實資料 `-nM_vsV4xc` 端到端驗證（筆記頁→📝、注入留言→has_comment true）。前後端 `tsc`＋前端 `vite build` 通過、i18n 24/24、parity 2194/2194 | feat/page-note-comment-indicators |
| 2026-07-05 | （使用者回報全螢幕時圖示未出現）投票指示徽章補到全螢幕：`PlayPageFullscreen` 新增 top-center 徽章（`currentPage.has_poll && !hasActivePoll`，投票進行中已有 top-right 🗳 投票鈕故不重複）。前端 `tsc`＋`vite build` 通過 | fix/poll-indicator-fullscreen |
| 2026-07-05 | （使用者回報有 poll 的頁面仍不顯示圖示）修正投票指示徽章判斷來源：前一版用 `pagePolls`，但 `usePagePolls` 只在特定互動情境才抓該頁 poll、單純翻頁不載入，故圖示幾乎不出現。改為 deck detail 每頁附 `has_poll` 旗標（`detail.ts` 單一 `SELECT DISTINCT page_number FROM page_polls`，穿過 `rowToDetail` 新參數），徽章條件改 `currentPage.has_poll || pagePolls.length>0`。以真實資料 `rgHBiyrbZf` 端到端驗證（第24頁 true、第25頁 false）。前後端 `tsc`＋前端 `vite build` 通過 | fix/poll-indicator-uses-has-poll-flag |
| 2026-07-05 | （使用者要求）有 poll 定義的頁面在投影片上方顯示投票指示圖示：沿用當前頁的 `pagePolls`（`length > 0` 即該頁有投票），於 `PlayPageSlidePanel` 影像 overlay 上方置中加一個非互動 🗳 徽章（多個 poll 附數量），新增 i18n `play.slidePanel.pollDefinedBadge`。前端 `tsc`＋`vite build` 通過、i18n 24/24、parity 2192/2192 | feat/poll-page-indicator-icon |
| 2026-07-05 | （使用者回報 header 徽章一直顯示「私密」）修正 visibility 狀態徽章不即時更新：徽章讀載入時抓的 `detail.visibility`，但「存取權限」對話框改預設權限只寫後端＋自身 local state、未回寫 `detail`，故重整前徽章不變。加 `onVisibilityChange` 回呼由 `AccessControlPanel`→`AccessControlDialog`→`PlayPageDialogs`，存檔成功即 `setDetail` 更新 visibility，徽章即時反映。前端 `tsc`＋`vite build` 通過 | fix/access-visibility-badge-live-update |
| 2026-07-05 | （使用者提問後決定）移除分享下拉選單內多餘的「設為 private」按鈕：把預設權限設為 private 已由新「存取權限」對話框的「預設權限」下拉涵蓋；且兩套系統模型下該按鈕誤導——只動 visibility（系統一），不撤銷已發出的分享連結 token（系統二到期前仍有效）。移除 `handleMakeSharePrivate`、按鈕、及已無用的 `play.share.makePrivate*` 4 個 i18n 鍵（含 `i18n.test.ts` 引用）。前端 `tsc`＋`vite build` 通過、i18n 24/24、parity 2191/2191 | refactor/remove-make-private-button |
| 2026-07-05 | （使用者要求）存取權限 UI 位置不合理修正：身分權限管理（預設權限＋名單/群組 ACL）原被藏在「建立分享連結／QR」的 `ShareDialog` 內當第三個分頁，須先按「建立分享連結」產生 QR/連結才進得去。抽出為獨立 `AccessControlDialog`（modal 包 `AccessControlPanel`），入口改為 Header「群組分享」下拉選單頂部新增的「🔑 存取權限」按鈕（gate `!currentShareToken && detail.is_owner`）；`ShareDialog` 移除 access 分頁與 `pdfId`/`visibility`/`canManageAccess` props，退回「連結／嵌入」兩分頁回歸單一職責。狀態 `accessDialogOpen` 經 `usePdfMetadata`→`PlayPageContext`→`PlayPageDialogs`。沿用既有 i18n（未新增鍵、parity 2195/2195）。前端 `tsc --noEmit`＋`vite build` 通過、ShareDialog 測試 2/2 | refactor/access-control-out-of-share-dialog |
| 2026-07-04 | （使用者要求二次覆核權限測試矩陣）發現並修復**提權漏洞**：`PATCH /api/pdfs/:id/visibility` 閘門原為 `canEditPdf(...aclCtx)`，統一模型後匿名 editable-token 持有者／read_write 名單使用者可改「預設權限」（改 public_editable 即讓全世界永久可編輯、token 過期仍有效）。visibility 屬存取管理非內容編輯，改為 owner-only（`hasOwnerOrLegacyAccess`），與 ACL 管理 API／建立分享連結一致。並補齊矩陣測試（token-capability 22→27）：建立分享連結 owner-only、visibility owner-only、read_write 名單刪整份 403、只讀名單＋editable token→有效 edit（反向 max）、群組授權 HTTP 端對端。後端 tsc 通過、9 個權限套件序跑全綠（detail 92、page-ops 31、token-capability 27、pdf-access 13、permissions/permissions-api 各 6、read-gate/delete 各 5、groups 4、share-expiry 3） | fix/access-admin-owner-only |
| 2026-07-04 | （使用者要求）分享權限模型統一為兩套系統、分享連結成為真正的能力憑證：先前三套機制（visibility／分享 token／身分 ACL）語意重疊，且建立連結會偷偷翻動全域 visibility、token 不具保密力、`hasShareAccess` 未檢查到期。改為：系統一＝身分權限（visibility 預設＋ACL，`resolvePdfAccessLevel`）；系統二＝token 能力憑證（新增 `resolveTokenAccessLevel` 含到期，任何持有者取得內含 read/edit，建立連結不再改 visibility）；`aclCtx` 帶入 token，`canReadPdf`/`canEditPdf` 以 `max(身分,token)` 決策（~146 呼叫點免改）、清掉 40 處多餘且有到期 bug 的 share 讀取前綴、detail `access_level` 改回有效權限。破壞性子操作＝解析出 edit＋已登入；刪整份簡報限縮為僅 owner。後端 tsc 通過、既有權限套件無回歸（delete 測試改 owner-only）＋新增 token-capability 11 測試綠；前端 tsc 通過、ShareDialog＋i18n 29 綠、文案區分兩概念 | feat/unified-access-capability-tokens |
| 2026-07-03 | （使用者要求）把 worktree/demo16 完整合併回 master：先在 demo16 提交其未提交的「直播測驗允許重新進入（quiz re-entry）」WIP（排除 demo16 專屬的 start.sh 本地改動），再 `git merge --no-ff worktree/demo16` 帶入 demo16 累積但未進 master 的功能（poll-results 彈窗、watch-records 對話框、quiz camera recording/proctoring/finish button、quiz re-entry）。主 repo 工作區同一份重複的 WIP 經比對與 demo16 內容完全相同（僅檔案權限位元差異），已捨棄改由合併帶回。前後端 typecheck 通過；i18n 27、pdf-access 13、groups-api 4、poll-voters 3 測試綠 | worktree/demo16 → master（merge dd26906） |
| 2026-07-03 | （使用者要求，步驟 5–6／共 6，接續當日步驟 1–4）身分式分享權限完成群組與收尾。步驟5 群組：DB（groups/group_members）+ owner-scoped CRUD（4 測試）+ resolver 展開群組成員 + 管理 API/list 支援 group principal + 系統設定「群組」管理 UI + 分享面板 search 納入群組/名單顯示群組/「存成群組」；步驟6 收尾：前端 `access_level` 讓只讀名單顯示唯讀 UI。前後端 typecheck 通過、ACL/群組/權限 42 測試綠。功能六步驟全部完成 | feat/pdf-acl-step5-groups-backend／-step5c-groups-ui／-step5d-share-groups／-step6-readonly-ui（皆已 merge） |
| 2026-07-03 | （使用者要求，步驟 1–4／共 6）身分式分享權限：per-user 只讀/讀寫名單 + 預設權限（沿用 visibility）。步驟1 ACL 表+resolver（11 測試）；步驟2a canRead/EditPdf 加可選 ACL context+detail 讀取+access_level（5+92 測試）；步驟2b 接線全站 ~130 呼叫點（無回歸）；步驟3 管理 API+帳號 search（5 測試）；步驟4 分享對話框「存取權限」分頁（含 search、i18n 24/24） | feat/pdf-acl-step1..4（皆已 merge） |
| 2026-07-02 | （使用者要求）測驗監考錄影只錄影不錄音：`useQuizRecorder` 的 `getUserMedia` 由 `audio: true` 改為 `audio: false`，不請求麥克風、避免收錄環境音；串流無音軌故產出純視訊 webm。更新註解、前端 tsc 通過 | feat/quiz-recording-video-only |
| 2026-07-02 | （使用者要求）同步 master/follower 定義改為以擁有者為準：「自己的簡報按同步→master，不是的→follower」。後端 `/sync/join`、`/sync/state` 取得主控權門檻由 `canEditPdf` 改為 `isPdfOwner`（public_editable 協作者不再能搶 master，改以 follower share-join）；前端 `PlayPage` 以 `isSyncMasterEligible = detail?.is_owner` 決定 join/share-join 路徑、自動跟隨與 master 重奪。更新+新增 sync 權限測試；前後端 tsc 通過、sync 權限 13/13 + 其餘 sync 7/7 回歸通過 | feat/sync-master-follower-by-ownership |
| 2026-07-02 | （使用者要求）把 AI 導師回答存成評論時標示「存的人」的名稱：原本未設暱稱時作者只記成「AI 導師」，看不出誰存的。改為以「評論暱稱 → 登入帳號 name/email」解析存檔者，作者存為「{存檔者}（AI 導師）」（同時保留 AI 導師來源標示），完全無名稱時才退回單純「AI 導師」。新增 i18n 鍵 `play.sidebar.aiTutorAuthor`／`aiTutorAuthorWithName`（zh-TW/en），並沿用新的 share token 參數。前端 tsc 通過、i18n 24 測試通過 | feat/ai-tutor-comment-saver-name |
| 2026-07-02 | （使用者要求）評論對「能開啟簡報的人」公開（含分享連結）：評論本來就對簡報的可讀者共享（無按作者過濾），但評論路由只認 `canReadPdf`，導致以分享連結開啟私人簡報的學生讀取/新增評論會 403。將評論「列出全部／單頁列出／新增」三個端點改為 `hasShareAccess(request,id) || canReadPdf(...)`（比照 quiz 路由），前端 `listAllComments`/`listPageComments`/`createPageComment` 加 `share` query 並由 `PlayPageSidebar` 帶入 `currentShareToken`；resolve/edit/delete 仍限 owner/editor。新增回歸測試（分享連結觀看者可貼文並互相看到、無 token 仍 403）。前後端 tsc 通過、page-comments 12/12 | feat/comments-visible-via-share |
| 2026-07-02 | （使用者要求）AI 導師「問這一頁」改以 Markdown＋LaTeX 作答：前端 `PageAskPanel` 早已用 `MarkdownMath`（Markdown＋KaTeX，支援 `$...$`／`$$...$$`）渲染答案，但 `/pages/:n/ask` 的 system prompt 從未要求模型輸出該格式。於 [page-operations.ts](backend/src/routes/pdfs/page-operations.ts) 該 prompt 新增「格式（務必遵守）」指示：以 Markdown 作答（標題／粗體／條列／表格），數學式一律用 Markdown 可渲染的 LaTeX（行內 `$...$`、區塊 `$$...$$`），不得用純文字或圖片描述數學式。純 prompt 調整、無需前端改動；後端 tsc 通過 | feat/ai-tutor-markdown-latex-answer |
| 2026-07-02 | （使用者要求新功能）問答題（essay）＋紙本拍照上傳＋AI 自動閱卷＋老師覆核：新增第三種題型 `essay`（含 `reference_answer` 參考答案／評分重點，僅供 AI 閱卷不顯示給學生）。學生作答時以 `<input capture>` 拍紙本答案上傳（可多張），後端用 sharp 正規化為 JPEG 儲存並以視覺 LLM（`callChatJSON` 送 `image_url`）比對參考答案給分＋評語（`quizEssayGrading` service，best-effort）；老師在「問答題閱卷」面板看照片、AI 分數與評語，可修改分數。essay 不計入自動客觀計分（前後端 `calcQuestionScore` 同步加 `essay→0`）。後端：`QuizQuestionSchema` 加 essay 型別、選擇題「≥2 選項/≥1 正解」改於 `SaveQuizBodySchema.superRefine` 嚴格檢查；新增 `quiz_essay_answers` 表、storage 路徑、消毒檔名／分數 clamp／prompt 建構純函式（附測試）、multipart 上傳＋老師列表／相片串流／`PATCH` 覆核分數端點。前端：types/編輯器/`EssayAnswerUploader`/`EssayAnswersPanel`/API 封裝＋26 個 zh-TW/en i18n 鍵。前端 611/611、後端 essay+計分一致性+quizzes 套件回歸通過、前後端 tsc 通過。備註：自 master 開分支（master 已含平行合入的 proctor/錄影功能） | feature/quiz-essay-photo-ai-grading |
| 2026-07-01 | （使用者要求）錄影規則文案獨立、依需要載入：把「相機錄影」段落從 `quiz-rules.md` 移到新檔 `quiz-rules-recording.md`；`QuizProctorGate` 新增 `recording` prop，規則載入改為永遠載入主規則、`recording` 為真時再額外抓取並附加錄影規則（抓取失敗不阻斷主規則）。`QuizBuilderPage` 依 `activeQuiz.record_camera` 傳入。關閉錄影的測驗不再顯示誤導的相機規則。前端 tsc 通過、611/611 | feat/quiz-rules-recording-split |
| 2026-07-01 | （使用者要求功能）測驗新增「作答時是否開相機錄影」選項：quiz_sets 新增 `record_camera` 欄位（migration，預設 1），貫穿 save/update/copy 端點與 `QuizSet` 型別、`saveQuizSet` API；編輯測驗加一個勾選框（zh-TW/en 各 2 鍵）。關閉時 `QuizProctorGate` 的 `onBeforeStart`/`onEnd` 傳 undefined（不請求相機、不錄影上傳）、隱藏右下角錄影指示，但全螢幕與離開偵測仍生效。備註：quiz-rules.md 的相機段落為靜態，關閉錄影時文案未動態調整（老師可自行客製）。前後端 tsc 通過、前端 611/611、後端 quizzes 25/25 | feat/quiz-record-camera-option |
| 2026-07-01 | （使用者要求，測驗監考三項行為調整）① 按「完成作答」後停在「已完成」畫面、不跳回簡報：`handleFinishQuiz` 不再 navigate，改記下 finished 的 sessionKey 並傳 `finished` 給 `QuizProctorGate`，gate 切到 completed phase、停止監控、退出全螢幕、結束錄影上傳。② 老師公布答案時，已完成／已鎖定者也要看到答案：gate 的 `!active` 分支對他們直接顯示答案；PlayPage 對已完成/鎖定者平常不導回作答頁，但 `quiz_show_answers` 為真時仍導回。③ 每次「開始測驗」都是全新一次：`handleStartQuiz` 送 `quiz_session_reset`，後端在開始時強制重新產生 `quiz_session_id`（即使重開同一份），使之前作答過/被鎖定的學生不再因舊 sessionKey 進不去。前後端 tsc 通過、前端 611/611、後端 sync 13/13 | fix/quiz-finish-stay-completed |
| 2026-07-01 | （使用者回報）監考錄影指示圖示不對：外圈太大、紅點在角落未置中。改為經典「錄影中」符號——較小外圈環（`h-8 w-8`）＋ flex 置中的脈動實心紅點（`h-3 w-3`），移除自拍影像顯示、video 改隱藏但保留 ref 供錄影。前端 tsc 通過 | fix/quiz-recording-icon |
| 2026-07-01 | （使用者回報，測驗監考四項後續修正，同一分支）① 按「完成作答並離開」後不再被自動拉回：新增持久化「已完成」旗標 `markQuizFinished`/`isQuizFinished`（鍵同 gate 的 `quizId:sessionId`），`handleFinishQuiz` 交卷時標記、PlayPage 導向作答頁前若該 session 已完成或已鎖定則跳過（一併修好違規鎖定後仍被反覆拉回），gate 重新進入顯示友善「已完成」畫面而非違規訊息（新增 completed phase 與 zh-TW/en 各 2 鍵）。② 錄影僅簡報 owner 可見：新增 `isPdfOwner`（排除 public_editable 協作者與公開），套用錄影清單/檔案端點，前端錄影按鈕改以 `detail.is_owner` 顯示。③ 監考自拍預覽縮成右下角小圓圖示（含脈動紅點），不再擋題目。④ 「複製到」下拉加 `max-w-[8rem] truncate`，長簡報標題不再撐爆版面。新增 quizProctor finished 測試與 isPdfOwner 測試；前後端 tsc 通過、前端 611/611、後端 permissions 6/6・quizzes 25/25 | fix/quiz-proctoring-followups |
| 2026-07-01 | （使用者要求功能）測驗新增「完成作答並離開」按鈕：作答中（`!syncQuizShowAnswers`）於題目下方顯示按鈕，點擊出現頁內確認框（非 `window.confirm`，避免觸發失焦違規），確認後 `submitFollowerAttempt()` 交卷並 `navigate` 回播放頁；離開會卸載 `QuizProctorGate`，其 `onEnd` 停止並上傳錄影、瀏覽器自動退出全螢幕，且「已開始」旗標使同一測驗無法重新進入。新增 zh-TW/en 各 5 個 i18n 鍵；前端 tsc 通過、610/610 測試全綠 | feat/quiz-finish-button |
| 2026-07-01 | （使用者回報 bug）監考錄影未出現在歷史記錄：根因為老師結束測驗時 follower 的 `active_quiz_id`/`quiz_session_id` 會被 sync 重置為 null，早於 gate `onEnd`（`stopAndUpload`）執行，導致上傳時 `sessionId` 為 null 而整個略過上傳、錄影從未到伺服器。改為在 `useQuizRecorder.start()` 擷取當下的 `pdfId/quizId/sessionId/clientId` 至 ref，`stopAndUpload` 改用擷取值（deps 收斂為 []），與結束時的 prop 變動脫鉤。前端 tsc 通過 | fix/quiz-recording-session-capture |
| 2026-07-01 | （使用者回報 bug）監考全螢幕作答時無法捲動、只能作答第一題：`QuizProctorGate` 進入全螢幕的容器 `overflow` 預設裁切溢出內容且不可捲動。容器加上 `[&:fullscreen]:h-screen [&:fullscreen]:overflow-y-auto`（Tailwind arbitrary variant），僅在全螢幕狀態下啟用垂直捲動，不影響行動端 fallback（未進全螢幕時走一般頁面捲動）。前端 tsc 通過 | fix/quiz-proctor-fullscreen-scroll |
| 2026-07-01 | （使用者要求新功能，接續防作弊）測驗監考錄影：學生同意規則時**強制開前鏡頭**（getUserMedia，拒絕則無法作答）並以 MediaRecorder 全程錄影，右下角常駐自拍預覽＋「錄影中」標記；自動交卷／老師公布答案／離開時停止並上傳到 `storage/<pdfId>/quiz-recordings/`。後端新增 `quiz_recordings` 表、storage 路徑輔助、消毒檔名純函式（附測試）、multipart 上傳端點（守門比照作答提交 `hasShareAccess||canReadPdf`）與老師專用清單／串流端點（`canEditPdf`）。前端新增 `uploadQuizRecording`/`fetchQuizRecordings`/`quizRecordingFileUrl` API、`useQuizRecorder` hook、`QuizProctorGate` 的 `onBeforeStart`/`onEnd` 掛勾、`QuizBuilderPage` 老師端錄影清單；新增 zh-TW/en 各 14 個 i18n 鍵、於 quiz-rules.md 補相機說明。前後端 tsc 通過、前端 610/610、後端 quiz 套件回歸通過（含新表 migration）。備註：依 CLAUDE.md 建於 proctor 分支之上 | feature/quiz-camera-recording（基於 feature/quiz-proctor-fullscreen-lock） |
| 2026-07-01 | （使用者要求新功能）測驗防作弊（網頁版）：學生（follower）作答前先顯示規則同意畫面，規則內容載自可客製化的 `frontend/public/quiz-rules.md`（相對 `document.baseURI` 抓取，兼容子路徑與 Electron file://）；同意後 best-effort 進入全螢幕並監控「離開全螢幕／切換視窗或分頁／切換 App」（`fullscreenchange`+`visibilitychange`+`blur`，1.2s 去抖動＋進入全螢幕 0.9s 寬限期避免轉場誤判）。最多允許一次違規，第二次自動交卷（呼叫既有 `submitFollowerAttempt`）並鎖定；鎖定與「按下同意即標記 started」持久化於 localStorage，使重整／重新進入同一 session 一律被擋下（同一次測驗不允許再進入）。新增純解析器 `markdownLite`（標題／清單／粗體最小子集，避免 XSS）、`quizProctor`（違規判定＋lockout/started 儲存）純邏輯與 `QuizProctorGate` 元件，接入 `QuizBuilderPage`；新增 zh-TW/en 各 12 個 i18n 鍵。新增 markdownLite 6 + quizProctor 6 測試；前端 tsc 通過、完整前端套件 610/610 全綠。備註：全螢幕/切窗為瀏覽器層僅能「偵測＋嚇阻」不能硬性封鎖；意外重整會鎖定，老師可用「重設作答」或重開測驗（新 session）解除 | feature/quiz-proctor-fullscreen-lock |
| 2026-06-30 | （使用者要求續作）觀看記錄視窗加「時間」欄：顯示每筆 `updated_at`（該觀眾最後一次回報此頁的時間）格式化為本地 `YYYY/MM/DD HH:mm`，cell title 保留原始 ISO。後端明細端點本就回傳 updated_at，僅前端顯示。新增純函式 `formatWatchTimestamp` 與 2 測試；前端 typecheck、watchProgress 20 + i18n 24 測試全綠 | feat/watch-records-dialog |
| 2026-06-30 | （使用者回報續修）觀看記錄只顯示隨機 `viewer-xxx`：根因是 `useWatchProgress` 一律用 `getOrCreateViewerId()` 的匿名 localStorage id 回報，從未帶入 user_code（與投票不同）。改為比照投票：先 `resolveConfiguredUserCode()`，有設 user_code 就用它、否則退回匿名 id。user_code 為非同步解析，故每筆排隊回報在送出前 `await viewerIdReadyRef`，確保整個 session 同一人用同一個 viewer_id（不會前匿名後 user_code 被當兩人）。既有舊記錄無法回溯。新增純函式 `pickViewerId` 與 3 測試；前端 typecheck、viewerId 7 測試全綠 | fix/watch-records-use-user-code |
| 2026-06-30 | （使用者要求功能）投影片管理新增「觀看記錄」視窗：新增老師專用端點 `GET /api/pdfs/:id/watch-progress/details`（`canEditPdf` 守門、可選 `?page=N`），回傳逐位觀眾各頁的觀看明細。投影片管理標題列加「觀看記錄」按鈕（整份、以使用者為單位列出各頁聆聽時間/完整度/是否看完）；每張投影片的綠色觀看徽章改為可點擊，點擊後只顯示該單張投影片的觀看記錄。新增前端純函式 `groupWatchRecordsByViewer`/`watchRecordListenedPercent`/`formatWatchDuration`。新增後端 3 測試、前端 helper 4 測試；前後端 typecheck、i18n 24 測試全綠 | feat/watch-records-dialog |
| 2026-06-29 | （使用者要求續作）投票結果對話框補上各選項的投票人 code：新增老師專用端點 `GET /api/pdfs/:id/polls/:pollId/voters`（以 `canEditPdf` 守門，避免共用的 /polls 讀取端點洩漏投票人身分），回傳每票的 voter_id（投票者自設 user_code 或匿名 voter-xxx）＋所選選項；對話框開啟時抓取並以標籤列出各選項投票人，匿名者顯示為「匿名」。新增前端純函式 `groupVotersByOption`/`isAnonymousVoterId`。新增後端 3 測試、前端 helper 3 測試；前後端 typecheck、i18n 24 測試全綠 | feat/poll-results-dialog |
| 2026-06-29 | （使用者要求功能）播放頁側欄投票區新增「查看結果」按鈕，開啟跳出式對話框（`PollResultsDialog`）顯示本頁各投票的資訊（問題、總票數、已作答人數、進行中／已結束）與各選項票數＋百分比長條；沿用既有聚合 `PagePoll` 資料、不額外打後端。新增 zh-TW/en 各 9 個 i18n 鍵；前端 typecheck 通過、i18n 24 測試全綠 | feat/poll-results-dialog |
| 2026-06-28 | （前端，去重，推進 §7.2）抽出品質檢查徽章狀態純函式 `analysisBadgeState(hasRun, running, issueCount)`（hidden/ok/issues 判別聯集），收斂 `QualityCheckPanel` 品質/逐字稿/圖片三區塊重複的巢狀三元徽章判斷；新增 4 測試（qualityCheckSelection 9/9）；tsc 通過。為後續側邊欄品質徽章提供可測基礎（計數 63/100） | refactor/analysis-badge-state（已 merge） |
| 2026-06-28 | （前端，使用者回報 UI）「AI 助手」分頁改 notebook 子分頁：原本導師問答／品質報告／本頁問答三塊垂直堆疊各自侷促，改為頂端子分頁列（導師問答／品質報告／本頁問答）一次顯示一個，active 面板 `flex-1` 撐滿側欄高度；`PageAskPanel` 對話區由 `max-h-96` 改 `flex-1`、`QualityCheckPanel` root 改 `flex-1 overflow-y-auto`（chat 本就 flex-1）。新增 3 個子分頁 i18n key（labelKey 以 `TranslationKey` 型別收斂）。tsc／i18n parity／vite build 通過。不計入 100 輪計數 | feat/ai-tab-notebook（已 merge） |
| 2026-06-28 | （前端，使用者回報 UI 系列）播放頁檢視體驗整理：(1) 移除與「投影片管理」重複的「大綱」區，把總時長＋看過進度併入管理區標題，刪 `OutlineSection`/`getOutlineTitle`/死 i18n key；(2) 側欄「放大」(`sidebarExpanded`) 時投影片管理改「圖左、清理後逐字稿右」並排檢視，新增可測純函式 `cleanTranscriptForReview`（去 `Speaker N:`／`[語氣]`／換行，5 測試）；(3) 編輯區分頁標籤改 `whitespace-nowrap`/`text-xs` 不換行；(4) 深色播放器沒設文字色而繼承淺色 `text-text` 致控制列圖示近隱形——給播放器 `text-slate-100`、剩餘時間 slate-500→400；(5) 動畫焦點框加 ⤢ 放大對話框（重用 responsive `EffectPositionEditor`＋X/Y/寬高 輸入，抽 `applyFocusParams` 共用）。tsc／i18n parity／vite build 通過。不計入 100 輪計數 | refactor/merge-outline-into-slide-mgmt（已 merge） |
| 2026-06-28 | （前端，使用者回報 UI，大型）淺色主題改造第一階段（PlayPage）：根因是全站淺色模式失效——元件普遍寫死深色 `slate-*`，淺色像「深色降亮度」。改為「淺色管理介面＋深色播放區」混合設計。Token 層（`index.css`/`tailwind.config.js`）：頁底改 #F5F7FA、新增 `surface-muted`/`border-light`、主色 cyan→indigo（淺 #4F46E5 以通過對比測試、深 #818CF8）。`PlayPageHeader` 改淺色列＋陰影、條件橫幅與同步 Q&A 面板加 `dark:` 變體（下拉彈窗維持深色）。`PlayPageSidebar` 各區改語意 token 白卡片（深色 token≈舊 slate，深色模式視覺不變）、管理列 4 顆按鈕收斂為「主色 Add／淡色 Regenerate／中性 Add-multiple／danger Delete」、留言(sky)/複習(rose)改淺色淡卡片。`PlayPageSlidePanel` 深色播放器加陰影與淺底分界。AI 分頁的兩個獨立子面板 `PageAskPanel`（AI 導師問這一頁）、`QualityCheckPanel`（品質報告）為單獨檔、首輪未涵蓋，使用者再回報後一併遷移（同樣手法；提問鈕收斂為 indigo 主色、品質徽章與腳本/圖片分析鈕改淺色淡 chip）。使用者再指中央播放面板——依其選擇做「觀看區留深、編輯區轉淺」：投影片觀看區/字幕/播放控制與播放設定維持深色（沉浸觀看），下方逐字稿/提示詞/來源/系統分頁編輯區（行 1065–1720）改語意 token 淺色面板＋彩色強調 `dark:` 變體（分頁列 active 用 surface 對比凸顯）。動畫/圖表兩子分頁（獨立元件 `AnimationEditorTab` ~2590 行、`FigureAssetsTab`）使用者要求一併完成，亦以相同手法遷移——至此整個播放面板編輯區在淺色模式完整一致。驗證：tsc、`contrastRatio.test.ts` 8/8、vite build、輸出 CSS 確認含新 token。**取代**先前 `fix/outline-text-contrast` 的 slate-400 暫時修法（改用 `text-muted`）。不計入 100 輪計數 | feat/light-theme-playpage（已 merge） |
| 2026-06-27 | （前端，使用者回報 UI；**已被 `feat/light-theme-playpage` 取代**）播放頁右側大綱列表次要文字對比過低：`OutlineSection` 由 `text-slate-500` 改 `text-slate-400`。註：此修法只考慮深色，在淺色模式下反而更糟，已由淺色主題改造改用 `text-muted` 取代。純樣式調整，不計入 100 輪計數 | fix/outline-text-contrast |
| 2026-06-27 | （前端，可測）首頁分類分組組裝抽出 `groupItemsByCategory`（find-or-create 分組/組內排序/組間依分類名排序/預設分類 fallback），`HomePage` 改用之；補 5 測試（共 11）；前端 typecheck 通過（計數 62/100） | refactor/group-items-by-category（已 merge） |
| 2026-06-27 | （前端，可測）範本庫分類/搜尋/排序抽出 `templateCategories`／`filterAndSortTemplates`（newest 保留序、popular 套用次數降冪穩定排序、搜尋名稱/說明/提示詞），`TemplatesPage` 改用之；補 5 測試；前端 typecheck 通過（計數 61/100） | refactor/template-filter（已 merge） |
| 2026-06-27 | （前端，可測）測驗歷史平均分抽出 `averageAttemptScore`（忽略未評分 null、全空回 null、未四捨五入），`QuizBuilderPage` 改用之；補 4 測試（quizScoring 15）；前端 typecheck 通過。另記錄 `render-text-pages-figure-injection` 非確定性 flaky 調查結論（跨檔全域污染、不值得自動盲修）（計數 60/100） | refactor/average-attempt-score（已 merge） |
| 2026-06-27 | （基線檢查+修自引入回歸）跑完整套件：前端 575/575 全綠；後端 3 失敗中 2 個為既有 flaky（figure-reference/llmUsage，隔離 10/10、僅併跑全域污染），1 個是第一七五輪自引入——templates「corrupt skill_data」測試用固定 id 致持久化 DB `UNIQUE` 衝突；改隨機後綴 id、連跑 8/8（計數 59/100） | fix/templates-test-unique-id（已 merge） |
| 2026-06-27 | （前端，可測）動畫效果合併選取計算抽出 `mergeEffectRanges`：最早 start/最晚 end/沿用最早效果(含 startTrigger)/duration 算法，`AnimationEditorTab` 合併處理改用之；補 3 測試（animationSpec 61）；前端 typecheck 通過（計數 58/100） | refactor/merge-effect-ranges（已 merge） |
| 2026-06-27 | （前端，可測）焦點動畫框拖曳/縮放幾何抽出 `resizeFocusBox`：9 把手邊界夾界/最小尺寸/西北把手連動原點/四捨五入，`AnimationEditorTab` onPointerMove 改用之；補 7 邊界測試；前端 typecheck 通過（計數 57/100） | refactor/focus-box-resize（已 merge） |
| 2026-06-27 | （前端，去重/可測）品質檢查面板挑選邏輯抽出純函式：`selectIssuePages`／`selectEmptyScriptFillPages`（含 LLM 批次補逐字稿 fan-out 上限），`QualityCheckPanel` 改用之、移除內聯；補 5 測試；前端 typecheck 通過（計數 56/100） | refactor/quality-check-selection（已 merge） |
| 2026-06-27 | （後端，健壯性修復）相似頁面 embedding 無防護解析致一壞全壞：`GET …/similar` 跨整個帳號教材庫比對，任一筆 embedding 損壞 500 整個面板；新增 `parseEmbedding`（非法/非陣列/含非數字回 null），目標損壞→indexed:false、候選損壞→跳過；補純函式 5 + 整合 2 測試（16 回歸）（計數 55/100） | fix/similar-pages-guard-embedding-parse（已 merge） |
| 2026-06-27 | （後端，健壯性修復）範本清單 `skill_data` 無防護解析致一壞全壞：`GET /api/templates` 逐列 `rowToTemplate` 的 `JSON.parse(skill_data)` 任一筆損壞會 500 整份清單；抽出 `parseSkillData`（非法/非物件回 {}）改用之、損壞列退化為空；補純函式 + 損壞列整合測試（8/8）（計數 54/100） | fix/templates-guard-skill-data-parse（已 merge） |
| 2026-06-27 | （後端，去重+健壯性修復）抽出共用 `parsePollOptions`：`page_polls.options_json` 兩處無防護 `JSON.parse(...) as string[]`（投票結果 CSV、投票端點）單筆損壞會 500，統一改用穩健解析（非法/非陣列回 []、過濾非字串）；`rowToPoll` 去重；補 5 測試，poll 路由共 100+ 測試回歸通過（計數 53/100） | refactor/parse-poll-options（已 merge） |
| 2026-06-27 | （後端，去重）抽出共用 `csvDownloadFilename`：收斂 6 個匯出/報告路由（quiz-results/poll-results/comments/report 學生·逐頁·題目）內聯的「標題優先、否則退回 ID」CSV 檔名邏輯；report 3 處順帶消除重複 `safeDownloadBaseName` 呼叫；補 4 測試，37 測試回歸通過、檔名輸出不變（計數 52/100） | refactor/csv-download-filename（已 merge） |
| 2026-06-27 | （§7.1 後端聚合子項）課後報告摘要「最難題目」排序抽出為純函式：`reportMetrics.ts` 新增 `selectHardestQuestions`（過濾未作答→正確率升冪、並列以答錯數多者優先→取前 5→補 wrong_rate），`report/summary` 改用之（行為等價、API 不變）；補 4 測試，report-metrics/report-question-stats/report-summary 共 21 測試回歸通過（計數 51/100） | refactor/select-hardest-questions（已 merge） |
| 2026-06-27 | （使用者回報 bug，不計數）Uhga6bY0Bm 42/43 頁焦點動畫紅框位置全錯：查證確認現行程式碼正常（圖片有送、cgu-air gpt-5.5 支援 vision、真實路徑重跑 4 次皆產生貼合版面方框），壞規格是先前 add-pages 失敗那批補產動畫的舊殘留（當時圖片未被模型使用）。資料修復：以 gpt-5.5 透過 `generateAnimationForPage` 重產 42/43 頁焦點動畫寫回 animation.json + DB（distinct xPct 由 1→4–5、貼合版面）；44 頁本就 static-image 未動。程式碼：修正 `generateAiFocusEffects` docstring 中「圖片只在 LLM_PROVIDER=openai 才會用」之過時誤導註解，改述各 provider 實際圖片處理行為，typecheck 通過 | fix/autofocus-image-provider-comment（已 merge）＋資料修復 | 
| 2026-06-27 | （使用者回報 bug，不計數）重生圖檔未把 image_path 寫回 DB：批次重生圖檔步驟（[regenerate.ts](backend/src/worker/regenerate.ts)）產圖後只寫檔/縮圖/commit，假設該頁原本就有 image_path；對原本 image_path 為 NULL 的頁（如 Uhga6bY0Bm 43/44，由半失敗 add-pages 復原而來）→ 檔在磁碟、DB 仍 NULL、前端讀不到圖。改為產圖後 `UPDATE pages SET image_path=?`。另修復實例 Uhga6bY0Bm 42/43/44（DB+metadata 補上已產生的圖路徑）。新增 `regenerate-image-persists-path.test.ts`，typecheck + figure-reference 3/3 回歸通過 | fix/regenerate-image-persist-path（已 merge） |
| 2026-06-27 | （使用者回報 bug，不計數）動畫 auto-focus 容忍 LLM 超範圍座標：CGU Air 模型回 `yPct>100` 被 `AutoFocusItemSchema` 的 `.min/.max` 擋下、重試 2 次後整個動畫步驟失敗，但下游 `mapAutoFocusResponseToEffects` 早已 clamp。改為 schema 對 xPct/yPct/widthPct/heightPct/exitDuration/angle 只驗 `z.number().finite()`（不再限範圍）、由既有 clamp 正規化，並補上 angle 的 modulo 正規化。新增 `animation-autofocus-schema-tolerance.test.ts`（3 測試，含重現 yPct>100、angle 環繞、仍拒 NaN/Infinity），backend typecheck + auto-focus map 11/11 通過 | fix/autofocus-tolerate-out-of-range-coords（已 merge） |
| 2026-06-27 | （使用者回報 bug，不計數）圖片生成改為跟隨所選供應商：原本所有產圖（初次 `renderTextPagesWithLlm`、批次重生、單頁 regenerate-image/inpaint）都硬用 `getOpenAIClient()`＋`config.openaiImageModel`，導致帳號選 CGU Air 當 LLM 時圖片仍送 OpenAI、無效金鑰時 401。新增 `getImageClient()`（影像 provider 跟隨 `llmProvider`，gemini→openai fallback）＋ per-provider 影像模型設定 `cguAirImageModel`/`openrouterImageModel`（env/設定 API/前端欄位/i18n）。四個產圖點全改用之。新增 `image-client-provider.test.ts`（4 測試），前後端 typecheck + regenerate-image/figure-reference 回歸通過。**注意：須 CGU Air 端提供 OpenAI 相容的 /images 介面才會實際運作，模型名稱由使用者於設定填入** | feat/image-provider-follows-selection（已 merge） |
| 2026-06-27 | （使用者回報 bug，不計數）重生圖片時原圖不存在也要能進行：單頁 `regenerate-image` 與「重生」批次 job 的圖檔步驟原本一律 `images.edit` 讀現有圖當基底，缺檔（如 Uhga6bY0Bm 42/43/44）會 ENOENT 整個失敗。兩處改為缺底圖時退回文字→圖：try/catch 只吞 ENOENT、有 figure 則 edit 否則 `images.generate`，有真底圖行為不變。新增 `regenerate-image-missing-base.test.ts`（2 測試），typecheck + figure-reference/image-edit-timeout 回歸通過 | fix/regenerate-image-missing-base（已 merge） |
| 2026-06-27 | （使用者回報 bug，不計數）add-pages 失敗讓 DB↔metadata 分歧、簡報像整份壞掉：`runAddPagesJob` 先位移頁碼/+page_count/插新頁但僅成功時重寫 metadata.json → 失敗留下位移後 DB 與舊 metadata 不一致。抽出 `rebuildAddPagesMetadataFromDb` 並在成功/失敗/取消三路徑都呼叫；新增 2 測試，typecheck + orphan-recovery 5 回歸通過。另實例修復 `Uhga6bY0Bm`：依裁示「保留 3 頁並重新產生」把 metadata 重建為與 DB 一致的 86 頁（原 83 頁時間戳保留）。盤點新增後續項目「regenerate-image 無底圖退化生成」 | fix/add-pages-failure-metadata-consistency（已 merge） |
| 2026-06-27 | （§7.2 後端子項）品質檢查回應新增 `summary` 摘要（pagesChecked/pagesWithIssues/totalIssues）：新增純函式 `summarizeQualityResults`、前端型別同步；補單元測試 + 整合測試斷言，quality-check 5/5、前後端 typecheck 通過（計數 50/100） | feat/quality-check-summary（已 merge） |
| 2026-06-27 | （§8.1.4 純前端）全域搜尋選取模式新增「加入複習清單」批次動作：新增純函式 `searchResultsToReviewItems`（過濾無頁碼、snippet→questionText），`GlobalSearchBox` 加按鈕呼叫 `addReviewItems`；新增 i18n 鍵與 3 測試，前端 typecheck + i18n + GlobalSearchBox 回歸通過（計數 49/100） | feat/search-add-to-review-list（已 merge） |
| 2026-06-27 | （§7.1 後端聚合子項）課後報告 pages.csv 新增頁面困難度：`reportMetrics.ts` 新增純函式 `pageDifficultyScore`（完成率/投票分歧/提問率三訊號平均、0–1、缺值略過），`report/pages.csv` 新增 `question_count`/`difficulty_score` 欄位；補 4 純函式測試 + 更新 pages-csv 測試，報告測試回歸通過（計數 48/100） | feat/report-page-difficulty（已 merge） |
| 2026-06-27 | （§7.5，補真缺口）上傳 PDF 後在生成前顯示成本估算：`POST /api/pdfs` 新增回傳 `source_page_count`（PDF 實體頁數，不寫 persisted page_count），前端新增 `promptTargetPageCount` 純函式（page_count → source_page_count fallback）供 PromptModal；確認 TXT/YouTube 生成前無從估算（非缺口）。補 backend 2 + frontend 3 測試，前後端 typecheck + 上傳路由回歸通過（計數 47/100） | feat/upload-source-page-count-cost-estimate（已 merge） |
| 2026-06-27 | （新功能，使用者指定）播放頁一般檢視點擊投影片改為進入全螢幕（取代點擊 playPause，播放/暫停改用獨立按鈕與空白鍵）：`PlayPageSlidePanel` 的 `onImgClick` 改用 context 的 `setFullscreenLayout`/`setImageOnlyFullscreen`；新增 aria-label i18n 鍵；前端 typecheck + i18n 27 測試通過（計數 46/100） | feat/click-slide-toggle-fullscreen（已 merge） |
| 2026-06-27 | （新功能）語意搜尋掃描簡報數上限改為每帳號可設定：硬編 `MAX_SEMANTIC_PDFS=20` → 設定 `semanticSearchMaxPdfs`（預設 20、範圍 1–200，clamp 防呆），串接 settings.env/admin API/Settings 頁/i18n；補 4 測試，前後端 typecheck + 回歸通過（計數 45/100） | feat/configurable-semantic-search-limit（已 merge） |
| 2026-06-27 | （真 bug 修復）ZIP 匯入 page 狀態 fallback 非法 `'ready'`+不驗證 → 改用 `isPageStatus` 驗證、無效正規化為 audio_ready；13 測試回歸（計數 44/100） | fix/import-page-status-normalize（已 merge） |
| 2026-06-27 | （真 bug 修復）from-pages 頁面用非法狀態 `'ready'`→ 重啟後被 orphan-recovery 標 failed；改 `'audio_ready'`、補回歸測試（from-pages 6/6）。另記錄完整套件零星 flaky（figure-reference/llmUsage、隔離下通過）（計數 43/100） | fix/from-pages-page-status（已 merge） |
| 2026-06-27 | （FK 稽核收尾）`addPagesFromPrompt` 中間插頁補 `defer_foreign_keys`（避免後續頁有投票時 FK 500）；重現驗證 + 17 測試回歸（計數 42/100） | fix/addpages-defer-fk（已 merge） |
| 2026-06-27 | （資料對齊擴展）頁面增/刪/移時 comments/drawings 也對齊：`shiftChildPageNumbers` 擴為三表、move per-page 移三表、delete 顯式刪被刪頁 comments/drawings；補 4 測試；後端 1203/1203 全綠（計數 41/100） | fix/realign-page-content-children（已 merge） |
| 2026-06-27 | （真 bug 修復）頁面增/刪/移時投票（page_polls）未隨頁碼重編號致 FK 500+錯位：三 renumber 交易加 `defer_foreign_keys`、delete 補子表 lockstep 位移；補 2 回歸測試；後端 1201/1201 全綠（計數 40/100） | fix/page-renumber-fk-defer-and-poll-shift（已 merge） |
| 2026-06-27 | 規畫輪（第一六〇輪）：確認 backlog 見底、品質檢查修正完整無缺口；依 STATUS_REPORT §7–§8 補 5 個優先可執行項目（多需 UI/後端整合，部分待使用者確認方向）。本輪為規畫輪、不計入 100 完成計數（維持 39/100） | master（僅文件） |
| 2026-06-27 | （前端補測試）`debugLog.ts` 補 3 單元測試（開關/防呆分支）；前端 532/532 全綠（計數 39/100） | test/debug-log（已 merge） |
| 2026-06-27 | （前端去重）抽出共用 `hasLocalStorage`（recentSearches/commentAuthor）；reviewList 因測試耦合保留；補 3 測試；前端 551/551 全綠（計數 38/100） | refactor/shared-has-local-storage（已 merge） |
| 2026-06-27 | （修既有失敗）`timing.test.ts`+`regenerate-matrix.test.ts` 共 5 個 401：補 `setSystemAuthSettings({googleAuthEnabled:false})`；12/12 + 4/4 通過（連跑穩定）（計數 36/100） | fix/timing-regen-test-auth（已 merge） |
| 2026-06-27 | （修既有失敗）`skills.test.ts`：`updateUserSkill` 改條件 spread 省略 undefined 模板鍵（與 create 形狀一致、修磁碟 round-trip 不符）；5/5 通過（計數 35/100） | fix/update-skill-omit-undefined-template-fields（已 merge） |
| 2026-06-27 | 跑完整後端套件（1199 測試/18 既有失敗，與去重無關）並分類；修 `input-security.test.ts` 4 失敗（缺 googleAuthEnabled:false 致 401）；其餘 14 個分組記錄待判斷（計數 34/100） | fix/input-security-test-auth（已 merge） |
| 2026-06-27 | （後端，去重）抽出共用 `canDestructivelyEditPdf`：4 檔 + delete.ts（消除同名不同 body）收斂至 permissions.ts；補測試；177 測試回歸通過、嚴格匿名行為保留（計數 33/100） | refactor/shared-can-destructively-edit（已 merge） |
| 2026-06-27 | （後端，去重收尾）detail.ts 改用共用 share `getShareToken`/`ShareTokenParamSchema`；`shareTokenFromRequest`(sync/server) 為 header-only 變體刻意保留；101 測試回歸通過（計數 32/100） | refactor/detail-reuse-share（已 merge） |
| 2026-06-27 | （後端，去重）抽出共用 `getPdfPermissionRow` 至 permissions.ts：10 標準檔收斂、合併 import；report.ts title 變體保留；typecheck 通過、約 274 路由測試回歸通過（計數 31/100） | refactor/shared-get-pdf-permission-row（已 merge） |
| 2026-06-27 | （後端，去重）抽出共用 share 存取群 `share.ts`（ShareTokenParamSchema/getShareToken/hasShareAccess）：10 檔成組收斂、清理 FastifyRequest import；補 6 測試；typecheck 通過、約 263 share 路由測試回歸通過（計數 30/100） | refactor/shared-share-access（已 merge） |
| 2026-06-27 | （修既有失敗）`page-animation.test.ts`：shape kind mirror drift——`triangle` 早已成合法形狀，測試改用真正不合法的 `octagon`；123/123 通過（計數 29/100） | fix/animation-shape-kind-test（已 merge） |
| 2026-06-27 | （後端，去重）抽出共用 `canEditPdf` 至 permissions.ts：21 檔標準定義收斂、合併 import；delete.ts 嚴格版保留；補測試；typecheck 通過、12 路由測試回歸通過；另記 1 個既有失敗（page-animation shape kind）（計數 28/100） | refactor/shared-can-edit-pdf（已 merge） |
| 2026-06-27 | （後端）收斂 2 個 `sessionSubFromRequest`（export/subtitles）改用共用 `sessionSub`，清理未用 import；10 測試回歸通過；全 repo 無殘留（計數 27/100） | refactor/collapse-session-sub-from-request（已 merge） |
| 2026-06-27 | （後端，大量去重）抽出共用 `sessionSub` 至 auth.ts：移除 38 檔逐字重複定義 + 清理 26 檔未使用 FastifyRequest import；補 4 測試；typecheck 通過、14 路由測試回歸通過（計數 26/100） | refactor/shared-session-sub（已 merge） |
| 2026-06-27 | （修既有失敗）`quizzes.test.ts` copy-to：診斷確認端點正常回 201，400 是測試送 `content-type: application/json` 卻無 body 觸發 Fastify body parser；改 3 請求為只帶 cookie；24/24 通過（計數 25/100） | fix/quizzes-copyto-test-headers（已 merge） |
| 2026-06-27 | （修既有失敗）`notes-txt.test.ts`：fixture 兩處塞 `page_notes = NULL` 違反 NOT NULL，改為 `''`；5/5 通過（計數 24/100）。quizzes copy-to 400 仍待重現除錯 | fix/notes-txt-test-page-notes-not-null（已 merge） |
| 2026-06-27 | （後端，大量去重）抽出共用 `canReadPdf`：27 個路由檔逐字重複的權限函式收斂為 `permissions.ts`；補 3 測試；typecheck 通過、30 路由測試回歸通過；另記錄 2 個與本輪無關的既有失敗測試（notes-txt、quizzes）（計數 23/100） | refactor/shared-can-read-pdf（已 merge） |
| 2026-06-27 | （後端）抽出 watch 聚合查詢 `queryWatchPages`：收斂 `report.ts` pages.csv 與 summary 兩處重複的 avg_listened_ratio SQL 為單一函式；7 報告測試回歸通過（計數 22/100） | refactor/query-watch-pages（已 merge） |
| 2026-06-27 | （後端）抽出學生平均分純函式：`reportMetrics.ts` 新增 `average`（空回 null），`report.ts` computeStudentRecords 改用；補 1 測試，15 報告測試回歸通過（計數 21/100） | refactor/report-average-helper（已 merge） |
| 2026-06-27 | （後端，依 LOOP 第 2 條）抽出課後報告共用比例/四捨五入純函式：新增 `reportMetrics.ts`（`safeRatio`/`round4`/`pollDivergence`），收斂 `report.ts` 多處內聯比例與重複 `round4`；補 4 測試，既有 16 報告測試回歸通過（計數 20/100）；另新增 3 個後端可執行項目 | refactor/report-metrics-helpers（已 merge） |
| 2026-06-27 | 抽出剩餘播放秒數純函式：新增 `lib/remainingTime.ts` 的 `computeRemainingSeconds`，`PlayPageSlidePanel` 的 useMemo 改委派；補 7 測試；typecheck 通過（計數 19/100） | refactor/remaining-seconds（已 merge） |
| 2026-06-27 | 抽出測驗計分純函式：`quizScoring.ts` 新增 `calcAttemptScore`/`maxAttemptScore`，收斂 `QuizBuilderPage` 兩處計分內聯；補 3 測試（11/11）；typecheck 通過（計數 18/100） | refactor/quiz-attempt-score（已 merge） |
| 2026-06-27 | 修正既有失敗測試 `status-machine.test.ts`：PROGRESS_STEPS 期望陣列補上 3 個 YouTube 步驟（source 正確、test 過時），5/5 通過；新增 `scripts/run-tests.sh` 一次測試成功（依使用者要求）（計數 17/100） | fix/progress-steps-test-mirror（已 merge） |
| 2026-06-27 | （P0 bug，依 STATUS_REPORT §4.2）修正品質檢查／匯出漏頁：`quality-check`/`image-quality`/`script-quality`/`h5p` 4 路由的頁面查詢由不存在的 page 狀態 `'ready'` 改為終態 `'audio_ready'`；修正 3 測試 fixture、新增 quality-check.test.ts；以 Node 22 + `--test-force-exit` 驗證子測試全通過（計數 16/100） | fix/quality-export-page-status（已 merge） |
| 2026-06-27 | 比例條百分比收斂：發現既有 `progressPercent` 已是該通用函式，改為重用而非新增；收斂 `HomePage` 用量比例條與 `SettingsPage` 索引進度條 2 處，順帶修掉 `total_pages=0` 時 `NaN%` 潛在 bug；typecheck 通過、既有測試續通過（計數 15/100） | refactor/reuse-progress-percent（已 merge） |
| 2026-06-27 | 依 LOOP.md 第 2 條分析前端程式（第一三四輪）：TODO 僅剩 2 個待使用者決定項目，新增 5 個項目並完成其一——模板字串內插收斂為 `lib/interpolateTemplate.ts`，收斂 6 處內聯（ImportTextPage/AddPagesFromPromptModal/PlayPageSidebar/SystemDataPage/QuizBuilderPage/PlayPageFullscreen）；補 6 測試；typecheck 通過、無殘留（計數 14/100） | refactor/interpolate-template（已 merge） |
| 2026-06-27 | 逐字稿字數上限範圍說明 i18n：新增共用鍵 `play.scriptMaxCharsRange`（內插 MIN/MAX），`TtsDialog`/`RegenAllDialog` 輸入下方加範圍提示、`min/max` 屬性改用常數；i18n parity+nonempty 27 測試通過（計數 13/100）。至此第一二九輪新增的 4 個可執行項目已全部完成，TODO 僅剩 2 個待使用者決定項目 | feat/script-max-chars-range-hint（已 merge） |
| 2026-06-27 | 投影片縮放比例邊界收斂：新增 `lib/slideImageScale.ts`（`stepSlideImageScale` + MIN/MAX/STEP 常數，toFixed 消浮點誤差 + clamp）；`PlayPageHeader` 放大/縮小按鈕與 disabled 判斷改用之，header 無殘留 magic number；補 4 測試；typecheck 通過（計數 12/100） | feat/slide-scale-helper（已 merge） |
| 2026-06-27 | 首頁總覽統計彙總純函式：新增 `lib/homeStats.ts`（`summarizeHomeStats`，單次遍歷取代 3 次 reduce，音訊總秒數 /60 四捨五入）；`HomePage` homeStats 改用之；補 4 測試；typecheck 通過（計數 11/100） | feat/home-stats-helper（已 merge） |
| 2026-06-27 | 上傳進度百分比計算收斂：新增 `lib/uploadProgress.ts`（`uploadProgressPercent`，分母無效回 0 + clamp 0–100），收斂 `UploadButton`/`ImportTextPage`(2)/`HomePage`(zip)/`AddPagesFromPromptModal` 共 5 處內聯，各保留原 fallback 語意；補 4 測試；typecheck 通過、無殘留（計數 10/100） | feat/upload-progress-percent（已 merge） |
| 2026-06-27 | 逐字稿每頁字數上限正規化收斂：新增 `lib/scriptMaxChars.ts`（`normalizeScriptMaxChars` + MIN/MAX 常數，委派既有 `clamp`），收斂 `PlayPageSidebar`/`RegenAllDialog`/`TtsDialog` 三處內聯 `Math.max(80,Math.min(2000,round))`；補 5 測試；typecheck 通過、無殘留內聯（計數 9/100） | feat/normalize-script-max-chars（已 merge） |
| 2026-06-27 | 依 LOOP.md 第 2 條分析前端程式，新增 5 個小顆粒可執行項目（逐字稿字數上限正規化〔已完成〕、範圍說明 i18n、slideImageScale 邊界收斂、首頁音訊總時長彙總純函式、上傳進度百分比純函式） | feat/normalize-script-max-chars |
| 2026-06-27 | TODO.md 過大，依既有 `TODO_YYMMDD` 封存慣例將其改名為 `TODO_260627.md`，重建精簡新 TODO.md（保留計數狀態、兩個待使用者決定的未完成項目與工作記錄區） | master（僅文件） |
| 2026-07-09 | （TODO 第 7c 項）cell 執行耗時顯示——`nbformatModel` 加純函式 `formatCellTiming(ms)`（<1000ms→整數 ms、<60000ms→一位小數 s、>=60000ms→「Xm Y.Ys」）；`NotebookPanel` 加 `cellTimings` state（`Record<number,number>`），`runCell`/`runAll` 執行前後以 `Date.now()` 計時並更新，code cell 下方顯示「耗時 X.Xs」。修正 JSX fragment 包裹與 runStartMs 作用域錯誤。驗證：`nbformatModel` 27/27（含 `formatCellTiming` 新測試）、前端 `tsc --noEmit` 通過 | feat/notebook-cell-timing |
| 2026-07-09 | 將「加入書籤 🔖／標記為重要 ★」兩按鈕從 `SlideRenderer` 的 overlay 移出——原本相對 `inline-block` wrapper 以 absolute 定位，在 notebook 頁（cell 小且置中）會貼到小小的 cell 角落。改在投影片舞台容器（`relative` 的 `max-w-4xl` 區塊）左上角以 absolute 呈現，使其落在頁面角落而非 cell 角落；播放/暫停維持在下方控制列 section。保留切換顏色與 i18n title/aria。驗證：前端 `tsc --noEmit` 通過、`vite build` 成功 | feat/page-markers-to-page-corner（已 merge） |
| 2026-07-09 | 承上，將「版本」按鈕（原在 `SlideRenderer` overlay、`absolute right-2 top-12` 貼 cell 角落）與「play/pause」按鈕（原在下方控制列 section，含 audioError／無音訊／classroom 三態）一併移到投影片舞台容器右上角，成 `absolute right-3 top-3` 群組，與左上角書籤/重要對稱，使頁面層級控制都落在頁面角落而非小 cell。行為（重試/無音訊/classroom next、版本歷史）不變；grep 確認 playPause／版本各僅 1 處、舊 `right-2 top-12` 歸零。驗證：前端 `tsc --noEmit` 通過、`vite build` 成功 | feat/playpause-version-to-page-corner（已 merge） |
| 2026-07-09 | notebook（jupyter）頁面隱藏 play/pause 按鈕：notebook 是互動程式碼而非有旁白的投影片，音訊播放/暫停控制無意義。將右上角群組的 play/pause 三態條件以 `currentPage.render_type !== 'notebook'` 包住，notebook 頁不再顯示該鈕（版本按鈕保留）。驗證：前端 `tsc --noEmit` 通過、`vite build` 成功 | fix/hide-playpause-on-notebook-page（已 merge） |
| 2026-07-09 | 修 notebook cell 程式碼在編輯／顯示時顏色太淡：面板嵌在永遠深色的播放舞台，卻用 `bg-surface`/`text-text` 主題 token（隨 app 淺/深走），淺色模式下面板變白、文字低對比，`print(1+1)` 看起來灰淡難讀。改為：顯示模式的 `<pre>` 用自成一體深色 code block（`bg-slate-900`＋`text-slate-100`），CodeMirror 編輯器固定用內建 dark 主題（移除 `useHtmlDarkClass` 切換），兩者一致且不受周圍 app 主題影響。先前誤把 CodeMirror 的未提交 `blendTheme` 退步還原成主題切換版，但真正問題在顯示用的 `<pre>`。驗證：前端 `tsc --noEmit` 通過、`vite build` 成功 | fix/notebook-code-dark-readable（已 merge） |
| 2026-07-09 | （修正上一則的錯誤修法）使用者指出「全螢幕顏色正確、只有一般播放面板淡」。查出真因：同一個 NotebookPanel 是共用的，但一般面板外層 `PlayPageSlidePanel` 設了固定淡色 `text-slate-100` 祖先，而 NotebookPanel 只設 `bg-surface` 沒配對設文字色 → 繼承到淡色；全螢幕外層是 `bg-black` 無淡色祖先故正常。正確修法：撤回上一則對共用元件的改動（深色 code block＋固定深色編輯器 → 還原成 `bg-surface`/`text-text` 的 `<pre>` 與主題切換 CodeMirror，全螢幕不受影響），改在 **NotebookPanel 根容器補 `text-text`**，讓面板自帶主題文字色（與 `bg-surface` 配對）。驗證：前端 `tsc --noEmit` 通過、`vite build` 成功 | fix/notebook-inherit-text-color（已 merge） |
| 2026-07-09 | notebook 頁隱藏音訊「暫停中」指示器：SlideRenderer overlay 內 `pointer-events-none`、`aria-hidden` 的兩條豎槓造型（`!isPlaying && audio_url` 時顯示）在 notebook 頁仍出現，補上 `render_type !== 'notebook'` 條件一併隱藏。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | fix/hide-audio-indicator-on-notebook（已 merge） |
| 2026-07-09 | notebook 工具列新增單 cell 執行鍵：工具列原本只有「▶▶ 全部執行」，單 cell 執行只在每格 footer（易忽略）。在「全部執行」旁加「▶ 執行」（`runCell(false)`，執行中或非 code cell 時 disabled，永遠顯示），複用既有 `run`/`running`/`runHint` i18n key。（附註：footer 的執行鍵只對 code cell 顯示、markdown 無執行鍵為正常行為。）驗證：前端 `tsc --noEmit`＋`vite build` 通過 | feat/notebook-toolbar-run-cell（已 merge） |
| 2026-07-09 | 修 notebook cell 多行內容疊在同一行：notebook wrapper 帶了 `lineHeight: 0`（原為投影片圖片去除行距用），文字型面板繼承後 markdown 清單／多行程式碼全疊成一行。於 NotebookPanel 根補 `leading-normal` 恢復正常行高；並給 `In[]` 執行次數標籤 `leading-none`，讓它與 code box 的間距維持緊湊（Jupyter 風格）而非被新行高撐大。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | fix/notebook-cell-line-height（已 merge） |
| 2026-07-09 | notebook 頁新增「上傳／下載 .ipynb」按鍵（工具列右側）：下載＝將目前 `NbNotebook`（無損 nbformat JSON）以 Blob 存成 `page-N.ipynb`；上傳＝隱藏 file input 選 `.ipynb`→`JSON.parse`→`parseNbNotebook`（安全正規化）→確認後 `persistNotebook` 取代本頁 notebook。兩鍵置於 `editable` 工具列；新增 `download`/`downloadHint`/`upload`/`uploadHint`/`uploadConfirm` 五個 i18n key（en＋zh-TW）。驗證：前端 `tsc --noEmit`、i18n 測試 27/27（parity＋nonempty）、`vite build` 通過 | feat/notebook-upload-download-ipynb（已 merge） |
| 2026-07-09 | 依情境調整 notebook 顯示大小：原本編輯模式太大（`h-full` 被強制撐到呼叫端 maxHeight、內容下方一大片空白），全螢幕太小（沒給尺寸→縮成置中小條）。改在 SlideRenderer notebook 分支：一般面板貼合內容、只在超過視窗相對 maxHeight 時捲動（`w-full`＋`style.maxHeight`，移除 `h-full`）；全螢幕（呼叫端無 maxHeight）填滿大區塊（`height:85vh`、`mx-auto w-full max-w-5xl` 置中）。順帶移除已無用的 `pl-12`（原避開的 overlay 書籤/重要按鈕已移到頁面角落）。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | fix/notebook-size-per-context（已 merge） |
| 2026-07-09 | 全螢幕 notebook 改滿版寬度：移除 `max-w-5xl` 上限，全螢幕吃滿整個視窗寬度而非置中欄；兩情境 className 統一為 `w-full`（一般面板仍由父層 `max-w-4xl` 限寬），只有高度 style 不同。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | fix/notebook-fullscreen-full-width（已 merge） |
| 2026-07-09 | 全螢幕 notebook 真正滿版：前一則只在 panel 加 `w-full` 不夠——panel 的 wrapper（SlideRenderer 的 div）在全螢幕是被 flex 容器置中、縮到內容寬的 flex 子項，故只等於內容寬。改在 wrapper 本身於全螢幕加 `w-full`，notebook 才真的橫向填滿視窗。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | fix/notebook-fullscreen-wrapper-full-width（已 merge） |
| 2026-07-09 | 新增設定 `JUPYTER_CONDA_PREFIX`：指定 notebook kernel 要用的 Anaconda/Conda 環境 prefix（含 `bin/jupyter`）。`start.sh` 的 `ensure_jupyter_bin` 於最前面檢查此設定，設了就優先用該環境的 jupyter（勝過 `.jupyter-venv`／系統），讓 cell 在該環境（含其套件）執行；驗證 jupyter_server >= 2，不合則印出 `conda install` 指令警告並退回原本解析順序。`.env.example` 補上 JUPYTER 區塊（ENABLED/PROXY_TARGET/CONDA_PREFIX）。同時提交先前未提交的 start.sh Q3（port 衝突警告）／M3（venv pip 失敗提示）。驗證：`bash -n start.sh` 通過 | feat/jupyter-conda-prefix（已 merge） |
| 2026-07-09 | notebook 工具列寬度修正 + 可調 cell 字型：(1) 寬度——新增執行/上傳/下載鍵後工具列變寬，一般面板 wrapper 是 inline-block 縮到內容寬→溢出容器兩邊被切。改為 wrapper 兩情境都 `w-full`（一般面板受父層 `max-w-4xl` 限寬），工具列與內部群組加 `flex-wrap`，過寬時換行不切斷。(2) 字型——工具列加 A－/數值/A＋ 控制（9–28px，localStorage 持久化），套用在 cell 內容容器並讓 code `<pre>`／輸出／編輯 textarea 繼承（移除其固定 `text-xs`）；CodeMirror 加 `fontSize` prop 以 `EditorView.theme` 設字級。新增 `fontSize`/`fontSmaller`/`fontLarger` i18n key（en＋zh-TW）。驗證：前端 `tsc --noEmit`、i18n 測試通過、`vite build` 通過 | feat/notebook-fit-width-and-font-size（已 merge） |
| 2026-07-09 | notebook 加「執行環境（Conda）」下拉選單：`useJupyterKernel` 新增 `listKernelSpecs()`（透過 `@jupyterlab/services` 的 `KernelSpecManager` 列 jupyter kernelspecs，每個以 ipykernel/nb_conda_kernels 註冊的 Conda 環境即一項），hook 改吃 `kernelName`、以 `notebookKey::kernelName` 重新 key warm kernel、以該 spec 啟動、切換環境時關舊 kernel＋重置 phase。NotebookPanel 載入 kernelspecs，>1 個時在工具列顯示 `<select>`，選擇以 localStorage 持久化、環境消失時退回 python3／第一個。新增 `kernelEnv` i18n key（en＋zh-TW）。環境需先註冊成 kernelspec 才會出現；`JUPYTER_CONDA_PREFIX` 仍決定 start.sh 啟動 jupyter 的預設環境。驗證：前端 `tsc --noEmit`、i18n 測試 27/27、`vite build` 通過 | feat/notebook-kernel-env-picker（已 merge） |
| 2026-07-09 | 自動掃描 Conda 環境註冊為 kernel（免手動 nb_conda_kernels）：`start.sh` 新增 `register_conda_kernels()`，於啟動 jupyter 前執行——找 conda base（`JUPYTER_CONDA_PREFIX`／`conda info --base`／常見安裝路徑），列舉 base 與 `envs/*`，對每個含 ipykernel 的環境跑 `<env>/bin/python -m ipykernel install --user` 註冊為 `conda-<name>`／`Python (<name>)`。前端「執行環境」下拉即自動列出。以 `JUPYTER_SCAN_CONDA_ENVS=false` 可停用；`.env.example` 補上該設定。驗證：`bash -n start.sh` 通過 | feat/jupyter-auto-scan-conda-envs（已 merge） |
| 2026-07-09 | notebook cell 左右版面＋輸入/輸出比例：工具列加「上下⇄左右」切換（split 時程式碼在左、輸出在右）；split 模式加一條比例滑桿控制「輸出佔比」0–100（0＝只顯示輸入、100＝只顯示輸出、中間依比例；以 flexGrow 分配、gap 自動處理），一個控制同時調比例與輕鬆切換輸入/輸出焦點。版面與比例都以 localStorage 持久化。CellBody 重構為 codeSide/outputSide 兩區。新增 `layoutSplit`/`layoutStack`/`outputRatio` i18n key（en＋zh-TW）。驗證：前端 `tsc --noEmit`、i18n 測試 27/27、`vite build` 通過 | feat/notebook-split-layout-ratio（已 merge） |
| 2026-07-09 | 全螢幕以 ↑/↓ 換 cell：全螢幕時 notebook container 沒 focus，其 `onKeyDown` 收不到方向鍵。改在 `PlayPage` 全域 keydown handler（capture）中，當「全螢幕＋notebook 頁」時對 ↑/↓ 發 `makeslide:notebook-cell-nav` CustomEvent（帶 delta），NotebookPanel 監聽並切換目前 cell（編輯中略過，讓方向鍵移游標）。非 notebook 頁與非全螢幕行為不變；deps 補上 `currentPage`。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | feat/notebook-fullscreen-arrow-cell-nav（已 merge） |
| 2026-07-09 | 修 notebook HTML 輸出（pandas 表格）對比太差：沙箱 iframe 背景透明、卻寫死淺色文字（#e2e8f0）＋深色格線，透出的淺色面板上幾乎看不見。`buildNotebookHtmlSrcDoc` 加 `dark` 參數依主題選對比色（文字/格線/連結＋淡淡表頭底色）；`NotebookHtmlOutput` 以 `useHtmlDark` 追蹤 html.dark、主題變更時重建 srcdoc。sandbox 測試 4/4（`dark` 為選用不破壞既有呼叫）。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | fix/notebook-html-output-contrast（已 merge） |
| 2026-07-09 | 全螢幕 markdown 自動放大（簡報效果）：`SlideRenderer` 於全螢幕分支（wrapperStyle 無 maxHeight）傳 `fullscreen` 給 `NotebookPanel`→`CellBody`；顯示模式的 markdown cell 在全螢幕時以 `text-2xl leading-relaxed` 渲染。MarkdownMath 的標題/段落/行內 code 多為繼承或 em 單位，故加大 base 字級即整體放大。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | feat/notebook-fullscreen-markdown-large（已 merge） |
| 2026-07-09 | 修 notebook HTML 輸出 iframe 高度無限上升：自動量測腳本回報 `document.documentElement.scrollHeight`，該值會被 iframe 自身高度撐底；父層每次 +4px 緩衝→高度回饋放大，表格一路漲到 4000px 上限（全螢幕高區塊尤其明顯）。改回報 `document.body.scrollHeight`（body 非 root scroller，反映內容高度、穩定），打斷迴圈。sandbox 測試 4/4。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | fix/notebook-html-height-loop（已 merge） |
| 2026-07-09 | 記住每頁上次停留的 cell：以 localStorage（key `makeslide.nbCell.<pdfId>:<pageNumber>`）持久化目前 cell index，載入時還原（clamp 到該 notebook 範圍）而非固定回到第 0 格。持久化 effect 以 `notebook !== null` 把關，避免頁面切換（notebook 短暫為 null）把舊 index 寫到新頁。read-only 檢視也適用。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | feat/notebook-remember-cell（已 merge） |
| 2026-07-09 | markdown 字型與 cell 字型設定連動：markdown cell 改用明確依 `fontSize`（A-/A+）計算的字級——正常＝`fontSize`、全螢幕＝`fontSize×1.8`（簡報感）。先前全螢幕 markdown 固定 `text-2xl` 會蓋掉繼承字級、與字型控制脫鉤；現在放大程式字型時 markdown 於正常與全螢幕都等比例放大。驗證：前端 `tsc --noEmit`＋`vite build` 通過 | feat/notebook-markdown-font-linked（已 merge） |
| 2026-07-10 | 唯讀觀看者試跑模式：唯讀者可在瀏覽器內連 kernel 執行／編輯 cell 並看到更新後文件，但一律不寫回共用 `.ipynb`（變更僅存元件 state、重載即還原）；執行相關控制對所有人開放、結構性編輯仍限 editable；本地有變更時顯示「試跑模式」徽章；kernelspecs 對唯讀者延遲載入避免被動觀看拉重 chunk；`kernelStatusLabelKey` 移除 editable 參數；i18n 2 鍵。驗證：前端 `tsc`、前端測試 811/811、`vite build` 通過 | feat/notebook-readonly-ephemeral-run（已 merge） |
| 2026-07-10 | Kubeflow／k8s 部署方案設計文件：新增 `docs/jupyter-kubeflow-plan.md`，定義 MakeSlide 於 Kubeflow 環境以使用者指定的 Kubeflow Notebook（Pod 內完整 JupyterLab server）作 kernel 後端——含動機（共用 server 無隔離）、同源架構（connection 端點回 `/notebook/<ns>/<name>`、前端零改動）、RBAC、notebook 指定 UX、喚醒流程、安全、長任務配套與分階段實作；並自 jupyter-integration-plan.md 連結 | docs/jupyter-kubeflow-notebook-plan（已 merge） |
| 2026-07-10 | 試跑模式 UI 修正（使用者回饋）：(1) 「試跑模式」徽章對比不足——淺色主題下 amber-500 幾乎看不見，改 `text-amber-700`（dark 用 `amber-300`）＋`font-medium`；(2) 一般面板左上工具列按鈕被舞台角落的「書籤／標記為重要」absolute 按鈕蓋住——notebook 佔滿舞台，於 SlideRenderer notebook 分支（非全螢幕）補回 `pl-12` 左側留白；(3) 唯讀者不再顯示頁腳「Jupyter 執行功能未啟用（請洽管理員開啟）」——該訊息是給編輯者/營運者的，試跑的其餘功能（本地編輯、複製）不受影響。驗證：前端 build（含 tsc）＋測試 811/811 通過 | fix/notebook-trial-mode-ui（已 merge） |
| 2026-07-10 | 修「按執行變成上一頁」（使用者回饋）：全螢幕 image layout 左右緣各有一條全高、透明（opacity-0）的隱形換頁點擊帶（z-20）；notebook 面板全螢幕滿版時，工具列最左的「▶ 執行」正好落在左帶底下（點擊被攔走、翻到上一頁），右帶同樣蓋住工具列右端與頁腳 ↑↓。比照「notebook 頁隱藏 play/pause」的先例，換頁帶加上 `render_type !== 'notebook'` 條件；鍵盤 ←/→ 與觸控滑動仍可換頁。驗證：前端 build（含 tsc）＋測試 811/811 通過 | fix/notebook-fullscreen-nav-strips（已 merge） |
| 2026-07-10 | Kubeflow 計畫加入 GPU runtime 型別（使用者要求）：以 notebook 命名慣例決定 kernel 後端——使用者自建 `makeslide-jupyter-<runtime>` notebook（cpu／gpu-a100 等，GPU 資源在 Kubeflow Notebook UI 建立時決定），MakeSlide 以 `GET /api/jupyter/runtimes` 依前綴探索、UI 以 `<runtime>` 尾碼顯示 runtime 選單（與 kernelspec 選單並列：runtime 選 Pod、kernelspec 選 Conda 環境），選擇存 `user_settings.jupyter_runtime`、connection 端點吃 `?runtime=`（DNS-label 白名單）；零設定預設——沒有任何 `makeslide-jupyter-*` notebook 時自動生成 CPU-only 的 `makeslide-jupyter-cpu`（AlreadyExists 冪等、已有 runtime 即不再自動建立）；config 加 `KUBEFLOW_NOTEBOOK_PREFIX`／預設 image／資源，RBAC 增 create，分階段 7a–7e 同步更新 | docs/jupyter-kubeflow-gpu-runtime（已 merge） |
| 2026-07-11 | 依 docs/jupyter-kubeflow-plan.md §7 分階段實作 7a：`JUPYTER_MODE=kubeflow` 設定＋`GET /api/jupyter/connection` 的 kubeflow 分支。新增極簡 Kubeflow Notebook CR REST client（`kubeflowClient.ts`：`getNotebook`／`notebookState`，可注入 fake fetch 免叢集測試）；connection 端點由 session email 推導 namespace、`?runtime=` 經 DNS-label 白名單解析 notebook 名稱、依 CR 狀態回 running（現行同源 cookie 形狀，前端零改動）／pending（202 starting）／stopped（503）／not_found（404）；namespace 一律伺服器端推導，跨帳號絕不外洩。stopped 喚醒與零設定自動建立 CPU 預設留待 7c。驗證：新測 `jupyter-kubeflow-connection` 12/12、既有 `jupyter-connection`／`jupyter-proxy` 回歸 10/10、後端 `tsc` 通過（完整後端套件另跑 1427 項僅 6 個既有已知 flaky 失敗，孤立重跑均綠、與本次改動無關；真實叢集端到端待部署驗證） | feat/kubeflow-connection-endpoint（已 merge） |
| 2026-07-11 | 依 docs/jupyter-kubeflow-plan.md §7 分階段實作 7b：`GET /api/jupyter/runtimes` 探索端點＋前端 runtime 選單。`kubeflowClient.ts` 加 `listNotebooks`／純函式 `notebookImage`／`notebookHasGpu`；`jupyter.ts` 加純函式 `runtimeFromNotebookName`與新端點（非 kubeflow 模式 404、依前綴過濾呼叫者 namespace 的 notebook、回 status/gpu/image）。前端 `fetchJupyterConnection`／`listKernelSpecs`／`useJupyterKernel` 加選填 `runtime` 參數（kernel registry key 追加 runtime 維度）；`NotebookPanel` 新增 runtime 下拉選單（與既有 kernelspec 選單並列，localStorage 持久化並每次請求直接帶入，未採計畫原提的 DB `user_settings.jupyter_runtime`）；i18n 2 鍵。驗證：新測 `jupyter-kubeflow-runtimes` 5/5、既有 kubeflow／proxy 回歸 21/21、前後端 `tsc`、前端測試 791/791、`vite build` 通過（完整後端套件另跑 1432 項僅 3 個既有已知 flaky／pre-existing 失敗，與本次改動無關；真實叢集端到端待部署驗證） | feat/kubeflow-runtimes-endpoint（已 merge） |
| 2026-07-11 | 依 docs/jupyter-kubeflow-plan.md §7 分階段實作 7c：stopped notebook 喚醒＋零設定自動建立 CPU 預設＋前端 starting 輪詢。`kubeflowClient.ts` 加 `wakeNotebook`（merge-patch 移除 stopped annotation）、`createNotebookIfMissing`（409 容錯競態）、純函式 `parseResourceString`／`buildDefaultNotebookManifest`；connection 端點 stopped 狀態改喚醒後回 202、not_found 狀態僅在「解析出預設 runtime 且該 namespace 零個 makeslide-jupyter-* notebook」時才自動建立（已有其他 runtime 或明確指定非預設 runtime 都不搶建）。順手修正一個 7a 遺留的前端缺口：202 屬 2xx，`fetchJupyterConnection` 從未特判會把 `{starting:true}` 誤當連線資訊解析、下游存取 undefined 欄位會炸——改為明確拋型別化 202 錯誤，`useJupyterKernel` 加有界輪詢（3 秒×40 次≈2 分鐘）與獨立 `starting` phase／i18n。驗證：新測 `jupyter-kubeflow-wake-autocreate` 5/5、既有 kubeflow／proxy 回歸（3 個舊測試依新語意調整斷言）全綠、`jupyterConnection` +2、前後端 `tsc`、前端測試 812/812、`vite build` 通過（完整後端套件另跑 1437 項 5 個既有已知 flaky／pre-existing 失敗，孤立重跑均綠、與本次改動無關；真實叢集喚醒/自動建立端到端待部署驗證） | feat/kubeflow-notebook-wake-and-autocreate（已 merge） |
| 2026-07-11 | 依 docs/jupyter-kubeflow-plan.md §7／§5.1 分階段實作 7d：session reattach（對 proxy/url/kubeflow 三種模式皆有益）。`useJupyterKernel.ts` 改用 `SessionManager`（`findByPath` 接回既有 session、找不到才 `startNew`）取代直接 `KernelManager.startNew`；純函式 `sessionPathForNotebookKey(notebookKey, kernelName)` 組出 session path（含 kernelName，避免切環境誤接回另一環境的 session）。效果：整頁重新整理清空記憶體 registry 但未曾真的 shutdown kernel，故重整後能接回執行中的 kernel 而非多開一個；app 內切頁/切環境仍維持原本明確 shutdown 行為。驗證：`jupyterConnection` 新增測試、前端測試 791/791、前端 `tsc`、`vite build` 通過（真實瀏覽器重整後 reattach 待實機驗證） | feat/kubeflow-session-reattach（已 merge） |
| 2026-07-11 | 依 docs/jupyter-kubeflow-plan.md §7 分階段實作 7e（純文件，7a–7e 至此全部完成）：新增部署指南 docs/jupyter-kubeflow-deployment.md，涵蓋 RBAC manifest（ClusterRole 與逐 namespace Role 兩版）、與 Kubeflow 既有 Istio 路由的關係（MakeSlide 不用自管 `/notebook/<ns>/<name>/`）、`KUBEFLOW_DEFAULT_RUNTIME_IMAGE` 挑選指引、`proxy` 模式僅限單人部署的明確警語，並記錄 `KUBEFLOW_USERID_HEADER` 自 7a 加入後從未真正被讀取的已知限制。`.env.example` 補上 `KUBEFLOW_*` 變數；`jupyter-kubeflow-plan.md` §7 標記各階段完成與分支連結 | docs/jupyter-kubeflow-deployment-guide（已 merge） |
| 2026-07-11 | 補完（P0，§7.2）品質檢查自動化的剩餘前端子項（後端摘要計數第一七一輪已完成）：`PlayPageHeader` 生成完成（`detail.status==='ready'`）後自動查一次 quality-check（每份簡報僅查一次，之後由使用者手動重查），有問題時頁碼旁顯示「⚠ N 頁有問題」徽章（沿用既有 `analysisBadgeState`／`play.quality.issueCount`）；點擊 dispatch 新的 `makeslide:open-quality-panel` window CustomEvent（比照既有 `makeslide:notebook-cell-nav` 跨元件訊號模式），`PlayPageSidebar` 監聽後切到 AI 助手分頁的品質報告子分頁、開啟既有 `QualityCheckPanel`。i18n 1 鍵。驗證：前端 `tsc`、前端測試 813/813、`vite build` 通過（真實瀏覽器點擊徽章跳轉互動待實機驗證） | feat/quality-check-header-badge（已 merge） |
| 2026-07-11 | 補完（P0，§7.1）課後報告補強：盤點發現既有 `PostClassReportPanel` 已有答錯率／投票分歧／完成率三榜單與 5 個 CSV 下載口，真正缺口是「頁面困難度」單一綜合分數從未曝露＋**意外發現既有 bug**——`polls.most_divergent_pages` 前端型別/選擇器早就在讀，但後端 `report/summary` 從未寫入過這個欄位，導致「投票分歧最高頁面」上線以來一直是空的。修正：後端新增 `queryPagePollAggregates`／`computePageDifficulties`（與 `pages.csv` 共用查詢，去重內嵌邏輯），`reportMetrics.ts` 新增純函式 `selectMostDivergentPages`／`selectHardestPages`，`report/summary` 補上 `polls.most_divergent_pages`（修好死欄位）與新的 `page_difficulty.pages`；前端新增 `getHardestPages` 選擇器與「頁面困難度排行」UI 區塊，納入 Markdown 匯出。驗證：後端新測 +5、`report-summary` 整合測試新斷言、既有 CSV／題目統計回歸；前端 `reportSummary.test.ts` +2；前後端 `tsc`、前端測試、`vite build` 通過（完整後端套件 1442 項僅 2 個既有已知失敗，與本次改動無關） | feat/post-class-report-difficulty-ranking（已 merge） |
| 2026-07-11 | 完成階段 7 剩餘項目之一：7e 鍵盤快捷鍵說明面板。notebook 工具列新增「⌨ 快捷鍵」按鈕，彈窗列出實際生效的 5 條快捷鍵（↑/↓ 切 cell、Enter 編輯、Esc 提交離開、Ctrl/⌘+Enter 執行、Shift+Enter 執行並移至下一個），UI 沿用播放頁 header 既有 `ShortcutsButton` 彈窗樣式但不綁全域 `?` 熱鍵（避免與 header 自己的快捷鍵總覽搶鍵）。順手盤點發現「課後報告個人層級報表」（P0，§7.1）與另一份「報告面板個人層級延伸」（需使用者裁示）其實是同一件事的重複記錄，且技術上有真實阻礙——完成率/投票用的身分（`viewer_id`/`voter_id`，優先 `user_code`）與測驗用的 `client_id`（每次同步階段隨機產生）不是同一命名空間，合併需要產品判斷，故未強行實作，於 TODO.md 記錄盤點結果待使用者裁示。驗證：前端 `tsc`、前端測試 779/779、`vite build` 通過 | feat/notebook-keyboard-shortcuts-panel（已 merge） |
| 2026-07-11 | 完成階段 7 剩餘項目之一：7d notebook 內文字搜尋。新增純函式 `searchNotebookCells`（不分大小寫比對每個 cell 原始碼與攤平輸出文字，複用既有 `cellText`／`outputsToPlainText`）；`NotebookPanel` 工具列新增搜尋切換鈕，開啟後顯示搜尋列（輸入框＋比對計數＋上一筆/下一筆/關閉），輸入即跳到第一個命中 cell，Enter/Shift+Enter 循環切下一筆/上一筆；新增 `jumpToCell` 共用函式（跳轉前先提交進行中編輯）。i18n 7 鍵。驗證：`nbformatModel` 新測 4/4、前端 `tsc`、前端測試 783/783、`vite build` 通過。notebook 顯示層強化（階段 7）僅剩 7b（markdown cell 即時預覽切換）尚未動工 | feat/notebook-text-search（已 merge） |
| 2026-07-11 | 完成階段 7 最後剩餘項目：7b markdown cell 編輯時即時預覽切換。分支上先發現 master 有一份未提交、半成品的實作（`markdownPreview`／`onMarkdownPreviewToggle` 已在 JSX 用到但從未在元件 state／props 中定義，`CellBody` 也缺 `useI18n`），予以補完並另立分支重做：stack 版面加「原始碼／預覽」切換鈕＋`markdownPreview` state（`beginEdit` 時重置，避免殘留上一個 cell 的預覽狀態）；split 版面沿用既有輸入/輸出比例控制並排顯示，無需另建控制項。i18n 2 鍵（`markdownShowSource`／`markdownShowPreview`）。至此階段 7（notebook 顯示層強化）7a–7e 全部完成。驗證：前端 `tsc`、i18n parity、前端測試 818/818、`vite build` 通過（實機切換體驗待真實使用驗證） | feat/notebook-markdown-live-preview（已 merge） |
| 2026-07-11 | 完成單份簡報匯出（export.zip）進度回報：新增 job 化端點（`POST /api/pdfs/:id/export-job`／`GET .../export-job/:jobId`／`GET .../export-job/:jobId/download`），比照既有 `batch-export.ts` 的 job+poll+download 三段式，固定 8 步進度（zip＋6 個 sidecar 檢查＋最終讀檔），權限沿用 `canReadPdf`/`aclCtx`（poll/download 每次重新檢查，share token 自然適用）。原本同步的 `GET /api/pdfs/:id/export.zip` 完全不變，新端點是額外加的。PlayPageHeader 下載選單新增「匯出簡報（含進度）」鈕＋進度條（此前 PlayPage 無 export.zip 入口）。i18n 4 鍵。驗證：新測 `single-export-job` 5/5、既有匯出相關 6 個測試檔逐檔重跑共 15/15 無回歸（此環境 `npm test` 併發跑 200+ 檔會卡住，改採逐檔驗證）；前後端 `tsc`、前端測試 818/818、i18n parity、`vite build` 通過 | feat/single-export-progress（已 merge） |
| 2026-07-11 | 完成 AI 導師 `/ask` 串流問答的「可中途取消」：盤點發現該項在 TODO.md 中重複記錄——串流顯示本身早於分支 `feat/tutor-ask-streaming` 完成，此舊條目只是未同步勾掉，真正缺口是取消。`streamChatText`／`callGeminiTextStream` 新增可選 `signal`（`AbortSignal`）並轉發進 OpenAI SDK 呼叫／Gemini fetch（與既有逾時 signal 用 `AbortSignal.any` 合併）；`/ask` 路由既有的客戶端斷線偵測現在同時中止一個逐次請求的 `AbortController`，讓取消/斷線真正停止耗費 token。前端 `usePageAsk` 提供 `cancelAskPage()`，`PageAskPanel` 忙碌時顯示「停止生成」鈕，取消後保留已串流內容為最終答案（不回滾）。i18n 1 鍵。驗證：新測 1/1、既有 `ai-tool-loop`／`page-ask`／`gemini-*` 共 26/26 無回歸、前後端 `tsc`、前端測試 818/818、`vite build` 通過 | feat/ai-tutor-ask-cancel（已 merge） |
| 2026-07-11 | 完成首頁搜尋結果「加入書籤」批次動作：盤點 `docs/STATUS_REPORT_2026_06_27.md` §7.4／§8.1 建議項時發現「加入新簡報」半句早已完成（提交 `69018bc6`），真正缺口是「收藏頁」——全庫無 bookmark 資料表，僅播放頁內有 per-deck 的 `toggleBookmark`（`makeslide.bookmarks.<pdfId>`），搜尋結果完全沒接上。採最小可行方案（不新建跨簡報收藏清單頁面，避免擴大到需另外裁示的範疇）：`GlobalSearchBox` 選取模式新增「加入書籤（{n} 頁）」批次動作，依 pdf_id 分組寫入各自既有的書籤 localStorage key（冪等新增、不用切換語意），之後在該簡報播放頁即可看到既有書籤標記。複用已測的 `readNumberArrayFromStorage`。i18n 2 鍵。驗證：前端 `tsc`、前端測試 818/818（含 i18n parity）、`vite build` 通過 | feat/search-add-to-bookmarks（已 merge） |
| 2026-07-11 | 完成「AI 導師自學模式入口正式化」：盤點發現字面兩個子項（測驗後複習清單、答錯題回看）早已完成，此條目只是未同步勾掉；過程中意外發現真正的既有 bug——`PlayPage.tsx` 從未讀取 `?page=` query string，導致全站至少 5 處既有深連結（測驗答錯回看、品質檢查跳頁、搜尋結果開新分頁、觀看紀錄跳頁）全部靜默失效、一律停在第 1 頁。修正：播放進度回復 effect 新增優先檢查 `?page=`（複用已測 `parseGotoPage`）。另新增 `OPEN_AI_TUTOR_EVENT`，讓複習清單項目可一鍵跳頁＋預填題目進 AI 導師輸入框＋切到導師子分頁，完成§7.3「自學入口」字面上唯一真正缺的整合。i18n 1 鍵。驗證：前端 `tsc`、前端測試 818/818（含 i18n parity）、`vite build` 通過 | fix/playpage-page-query-param（已 merge） |
| 2026-07-11 | 盤點關閉「T9：影片輸出（ffmpeg）」：確認這是初版 MVP 規劃清單的殘留待辦，早已被後續分段實作完整涵蓋且持續維護——`generateVideo.ts` 提供 ffmpeg 合成（含混頁尺寸 scale/pad、逾時保護、併發鎖防損毀）、上傳流程自動排入生成、`PlayPageHeader` 有生成/下載入口，BLOG.md 已有多篇對應修正記錄。純盤點關檔，無新增程式碼、無需獨立分支上的功能提交 | docs/close-stale-video-export-todo（已 merge） |
| 2026-07-11 | 修好 flaky 測試觀察項目的其中一個具體成因（非單一 bug 的整體問題仍未完全解決）：`llmUsage.test.ts` 原本每個測試都直接備份/覆寫/還原同一份真實共用的 `LLM_REQUEST_LOG_FILE`，且多處斷言用不帶 filter 的 `summarizeLlmUsage()` 統計整份檔案，任何其他並行測試觸發真實的 `appendLlmRequestLog`/`appendLlmResponseLog` 都會連帶弄壞。修法：`llmUsage.ts` 四個函式新增可選 `logFilePath` 參數（預設不變、production 呼叫端無需改動），`llmUsage.test.ts` 改用 `os.tmpdir()` 底下各自的一次性檔案。尚未解決的另一半（`setOpenAIClientForTest`/`setSystemAuthSettings` 全域單例無情境隔離，才是 `figure-reference-image-generation` 真正的殘留風險）留待後續一輪；`pipeline-runs.test.ts` 有同樣的覆寫真實共用 log 寫法但因走真實路由未一併修，記錄為已知同類風險。驗證：`llmUsage` 8/8、`pipeline-runs` 4/4、`figure-reference-image-generation` 3/3（皆回歸通過）、後端 `tsc` 通過 | test/llm-usage-log-isolation（已 merge） |
| 2026-07-12 | 補上前一輪特意留下的 `pipeline-runs.test.ts` 同類風險：該測試原本也是備份/覆寫/還原真實共用 `LLM_REQUEST_LOG_FILE`，但因為只透過真實路由（`GET /api/pdfs/:id/runs`）間接觸發、無法像 `llmUsage.test.ts` 直接傳參數，改法是在 `llmUsage.ts` 新增 `withLlmLogFileOverride(logFilePath, fn)`（`AsyncLocalStorage` 情境化覆寫，未顯式帶 `logFilePath` 的呼叫優先讀取此覆寫、否則退回真實共用檔，production 呼叫端從未帶入不受影響），測試改把 fixture 寫進 `os.tmpdir()` 一次性檔案並把 `app.inject()` 包進此覆寫情境。尚未解決的另一半（`setOpenAIClientForTest`/`setSystemAuthSettings` 全域單例無情境隔離）仍留待後續一輪。過程中意外發現 `pages-api.test.ts` 兩個測試（分享可見度、shared sync join）在乾淨 test DB、單檔隔離下仍穩定失敗，與本次改動無關，記錄供後續排查。驗證：`pipeline-runs` 4/4、`llmUsage` 8/8、後端 `tsc` 通過；完整後端套件兩次全跑（各 1449 項）僅既有已知 flaky／上述新發現的不相關失敗，`pipeline-runs`／`llmUsage` 兩檔全綠 | test/pipeline-runs-llm-log-isolation（已 merge） |
| 2026-07-12 | （使用者回饋，附截圖）修「投影片管理」標題列按鍵太長／擠壓：該區塊最多同時渲染 9 顆動作按鍵（觀看記錄、重生、新增、新增多頁、轉成/產生/匯入/匯出 notebook、刪除），外層 `flex shrink-0 gap-2` 容器沒有 `flex-wrap`，在側欄收合窄寬（360px）下整排按鍵被迫擠在同一行、視覺上截斷擠壓。改為 header 列與按鍵群組都加上 `flex-wrap`（與檔案內其他按鍵群組既有寫法一致）並移除 `shrink-0`，按鍵數量多時改自動換到下一行而非擠壓溢出。驗證：前端 `tsc --noEmit`、`vite build` 通過 | fix/slide-management-buttons-wrap（已 merge） |
| 2026-07-12 | （使用者回饋）修分享連結登入後被導到設定畫面：未登入時開啟分享連結，播放頁載入過程中某些不接受 share token 的 API 呼叫回 401，觸發 `common.ts` 的 `maybeRedirectToGoogleLogin` 整頁導到 `/api/auth/google/start`；Google 登入完成後，後端 callback 原本寫死永遠 `redirect` 回 `/#/settings`，導致使用者登入後看到設定畫面而非原本的簡報。修法：前端在導去登入前把當下 `window.location.hash`（如 `#/play/:id?share=token`）以 `redirect` query string 帶給 `/api/auth/google/start`（401 攔截與 SettingsPage 手動登入按鈕兩處都補上）；後端新增純函式 `sanitizeOAuthRedirectTarget`（僅接受 `#/` 開頭、無控制字元的同頁 hash 路徑，避免被當開放重導向或注入標頭)，`/api/auth/google/start` 驗證後存進新的短效 cookie `makeslide_oauth_redirect`（比照既有 CSRF state cookie 的 10 分鐘效期），`callback` 讀出並清除該 cookie，登入成功後導回原始頁面，沒有合法值時才 fallback 回 `/#/settings`。新增純函式測試 5 個、後端整合測試 6 個（含無效/缺省 redirect 皆正確 fallback）；驗證：前後端 `tsc --noEmit`、後端完整套件 1460/1460（僅 3 個既有已知 flaky 失敗與本次無關）、前端測試 796/796、`vite build` 通過 | fix/oauth-login-redirect-to-original-url（已 merge） |
| 2026-07-12 | （使用者要求）下載 PPTX 時將逐字稿放入 PPT：盤點發現 `slides.pptx` 其實早已把每頁逐字稿寫入 PowerPoint「演講者備忘稿」（`slide.addNotes`），真正缺口是它只讀 page row 上有記錄的 `script_path`/`text_path`，不像 scorm/h5p/scripts-txt 有「慣例位置 `<page_uid>.script.txt`」的 fallback（甚至沒 SELECT `page_uid`），導致部分簡報匯出的 PPTX 整批沒有備忘稿。修法：`pptx.ts` 補上與其他匯出一致的 `pageScriptPath`/`pageTextPath` fallback；新增 2 個回歸測試（解壓 PPTX 斷言 notesSlide XML 內含逐字稿，涵蓋「DB 有記錄路徑」與「僅慣例位置」兩情境）。驗證：`pptx-export` 6/6、後端 `tsc` 通過 | fix/pptx-notes-script-fallback（已 merge） |
| 2026-07-12 | （使用者回報＋指定修法）修 notebook 全螢幕與一般模式編輯不同步：兩種模式各自渲染獨立的 `NotebookPanel` 實例（一般面板永遠掛載、全螢幕 `PlayPageFullscreen` 條件式掛載），cell 編輯草稿是元件內部 state 且僅在 Esc/完成/執行/切 cell 時 commit，導致全螢幕未提交的草稿隨 unmount 遺失、已提交的內容另一實例也不會刷新。依使用者指定「合為一個實例」重構：`SlideRenderer` notebook 分支改只渲染空 slot（註冊進新的 `notebookHostStore`），新增 `NotebookPanelSingleton` 於 `PlayPage` 層掛載唯一實例，portal 目標是永不改變的 detached div（換 createPortal container 會 remount，改搬 DOM 節點才能保留 state），依「全螢幕 slot 優先」把同一面板搬進作用中 slot；`shareToken`/`notebookEditable` props 從 `SlideRenderer` 移到 singleton。進出全螢幕不再 remount，編輯草稿/kernel session/cell 位置全數保留。新增 host store 單元測試 4 個（fullscreen 優先、訂閱通知、snapshot 參考穩定性）。驗證：前端 `tsc`、前端測試 787/787（基準 783＋新增 4）、`vite build` 通過（實機進出全螢幕體驗待真實瀏覽器驗證） | fix/notebook-single-instance（已 merge） |
| 2026-07-19 | （使用者回報，起因為 `worktree/demo16` 中簡報 `gn8Sh7nHth` 卡在「rendering」且 `error_message` 為 `403 OpenAI cost quota exceeded` 卻沒有任何使用者可見提示）新增：簡報產生失敗時跳出視窗顯示失敗原因。盤點發現整份 `PdfDetail.error_message` 早已存在並在 `PlayPageHeader` 有一條 inline banner，但容易被忽略、且未曾以 modal 形式主動提醒。新增 `GenerationFailedDialog`（`frontend/src/pages/play/GenerationFailedDialog.tsx`），比照既有 `CreditExhaustedDialog` 的視覺/`useOverlayDismiss` 樣式，在 `detail.status==='failed'` 且有 `error_message` 時彈出；以 `dismissedFor`（依 pdfId）避免每次 3 秒輪詢都重新彈出。掛載於既有 dialog 聚合元件 `PlayPageDialogs`。刻意不動列表頁（`PdfCard`/`HomePage`）——`PdfListItem` 型別未帶 `error_message`，需要另外擴充列表 API，列為後續範疇。i18n 2 鍵（`play.header.generationFailedDialogTitle`／`generationFailedDialogOk`）。驗證：前端 `tsc`、i18n parity、前端測試 826/826、`vite build` 通過（實機彈窗互動待真實瀏覽器驗證）。已 merge 回 master，並同步合併進 `worktree/demo16` | feat/generation-failed-dialog（已 merge） |
| 2026-07-19 | （使用者接續上一項要求，延伸為系統性容錯功能）新增：帳號可設定次要（容錯）LLM／TTS 供應商，主要供應商在產生過程中永久失敗（金鑰失效/停用、額度或帳單上限——例如上一項發現的 `403 cost quota exceeded`）時自動切到次要供應商，且同一次產生任務內不再切回主要供應商。盤點發現 `callChatJSON`/`streamChatText`（`openai.ts`）與 `synthesizeOnePage`（`synthesizeAudio.ts`）本來就是全站唯一的 LLM／TTS 呼叫進入點（~25+ 呼叫端全部經由這兩處，無需逐一修改呼叫端），且 `llmUsage.ts` 已有 `AsyncLocalStorage` 情境（`setLlmUsageContext`，pipeline/regenerate run 開始時各呼叫一次）可重用作為「這次 run 是否已切到次要供應商」的 sticky 狀態。實作：(1) `aiSettings.ts` 新增 `secondaryLlmProvider`/`secondaryTtsProvider`（沿用該供應商既有設定的 API key，無需另填「次要金鑰」）；(2) `openai.ts` 新增 `isPermanentProviderError`（401/403、429 帶 quota/insufficient/billing code、`ApiKeyMissingError`、Gemini 的 `HTTP 401/403` 訊息樣式——與既有只認 429/5xx 的 `isRetryable` 分開），`callChatJSON`/`streamChatText` 拆成外層 provider 判斷 wrapper ＋ 內層 `*WithProvider` 實作，串流失敗只在「尚未吐出任何內容」時才容錯（避免兩個供應商的輸出被接在一起）；(3) `synthesizeAudio.ts` 的 `synthesizeOnePage` 在主要供應商既有重試預算（`TTS_MAX_ATTEMPTS=10`）耗盡後才容錯；(4) `addPagesFromPrompt.ts` 補上 `setLlmUsageContext`，讓它的多頁任務也有跟主流程/重生 run 一樣的 sticky 範圍（原本沒有）；(5) Settings 頁新增對應下拉選單＋i18n 4 鍵。新增 `llm-provider-failover.test.ts`（`isPermanentProviderError` 7 案例）與 `admin-openai-api-key.test.ts` 新增 2 個次要供應商設定存取／驗證測試。驗證：前後端 `tsc`、`admin-openai-api-key`／`llm-provider-failover`／`synthesize-audio`＋`synthesize-audio-notebook`／`ai-tool-loop`＋`page-animation`＋`quizzes`／`admin-delete-account`／`llmUsage` 共 187 項全綠、前端測試 826/826、前端 `vite build` 通過。已 merge 回 master，並同步合併進 `worktree/demo16` | feat/llm-tts-secondary-provider-failover（已 merge） |
| 2026-07-19 | （使用者延續前兩項要求）新增：沒有設定自己 API Key 的帳號，共用一個伺服器「預設來源」金鑰（其實原本就會靜默 fallback 到 `OPENAI_API_KEY`/`GEMINI_API_KEY` 等全域環境變數，只是完全沒有額度限制），現在為每個帳號加上每週共用美金額度（LLM＋TTS 合併計算），用完等到下週四（UTC）自動重置，設定頁可看剩餘額度；有自行設定 Key 的帳號不受此限制。決策（使用者裁示）：額度單位用美金花費、LLM/TTS 合併成一個額度、額度上限全站統一一個數字（`.env` 設定 `DEFAULT_SOURCE_WEEKLY_QUOTA_USD`，預設 1 美金/週）。實作：(1) `aiSettings.ts` 新增 `accountHasOwnProviderKey`，區分「帳號自己設定金鑰」與「靜默繼承全域預設金鑰」（原本無法分辨）；(2) 新增 `defaultSourceQuota.ts`：`weekStartIso` 以「最近一次週四（UTC）」為額度週期邊界（讀取當下才計算，無背景重置工作，同 `monthly-cost.ts` 的 month-start 手法），新資料表 `account_weekly_usage`（`account_id, week_start` 為主鍵）持久化每週花費；(3) `openai.ts`（`callChatJSON`/`streamChatText`）與 `synthesizeAudio.ts`（`synthesizeOnePage`）在使用共用預設金鑰時呼叫前檢查剩餘額度、成功後記錄實際花費；`DefaultSourceQuotaExceededError` 併入既有 `isPermanentProviderError`，天然與上一項「次要供應商容錯」機制組合——帳號的次要供應商若剛好用自己的金鑰，額度用完仍能透過容錯繼續；(4) 從 `UsageAccumulator` 抽出可重用的純函式 `estimateLlmCostUsd`，新增 TTS 沒有的 `estimateTtsCostUsd`（粗略公開牌價，僅供額度守門用非計費用途）；(5) Settings 頁顯示本週剩餘額度與下次重置日期＋i18n 3 鍵。新增 `default-source-quota.test.ts`（13 案例：週期邊界計算、額度累加/歸零、upsert、錯誤訊息）與 `account-has-own-provider-key.test.ts`（4 案例）。驗證：前後端 `tsc`；新測試 17/17；既有相關測試逐檔重跑（`synthesize-audio`＋`synthesize-audio-notebook` 31/31、`ai-tool-loop`＋`page-animation`＋`quizzes`＋`llm-provider-failover` 133/133、`admin-openai-api-key` 11/11、`admin-cache` 2/2、`admin-delete-account` 4/4、`llmUsage` 8/8）皆無回歸；前端測試 826/826、`vite build` 通過。已 merge 回 master，並同步合併進 `worktree/demo16` | feat/default-source-weekly-quota（已 merge） |
| 2026-07-19 | （使用者回報「第二來源已設定，但還是不能用」）修復：容錯功能只接到 `callChatJSON`/`streamChatText`（文字）與 `synthesizeOnePage`（TTS），完全沒接到「圖片產生」——`renderTextPagesWithLlm.ts`（pipeline 的 `rendering` 步驟，正是 `worktree/demo16` 那份卡住的簡報 `gn8Sh7nHth` 實際失敗的步驟）、`regenerate.ts` 的批次重生圖片、`page-operations.ts` 的單頁重生/局部重繪，這三處都直接呼叫 `getImageClient()` 拿到 client 後自行呼叫 `client.images.generate/edit`，完全繞過前兩項新增的容錯機制，導致使用者設定了次要供應商卻對「圖片產生失敗」這個實際發生的情境完全沒用。修法：(1) `getImageClient()` 改用既有的 sticky-aware `effectiveLlmProvider()`（而非直接讀 `settings.llmProvider`），使圖片呼叫自動跟隨這次 run 已切換的次要供應商，反之亦然；(2) `openai.ts` 新增 `resolveImageProviderFailover(accountId, err)`，沿用同一套 `isPermanentProviderError`/`setStickyLlmProvider` 機制供圖片呼叫端使用；(3) `renderTextPagesWithLlm.ts`／`regenerate.ts` 的每頁重試迴圈在既有重試預算耗盡後，永久性錯誤才嘗試切到次要供應商重試一次（成功後迴圈中後續頁面沿用新 client）；`page-operations.ts` 兩個互動式單張端點沒有自己的重試迴圈，新增共用的 `withImageProviderFailover()` wrapper。驗證：前後端 `tsc`；新增/擴充 `image-client-provider.test.ts`（6 案例，含 sticky-aware provider 切換與 `resolveImageProviderFailover` 判斷邏輯）；既有圖片相關測試逐檔重跑（`image-client-provider`／`image-edit-timeout`／`figure-reference-image-generation`／`pdf-figures`／`page-operations-permission`／`regenerate-image-persists-path`／`timing`／`render-text-pages-figure-injection`／`regenerate-image-missing-base`／`pages-api`）皆無新增回歸（`pages-api` 兩個既有已知失敗與本次改動無關，第二二〇輪已記錄）；容錯／額度相關測試（`llm-provider-failover`／`default-source-quota`／`account-has-own-provider-key`／`synthesize-audio`＋`synthesize-audio-notebook`）全綠。已 merge 回 master，並同步合併進 `worktree/demo16` | fix/image-generation-secondary-provider-failover（已 merge） |
| 2026-07-19 | （使用者實測回報：對 `gn8Sh7nHth` 打 `/retry` 後仍失敗，`error_message` 從 `403 OpenAI cost quota exceeded` 變成 `400 Billing hard limit has been reached.`——代表容錯確實有跑，只是新錯誤沒被判斷為「永久性」）修復 `isPermanentProviderError` 的根因 bug：對 `APIError`，只有 status 429 時才會檢查 `code`/`type` 關鍵字，其餘 status（含這次實際發生的 400）一律直接回傳 `false`、完全不看錯誤訊息內容，導致 OpenAI 用 400 回報帳單硬上限（`Billing hard limit has been reached.`）這類情況被誤判成「非永久性」而不觸發容錯。修法：401/403 仍一律永久；其餘 status 一併檢查 `code`/`type`/訊息文字（既有 `PERMANENT_PROVIDER_ERROR_PATTERN` 已含 `billing`/`quota` 關鍵字）是否命中，不再侷限於 429。此為單一分類函式的 bug，LLM／TTS／圖片三處容錯呼叫端共用同一根因、一次修復全部生效。新增 2 個回歸測試（400 帳單硬上限應判定為永久、不相關的 400 invalid_request 仍應判定為非永久）；順手發現並修正測試本身的既有陷阱——`APIError` 建構子第 3 個 `message` 參數只有在第 2 個 `error` 物件為 falsy 時才會被採用，錯誤訊息必須放在 `error.message` 才會真正進到 `err.message`。驗證：前後端 `tsc`；`llm-provider-failover` 9/9；額度/容錯/圖片相關測試（`default-source-quota`／`account-has-own-provider-key`／`synthesize-audio`＋`synthesize-audio-notebook`／`image-client-provider`／`image-edit-timeout`／`figure-reference-image-generation`／`regenerate-image-persists-path`／`regenerate-image-missing-base`／`render-text-pages-figure-injection`／`page-operations-permission`）逐檔重跑皆無回歸。已 merge 回 master，並同步合併進 `worktree/demo16` | fix/permanent-error-classifier-status-code-gap（已 merge） |
| 2026-07-19 | （使用者實測回報：修好分類器 bug 後對 `gn8Sh7nHth` 再跑一次 `/retry`，`error_message` 仍是一字不差的 `400 Billing hard limit has been reached.`）追查：直接查詢 demo16 執行中 process 與 SQLite（`pipeline_runs`），確認 (a) 該檔案的分類器修法確實已載入執行中的 `tsx watch` server、(b) `run_type='resume'` 的重試路徑與一般 pipeline 共用同一份已修補的 `renderTextPagesWithLlm`、(c) 該帳號 `LLM_PROVIDER=cgu-air`、`SECONDARY_LLM_PROVIDER=openai`，且兩者都各自設有自己的 API Key。由於重試前後 `error_message` 文字完全相同，合理推斷容錯**其實已經真的觸發並重試了次要供應商，但次要供應商也失敗**（例如 CGU Air 閘道本身即為 OpenAI 的代理、或使用者自己的 OpenAI 金鑰也恰好撞到帳單上限）——只是舊版程式碼會直接把「兩次嘗試中最後一次」的原始錯誤字串原封不動寫回 `error_message`，使用者完全看不出容錯是否真的執行過，才會誤以為「設定了次要來源但沒用」。修法（非解決底層帳務問題本身，而是讓系統對「容錯已重試但仍失敗」保持透明）：新增 `openai.ts` 的 `describeFailoverExhausted(primaryProvider, primaryErr, secondaryProvider, secondaryErr)`，組成同時點名兩個供應商、保留兩次原始錯誤訊息的說明文字；接到 `callChatJSON`／`streamChatText`／`synthesizeOnePage`（TTS）以及三處圖片產生容錯點（`renderTextPagesWithLlm.ts`／`regenerate.ts`／`page-operations.ts` 的 `withImageProviderFailover`）——這些都是「次要供應商也失敗」時原本直接把第二次錯誤原樣往外丟（或原樣寫回 skipped result）的位置。順手清掉 `openai.ts` 一個先前重構留下的未使用匯入（`hasDefaultSourceQuotaRemaining`）。新增 `describeFailoverExhausted` 回歸測試（同時包含兩個供應商名稱、兩則原始錯誤訊息皆完整保留）。驗證：前後端 `tsc`；`llm-provider-failover` 10/10；額度/容錯/圖片相關測試（`default-source-quota`／`account-has-own-provider-key`／`synthesize-audio`＋`synthesize-audio-notebook`／`image-client-provider`／`image-edit-timeout`／`figure-reference-image-generation`／`regenerate-image-persists-path`／`regenerate-image-missing-base`／`render-text-pages-figure-injection`／`page-operations-permission`）逐檔重跑皆無回歸。**尚待使用者確認的後續**：這次 `gn8Sh7nHth` 重跑後若新的 `error_message` 顯示「主要（cgu-air）與次要（openai）皆失敗」，代表兩個供應商背後可能共用同一個實際撞到帳單上限的帳號（例如 CGU Air 閘道本身代理到使用者自己的 OpenAI 帳號），屬於外部帳務問題而非本系統程式邏輯可解，需使用者自行至供應商後台確認額度／改選真正獨立的第三方（如 Gemini）作為次要來源。已 merge 回 master，並同步合併進 `worktree/demo16` | fix/transparent-failover-exhausted-error-message（已 merge） |
| 2026-07-19 | （使用者回報）修復：測驗作答畫面選項文字過長時不會換行，會溢出容器。根因：`QuizBuilderPage.tsx` 學生作答畫面的選項 `<label>` 是 `flex items-center` 排版（checkbox＋文字＋可選的「正確答案」徽章），文字 `<span>` 沒有設定 `min-w-0`——flex item 預設 `min-width: auto`，導致長文字無法在 flex row 內縮小換行，只能溢出容器，而非換到下一行。修法：文字 `<span>` 加上 `min-w-0 flex-1 break-words`（讓它可以縮小並換行、同時佔滿可用寬度），checkbox 與徽章加 `shrink-0` 避免被擠壓，`label` 由 `items-center` 改成 `items-start`（文字換成多行後，checkbox 對齊第一行而非整段置中，是常見的核取方塊多行標籤模式）。與現有 `PollResultsDialog.tsx:143` 投票選項換行的寫法一致。順手盤點發現同檔案另外 3 處選項顯示（歷史作答紀錄、題目複習列表）用的是純 `<li>` 區塊元素、本來就會正常換行，不受影響；另外也發現「投票」功能（非本次回報的「測驗」）有 3 處選項顯示誤用 Tailwind `truncate`（`PlayPageFullscreen.tsx:428`、`PlayPageSidebar.tsx:1496`、`RemoteControllerPage.tsx:468`）會把長選項文字裁成一行加刪節號，屬同類但範疇外的既有問題，記錄於此、未在本輪修改，待使用者確認是否要一併處理。驗證：前端 `tsc`、前端測試 826/826、`vite build` 通過（此為純 CSS/flexbox 排版修正，套用已在本專案驗證過的既有模式；受限於環境未能實機開瀏覽器輸入超長選項文字目視驗證換行效果）。已 merge 回 master | fix/quiz-taking-long-option-wrap（已 merge） |
| 2026-07-20 | （使用者回報：問答頁的 inpaint「修改圖片」按下後顯示 `Failed to inpaint image`，功能不能用了）追查：後端 `page-operations.ts` 的 `inpaint-image` 與 `regenerate-image` 兩個互動端點，`catch` 一律回傳固定的通用訊息（`Failed to inpaint image`／`Failed to regenerate image`），前端 `useChatAndImageEdit.ts` 直接把 `ApiError.message` 顯示在畫面上（正是截圖那行紅字）。實際重現（用帳號 `settings.env` 內真實金鑰＋真實投影片圖，各以「含 mask 陣列」「單圖＋mask」「無 mask」三種變體直打 `images.edit`）確認：三種變體全部回傳同一個 `403 insufficient_openai_quota`（`OpenAI cost quota exceeded`，CGU 閘道代理 OpenAI 的額度已用盡）——代表 inpaint 的 mask 程式碼路徑本身沒有 bug，真正原因是供應商額度用盡，卻被通用訊息掩蓋，使用者無從得知。此為前幾項 `fix/transparent-failover-exhausted-error-message` 等「讓容錯錯誤透明化」工作在**互動式單頁圖片端點的 HTTP 500 回應**上尚未覆蓋的缺口。修法：新增 `describeImageEditFailure(err)`，把常見且可行動的供應商失敗（額度/帳單用盡、金鑰無效或未設定、403 拒絕存取、逾時、空結果）對應成精簡的繁中原因，於兩個 `catch` 使用（無法分類者仍回退原通用訊息）；刻意不回傳供應商原始訊息（OpenAI 的 401 body 會夾帶金鑰前綴 `sk-…`、閘道錯誤可能洩漏內部 base URL）。驗證：後端 `tsc` 乾淨；新增純單元測試 `image-edit-error-message.test.ts` 7 案例（含 403 額度、429 帳單上限、401 金鑰且斷言不外洩 `sk-` 前綴、非額度 403、逾時、空結果、未知錯誤回退 null）全綠。註：`buildApp()` 型的注入測試在本機環境會因未關閉 handle 而卡住逾時（既有同型測試亦然、非本次改動所致），故改以不經 `buildApp` 的純函式單元測試驗證分類邏輯。已 merge 回 master | fix/image-edit-surface-provider-error（已 merge） |
| 2026-07-20 | （使用者接續回報：把 OpenRouter 設為 LLM 後，inpaint 產圖也不能用）根因：`openai.ts` 的 `getImageClient` 把圖片產生（pipeline 生圖、regenerate、inpaint）路由到帳號所選的同一個 LLM 供應商，但只把 **Gemini** 特別處理成 fallback 到 OpenAI，**OpenRouter 沒有**——於是它拿 OpenRouter 的 client＋base URL（`https://openrouter.ai/api/v1`）去打 `client.images.edit()`／`images.generate()`。但 OpenRouter 是純 chat-completions 閘道，**根本沒有 `/v1/images/generations`／`/v1/images/edits` 端點**（其圖片輸出模型是走 chat 的 `modalities`，且完全沒有 mask-based 的 edit 端點），所以每一次圖片呼叫都打到不存在的端點而失敗——選 OpenRouter 當 LLM 時，簡報生圖、regenerate、inpaint 全部壞掉。修法：比照 Gemini，把「真正實作 OpenAI Images API 的供應商」明列為 `openai`／`cgu-air`，其餘（gemini、openrouter）的圖片呼叫一律路由到 OpenAI（用帳號的 OpenAI／閘道金鑰＋base URL）。對於 `openai` 供應商指向具備圖片能力之閘道的部署（例如 CGU 閘道），inpaint 即恢復正常；若帳號沒有任何具圖片能力的金鑰，則由上一項 `describeImageEditFailure` 呈現清楚原因（而非令人困惑的 404）。驗證：後端 `tsc` 乾淨；`image-client-provider.test.ts` 新增案例（OpenRouter 帳號即使設了 OpenRouter 圖片模型，仍解析為 OpenAI 供應商＋OpenAI 圖片模型）＋既有 6 案例共 7/7 全綠。註：本機無任何 OpenRouter 金鑰，故此修法未對真實 OpenRouter 端點實測，僅依 OpenRouter API 無 images 端點之事實與程式碼路徑推斷。已 merge 回 master，並同步合併進 `worktree/demo16` | fix/openrouter-image-generation-fallback（已 merge） |
| 2026-07-21 | （使用者回報：demo16 的簡報 `gn8Sh7nHth` 第六頁 TTS 失敗，要查原因）查 demo16 的 `data/app.db`：第六頁 `error_message` 為 `Gemini TTS failed: HTTP 500 INTERNAL`（Google 端暫時性錯誤），其餘 32 頁全部成功；`page_artifact_timings` 顯示該頁 audio `attempt=1`、`duration_ms=0`、started==ended——**完全沒有重試就立即失敗**。根因（實質 bug）：`synthesizeAudio.ts` 的 `isRetryableTtsError` 只在錯誤帶**數值 `.status`** 欄位時，才把 408/429/5xx 判為可重試（OpenAI SDK 的 `APIError` 有此欄位）；但 `gemini.ts` 對所有 non-OK 回應都丟**純 `Error`**、HTTP 狀態只寫在訊息字串（`HTTP 500 - ...`），沒有數值 `.status`，於是這個 500 被誤判為不可重試，`synthesizeOnePage` 的 10 次重試迴圈在第一次就放棄。加上該帳號（`111891044144240617135`）`SECONDARY_TTS_PROVIDER` 為空、無跨供應商容錯可接手，導致一個正常重試幾乎必過的暫時性 500 變成永久性單頁失敗（OpenAI 路徑因錯誤來自 SDK、有 `.status`，故不受影響——此為 Gemini 專屬漏接）。修法（較佳方案）：`gemini.ts` 新增 `geminiHttpError(status, message)` helper，於三處 non-OK 回應（`callGeminiJson`／`callGeminiTextStream`／`synthesizeGeminiSpeech`）丟錯時以 `Object.assign(new Error(message), { status })` 附上數值 `.status`（比照 OpenAI SDK 的 `APIError.status`）；狀態仍保留在訊息字串中，故既有人類可讀文字與 `openai.ts` 的 `isPermanentProviderError` 訊息比對邏輯不變。如此 Gemini 的暫時性 5xx 即與 OpenAI 一樣會被重試。驗證：後端 `tsc` 乾淨；`gemini-tts-diagnostics.test.ts` 新增「500 回應丟出的錯誤 `.status===500`」、`synthesize-audio.test.ts` 新增回歸（純訊息 500 不可重試、附上 `.status` 後可重試）；兩檔共 39/39 全綠。備註：既有已失敗的第六頁需重新產生音訊才會補上（此修法讓「未來」的暫時性 500 自動重試，不會回溯自動修復舊的 failed 頁）。已 merge 回 master，並同步合併進 `worktree/demo16` | fix/gemini-tts-retryable-status（已 merge） |
| 2026-07-25 | （使用者要求）修改 MCP server 的設定檔，改由 GitHub 取得程式碼執行，而非固定本機目錄。盤點發現 `backend/src/mcp-server.ts` 完全沒有外部套件依賴（只用 `node:fs`／`node:readline`／全域 `fetch`），不需要 makeslide 這個 monorepo 其餘依賴（含 `better-sqlite3`／`canvas`／`sharp` 等需要原生編譯的套件），適合直接從 GitHub 抓最新版執行。詢問使用者確認兩個關鍵決策：(1) 版本來源——固定 `master` 分支最新版；(2) 快取策略——每次啟動都重新下載、不快取。修改 `docs/mcp-guide.md`「步驟二：設定 MCP client」與 `mcp-server.ts` 檔頭註解的範例設定，改以 `sh -c 'curl -fsSL https://raw.githubusercontent.com/wycc/makeslide/master/backend/src/mcp-server.ts -o /tmp/... && exec npx -y tsx /tmp/...'` 作為建議的主要做法（本機固定目錄的兩種舊做法保留為「已 clone 本機開發用」的次要選項，離線可用、啟動更快）；新增對應疑難排解條目。已實機驗證整條路徑：`curl` 從 GitHub raw content 成功抓到檔案、`npx tsx` 能正確執行抓到的檔案（無崩潰、無語法錯誤）。此為純文件與範例設定變更，`mcp-server.ts` 本體程式邏輯未變。驗證：後端 `tsc` 乾淨。已 merge 回 master，並同步合併進 `worktree/demo16` | docs/mcp-server-fetch-from-github（已 merge） |
| 2026-08-03 | （使用者要求）規畫並實作「課後輔導測試」：針對簡報主題出四選一選擇題，答對升一級、答錯降一級（L1 記憶–L5 綜合評鑑，L2 起步），每 10 題給一次難度評估；入口放在播放頁側欄的「課堂互動」分頁。刻意不共用既有 `quiz_sets`／`quiz_attempts`（那是老師出好一整份、一次交卷；這裡是作答中逐題產生且要記住跑動難度），新增 `tutor_quiz_sessions`／`_questions`／`_assessments` 三張表。難度階梯、能力估計與提示詞組裝抽成純函式；判分在後端做且未作答前不外洩正解；權限用 `canReadPdf` 讓唯讀學生也能練習；session 綁 `client_id`／`sub` 以免猜 id 翻別人的紀錄；評估的數據由純函式算，AI 只寫評語，故 LLM 失敗仍記錄進度。分支上另修一個自己發現的缺陷：出題內容原本填滿 12k 就停，30 頁以上的簡報後半永遠出不到題，改為依頁數均分預算。前端新增入口卡與作答視窗，答錯可加入既有複習清單／跳到依據頁／轉問 AI 導師，i18n 50 鍵。驗證：前後端 `tsc`＋`vite build`、後端新增 18＋14 組測試、前端新增 8 組、後端完整套件 1581 項 1578 通過（2 個失敗在 master 同樣失敗）、前端 843/843 | feat/adaptive-tutor-quiz（已 merge 回 master 與 worktree/demo16） |
| 2026-08-03 | （使用者要求）課後輔導測試的主題改成用選的：第一次開啟練習時由 AI 從整份逐字稿抽出主題清單並存進新表 `tutor_quiz_topics`，之後直接回快取（每份簡報只花一次 AI 呼叫），`?refresh=1` 可在簡報改寫後重新分析並覆寫。新表刻意獨立於 `tutor_quiz_sessions` 的 `tableExists` 區塊做 migration——寫在裡面的話已跑過前一版的資料庫（含 dev 與 demo16）永遠拿不到這張表。主題清單定位為方便而非關卡：抽取失敗回空清單＋200，使用者仍可自行輸入；產生用的 zod schema 刻意寬鬆（空字串／重複／過長都放行），整理交給純函式 `normalizeTopics`，否則模型多回一個空字串就會讓整份清單抽取失敗。前端開始畫面改為主題 chips＋「整份簡報」＋「重新分析」，自行輸入保留為次要路徑；「重新開始」改為回到主題選擇而非沿用舊主題。驗證：前後端 `tsc`＋`vite build`、新增 5 組純函式與 4 組路由測試、後端完整套件 1590 項 1587 通過（2 個失敗在 master 同樣失敗）、前端 843/843 | feat/tutor-quiz-topic-list（已 merge 回 master 與 worktree/demo16） |
| 2026-08-03 | （使用者要求）課後輔導測試的主題改為可複選：`tutor_quiz_sessions` 新增 `topics_json`，migration 把既有 `topic` 搬進去當單元素（不搬的話升級當下進行中的練習會突然變成「整份簡報」），讀取時空陣列則退回舊欄位。提示詞抽出 `formatTopicFocus`——單一主題維持原措辭，多主題要明講「在主題之間輪流」與「可跨主題整合」，否則模型每題都黏在第一個主題上。建立 session 改收 `topics: string[]` 並沿用 `normalizeTopics`（使用者可自行輸入，送進來的不只選單裡那些）。前端 chips 改切換選取、「整份簡報」清空選取、自行輸入的主題按 Enter／「加入」成為一個 chip 並顯示已選數量；選取邏輯抽成純函式 `toggleTopic`／`isTopicSelected`，含比對前先 trim（否則清單點一次、自己再打一次同樣的字會變成兩項）。驗證：前後端 `tsc`＋`vite build`、新增 3 組純函式＋3 組路由＋4 組前端測試、後端完整套件 1595 項 1591 通過（2 個 master 既有失敗、1 個 ENOTEMPTY flaky 單獨重跑通過）、前端 847/847 | feat/tutor-quiz-multi-topic（已 merge 回 master 與 worktree/demo16） |
| 2026-08-03 | （使用者回報：測驗答案太多是 A）語言模型寫選擇題時正解落在第一個選項的機率遠高於隨機，且叫模型「隨機排列」並不可靠，故改為存檔前自己重排。新增共用純函式 `shuffleChoices`／`shuffleSingleChoice`（Fisher-Yates，正解索引映射到新位置、支援複選、亂數可注入以便測試；索引超界或選項不足兩個則原樣回傳，免得把壞題目變成對不起來的題目）。套用於課後輔導測試出題、單題草稿端點、AI 產生整份測驗；刻意不套用於儲存與 AI 改題路徑（老師只改措辭時選項跳動會難以比對）。過程中釘住一個會讓使用者選對卻被判錯的陷阱：出題 API 回傳的 options 必須是重排後的順序，否則與資料庫存的正解索引對不起來。既有 tutor-quiz 測試原本寫死「正解是索引 0」，改為用選項內容定位。驗證：後端 `tsc`、新增 7 組純函式＋2 組路由測試、後端完整套件 1604 項 1600 通過（2 個 master 既有失敗、1 個已知 figure-reference flaky 隔離 3/3 通過）、前端 847/847 | fix/quiz-answer-position-bias（已 merge 回 master 與 worktree/demo16） |
| 2026-08-03 | （使用者要求）課後輔導測試的主題依歷次分數上色。關鍵是先解決歸因：一輪練習可同時選多個主題，session 層級的主題清單說不出某題屬於哪個主題，故新增 `tutor_quiz_questions.topic`，出題時請模型從「可選主題」原文照抄一個，後端以 `resolveQuestionTopic` 對回認得的主題、對不上就不歸因（避免模型自創主題變成對不上 chips 的雜訊）。未選主題（整份簡報）時可選主題退回整份的主題清單，那種練習一樣累積得到成績。`GET /tutor-quiz/topics` 改回傳每主題的 `{topic, answered, correct}` 並以 client_id／sub 限定為本人成績。掌握程度分 untested／weak／fair／strong（<50%／<80%／其餘）——「沒練過」與「練過但全錯」刻意分開，否則使用者會以為自己考過而且考砸了。前端 chip 顯示正確率並依掌握程度著色（綠／黃／紅），未選取時連邊框一起變色。驗證：前後端 `tsc`＋`vite build`、新增 3 組路由＋3 組純函式＋4 組前端測試、後端完整套件 1610 項 1607 通過（2 個 master 既有失敗）、前端 851/851 | feat/tutor-quiz-topic-scores（已 merge 回 master 與 worktree/demo16） |
| 2026-08-03 | （使用者要求，截圖）在「要現在設定 API key 嗎？」對話框加上語言切換鈕。這個對話框常是新使用者看到的第一個畫面，而原本換語言只能去設定頁、設定頁本身也是當前語言，故把切換鈕放在對話框標題列右側。按鈕顯示「要切過去的那個語言」且用該語言自己的寫法（English／中文）並刻意不翻譯——看不懂目前介面語言的人正是靠這個標籤找到出口。新增純函式 `otherUiLanguage`／`UI_LANGUAGE_LABELS`；只切 UI 語言，`contentLanguage` 原樣帶過（換介面不代表要改簡報生成語言），切換後由既有的 `makeslide:language-settings-changed` 事件即時重繪。驗證：前端 `tsc`＋`vite build`、新增 2 組純函式測試、前端 853/853；後端未改動 | feat/api-key-dialog-language-toggle（已 merge 回 master 與 worktree/demo16） |
| 2026-08-03 | （使用者要求）重新檢討整個程式，規畫 2.0 重點改善方向並寫成文件 → 新增 [docs/V2_PLAN.md](docs/V2_PLAN.md)（並掛進 README 文件導覽）。先確認健康面：前後端 `tsc` 全綠、全庫僅 7 處 `any`、2463 項測試數十秒跑完、難邏輯抽純函式單測的習慣一致——問題不在程式碼品質，而在規模累積的結構性風險，故 2.0 主軸定為「讓它撐得住一堂真實的課」而非再加功能。實測列出 12 項風險，最關鍵者：0 個 ErrorBoundary（上課中一個 render 例外即整頁白畫面）；`PlayPage.tsx` 3014 行僅 2 處響應式 class，而產品是發 QR code 讓學生用手機加入；主 chunk 1.68 MB 且 2420×2 個 i18n 鍵全部內嵌；`PlayPageContext` 419 個欄位；Dockerfile runtime 跑 `npx tsx` 原始碼而 build 產出的 `dist/` 被複製卻沒用、外層 `while true` 當 supervisor 無 healthcheck／graceful shutdown；CI 只有 release，push／PR 不跑任何測試；完整套件 5 項失敗但隔離全過（測試間全域狀態污染）；20 處輪詢無 SSE；`storage/` 5.6 GB 無保留策略。排序為「先保住上課不中斷 → 再降低改動風險 → 最後才擴充」，並把 CI 列為第一個要做的（唯一會讓後面每項都變便宜的工作）；同時明確寫出不做的事（不換框架／不追覆蓋率／不做微服務／不重寫播放頁）以免 2.0 變成吃光成本的大重寫；附錄記錄每個數字的量測指令與時間供後續複查。驗證：純文件變更未動程式碼，撰寫中實跑 typecheck（全綠）、後端 1604/1610、前端 853/853 | docs/v2-plan（已 merge） |
| 2026-08-05 | （使用者要求）產生 2.0 規劃文件的英文版 → 新增 [docs/V2_PLAN.en.md](docs/V2_PLAN.en.md)。以英文重寫而非逐句直譯：論點、六個優先方向的排序、分期表與每一個實測數字（38,484／58,061 行、225 路由、1.68 MB 主 chunk、3014 行／173 hooks、419 欄位、0 個 ErrorBoundary、2 處響應式 class、1610/1604 測試、5.6 GB storage…）原樣保留，但兩邊各自讀起來都像母語寫的。兩份文件互相連結（中文版加 English version、英文版加中文版），README 文件導覽同時指向兩版。驗證：抽出兩檔的全部數字清單逐一比對，無出入；純文件變更未動程式碼 | docs/v2-plan-english（已 merge） |
| 2026-08-05 | （使用者要求）規畫 Playwright 介面測試並實測所有功能 → [docs/e2e-testing-plan.md](docs/e2e-testing-plan.md) ＋ [e2e/](e2e/)。目標不是「有 E2E」而是**失敗時 LLM 只靠產出檔案就能診斷**：每個測試產出 `timeline.md`，把前端動作、console、`/api` 往返與後端 log 依同一個時鐘併成一條敘事，讓前端症狀與後端原因並排。三個先決障礙：(1) AI 呼叫——`OPENAI_BASE_URL` 可覆寫，故起 OpenAI 相容假伺服器接管 chat／images／audio／embeddings，回應刻意做到真實（ffmpeg 解得開的音檔、真 PNG），chat 回單一 superset 物件而非逐路徑 mock（zod 非 strict 會忽略未知鍵，一份回應同時滿足多個 schema）；最初用關鍵字路由在輔導測試提示詞上猜錯，症狀是後端重試後回 500、看起來像產品壞了。(2) 自動登入（使用者追加要求）——session cookie 是 `base64url(JSON).HMAC(AUTH_SESSION_SECRET)`，harness 用測試專屬金鑰自簽；這不是繞過驗證，後端無從區分它與真實登入，故 owner_sub／每帳號設定隔離／權限判定全部照常運作，換 sub 即得老師／學生／路人三種身分。(3) 選擇器——全庫 0 個 data-testid 且介面雙語，故鎖定 zh-TW＋優先 getByRole，並附探索用 spec 盤點頁面元素與 API 實際形狀。順手修掉隔離漏洞：E2E 原本會寫進真實 `accounts/` 並從 .env 拿到開發者真實 Gemini key，新增 `ACCOUNTS_DIR` 設定（預設維持原路徑）並覆寫所有外部憑證，補 3 組後端測試。另記兩件事：探索時誤把 `/play/:id` 的 404 判成產品 bug 並改了 server.ts，實際上前端是 HashRouter、分享連結為 `/#/play/:id`，hash 不會送到伺服器——已還原並把 `appUrl()` 包成函式；以及 @mobile 的「不需要橫向捲動」竟然通過，與 V2_PLAN 依「PlayPage 僅 2 處響應式 class」的預期相反，該節論據需修正。驗證：前後端 tsc 全綠、後端 1607/1610（2 個既有 flaky）、E2E 35/35 約 20 秒 | feat/e2e-playwright-harness（已 merge） |
| 2026-08-05 | （使用者要求）用新架構檢視首頁清單上方的按鍵區並規畫現代化功能表 → [docs/home-toolbar-redesign.md](docs/home-toolbar-redesign.md)。先用上一輪的 E2E harness 新增 `_shots.spec.ts` 截圖（桌機／選取狀態／手機）而非讀程式碼推測——版面問題只有真的畫出來才看得見。抓到的硬證據：1440px 下「登出」「設定」「匯入 ZIP」「匯出全部 ZIP」四顆都折成兩行、「YouTube 匯入」被擠到第二列；手機上「上傳 PDF」壓成三行、「YouTube 匯入」文字溢出按鈕邊界；五種按鈕樣式並存等於沒有視覺層級；「匯出全部 ZIP」與「上傳 PDF」同級；兩個搜尋入口；批次操作 chips 落在篩選卡片底部離目標很遠。提案為三層：App bar（品牌＋搜尋＋帳號選單，設定／匯入 ZIP／匯出全部 ZIP／登出收進去）、Page toolbar（一顆「＋建立」split button，四種建立來源是一個決定的四個選項而非四個決定，加上類別／我的最愛／標題篩選／排序／視圖／溢位選單）、Contextual bar（選取時整條取代 toolbar）。原則：主要動作只有一個、罕用與破壞性依「誤觸代價」收進選單、選取是一種模式。切成 4 批可獨立 merge（B1 Menu 元件含無障礙 → B2 帳號選單即解決折行 → B3 建立 split button → B4 toolbar＋contextual bar），驗收條件全部寫成 harness 量得到的形式。順帶修正 V2_PLAN 一項推論：@mobile 橫向捲動測試是通過的，行動版問題不是版面溢出而是按鈕內部文字被壓垮，P0-2 論據需據此修正。驗證：純規劃文件＋一支預設 skip 的截圖 spec，未改動產品程式碼 | docs/home-toolbar-redesign（已 merge） |
| 2026-08-05 | （使用者要求）實作首頁功能表改造的 B1＋B2。B1：新增可重用的 [Menu](frontend/src/components/Menu.tsx)——全庫原本沒有選單元件，這正是每個「一堆按鈕」的地方都只能平鋪、而首頁那一列一路長到折行的原因；鍵盤巡覽抽成純函式 [menuNavigation.ts](frontend/src/components/menuNavigation.ts)（15 組測試），無障礙一開始就做進去（role="menu"／aria-expanded／方向鍵／Esc 還焦點），不留給之後補（全庫 320 檔只有 174 個 aria-*）。抽純函式立刻有回報：測試抓到 ArrowUp 在尚未選定任何項目（index -1）時會落到倒數第二項而非最後一項（`(-1-1+3)%3 = 1`），這種 off-by-one 在畫面上只是「跳錯一格」，肉眼幾乎不可能發現。B2：設定／匯入 ZIP／匯出全部 ZIP／登出收進 👤▾，實測頂部列從兩列變一列（header 約 120px → 70px）、原本折行的四顆全部單行，手機上「上傳 PDF」從三行變一行、「YouTube 匯入」文字不再溢出邊界；登出項目現在直接顯示是哪個帳號（原本只在按鈕 title 裡）。E2E 守門有先驗證過會紅：改造前跑會失敗並指名那四顆（登出 58px > 38px…），且刻意等 `header button` 而非新按鈕——綁在特定按鈕上的話，改版後會因「找不到元素」而紅，看起來像抓到問題其實沒量到折行；另補手機版「按鈕文字不溢出邊界」（與「頁面有無橫向捲動」是兩回事，後者當時是通過的）。尚未做：建立入口在手機仍佔兩列（B3 split button）、toolbar＋contextual bar（B4）。驗證：前後端 tsc 全綠、前端 867/867、後端 1608/1613（失敗為既有 flaky）、E2E 36 通過（新增 5 條） | feat/home-account-menu（已 merge） |
| 2026-08-05 | （使用者要求）完成首頁功能表改造的 B3＋B4。B3：建立入口收斂成一顆 split button——上傳 PDF 維持一鍵可達（primary），貼上 TXT／空白簡報／YouTube 匯入收進下拉；理由是它們從來就不是四個決定，而是「要用什麼素材建立簡報」的四個答案，平鋪的代價是手機多佔一列、且 YouTube 匯入用了整頁唯一的淺綠色看起來像另一種東西；順帶把 PDF 模式選擇器移出 split button 容器（原本夾在主按鈕與 ▾ 之間會把它拆開）。B4：篩選區三個直式 label+select 壓成單列（label 保留為 sr-only），手機上從獨佔近一屏縮到兩列、第一張卡片進入首屏；批次操作抽成 [HomeSelectionBar](frontend/src/components/HomeSelectionBar.tsx)，sticky 貼在清單上緣且只在有選取時出現——原本掛在篩選卡片底部，也就是離被選取卡片最遠的位置（往下捲勾選、往上捲找操作、再捲回去確認），並帶 role="toolbar"／aria-label／aria-live 讓輔助技術知道進入選取模式，刪除放最後並用警示色。i18n 新增 6 鍵。一條既有 E2E 如預期地紅了（「從首頁建立空白簡報」原本點頂部列按鈕，該按鈕現在在下拉裡）——這是刻意的改變，已由新測試取代，規劃裡「改版後若紅了值得檢查而不是直接改測試」在此派上用場；另一次修正也是真的：`getByRole('button', {name:'刪除'})` 抓到 4 個（卡片上也有），改為在 toolbar 範圍內找。新增 4 條驗收測試（次要來源不再平鋪、從下拉能建空白簡報、primary 樣式只有 1 個、選取列出現與消失）。驗證：前後端 tsc 全綠、前端 867/867、後端 1609/1613（3 個既有 flaky）、E2E 39 通過。至此 B1–B4 全部完成 | feat/home-toolbar-b3-b4（已 merge） |
| 2026-08-05 | （使用者三項要求）(1) 上傳 PDF 的展開內容改為對話框 [UploadPdfDialog.tsx](frontend/src/components/UploadPdfDialog.tsx)：原本是按鈕下方的一小條，順序是反的——點「簡報逐頁處理」會立刻開檔案選擇器，所以主持模式必須在點之前就先設好，而它就擺在旁邊看起來像之後才要決定的東西；改成兩項都先選、最後才挑檔案，且對話框終於有空間解釋兩種匯入模式的差別（原本是兩顆光禿禿的按鈕，而它們決定的是 pipeline 要不要重新分頁）；沿用既有 useOverlayDismiss（Esc／點背景關閉），i18n 新增 7 鍵。(2) 主按鈕文字改為「上傳」並把 PDF 也列進選單：行為不變（仍是預設動作），但選單顯示完整四種來源，不必讓使用者自己推論預設那個算不算一種，i18n 新增 2 鍵。(3) 統計改為 `summarizeHomeStats(filteredItems)`：篩到只剩一份卻仍顯示「共 108 份簡報 · 956 頁」對當下畫面沒有意義、還會讓人以為篩選沒生效；順帶拿掉統計列的「共 N 份簡報」，因為它與上一行「顯示 X / Y 份簡報」講的是同一個數字。一條測試的教訓：統計測試第一版寫死總頁數，單獨跑過、完整套件失敗（同 worker 的前面測試在該帳號留下簡報），改為斷言連動關係本身（記下當下值 → 篩選後為那一份的頁數 → 清掉後回到原值）。驗證：前後端 tsc 全綠、前端 867/867、後端 1609/1613（3 個既有 flaky）、E2E 41 通過（新增 2 條） | feat/upload-pdf-dialog（已 merge） |
| 2026-08-05 | （使用者要求）(1) 上傳的兩個按鍵合併為單一下拉選單：四種來源全都進選單後，主按鈕的「預設動作」就只是選單第一項的複製品——兩個按鍵、兩種點擊結果卻通往同一組選擇；合併後「要建立簡報」與「用什麼素材建立」變成先後兩步，而不是要先看懂那兩半的差別。順帶讓 `Menu` 支援 `disabled`（上傳中應整顆打不開，而非打開後每項都是灰的）。(2) 使用者回報「對話框位置不對、要往下移」，但根因不是位置而是 **`position: fixed` 的定位基準被祖先偷換**：首頁 header 有 `backdrop-blur`，`backdrop-filter` 會建立 containing block，於是 `fixed inset-0` 相對於那個只有約 70px 高的 header——遮罩只蓋住頂端一條、對話框也被裁成一條（截圖佐證：背景的「首次流程導引」完全沒被暗化）。改用 `createPortal` 掛到 `document.body` 才真正脫離該祖先；只把它往下移只會讓被裁掉的位置換個地方。順帶把遮罩改為 `items-start`＋可捲動，處理內容比視窗高的情況（置中時溢出部分會往上下平均跑而把標題推出視窗，外層不能捲就救不回來），以 1280×600 矮視窗截圖驗證。驗證：前後端 tsc 全綠、前端 867/867、後端 1609/1613（3 個既有 flaky）、E2E 42 通過（新增 1 條：矮視窗下對話框上緣不得為負、標題須在視野內） | feat/upload-menu-merge（已 merge） |
| 2026-08-05 | （使用者回報 bug）下拉選單被下方篩選列的輸入框蓋住。根因與上一輪的對話框同一家族：header 的 `backdrop-blur` 建立 stacking context，面板的 z-50 只在 header 內部排名，文件中稍後繪製的內容一律蓋上去——調大數字沒有用。面板改用 `createPortal` 掛到 `document.body`；portal 後不能再用 absolute 相對觸發按鈕排版，故新增純函式 [menuPosition.ts](frontend/src/components/menuPosition.ts)（9 組測試）：預設開在下方、空間不足往上翻、水平夾回視窗內（靠右對齊的選單在版面右緣很容易算出超出視窗的 left），且夾的順序不能反（先上界再下界，否則面板比視窗寬時得到負的 left）。搬離原 DOM 位置後壞掉的兩件事：(1) 點外面關閉用 `containerRef.contains` 判斷，而面板已不是其子孫，點選單項目會先被當成點外面而關掉；(2) 焦點在面板量測完成前就移動，那時仍是 visibility:hidden 聚焦不了，鍵盤開啟時第一項拿不到焦點。守門測試的誠實記錄：命中測試在 1440／900／620px 都無法重現原本的遮蔽（幾何重疊與否隨視窗寬度而變），故改為同時斷言面板的 parentElement 是 document.body，直接釘住修法本身；已驗證還原改動後該條會紅。另依要求把 worktree/demo16 同步到 master（落後 27 個 commit，無衝突）——該 worktree 有未提交的本地修改（start.sh 開頭加 cd 到自己的目錄），先確認 master 這 27 個 commit 都沒動過 start.sh 才合併，合併後修改仍在，並於 demo16 實跑 tsc（綠）與前端測試 876/876。驗證：前後端 tsc 全綠、前端 876/876、E2E 43 通過 | fix/menu-z-index（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者要求）設定頁的 MCP JSON 設定範本改成指向 GitHub 的 source，並新增「顯示目前 token」按鍵（只顯示、不重新產生）。範本原本仍是舊的 `npx --prefix /path/to/makeslide/backend tsx src/mcp-server.ts`，與 2026-07-25 已改用 GitHub raw 的 [docs/mcp-guide.md](docs/mcp-guide.md) 脫節；改為 `sh -c 'curl -fsSL .../backend/src/mcp-server.ts -o /tmp/makeslide-mcp-server.ts && exec npx -y tsx ...'` 並帶 `alwaysAllow: ["list_presentations"]`，路徑常數抽到元件外，`settings.mcpConfigPathPlaceholder` 這個已無用的 i18n 鍵一併移除。顯示按鍵走新增的 `GET /api/system/mcp-auth-token`：只回自己帳號既有的 token 明文、不做輪替（登入者本來就能產生等效憑證，看自己的 token 不擴大權限，卻能免掉「忘了複製就得重產、順手作廢既有 MCP client」）；`/api/system/ai-settings` 維持只吐布林值不吐明文。UI 依明文來源切換提示文案（新產生：舊的已失效／顯示既有：本次沒有重新產生），提示文案同步改寫。**未照使用者貼的範例加入 `NODE_TLS_REJECT_UNAUTHORIZED: "0"`**——那會對整個 MCP client process 關閉 TLS 憑證驗證，只有自簽憑證的部署才需要，不適合當所有人的預設範本，需要的人自行加一行即可。驗證：前後端 `tsc` 全綠、後端 mcp-token-auth 8/8（新增 1 組：連讀兩次拿到同一個 token 且儲存值不變、他人帳號回 null）、前端 854/854、`vite build` 通過 | feat/mcp-token-github-config-and-reveal（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者要求）LLM／TTS 供應商對應的 API key 沒設定時，直接停用相對應的功能。原本「沒有 key」只在打到供應商那一刻才浮現：上傳完、填完提示詞才進 pipeline，最後留下一份 failed 的簡報，而畫面上每顆 AI 按鈕看起來都好好的。新增 [providerAvailability.ts](backend/src/services/providerAvailability.ts) 作為「哪個 provider 用哪把 key」「這類功能現在能不能用」的單一判斷來源（原本這張對照表散在 openai.ts、admin.ts 的 openai-key-status、gemini.ts 三處）；**已設定且有 key 的次要 provider 也算可用**——沒 key 會被 `isPermanentProviderError` 判為永久失敗而自動 failover，只看主要 provider 會把還能用的功能關掉。守門加在會開工的入口（start／retry／youtube／prompt-text／prompt-chat／regenerate／add-pages／notebook-generate／rewrite-script／chat／ask／圖片操作，TTS 則是 regenerate-audio），在動到任何狀態之前回 400 `API_KEY_MISSING`（前端既有的 `ApiKeyRequiredDialog` 認得這個 code）。依使用者裁示：**TTS 沒 key 時 pipeline 只略過語音階段、其餘照跑並讓簡報進 ready**（regenerate job 同樣丟掉 audio 步驟），路由層只擋「這次要求的東西全都做不到」的請求，腳本＋語音這種混合請求仍放行。前端新增 [providerStatus.ts](frontend/src/lib/providerStatus.ts)（module 級快取＋訂閱，設定頁存檔後 `refreshProviderStatus()` 讓所有畫面同步），把上傳選單、提示詞對話框、加頁對話框、重新生成勾選項、notebook 生成、逐字稿改寫等按鈕依 `llm_enabled`／`tts_enabled` 灰掉；**逐字稿編輯器在 TTS 停用時改走新的 `savePageScript`（PUT script）只儲存不合成**——否則唯一的儲存入口是 regenerate-audio，停用後連改錯字都做不到。設定頁 provider 下拉依裁示「標示但仍可選」（未設 key 者加註記，判斷同時看輸入框與後端 `has_*_key`，因為存檔後輸入框會被清空）。踩到的坑：既有 25 個測試用 `setOpenAIClientForTest` 注入假 client 但沒有 key，一律被新守門擋掉——注入 stub 等於 provider 可用，故 availability 判斷納入 `hasTestOpenAIClient()`，其餘 7 個純權限測試則用新的 [testProviderKeys.ts](backend/test/testProviderKeys.ts) helper 補假 key。**未覆蓋**：pipeline 略過語音、regenerate job 丟掉 audio 步驟這兩條路徑沒有自動化測試（需要跑完整 pipeline），僅由型別與人工推理保證。驗證：前後端 `tsc` 全綠、新增 [provider-availability.test.ts](backend/test/provider-availability.test.ts) 6 組（各 provider 認自己的 key、次要 provider 有 key 仍可用、key-status 欄位、start 被擋且簡報仍停在 awaiting_prompt、有 key 就放行、regenerate 純語音擋下但混合放行）與前端 3 組、後端完整套件 1620 項 1617 通過（2 個失敗在 master 以相同指令重跑同樣失敗）、前端 879/879、`vite build` 通過。實機操作體驗待真實使用驗證 | feat/disable-features-without-provider-key（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者要求）動畫「起始時間方式」的「依逐字稿句子」拆成兩項：句子開始時（原行為不變）與句子結束時（逐字稿播完才播動畫）。做成 `startTrigger.anchor` 而非新的 trigger 類型，既有 spec 一律維持原意；刻意不給 `.default('start')`——那會把 anchor 填進每個既有效果，讓「這份 spec 有沒有被改過」看不出來，也讓 AI 產生的 spec 平白多一個沒人選過的欄位。使用者要求的第二半「先完成動畫再停止或進入下一頁」不需要新程式碼：錨在最後一句句尾的效果，解析後的 start 會超過語音長度，而 PlayPage 的 handleEnded 早有「動畫比語音長就延長本頁、播完才切頁」的機制；用測試釘住讓它成立的性質（6 秒語音＋句尾錨點＋1 秒動畫 = 7 秒時間軸），因為這是承重的一環且容易默默壞掉。exitDuration 的自動延長對句尾錨點刻意不套用——那機制是為了「別讓效果在旁白講到一半消失」，錨在句尾時後面已無旁白要蓋過，硬套只會把作者設的退場時間無故拉長（有對照組測試：同句 20 秒，錨句首延長到 19、錨句尾維持 2）。UI 下拉改三項，兩種逐字稿模式互切時保留已選句子與提前秒數只換錨點（否則改個錨點就得重挑句子），選句尾時多顯示一行播放行為說明，提前秒數對句尾是從句尾往前算，i18n 新增 3 鍵。後端 schema 加 anchor 並補 4 組測試（含 parseStoredAnimationSpec 往返）——這段最容易默默壞掉：設定完看起來正常、重新整理後靜靜變回句首；另補 1 條 E2E 走真實 PUT／GET。驗證：前後端 tsc 全綠、前端 884/884、後端 1620/1624（3 個既有 flaky）、E2E 44 通過。實機播放體驗待真實使用驗證 | feat/animation-start-at-sentence-end（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者回報 bug）即時問答動畫不在指定時間停下來。根因：它有暫停，只是晚了一整句——`pausePlaybackTriggerSeconds` 刻意會等「效果所在那一句講完」才暫停（避免講到一半凍結畫面），但比對條件寫成 `effect.start >= s.start`，於是剛好落在句子邊界的效果被算成「在下一句之中」而連下一句也等完；實測 0–3／3–7 的時間軸上，設在 3 秒的問答實際 7 秒才停。改用 `>` 比對，把等待限縮在真的落在句子內部的效果（邊界代表前一句剛講完，沒有東西要打斷）；落在句中的效果仍會等該句講完——那是原本刻意的行為，另補一條測試釘住免得被順手簡化掉。與上一輪的新功能正面相撞：「逐字稿句子結束時」錨點解析出來的時間必然落在句子邊界，所以用該錨點設的問答一定會晚一整句才暫停，兩個功能單獨看都對、湊在一起才顯現。順帶修無語音頁的恢復路徑：那種頁面由計時器而非 `<audio>` 驅動，問答暫停時會停掉計時器，但「結束投票」只呼叫 `audio.play()`（沒有 src 時什麼也不做），導致投票結束後畫面停在原地；改為依是否真有音訊來源分流。沒有一併改的事：用「依秒數」把問答設在句子中間時仍會等該句講完，那是既有刻意設計且不在本次回報範圍，若要改為精確停在該秒需另行裁示。驗證：前後端 tsc 全綠、前端 889/889（新增 5 組）、後端 1619/1624（既有 flaky）、E2E 44 通過。實機問答流程待真實使用驗證 | fix/quiz-animation-pause（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者回報 bug）動畫在最後一句時，切頁比開始問答更先執行，問答不會出現。擋在問答前面的有兩道：(1) 暫停偵測整段沒跑——偵測器開頭有 `if (!isPlaying) return`，而 `handleEnded` 在啟動動畫延長之前就 `setIsPlaying(false)`，於是「語音結束之後」那一段（正好是最後一句問答所在之處）從來沒被檢查過；改為 `!isPlaying && !isExtendingAnimation` 才 return。(2) 切頁與偵測在同一個 tick 競爭而切頁必勝——延長計時器抵達終點時同步呼叫 `runPageEndedAdvance()`，暫停偵測卻要等下一次 render 的 effect；改為終點時先問「還有沒有未觸發的暫停效果」，有的話停下計時器但不切頁（isExtendingAnimation 維持 true），讓剛才那次 setCurrentTime 觸發的 render 把問答叫出來。恢復路徑長出第三種情況：「結束投票」原本只重播 `<audio>`，但問答若發生在延長期間語音早已播完，play() 什麼也不會發生、頁面停在原地；改為接回延長跑完剩餘動畫再照常切頁，且暫停發生在延長期間時必須停掉那個計時器（否則問答剛跳出來、計時器就跑到底把頁面翻掉）。順帶把延長邏輯抽成 `startAnimationExtension`（handleEnded 與問答恢復都要用）。測試：核心修復在元件內不易單測，改為釘住讓機制成立的前提——最後一句問答的暫停點必須落在動畫時間軸終點之內，以及用延長終點當偵測上界仍抓得到它、已消費過就不重複回報。驗證：前後端 tsc 全綠、前端 891/891、後端 1621/1624（2 個既有 flaky）、E2E 44 通過。實機問答流程待真實使用驗證——本次修正涉及計時器與 render 的時序，正是自動化測試最難覆蓋的部分 | fix/poll-on-last-sentence（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者回報 bug）動畫叫出來的投票無法結束。條件不一致：realtime-poll 效果在 `!syncEnabled || syncRole === 'master'`（含單機播放）就會觸發並暫停播放，但全螢幕投票控制面板的渲染條件是 `syncEnabled && syncRole === 'master'`（單機不渲染）——於是沒開同步的單機播放被動畫叫出投票後，播放停住、面板卻不存在，只剩重新整理一途。面板條件改為與「誰有權控制投票」一致（`!syncEnabled || syncRole === 'master'`），那本來就是它想問的問題；`P` 快捷鍵有同樣的不一致，一併修正。另一個缺口：不在全螢幕時根本沒有面板，「結束投票」只在側欄的課堂互動分頁裡——播放既然已被停住就不該再讓老師自己去找，新增 `OPEN_CLASSROOM_INTERACT_EVENT`，觸發時若不在全螢幕就請側欄切到該分頁（沿用既有的跨元件事件機制，因為 notebookTab 是側欄內部 state）。測試釘住「事件指向的分頁確實存在」——分頁 id 改名而事件沒跟著改的話，監聽端會安靜地切到不存在的分頁，症狀正好是這次回報的內容。驗證：前後端 tsc 全綠、前端 892/892、E2E 44 通過。實機問答流程待真實使用驗證 | fix/animation-poll-stop-button（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者回報 bug）「顯示結果」按下後馬上被關閉，使用者推測是同步造成的——判斷正確。根因：同步輪詢無條件把伺服器的 `quiz_show_answers`／`realtime_poll_started`／`active_quiz_id` 寫回本地，但 master 正是這些值的來源——按下按鈕先改本地 state，要等下一次 heartbeat 才送上伺服器，在那段往返之間回來的輪詢帶的是舊值，直接蓋掉剛才那一按，畫面上就是按鈕自己彈回去。修法：master 不從輪詢套用這三個欄位（`state.role !== 'master'` 才套用），follower 照舊跟隨（那本來就是這條通道的用途）；加入同步時的 join 回應仍會帶入初始值，中途加入既有場次的行為不變。測試涵蓋的是廣播那一半而非競態：新增 E2E——master 送出旗標、換一個帳號以 follower 身分讀回來；用同一帳號的第二個 client_id 沒有用，因為擁有者不論帶什麼 client_id 都會被判成 master，讀到的等於自己的狀態。競態本身測不到（本地 setState 與網路往返之間的時序，需要兩台真實裝置），這點不假裝測試涵蓋了。驗證：前後端 tsc 全綠、前端 892/892、後端 1620/1624（既有 flaky）、E2E 45 通過。實機需以兩台裝置驗證 | fix/poll-show-results-toggle（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者回報 bug）follower 上出現兩個投票對話框。兩個框來自不同地方：`realtime-poll` 動畫效果本身會在投影片上畫一個 overlay（它的文字就是題目，作用是「即將投票」的預告），接著投票對話框又把同一個問題渲染一次。特別在 follower 顯眼的原因：暫停點正好是 overlay 淡入剛完成的那一刻，退場動畫還沒開始跑，於是它停在畫面上、對話框再疊上來。修法：`SlideRenderer` 新增 `pollUiActive`，投票對話框開啟時就不渲染這一種 overlay（預告的東西已經到了，預告自然該退場），三個 SlideRenderer 呼叫處（全螢幕兩處、投影片面板一處）都傳入。測試釘住 `realtime-poll` 確實屬於 `OVERLAY_EFFECT_TYPES`——哪天它被改成非 overlay 型別，那個過濾會安靜失效，症狀正是 follower 端又冒出兩個框。驗證：前後端 tsc 全綠、前端 893/893、E2E 45 通過。實機需以 master／follower 兩端驗證 | fix/follower-duplicate-poll-dialog（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者回報 bug＋截圖）follower 上「還是有二個框」——與上一輪修的不是同一組（上一輪是動畫 overlay）。截圖顯示的是右上角投票面板（題目＋票數長條）疊在置中的 REALTIME POLL 對話框之上，同一題出現兩次。兩者各自獨立出現：follower 只要有進行中的投票就會自動展開右上面板（設計上是好意——讓聽眾直接落在投票畫面，不用自己找 🗳 按鈕），而 master 用動畫推播投票時置中對話框也會出現，兩個都是完整的投票介面。修法：置中對話框在時收合右上面板，且即使手動按 🗳 也不渲染；不會少看到東西，因為置中對話框在「顯示結果」開啟後本來就有每個選項的票數、百分比與總票數。自動展開的邏輯保留給沒有推播對話框的情況（老師只是建立投票、沒用動畫），follower 仍會直接落在投票畫面。驗證：前後端 tsc 全綠、前端 893/893、E2E 45 通過。實機需以 follower 端驗證 | fix/poll-results-and-question-overlap（已 merge 回 master 與 worktree/demo16） |
| 2026-08-07 | （使用者回報 bug＋截圖）follower 跳到下一頁後投票框仍在畫面上。根因：投票清單的抓取 effect 在 `!shouldFetchPolls` 時直接 return、完全不動 `pagePolls`，於是 follower 上這一串動作會留下殘影——master 開投票（follower 開始抓）→ master 結束投票並翻頁 → `syncRealtimePollStarted` 轉 false、抓取停止但清單保留最後一次結果 → 上一頁的投票框浮在新投影片上。清兩次，因為有兩條路會變成殘影：(1) 換頁時直接清掉上一頁的投票（不可能還相關，需要的話下一輪抓取會補上）；(2) master 結束投票但沒翻頁時 follower 立即清空，不必等換頁——這時後端的 poll 仍是 is_active，光看資料分辨不出投票已結束，只能看 master 的旗標。驗證：前後端 tsc 全綠、前端 893/893、E2E 45 通過。實機需以 follower 端驗證 | fix/follower-poll-persists-after-page-change（已 merge 回 master 與 worktree/demo16） |
| 2026-08-08 | （使用者要求，先規劃後實作）增強 MCP，讓 coding agent 完全不開 webui 從零生成簡報。**規劃階段**：盤點後發現後端 API 幾乎全部已存在（頁面增刪搬移、逐頁圖片／逐字稿／語音重生、notebook、動畫 spec 都有端點），缺的只是 `mcp-server.ts` 沒有暴露；MCP token 早已在 `server.ts` 第一個 onRequest hook 解析成帳號並合成等效 session cookie，所有既有 `canEditPdf()` 檢查自動生效，因此不需要為 MCP 開任何後門。唯一確定的後端缺口是 `render_type` 只有單向——`writeNotebookForPage()` 硬寫 `'notebook'`，全 repo 沒有任何路徑設回 `'static-image'`，一頁轉成 notebook 就回不去（列入 Phase 3）。經使用者裁示三個決策：一動作一工具（9 → 約 28）、維持 `mcp-server.ts` 單檔零依賴（不破壞 2026-07-25 確立的 curl 抓單檔部署）、分 4 期 4 個分支。規劃寫入 [docs/mcp-agent-authoring-plan.md](docs/mcp-agent-authoring-plan.md)。**Phase 1 實作**：新增 9 個頁面結構工具（`create_blank_deck`／`add_page`／`delete_page`／`move_page`／`add_pages_from_outline`＋`get_add_pages_status`／`cancel_add_pages`／`get_deck_outline`／`set_deck_title`），全部是既有端點的包裝，後端一行未動。三個會重排頁碼的工具都明確回報哪一段頁碼移到哪裡（agent 沿用舊頁碼會安靜地改到錯的頁，這是這一層最主要的失效模式），沒有位移時就直說沒有。同時做掉跨期共通工作的第一塊「錯誤轉譯」：後端的 `{ error: { code, message } }` 原本被原封當字串丟出，agent 讀不出下一步只會重送同一個呼叫，改為每個已知錯誤碼附一句點名該用哪個工具的提示。測試走真實 stdio transport（listen 真實 port＋spawn MCP 子行程用 JSON-RPC 驅動）——`mcp-server.ts` 以 `fetch` 對外，其他路由測試用的 `app.inject()` 碰不到它；簡報以 MCP token 建立而非匿名，因為匿名 deck 的 `owner_sub` 為 null 會讓每個權限 helper 短路成 true，那樣測不到權限。docs/mcp-guide.md 同步（新增「頁面結構」工具表與頁碼位移警語、工具數 9→18、新增兩則範例流程）。驗證：後端 `tsc` 全綠、`npm run build` 通過、新測試 11 組全過、後端全套 1636 項 1632 通過（3 項失敗已在 master 上重現確認為既有 flaky）、stdio `tools/list` 冒煙測試確認 18 個工具都註冊。**Phase 2～4 尚未開始** | feat/mcp-page-crud（已 merge 回 master 與 worktree/demo16） |
| 2026-08-08 | （使用者要求，接續同日規劃）完成 MCP 增強的 Phase 2～4，四期全部做完，MCP 工具數 9 → 38。**Phase 2（逐頁資產，`feat/mcp-page-assets`）**：規劃時的假設被實作推翻——`regenerate-image` 並不會換掉頁面圖片，它只寫出一張候選圖（`NNN.candidate.<id>.jpg`）而正式圖片原封不動，且後端沒有「接受候選」的端點；agent 又看不到圖，「產生了一張你看不見的候選圖」幾乎不是可行動的狀態，故工具預設直接套用（下載候選→經 `replace-image` 上傳），`apply: false` 保留兩段式流程並新增 `apply_image_candidate`。同時補上這個檔案原本完全沒有的 timeout（生成類 5 分鐘、其餘 30 秒），逾時訊息要求 agent 先用讀取工具確認而非盲目重試——後端通常還在跑，重試等於把模型費用付兩次。只改設定的工具一律講出它「沒做」什麼（`set_page_prompt` 不重畫、`set_tts_settings` 不重配音、`rewrite_page_script` 不存檔）。**Phase 3（notebook，`feat/mcp-notebook`）**：全案唯一真正新增的後端程式碼 `POST /api/pdfs/:id/pages/:n/convert-to-slide`，保留 `.ipynb`、只清 `notebook_path`，恢復的 render type 取自該頁動畫 spec 而非寫死 `static-image`（寫死會讓動畫被無聲拔掉、spec 檔卻還留著）；`edit_notebook_cells` 免去為改一個 cell 而重送整份 nbformat。過程中發現並修掉一個 Phase 1 遺留的真 bug：沒有 body 的 POST 仍宣告 `Content-Type: application/json`，Fastify 在進入路由前就以 `FST_ERR_CTP_EMPTY_JSON_BODY` 回 400——Phase 1 的 `cancel_add_pages` 同樣壞掉，只因當時沒測無 body 的路徑而漏掉，已補測試釘住。**Phase 4（動畫，`feat/mcp-animation`）**：spec 細節刻意不進工具描述（18 種效果型別、數十個選填欄位，全部展開會比其他所有工具加起來還耗 context 且每次對話都要付），改成骨架在 schema、細節由 `describe_animation_spec` 按效果型別查；`add_animation_effect` 會順手啟用該頁動畫並講明（往 `enabled: false` 的 spec 加效果，畫面上看不出差別也沒有錯誤，agent 只會以為生效了），effect id 由工具產生以免撞號無聲覆蓋。測試釘住零依賴造成的脫節風險——本檔不能 import 後端的 `ANIMATION_EFFECT_TYPES`／`ANIMATION_EASES` 只能自帶一份，後端多一種效果而這份沒跟上時不會壞掉、只是該型別對 agent 等於不存在，故測試直接讀後端常數逐一比對工具說明。三期共新增 37 組測試（11＋12＋14），全部走真實 stdio transport。驗證：前後端 `tsc` 全綠、`npm run build` 通過、後端全套 1675 項 1672 通過（2 項為已在 master 上重現確認的既有 flaky）、stdio `tools/list` 冒煙確認 38 個工具全部註冊、docs/mcp-guide.md 同步（工具表分四區、四則範例流程、頁碼位移與同步長工作的警語）。**未涵蓋**：需要模型供應商的四條成功路徑（`regenerate_page_image`／`rewrite_page_script`／`regenerate_page_audio`／`generate_animation_script`／`generate_page_notebook`），測試環境無 API key，需實機驗證 | feat/mcp-page-assets、feat/mcp-notebook、feat/mcp-animation（皆已 merge 回 master 與 worktree/demo16） |
| 2026-08-09 | （使用者要求）每一份簡報可獨立設定產生語言：建立時記下當下的系統語言，使用者可在產生前改掉，四個上傳畫面都加上選項。原本產生語言只有帳號層級一個開關，想做一份英文簡報得先改設定、生成完再改回來，而且之後任何重生都會默默跟著新設定跑。`pdfs` 新增 `content_language`（NULL＝沿用帳號設定，既有 1350 份簡報維持原行為）。關鍵取捨在於**不逐層傳語言參數**——讀語言的地方散落整條管線，改用 AsyncLocalStorage 覆蓋層（`services/contentLanguageContext.ts`）讓 `getRuntimeAiSettings()` 讀到該簡報的語言，pipeline／regenerate／add-pages 與帶簡報 id 的 onRequest hook 在起點進入情境，既有呼叫端零修改；另補 `getAccountContentLanguage()` 讀不含覆蓋值的帳號設定，避免設定頁與「沿用設定」標示被簡報情境汙染。前端抽出共用 `ContentLanguagePicker`，放在 PDF 對話框／YouTube 匯入／貼上文字／空白簡報與 PromptModal。驗證：前後端 tsc、新增 7 組後端測試＋1 組 i18n 鍵測試、相關測試 124/124、後端 1678/1682（3 個失敗皆既有，已在 master 上比對確認）、前端 894/894、正式 DB 副本實跑 migration | feat/per-deck-content-language |
| 2026-08-10 | 修正首頁「最近的簡報」檢視：使用者回報它沒有列出最近生成的簡報。根因是這個檢視篩的是「最近**播放**過」（`last_played_at` 在 14 天內），於是剛生成還沒播過的簡報（`last_played_at` 為 null）與久沒開過的舊簡報都被濾掉，名字承諾的兩批東西都不在。改為 `selectRecentlyCreated()` 取 `created_at` 最新的 50 份（`RECENT_VIEW_LIMIT`，純函式；時間缺漏或格式壞掉者排最後），清單大小固定且只跟生成時間有關。順手修掉分組時寫死 `compareByLastPlayedAtDesc` 導致排序下拉選單在此檢視無聲失效（改套 `sortItems`，預設仍為 `created_desc`）；`home.recentCategory` 正名為「最近生成的簡報／Recently created」並在下拉選項顯示筆數讓 50 的上限看得見；卡片綠點 `isRecentlyPlayed` 語意本就是「最近播放過」，維持原狀。驗證：前端 tsc、新增 5 組測試、前端全套 898/898、`vite build` 通過 | fix/recent-category-newest-created |
| 2026-08-10 | 修正 TTS 用 openrouter 時雙人講者變成同一個聲音：使用者回報沒有套用 Gemini 的兩個 speaker。根因是一條回退鏈——OpenRouter 走的就是 Gemini TTS，但它的講者設定自成一島，使用者設好 Gemini 那對、切換供應商後 OpenRouter 自己的欄位仍為空，`resolveSpeakerVoice` 兩位講者都退到「簡報單一聲音」，那常是切換前殘留的 OpenAI 音色名，再被 `normalizeGeminiVoiceName` 一律映成 `Kore`，兩位講者收斂成同一個聲音且日誌無聲。三處各堵一段：OpenRouter 的聲音與人設在自己為空時逐一講者繼承 Gemini 的；`resolveSpeakerVoice` 新增 `isVoiceUsable` 閘門讓外來命名空間的候選被略過而非先勝出再被抹平；雙人頁最後仍同聲則發 warning。順手修掉 `buildAudioPromptRecord` 不論供應商都記 OpenAI 人設的問題（改用共用 `speakerPersonasFor()`）。驗證：後端 tsc、新增 9 組測試（含釘住 deck 殘留 OpenAI 音色時仍須得到兩個不同聲音的回歸）、synthesize-audio 60/60 及四個相關檔單獨全過；後端全套在本機多檔並行會卡住，已在 master 上以相同指令重現確認為既有問題 | fix/openrouter-dual-speaker-voices |
| 2026-08-10 | 進入簡報後在背景預載整份簡報的圖片：原本只預抓目前頁與下一頁，往前翻或跳頁仍要現抓、投影片會空一下。新增 `deckImagePreload.ts`（純邏輯）與 `useDeckImagePreload.ts`（載入），進場後延遲啟動、限制並行數、順序由目前頁往外擴散且往後優先（播放往後走，在第 80 頁先抓第 1 頁最沒用）。刻意不把整份都留在記憶體：解碼後點陣圖是 寬×高×4 bytes，100 頁會逼近 1 GB，因此只保留最近 24 張的解碼結果，其餘放掉參照但位元組仍在 HTTP 快取，省掉原本真正的瓶頸（網路）。預載用的網址與播放時真的會請求的一致（含 bust 參數），否則等於白抓。驗證：前端 tsc、新增 15 組測試、前端全套 913/913、vite build 通過 | feat/preload-deck-images |
| 2026-08-10 | 修正 openrouter 的聲音與直連 gemini 不一致：使用者回報同一個音色聽起來不同。兩個各自獨立、都不會報錯只會「聽起來怪」的原因。主因是兩邊預設用不同世代的 TTS 模型（OpenRouter `google/gemini-3.1-flash-tts-preview` vs 直連 `gemini-2.5-flash-preview-tts`），音色名在世代之間不可攜；查過所有 `accounts/*/settings.env` 皆未設過 `OPENROUTER_TTS_MODEL`、全落在預設，故此差異必然成立，依裁示往 2.5 對齊並加測試比對兩個預設的世代字串。次因是 OpenRouter 回的無標頭 PCM 被一律當成 24 kHz 寫進 WAV 標頭，而直連 Gemini 一向是從回應 mime type 讀真實值——取樣率寫錯不報錯，只讓音高與速度整個偏掉，正是「同音色卻不同聲」的樣子；改為讀 Content-Type，24 kHz mono 只留作 fallback，並把 `parseMimeRateAndChannels` 從 gemini.ts 匯出共用避免兩條路徑再漂移。另有一個未動的設計差異：直連 Gemini 以 multiSpeakerVoiceConfig 一次合成整段對話，OpenRouter 逐段合成，音色同但語氣銜接本就不同。驗證：後端 tsc、npm run build、新增 4 組測試、synthesize-audio 64/64、另六個相關檔單獨全過 | fix/openrouter-voice-parity |
| 2026-08-11 | OpenRouter 改用 multiSpeakerVoiceConfig：雙人頁不再逐段單獨合成，改為保留 `Speaker N:` 標籤、兩個聲音一起送進 Gemini 的 multiSpeakerVoiceConfig，與直連 Gemini 同一種做法，整段對話一次生成。查證發現 OpenRouter 只公開了 passthrough 信封（`provider.options.<slug>`）而沒公開內容物——官方只給 openai 與 azure 兩個例子，Google TTS 的參數名與 provider slug 在 TTS 指南／模型頁／Audio API 公告／provider 頁都查不到（API reference 404），因此 slug 與 speechConfig 的位置是推定的。把不確定的部分做成開關而非埋進程式：`OPENROUTER_TTS_MULTI_SPEAKER`（預設開）與 `OPENROUTER_TTS_PROVIDER_SLUG`（預設 google-ai-studio）。請求被拒（4xx，非暫時性錯誤，原樣重送無意義）時該頁自動退回逐段合成，仍是設定好的兩個聲音，所以 passthrough 不被支援時損失的是語氣銜接而不是整頁。只有兩個講者標籤都在的頁才啟用，避免單人頁的落單標籤被唸出來。已知風險：slug 不符時 OpenRouter 會靜默丟棄 options，屆時保留在文字裡的標籤會被唸出來，需第一次實聽確認。驗證：後端 tsc、npm run build、新增 5 組測試、synthesize-audio 69/69、另四個相關檔單獨全過 | feat/openrouter-multi-speaker |
| 2026-08-11 | 設定畫面六個 speaker 人設欄位各加一個「試聽」按鈕：原本要聽到人設效果只能存檔→重生簡報→再聽，每次調整都付一次生成成本。後端新增 `POST /api/system/tts-preview` 與 `services/ttsPreview.ts`，依 provider 走與正式管線相同的合成路徑，所以聽到的就是簡報會有的聲音（含 OpenAI 人設經由 instructions 送出——少了它試聽會與人設無關而恆定，等於沒在測按鈕旁邊那個欄位；以及 OpenRouter 依回應回報的取樣率包 WAV）。送出的是表單上尚未存檔的 voice＋persona，空值才回退已存設定：試聽已存值等於要先把沒測過的人設存進去才聽得到。文字固定（TTS_PREVIEW_TEXT，依 UI 語言選 zh-TW／en）且刻意夠長，因為按鈕用途是 A/B 比較人設，文字會變就比不出來、太短則只聽得出音色而聽不出語速語氣。一次只播一首，再按可中止，blob URL 每次播畢／失敗／換人都 revoke。無 key 回 422 API_KEY_MISSING 而非丟出 SDK 原始錯誤。驗證：前後端 tsc、後端 build、前端 913/913、vite build、新增 5 組 schema/固定文字測試全過；路由層 3 組測試因本機所有 buildApp() 測試皆卡住而未能執行，已用既有 admin-openai-api-key 重現確認為既有環境問題 | feat/speaker-persona-preview |
| 2026-08-11 | 修正「OpenRouter TTS Model 在設定中修改沒有用」：根因是 `onSave` 的 useCallback 相依陣列漏了五個欄位。該 callback 讀約 46 個 state、相依陣列手工維護，當初加入 OpenRouter TTS 時 openrouterTtsModel／Speaker1／Speaker2／Speaker1Voice／Speaker2Voice 五個都沒補進去（gemini／openai 同類欄位全在），於是閉包住的是上一次重建時的值——只改這幾個欄位再按儲存會送出舊值且無任何錯誤；同一次若順手改了別的欄位，callback 被重建就會一併帶上，所以看起來時好時壞。這也是 08-10「openrouter 兩個 speaker 變同一個聲音」的真正源頭：當時查到 settings.env 沒有 OPENROUTER_TTS_SPEAKER*_VOICE 而判讀為未設定，實際上是這兩個欄位從 UI 根本存不進去（當時繼承 Gemini 設定的修法處理的是症狀，行為仍合理）。修法是拿掉 memo 而非補齊清單：onSave 只被 onClick 使用、沒有 hook 依賴其識別性，useCallback 毫無效益卻替之後每個新欄位重佈同一個陷阱。定位方式是先實際啟動後端以 curl 走完 GET→PATCH→GET→檢查 settings.env 證明後端整條鏈正常，把範圍縮到前端。新增 3 組原始碼層回歸測試，並修掉 tts-preview.test.ts 中 persistEnvSettings 參數順序寫反的錯誤。驗證：前端 tsc、916/916、vite build | fix/settings-save-stale-openrouter-fields |
| 2026-08-11 | 中文 TTS 加入台灣用語提示詞：內容語言為 zh-TW 時，把『請使用台灣用語的繁體中文，以親切且自然的語氣朗讀』加進每一次 TTS 請求（新增 services/ttsLanguagePrompt.ts），en 完全不動。模型預設偏向大陸用語與較平的播報腔，而音色是固定的 prebuilt voice，提示詞是唯一能調的槓桿。三家各走各的管道：OpenAI 有真正的 instructions 欄位（永不被唸出），放在人設與逐段語氣之前讓後者細化而非打架——副作用是即使沒設人設現在也會送出 instructions；Gemini／OpenRouter 沒有該欄位，提示詞本身是唯一管道，故前置到文字最前並採 Google 建議的「指示＋冒號＋換行＋內容」形式，因為光放一句話很容易被直接唸出來、加冒號才會被當成指示。前置後 Speaker N: 行結構完好（測試釘住），且是否走多人模式讀的是原文而非前置後的文字。試聽按鈕套用同一套，否則設定頁聽到的與實際產生的是兩種東西。殘留風險：Gemini 系列偶爾會把指示唸出來（本 repo 已有前例，stripSpokenToneTags 即為此而生），第一次實聽需確認開頭沒有唸出那句話。驗證：後端 tsc、npm run build、新增 9 組測試、相關三檔共 83/83、另五個 gemini/tts 相關檔單獨全過 | feat/tts-zh-tw-language-instruction |
| 2026-08-11 | 修正「設定中試聽的聲音與簡報實際生成的不一樣」（openrouter）：兩個獨立原因。一、聲音真的可能不同——試聽把表單欄位當唯一候選，聲音留在「沿用設定」（空字串）時直接進 normalizeGeminiVoiceName 變成 Kore，而簡報會繼續走到該講者的全域聲音，等於在試聽一個簡報不會用到的聲音；改為走管線自己的 resolveSpeakerVoice 鏈（含 OpenRouter 的 Gemini 命名空間閘門與為空時繼承 Gemini 那一對），請求因此要多帶 speaker，因為空值要繼承哪一個全域聲音取決於是第 1 還是第 2 位講者。二、音量與編碼不同——簡報音檔一律經過 loudnorm=I=-16 與 AAC 編碼才被聽到，試聽卻直接回原始 WAV；改為同樣走一次 ffmpeg，ffmpeg 不可用時退回未正規化音檔而非讓試聽失敗。回應加上 x-preview-voice 標頭回報實際採用的聲音（繼承來的聲音在表單上看不到名字）。仍無法完全一致者屬設計使然：雙人簡報整頁走 multiSpeakerVoiceConfig 一次生成而試聽是單句單聲道；且 OpenRouter／Gemini 的人設不參與語音合成、只影響逐字稿用字，故那四個人設旁的試聽鍵改人設不會有變化。驗證：後端 tsc、npm run build、新增 7 組聲音解析測試＋1 組 schema 測試、TTS 相關四檔 91/91、前端 tsc／916/916／vite build | fix/tts-preview-matches-deck |
| 2026-08-11 | 讓 OpenRouter／Gemini 的人設也參與語音合成：原本這兩家的人設只走到產生逐字稿那一步（影響用字），合成時直接被丟掉，因為它們沒有 instructions 欄位——結果那四個人設欄位不管填什麼、語音的表達方式完全一樣，連旁邊的試聽鍵也一樣。改走它們唯一有的管道：本來就在前置語言指示的那段提示詞，並依模式決定放哪一種人設——獨白與 OpenRouter 逐段合成的每一段指名單一朗讀者，一次請求涵蓋兩位講者（multiSpeakerVoiceConfig）則依文字裡真正帶的 Speaker N 標籤分別指名，否則模型無從得知哪段設定屬於誰。提示詞收尾形式跟著換：只有語言指示時維持「指示＋冒號＋內容」，一旦多了人設行就改用明確的「以下為朗讀內容：」收尾，因為人設行自己就含冒號、再接一個會變成「⋯⋯角色設定：沉穩：」而不再像「以下是要唸的內容」。多人模式的判斷仍讀原文，因為前置區塊自己就含「Speaker 1」字樣。基於 fix/tts-preview-matches-deck，兩者需一起合併。驗證：後端 tsc、npm run build、prompt 測試 9→16 組、TTS 相關四檔 98/98、另五個 gemini/tts 檔單獨全過、前端 tsc／916/916／vite build | feat/tts-persona-in-synthesis |
| 2026-08-11 | 用 audio.cpp 做本機 TTS provider（使用者要求），同時支援 CPU/GPU：新增第四個供應商 `audiocpp`，在本機跑 audio.cpp 的 TTS 模型——不需要 API key、不連外網、沒有每字成本，因此視為永遠可用且成本記 0（否則畫面會把唯一一定能用的供應商標成缺 key 而停用整組 TTS，共用金鑰的每週額度也會被本機運算白白吃掉）。兩種傳輸都做：cli 每段呼叫一次 audiocpp_cli（CPU/GPU 就是這條路才選得動，backend 是命令列旗標），server 打本機 audiocpp_server 的 OpenAI 相容 /v1/audio/speech（模型常駐、每頁快得多，但裝置由該 server 自己的 server.json 決定），auto 依有沒有填 base URL 二選一。AUDIOCPP_TTS_BACKEND=auto 會偵測機器（macOS→Metal、NVIDIA→CUDA、AMD→HIP、其餘→CPU）並尊重 CUDA_VISIBLE_DEVICES='' / -1；GPU 實際不可用時同一段自動改用 CPU 重跑一次（容器沒驅動這類情況會讓每一段都以同一方式失敗，整份簡報拿不到任何語音），但模型路徑打錯這種錯誤不重試——在 CPU 上會失敗得一模一樣，找不到執行檔則回 424 並明講要去安裝。人設的提示詞前置預設關閉，因為 audio.cpp 的家族多半是純聲學模型、會把指示直接唸出來；語速改由 ffmpeg 的 atempo 套用，因為這個引擎沒有可靠的速度參數（照原樣做等於簡報設定的語速被默默忽略），其他供應商仍在請求裡帶 speed。聲音欄位改自由文字（音色屬於安裝的模型家族，無法列舉）：填 id 走 --voice-id、填路徑走 --voice-ref、留空用家族預設，簡報殘留的 alloy／Kore 會被略過。順手修掉 OpenRouter 產的頁被記成 openaiTtsModel（一個從未被呼叫的模型）。驗證：前後端 tsc、後端 npm run build、前端 vite build、新增 29 組測試（含以假的 audiocpp_cli 實際 spawn 驗證 GPU→CPU 退回順序、假 HTTP server 驗證 server 模式）、TTS 相關六檔 130/130、前端 916/916；provider-availability（用 buildApp）在本機仍會卡，已在 master 重現與本次無關。尚未實機發聲驗證（本機沒裝 audio.cpp、也沒有 GPU），安裝與設定見 docs/audiocpp-local-tts.md | feat/audiocpp-local-tts |
| 2026-08-11 | start.sh 檢查 audio.cpp 是否安裝、沒有就自動安裝（使用者要求）：新增 scripts/audiocpp-install.sh（由 start.sh source，也可單獨執行 ./scripts/audiocpp-install.sh），啟動時檢查本機 TTS 引擎、缺少就 git clone + 建置。刻意只在真的會用到時才動作：.env 的 TTS_PROVIDER/SECONDARY_TTS_PROVIDER 是 audiocpp，或加了 --install-audiocpp——建置要 clone 一個大 repo 再編十幾分鐘，無條件做等於讓每個走雲端供應商的人第一次 ./start.sh 都被卡住。server 模式完全不建置（語音是那台 server 產的），改為探測 /v1/models，而且「auto 何時算 server」與後端 effectiveAudioCppMode 同一套規則，兩邊不會各說各話；建置用的 backend 也與執行期同一套偵測，否則可能編出 CPU-only 的執行檔、跑起來卻一直被要求 CUDA。GPU 建不起來（多半是缺 toolkit）自動改用 CPU 再建一次，與執行期 GPU 失敗退回 CPU 同一個道理。建好的路徑寫回 .env 的 AUDIOCPP_TTS_BIN（僅限原本為空），少了這步後端仍會去 PATH 找、等於裝了跟沒裝一樣；使用者自己填的值不動。任何失敗都只警告不中斷（缺 git/cmake/編譯器、沒網路、建置失敗），比照既有的 poppler 檢查——TTS 只是 app 的一部分，不該讓它擋住啟動。模型刻意不自動下載（每個家族數 GB、要挑語言與品質），改為印出下載指令；AUDIOCPP_AUTO_INSTALL=false 可停用建置但保留檢查。驗證：bash -n、後端 tsc、新增 12 組測試（每一條都是「不該 clone／不該編譯」的分支：未選 provider、次要 provider 也算、server 模式、base URL 讓 auto 走 server、既有安裝、寫回 .env 不重複也不覆蓋、缺工具、停用開關、backend 偵測與執行期一致），三個 audiocpp 測試檔 41/41、連同 synthesize-audio 共 110/110 | feat/audiocpp-local-tts |
| 2026-08-11 | 修掉 audio.cpp 安裝腳本測試的隔離問題，並用意外建出的引擎驗證旗標：「缺建置工具」那組測試把 PATH 設成 <sandbox>:/usr/bin:/bin，假設開發機沒有 git/cmake——但它們就在 /usr/bin，於是那組測試越過自己的前提，讓 ensure_audiocpp 真的 clone audio.cpp 並開始編譯；這就是它連續三次逾時的原因，也在 /tmp 留下 28 GB 的 clone 與 build（已清除）。改為 sandbox 只 symlink 腳本自己需要的工具（grep/sed/awk…），「沒有 toolchain」因此是測試的性質而非機器的性質，AUDIOCPP_REPO 另指向不可能存在的路徑當第二道防線，並新增一組守住前提的測試（斷言 sandbox 裡真的沒有編譯器）與一組 clone 失敗路徑，14/14。順帶用那次意外編出來的 audiocpp_cli 對 --help 驗證旗標：--task tts/--model/--family/--backend/--device/--threads/--load-option/--voice-id/--voice-ref/--text/--out 全部存在且語意相符；best 是它接受的 backend，已納入選項並加測試把「我們提供的每個 backend」釘死在「它接受的集合」；原本註解寫「CLI 根本沒有速度旗標」是錯的（有 --speaking-rate），改用 ffmpeg atempo 的真正理由是「只有部分家族會理睬、兩種傳輸會不一致」，註解與文件已更正；另記錄 --instruct（voice-design 指令欄位，人設走這裡比前置到朗讀文字安全）與 --language 供後續改進。驗證：前後端 tsc、前端 916/916、audiocpp 相關三檔與 synthesize-audio 共 113/113。已 merge 回 master 與 worktree/demo16 | fix/audiocpp-install-test-isolation |
| 2026-08-11 | 講清楚 audio.cpp 的「模型」欄位要填什麼（使用者提問）：原本提示寫「本機模型目錄」並不正確——那個值原封不動傳給 audiocpp_cli --model，而它是目錄還是 .gguf 檔依家族而定（qwen3_tts/voxcpm2/pocket_tts 是目錄，confucius4_tts/dramabox 是檔案）。用 model_manager_v2.py install <家族> --dry-run 在這台機器上實際查出落點（印出的 target 那行就是要填的路徑），文件新增「模型怎麼下載、路徑怎麼填」一節與各家族對照表，設定頁提示與 .env.example 同步更正；另點出上游範例愛用的 pocket_tts 完全沒有中文（en/de/it/pt/es），zh-TW 要挑 qwen3_tts/voxcpm2/index_tts2，以及需要 --session-option 的家族（miotts 的 codec_model_path）目前不支援。驗證：前端 tsc、916/916。已 merge 回 master 與 worktree/demo16 | docs/audiocpp-model-path |
| 2026-08-11 | 用 qwen3_tts 完成第一次實機發聲，並因此抓到一個真 bug（使用者指定）：下載 qwen3_tts_1_7b_customvoice_q8_0（2.8 GB）實跑後發現，內建音色不是每個家族都用同一個旗標——PocketTTS 讀 --voice-id，Qwen3-TTS 讀 --speaker（名字要在模型內建講者表裡，talker.cpp 找不到就丟 unsupported speaker）；我們一律送 --voice-id，qwen3 簡報的每一段都會失敗。改為 auto 依家族挑（qwen3_tts*→--speaker、其餘→--voice-id、路徑一律 --voice-ref），並加 AUDIOCPP_TTS_VOICE_FLAG 可強制指定，因為這個對照住在上游每個 loader 裡、新家族會一直冒出來。同一次實測也暴露試聽/簡報不一致：簡報對 audiocpp 用 atempo 套語速、試聽卻沒有，於是試聽永遠 1.0 倍速——已修，並實測 OPENAI_TTS_SPEED=1.5 讓 7.60 秒試聽變 5.44 秒。實測數據（CPU、中文）：CLI 19 字→4.96 秒音檔；走 synthesizeAudioCppSpeech() 40 字→9.2 秒音檔/耗時 23.7 秒（約 0.39× 即時）；走完整試聽路徑含 ffmpeg 的 speaker1=vivian/speaker2=ryan 各約 20 秒、輸出 7.60 秒 24 kHz mono AAC。模型內建 9 個講者（serena/vivian/ryan/aiden/ono_anna/sohee/uncle_fu，eric=四川話、dylan=北京話）、支援 13 種語言含 chinese。文件補上講者清單、語言、qwen3 三個套件的差異（install qwen3_tts 抓的是 Base，沒有內建音色且必須 --voice-ref；VoiceDesign 要 --task vdes 故不支援）與實測數據。.env 已設好 AUDIOCPP_TTS_*，但刻意沒改 TTS_PROVIDER。驗證：後端 tsc、audiocpp+tts-preview 三檔 40/40。已 merge 回 master 與 worktree/demo16 | feat/audiocpp-qwen3-speaker |
| 2026-08-11 | 九個內建講者做成選單（分男女）＋人設改走 qwen3 的 --instruct（使用者要求）：qwen3_tts CustomVoice 的九個講者改為下拉選單並標註性別與語言/方言，性別取自 Qwen 官方音色表而非用名字猜——dylan/eric 是男聲但名字看不出來；我一度想用基頻量測判定，手寫的自相關把 uncle_fu（福叔）測成 209 Hz 判為女聲，改了兩版仍不可靠（第二版全部變男聲），最後是官方文件直接給了答案（這件事一開始就該先查文件）。選單保留「自訂」選項，因為欄位本來就還能填參考音檔路徑或別家族的 voice id，已存的非清單值會自動切到自訂。人設改走 qwen3 自己的 --instruct（server 模式是 body 的 instructions），那是模型專門收「怎麼唸」的欄位、內容不會被唸出來；在此之前人設對 audio.cpp 等於裝飾品（唯一管道是前置到朗讀文字，純聲學家族會直接唸出來）。實測：同一句話同一講者，無人設 4.00 秒、「非常緩慢、低沉、嚴肅地說」5.84 秒。沒有指令欄位的家族一律不會收到。驗證：前後端 tsc、vite build、後端 audiocpp+tts-preview 38/38（新增 4 組）、前端 922/922（新增 6 組，其中一組把選單內容釘死在模型 spk_id 表上）。已 merge 回 master 與 worktree/demo16 | feat/audiocpp-qwen3-speakers-and-instruct |
| 2026-08-11 | 在這台機器上把 qwen3 TTS 的 GPU 版跑起來，並把擋路的門檻寫進安裝腳本（使用者指定：下載 qwen3 tts → 編 GPU 版）：下載 qwen3_tts_1_7b_customvoice_q8_0（2.7 GB）到 .audiocpp/models，並發現這台開發機其實有 RTX A5000（先前 TODO 記成「沒有 GPU」是沒查就寫的）。GPU 實測 2.68×（15 字）～4.74× 即時（65 字），同機 CPU 0.50×，快 9～12 倍，一頁 30 秒旁白從一分鐘降到 6～11 秒；短句倍速較差是因為 CLI 每次呼叫都重載模型（約 2 秒），這筆固定成本會乘上段數。建置門檻比「有裝 cmake／編譯器」嚴格得多，而 Ubuntu 20.04 三項全不合格：CMake 要 3.20（系統 3.16）、libstdc++ 要 11（src/framework/debug/trace.cpp 用浮點版 std::to_chars，系統 GCC 9.4，apt 最高只有 g++-10，兩個都不夠）、CUDA Toolkit 要 12.0＋驅動要 525（系統 11.5／495）。第一次建置一路編到 258/704 才報 std::chars_format 未宣告——因此把檢查搬到 clone 之前，不先問的代價不是失敗而是編了十幾分鐘才失敗。cmake／CUDA 比版本號，編譯器則是編一小段程式來問（clang 報自己的版本卻用系統那份 libstdc++，比版本號會判錯），且 $CXX 優先於 /usr/bin/c++——「另外裝一份新 GCC」正是失敗時印的解法，而 cmake 認的就是 $CXX。CUDA／驅動不足只降級成 CPU 建置（比照執行期 GPU 退回 CPU）；驅動這項特別值得事先攔，它編得起來卻在啟動時丟 CUDA driver version is insufficient，等於花 GPU 的建置時間換 CPU 的速度。文件補上這台機器走通的配方（CUDA 12.4 runfile 裝進 $HOME、conda-forge GCC 12、升驅動時 apt 解不開依賴的解法：495 來自 NVIDIA local repo，cuda/cuda-drivers 這些 meta 套件把它釘死，要一併移除，而 cuda-toolkit-11-5 不在清單內故 /usr/local/cuda-11.5 保留）與兩個雷（--build-dir 一定要是 build，否則執行檔落在 build/linux-cuda-release/ 而安裝腳本找不到、下次啟動再編一次；-static-libgcc 不能加，libcublas.so 要 libgcc_s 的 _Unwind_*）。.env 已填 AUDIOCPP_TTS_BIN/MODEL/FAMILY/BACKEND=cuda 與 vivian/ryan，刻意沒動 TTS_PROVIDER。驗證：bash -n、後端 tsc、audiocpp 三檔 60/60（新增 8 組）。未 merge 回 master（僅更新本 TODO） | feat/audiocpp-gpu-build-prereqs |
| 2026-08-11 | 加上 qwen3 VoiceDesign，並讓「自訂」聲音可以上傳參考音檔（使用者要求，含「自動使用 Voice Design 模型」）：三個 qwen3 套件不是同一個模型的三種模式——CustomVoice 不能複製、Base 沒有內建講者、VoiceDesign 只認 --task vdes，所以「選哪個聲音」與「用哪個模型」本來就是同一個問題。聲音欄位現在同時決定套件與 task（內建講者→CustomVoice/tts/--speaker、參考音檔→Base/tts/--voice-ref、Voice Design→VoiceDesign/vdes/--instruct）；三個套件並排在同一個 models 目錄、目錄名只差一個字，因此設定裡只要填一個路徑，另外兩個推導得出來，缺哪個會在合成前擋下並附下載指令。Voice Design 用哨兵值而非多一個開關（它是這個欄位本來就在問的問題的第三個答案，多一個布林值會允許「voice=vivian 且 design=on」這種無意義狀態），該模式下人設就是聲音，人設空會事先擋下，server 模式則講明 /v1/audio/speech 沒有指定 task 的欄位。上傳補上一直缺的那一半（欄位一直收得了路徑，但在這台機器以外沒人生得出檔案）：轉成單聲道 24 kHz WAV、截到 30 秒、存在 accounts/<帳號>/voice-refs/。實測抓到上游文件的錯：Base 只給 --voice-ref 會失敗（Qwen3 voice clone ICL mode requires reference text），而上游把 --reference-text 標成 optional；逐字稿因此存在音檔旁邊（<clip>.wav.txt）而不是設定欄位（它屬於音檔，兩位講者共用同一個音檔不該打兩次），上傳時先用 Whisper 自動辨識、設定頁可校對。順帶修掉試聽 API 的 voice 限長 64 字元，否則上傳後的絕對路徑一律被擋。實測（A5000）：VoiceDesign 6.16 秒音檔/1.51 秒＝4.08× 即時；語音複製 3.92 秒/5.38 秒＝0.73×；試聽 Voice Design 回 108 KB AAC；兩條錯誤路徑（沒逐字稿、人設空）回的是中文說明。另發現既有問題（master 同樣重現、與本次無關）：backend/test/tts-preview.test.ts 三個 case 全過但跑完行程不結束，整套 npm test 會卡在那裡。驗證：前後端 tsc、vite build、前端 925/925（新增 3）、後端 audiocpp 四檔 73/73（新增 11）。已 merge 回 master | feat/audiocpp-voicedesign-and-voice-upload |
| 2026-08-12 | 修好 audio.cpp 沒有告知語言的問題（使用者回報「產生的語音變成廣東話」）：我們從來沒送過語言，模型只能從文字自己猜，而中文猜錯的下場就是整份簡報被唸成廣東話——簡報的內容語言一直在 runtime 設定裡，只是沒被傳下去。qwen3 收的是英文單字而不是 BCP-47 標籤（--inspect 回報 Auto/chinese/english/french/german/italian/japanese/korean/portuguese/russian/spanish），所以 zh-TW 對它沒有意義，要翻成 chinese。只對「知道它語言字彙」的家族送：寫法各家不同（PocketTTS 甚至走 --load-option），送錯值是每一段都失敗的 CLI 錯誤，比原本讓模型猜更糟；其他家族要指定就填 AUDIOCPP_TTS_LANGUAGE，原樣送出，填 Auto 等於要回修正前的行為。語言在 settings 解析時算一次，CLI 的 --language 與 server 的 body language（app/server/runtime.cpp 讀得到）共用同一個值，否則同一份簡報會因為走哪條傳輸而唸成不同語言。驗證：以這台機器的實際帳號設定（zh-TW＋qwen3_tts）解析出 chinese、命令列帶 --language chinese，走完整 synthesizeAudioCppSpeech() 產出 257 KB 音檔；後端 tsc、audiocpp 四檔 76/76（新增 3）。已 merge 回 master | fix/audiocpp-language |
| 2026-08-12 | 找出並修好「VoiceDesign 產生的語音是廣東話」（使用者回報，接續上一條的語言修正）：先補上 --language 之後仍然是廣東話，於是逐一分離變因——CustomVoice 的九個講者（含英語講者 ryan）唸同一段繁體文本全是普通話，所以講者與 --language 都不是原因；固定 seed 跑兩次繁簡對照後確認：同一句話、同一個指令、同一個 seed，繁體出來是廣東話、簡體出來是普通話。在指令裡寫「說標準普通話」/standard Mandarin/no Cantonese accent 都無效——決定口音的是字體不是指令。這是 VoiceDesign 這個套件的特性（CustomVoice 讀同樣的繁體是普通話），所以改寫只套用在 design 模式：送進模型的文字先轉簡體（opencc-js），而字幕、逐字稿與所有存下來的東西維持簡報自己的繁體原文——這是發音提示不是翻譯。新增 AUDIOCPP_TTS_SIMPLIFY_CHINESE=auto|on|off，因為模型的毛病下一個套件未必一樣、上游也可能修掉。過程中也確認 Whisper 分不出粵語與國語（都標 chinese），所以語言判定只能靠聽。驗證：CLI 傳輸測試直接斷言送到行程的位元組（vdes 收到「今天我们要谈…」、內建講者仍收到「今天我們要談…」），加上走這個帳號真實設定的 synthesizeAudioCppSpeech() 實跑 276 KB；後端 tsc、audiocpp 四檔 78/78（新增 2）。注意：這個 commit 是在合併上一條之後、未切回分支的情況下直接落在 master 的，事後補建了同名分支指向它 | fix/audiocpp-voicedesign-cantonese |
| 2026-08-12 | 讓聲音固定下來：固定 seed ＋把 Voice Design 的聲音凍結成音色（使用者回報「每一次產生的聲音都不太一樣」）：「聲音會變」其實是兩個問題，只有一個是隨機性。audio.cpp 每次都重新取樣，所以同一頁重新生成會有些不同——新增 AUDIOCPP_TTS_SEED（空＝維持隨機），送到 CLI 的 --seed 與 server 的 request option，實測同 seed 同文字連跑三次 MD5 完全一致。但 seed 修不了第二個問題：VoiceDesign 是每一段都依人設重新設計聲音，seed 只鎖得住「同一段文字」，換一頁文字不同音色就會飄（三段同 seed 的不同文字，使用者聽得出其中一段不一樣），而取樣參數救不了這件事，因為根本沒有一個「存起來的聲音」可以一致。因此新增「把這個聲音存成固定音色」：用目前的人設唸一段固定的話、存成參考音檔（逐字稿一併寫入，不必再辨識——我們本來就知道唸了什麼），並把聲音欄位換成該路徑，這同時把合成切到 Base 複製套件；之後每頁都複製同一段音色，簡報就只有一個音色來源。凍結用的那句話是刻意設計的：夠長（複製取的是幾秒語音的音色）、在 30 秒截斷上限內（免得產了又被切掉）、且是簡體（VoiceDesign 本來就必須餵簡體，而存下來的逐字稿必須與音檔內容一致）。實測：凍結產出 15.4 秒音色檔，再用它合成兩段不同文字都成功。驗證：前端 tsc＋vite build＋925/925、後端 tsc、audiocpp 四檔 80/80（新增 2）。已 merge 回 master | feat/audiocpp-seed-and-freeze-voice |
| 2026-08-12 | 參考 [open-slide](https://github.com/1weiho/open-slide) 做「React 投影片頁」（使用者要求）：先寫 [`docs/react-slide-design.md`](docs/react-slide-design.md) 再依文件實作。核心判斷是**投影片是 JPG 這件事本身就是問題**——改一個字要重跑一次整張圖、等幾十秒、付一次費用，而且旁邊那些沒要動的地方也會跟著變；改成 React 元件之後頁面是有結構的，才談得上「只改這一塊」。新增第四種 `render_type='react'`，但**頁面原本的 JPG 一律留著**：縮圖、封面與所有匯出路徑都以 `<img>` 為前提，沙箱也可能跑不起來，留著圖那些路徑就不會壞、壞掉時也還有東西可看。JSX 在後端用 esbuild 編譯（原始碼與編譯結果各存一份），因此前端不必背 @babel/standalone、語法錯誤在**儲存當下**就回報（而不是等使用者打開才炸），AI 生成也才有「編譯不過就重試一次」的明確判準。執行沿用 custom-script 動畫的隔離模型（`sandbox="allow-scripts"`、無 allow-same-origin、程式碼與覆寫走 base64），React 走自家 `public/vendor/` 的 UMD 檔而不是 CDN，離線機器照樣能用。三件讓人不必看程式碼就能用的事：(1) 整份簡報共用 16 個固定 CSS 變數的主題——換主題不動任何一頁的程式碼，而固定的 token 清單讓主題不會變成任意 CSS 注入點；(2) 畫面上的文字與 CSS 編輯存成**以元素結構路徑為 key 的覆寫**而不是改程式碼，所以重新生成與手動微調可以並存、也都能還原，CSS 限 31 個屬性白名單並過濾 `url(`／`@import`／`expression(`／`javascript:`；(3) 背景圖走既有圖片供應商（金鑰、失效轉移、費用記錄全部照舊），prompt 強制「不要有文字、中央留白、配合主題色」並自動配可調濃度的遮罩，否則前景文字會被背景吃掉。主題 token、背景與覆寫都用 postMessage 推進沙箱，只有程式碼改變才重建 iframe——否則拖一次遮罩滑桿就會重新掛載 React。複製簡報與 ZIP 匯出/匯入一併帶上新欄位與 `react-slides.json`，否則匯出再匯入會默默變回一般投影片。已知缺口（設計文件 §9、§12）：匯出 PDF/PPTX/影片用的仍是舊 JPG，React 頁的實際畫面還進不了匯出檔。驗證：前端 tsc＋vite build＋939/939（新增 13）、後端 tsc＋reactSlide 21/21（新增 21） | feat/react-slide-pages |
| 2026-08-12 | React 投影片頁第二輪（使用者要求）：(1) 把「轉成 Notebook」按鈕換成**更改頁面類別對話框**——頁面型別變成三種之後，單向的「轉成 X」按鈕就不成立了，使用者要問的是「這一頁該是什麼」，而答案必須包含換回來；三個方向各自呼叫該型別自己的端點，過程中不刪任何東西（JPG、`.ipynb`、React 程式碼都留著），切成 React 頁存的是該頁已有的程式碼（沒有就用預設骨架），因此切換本身不花 LLM。(2) **重生時 React 頁重寫程式碼而不是重畫圖**：這種頁面的畫面就是程式碼，重畫 JPG 等於花一次圖片費用產生一張這頁不會顯示的檔案、真正的投影片卻原封不動；重寫餵的是簡報大綱（每頁一行、★標記本頁）＋本頁完整逐字稿＋使用者提示詞，大綱是必要的，否則每頁都會被當成整份簡報唯一的一頁來寫；刻意不把舊程式碼餵回去，因為重生的語意是「依現在的逐字稿重做」。(3) 修好使用者回報的**「React 頁畫面看不到」**：資料、API、沙箱全部正常，問題在版面——圖片頁外框是 `inline-block`（讓外框貼齊圖片），而 iframe 容器要 `width:100%`，互相等待的結果是寬度 0，投影片「在 DOM 裡、畫面上看不到」；改為明確 `display:block`＋寬度，縮放同時看兩軸（只看寬度的話播放器一限高就溢出被裁）並置中。驗證：用 Playwright ＋系統 Chrome 開實際簡報第 13 頁，確認修正前空白、修正後正確顯示；前端 tsc＋vite build＋938/938、後端 tsc＋reactSlide 兩檔 25/25（新增 4）。註：後端完整套件在本機會實際去打 OpenAI（測試金鑰 401 後重試）而長時間卡住，屬既有狀況，故只跑相關子集 | feat/react-slide-pages |
| 2026-08-12 | React 頁點選模式浮動「元素編輯」面板（使用者要求）：點選模式一開就浮出置頂面板，點到的元素直接在裡面改文字與 CSS。做成可拖曳、可收合的面板而不是 modal——modal 會蓋住使用者正在點的那張投影片，而每一次調整都要對著投影片本身判斷。面板依常用程度排序（文字 ＋ color／background-color／font-size／font-weight／text-align／padding／border-radius／opacity，各給合適的控制項 ＋ 其他已調整屬性 ＋ 任意屬性下拉），而不是把 31 個白名單屬性全攤開——那種面板沒有人會讀。每個控制項顯示元素的**實際值**（有覆寫用覆寫、否則用沙箱回報的 computed），只有真正動過的才寫回設定，已覆寫者以 `•` 標示可單獨還原；編輯區抽成共用元件，分頁內與浮動面板共用同一份，不會走針。色票需要把 computed 的 `rgb(...)` 轉成 `#rrggbb`（`<input type="color">` 只吃 hex，餵 rgb 會靜默變黑），全透明與漸層則不顯示色票——假的黑色方塊比沒有更糟。驗證：Playwright ＋系統 Chrome 實跑——開點選模式→面板浮出→點標題→面板顯示 `<h1> · 0/0` 與各屬性→改 color 為 #ff3366→沙箱內 h1 的 inline style 立刻變成 `color: rgb(255,51,102) !important`、畫面上標題同步變色；前端 tsc＋vite build＋946/946（新增 8） | feat/react-slide-pages |
| 2026-08-12 | 修好使用者回報的「click 元素後元素編輯面板沒有改變」：先在沙箱與父視窗兩端各裝探針，確認 trusted 的真實點擊進得到 iframe、`ms-slide-select` 也確實送達父視窗——所以問題不是點擊本身，而是三個各自都會讓它**無聲失效**的環節（失效時畫面毫無回饋，看起來就跟壞掉一樣）：(1) 點到沒有 `data-ms-path` 的地方（卡片留白、段落裡的 `<strong>`）原本直接忽略，改用 `closest('[data-ms-path]')` 選最近的可選元素；(2)「開啟點選模式」靠 postMessage 推進沙箱，iframe 若比父層 listener 早載入完成那則訊息就沒人接，之後點什麼都沒用——初始狀態改為同時烘進 srcdoc 的 `<body class="ms-inspect">`，且 iframe `onLoad` 也標記 ready，不再只依賴沙箱送上來的 ready；(3) 手寫標註畫布與選取框覆蓋整個舞台，點選模式開啟時整層改 `pointer-events: none`。另外全螢幕的 SlideRenderer 根本沒接 `inspect`/`onSelect`（面板浮得出來但點了沒反應），面板 z-index 也提高到全螢幕覆蓋層之上。驗證：Playwright 實跑——點標題選到 `<h1> · 0/0`、點投影片空白處選到最外層容器 `path 0`（修正前完全沒反應）；前端 tsc＋vite build＋948/948（新增 2） | feat/react-slide-pages |
| 2026-08-13 | React 頁三則使用者回報的修正＋一個新功能：(1) **AI 背景圖產生了卻沒顯示**——檔案有、生成成功，但背景圖端點要 session cookie，而沙箱是 opaque origin：`about:srcdoc` 無法解析相對網址，給絕對網址也是跨站子資源請求、不帶 cookie，於是 403、默默沒有背景；改成背景畫在**沙箱外面**（父文件、iframe 之下），沙箱在有背景時保持透明，`hasSlideBackground()` 集中判斷「有沒有背景可畫」（選了圖片但還沒產生／選了純色卻沒顏色都算沒有，否則會用透明蓋掉主題底色）。(2) **面板配色沒跟主題**——原本混用硬編碼 `slate-*` 與語意 token，只有一種主題下正常，屬性標籤在另一種主題淡到看不見；改為只用 `surface`／`text`／`muted`／`border`／`primary`／`danger`，對比由既有 `contrastRatio.test.ts` 把關。(3) **編輯區可分離成浮動視窗**（新功能）：分頁列最右加 `⧉`，整區變成可拖曳、可縮放的視窗，視窗標題列與分頁列各有 `⤓` 靠回原位，原位置留可點擊提示；位置大小存 localStorage，因為合適的擺放取決於使用者的螢幕。驗證：真實瀏覽器——背景圖請求 200 且投影片渲染在圖上、面板在 light/dark 各截一張確認可讀、分離後拖曳 (80,120)→(280,217) 並成功靠回；前端 tsc＋vite build＋950/950（新增 4） | feat/react-slide-pages |
| 2026-08-13 | 修好「點選元素編輯又不行了」：一般狀態與編輯區分離狀態下實測點擊都正常，所以問題不在點擊，而在**點選模式會被分頁切換偷偷關掉**——`inspect` 綁在「React 分頁是否開著」上（強制關閉的 effect ＋ 面板顯示條件 ＋ 傳給 renderer 的 prop 共三處），於是切去看一眼逐字稿、或任何改到 editTab 的操作（在分離出去的浮動編輯視窗裡尤其容易發生），點選模式就無聲關閉，體感就是「這功能隨時會莫名其妙失效」。使用者明確開的東西應該開到他自己關掉為止：改成只有「這一頁不是 React 頁」才強制關閉（那時沒有沙箱可點），換頁只清掉選取。驗證：重現該情境——開點選模式→切到逐字稿分頁→面板仍在→點投影片仍選得到元素（修正前面板會消失且點擊無效）；前端 tsc＋vite build＋950/950 | feat/react-slide-pages |
| 2026-08-13 | 修好使用者回報的「還是不行」：點選元素在 docked 狀態一切正常，問題出在**編輯區分離之後**——浮動視窗預設開在 (80,120)、900×600，正好蓋住整張投影片，於是每一次點擊都被它接走（`elementsFromPoint` 最上層是那個 `<section>` 而不是 iframe），畫面上完全沒有任何跡象說明為什麼點不到。兩個修正：(1) 分離時**從原地浮起**——以編輯區當下的位置與寬度作為初始值，並夾在畫面內、下方空間不足時往上移，視窗因此出現在投影片下方（實測 y 從 120 變成 656）而不是壓在上面；(2) 開啟點選模式時若視窗仍與投影片重疊，自動把它移到投影片下緣——使用者剛按下「點選模式」，意圖毫無疑問，沒有道理讓他去跟一個會吃掉所有點擊的視窗搏鬥。驗證：以「會遮擋的既有位置」重現失敗（sandbox 收不到任何點擊）→ 修正後同一情境點擊命中 iframe、面板顯示選取；分離預設位置、拖曳與靠回原位皆重測通過；前端 tsc＋vite build＋950/950 | feat/react-slide-pages |
| 2026-08-13 | 依使用者回報的兩個線索（滑過投影片**有**藍色外框、但元素編輯面板**完全沒出現**）定位：藍框來自沙箱內的 hover CSS，代表點選模式確實開著、指標事件也通得到 iframe，所以問題不在點擊而在**面板沒被畫出來**。兩個修正：(1) 面板改用 `createPortal(..., document.body)`——`position: fixed` 其實是相對於「最近一個有 transform／filter／backdrop-filter 的祖先」而非視窗，只要面板上方任何一層有這類屬性（對話框背景、轉場動畫都會），視窗就被定位進那個元素的座標系，可能整個跑到畫面外，而畫面上不會有任何線索；(2) 拿掉「這一頁不是 React 頁就不顯示面板」的條件——它會產生一模一樣的症狀（模式開著卻沒有視窗證明它開著），改成一律顯示並在面板內用一行說明。另外面板現在會自報「第 N 頁 · 頁面型別：react」，把「系統認為現在是什麼狀態」直接放到畫面上，下次不必再靠猜。驗證：分離＋遮擋情境實跑，面板存在且點擊後內容為「第 13 頁 · 頁面型別：react ／ `<h1> · 0/0` ／ 各屬性控制項」；前端 tsc＋vite build＋950/950 | feat/react-slide-pages |
| 2026-08-13 | 針對「點了元素面板不變」再修一輪，並把診斷做進畫面：先用 Playwright 逐一排除——一般版面、編輯區分離、分離視窗壓在投影片上、CPU 降速 20 倍（想逼出 React 18 排程 commit 落在 rAF 之後的競態）四種情境全部都選得到元素，等於**我這台機器重現不出來**，那就不該再靠猜。於是兩手並進：(1) 穩健性——路徑指派與覆寫套用改由 `MutationObserver` 在元件 DOM 變動時重跑（原本只在單一 `requestAnimationFrame` 跑一次；真的踩到時症狀正是「hover 有藍框但點擊無效、既有覆寫也沒套上」），點擊當下若仍無路徑再補一次；(2) 可觀測性——沙箱回報 `pathCount` 與最後點到的 tag，面板顯示「可點選元素：N · 最後點到：tag」，因為「N=0」與「點到了但找不到可選祖先」是兩種不同故障、症狀卻相同，現在一張截圖就能分辨。另外面板先前已改 portal 到 `<body>` 並一律顯示。驗證：降速 20 倍實跑，面板顯示「可點選元素：6 · 最後點到：h1」且選取成功；前端 tsc＋vite build＋950/950 | feat/react-slide-pages |
| 2026-08-13 | 補上 React 投影片頁最大的缺口：**把 React 畫面烘焙回頁面的 JPG**。匯出 PDF/PPTX/影片/SCORM、縮圖列與封面吃的都是 `<page_uid>.jpg`，在此之前它們拿到的是「這一頁還沒變成 React 頁之前」的舊圖——畫面上對、發出去的每一個檔案都錯，而且沒有任何地方會提醒。改用無頭瀏覽器渲染 1920×1080 JPEG 寫回 `image_path` 並重建縮圖，其餘功能因此**一行都不用改**。幾個判斷：用真的瀏覽器而不是 SSR/canvas 近似，因為投影片是真的 HTML/CSS 由真的排版引擎排出來的，近似會產生一張與使用者核可過的畫面不同的圖，那比圖有點舊更糟；烘焙文件是沙箱的**靜態版**（同畫布、同 token、同背景與覆寫，但沒有 inspector／postMessage／hover 外框，那些不屬於一張圖片）；React UMD 與背景圖都內嵌進文件（`setContent` 沒有 origin 可解析相對網址，而烘焙也沒有 session 去打需要驗證的背景圖端點，離線機器同樣能烘）；截圖等 `__msSlideReady`，因為 React 18 的 commit 是排程的、第一幀截圖會拍到空白頁。用 `playwright-core` ＋ 機器上的 Chrome（不下載瀏覽器），沒有瀏覽器的部署得到 424 `BAKE_UNAVAILABLE` 與明確訊息而不是堆疊——烘焙是加分項，沒有它頁面照樣渲染給觀眾看。存程式碼／存設定／AI 生成／生成背景後在背景自動烘焙（同一頁同時只跑一個、失敗只記 log 不影響存檔，讓存檔因為截圖失敗而失敗是更差的交易），另有「立即更新這一頁的圖片」按鈕。驗證：對實際第 13 頁烘焙產出 1920×1080、127KB 的 JPEG，背景圖、遮罩、主題字型與使用者的兩筆覆寫（青色首行、手動加的文字）全部正確重現，耗時約 1.9 秒；後端 tsc＋烘焙測試 9/9（新增）、前端 tsc＋vite build＋950/950 | feat/react-slide-bake |
| 2026-08-13 | 讓 React 頁的兩個轉換方向都不再讓畫面消失（使用者要求）：(1) **轉成 React 頁**時把原本的 JPG 複製成背景（`mode:'image'` ＋ 0.35 遮罩），否則轉換在視覺上等於把投影片清空——檔案還在、匯出讀得到，但畫面上原本的東西全不見了；刻意是**複製**而不是引用頁面 JPG，因為烘焙會把渲染結果寫回同一個 JPG，背景若指向它，每烘焙一次就把上一次的結果再疊進去一層。使用者若已自己選過背景就完全不動。(2) **轉回一般投影片**時先烘焙再還原（順序不能反：烘焙需要該頁仍是 React 頁），讓那張圖是使用者剛看到的 React 畫面而非變成 React 頁之前的舊圖；烘焙失敗只記 log，因為使用者要的是轉換本身。過程中順手釐清測試邊界：測試套件預設不啟動瀏覽器（`MAKESLIDE_TEST_ALLOW_BROWSER=1` 才實跑——一個 fire-and-forget 的瀏覽器會活過斷言、讓測試進程不結束，也讓套件相依於主機裝了什麼），自動烘焙另可用 `REACT_SLIDE_AUTO_BAKE=0` 關閉。驗證：新增 `react-slide-conversion.test.ts` 以 `app.inject` 建拋棄式簡報實測三件事——轉成 React 會產生背景快照且帶遮罩、既有背景不被覆寫、轉回時轉換必定成功（3/3）；前端 tsc＋vite build＋950/950 | feat/react-slide-conversion-visuals |
| 2026-08-14 | React 頁的「修圖套用到背景」與「區域文字轉 React 文字」（使用者要求，先寫規格書 [`docs/react-slide-image-to-text.md`](docs/react-slide-image-to-text.md) 再依規格實作）：(1) **修圖套用改寫到背景圖**——React 頁的 `<page_uid>.jpg` 是烘焙產物，下一次存檔就會被蓋掉，修好的圖會無聲消失；同時 inpaint 的**來源**在 React 頁也改讀背景圖，否則是在修一張已經含有 React 文字層的烘焙結果，修完再當背景，文字會出現兩次。(2) **區域文字轉 React 文字**：辨識選區的文字與樣式做成文字層，並把那塊像素從背景圖抹掉。文字**存成 `config.textLayers` 而不是寫進 `.slide.jsx`**——插入 JSX 要改動 LLM 寫的原始碼（脆弱），還會讓既有元素路徑位移、使所有覆寫失效，而且重新生成程式碼時會整段消失；當成 config 則像背景一樣活過重生，每一層都能單獨編輯或刪除。字級由**區域幾何**夾制（高度÷行數）：模型對字級的估計不可靠，而失敗是不對稱的——太大會溢出蓋到旁邊並被裁掉，太小只是留白多一點且一個控制項就能修，所以寧可略小。字型只能對應到主題的三種字體（heading/body/mono），因為我們沒有原圖的字型檔、沙箱也不能載外部字型——規格裡明講這個限制。辨識與抹圖**分開回報**（`erase: done/skipped/failed`）：辨識快又便宜、結果本身有價值，抹圖是生成式呼叫且會失敗，失敗時文字層保留、畫面上會看到兩份文字，這件事必須明說而不是回報成功；抹圖前備份背景，復原是一個按鈕。實作時踩到一個非直覺的坑：mask 的 `dest-out` 是用**來源**的 alpha 去減目標，挖洞的矩形必須是**不透明**的——用透明矩形會什麼都不減、mask 沒有洞、抹圖變成重畫整張背景；已用直接斷言像素 alpha 的測試把關。驗證：新增 `reactSlideTextExtract.test.ts`（11 項，含 mask 像素、字級夾制的四種情況、危險圖層被丟棄），React 頁相關測試序列跑 48/48、前端 tsc＋vite build＋950/950 | feat/react-slide-image-to-text |
| 2026-08-14 | 修好使用者回報的「第 14 頁產生失敗：`audiocpp_cli failed: Qwen3 custom voice prefill requires speaker`」：症狀的關鍵是**只有那一頁失敗**，同一份簡報其他頁都合成得出來。原因不在 audio.cpp 而在聲音回退鏈——`resolveSpeakerVoice` 對**沒有 `Speaker N:` 前綴的段落**（第 14 頁的講稿是單人旁白 `This is a test`）第一行就 `return deckVoice` 直接結束，完全跳過講者設定；而這份簡報的 `tts_voice` 是空的（另一份是殘留的 Gemini `Kore`，對本機模型不可用一樣會被丟掉），於是這一段帶著空聲音進到合成。其他頁有 `Speaker 1:`／`Speaker 2:`，回退鏈走得到全域的 `vivian`／`ryan`，所以正常。Qwen3-TTS CustomVoice 沒有預設講者，少了 `--speaker` 就以那句英文中斷，而訊息裡既沒有頁碼也沒有「是哪個設定」。修法分兩層，因為只做一層都還留著「帶著空聲音抵達合成」的路徑：(1) 無前綴段落在簡報聲音為空或是別家音色名時，往下退到**講者 1**（簡報的、再來是全域的）——單人旁白就是這份簡報的主講者，而講者 2 不會被借用；(2) `audioCppEffectiveVoice` 在 `qwen3_tts` 家族仍然什麼都沒有時補上內建講者 `vivian` 並記一筆 warn，放在 `synthesizeAudioCppSpeech` 這個唯一入口，因此 server 模式（同樣要 speaker）自動一起適用。順手把散在四處的 `startsWith('qwen3_tts')` 收成 `isQwen3TtsFamily`。驗證：先用本機真實 CustomVoice 套件重現——不帶 `--speaker` 直接跑 CLI 得到與回報一字不差的錯誤，修正後以同樣的空聲音、同樣的文字實跑 `synthesizeAudioCppSpeech()` 產出 73 KB 音檔並印出 fallback 警告；後端 tsc、audiocpp 與 synthesize-audio 四檔 129/129（新增 2）。文件 `docs/audiocpp-local-tts.md` §9 一併補上這兩條規則 | fix/audiocpp-missing-speaker-voice（已 merge 回 master 與 feat/react-slide-image-to-text） |
| 2026-08-14 | 修好使用者回報的「輸出語言設成英文，但圖片和逐字稿都還是中文」：設定本身沒問題——帳號的 `CONTENT_LANGUAGE=en` 確實存下來也讀得到，證據是同一份簡報的**標題是英文**（標題那條路徑沒有相衝突的指示）。輸的是底下的 prompt：逐字稿的模板是「用中文寫、內容也在講中文」——開頭 `你是一位專業的中文簡報講師`、編號規則裡再寫一次 `使用繁體中文`、還要求 `台灣用語`，而每一頁的 user message 更直接寫著 `輸出語言：zh-TW（繁體中文）`，那個值來自 `OPENAI_SCRIPT_LANGUAGE`（operator 層級的 env，與帳號設定無關）。在這一整套後面補一行【輸出語言】是贏不了的，何況 user message 離任務更近、衝突更直接。圖片那邊則是**完全沒有語言規則**：`buildImagePrompt` 整份是中文，頁面文字也是中文，生圖模型自然照抄。修法是把語言變成模板變數，並讓所有組 prompt 的地方都從同一處（`services/contentLanguage.ts`）取值：(1) 8 個逐字稿模板改用 `{{language}}`，中文專屬的規則（轉場詞、台灣用語）移進 `{{language_notes}}`——英文時它說的是相反的事，並註明上面規則裡的中文例子只示範**格式**；刻意維持單一模板而不是中英各一份，因為那些例子教的是標記與 JSON 形狀，不隨語言改變。(2) 每頁 user message 與單頁改寫改用帳號設定；`OPENAI_SCRIPT_LANGUAGE` 直接移除，因為除了一行開機 log 之外已經沒有人讀它。(3) 英文另外補上「字數指的是字元數不是單字數」——否則模型看到「約 350 字」會寫出 350 words，長度差好幾倍，該頁語音會蓋過投影片。(4) 整份重寫（deck rewrite）原本一個字都沒提語言，而它會把每一頁重寫一遍，等於把生成階段的成果又推回中文。(5) 圖片：`buildImagePrompt` 收語言並把規則放在它所管的頁面文字**之前**，大綱步驟（title/bullets，正是後來被引用成頁面文字的東西）也在前一步就先定語言。驗證：用這個帳號的真實設定（`CONTENT_LANGUAGE=en`、gpt-4o-mini）實跑一次——餵中文頁面文字、拿回英文逐字稿且語氣標記格式正確；後端 tsc、新增 `content-language.test.ts` 7 項（模板不得再自己寫死語言、兩種語言都要 render 乾淨、system 與 user message 必須一致）加上 image/prompt-template 相關 36/36。注意：圖片端只驗到 prompt 內容，沒有實際生圖（會產生費用並覆蓋既有圖片）；另 `scripts-txt`、`prompt-text-limit` 兩個測試檔在本機會實際打 API 而卡住，修改前後皆然 | fix/content-language-en（已 merge 回 master 與 feat/react-slide-image-to-text） |
| 2026-08-14 | 修好使用者回報的「點到的元素又不能編輯了」——這是前一次改動造成的回歸，而且是**面板自己的診斷抓到的**：畫面上寫著「可點選元素：6 · 最後點到：div!」，結尾的 `!` 正是「點到了但找不到可選祖先」。原因是新加的文字層容器 `#ms-text-layers` 覆蓋整張畫布（`position:absolute; inset:0`）且疊在元件之上，於是每一次點擊都落在它身上。修法：容器 `pointer-events: none`，只有裡面的文字層本身 `pointer-events: auto`。順帶一提，這次從回報到定位只花一次來回——上一輪加進面板的自我回報（可點選元素數／最後點到什麼）正是為此存在。驗證：Playwright 實跑，點標題選到 `<h1> · 0/0`、點空白處選到最外層容器；新增測試直接斷言沙箱文件裡的 `pointer-events` 規則；前端 950→952/952 | feat/react-slide-image-to-text |
| 2026-08-15 | 修好使用者回報的 `400 Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.`（發生在 React 頁的「區域文字轉 React 文字」，但其實**每一個 LLM 呼叫**都會中）：挑選這兩個參數的判斷寫的是 `startsWith('gpt-5.5')`，而這個帳號的模型是 **gpt-5.6**——一個小數點的版本差就掉出唯一被認得的字串，於是請求在送出前就注定拿到 400。同一個函式也決定要不要送 `temperature`（GPT-5 家族一律拒絕），所以那會是下一個 400。修法分兩層，因為「列舉模型名稱」這件事保證還會再過期，而這個 bug 正是它過期的樣子：(1) 改成**依家族**比對（`gpt-[5-9]…` 與 o 系列 `o1`/`o3`…），並先去掉供應商前綴，讓 OpenRouter 那種 `openai/gpt-5.6` 也認得；(2) **從 400 本身學**——錯誤裡指名 `max_tokens`／`max_completion_tokens`／`temperature` 時，就記下相反的形狀並把同一個請求重送一次，每個模型只學一次（快取在行程內），因此未來冒出來的新家族代價是「一次多餘的呼叫」而不是「整個功能停擺」；JSON 與串流兩條路徑都套用，串流的修復發生在第一個 token 送出之前，呼叫端看不到。順手修掉另一個雜訊：`fetch` 會自行解掉它認得的 Content-Encoding 但**保留 header**，所以回應可能寫著 `br` 卻交給我們純 JSON，手動的 brotli 補救因此每一次呼叫都失敗並印一則 WARN——body 已經是 JSON 就不再嘗試（真的沒解碼的還是走補救，真的失敗仍會警告）。驗證：用這個帳號真實的 gpt-5.6 實跑——形狀解析為 `max_completion_tokens` 且不送 temperature，實際呼叫正常回覆（修正前是 400），brotli 警告也不再出現；後端 tsc、新增 `chat-param-shape.test.ts` 6 項（家族比對、舊模型不受影響、從 400 學一次且不重複學、無關錯誤不誤判、實際送出的參數、修復後重送）、`ai-tool-loop` 3/3 | fix/gpt5-max-completion-tokens |
| 2026-08-15 | React 編輯模式的「刪除元素」（使用者要求：可以用 Del 鍵，也可以用元素編輯器上的按鈕）：原本元素編輯只能改「說什麼」和「長什麼樣」，不能把它拿掉——生成器多給的一個標題或一個空容器，只能回去改程式碼，而那正是覆寫機制存在的目的。因此刪除做成**另一種覆寫**（`hidden: true`）而不是改 JSX：從原始碼刪等於改寫 LLM 寫的程式、會讓後面每一個元素路徑位移（使用者其他的調整全部失效），而且重新生成時元素又會回來；當成覆寫則像背景一樣活過重生，而且是**一筆可以還原的紀錄**。刪掉的元素在播放與烘焙（也就是匯出 PDF/PPTX/影片實際用的那張圖）裡是真的不見，但**在點選模式下仍以淡色虛線顯示**——否則點錯了就只剩覆寫清單能救，元素本身永遠選不回來。這也決定了實作方式：旗標放在 attribute 上、由點選模式的規則以特異性壓過它，而不是用 inline `display:none !important`（那個沒有任何樣式規則蓋得過）。三個入口共用同一個動作 `deleteReactSelection()`，免得它們對「現在選到的是文字層還是元素」各有答案：(1) **沙箱裡按 Del**——點投影片元素會把焦點放進 iframe，而 opaque origin 讓父視窗看不到它的鍵盤事件，所以沙箱自己攔下來再 postMessage，否則「選完馬上按 Del」這個最自然的動作完全沒反應；(2) **應用層按 Del**（焦點在面板上時）；(3) 元素編輯器裡的 🗑 按鈕，刪除後變成「還原這個元素」。兩個 handler 都不會從 input／textarea／select／contenteditable 手上搶走這個鍵。另外修掉一個順手發現的問題：`hidden` 若用 `z.boolean()` 嚴格驗證，一筆手改壞的值會讓**整份 config**退回預設（連背景、文字層、其他覆寫一起消失），改成與 `styles` 一樣寬鬆、在 sanitize 時才收斂成真布林。驗證：用真實 Chrome 跑實際的沙箱文件——點選模式關閉時元素 computed 為 `display:none` 且高度 0；開啟時可見、opacity 0.28，且 `elementFromPoint` 仍命中它的路徑（代表選得回來、還原得了）；沙箱內按 Del 確實送出 `ms-slide-delete-request`；在輸入框裡按 Del 什麼都不送。前端 tsc＋958/958（新增 6）、後端 tsc＋reactSlide/bake/text-extract 44/44（新增 1）。註：`react-slide-conversion.test.ts` 在本機會逾時，修改前後皆然 | feat/react-slide-delete-element |
| 2026-08-15 | 改成「所有修改都同步進 JSX 程式」（使用者要求：不要再維護額外的覆寫層；程式碼是所有修改最終儲存的位置，LLM 重生時元素不見就是不見，靠版本系統還原）：先確認可行性關鍵——這台機器上實際存在的 20 個 `.slide.jsx` **全部是靜態 JSX 樹**（沒有 `.map()`、條件渲染、fragment、自訂子元件），而「DOM 位置路徑 ↔ 原始碼節點」的對應只有在靜態樹上才成立。即使如此仍**換掉定位方式**：儲存時為每個 JSX 元素注入 `data-ms-id`，runtime 改用 id 而不是位置路徑——位置路徑只在程式碼沒動過時有意義，而現在每一次編輯都會動程式碼。改寫採**來源片段替換**而不是從 AST 重新輸出：一個字的修改必須讀起來就是一個字的 diff（對手改程式碼的人如此，對現在要靠它當還原機制的版本歷史更是如此），文字替換也刻意保留前後縮排。新增 `PATCH .../react-slide/edits`：一批修改對同一次 parse 解析出的位置一起套用，因此兩個修改不會互相位移；對不到元素的修改**回報在 `skipped` 而不是靜默丟掉**（面板還顯示著、儲存卻悄悄沒生效，比明講失敗更糟）。編輯過程仍維持現在的手感——拖滑桿即時改 DOM、不重編譯，但那份東西降級為**未儲存的暫存**，按儲存時寫進程式碼並清空。安全性上這是使用者輸入第一次變成**程式碼**而不是資料，所以除了既有的 CSS 白名單與安全值檢查，寫進 JS 字串字面量時再轉義一次（含 U+2028/U+2029）。同時補上 `.slide.jsx` 的版本歷史（history／versions／restore，沿用既有的版本對話框，多認一種類型）——這是使用者「靠版本系統還原」的前提，先前**並不存在**（存程式碼的路徑根本沒有 commit，版本 API 也只涵蓋圖片與逐字稿）；還原會重新編譯，因為沙箱實際跑的是 `.slide.js`。驗證：對這台機器上全部 20 個真實 `.slide.jsx` 各跑一次「改文字＋改樣式＋刪元素」，20/20 改寫後都能重新編譯且結果正確；再用真實 Chrome 跑完整迴圈——原始碼裡的 id 確實傳到 DOM、點擊解析得到該 id、改寫套用、重新編譯後畫面顯示新文字與新顏色。後端 tsc＋reactSlide 系列 55/55（新增 13）、前端 tsc＋958/958。**尚未搬進 JSX**：從背景圖抽出來的文字層仍是 config、仍畫在自己的圖層 | feat/react-slide-edits-in-jsx |
| 2026-08-15 | start.sh 改成「差異放 .env、腳本人人共用」（使用者要求）：起因是這台機器上的 start.sh 被改過才跑得動（`set -euo pipefail` 被註解掉），而**改過的 start.sh 沒辦法跟著 git 走**——每次 pull 都衝突，別人也看不到這台機器到底不一樣在哪。先查根因：在嚴格模式下實跑 `--backend-only`（含 audio.cpp 檢查、Jupyter、後端 listening）與 `--frontend-only`（Vite 起來）兩條路徑都**沒有中斷**，也就是那一行現在已經不需要註解掉了。改法是把所有「這台機器不一樣」的東西變成 .env 設定：`START_MODE`／`START_PORT`／`START_DEV`／`START_HTTPS`（含三個憑證路徑）／`START_FRONTEND_BUILD_WATCH`／`START_SKIP_NVM`／`START_STRICT`，優先序是環境變數 → .env → 內建預設，而命令列參數壓過三者（機器可以有自己的預設，又不失去臨時改一次的能力）。嚴格模式恢復預設開啟並改成**設定**而不是「自己去註解掉那一行」——只有在這台機器 source 進來的腳本（某些 nvm/conda 版本）本身與 `set -u` 衝突時才需要關。`read_env_var` 因此要前移到檔案最上面（預設值都依賴它），後面那份重複定義刪掉。驗證：`--help` 列出這些設定；把 `START_MODE=frontend`／`START_PORT=8899` 寫進 .env 後實跑，確實以 frontend 模式跑在 8899；再確認 `--frontend-only` 仍壓得過 .env 裡的 `START_MODE=backend` | feat/start-sh-env-driven（已 merge 回 master） |
| 2026-08-15 | 把「背景圖抽出來的文字層」也產生進 JSX（使用者要求，接續上一輪）：這是最後一個還活在程式碼旁邊的東西——辨識出來的文字原本是 config 裡的一筆、畫在自己的圖層上，JSX 根本不知道它存在。現在直接插進根元素，成為一個帶 `data-ms-id` 的絕對定位 `<div>`，從出現的第一刻起就跟其他元素一樣可編輯、可刪除、進得了版本歷史。設計文件當初選 config 的理由（重生時保留、不影響元素路徑）在新模型下不再成立：程式碼是所有修改最終儲存的位置，重生時元素不見就是不見，要回去用版本歷史（文件已補上這段更新）。定位屬性（position／left／top／right／bottom／white-space／overflow）因此加進可編輯 CSS 白名單——移動那段文字現在就是在改這些；有兩個測試剛好拿 `position` 當「會被擋掉」的例子，改用仍會被擋的屬性。既有已經存下來的 `textLayers` 仍會渲染（相容），只是不再產生新的。安全性照舊：插入的文字走 JSX 文字轉義，每個樣式值走白名單＋安全值檢查＋JS 字串字面量轉義。驗證：真實 Chrome 比對新舊兩種做法的實際幾何——完全一致（192,216 768×129.59），顏色、字級、字重也相同，且帶著 `data-ms-id` 立刻就選得到；後端 tsc＋reactSlide 系列 58/58（新增 3）、前端 tsc＋958/958 | feat/react-slide-text-layers-in-jsx（已 merge 回 master） |
| 2026-08-15 | 修好使用者回報的「去除文字時會把整頁的文字都從圖中去除，而框外的文字又沒有被 JSX 加回去」：兩個問題疊在一起，缺一不可。(1) `images.edit` 在 gpt-image 這類模型上是**重新生成整張圖**——mask 只是「哪裡該改」的提示，其餘部分照樣被重畫，於是框外的文字一起消失，而那些字並沒有被抽成 JSX，等於整段不見。(2) 頁面是 16:9、模型輸出是 3:2，把整頁塞進去會 letterbox（1536×1024 下上下各 80px 白邊），而 mask 的洞卻是把兩軸各自等比縮放算出來的——洞根本不在使用者框的位置。修法：送給模型的改成**框附近、已經符合模型長寬比的一塊裁切**（帶 padding，讓模型看得到周圍背景才有東西可以延續），因此沒有 letterbox、洞正好落在選取範圍上；拿回來之後**只把框內那個矩形合成回去**，框外一個位元都不會被寫到——這個保證是結構性的，而不是「拜託模型不要動」。驗證：拿純紅色當作模型輸出、白底頁面實測——框內被重畫，框的四個邊界外側、模型也看得到的 padding 區、以及遠端角落全部仍是白的；另外斷言 context 一定包含選取範圍且不超出圖片（含貼齊角落與整頁選取），以及 mask 的洞是相對裁切而不是相對整頁定位。後端 tsc＋reactSlide 系列 61/61（新增 3） | fix/erase-only-inside-region（已 merge 回 master） |
| 2026-08-15 | 追查使用者回報的「背景上的文字並沒有移除」，發現**背景其實移除成功了**，錯的是後續：先比對抹除前後的背景圖，只有使用者框的那張卡片變空白，右邊圖表、其他三張卡片、標題、底部重點全部原封不動（上一輪「只抹框內」的修正有效）；再看該頁 JSX，抽出來的文字確實以絕對定位 `<div>` 進去了。真正的問題是**字級**：抽出來的文字用「區域高度 ÷ 模型回報的行數」定字級，從來沒有問過「一行在這個寬度放不放得下」——模型說兩行、實際換行成三行，於是溢出被裁，畫面上看起來就像「原本的文字還在，只是變醜了」，難怪會被當成沒有移除。改成**照瀏覽器的方式模擬換行**（CJK 可任意處斷行、尊重模型給的換行符）數出真實行數，再二分搜尋出高度塞得下的最大字級；字寬用量出來的值而不是理論值——這個字重下 CJK 大約佔 1.25em 而不是 1em，差的正好就是「兩行變三行」那一點。刻意往小的方向取整：字太小只是留白多一點、一個控制項就能修，字太大是直接被裁掉。驗證：用該頁實際抽出的兩塊重算，30px→25px、36px→29px，再用無頭瀏覽器把整頁渲染出來，兩塊都完整落在卡片內、與旁邊未動過的卡片排版一致；沒有傳文字/寬度的呼叫端維持原行為。後端 tsc＋reactSlideTextExtract 16/16（新增 2） | fix/extracted-text-fits-region（已 merge 回 master） |
| 2026-08-15 | 「轉換完後背景要即時替換，兩者無法同時產生就等都好了再顯示」（使用者要求）：查下去發現這其實也是上一輪那個誤會的第二個成因——背景圖是從一個**永遠不變的 URL** 提供的，靠 config 的 `updated_at` 當 cache buster，而抹除只寫了檔案、**沒有動 `updated_at`**。瀏覽器因此完全沒有理由重抓，畫面上留著舊背景（字都還在），旁邊又擺著剛抽出來的文字，看起來就是「抹除根本沒作用」。（我上一輪用 bake 直接讀檔渲染，所以看到的是乾淨的，這也是為什麼兩邊看到的不一樣。）修法兩半：(1) 抹除成功後在 config 上蓋 `updated_at` 並寫回，讓 URL 跟著圖一起變；(2) 前端**等新背景解碼完成**再套用新的程式碼與 config，讓「重畫過的背景」與「從它裡面抽出來的文字」在同一步出現——辨識與抹除是兩個各自會成功或失敗的操作，誰先到就先套用的話，就會看到抽出來的文字疊在還有同樣文字的背景上。這個等待在失敗時照樣往下走、且最多 8 秒：它的作用只是讓切換看起來乾淨，不能讓一張載不動的圖把整筆修改卡住。另補一個測試釘住 cache key——它掉了不會有任何錯誤訊息，症狀是「抹除壞掉」而不是「圖片過期」。後端 tsc＋reactSlide 系列 63/63、前端 tsc＋959/959（新增 1） | fix/background-swap-after-extract（已 merge 回 master） |
| 2026-08-15 | 「產生文字的換行要轉成 HTML 換行；調整字型大小時也要依換行位置調整，才能和原圖儘量一致」（使用者要求）：兩件事其實是同一個症狀的兩半。(1) **換行被吃掉**——JSX 裡文字中的換行是「空白」，`<div>a\nb</div>` 編譯出來就是 `"a b"`，所以模型辨識出來的斷行在到達畫面之前就被折成空格，整段變成一行流下來（`white-space: pre-wrap` 救不了，因為換行在編譯階段就沒了）。改成輸出 `<br />`，那是唯一能在編譯後仍然是換行的形式；同時讓「children 是文字＋`<br>`」仍然算純文字可編輯——否則剛抽出來的那一塊反而會變成面板唯一拒絕編輯的東西——而沙箱回報文字時把 `<br>` 讀回 `\n`，這樣編輯一次不會把版面默默壓平。(2) **字級要照著換行算**——原本是貪婪重排文字、再看什麼形狀塞得下，那會允許更大的字級卻排出跟原圖不一樣的形狀，正好與「儘量一致」相反。改成**每一行都必須以一行的身分放得下**：字級由最長那一行的寬度、以及該行數所需的高度共同決定。驗證：對實際簡報中抽出的兩塊重算，30px→24px、36px→23px，並用無頭瀏覽器渲染整頁——兩塊都在原本的位置斷行，字級與旁邊沒動過的卡片一致。後端 tsc＋reactSlide 系列 67/67（新增 4）、前端 tsc＋959/959 | fix/extracted-text-line-breaks（已 merge 回 master） |
| 2026-08-15 | 修好使用者回報的「找出來的字都不見了，是不是 render 有問題」——是我上一輪改壞的：沙箱 runtime 寫在 template literal 裡，我在其中寫了單層逸出的換行，於是沙箱收到的是**字串中間真的斷行**，該字串提早結束、**整個 runtime script 語法錯誤**，結果什麼都不渲染（背景是父層畫的所以還在，看起來就像「投影片內容整個消失」）。這種錯誤的症狀是空白畫面而不是錯誤訊息，從截圖幾乎看不出來，而且**這是第二次**（上次是註解裡的反引號），所以補了一個測試直接用 `new Function` 去 parse runtime（只編譯、不執行）。驗證：用真實那一頁跑完整沙箱文件，五個元素全部回來、沒有 pageerror | fix/sandbox-runtime-escape（已 merge 回 master） |
| 2026-08-15 | 讓抽出來的文字連顏色、粗細都貼近原圖（使用者要求）：原本每一塊抽出來的字都是同一種通用深灰、而且一律 700 粗體，所以永遠比它取代的那張圖更重、顏色也不對。**顏色改成從裁切圖量出來**而不是問模型——像素就在手上、確切知道墨色是什麼，模型只是回報一個印象。作法：出現最多的顏色當背景，亮度離它最遠且數量足夠的當墨色，再往同方向以較低門檻找一次「筆芯」——文字有反鋸齒，介於墨色與背景之間的過渡色比筆畫本身還多，只做一輪會停在邊緣的中間色。取樣用最近鄰縮放，因為任何平滑 kernel 都會在筆畫邊緣製造出新的顏色（包括比墨色更深的 overshoot），那正好會被「離背景最遠」選中。區域裡沒有東西突出於背景時回 null，維持模型的答案。**字重**則改 prompt：明說預設是 400，只有筆畫明顯比內文更粗或明顯是標題／強調時才回 600/700，並明講不要因為圖片被放大、模糊或有反鋸齒就判成粗體。驗證：對已知墨色的合成圖精確還原（#db2060、#172638），空白圖回 null；並用實際簡報中抽過的四個區域比對（模型說 #172638 的那塊，取樣得到圖中真實存在的 #1c1d22）。後端 tsc＋reactSlideTextExtract 19/19（新增 2） | feat/extracted-text-color-weight（已 merge 回 master） |
| 2026-08-15 | 修好使用者回報的「剛才最後一個轉換，文字偏小」：字寬估計寫的是 CJK 佔 1.25em，實際**在沙箱自己的字型裡量出來是 1.00**（字重 700 也一樣），拉丁字平均 0.55——所以每一塊抽出來的字都被壓小約五分之一。1.25 是把一個 bug 誤判成另一個 bug 的產物：當時換行還會被折成空格，文字因此連成一長串、提早換行，看起來就像字比實際寬。換行修好之後，那個保守係數就只剩下「無故縮小」。保留 2% 餘裕，讓剛好等於區域寬度的一行不會因為捨入而換行。驗證：用該簡報真實的主題字型在 Chrome 裡實測字寬，再端到端確認——實際簡報上抽出的四塊字級變成 29/29/25/25px（模型原本說 30/36/27/26），渲染出來每一塊都在原本的位置斷行、字級與周圍卡片相稱。後端 tsc＋reactSlideTextExtract 19/19 | fix/extracted-text-size-measured（已 merge 回 master） |
| 2026-08-15 | 用 PP-OCRv6 做文字框偵測的可行性實測，並讓一行內的多種顏色各自成為獨立元素（使用者要求；先前的分析報告：專用偵測模型比 VLM 高 39.4 個百分點）。(1) **偵測實測**：用 `ppu-paddle-ocr`（PP-OCRv6、ONNX 跑在 Node，不需 Python）對實際投影片背景圖跑 `detect()`——每頁約 20 個框、300～500ms，框到**行級**而且很緊：標題兩行分開、每張卡片的每一行、圖表的軸標籤與註解框都各自成框，明顯優於使用者手動拖的大框。同時證實一件事：它也會框出圖表的座標軸數字，那些不該轉成文字，所以報告裡「一鍵框出全部、使用者逐一確認」是必要的，不能全自動。(2) **一行多色**：`sampleTextColorRuns` 逐欄取離背景最遠的像素當該欄墨色、相鄰同色合併成段；字間空白繼承所在段（否則一個空格就把詞組切兩半），段與段首尾相接鋪滿整行，比筆畫還細的段丟掉（那是兩色交界的反鋸齒）。(3) **每段各自成為元素**而不是共用元素裡的 `<span>`：元素才有 id，才能單獨選取、改樣式、刪除；span 只能改程式碼，而且會讓整塊因為「含 markup」被文字編輯拒絕。`splitTextByColorRuns` 用與字級計算同一套字寬把像素位置對回字串，捨入的餘數併進最後一段，不會掉字；多行文字不切（換行會重設 x，跨行無法對應）。驗證：合成的「深色／藍／深色」一行回來正好三段且藍色落在畫的位置、單色一段、空白零段；真實投影片上「Data fitting 與 linear regression」讀到 #1762d0。後端 tsc＋reactSlide 系列 73/73（新增 4）、前端 tsc | feat/text-color-runs + feat/color-runs-as-elements（已 merge 回 master） |
| 2026-08-15 | 接上自動框選（使用者要求）：抽文字原本每一段都要自己拖框，現在由 PP-OCRv6 的偵測模型（ONNX、不需 Python）找出來——實測一頁約 12 個框、約一秒，貼著每一行。刻意**只做偵測、不做辨識**：文字與樣式仍走既有的抽取端點、一次一塊，因為偵測會把**所有**文字都找出來（包括圖表座標軸標籤，那些屬於圖的一部分），必須由使用者挑；自動全轉的話，收拾要一個元素一個元素來。行框會先合併成段落（左緣相近、行高相近、行距小於一行），因為使用者要抽的單位是段落，而段落內的換行正是抽取端用 `<br />` 重現的東西；合併時**行高要另外記**——兩行一合併，框的高度就變成整段的高度，再拿它去比第三行必然不合。模型延遲載入並快取，失敗回 424 並說明「第一次使用需要連外，你仍然可以自己拉框」，與 audio.cpp 的安裝是同一種取捨。已知限制：合併規則在圖表區會過度合併（軸標籤垂直排列、左緣與大小都相近），使用者挑選時避開即可。後端 tsc＋reactSlide 系列 67/67（新增 3）、前端 tsc＋961/961 | feat/auto-detect-text-regions（已 merge 回 master） |
| 2026-08-15 | 把抽文字改成「先全部挑好、一次轉換」（使用者要求）：原本是拉一個框、轉一次、等一次，重複到做完。現在偵測會把整頁的文字框都找出來，使用者挑一組，**兩邊操作同一份選取**——編輯區的按鍵與畫在投影片上的框是同一個動作，點框等於點它的按鍵。幾個決定：偵測順便**辨識文字**，所以每個按鍵顯示前五個字（座標沒辦法讓人認出那是哪一塊）；**寬度太小的框預設不選**，投影片上那幾乎都是圖表座標軸與頁面裝飾，屬於圖的一部分——但那只是建議，每個框都能 toggle；**一次請求轉換全部**，因為每個框各自轉換的話會各自重新編譯、各自改寫檔案，十個框就是十次編譯、十次 commit、十次可能停在轉一半的狀態；改成逐框辨識、一起寫進 JSX、之後再逐框抹背景（一個抹除失敗不會拖累其他），背景等全部寫完才換上，部分失敗會如實回報 `partial` 而不是報成功。後端 tsc＋reactSlide 系列 45/45、前端 tsc＋961/961 | feat/batch-text-selection（已 merge 回 master） |
| 2026-08-16 | 把 React 編輯區重構成分頁式介面（使用者要求：每個區塊變成一個頁面，相關的放一起）：原本七個區段疊在同一個捲動欄裡——產生程式碼、換主題、換背景、抽文字、點選元素、看原始碼、烘焙圖片——每加一個功能就更長，想用的那個永遠在捲軸下面。改成五頁，順序照實際工作流程：**產生**、**外觀**（主題＋背景）、**文字**（偵測、挑選、批次轉換）、**元素**（點選模式與元素編輯器）、**程式碼**（原始碼、版本歷史、輸出圖片）。只動分組，每個區段都是原本那段程式碼搬到分頁底下；狀態沒有跟著切分，所以切到別頁再切回來，輸入的東西還在。驗證：前端 tsc＋961/961。註：Playwright 端到端只驗到「app 首頁載入正常、無 JS 錯誤」——這個部署的播放頁需要 Google OAuth，自動化過不了登入，分頁本身沒能在真實瀏覽器裡點過 | feat/react-tab-pages（已 merge 回 master） |
| 2026-08-16 | 互動 React 頁（`react-app`）＋ 外部 coding agent 迴圈的設計文件（使用者要求；只寫文件，未實作）：使用者要的是「一頁裡跑一個可互動的小程式」，而且架構上不在 MakeSlide 內建 coding agent，改由外部 agent（Claude Code）透過 MCP 送程式進來試跑、依結果修正。文件定調的核心是**執行在 client、驗證在 server**——互動頁跑在觀眾自己的瀏覽器裡，100 個觀眾就是 100 台機器各跑一個 iframe，伺服器只送出一份字串，所以「多人時的 scalability」在這個模型下不成立；伺服器端的 headless 瀏覽器因此不是執行環境，而是**存檔前的准入檢查**，而那也是無窮迴圈唯一擋得住的地方（CSP 管得住外連、管不住 `while(true)`，而 sandboxed iframe 與宿主是否同 process 不可依賴，必須假設一個寫壞的頁面會凍住觀眾整個分頁）。隔離維持既有的 opaque-origin iframe（另評估了獨立 sandbox 網域、Web Worker＋DOM 橋接、宣告式 DSL 三案，前兩者成本不成比例，第三案留作互補的 tier 1），並補上盤點時發現**全站完全沒有**的 CSP：`connect-src 'none'` 是重點，它讓「觀眾輸入資料按按鈕計算」這種頁面無法把輸入送到外部——sandbox 屬性擋的是讀取宿主，擋不住往外送。既有 regex deny list 降級為存檔時的 UX 提示（`window['fet'+'ch']` 繞得過 regex，繞不過 CSP）；`'unsafe-eval'` 必須保留（runtime 用 `new Function`），但 CSP 各 directive 獨立，不影響 connect-src。另盤點出互動真正的障礙不在安全而在三件既有設計：播放時 iframe 被寫死 `pointer-events: none`、進出全螢幕 remount 會清掉觀眾輸入的狀態（notebook 的單例＋reparenting 是先例，但 iframe reparenting 多半會 reload，需實測）、覆寫的 `MutationObserver` 會把互動改動還原且 `!important` 會殺死 CSS 動畫。分五階段落地，其中「harness ＋ 配額／併發」必須同批做——烘焙目前沒有任何 semaphore，沒有配額的 harness 本身就是 DoS 面 | docs/react-app-design（文件，已 merge 回 master）；TODO.md 更新於 master |
| 2026-08-16 | 修掉 ZIP 匯入挾帶程式碼的漏洞（查證互動 React 頁設計文件的待決事項時發現，與互動頁無關、是當時就存在的問題，因此獨立成一個分支先修）：匯出把 `.slide.jsx` 與 `.slide.js` 都打包、匯入把整個目錄原樣 `fs.cp` 複製，而讀取路徑**只在 compiled 缺失時**才重新編譯——於是一份手工構造的 ZIP 可以讓 `.slide.jsx` 看起來人畜無害、`.slide.js` 是完全不同的東西，而沙箱執行的正是後者；存檔時的 deny list 只對 `PUT` 進來的原始碼跑，完全碰不到這條路徑，而在 CSP 尚未補上之前那段程式碼還能自由外連（把觀眾看到與輸入的內容送出去）。改為匯入時一律從各頁自己的 `.slide.jsx` 重新編譯，走與正常存檔相同的 `validateAndCompileReactSlide`（長度上限、deny list、`window.SlideComponent` 契約檢查一次到位），因此匯入後在沙箱裡跑的東西，與這份原始碼在本站存檔會得到的結果完全一致；原始碼編不過的頁面則把過期的 `.slide.js` **刪除**而非留著——留著就是這個漏洞本身，而該頁仍保有原始碼（可修）與 JPG（畫面仍有東西可看），讀取路徑之後按需重編。`react_slide_path` 來自 ZIP，故一律走 `safeJoinPdfPath` 解析而非直接信任。另修掉 `react-slides.json` 沒被列入 `SIDECAR_FILES` 的疏漏（其餘 sidecar 都在，導致這個中繼檔被原樣複製進新簡報的儲存目錄）。新增 `reactSlideImportRecompile.test.ts` 3 個測試：竄改的 `.slide.js` 被原始碼取代、原始碼過不了 deny list 時不留下任何編譯檔、編不過的頁被拒且不存在的頁號只跳過不拋錯。驗證：後端 tsc；新測試 3/3；匯出匯入與 React 相關回歸（export-import-notebook／zip-interactive／zip-sources／react-slide-conversion／本檔）12/12，reactSlide＋reactSlideEdit 純函式 44/44，0 失敗。（附帶記錄：這幾個整合測試檔即使在未修改的 master 上也不會自然退出，`timeout` 收掉是既有行為，判讀時要看 TAP 的 ok 行而非 exit code） | fix/react-slide-import-recompile（已 merge 回 master） |
| 2026-08-16 | 互動 React 頁設計文件補上「原始碼的形狀」一節（使用者提問：MCP 傳進來的是編譯過的還是原始碼？程式都在一個大檔案裡對比較大的程式不方便，可以用目錄嗎）：(1) 釐清一個頁面在磁碟上是 `.slide.jsx`＋`.slide.js` 一對，`PUT` 的 body 只有 `code`／`config`、沒有 `compiled` 欄位，所以 agent 送的一律是原始碼、編譯只在後端做——這正是 agent 迴圈需要的形狀；但**存進去的原始碼不等於 agent 送出的原始碼**，`writeReactSlideForPage` 會先跑 `ensureElementIds` 補上 `data-ms-id` 再重編，`set` 後再 `get` 會多出一批 id 屬性，這必須寫進 `get_react_slide_contract()`，否則 agent 會以為自己的程式碼被竄改。(2) 新增多檔目錄模式 `pages/<uid>.slide/`：與單檔互斥、不需要新 DB 欄位，匯出／匯入／版控天然支援；關鍵性質是 **bundle 只是編譯期的事、執行期完全不變**，沙箱與烘焙拿到的仍是單一 IIFE 字串。編譯改用 esbuild `build({bundle:true})`，但整個目錄先讀進記憶體、plugin 攔截 resolve/load 只在 map 裡查，**路徑穿越因此不是「被規則擋下」而是根本不存在**（與 CSP 同一個思路：限制環境而非檢查字串）；deny list 只放寬到相對路徑 import／export，且改成對 bundle 後的結果跑。多檔只開放給 `react-app`——`ensureElementIds` 與元素編輯靠單一字串與 id 定位，而 `react-app` 本來就關閉覆寫，這個問題在它身上不存在，多檔因此不必先解一個它不需要解的題。(3) §9 匯入那列由「待查證」改為「已修正」並補上與 CSP 互為縱深的說明，§12 待決事項移除已解決項、新增「多檔是否放行 .css/.json」。章節重新編號（原 §7 起後移一節）並核對全部交叉引用 | docs/react-app-design（文件，已 merge 回 master）；TODO.md 更新於 master |
| 2026-08-30 | （使用者回報）簡報 Thy4vQfYRC 只產出一頁，追查後確認不是 PDF 解析的問題——`extract_figures` 記到 11 頁、抽出 8 張圖，`source.txt` 54KB 完整帶著 `[[PDF_PAGE_1..11]]` 標記；壞在 `split_text`，該階段 0ms 就回 `pages:1`，代表根本沒走到 LLM 大綱、而是命中了 `splitBySlideMarkers()` 的「原文已含 Slide 標記」捷徑。原因是 marker regex 把頁碼與分隔符都設成可選，於是 `slide` 後面只要接一個連字號就算標記，論文內文那行 `slide-level labels are available for this dataset.` （這篇正是 whole slide image 的病理切片論文，全文滿是 slide）被當成整份文件唯一的標記。後果有兩個，第二個更嚴重：切出的頁數塌成 1，而且切分只從第一個標記往後取，該行之前的 526 行（論文前 60%，含標題、摘要、方法）被無聲丟棄。修法是把單一寬鬆 regex 拆成兩條明確的：有編號的 `Slide 1` / `## Slide 1: 標題` / `Slide 2 - 標題`，以及無編號的 `#Slide: 標題`——後者現在強制要有冒號，連字號不再算數。另加兩道保護把誤判從資料遺失降級成 fallback：第一個標記之前被丟棄的前言同時超過 200 字與全文 20% 時，以及只有單一標記卻切出超過 3000 字的頁時，一律回傳 `[]`，讓呼叫端自然落回 LLM 大綱流程。新增 6 個回歸測試（合法變體仍可辨識、英文散文不再誤判、兩道保護各自生效、短前言不受影響、以及端到端確認這類論文會走大綱流程且前段內容存活）。驗證：後端 tsc 全綠；split-text-with-llm 11/11，addPagesOutline 7/7、page-split-endpoint 4/4、pageSplit 6/6、prompt-text-limit 4/4、prompt-language 3/3、upload-slide 4/4、subtitleSplitConsistency 2/2，合計 41/41、0 失敗 | fix/slide-marker-false-positive |
| 2026-08-30 | （使用者回報）簡報 Iep9jo9kCM 產出 319 頁。查 LLM 請求記錄發現真正想要的大綱其實產生過兩次卻都被丟掉：`pdf-fulltext-outline` 兩次都 `finish_reason: stop`、JSON 完整、內容良好，分別是 23 張與 22 張，卻雙雙被 `OutlineSchema` 的 `.max(20)` 擋下。關鍵矛盾是這個上限從來沒寫進提示詞——system prompt 只講「每頁 2~6 點重點」，沒有任何張數約束，模型沒有理由猜到 20 這個數字，而 39 頁的 ICLR 論文規劃 22~23 張本來就合理。驗證失敗後 `buildOutlineFromFullText` 回 null，掉進 Strategy 3 的 chunk 流程，把 109,874 字元以 1800 字元切成 63 個 chunk、每個獨立展開約 5 頁，且全程沒有任何頁數上限，於是滾成 319 頁（代價是兩次白費的大綱呼叫 74k tokens／91 秒，加上 12 分鐘的 chunk 切分）。修法是讓張數由原文份量推導而不是用 schema 硬猜：新增 `splitByPdfPageMarkers()`（依 `[[PDF_PAGE_N]]` 切出每頁），以及 `estimateSourcePageCount()`（優先數標記，沒有標記才用字元密度換算）與 `slideCountRangeForSourcePages()`（每頁原文約 0.5~1 張投影片，clamp 到 3~60）。算出的範圍寫進 system 與 user 兩邊的提示詞，模型終於知道自己被什麼標準衡量；`maxTokens` 改成隨範圍放大（原本固定 6400，實測 23 張就用掉 5571，39 張必爆），schema 的上限只留作失控保護。chunk 路徑同樣處理：chunk 從 1800 放大到 12000 字元、沿頁邊界切（每個 chunk 都是完整整數頁），每個 chunk 再依自己涵蓋的頁數算出範圍——同一份文件從 63 個 chunk／319 頁降到 10 個 chunk／30~50 張。新增 9 個測試（範圍換算與 clamp 邊界、兩種頁數估算、提示詞確實帶上範圍與放大的 maxTokens、22~23 張大綱不再被拒且不落入 chunk、chunk 沿頁邊界切且各自帶範圍，以及 `splitByPdfPageMarkers` 的 3 個）。驗證：後端 tsc 全綠；split-text-with-llm 10/10、pdfPageMarkers 9/9、pdf-page-markers 6/6、addPagesOutline 7/7、page-split-endpoint 4/4、pageSplit 6/6、prompt-text-limit 4/4、prompt-language 3/3、upload-slide 4/4、subtitleSplitConsistency 2/2、page-chat-tools 5/5，合計 60/60、0 失敗 | feat/outline-slide-count-range |
| 2026-08-31 | （使用者回報）簡報 wSLE3trkxO 只產生三頁、且以 `400 Invalid 'prompt': string too long`（上限 32000、實得 51005）整份失敗。查下來不是新問題，是同一份 whole slide imaging 論文第二次踩到 slide marker 誤判：`split_text` 只花 2ms 就回 `pages:3`，代表又走了不呼叫 LLM 的 marker 捷徑。三頁的起始行全部來自參考文獻——`... for whole slide image classification ...` 在 whole 之後換行，下一行就以 `slide` 開頭，而舊 regex 連分隔符都是可選的，`slide` 後面接任何東西都算標記。三頁字元數 8,359／1,731／51,547 極度不均，最後一頁吞下剩餘全文，再被整段送進圖片生成 prompt 而爆掉。使用者指出更根本的解法：選「一般文件 AI 分頁」時本來就該跳過文字 slide 分頁、直接用 LLM 分頁。因此在收緊 regex（見同分支前一個 commit）之外，新增 `SplitTextOptions.allowSlideMarkers`，由 pipeline 對 document-mode PDF 傳 false——判斷條件是 source.pdf 與 source.txt 並存，worker 本來就用這個區分模式，不需要新欄位。一般文件是連續散文，任何長得像標記的行都是內文而非分頁指示；使用者自己手寫、以 .txt 匯入的 `Slide 1:` 大綱則保留捷徑，照樣不呼叫 LLM。`split_text` 的 stage metadata 補上 `document_mode` 方便日後判讀。新增 2 個測試（一般文件跳過捷徑並交給 LLM、手寫大綱仍照標記切且零次 LLM 呼叫）。驗證：後端 tsc 全綠；split-text-with-llm 13/13、pageSplit 6/6、page-split-endpoint 4/4、addPagesOutline 7/7、pdfPageMarkers 6/6、upload-slide 4/4、prompt-text-limit 4/4，合計 44/44、0 失敗。附帶記錄：`buildImagePrompt()` 對 pageText／pageScript 沒有任何長度上限，只要有一頁異常長就會讓整份簡報 failed（前兩頁其實已產圖成功），這是尚未處理的獨立缺陷 | fix/slide-marker-false-positive |
| 2026-08-31 | （使用者回報）圖片生成跳出 `400 Invalid 'prompt': string too long`（上限 32000、實得 51005）。這是分頁誤判的下游後果，但本身是個獨立缺陷：`buildImagePrompt()` 把每個欄位原樣塞進 prompt，沒有任何長度上限，所以只要有一頁文字異常長就會讓**整份**簡報 failed——實際情況是前兩頁的圖都已經產好了，卻被第三頁拖著一起死。修法是在 `buildImagePrompt()` 內設兩層上限：每個引用區塊（pageText／pageScript／figureNotes／textBody／使用者與整份調整需求）各截到 6000 字元，組完後整串再截到 `IMAGE_PROMPT_MAX_CHARS`（28000，替呼叫端事後附加的 `[Context]` 留餘裕）。被截掉的一定是引用材料，通用規則與語言規則不會被動到，截斷處補上「（內容過長，其餘已省略）」讓模型知道原文還沒完。6000 比一頁投影片正常的一兩百字高兩個數量級，正常簡報完全不受影響；異常頁變成畫得比較泛泛，而不是把其他頁一起拖下水。防護寫在函式內，pipeline／regenerate／page-operations／pageEditProposals 四個呼叫端一次覆蓋。新增 3 個測試（超長 pageText 被截斷且規則存活、每個區塊都超長時整串仍有界、正常長度不被動到）。驗證：後端 tsc 全綠；imagePromptTemplates 12/12、image-prompt-templates 2/2 等 14 個相關測試檔合計 84/84、0 失敗 | fix/image-prompt-length-guard |
| 2026-08-31 | 把上述三個分支整合並 merge 回 master，再同步到 worktree/demo16。整合順序：先在 worktree 上把 `feat/outline-slide-count-range` merge 進 `fix/image-prompt-length-guard`（唯一衝突是兩邊都往 `split-text-with-llm.test.ts` 檔尾追加測試，解法是兩邊全留；原始碼因為改的是 `splitTextWithLlm.ts` 的不同區域而自動合併），在 worktree 上跑完測試確認無誤後，master 才做一次無衝突的 merge（`4369eba3`），最後 demo16 merge master（`cf031667`）。現在 `git diff master worktree/demo16` 為空。驗證：整合後 tsc 全綠、相關測試 84/84，demo16 上再驗 60/60，0 失敗。**待處理**：`b5645e2c` 意外挾帶了工作區既有的 package-lock.json 變更（368 行，新增 transitive 依賴 `@techstark/opencv-js`），已隨 merge 進入 master；package.json 未變動，需確認這份 lock 漂移是否該保留 | master（4369eba3）／worktree/demo16（cf031667） |
| 2026-08-31 | （使用者需求）把每份簡報的分享狀況顯示在列表中。原本列表完全看不出「誰看得到這份簡報」——`visibility` 只以 hover 才浮現的複製連結按鈕間接透露，而 `pdf_shares` 的分享連結與 `pdf_permissions` 的個別授權要點進簡報才知道。後端在 `GET /api/pdfs` 每筆加四個數字：有效分享連結、已過期連結、被個別授權的使用者數、群組數，由新的 `getPdfShareSummaries()` 以兩個 GROUP BY 一次撈完（`pdf_shares` 與 `pdf_permissions` 都是小表，逐筆查會變成 N+1）。過期判斷沿用 share token 檢查的同一條比較，所以算成「有效」的連結就是真的還打得開的。關鍵設計：這四個欄位**只填給擁有者**——被授權讀取的人不該知道這份簡報還分享給了誰；因此 `undefined` 是「不是我的簡報」、`0` 才是「確實沒分享」，兩者在 UI 上意義不同。前端 grid 與 list 兩種檢視都接上共用的 `ShareStatusBadges`，顯示 🌐 公開／🔗 連結數／👤 人數／👥 群組數／⌛ 已過期；判斷邏輯抽成純函式 `shareStatusBadges.ts`（照 `pdfCardCover.ts` 的既有模式）方便測試，元件只負責把 kind 對到圖示、顏色與 i18n key。只有過期連結的簡報視為未分享，但仍顯示過期徽章讓擁有者知道連結為何失效；list 檢視多顯示「未分享」灰徽章，卡片檢視較擠則留白。zh-TW 與 en 各補 14 個字串。新增 11 個測試（後端 5：計數含過期／未分享不入 Map／擁有者拿得到／未分享回 0 而非 undefined／非擁有者拿不到；前端 6：非自己的簡報不渲染、未分享的兩種模式、public 與 public_editable 之分、連結/人/群組的順序、過期排最後、只有過期連結的情況）。驗證：前後端 tsc 全綠；後端 pdf-list-share-status 5/5、pdf-list-owner 6/6、share 6/6、share-expiry 3/3、pdf-permissions-api 6/6、permissions 6/6、detail-permission 92/92，合計 124/124；前端完整測試 1065/1065，0 失敗 | feat/list-share-status |
| 2026-09-03 | （使用者回報）全螢幕時投票與頁面評論的圖示會重疊。頂端同一條水平線上原本有三組各自 `absolute` 釘死座標的疊層（中央徽章列 `left-1/2 top-4`、投票鈕與版面工具列 `right-4 top-4`、follower 提問鈕 `left-4 top-4`），沒有任何機制讓它們互相讓開，視窗一窄或工具列一長右側那組就壓到中央徽章上——會不會重疊只看當下視窗寬度。改成把三組收進同一個 `absolute inset-x-0 top-0` 的三欄格線 `grid-cols-[1fr_auto_1fr]`（左：提問；中：🗳／📝／💬 指示徽章；右：投票鈕＋版面工具列＋離開），欄與欄只會互相推擠而不會互相覆蓋，任何寬度都成立；容器維持 `pointer-events-none` 以免擋住底下全高的上一頁／下一頁點擊區與播放／暫停切換，互動元素各自 `pointer-events-auto`。新增 `fullscreenTopBar.test.ts` 3 項原始碼層級守門斷言（比照 `floatingLayerOrder.test.ts`，因為沒有渲染測試環境、幾何重疊又隨視窗寬度而變）。驗證：`tsc --noEmit`、`vite build`、前端全套 1068/1068 通過 | fix/fullscreen-top-overlay-collision |
| 2026-09-03 | 把 `fix/fullscreen-top-overlay-collision`（全螢幕頂端三欄格線）以 `--no-ff` merge 回 master，再把 `worktree/demo16` fast-forward 到同一個 commit（該 worktree 無自己的提交，故無需解衝突） | master／worktree/demo16 |
| 2026-09-03 | （使用者要求）每份簡報各自的輸出語言：upload 時可選、也能在簡報設定裡改。查證發現 2026-08-09 有一支未 merge 的 `feat/per-deck-content-language` 已完成前半（`pdfs.content_language` 欄位＋AsyncLocalStorage 語言情境，讓 `getRuntimeAiSettings().contentLanguage` 的四十幾個讀取點不必改簽章就拿到這份簡報的語言；pipeline／regenerate／add-pages 與帶 `:id` 的請求各自在起點進入情境；四個建立入口都有選擇器），先把它 rebase 到現在的 master（無衝突）。本輪補上後半：新增 `PATCH /api/pdfs/:id/content-language`（`canEditPdf` 把關、同步 metadata.json），「生成設定」對話框放上同一個 `ContentLanguagePicker` 並隨語音設定一起存，**只有真的改過才送出**，免得按一次儲存就把還在「沿用帳號設定」的舊簡報寫死成當下設定；文案講明改語言只影響之後重新產生的內容。另補上 rebase 後才進 master 的兩條建立路徑：`POST /api/pdfs/from-slides` 接受選填 `content_language`、匯入 export.zip 帶過封存檔的語言。驗證：後端 tsc、`deck-content-language` 11/11（新增 4 組，含首次端到端驗證 `onRequest` hook 真的會進入簡報語言情境）、相關既有測試 92 項全過；前端 tsc＋vite build＋全套 1069/1069 | feat/per-deck-content-language |
| 2026-09-03 | （使用者要求，承上）MCP 加上設定輸出語言的參數，預設值＝系統的輸出語言：`upload_pdf`／`upload_txt`／`upload_slide`／`create_blank_deck` 四個建立工具與 `define_prompt` 都收選填 `content_language`，另新增 `set_content_language` 供事後修改；五處共用同一份參數說明，把「省略＝用系統的輸出語言，且當下就記在這份簡報上、之後改系統設定也不會影響它」講在同一個地方。`set_content_language` 的回應明講既有內容不會被翻譯。新增 `mcp-content-language.test.ts`（6 組，真實 stdio transport），分開驗證「schema 有公開參數」（`tools/list`）與「值真的寫進簡報」（含省略時落在帳號語言）；`upload_pdf`／`define_prompt` 只做 schema 斷言（前者需真 PDF、後者會啟動 pipeline 呼叫模型）。`docs/mcp-guide.md` 同步，並順手補回文件漏列的 4 個既有工具與修正過時的工具總數（42→47，與 `mcp-server.ts` 一致）。驗證：後端 tsc、新測試 6/6、既有 MCP 測試逐檔共 79 項全過 | feat/per-deck-content-language |
| 2026-09-03 | （使用者要求，承上）「設定生成風格」對話框加上語言選擇：查證後確認 `PromptModal` 的產生語言選擇器早已完成，只是整支 `feat/per-deck-content-language` 從未 merge，跑 master 的畫面看不到。把分支重定基底到最新 master（無衝突）後 `--no-ff` merge 回 master。驗證：前後端 tsc 全綠、`deck-content-language.test.ts` 11/11、前端 `i18n.test.ts` 25/25 | feat/per-deck-content-language（已 merge 回 master） |
| 2026-09-04 | （使用者要求）把頁面備註改成 Markdown 文件、加編輯按鈕，全螢幕再加即時預覽。原本備註是純文字盒（側邊欄永遠攤開的 textarea＋失焦自動存，全螢幕的 📝 只是靜態標記、讀不到內容）。改法：新增 `usePageNoteEditor()` 把檢視／編輯模式與儲存路徑集中起來給側邊欄與全螢幕共用（換頁一律退出編輯，草稿屬於它被寫下的那一頁）；備註改以 `MarkdownMath` 渲染，側邊欄是「渲染結果＋✎ 編輯」，全螢幕的 📝 徽章改為可點按鈕開面板，按編輯後面板加寬成左右兩欄——左邊原始碼、右邊即時預覽，與留言面板共用頂端置中的位置故互斥。純規則抽到 `pageNoteDraft.ts`，正規化刻意不碰行尾空白與空行（Markdown 的硬換行與段落分隔）。新增 `play.pageNote.*`／`play.fullscreen.notes*` i18n 並移除三個不再使用的舊鍵。驗證：`tsc --noEmit`、`vite build`、前端全套 1077/1077（新增 9 項）；未做實機視覺驗證 | feat/page-note-markdown-editor |
| 2026-09-04 | 把 `feat/page-note-markdown-editor`（頁面備註 Markdown 化）以 `--no-ff` merge 回 master——期間 master 已被 `feat/per-deck-content-language` 推進，合併後重跑前端全套 1077/1077 與 `vite build` 確認兩邊功能沒有互相踩到（i18n 字典與 `i18n.test.ts` 兩邊都動過）——再把 `worktree/demo16` fast-forward 到同一個 commit | master／worktree/demo16 |
| 2026-09-04 | （使用者回報「似乎沒有看到預覽」）頁面備註的即時預覽第一版只做在全螢幕面板，但備註實際上是在側邊欄寫的，編輯 Markdown 看不到渲染結果等於盲打。`PageNoteEditorFields` 的 `preview` 改為 `'split' | 'stack' | false`——全螢幕維持左右並排，側邊欄改成預覽接在編輯區下方（`max-h-64` 可捲動）。刻意不沿用 `md:grid-cols-2`：Tailwind 斷點看 viewport 不看容器，寬螢幕但側欄窄時會擠成兩條細長欄。守門測試補一條「側邊欄也帶預覽」。驗證：`tsc --noEmit`、`vite build`、前端全套 1077/1077 | fix/page-note-sidebar-preview |
| 2026-09-04 | （使用者要求「預覽請使用左右分割」）備註編輯器的預覽在側邊欄改回左右並排（前一輪為了窄側欄改成上下堆疊）。分欄條件用 `grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]`——看容器寬度而非 viewport 斷點，因此全螢幕面板與展開的側邊欄都是左右分割，只有容器真的窄到 28rem 以下才換行。已 grep build 後的 CSS 確認這個任意值有被 Tailwind 產生。驗證：`tsc --noEmit`、`vite build`、前端全套 1077/1077 | fix/page-note-preview-split |
| 2026-09-04 | （使用者要求）把頁面備註加成逐字稿旁的新分頁並排第一個，開啟時有備註就顯示備註、沒有就顯示逐字稿。`EditTab` 加 `'note'`，分頁列在逐字稿前插入 📝 備註；換頁時若使用者正停在備註或逐字稿就依這一頁有沒有備註自動挑一個（刻意選了提示詞／動畫等分頁的人不打斷），effect 相依只放 pageNumber——把備註內容也放進去的話，在備註分頁裡清空備註當下就會被踢回逐字稿。從側邊欄抽出 `PageNoteBody`／`PageNoteEditButton`，讓側邊欄／新分頁／全螢幕面板共用同一塊內容區與狀態機。分頁標籤用短的「備註」（該列已是 8 個 flex-1 分頁配 overflow-hidden，長標籤會被裁）。守門測試改名 `pageNoteEditors.test.ts` 並擴充為 6 項。驗證：`tsc --noEmit`、`vite build`、前端全套 1080/1080；未做實機視覺驗證 | feat/page-note-tab |
| 2026-09-04 | （使用者要求）把逐字稿旁的「備註」分頁改成唯讀的「內容」分頁——有備註顯示備註、沒有顯示逐字稿，除了內容本身不放任何編輯 UI（要修改回側邊欄／全螢幕的備註區，或隔壁的逐字稿分頁），它只做為這一頁的總結。逐字稿以 `whitespace-pre-wrap` 純文字呈現，因為那是含 `[[ ]]` 語氣標記的講稿原文。同時把它設為預設分頁，並移除上一輪的「換頁自動選分頁」——使用者回報按下一頁會被切走，分頁位置應該只由使用者決定。守門測試改為釘住：內容排第一且為預設、分頁區塊內不得有編輯 UI、每個 `setEditTab` 都來自 `onClick`。驗證：`tsc --noEmit`、`vite build`、前端全套 1080/1080 | feat/page-content-tab |
| 2026-09-04 | （使用者回報）AI 改寫／對話式改寫之後「儲存並重生語音」仍是灰的。根因：按鈕只看 `hasScriptChanges`（編輯器內容 vs. 已儲存逐字稿），但 rewrite-script 端點會把改寫後的稿子直接寫進檔案，文字比對因此看不出差別——語音卻還是改寫前那一段，按鈕在最需要時變灰。修法：enable 條件改為 `canSaveScript()`（文字有變**或**語音落後），`useScriptEditor` 新增 `scriptAudioOutdated` 由每個改寫入口標記、重生或只存檔成功後清掉；清除 effect 只相依 `page_number`，否則改寫後的 detail 更新會把旗標洗掉而重現這個 bug。投影片面板與全螢幕兩顆按鈕共用同一套判斷。新增 `scriptSaveState.test.ts` 8 項（4 項判斷、4 項接線守門）。驗證：`tsc --noEmit`、`vite build`、前端全套 1088/1088；未做實機驗證 | fix/regenerate-enabled-after-rewrite |
| 2026-09-04 | （使用者要求）設計測試用的 AI 帳號：`.env` 的 `TEST_AI_ACCOUNT_ID` 指定要向哪個帳號借 LLM/TTS 設定，測試用 `runWithTestAiAccount()` 進入該帳號情境，底下既有的 `getRuntimeAiSettings`／`getOpenAIClient`／`synthesizeTtsPreview` 全部自動拿到該帳號的 key 與模型，被測程式碼不用改。`llmTestAccount()`／`ttsTestAccount()` 包既有的 `llmAvailability`／`ttsAvailability` 回報能不能真的呼叫，`reason` 直接當 `skip` 訊息，故沒設定時測試明確略過而不是失敗（CI 照常綠燈）。附帳號範本 `accounts.example/test/settings.env`（`accounts/` 已 gitignore，金鑰不進版控，範本建議另開測試專用帳號並設 `MONTHLY_BUDGET_USD=1`）、說明 `docs/test-ai-account.md`、`.env.example` 指引，以及既是測試又是範例的 `test-ai-account.test.ts`。端到端實測：用填假 key 的暫時帳號啟用後，實跑範例確實送達 provider（401 invalid_api_key），驗證後刪除該帳號 | feat/test-ai-account |
| 2026-09-04 | （使用者要求）Markdown 加上 `[文字](網址)` 連結——原本 `MarkdownMath` 只認得粗體／斜體／行內碼／數學，連結寫了也只會顯示方括號。文字段遞迴處理讓連結裡的行內語法照樣生效；網址先過新的 `safeMarkdownLinkHref()`（只收 http／https／mailto 與站內絕對路徑，擋掉 `javascript:`／`data:`／`file:` 與 protocol-relative 的 `//host`），因為這是這份 Markdown 裡唯一「使用者寫的字會變成 DOM 屬性」的地方；不接受的網址原樣顯示而不是默默失去連結。外部連結開新分頁（`rel="noopener noreferrer"`），站內路徑留在原分頁以免授課時整頁被導走。測試 11 項，其中 `MarkdownMath.links.test.ts` 用 `react-dom/server` 真的渲染再斷言 `<a>`，是本 repo 第一個渲染測試。驗證：`tsc --noEmit`、`vite build`、前端全套 1099/1099 | feat/markdown-links |
| 2026-09-05 | （使用者要求）頁面元素層：像簡報軟體一樣在底圖上加文字／圖片／圖案。先寫設計文件 `docs/page-elements.md`——選擇與既有「React 頁＋Chrome 烘焙」平行的另一條路：元素是結構化 JSON、伺服器用 `node-canvas` 合成，**`<uid>.jpg` 從底圖變成合成結果、底圖搬到 `<uid>.base.jpg`**，因此所有 AI 讀圖路徑與匯出一行不改就看得到元素。後端：schema／合成器／五個端點／`replace-image` 的 `base`／`fuse` 兩種語意（AI 重繪結果已含元素像素則整層拿掉）／刪頁清檔／匯出入 sidecar。前端：`PageElementsLayer`（三個顯示點、排在手寫畫布之前）、「🧩 元素」分頁（工具列＋屬性面板：字型字級粗斜底線對齊行高、色盤＋hex＋透明度、圖案填色描邊、疊放順序）、投影片上拖曳／縮放／旋轉／雙擊編輯／鍵盤操作、800ms 自動儲存；貼上／拖放圖片改成新增元素、貼文字成文字元素、「更換底圖」成為明確按鈕。後端新測試 11 項、前端新增 15 項，全套 1114/1114 | feat/page-elements |
| 2026-09-05 | 把 `feat/page-elements`（頁面元素層）以 `--no-ff` merge 回 master，再把 `worktree/demo16` fast-forward 到同一個 commit（該 worktree 只有未提交的 CLAUDE.md 修改、無自己的提交，故無需解衝突）。demo16 下次啟動後端時 `pages.elements_path` 欄位會由既有的 migration 自動補上 | master／worktree/demo16 |
| 2026-09-05 | （使用者要求，承上）元素層第二輪：文字改為 Markdown＋KaTeX（與筆記／留言同一個 `MarkdownMath` 方言，`.ms-el-md` 以 em 相對元素字級）；直線／箭頭從圖案獨立成 `LineElement`，兩個端點各自拖曳、Shift 吸附角度、箭頭為兩端旗標；合成改為 Chrome 優先（`pageElementsDocument.ts` 產生與畫面同 CSS 的 HTML，`markdownMathHtml.ts` 為伺服器端 Markdown 雙胞胎、KaTeX 字型內嵌），node-canvas 退為純文字備援。真實 Chrome 合成實測通過；後端 15/15、前端 1116/1116。以 `--no-ff` merge 回 master 並 fast-forward `worktree/demo16` | feat/page-elements-markdown-lines → master／worktree/demo16 |
| 2026-09-05 | （使用者要求）剪下底圖區域做動畫：在底圖上框多個矩形 → 每塊裁成頁面插圖素材（`source: 'cutout'`）→ 以影像編輯模型從底圖抹除（沿用抽文字的擦背景幾何，只貼回框內像素）→ 每塊自動加一個 `overlay-image` 動畫效果放回原位（淡入、依序、不消失），頁面轉 `gsap-image`，之後在動畫分頁調整。模型呼叫以 `CutoutEraser` 注入，測試以假函式跑完整流程。元素分頁新增框選面板與投影片上的框選層；`usePageAnimation.reloadAnimationSpec()` 讓動畫草稿重抓伺服器改過的規格。後端 4/4、前端 1119/1119。以 `--no-ff` merge 回 master 並 fast-forward `worktree/demo16` | feat/page-cutouts → master／worktree/demo16 |
| 2026-09-05 | （使用者要求，承上）剪下區域的動畫改由 AI 決定時機與位置：視覺 LLM 看抹除後的頁面、每塊剪下圖與逐字稿句子，逐塊挑出對應句子（效果改用 `startTrigger: transcript-line, anchor: start`，該句開始時淡入）與最合適的顯示位置（高度依圖片長寬比、框推回頁內；原位優先，明顯更好才搬）。沒有 LLM 或模型失敗退回原位＋依序出現。placer 注入、測試以假 placer 驗證；面板逐塊顯示所選句子與位置。後端 6/6、前端 1119/1119。以 `--no-ff` merge 回 master 並 fast-forward `worktree/demo16`，並重新建置 demo16 的前端靜態檔 | feat/cutout-placement → master／worktree/demo16 |
| 2026-09-05 | （使用者要求，承上）剪下區域可自動偵測：像素分析（背景色估計→色距遮罩→膨脹→連通元件→合併→尺寸過濾）找候選框，有 LLM 時再由視覺模型把編號框分組成單位、剔除裝飾、寫說明——模型只回編號不回座標。結果填進區域清單並開啟框選模式供確認，說明成為素材 caption。後端 5/5、前端 1120/1120。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/cutout-detect → master／worktree/demo16 |
| 2026-09-05 | （使用者回報）demo16 的 `vite build --watch` 以 `ENOSPC: System limit for number of file watchers reached` 死掉（watch 到 `node_modules/katex/dist/fonts/*.woff`）。查證：機器 `fs.inotify.max_user_watches` 是 65536、已用約 65000——最大佔用者是 VS Code server（約 47000）與一個 Chrome/Electron 的 Node 服務（約 15000），vite 只是受害者；而 rollup watch 每次重建先清空 `dist/`，中途死掉就留下沒有 `index.html` 的 dist，正是稍早「Route not found」的原因。修法（[vite.config.ts](frontend/vite.config.ts)）：一個 `configResolved` 外掛在 watch 模式設定 `build.watch.exclude` 與 `emptyOutDir: false`——必須在 hook 裡做，因為 CLI 的 `--watch` 進來是 `build.watch: true`，會整個蓋掉設定檔裡寫的物件；排除用 RegExp 而非 glob，因為 Vite 登錄 CSS `url()` 素材（KaTeX 字型）用的是相對根目錄的 `../node_modules/...`，`**` glob 不吃開頭的 `..`（picomatch 視為 dot segment），glob 版實測仍會去 watch 字型。實測 watcher 從撞上上限變成只用約 400 個 watch。系統面仍建議提高上限：`sudo sysctl -w fs.inotify.max_user_watches=524288` 並寫入 `/etc/sysctl.d/99-inotify.conf` | fix/vite-watch-inotify → master／worktree/demo16 |
| 2026-09-05 | （使用者回報）`TNQ62wZM_z` 第 9–12 頁自動偵測的區域「都選太大了」（只有第 10 頁還行）。查證：第一版只有「膨脹＋合併」，卡片式密排版面整頁黏成一塊——第 11 頁一框 94×77%、第 12 頁一框 93×75%、第 9 頁因超過 85% 被整個丟掉、回 0 個。改為**遞迴 XY-cut**：大塊在內部最寬的空白帶切開（塊內重新估背景色，卡片淺底當背景；橫向帶容許細箭頭穿過、直向帶須全空；4–12% 的小塊只在寬帶才切，免得條列被切成行；墨密的照片不切），再把緊貼大塊、寬度對得上的薄條（座標軸標籤、圖說）吸回去。實測四頁各得 8–13 個貼合卡片與圖塊的框；第 9 頁從 0 個變 10 個。測試 7/7（新增合成卡片版面與吸附兩項）。demo16 的後端以 tsx watch 執行，同步後自動重載 | fix/cutout-detect-xycut → master／worktree/demo16 |
| 2026-09-05 | （使用者要求）重生對話框新增「✂️ 自動剪下區域並產生動畫」：重生工作多一個 `cutout` 步驤（排最後），逐頁偵測→裁下→抹除→依講稿定時定位；快照含圖片與動畫規格可回復；逐頁容錯。三個模型協作者集中於 `cutoutDeps.ts`；worker 以動態 import 避開 `page-operations → regenerate → pageCutouts → reactSlide` 的循環引用。後端新測試 2/2、既有重生測試 17/17；前端 1120/1120。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/regenerate-cutouts → master／worktree/demo16 |
| 2026-09-05 | （使用者回報）重生對話框只勾「自動剪下區域並產生動畫」時確認鍵無法按。`useRegeneration` 的 `regenAnySelected` 沒把新選項算進去；順序說明也漏列。補上並加一條守門測試：`RegenOptions` 的每個鍵都必須出現在 `regenAnySelected` 與執行順序裡。前端 `tsc`＋`vite build` 通過、守門與 i18n 測試 37/37。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/regen-cutout-confirm → master／worktree/demo16 |
| 2026-09-05 | （使用者回報）只勾「自動剪下區域並產生動畫」按確認後後端回 `NO_STEPS_SELECTED`。原因在前端 API 層：`startRegenerateJob()` 是逐欄白名單組 body，沒有 `cutouts`，選項被靜默丟掉。補上並加守門測試：`StartRegenerateOptions` 的每個鍵都必須被轉送。前端 `tsc`＋`vite build` 通過、守門測試 12/12。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/regen-cutouts-body → master／worktree/demo16 |
| 2026-09-06 | （使用者要求）剪下動畫的時序：最上方的標題區塊一開始就顯示，避免開場空白；其餘區塊提早一句——配到第 N 句的改在第 N-1 句開始時淡入，保證圖片先於語句出現；配到第一句的立即顯示。面板逐塊顯示「一開始就顯示」或「在第 N 句之前出現」。後端 7/7＋2/2、前端 38/38。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/cutout-reveal-timing → master／worktree/demo16 |
| 2026-09-06 | （使用者要求）全螢幕以簡報筆逐個動畫前進／後退：`→`／`PageDown` seek 到下一個效果開始時間、`←`／`PageUp` 退回上一個，兩端才翻頁；`Shift+←／→` 與畫面按鈕直接翻頁；頂端徽章顯示「動畫 n/m」。純函式 `animationSteps.ts`＋4 項測試、守門 1 項；前端全套 1127/1127。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/fullscreen-animation-steps → master／worktree/demo16 |
| 2026-09-06 | （使用者回報）元素分頁看不到之前剪下的區域：它們已從底圖抹除、只在動畫播到時出現。元素分頁新增「已剪下 N 個區域」清單與「編輯時顯示在原位」開關，以虛線框把每塊圖畫回動畫效果的位置，並可跳到動畫分頁。前端全套 1128/1128。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/cutout-existing-preview → master／worktree/demo16 |
| 2026-09-06 | （使用者要求，經兩輪方案確認）剪下區域的還原／重新框選／隱藏與草稿式編輯：底圖改為「剪下原圖＋補丁」一次合成（精確還原、不需模型、只壓一次 JPEG），前端把所有操作記成草稿並即時近似預覽，按「套用變更」一次送出、只對新框跑 AI；隱藏／顯示立即生效；更換底圖使歷史失效、舊資料以貼回還原。後端新測試 4/4、既有 16/16；前端 1128/1128。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/cutout-history-draft → master／worktree/demo16 |
| 2026-09-06 | （使用者回報）英文模式下產生語音時數字被唸成中文、一般文字正常。根因是數字沒有自己的語言，會跟著整份請求的語境走，而英文 deck 的請求當時整個指向中文：英文沒有任何語言指示（`ttsLanguageInstruction('en')` 回 `null`），包在英文文字外的人設／收尾行／冒號都是中文，OpenAI 路徑更是每一段都送出純中文的 `instructions`——沒有 `[[ 語氣 ]]` 標記時預設語氣一律是「平穩敘述」。修法：新增英文指示並明白點名 number／year／percentage／currency 等一律用英文唸，所有包裝字串改成 per-language 標籤表（人設行、講者人設行、收尾行、冒號、預設語氣、`instructions` 標籤），英文請求裡不再出現任何中文；`splitByToneMarkers` 的預設語氣改由 deck 語言決定。英文講者人設行刻意寫成 `Persona for Speaker 1:`，否則會被多人模式的 `Speaker 1:` 偵測誤判成對話。中文措辭一字未改。測試 20/20（新增 4 項守門，含「英文請求不得含 CJK 字元」）、相關套件 130/130、後端全套 2081/2110 且 26 個失敗與 master 逐項相同；未用真實 TTS 模型實測 | fix/tts-english-number-language → master |
| 2026-09-06 | （使用者回報）英文輸出時逐字稿編輯區的「2499 字 · 10:25」字數與時間都不對（該頁實際約兩分半）。根因是整列建立在「一個字元 ≈ 一個音節」（`chars / 4`）上——中文成立，英文一個字平均五、六個字元，字數約三倍、時間也就高估三、四倍；而且 `[[ 語氣 ]]` 標記與 `Speaker N:` 標籤這些送進 TTS 前就被剝掉的東西也被算進去了。改為照文字自己的語言計數：CJK 逐字（維持每秒 4 字）、拉丁逐詞（140 字/分，與後端換算逐字稿長度目標的同一組數字），兩邊相加；依據是文字本身而非簡報語言設定，所以單頁被改寫成另一個語言也對，中英夾雜就兩種單位各算一份。標籤跟著單位走（`{n} words`／「{n} 個英文字」／合併形式），次要語言佔比不到一成不換單位但時間照算。順手刪掉沒人用、與新版矛盾的第二份 `chars ÷ 4` 實作 `lib/speechDuration.ts`。測試 11/11（原 4，含約 2500 字元雙人英文頁 10:25 → 1:57 的回歸守門）、前端 `tsc`＋`vite build` 通過、全套 1130/1130；以截圖文字實地驗算 `311 字 · 1:18` → `30 個英文字 · 0:13`。未做實機視覺驗證 | fix/english-script-length-estimate → master |
| 2026-09-06 | （使用者回報）用 OpenRouter 產生 Gemini 語音全部失敗。實測 live endpoint 找到根因：OpenRouter 已把 `google/gemini-2.5-flash-preview-tts` 下架（`400 … does not exist`），現行模型是 `google/gemini-3.1-flash-tts-preview`（回 200 `audio/pcm;rate=24000;channels=1`，多人模式 passthrough 也正常）。另一半是我們自己的漂移：設定頁的 placeholder 與說明從第一版就寫 3.1，後端預設卻是 2.5，「留空用預設」發下去的是不存在的模型。修法：更新預設；`ttsModelRetirement.ts` 在兩條解析路徑（環境變數、帳號 settings.env）把已知下架的模型名換掉並各警告一次（只列證實不存在的——直連 Gemini 的 2.5 不動，Google 沒退役它）；`GEMINI_TTS_MODEL` 一併升到 3.1 以維持既有的「兩個 provider 同代」守門（直連未實測，本機無 Gemini 金鑰）；「模型不存在」的錯誤補上該去哪裡改的說明。新增守門測試：前端提到的每個 TTS 模型名都必須等於後端預設。測試 10 項全綠、後端全套 2090/2119（26 個失敗與 master 逐項相同）、前端 1130/1130；端到端以使用者帳號走專案程式碼路徑實跑產出 2.18 秒音檔 | fix/openrouter-tts-model-retired → master |
| 2026-09-07 | （使用者要求）帳號選單加上登入首頁的 QR Code：上課前要讓一整班連進來，唸網址是最慢的做法。重用播放頁分享碼用的同一個產生器（`buildJoinQrImageUrl`），站上維持一套 QR 產法、不加前端相依；「登入頁」就是站台根網址（沒有獨立 /login，Google 登入按鈕在首頁）。三個讓它在教室裡真的能用的細節：QR 固定白底（深色模式下黑碼配深色面板相機讀不到）、網址同時以文字印出並可複製、`localhost` 先警告別人掃不到（伺服器不知道自己對外的網址，判斷看主機名，區網 IP 不會被誤警告）。測試 17 項（7 純函式＋5 真的用 react-dom/server 渲染＋5 接線守門）、前端 `tsc`＋`vite build`＋全套 1147/1147；用真的 Chrome 在淺色／深色各截圖驗證且 QR 圖確實載入成功。merge 回 master、重建前端並確認伺服器供應的 bundle 已含新功能。選單本身未能端到端點過（部署擋在 Google OAuth 後） | feat/login-qr-code → master |
| 2026-09-06 | （使用者回報）剪下後預覽幾乎空白：縮圖與封面改由剪下原圖產生、過期縮圖在請求時重建；detail 回 `has_cutouts`，一般面板改用完整圖播放以保留揭露動畫。後端 14/14、前端 1128/1128。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/cutout-preview-source → master／worktree/demo16 |
| 2026-09-06 | （使用者回報）剪下的貼圖會蓋住焦點框等動畫。原因：疊加效果依規格順序繪製，剪下效果被加在最後就在最上層。改為固定分層：`overlay-image`（頁面內容）永遠畫在標註類效果（焦點框、聚光、指標、文字說明、圖案）下面，各組內維持規格順序（`orderOverlayEffects`，`SlideRenderer` 使用）。測試 1 項；前端全套 1129/1129。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/overlay-image-under-annotations → master／worktree/demo16 |
| 2026-09-06 | （使用者回報）`UvfBOfejHb` 第 4 頁剪下的十塊都沒放回去。查證：該頁已有 14 個 AI 焦點效果，加 10 個疊加圖片超過當時上限 20，規格驗證失敗、效果一個沒寫，但底圖已抹除、補丁已記——圖上留洞。修正（文件 §9.11）：上限提高到 40（前後端同步）；剪前預檢容量，超過就 409 `ANIMATION_LIMIT`、不動任何檔案也不呼叫模型；清單以 `missingEffect` 標示沒效果的塊，面板可一鍵「補上動畫效果」（`POST …/cutouts/reattach`），每次套用結束也自動嘗試補回。該頁已在 demo16 補回。後端 `cutout-history` 6/6、`page-animation` 123/123；前端 1129/1129。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/cutout-effect-limit → master／worktree/demo16 |
| 2026-09-06 | （使用者要求）動畫編輯器每個效果收成一列摘要（類型、時機、長度、內容摘錄），點開才展開完整編輯表單、一次只展開一個；Ctrl 點擊維持多選。摘要純函式 3 項測試＋守門 1 項；前端 1133/1133。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/animation-editor-accordion → master／worktree/demo16 |
| 2026-09-06 | （使用者要求，承上）動畫摘要列加入：效果位置的迷你圖、時鐘格式的開始時間與長度、對應的逐字稿句子（「第 N 句：…」，觸發型取其句、時間型取當時正在講的句）、疊加圖片的素材縮圖。純函式 2 項測試；前端 1135/1135。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/animation-summary-details → master／worktree/demo16 |
| 2026-09-06 | （使用者要求，承上）動畫摘要列：拿掉編號、位置迷你圖放大到 72×40，插入圖片效果直接顯示圖片本身（72×44）取代迷你圖，位置改放滑過提示。守門測試補 2 項；前端 `tsc`＋`vite build` 通過。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/animation-summary-thumbs → master／worktree/demo16 |
| 2026-09-06 | （使用者要求，承上）動畫摘要列：hover 不再顯示位置文字，改彈出預覽——插入圖片顯示圖片本身、其他效果顯示標示框底下的投影片切圖（CSS 從頁面圖裁出，有剪下的頁用未剪縮圖）；清單改依解析後的開始時間排序（同時間依規格順序），移除 ▲▼ 手動排序。純函式 `cropStyleForBox` 1 項測試、守門 1 項；前端 1137/1137。過程中曾因腳本誤把 `AnimationEditorTab.tsx` 清空，已從 git 還原後重做，未進入任何 commit | feat/animation-summary-hover-sort → master／worktree/demo16 |
| 2026-09-06 | （使用者回報）插入圖片 hover 的預覽太小：彈出寬度從 320px 改為 `min(640px, 60vw)`、圖片最高 70vh，切圖預覽同寬。已確認 Tailwind 有產出該任意值樣式。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/animation-hover-preview-size → master／worktree/demo16 |
| 2026-09-06 | （使用者回報「還是很小」）真正原因是效果清單容器 `overflow-y-auto` 把絕對定位的彈出層裁成縮圖大小，寬度樣式其實有生效。改為 `position: fixed`，依縮圖在畫面上的位置彈出（下方放不下就改在上方），寬度 640px（不超出視窗）以行內樣式指定。守門測試更新。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/animation-hover-popover-fixed → master／worktree/demo16 |
| 2026-09-06 | （使用者回報）`UvfBOfejHb` 第 4 頁第 13 句的動畫比語音晚一點。查證：字幕同步是「估算」模式（`SUBTITLE_SYNC_MODE=estimate`，該頁沒有 whisper 時間軸），估算把每段對話開頭的「Speaker 1:／Speaker 2:」標籤當成朗讀字數計時，但 TTS 會把它去掉不唸，每個有標籤的句子多算約 1.5 秒，後面的句子與掛在句子上的動畫全被往後推（第 13 句約晚 1.5 秒）。修正 [subtitles.ts](frontend/src/lib/subtitles.ts) 的估算：字數不算標籤，換講者時補 0.25 秒停頓（實際語音有這段空隙）。新增 1 項測試；前端全套通過。若要完全精確可把該帳號的字幕同步改成 whisper 模式，重生語音時會產生逐句對齊的時間軸。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/subtitle-estimate-speaker-labels → master／worktree/demo16 |
| 2026-09-06 | （使用者要求）進入新頁時，第 0 秒或第一句開頭的動畫要立刻執行，即使在停止狀態。純函式 [pageEntryTime.ts](frontend/src/lib/pageEntryTime.ts)：停在頁首（≤0.05 秒）且未播放時，時間軸呈現在所有開場效果進場完成的時刻，但不超過下一個效果的開始；按播放時 seek 回真實時間讓進場照常演出。接進 `useGsapSlideTimeline` 的建立、播放／暫停切換與飄移校正三個 seek 點。純函式 2 項測試、守門 1 項；前端 1141/1141。merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/page-entry-opening-effects → master／worktree/demo16 |
| 2026-09-07 | （使用者指正）簡報筆動畫步驟：第一個效果不在第 0 秒或第一句開頭時，進頁的空白畫面要算第一步——四個效果五步，徽章進頁顯示 1/5、從第一個效果按 ← 回到空白頁而非翻頁；效果在開頭的頁面步數不變、該步正規化為第 0 秒。步驟函式多收第一句開始秒數（Whisper 前導不會多出一步），鍵盤與徽章兩處同算法。純函式測試 5/5、守門 19/19、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端；未實機驗證 | fix/animation-steps-initial-state → master／worktree/demo16 |
| 2026-09-07 | （使用者回報）`TNQ62wZM_z` 第一頁的簡報筆步驟前兩步都沒有動畫：暫停時 seek 到效果開始秒數，時間軸停在淡入的第 0 幀（透明度 0），每一步都慢一拍。把進頁的 `pageEntryPresentationTime` 推廣成「暫停時停在任何有效果開始的時刻，就呈現在那些進場完成的時刻、不超過下一個效果開始」。測試 3/3、守門通過、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端；未實機驗證 | fix/presenter-step-paused-presentation → master／worktree/demo16 |
| 2026-09-07 | （使用者回報）簡報筆從第一步按 ← 翻回上一頁時停在上一頁的第一步（第 0 秒、什麼都沒出現），應該停在最後一步。鍵盤處理在判斷翻回上一頁時記下目標頁碼，等該頁規格解析完成與音訊 metadata 就緒後 seek 到最後一步。守門測試 14/14、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端；未實機驗證 | fix/presenter-step-back-lands-on-last-step → master／worktree/demo16 |
| 2026-09-08 | （使用者回報）頁面備註不支援多層縮排：共用的 Markdown 渲染器把條列壓成一層。改為依縮排建樹（2／4 格或 Tab 一層、退層歸回對應層、有序無序互巢），前端元件與後端雙胞胎同步。前端新測試 4/4、後端 `page-elements` 15/15、`tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/markdown-nested-lists → master／worktree/demo16 |
| 2026-09-09 | （使用者要求）提供一個可以給 ChatGPT 用的 MCP 伺服器。既有 MCP 只講 stdio，而 ChatGPT 只連公開 HTTPS、且自訂 connector 的認證只有「OAuth」或「不認證」——沒有欄位可以填 MCP auth token，token 塞進網址又會被判不安全，所以必須真的實作 OAuth。後端新增 `POST /mcp`（無狀態 Streamable HTTP，工具定義與實作沿用 `mcp-server.ts` 的 `TOOLS`／`callTool`，仍走 REST API 以保留權限檢查與狀態機守門）與一個最小 OAuth 2.1 授權伺服器（探索 metadata／動態註冊／授權碼＋PKCE S256／refresh 輪替，token 以 SHA-256 入庫，授權綁定按下核可的帳號、權限不放寬）。補上 ChatGPT 硬性要求的唯讀 `search`／`fetch`（`search` 借用既有 `/api/search`，沿用其語意搜尋與可讀性過濾）。`mcp-server.ts` 只改成可被 import：base URL 與 token 改為 per-call 情境、stdio 只在自己是進入點時啟動，零依賴性質與既有 112/112 測試不變。踩到的陷阱：`WWW-Authenticate` 帶中文會讓 Node 以 `ERR_INVALID_CHAR` 回 500、client 因此看不到 `resource_metadata`。新增 26 條測試（全走真 HTTP，逐條釘住 PKCE、授權碼一次性、未註冊 redirect_uri 不轉址、refresh 輪替失效等安全性質，並驗證建立的簡報屬於授權帳號）；後端全套 2150/2121，26 個失敗與 master 基線逐字相同。文件新增 `docs/chatgpt-mcp-guide.md`。**未對真正的 ChatGPT 實測**（需公開 HTTPS 網址與 Developer Mode 帳號） | feat/chatgpt-mcp-connector |
| 2026-09-09 | （使用者要求）把 HTTPS 憑證從自簽換成 Let's Encrypt。起因是 ChatGPT 的 connector 會驗憑證，自簽的一律拒絕——實測 `https://download.homescenario.com:7701` 拿到的是 `CN=localhost` 自簽憑證，指紋與本機 `.certs/localhost-cert.pem` 完全相同，確認後端是自己在 3000 終結 TLS、路由器把外部 7701 轉進來。在這台跑 ACME 走不通：對外 80 被轉到另一台跑 Apache 的機器（本機 80 是 nginx 預設頁、對外 80 回 Apache 頁，兩者不同），HTTP-01 的驗證請求永遠落不到這裡；DNS 託管在戰國策（coowo）也沒有可用的 API 做 DNS-01。使用者指出簽發那台已有現成憑證，故改為 scp 同步：新增 [sync-letsencrypt-cert.sh](scripts/sync-letsencrypt-cert.sh)，抓 fullchain＋privkey，安裝前驗證（可解析、兩者為同一對、未過期），沒變更就完全不動作（cron 反覆跑不會重啟健康的服務），抓壞了也保留舊憑證不讓服務掛掉。憑證與自簽那組分開放，`localhost-*.pem` 留給本機開發。`.env` 設 `START_HTTPS_*_PATH` 指向新憑證，並補上 `MAKESLIDE_PUBLIC_URL`／`MAKESLIDE_MCP_LOOPBACK_URL`——loopback 不能用 127.0.0.1，憑證簽給主機名、連 IP 會 hostname 不符。cron 每日 04:17 同步。驗證：以臨時 HTTPS server 實測 Node 載得起來、TLS 驗證通過、issuer 為 Let's Encrypt、SAN 為 download.homescenario.com、效期至 2026-12-07。**注意 `tsx watch` 的 touch 重啟只在完整重啟過一次之後才夠**（子行程繼承父行程啟動時的 `HTTPS_KEY_PATH`），故首次必須完整重啟 `start.sh`——由使用者自行挑時間執行，本輪未重啟、線上仍為舊憑證 | chore/letsencrypt-cert-sync |
| 2026-09-09 | （使用者要求）把 `chore/letsencrypt-cert-sync` 與 `feat/chatgpt-mcp-connector` 以 `--no-ff` merge 回 master。merge 前先補掉一個安全缺口：`.gitignore` 只逐一列了 `localhost-{cert,key}.pem`，沒有涵蓋同步腳本新裝的 `letsencrypt-*.pem`，私鑰只差一次 `git add -A` 就會進版控——改成排除整個 `.certs/`，消掉這一類錯誤而不是再補一個檔名。merge 後完整套件跑出 6 個新失敗，查出是**我自己測試的缺陷而非 merge 造成**：這次在 `.env` 設的 `MAKESLIDE_PUBLIC_URL`／`MAKESLIDE_MCP_LOOPBACK_URL` 會被 config.ts 的 dotenv 載進 `process.env`，於是遠端 MCP 測試回報的 metadata 變成正式網址、工具呼叫的迴圈請求**打到線上主機**（token 對不上只會拿到 401，沒有留下副作用，但測試會對線上服務發請求本身就是缺陷）。修法是在測試檔頂端把這兩個變數 delete 掉，讓測試與這台機器怎麼部署無關。驗證：後端 tsc 全綠、MCP 相關 112/112、完整套件 2150 項 2121 通過 26 失敗，失敗清單與 master 基線逐字相同。**線上仍跑舊程式碼**，要等下一次重啟 `start.sh` 才會有 `/mcp` 路由 | chore/letsencrypt-cert-sync＋feat/chatgpt-mcp-connector → master |
| 2026-09-09 | （使用者要求）MCP 也能改頁面型別與 React 頁的程式碼。使用者問「有沒有功能可以改頁面類別、並在是 react 時直接改其中的 script」，查出 UI 與 REST API 都有、**MCP 一個都沒有**：53 個工具裡 notebook 方向齊全，React 方向整個缺席。新增四個工具（`get_page_react_slide`／`set_page_react_slide`／`generate_page_react_slide`／`convert_react_page_to_slide`），全部建立在 React 分頁本來就在用的 REST 端點上（那條路上有權限檢查與烘焙守門，繞過去等於關掉它們），ChatGPT 的 HTTP 傳輸沿用同一份 `TOOLS` 因此一起有了。兩件不講清楚 agent 就會做錯的事寫進了工具回應：從沒當過 React 頁的頁面也讀得到程式碼（後端回骨架），所以回應開頭必須講出真正的型別；轉回圖片時的烘焙就是把加上去的東西變成像素的那一步，失敗不吞掉，`force` 的描述直接寫明後果是退回舊圖。程式碼契約（`window.SlideComponent`、不可 import／export、60000 字）在送出前先擋一次——那一行的缺漏從編譯錯誤看不出來。長度上限是複製而非 import（`mcp-server.ts` 必須維持零依賴可單檔執行），另加守門測試比對後端實際值。文件補上「React 投影片頁面」一節並把過時的「47 個工具」更正為 53。測試 14 條，13 條先確認改動前會失敗；進入 React 模式需要瀏覽器而測試環境停用烘焙，該條依環境斷言正確行為並**兩個分支都實跑過**。後端 tsc 全綠、MCP 相關 133/133、完整套件 2171 項 26 失敗且與 master 基線逐字相同。已以 `--no-ff` merge 回 master。線上要等下次重啟 `start.sh` 才會有這四個工具 | feat/mcp-react-slide-tools → master |
| 2026-09-12 | （使用者要求）把 OpenAI 圖片生成模型從 `gpt-image-2` 換成 `gpt-image-2.5`。實際生效的是 `.env` 的 `OPENAI_IMAGE_MODEL`（它會蓋過 config 預設值），所以三處一起改：`backend/src/config.ts` 的 zod 預設值、`.env.example`，以及本機不進版控的 `.env`；`aiSettings.ts` 裡舉例用的模型名稱註解也一併更新。cgu-air／openrouter 若有設定自己的圖片模型名稱則不受影響，沒設定時會跟著改用新名稱。沒有動 `images.edit` 的尺寸（1536x1024）等參數。後端 tsc 全綠。線上要等下次重啟 `start.sh` 才會用新模型 | chore/gpt-image-2.5 → master |
| 2026-09-12 | （使用者要求）用單元測試實際驗證圖片模型，結果**推翻了上一筆**：OpenAI 回 `400 The model 'gpt-image-2.5' does not exist.`，重啟後產圖與 inpaint 會全部失敗。新增 `backend/test/live-image-model.test.ts`，會真的打 API 並計費，所以預設略過，要設 `MAKESLIDE_LIVE_IMAGE_TEST=1` 才跑；`MAKESLIDE_LIVE_IMAGE_ACCOUNT` 指定用哪個帳號的 key 與路由（和產投影片一樣走 `getImageClient`），`MAKESLIDE_LIVE_IMAGE_PROVIDER=openai` 則可繞過路由直接打 OpenAI。測兩件事：`images.generate` 1536x1024，以及帶 mask 的 `images.edit`（inpaint 走的路徑），兩者都驗證回傳圖片的尺寸。查過程還發現：帳號 111891044144240617135 的 LLM provider 是 cgu-air，所以圖片也送 CGU Air，但那裡回 `401 Invalid API key`——**這跟模型無關，是那把 CGU Air key 本身無效**，這次沒有處理。直接打 OpenAI 時，對照組 `gpt-image-2` 兩項通過，證明測試與 key 都沒問題；模型清單裡只有 `gpt-image-2.5-flare`／`gpt-image-2.5-sunburst` 兩個變體，實測兩者都通過（flare 約 9 秒、sunburst 約 12–14 秒），使用者選了 **flare**。`config.ts` 預設值、`.env.example`、本機 `.env`、`aiSettings.ts` 註解都改成 `gpt-image-2.5-flare`，改完不設覆寫變數再跑一次，兩項通過；後端 tsc 全綠 | test/live-gpt-image-2.5 → master |
| 2026-09-12 | （使用者要求）試 CGU Air 能不能用新的圖片模型，結果發現**上一筆的改動會讓所有 CGU Air 帳號無法產圖**：CGU Air 帳號沒填 `CGU_AIR_IMAGE_MODEL` 時沿用 `OPENAI_IMAGE_MODEL`，而 CGU Air 的 `/models` 最新只到 `gpt-image-2`，送 `gpt-image-2.5-flare` 會得到 `500 OpenAI pricing is not configured for model`。這台機器上三個真實帳號都用 cgu-air、而且都沒填圖片模型，重啟後會一起壞掉。修法（使用者選的）：新增 `CGU_AIR_DEFAULT_IMAGE_MODEL = 'gpt-image-2'`，`providerImageModel` 對 cgu-air 改成用這個值當後備，不再沿用 OpenAI 的模型名稱；OpenRouter 的後備規則不變。設定頁 CGU Air 圖片模型欄位的 placeholder／說明（中英文）改成「留空則用 gpt-image-2」。`image-client-provider.test.ts` 的後備案例改成斷言 `gpt-image-2`（修改前會拿到 `gpt-image-2.5-flare`），7/7 通過；前後端 tsc 全綠。實測（使用者同意用帳號 112007433750624192225 的 CGU Air key）：產圖與 inpaint 都通過，路由到 `provider=cgu-air model=gpt-image-2`。另外兩件事：帳號 111891044144240617135 的 CGU Air key 無效（`/models`、chat 都 401），這次沒處理；該帳號的 `LLM_PROVIDER` 在測試期間被改成 `openai`（不是這次工作改的） | fix/cgu-air-default-image-model → master |
| 2026-09-12 | （使用者要求）AI 導師加一個勾選框，讓學生可以要求使用教材以外的資訊。原本 system prompt 有一條【禁止杜撰】寫死「嚴禁引入教材以外的知識」，所以單加一個欄位沒用，要換掉的是那條規則本身。做法：把那段抽成 `routes/pdfs/askKnowledgeScope.ts` 的 `askKnowledgeScopeInstruction()`，接在原本的位置。**不勾選**時回傳原文，已比對與 master 逐字相同（139 字）；**勾選**時改成放寬版：以教材為主、教材沒涵蓋才用一般知識補充，教材外的內容必須逐處標示「（教材外補充）」，與教材說法不同時要指出差異，仍不准編造數據／引用／文獻／網址。放寬的是資訊來源，不是准許亂講。導師本來就沒有上網工具，所以「教材以外」指的是模型自己的知識。API 多一個選填欄位 `allowOutsideKnowledge: boolean`，沒勾時前端不送，request 與改動前相同。前端在「回答長度」下方加勾選框，預設不勾、每次開頁重設（與回答長度一致，不存 localStorage），生成中停用，滑鼠停留有說明，中英文字串都有。測試：後端 page-ask 系列 17/17（新增 3：勾選時換規則且保留引用／長度規則、`false` 與省略時 prompt 完全相同、非 boolean 回 400）；前端新增 `api.page-ask.test.ts` 檢查 request body（`askPageQuestion` 在位置參數中間插了新參數，最容易悄悄接錯）；前後端 tsc 全綠。實際打模型（gpt-5.6）問教材沒提到的「C4 與 CAM 植物差異」：不勾選時明確說教材沒涵蓋；勾選時用一般知識回答並逐段標示教材外補充。畫面沒有實際開瀏覽器看過 | feat/tutor-allow-outside-knowledge → master |
| 2026-09-12 | （使用者要求）加入「清除圖片」，用來強迫 AI 重新生圖、忽略原圖。關鍵不是加一個按鈕，而是既有的重生本質上是對現有圖片做 `images.edit`，設計上就會保留原本的版型——想重畫時這正好是錯的行為，而且靠提示詞叫模型別看它並不可靠。查出兩條重生路徑（`services/pageEditProposals.ts` 的單頁重生、`worker/regenerate.ts` 的整份重生）原本就有「底圖不存在就退回純文字生圖」的後備，所以把圖片刪掉本身就是「忽略原圖」的開關，不必另外加參數分岔。新增 `POST /api/pdfs/:id/pages/:n/clear-image`：刪掉頁面圖、縮圖、底圖（第 1 頁連封面與封面縮圖），`image_path` 設為 NULL（詳細 API 就會回報這頁沒有圖），使 cutout 歷史失效，並 commit 刪除（`git add` 對已刪檔案會記錄刪除，舊圖仍留在版本歷史）。刪之前先把原圖複製成該頁的候選圖，回傳 `candidate_image_url`，前端把它貼回聊天區，於是「救回原圖」就是既有的套用候選圖那一鍵（使用者選的做法）。刻意保留 `elements.json`：那是使用者自己加的元素、不是 AI 畫的，下一張圖會重新合成在它底下。React 頁面回 409——那裡的 JPG 是程式碼的烘焙結果，下次存檔就會重生，清掉毫無意義。清除後不自動重生（使用者選的），讓人可以先改提示詞。UI：問答區「修改圖片」旁新增「清除圖片」，只在該頁真的有圖時出現，按下先跳確認。另外修掉一個順帶的謊話：頁面沒有圖時畫面一律顯示「圖片產生中…」，但簡報已完成時根本沒有東西在跑，改成顯示「這一頁目前沒有圖片」。測試：後端新增 `clear-page-image.test.ts` 6 條（檔案與封面真的被刪、候選圖逐位元等於原圖且可經既有路由取回、**清除後重生從 edit 變成 generate**、重複清除回報沒有東西可清、React 頁 409 且不動任何檔案、未知頁 404）；前端新增 `clearImageWiring.test.ts` 4 條（確認框、reloadDetail、候選圖貼回聊天、按鈕出現條件、佔位文字、兩種語言字串齊全）。相關後端測試 30+28 全過、前端 1161 全過、前後端 tsc 全綠。畫面沒有實際開瀏覽器看過；MCP 尚未提供對應工具 | feat/clear-page-image → master |
| 2026-09-12 | （使用者要求）查「重生的圖為什麼常常和原圖不同風格、而且偏暗」，查出三個各自獨立的原因並分三個分支修掉。**(1) 暗色系的真兇在前端**：`useImageStyle.ts` 與 `PlayPage.tsx` 把簡報風格的初始值寫死成「簡潔商業風格，**以深色系為主**，文字清晰對比，版面留白充足」，而這個值每次重生都會以「整份圖片風格（固定套用）」送出，只有簡報自己存過風格時才會被覆蓋——資料庫裡 132 份簡報有 122 份（92%）沒存過。初始生成在沒設定時用的是後端的 `IMAGE_PROMPT_TEMPLATES[0]`（academic minimalist，soft neutral background，淺色），於是「初始淺、重生暗」。改成預設空字串，且沒設定時整段風格區塊不送（原本會送「(無)」，仍是模型會讀的一行），讓後端套用與初始生成相同的預設。單頁與整份重生兩條路徑都改。**(2) 風格漂移**：`pageEditProposals.proposePageImageEdit` 的 `stylePrompt` 寫死 `IMAGE_PROMPT_TEMPLATES[0]`，從不讀該簡報的 `image_style_prompt`，但初始生成與整份重生都讀——於是有設定風格的簡報，提示詞裡會同時出現「academic minimalist」和簡報自己的風格互打；而 MCP 工具與 AI 導師改圖提案這種沒有播放頁在後面的呼叫，根本拿不到簡報風格。抽出共用的 `deckImageStylePrompt()`，三條路徑都改用它。**(3) 順帶發現版本歷史在這台機器上根本沒運作**：`ensurePresentationRepo` 用 `git init -b main`，而 `-b` 要 git 2.28 以上，這台是 2.25，整個 init 直接拋錯；因為這裡的錯誤刻意設計成非致命，結果是「什麼都沒發生」——130 份簡報只有 2 份有 `.git`，圖片/逐字稿版本歷史、還原、GitHub 同步全部等於不存在。改成 `git init` + `git symbolic-ref HEAD refs/heads/main`，失敗改記 error（症狀是沉默，warn 沒人看得到），並修掉 `presentation-git-merge-conflict.test.ts` 自己 setup 裡同樣的旗標（那條測試因此從既有失敗變成通過）。驗證：新增前端 `imageStyleDefault.test.ts` 3 條、後端 `regenerate-uses-deck-style.test.ts` 3 條、`presentation-git-init.test.ts` 2 條，全部先確認改動前會失敗；前端 1168 全過，後端圖片相關 20/20、git 相關 45/45（另 3 條 react-slide-conversion 失敗在 master 上同樣失敗，屬既有基線）；前後端 tsc 全綠。查證過程中我誤刪了 `storage/dyp31H5T0t/pages/009.candidate.{neHNx1DXEF,SC-bseFPn_}.jpg` 兩個不是我產生的候選圖（清暫存檔時用「20 分鐘內修改」當條件），已告知使用者；因為第 (3) 點，那兩個檔案沒有版本歷史可還原 | fix/image-style-dark-default＋fix/regen-uses-deck-style＋fix/git-init-old-git → master |
| 2026-09-12 | （使用者要求）讓 AI agent 透過 MCP 把**帶動畫的 pptx** 搬進 makeslide：靜態頁變圖片頁、動畫頁變成可用上下鍵逐步播放的 React 頁，每一步配自己的旁白語音。設計寫在 `docs/pptx-animated-import-design.md`，分七期各自一個分支。**關鍵發現**：pptx 的動畫在 OOXML 裡是 `p:timing` 下的一串 click step，每步的 `p:spTgt/@spid` 指名這一下要讓哪些 shape 出現或消失——所以「第 k 步的畫面」＝把後面才出現的 shape 從 slide XML 切掉之後，交給 LibreOffice 算出來的那張圖，**還原度是原檔等級，完全不用 AI 猜版面**，AI 只負責它真正擅長的事：寫旁白。shape 的切除是位元組手術而非 DOM 重寫（namespace、屬性順序、`r:embed`、`p:extLst` 全部原封不動，任何差異都會變成畫面差異）。(1) `feat/pptx-parse`：自寫 XML 掃描器＋解析投影片順序／click step／文字（12 測試，含真檔 26 頁／17 動畫頁／136 frame）。(2) `feat/pptx-frames`：LibreOffice 批次轉檔＋pdftoppm 出圖（3 測試，真的跑 LibreOffice，驗證每一步畫的比前一步多）；最後一步與靜態頁共用原檔的單次轉檔，136 frame 只需 110 次變體轉換。(3) `feat/react-slide-steps`：新增 `<uid>.steps.json` 與沙箱的步驟顯示機制——React 投影片契約要求元件是靜態的（重繪會洗掉使用者的文字覆寫），所以**步驟不能用 React state**，改由沙箱執行環境依 `data-ms-step-layer` 屬性顯示／隱藏，步驟經 postMessage 傳入，和主題、覆寫走同一條路（後端 8＋前端 2 測試）。(4) `feat/step-playback`：上下鍵逐步（全螢幕與一般模式都可用）、每步播自己的語音、播完自動進下一步；暫停時只換畫面不出聲；沒有旁白的步驟是靜音而不是回頭播整頁（8 測試）。(5) `feat/pptx-import`：`POST /api/pdfs/from-pptx` 立刻回傳並在背景轉檔，含狀態端點；每頁仍保留一張完成畫面的 JPG，讓縮圖／匯出／沙箱失敗時的退路都不必知道步驟的存在；步驟畫面存成 WebP 頁面素材（同一份文件要把所有 frame 以 data URL 帶進沙箱，WebP 大約省一半）（4 測試）。(6) `feat/pptx-narration`：模型**不看圖**，而是被告知每一下點擊讓哪些字出現（這個資訊 pptx 本身就有），逐步寫旁白再逐步 TTS；每步語音重用整條 TTS 路徑（供應商選擇、語氣標記、響度、故障切換）(4 測試)。(7) `feat/mcp-pptx`：`upload_pptx`／`get_pptx_import_status`／`narrate_pptx_steps`／`get_page_steps` 四個工具＋旁白端點與文件（5 測試）。**實測**（使用者指定的 `computational Graph (2).pptx`）：真的跑完整匯入，26 頁、17 個動畫頁、127 步，234 秒；抽查第 3 頁的第 0／3／8 步畫面與原檔逐步一致；第 3 頁用真模型產生 9 步旁白＋語音共 50 秒，內容確實跟著動畫走（第 1 步講輸入 a、b、c，第 2 步講 b×c 得到 u……）。相關測試 57/60 通過（3 個失敗是既有基線：react-slide-conversion 需要瀏覽器烘焙，master 上同樣失敗）、前端 1178 全過、前後端 tsc 全綠。**尚未做**：整份簡報的旁白還沒跑（只跑了第 3 頁，其餘 25 頁要花 LLM／TTS 費用，待使用者決定）；瀏覽器裡的實際播放尚未親眼驗證；MCP 工具尚未透過真的 MCP client 端對端跑過 | feat/pptx-parse＋feat/pptx-frames＋feat/react-slide-steps＋feat/step-playback＋feat/pptx-import＋feat/pptx-narration＋feat/mcp-pptx → master |
| 2026-09-12 | （使用者要求）把 `computational Graph (2).pptx` 整份跑完旁白，並修掉實跑中暴露的三個缺陷。**旁白**：26 頁、136 個步驟全部產生旁白並合成語音，零失敗，1366 秒；抽查第 16 頁（25 步）內容正確，但只揭露無文字圖形的那幾步旁白偏空泛（先天限制：步驟是用「這一下讓哪些字出現」描述的）。**缺陷 1（使用者回報）**：每一段動畫語音播完會自動暫停。原因是瀏覽器在媒體播完時**先送 `pause` 再送 `ended`**，所以進到 ended 處理時狀態早已是暫停，下一步的語音被載入卻從未開始播；換頁那條路徑一直有明確重設播放狀態就是為了這個。修法相同：步驟前進時一併重設播放狀態。順手修掉相關問題：某一步播完後按播放會跳下一頁，改成繼續下一步（2 條回歸測試，其中一條我第一次寫錯——它比對到我自己註解裡引用的程式碼文字，改成先濾掉註解）。**缺陷 2**：匯入完成但還沒配旁白的簡報，頁面停在非終端狀態，而 `recoverOrphanedAddPagesPages()` 會把「已完成簡報裡的非終端頁面」當成重啟殘骸標記失敗——線上舊版 server 在我匯入後幾分鐘內就把第 6–26 頁標成失敗。改用本 repo 既有的終端頁面狀態 `audio_ready`（`from-pages.ts` 對複製頁面同樣處理並有註解說明），旁白階段也不再把已完成的頁面降回 `script_ready`；回歸測試直接呼叫那個掃描驗證不再誤傷。**缺陷 3**：`rescanPendingOnStartup()` 會把所有 `processing` 的簡報重新丟進 PDF 主流程，包含匯入到一半被中斷的 pptx（結果是「找不到 source.pdf」——這份簡報的錯誤訊息正是這句）。改成跳過 pptx 來源並標記為失敗、訊息說明是匯入被重啟中斷請重新上傳；一般 PDF 仍照常重新排入（3 測試）。另外在真的 Chrome 裡驗證沙箱逐步顯示：step 0 只有第 0 層、step 3 顯示 0–3 層、step 8 全部 9 層，畫面與原簡報一致；最重的一頁（25 步）沙箱文件約 1MB、平均每頁 219KB。已把該簡報被誤標的 26 頁狀態與錯誤訊息清乾淨 | fix/step-audio-autoplay＋fix/pptx-import-page-status＋fix/pptx-import-restart-recovery → master |
| 2026-09-12 | （使用者回報）產生的逐字稿是逐頁逐步各自生成的，前後文不連貫，而且顯然沒有理解整份簡報的目標，只是在唸每一步新增了什麼。**原因**：第一版旁白唯一得到的資訊就是「這一下點擊讓哪些字出現」，模型既不知道整份在教什麼，也看不到頁與頁之間的關係。**改成兩階段**：(1) `services/pptx/narrationPlan.ts` 一次讀完整份投影片寫出講稿大綱——整份的目標與脈絡，加上每一頁的目標、要講到的重點、如何承接上一頁。一次而不是逐頁，因為要的正是頁與頁之間的脈絡，逐頁的模型看不到它；模型漏掉的頁面仍會補上空白項目，讓旁白退化成「沒有額外脈絡」而不是壞掉。(2) `stepNarration.ts` 拿著整份目標、這一頁的目標與重點、上一頁與下一頁在講什麼，把講解分配到各步驟：第一步開題並承接上一頁、中間依重點推進、最後一步收尾或帶到下一頁；畫面變化只用來決定「講到這裡時學生看得到什麼」，提示詞明確禁止「這一步顯示…」「畫面出現…」這類描述畫面的句子。**大綱寫進簡報**（使用者追加要求）：每一頁的內容文字下方以 `【講稿大綱】` 標記附上該頁大綱，簡報來源文字開頭附上整份目標與脈絡——所以它是使用者看得到、改得動的大綱，不是藏在提示詞裡的東西；重跑會取代該段而不是疊加，並可用 `reusePlan` 沿用改過的大綱重新產生旁白而不重複付費。新增 7 測試（一次讀完整份、漏頁不壞、規劃失敗仍可產生旁白、大綱寫回不疊加、提示詞帶上下頁脈絡且禁止描述畫面），pptx 相關 53/53 通過、tsc 全綠。**實跑**：大綱 68 秒，內容正確（建圖→前向→數值微分對比連鎖律→反向→走訪順序→Python 動態建圖→總結）；整份重跑 26 頁／136 步全部重寫並重新合成語音，零失敗，1285 秒。抽查跨頁銜接成立：第 3 頁結尾「next, we'll see how a small input change propagates」→ 第 4 頁開頭「Now that we can evaluate the graph forward…as our baseline for measuring sensitivity」→ 第 5 頁「Continuing the perturbation method…」。第 26 頁結尾提到期中考一度被我當成編造，查證後發現投影片上本來就寫著「This will be in the mid term!!!」，是忠實轉述 | feat/narration-from-deck-outline → master |
| 2026-09-13 | （使用者要求）用 MCP 寫的逐字稿也要進版控。起於使用者問「之前的逐字稿是 makeslide 依提示詞產生的還是 MCP 寫進去的」——查出五條寫入路徑有四條會提交進簡報 git，只有 `PUT /script` 不提交，而那正是逐字稿編輯框儲存與 MCP `set_page_script` 走的路：這樣寫進去的稿子沒有版本可還原，`/script/history` 也看不到。補上提交，並在訊息記下來源（bearer token→`via MCP`，其餘→`via API`）。這個區分不是裝飾：在這之前「這頁是 makeslide 產生的還是 agent 寫的」之所以答得出來，正是因為 agent 的寫入不留 commit，現在它留了，訊息就得承擔原本由「沒有記錄」承擔的資訊。判斷來源不需新機制——`server.ts` 早就把 bearer token 換成 email 為 `<account>@mcp.local` 的合成 session，改為共用常數後由 `isMcpTokenRequest()` 讀它。內容沒變不會多一個版本（`commitPresentationFile` 是 no-op）。測試 6 條，4 條行為測試先確認修正前會失敗；presentation-git 20/20，相關套件合計 131/131 | feat/script-put-version-control → master |
| 2026-09-13 | （使用者回報）「react page 明明有語音卻顯示無語音」。與 React 無關：動畫 PPTX 匯入的頁面語音是一步一段（`<uid>.step-00.m4a`…）、`pages.audio_path` 留空，所以頁層級 `audio_url` 是 null、真網址在 `steps[].audio_url`；任何用頁層級欄位問「這頁有沒有語音」的地方都會把錄了五段旁白的頁判成無聲，播放鍵因此 disabled 並標成「此頁無語音」。實測這台機器 17 個分步頁面全部如此且全部是 React 頁（`importPptx` 經 `writeReactSlideForPage` 建立），所以看起來像 React 頁的毛病；另外 27 個非分步 React 頁都正常。修法是一律改問本來就答得對的 `playableStepAudioUrl`（一般頁自動退回頁層級）：seek、seek-to-time、retry、pause-playback 效果、`<audio>` 兩條錯誤路徑、面板播放鍵與「已暫停」圓標，並讓 context 帶解析後的 `currentStepAudioUrl`，使面板判斷的值與播放器載入的是同一個；預取下一頁改問第 0 步。測試 3 條原始碼守門先確認修正前會失敗，音訊相關套件 30/30 | fix/step-page-audio-detection → master |
| 2026-09-13 | （使用者回報）播放器控制列的 play/pause 圖示不見了。查證屬實：是 `f25c7400`（四大版面抽離重構）把它搬到投影片舞台右上角，原位置（頁碼與「下一頁」之間）只留下一行註解——剩下那列有音量、有進度條、有上下頁，卻沒有任何地方可以開始播放。按鈕放回原位，並讓兩處共用同一個 `renderPlaybackButton`：它其實是三顆按鈕（載入失敗→重試／沒有旁白→disabled 並說明／真正的切換），手寫兩份必然漂移；notebook 頁不畫按鈕而不是畫一顆按不動的，「無旁白」沿用當輪修好的分步語音判斷。舞台角落那顆保留（看著投影片就能按），是否只留一顆待使用者決定。測試 3 條先確認修正前會失敗；抽出共用函式後回頭更新分步語音守門，並還原舊程式碼重跑確認它仍會失敗（未退化成恆真）。前端 tsc＋vite build 通過。未做實機視覺驗證（部署擋在 Google OAuth 後） | fix/player-row-play-button → master |
| 2026-09-13 | （使用者要求）有動畫的頁面要顯示有幾個動畫、目前在第幾個。全螢幕早有這顆徽章，一般播放頁完全沒有——一頁分五段建構的投影片看起來和只有一個淡入的沒兩樣。徽章補在投影片上緣（與全螢幕同位置，換模式時資訊不跑掉），並刻意重用 `animationStepTimes`／`animationStepPosition` 而不是數 `effects.length`：同時起跑（0.15 秒內）的效果算一個步驟、`pause-playback` 不算（逐步前進不會停在它上面），否則會告訴講者有五個可以按而實際只有三個，也讓全螢幕徽章、方向鍵與這顆徽章不可能各說一套。沒有動畫或動畫被關掉的頁面不顯示徽章而不是顯示 0/0。測試 4 條，兩條行為守門先確認改動前會失敗，另兩條補上計數規則的覆蓋；相關套件 43/43、前端 tsc＋vite build 通過。未做實機視覺驗證；側欄頁面清單仍看不出哪頁有動畫，分步頁的「第幾步」也還沒一併顯示 | feat/animation-step-badge-panel → master |
| 2026-09-13 | （使用者要求）「react 動畫也要顯示」。查出 React 頁上的動畫有兩套完全不同的機制，而上一輪的徽章只認得一套：GSAP animation spec（效果各有 start 秒數、掛在時間軸上跟旁白一起跑，本機 3 頁）與 PPTX 分步建構（每個 build 步驟存成 page step，`<uid>.steps.json` 加每步各自的旁白，畫面由 `SlideRenderer` 的 `step` 參數決定、用 ↑／↓ 切換，本機 17 頁且 `animation_spec_path` 全空）——後者因此被當成沒有動畫，一般模式與全螢幕都不顯示；實測兩者互斥。新增純函式 `slideStepBadgePosition` 同時回答兩種（有 page step 就用它、否則看 spec，分步優先，因為 page step 決定哪些圖層在畫面上、spec 是在其中一層裡做動畫），兩個檢視都改問它；徽章文字相同（回答的是同一個問題），只有 tooltip 依 `kind` 不同（時間軸 vs ↑／↓），全螢幕原本寫死的 spec 說明也跟著改。0-based 的播放步數夾進 `1..stepCount`，避免「0/5」與「6/5」。測試：純函式 3 條＋接線守門擴大到全螢幕，先確認改動前會失敗；相關套件 59/59、前端 tsc＋vite build 通過。未做實機視覺驗證；一頁同時有 spec 與 page step 時只顯示分步那組 | feat/build-step-badge → master |
| 2026-09-13 | （使用者回報）PPTX 匯入的第 10 頁「第五步把之前的元素都顯示了出來，而且少了最後一步」。兩個現象同一個根因：`renderFrames.ts` 的省成本捷徑假設「最後一格＝原始檔的樣子」，而這只在沒有退場效果時成立。該頁的點擊序列會用 exit 把前一組說明換掉（`entr 434` →「`exit 434`＋`entr 439`」→「`exit 439`＋`entr 443`」→ `entr 446`），所以全部點完的畫面比原檔少東西；最後一格拿了原檔那張，把兩組早該退場的文字畫回來疊在最後的長算式上，而真正的最後一格從未被渲染。改成由 `hiddenShapeIdsForStep` 回答「這一格有沒有藏起任何形狀」，`canRenderFromOriginal` 只在空集合時才走原檔——靜態頁與沒有 exit 的動畫頁仍享有原本的成本優化。`buildStepSlideXml` 本身一直是對的，錯的是哪些格子可以跳過它，所以只比對 XML 看不出問題、要比對渲染出的圖。測試：純函式四種情況＋用真的 LibreOffice 驗證「有 exit 的投影片全部點完那格墨量必須少於原檔」，第二條先確認修正前會失敗（舊行為下兩張圖墨量完全相同 0.01630738）；pptx 相關套件 5/5 與 31/31，設計文件補上這個陷阱。**既有匯入結果未修正**——該份簡報第 6、10、16 頁需重新匯入才會正確，且旁白會一起重寫，待使用者決定 | fix/pptx-exit-effect-final-frame → master |
| 2026-09-13 | （使用者要求，方案經確認）分步頁旁白太短且長度不可調。先釐清約束是「一段對一步」而非「一句對一步」（每段配一個 step 音檔，畫面前進靠它播完），短的原因是兩個寫死的數字：提示詞「請為每一步寫一到三句」與回來後 `slice(0, 300)` 的硬截斷，只改一個沒用。改成新增 `pdfs.script_chars_per_step`，定義在「每一步」而不是「每一頁」——一頁分 24 步是一段解說分成 24 拍，總長要隨步數成長；退值鏈為每步字數→每頁字數→系統預設，靜態頁維持用每頁字數。長度指示用與一般逐字稿同一組 `scriptCharBounds`／`scriptLengthFor` 產生（英文自動以 words 計），截斷上限改成跟著目標走。另外 `POST /pptx-narration` 與 MCP `narrate_pptx_steps` 加 `pages` 與 `chars_per_step`，不必為了一頁重跑 26 頁；大綱仍涵蓋整份，未指定的頁旁白與語音完全不動。測試 11 條（退值鏈、每步下限可低於每頁下限、送出與省略的差別、請求驗證、截斷跟著目標、提示詞不得再有句數），pptx 72/72、逐字稿與 MCP 24/24。未做：前端沒有 UI（只能走 API／MCP），逐字稿編輯框在分步頁仍是「改了不會被唸」的陷阱（使用者確認方案時列為階段二／三） | feat/step-narration-length → master |
| 2026-09-13 | （使用者要求）把 PPTX 匯入加進前端。後端 `POST /api/pdfs/from-pptx` 早就存在但前端一行都沒呼叫，只能用 MCP 或 curl 匯入 PowerPoint；現在是上傳選單第二項。一個 file input 服務兩種來源，因此 `accept` 與端點都必須跟著選擇走（否則 .pptx 選不到、或被送去 PDF 路由回「這不是 PDF」）。PPTX 不開提示詞對話框——它建立的簡報已經有頁面，問「要怎麼產生」是在問一份已存在的簡報；改成說明接下來會發生什麼（逐步渲染、需要數分鐘、完成後還沒有旁白）。匯入階段寫進 `progress_step`，首頁本來就每 5 秒輪詢，卡片才不會連續幾分鐘只寫「處理中」而與卡住難以分辨。這條路不受 LLM 停用影響。測試 5 條接線守門＋i18n，後端 pptx 套件 18/18 | feat/pptx-import-ui → master |
| 2026-09-13 | （使用者要求）讓使用者能直接改動畫頁的逐字稿並重生語音。新增 `PUT /api/pdfs/:id/pages/:n/steps/:k/script`：寫入某一步並重新合成該步語音——重生是預設而非選項，因為字與聲音不可以各說各話；`voice: false` 留給「先改好幾步再一起配音」且會明講語音仍是舊的。清空一步會連音檔一起移除（否則它會繼續講話），合成失敗保住文字並丟掉過期音檔，頁層級 `script.txt` 跟著更新（匯出／搜尋／AI 導師讀的都是它）。前端把分步頁的「逐字稿」分頁整個換成 StepNarrationPanel——取代而非並排，因為原本的編輯框在這種頁面上什麼都改不到；每一步顯示文字、語音狀態與長度，可「儲存並重生語音」或「只存文字」，另可指定每步字數用 AI 只重寫這一頁（其他頁不動）並把字數存回設定、輪詢進度。測試：後端 8 條（逐步隔離、script.txt 跟上、清空即移除音檔、越界要講出實際步數、權限）＋前端 5 條接線守門，相關套件 117/117 | feat/step-narration-editing → master |
| 2026-09-13 | （使用者要求）AI 改寫要有「額外提示」欄位，且與提示詞不同——下次重生不會續用。兩條改寫路徑都加了只活一次的覆寫：`rewrite-script` 的 `target_chars`，`pptx-narration`／MCP 的 `chars_per_step` 與 `instruction`，都不寫回簡報。一次性提示特別不能進 narration plan（它會存檔並被之後每次重生沿用，一句「這次多舉一個例子」掉進去就變成永久綱要）；提示排在規則最後以蓋過通則，但必須在「請以 JSON 回覆」之前，否則回應不再可解析。前端兩處都有欄位、換頁即清空（為某頁打的提示不該被套到下一頁），並指向提示詞分頁說明哪裡才是每次生效的地方。測試 7 條：帶覆寫呼叫後設定與提示詞原封不動、超範圍要擋下而非夾住、提示在 system prompt 但排在 JSON 行之前、產生 plan 的呼叫拿不到它 | feat/one-off-rewrite-hint → master |
| 2026-09-13 | （使用者回報）重生後第 10 頁每步逐字稿都被切斷。實測每步剛好 300 字元且斷在詞中。兩個疊在一起的缺陷：(1) 截斷數「字元」而提示詞用 `scriptLengthFor` 以「英文字數」要求長度——150 字元目標約 78 words 約 450 字元，於是每步都被切在 300；前一輪把固定 300 改成「目標兩倍」時沒發現這個單位錯配，中文兩種算法恰好一致所以看不出來，英文一路壞著。(2) 輸出預算固定 2000 tokens，24 步的頁塞不下，JSON 被截斷、只有先回來的幾步被寫入。改法：截斷不再負責控制長度（那是提示詞的事），只留防爆底線並**切在句子邊界**（旁白要唸出來，斷在半句就是壞的；整段無句號可切時仍照切），預算改成隨步數×目標字數成長（2000～16000）；寫入 manifest 處的 slice 也換成同一個函式。測試三條先確認在舊 cap 與固定預算下會失敗，相關套件 32/32。**已被切斷的資料沒有自動修復**，需再重生一次 | fix/step-script-truncation → master |
| 2026-09-13 | （使用者回報）改寫逐字稿全程顯示「進行中… 0/0」。兩個原因，而且頁數本來就是錯的計量：進度只在「一頁做完」時回報，而重寫單頁的那一頁正好在最後才完成，中間沒有任何可顯示的值；總數也是在同一刻才算出來，在那之前是 0。改法：總頁數在任何耗時工作之前就先報出來（第一件事其實是擬大綱，那是一次跨整份簡報的模型呼叫，本身就可能跑一分鐘），並帶上階段（planning／writing／speaking）；配音改成逐步回報——那才是時間真正花掉的地方（每步一次 TTS，24 步的頁幾乎所有時間都在這裡），某一步配音失敗仍然推進計數，因為呼叫端看的是進度不是成敗。面板改成講正在做什麼而不是一個在單頁情境下無意義的比例（「正在讀整份簡報、擬定講解大綱…」「第 10 頁：配音中 3/5 步」），整份重寫時才顯示頁數。守門測試 1 條（排大綱前必須先報總數、逐步回呼要接上）；pptx 相關 63/63、前端 31/31 與 build 通過 | fix/narration-progress → master |
| 2026-09-13 | （使用者要求）單頁重生時要逐步更新畫面。原本整個工作結束才一次顯示，而時間幾乎都花在配音（每步一次 TTS），長頁面等於面板看起來卡住好幾分鐘。兩個障礙：(1) manifest 要等**所有步都配完**才寫回，期間沒有新東西可讀——改成每一步寫一次（順帶讓中途中斷也能保住已完成的音檔）；(2) 沒有「只問這一頁」的方法，唯一來源是整份 detail（為了一頁重抓所有頁）——新增 `GET /api/pdfs/:id/pages/:n/steps`。面板在輪詢工作狀態時一併抓它，有較新的就顯示，於是每一列會先長出文字、再長出語音；canonical 的 detail 一回來就丟掉這份即時副本，兩者不會各說一套。單步儲存也直接用回應更新那一列（那一列不該落後於剛剛改它的請求）。文字仍然是整頁一次出現——模型一次回傳所有行，那就是它們存在的時刻；逐步到達的是語音。測試：端點逐步回報且沒有文字的步驟不會借用鄰居的音檔、一般頁回空陣列而不是失敗、manifest 寫入必須在迴圈內、面板優先用即時副本並在 reload 後丟棄。相關套件 123/123 | feat/live-step-updates → master |
| 2026-09-13 | （使用者回報）多頁重生時不會重生 React 分步頁的逐步旁白，反而產生一份不會被使用的整頁逐字稿。查證屬實，而且比表面更嚴重：分步頁的頁層級 `script.txt` **就是各步 join 起來的內容**，而匯出、搜尋、AI 導師讀的都是它——一般的重生會把它整個覆寫，於是簡報「說的」和「顯示的」從此不一致；接著語音階段還會依那份稿子錄一個播放器根本不會用的頁層級音檔，但它的長度仍被算進簡報總長。修法：逐字稿與語音兩個階段都跳過分步頁，判斷依據是**有沒有 step manifest 而不是 `render_type === 'react'`**——本機 44 個 React 頁裡有 27 個不是分步頁，它們本來就用頁層級逐字稿，用 render_type 一刀切會把它們的重生一起停掉。排除發生在「刪除既有逐字稿」之前（跳過卻已經先刪掉，等於照樣毀了要保護的東西）；若選到的頁全是分步頁，工作直接以「請改用逐步旁白重寫」失敗，而不是回報成功卻什麼也沒做。測試 3 條先確認修正前會失敗；同批的 5 條 regenerate 失敗為既有基線（把改動 stash 後重跑逐條相同） | fix/regenerate-skip-step-pages → master |
| 2026-09-13 | （承上，使用者指出分步頁應顯示逐步內容）全螢幕的逐字稿編輯框也有同一個陷阱：它改的是頁層級稿子，分步頁永遠不會唸。改成分步頁唯讀而不是隱藏——它顯示的是各步合起來的內容，授課時仍值得閱讀——並加一行說明指向一般檢視的逐字稿分頁逐步編輯。守門測試 1 條；前端 33/33、build 與 tsc 通過 | fix/fullscreen-step-transcript → master |
| 2026-09-13 | （使用者指正）上一輪把分步頁從重生中排除、選到就整個工作失敗——使用者指出「應該根據不同的頁用不同方式重生，怎麼會直接說是失敗」。確實是用錯的答案回應對的問題：混選一般頁與分步頁是再正常不過的操作，失敗等於要使用者跑兩次、還得自己知道哪幾頁是哪一種（UI 根本沒顯示）。改成兩個階段都各走各的路：逐字稿階段一般頁走 `generateScript`、分步頁走 `narrateImportedDeck(pages, textOnly)`；語音階段一般頁走 `synthesizeAudio`、分步頁走新的 `respeakPageSteps` 逐步錄。逐字稿階段刻意只寫文字——錄音是語音階段的事，在這裡順便配音等於收了使用者沒要求的 TTS 費用。`respeakPageSteps` 只把現有的話再說一次而不是重寫（「重生語音」是 say this again，不是 say something else），每錄好一步就寫回 manifest，中途中斷也保住已錄的部分。分步頁若原始 pptx 已不在就只有那部分失敗並回報，不會拖垮已經成功的一般頁。進度涵蓋兩種頁，只有「完全沒有可唸的東西」才算錯誤。測試 4 條（兩階段的分流、以 manifest 而非 render_type 判斷、分流必須發生在刪除既有逐字稿之前、respeak 不呼叫模型）；同批 5 條 regenerate 失敗與基線逐條相同 | feat/regenerate-mixed-pages → master |
| 2026-09-13 | （使用者要求）匯入 PPT 也要有提示詞／風格對話框，能調字數與分段字數。原本上傳後直接開工，而決定旁白聽起來如何的設定要事後才找得到——通常是第一份旁白寫出來風格不對或太短才發現，那時重寫又是一輪 LLM＋TTS 費用。新增專屬對話框，問的是真正還開放的三件事（不是 PDF 那種「要怎麼產生這份簡報」的提示詞——頁面本來就來自檔案）：講解風格（存成簡報提示詞，之後每次旁白都套用；臨時要求請用重寫時的「這次額外的要求」）、每頁字數、每步字數（整頁總長＝每步字數×步數，所以 24 步的頁自然講比較久）。三者都在建立簡報時就寫入，第一份旁白就照著走而不是先產出一份待修正的草稿。對話框另外提供「匯入完成後自動產生旁白與語音」：旁白是依匯入產生的步驟寫的，只能在頁面畫完之後才開始，而帳號必須在上傳時就記下（那時請求早已結束，而旁白花的是該帳號的模型與 TTS 額度）；沒有可用 LLM 時這個選項不可用。測試：對話框的值要送進上傳、multipart 欄位必須排在檔案之前（路由是從 file handle 讀欄位，排在後面就還不存在）、後端三個欄位都要解析並限制範圍、旁白 job 必須在匯入之後而不是並行啟動。前端 7/7、後端 28/28、build 與兩邊 tsc 通過 | feat/pptx-import-options → master |
| 2026-09-13 | （使用者回報「還是失敗」）截圖上的錯誤訊息其實已經從程式碼移除——查出後端跑的是 17:00 啟動的行程，而修正是 17:13 才寫入。實測證明先前「`tsx watch` 會自動載入」的說法錯誤：touch 一個靜態被 import 的檔案（`worker/regenerate.ts`）等 8 秒，服務 pid 完全不變；touch 進入點 `server.ts` 才會重啟。不是 inotify 名額問題（上限 65536、用量個位數）。也順帶記下判斷「線上跑哪一版」的正確方法：先用 `ss -lntp` 找出真正在聽 port 的行程（ps 裡同名行程可能好幾個且都不是它），再比對它的啟動時間與最新檔案 mtime。已 touch 進入點讓修正生效（新行程 17:25:12，晚於所有今天的改動）。往後每次後端改動都要主動觸發重載 | docs/tsx-watch-note → master |
| 2026-09-13 | （使用者回報＋裁示）第 8 頁字數設 500 卻變成每段動畫 500 字（實測每步約 1400 字元／90 秒，整頁 8 分鐘）。兩層問題：單位錯置（上一輪我把每頁設定值當每步傳給逐步旁白，已修）；更根本的是「每步固定字數」這個模型本來就錯——步與步份量不同，強迫等長正是使用者說的動畫不順暢。改成整頁預算 `pageNarrationBudget(每頁設定值, 步數)`，**錨點定在三步**（使用者裁示 500 應為一般動畫頁的量；錨在一步會讓它變成靜態頁的量而使動畫頁全面偏長），成長每步 15%、上限 4 倍：500 → 3 步 500、5 步 615、24 步 1712、封頂 2000。提示詞改成交出整頁總量並明講不要平均分配，依「這一步新出現什麼」判斷份量（只改數字→一兩句；帶進概念或完整公式→講透），並設每步下限（不准用空話充數）與上限（不得吃掉整頁四成）。提供三種一次性意圖：整頁字數／明確每步字數／維持現有長度（只改內容不動節奏），都不會改掉簡報設定。`script_chars_per_step` 語意收斂為進階的「明確每步覆寫」。測試涵蓋錨點、成長、上限、五步頁不可接近五頁份的回歸、提示詞的分配規則、三種意圖的優先順序；88/88 與前端 33/33 | feat/page-narration-budget → master |
| 2026-09-14 | （使用者回報）切到新的 React 頁時畫面會先黑一下。原因是換頁等於換 iframe 的 `srcDoc`，瀏覽器在新文件載入期間會把 frame 清空，而投影片主題的預設底色是 `#0f172a`——看起來就是投影片黑掉再回來。改成真正的雙緩衝：新文件在第二個隱藏 iframe 裡載入，等它回報畫好（`ms-slide-ready`）才換上來，在那之前舊頁一直留在畫面上。三個決定了這招能不能成立的細節：(1) 隱藏用 opacity 而不是 `display:none`、並保留畫布尺寸——沒有被 layout 的 frame 可能永遠不繪製，不繪製就不會回報 ready，那每次換頁都會等到逾時；(2) 因此仍要有 2 秒逾時，因為頁面可能在第一次繪製前就出錯或卡在素材上，顯示一個半成品也好過把觀眾留在上一頁；(3) 來自待載入 frame 的訊息除了 ready 與 error 一律忽略——那一頁還沒有人在看，它的點選或拖曳不算互動；樣式推送仍然只送給顯示中的那個 frame。順帶修掉另一個錯：建構文件用的 step 原本是掛載時擷取的，而重建發生在換頁，所以第 12 頁的文件會用第 3 頁第四步的 step 來建，新頁一開始就是半揭露狀態；改成在建構當下讀取。測試 6 條，其中 5 條先確認修正前會失敗；前端相關套件 64/64、build 與 tsc 通過 | fix/react-slide-swap-flash → master |
| 2026-09-14 | （使用者要求）React 分步頁也要用左右鍵切下一步，最後一步之後翻到下一頁。原本 GSAP 動畫頁是用 ←／→ 走效果、走完才翻頁，而分步頁只能用 ↑／↓、←／→ 直接翻頁——同樣是動畫頁，推進的鍵卻取決於它剛好用哪一種動畫。新增純函式 `stepPageAction`（與 `presenterStepAction` 同一個契約：走得動就走一步，走不動就翻頁），分步頁的 ←／→ 在全螢幕與一般模式都走 build、最後一步之後翻頁，所以按住右鍵可以一路走完整份簡報而不必知道哪幾頁是哪一種；Shift+←／→ 仍直接翻頁。判斷必須排在「翻頁」與「GSAP presenter」兩段之前——後者完全不知道 page step 的存在，會直接翻頁。↑／↓ 維持原本語意（只在本頁內移動、兩端停住）：這個差別是刻意的，只有翻頁那組鍵的話就無法停在最後一步，而停在最後一步正是有人在回答關於它的問題時會做的事。測試：`stepPageAction` 的中間、兩端、一般頁與單步頁；守門測試釘住分支順序，以及鍵盤處理必須看得到 `currentStep`（少了它每次按鍵都會當成還在第一步）。相關套件 38/38、build 與 tsc 通過 | feat/step-pages-arrow-keys → master |
| 2026-09-14 | 解決使用者 merge origin/master（126 個 commit）留下的兩個衝突：TODO.md 兩邊保留；全螢幕步驟徽章改用 origin 的 `slideStepBadgePosition` 並補上本地的 `firstSentenceStart` 規則，側欄徽章同步；修正兩條在 origin 上本來就失敗的守門測試。前端全套 1219/1219、後端 `tsc`、前端 `vite build` 通過 | master（merge commit 51f39f89） |
| 2026-09-14 | （使用者要求）全螢幕畫筆在最上層、備註與留言也能標注：畫布從 GSAP stage 搬到容器層的 `ImageAlignedLayer`（每幀貼齊 `<img>` 的 box）、z-[45] 壓過 z-40 的面板，UI 按鈕抬到 z-[46]；React／notebook 頁以 `SlideRenderer.wrapperRef` 對齊。單元 2 項＋守門 3 項、相關套件 32/32、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/fullscreen-pen-above-panels → master／worktree/demo16 |
| 2026-09-14 | （使用者確認）把含 origin/master 合併與畫筆層的 master 同步到 `worktree/demo16`：fast-forward、重建前端；`jszip` 已在 root `node_modules`，後端自動重載後正常回應 | master → worktree/demo16 |
| 2026-09-15 | （使用者要求）測驗題目支援 Markdown 與 LaTeX 公式：作答、複習、紀錄、預覽、課後報告、AI 導師測驗的題目／選項／解析改走共用的 `MarkdownMath`；編輯器加語法提示與條件式即時預覽。純函式 1 項＋守門 1 項、i18n 測試、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-markdown-questions → master／worktree/demo16 |
| 2026-09-15 | （使用者要求）測驗離開 10 秒內返回不算失敗並顯示秒數／次數：10 秒寬限本已存在但畫面無提示，改為離開當下即顯示倒數畫面（秒數、已記次數／上限、返回按鈕），返回即清除不計，計入後的警告也顯示次數；規則說明補上寬限。純函式 1 項＋守門 2 項、i18n、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-proctor-away-countdown → master／worktree/demo16 |
| 2026-09-15 | （使用者回報）`PnefnAntiK` 小考一沒有作答記錄：根因是沒有學號的學生交卷送 `code: null`，後端 `z.string().optional()` 回 400、前端靜默吞掉——資料庫 123 筆作答全都有學號、沒一筆 NULL。後端 schema 改 nullish，前端不送 null、失敗重試並提示。後端 `quizzes` 31/31、前端守門＋i18n、`tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/quiz-attempt-null-code → master／worktree/demo16 |
| 2026-09-15 | （使用者要求）問答題沒上傳作答時直接計 0 分：交卷時為每題沒有上傳的問答題插入 0 分佔位紀錄（重送不重複、真上傳取代、可改分），閱卷面板標示「未上傳作答」；小考一既有那筆作答手動補上。後端 `quizzes` 32/32、前端 i18n、`tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端（後端需 touch 入口檔才重啟） | feat/quiz-essay-missing-zero → master／worktree/demo16 |
| 2026-09-15 | （使用者要求）作答畫面顯示使用者代碼與登入名稱，缺代碼時提示到設定頁填寫。守門 1 項、i18n、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-taker-identity → master／worktree/demo16 |
| 2026-09-15 | （使用者回報）老師端學員清單顯示 Google 名稱：follower 的使用者代碼從未登記到同步 session。進度回報帶上 `user_code` 並登記，master 代按的那筆不帶。後端 4/4、前端守門、`tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/quiz-progress-user-code → master／worktree/demo16 |
| 2026-09-16 | （使用者回報）上傳 PPTX 時無法選擇檔案：「匯入 PowerPoint」對話框被壓成頁首裡一條約 60px 高的捲動框，開檔案選擇器的按鈕根本看不到。原因是上傳按鈕位在首頁 header 裡，而 header 有 `backdrop-blur`——`backdrop-filter` 會讓該元素成為 `position: fixed` 的 containing block，對話框原地渲染時就相對於那條約 70px 的 header 定位，再加上 `max-h-full` 就縮成那麼一條。`UploadPdfDialog` 的註解早就寫明這個陷阱並用 `createPortal` 掛到 `document.body`，我新寫的 PPTX 對話框沒照做。改成同樣掛到 body，並沿用靠上對齊、可捲動遮罩、點遮罩關閉與 dialog 語意。另外把確認後開選擇器改回同步呼叫（和 PDF 那條一致）：瀏覽器只允許從使用者手勢開檔案選擇器，延遲點擊會把它移出按下按鈕的那個手勢；而 `accept` 在開對話框時就已設成 .pptx，沒有任何需要等 render 的東西。守門測試 2 條先確認修正前會失敗；前端 37/37、build 通過 | fix/pptx-dialog-portal → master |
| 2026-09-16 | （使用者要求查原因）PPTX 匯入失敗。`p4fgN76Plp`（Execise1_explained.pptx）建立後 14 秒就在「逐步渲染」階段被標成「PPTX 匯入因伺服器重啟而中斷」，但聽 3000 的行程從 9/13 起根本沒重啟過。真正原因：`rescanPendingOnStartup` 名為「啟動時」，實際上 `startServer` 每 30 秒也跑一次；9/12 加進去的 PPTX 分支假設「啟動時還在 processing 的就是孤兒」，於是把**所有**處理中的 PPTX 匯入一律標失敗——在計時器上跑，這個假設就是錯的，每個匯入都死在下一次 tick，而且同一個資料庫有 9 個後端行程共用，下一次 tick 通常只差幾秒。改成心跳：匯入進行中每 20 秒寫一次 `updated_at`（進度回呼不夠——LibreOffice 一批轉完之前完全不回報，而且別的行程看不到這個行程的記憶體工作表），掃描只在 3 分鐘沒心跳時才判定死亡（要連續漏好幾拍，因為誤判會毀掉一個健康的匯入），工作結束即停止心跳。既有的「重啟中斷」測試造的是「剛更新過」的資料並期待被判失敗——那正是這個 bug；保留它原本的意圖（真的中斷時訊息要講 PPTX 而不是 Source PDF missing），改成造一筆心跳真的停了的資料。測試：進行中、晚幾拍、真的死掉、非 PPTX 四種狀況只有死掉的被標記；心跳遠小於門檻；心跳隨工作開始與結束。關鍵案例先確認在舊的一律標記行為下會失敗；pptx 相關 31/31。已 touch 進入點讓 3000 載入。**另一個凶手未處理（待使用者決定）**：9/7 留下的 8 個舊後端行程（各聽隨機 port）比 PPTX 功能還早啟動，跑的是不認識 PPTX 的舊程式碼，每 30 秒也在掃同一個資料庫、會把處理中的 PPTX 簡報丟進 PDF pipeline——`nJpGQMftTY` 的「Source PDF missing」就是它們造成的；程式碼修正保護不了它們 | fix/pptx-import-rescan-kill → master |
| 2026-09-16 | （使用者要求）PPTX 匯入應和 TXT／PDF 一樣，等所有語音產生完成才離開唯讀模式。起因是使用者聽 `rYFD1VwStl` 第 5 頁時只有一半語音——查證音檔、文字、PPTX 結構都完整，實際是旁白還在產生（第 5 頁 02:41:47 才錄完、整份當時才做到第 8／13 頁），而簡報在畫面渲染完就已經設成 ready。唯讀判定就是 `status !== 'ready'`，所以改成：上傳時勾了自動產生旁白的話，匯入 await 旁白 job 跑完才設 ready；卡片以 `pptx_narrating` 階段加 `progress_current／progress_total`（PDF 進度條讀的同一組欄位）顯示進度。一個必須同時處理的陷阱：前一輪為了修「掃描殺掉進行中匯入」加的心跳，原本只涵蓋匯入階段——簡報在旁白期間維持 processing，旁白一旦超過 3 分鐘就會被判定死亡；改成心跳只在整個 job 的 finally 才停。旁白失敗仍會釋放簡報並記下錯誤：頁面與畫面都是好的、分步面板可以重試，標成 failed 反而會把一份可用的簡報永久鎖成唯讀。從面板重寫單頁旁白不鎖簡報（那是編輯，和 PDF 的單頁重生一致）。守門測試 6 條，4 條先確認修改前會失敗；另有 1 條發現因 indexOf 回傳 -1 而恆真，已收緊。pptx 相關 40/40、前端 9/9、build 通過，已 touch 進入點讓 3000 載入 | feat/pptx-readonly-until-narrated → master |
| 2026-09-16 | （使用者回報，承 09-14 未完全修好）進入 React 頁仍先顯示黑色。上一輪的雙緩衝只涵蓋「同一個 frame 換文件」，另外三條路徑都繞過它：(1) 程式碼與素材是兩個獨立請求，而兩者都組成沙盒文件——程式碼先到，就用「新頁程式碼＋上一頁素材」組出文件，分步頁全是圖片，那份文件就是一片深色底，直到素材到了再重建一次；改成兩者 `Promise.all` 一起抓、同一個 tick 生效，編輯時插圖用的素材刷新則跳過載入時已抓過的。(2) 沙盒在 `render()` 後下一個畫格就回報 ready，而正上方的註解早就寫明 React 18 的 commit 可能晚於那一格、分步頁的 webp 解碼更晚，所以等 ready 的換頁照樣換上空白頁；改成等 commit、所有圖片解碼、再一個已繪製的畫格才回報，並以 4 秒封頂避免壞圖卡住，外層的保險逾時也調到比 4 秒長（否則外層先放棄、換上半解碼的頁面）。(3) 從圖片頁進入時 frame 是全新掛載、文件立刻可見，而此時唯一載入的 React 內容是更早某個 React 頁的；改成保留上一個畫面——前一頁是圖片就繼續顯示那張圖（內容到了之後當作隱形 frame 底下的海報）、前一頁是 React 就讓它的 frame 保留原文件，等新頁回報已繪製才一次切換；「已繪製」以沙盒回報為準而不是 iframe 的 load 事件（那時 React 還沒畫任何東西）。守門測試 4 條先確認修正前會失敗；前端廣泛套件 1172/1172。已知限制：第一次開啟簡報就落在 React 頁時沒有上一個畫面可保留 | fix/react-page-entry-black → master |
| 2026-09-16 | （自查發現）跑前端廣泛套件時發現 3 條原始碼守門測試在 master 上早已失敗，是我前幾輪（分步頁計入動畫徽章、逐字稿分頁換成分步面板、context 解構新增欄位）改動程式碼形狀後沒跟著更新——當時只跑了挑選過的套件所以沒發現。三條都是比對得太字面，所保護的行為仍然成立；改成比對共用函式、兩種形狀的逐字稿分支條件、以及「從 context 讀取」而非位置。前端 1172/1172 | test/fix-stale-play-guards → master |
| 2026-09-16 | （使用者回報「問題尚未真的解決」：進入 React 頁還是會黑一下）這次不再推測，改為實測。用本機 Chrome（Playwright）以簡報擁有者身分簽 session cookie 唯讀瀏覽 `rYFD1VwStl`，並用 DevTools screencast 收**每一個繪製畫格**量投影片區域亮度：一般檢視 圖片→React、React→React 都沒有暗畫格，但**全螢幕 React 頁 8→9 在約 390ms 有兩格亮度 47**（頁首已顯示 9/13、整片是 `#0f172a` 底色）。再逐動畫畫格記錄 DOM 狀態，找到根因是上一版雙緩衝本身的設計錯誤：新文件確實在隱藏 iframe 裡畫好並準時「換上來」，但換上來的做法是把新文件塞進**顯示中 iframe 的 `srcDoc`**——那會讓顯示中的 iframe 從頭重新載入，已經畫好的那份反而被丟掉，重載期間露出深色底。一般檢視也有同樣的重載（量到亮度掉到 157），全螢幕底下還掛著一個一般面板的 SlideRenderer，負擔加倍所以變成全黑。改成每份文件住在自己有固定 key 的 iframe 槽位，換頁只切換「哪個 key 是顯示中」並移除另一個，畫好的那個元素就是留下來的那個，不可能重載；訊息依來源槽位歸屬，樣式推送在顯示槽位改變時重送，載入期間變動的步驟或覆寫會立刻補上。驗證：修正後同一套量測跑 12 次轉換（全螢幕 React→React 兩組、全螢幕 圖片→React、一般 React→React，各三輪）零暗畫格、最低亮度維持在內容水準；守門測試改寫為槽位結構，7 條在舊版會失敗；前端 1174/1174。重現腳本與 session 金鑰暫存檔已刪除。另記：全螢幕時一般面板的 SlideRenderer 仍在背後運作，每頁同時跑兩個沙盒，屬另一個效能議題，未處理 | fix/react-swap-promote-without-reload → master |
| 2026-09-16 | （使用者回報＋截圖）從圖片頁進入 React 頁仍會閃。截圖是深藍底加左上角破圖示，改用「前後都不像」的畫格比對與逐 rAF DOM 追蹤，找出兩個原因。(1) 海報是 ReactSlideFrame 裡新建的 `<img>`：圖片快取 `max-age=300` 過期後得重新下載，Chrome 對載入中的圖片（即使 `alt=""`）畫灰框加圖示，底下透出深色背景；本機快取熱所以之前量不到。改把海報放在 SlideRenderer React 分支外框的第一個子元素，和圖片分支的 `<img>` 同位置，React 沿用前一頁已顯示的節點；非沿用且未載入完成的海報先隱藏。(2) 框的尺寸在 `useEffect` 量，第一幀以 1920×1080 排版把圖推出畫面；改 `useLayoutEffect`。驗證：關閉快取＋400ms 延遲，海報皆為舊節點、從未載入中；全螢幕 圖片→React 與 React→React 含慢網路皆 0 異常；守門測試 2 條先確認舊版會失敗；前端 1077/1077、build 通過。另發現一般畫面圖片頁用縮圖（749 寬）而 React 頁 896 寬，互切會縮放一圈，屬尺寸設計，待使用者決定 | fix/react-entry-keep-previous-picture → master |
| 2026-09-17 | （使用者要求）擁有者可指定「共同擁有者」：ACL 多一級 `owner`，新 `hasOwnerAccess()` 取代同步主控（開始測驗）、預設權限、分享連結、ACL 管理、測驗錄影的 owner-only 閘門；刪除整份簡報仍限原擁有者；群組不可為共同擁有者。detail 回 `is_owner`＋`is_co_owner`，存取權限面板加「共同擁有者」選項與說明。後端 8 條新測試＋相關套件 50/50，前端 26/26，兩邊 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/co-owner-permission → master／worktree/demo16 |
| 2026-09-18 | （使用者回報）測驗 AI 出題失敗：模型回的題目沒有 `question` 欄位，因為 quiz-generate／quiz-edit 的提示詞從未點名這個欄位；demo16 自 8/16 起 14 次呼叫失敗 7 次。兩段提示詞改為給完整每題 JSON 範本並註明必填；`callChatJSON` 驗證失敗後的重試改為把被拒輸出與 zod 錯誤回饋給模型再要一次完整 JSON。新測試 5 條，OpenAI mock 相關 38 檔 345/346（唯一失敗為既有問題）。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（僅後端，touch 進入點重載） | fix/quiz-generate-prompt-fields → master／worktree/demo16 |
| 2026-09-18 | （使用者要求）CGU Air 預設 LLM 改成 gpt-5.6-luna：後端 config 預設與前端兩處退值，守門測試 1 條，兩邊 tsc 通過。demo16 有 62 個帳號檔被設定頁自動寫回舊預設 `gpt-4o-mini`，批次修正待使用者同意。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端、touch 進入點重載後端 | chore/cgu-air-default-luna → master／worktree/demo16 |
| 2026-09-18 | （使用者要求）所有 LLM 預設改成 gpt-5.6-luna：OpenAI／OpenRouter 的 config 預設與前端退值、範例帳號檔；守門測試 3 條。並依指示批次更新 demo16 與本機的 `.env` 與帳號檔中三個 LLM 模型鍵（TTS 模型與價目表不動）。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端、touch 進入點重載後端 | chore/default-llm-gpt-5.6-luna → master／worktree/demo16 |
| 2026-09-18 | （使用者要求）測驗歷史紀錄加「下載分數」：新端點 `GET /api/pdfs/:id/quizzes/:quizId/scores.csv`，一次作答一列，含姓名、代碼、作答時間、逐題得分與總分，只有老師能下載。選擇題照伺服器評分函式逐題重算，總分與 `computeAttemptScore()` 同算法（全對是 100 不是 99.99）；問答題從批改表補上（老師分數優先），未評分留空並在備註註明。用 demo16 真實資料唯讀驗證：118 次作答中 10 次與存的分數不同，全部是作答後題目被改過，這些列在備註寫出當時記錄的分數；重跑 0 列不一致而未標註。學生輸入的姓名／代碼經防公式注入、CSV 帶 BOM、標題跟介面語言、時間依瀏覽器時區。後端新測試 12 條、前端 3 條、相關既有 43/43。merge 回 master、fast-forward `worktree/demo16` 並重建其前端，確認後端已重啟。未在瀏覽器實際點過下載（Google 登入擋住自動化） | feat/quiz-score-sheet-csv → master／worktree/demo16 |
| 2026-09-18 | （使用者要求）解決 `git pull` origin/master（帶入 09-16 的 PPTX 匯入與 React 頁進場修正）留下的四個衝突，全部是兩邊各自新增：`PlayPageSlidePanel.tsx` 兩邊從 context 取不同變數，合併後三個都有用到故全留；`pageElementsWiring.test.ts` 守門兩種 `slideStepBadgePosition()` 寫法，合併後實際程式碼是本地含 `firstSentenceStart` 的版本故取本地比對式、保留對方註解；`pageNoteEditors.test.ts` 僅註解措辭，取本地；`TODO.md` 工作記錄 14＋6 列全留並依日期排序。驗證：前後端 tsc 通過、前端播放面板相關守門 101/101、後端 pptx-import 與 quiz-score-sheet 28/28。合併提交 `8847bd83`；未同步 demo16、未推送 | master（merge origin/master） |
| 2026-09-18 | （使用者回報）demo16 後端 `ENOSPC: System limit for number of file watchers reached` 不斷重啟。兩個原因：(1) `tsx watch` 的 node_modules 忽略規則相對於 `backend/`，比對不到 hoist 在根目錄的依賴，每個 import 的依賴檔佔一個 watch——`dev` 指令加 `--exclude "../node_modules/**"`（實測 80 → 1），守門測試 1 條；(2) `/etc/sysctl.conf` 把 `fs.inotify` 誤寫成 `nfs.inotify`，上限停在 65536 而 VSCode 佔約 64,000——需要 sudo，待使用者修正。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（連同先前未同步的 origin/master 合併），服務於 22:16 恢復、0 次 ENOSPC | fix/tsx-watch-hoisted-node-modules → master／worktree/demo16 |
| 2026-09-19 | （使用者要求）Markdown 支援圍欄程式碼區塊（```` ``` ```` / `~~~`）：前端 `MarkdownMath` 與後端 `markdownMathHtml.ts` 同步實作，內容原樣顯示於 `<pre><code>`，純文字 fallback 與 `.ms-el-md pre` CSS 一併處理，drift 測試比對圍欄語法。驗證：新增前端 4 個、後端 1 個測試，相關測試檔（前端 23、後端 16）全過，前後端 `tsc --noEmit` 通過 | feat/markdown-code-block（已 merge） |
| 2026-09-19 | （使用者回報）`rNo5g9JaYs` 第 28–30 頁顯示成第 31 頁：插入、分頁、AI 新增多頁把頁面往後推時沒有更新 `updated_at`，以頁碼＋`updated_at` 組成的圖片／音訊網址撞到瀏覽器裡其他頁的舊內容。三條路徑改為一併更新 `updated_at`，新增回歸測試（修正前失敗、修正後通過），相關測試 36 個全過、後端 `tsc --noEmit` 通過；並直接更新此簡報第 28–31 頁的 `updated_at` | fix/renumber-bumps-updated-at（已 merge） |
| 2026-09-19 | （使用者要求）本頁問答可以指定逐字稿長度：`propose_script_edit` 新增 `target_length`（依語言單位換算、40–2000 範圍檢查），上下文提供目前字數與預設字數。新增回歸測試（修正前失敗），相關測試 12 個全過，後端 `tsc --noEmit` 通過 | feat/chat-script-length（已 merge） |
| 2026-09-19 | （使用者要求）重新產生語音時顯示進度：後端 `audioProgress` 登記表＋`/audio-progress` API，以每個供應商學到的每字秒數預估；前端共用 `AudioProgress` 元件放在逐字稿儲存（兩處）、AI 建議套用、步驟單步配音與整頁改寫、整份重生語音階段。新增後端 4 個、前端 6 個測試，相關測試全過，前後端 `tsc` 與 `vite build` 通過，並用真的 TTS 在臨時簡報實測 | feat/audio-progress＋fix/audio-progress-test-persist（已 merge） |
| 2026-09-20 | （使用者要求「併所有變更」）收掉兩個沒併完的合併。(1) `git pull` origin/master 留下的兩個衝突：TODO.md 兩邊各自新增章節與工作記錄（章節兩邊都留，工作記錄 12 列依日期排序）、`MarkdownMath.tsx` 是檔頭註解——本地加了圍欄程式碼區塊、遠端加了條列以縮排分層，合併後的程式碼兩個功能都在，註解改成同時涵蓋。(2) 併回 9/9 就開著、落後 235 個 commit 的 `feat/settings-chatgpt-mcp-url`（設定頁在 MCP token 旁顯示ChatGPT connector 網址，`services/externalUrl.ts` 推導對外網址並提醒必須是 443 埠）：自動合併無衝突，master 上原本只有那份文件、沒有程式碼。驗證：前後端 tsc 皆通過，MarkdownMath 與 React 進場守門 26/26、`settings-mcp-remote-url` 4/4、mcp 與 admin 相關 138/138 | master（解衝突）＋ feat/settings-chatgpt-mcp-url → master |
| 2026-09-20 | （使用者回報）`gRUWNUu3Kz` 第 4 頁動畫播完後停住不播下一頁。實測發現和動畫無關——同一份簡報的純圖片頁也停：面板徽章只看 `classroomMode`，上課模式關著就一律顯示「連續播放」，但真正決定換頁的 `autoAdvance` 在沒設定過時是 `false`，所以全新瀏覽器的徽章寫著連續播放、實際每頁播完都停，在分步動畫頁上最容易被當成那一頁壞掉。依使用者裁示把 `getStoredAutoAdvance()` 預設改成開啟（只有明確存成 0／false 才停，手動關掉的人不受影響），徽章改成三種狀態（上課模式／連續播放／播完停在本頁）並補上兩個語系字串。驗證：全新瀏覽器設定顯示 ON、第 4 頁四段動畫播完一路播到第 14 頁；關掉時徽章顯示「播完停在本頁」。守門測試 2 條先確認修改前會失敗；前端 1139/1139、tsc 與 build 通過 | fix/continuous-playback-default-and-badge → master |
| 2026-09-20 | （使用者回報＋截圖）複製簡報後，頁面上加的文字溶進背景且變小。同一頁踩到兩個獨立 bug：(1) `duplicate` 的頁面 INSERT 漏了 `elements_path`（手寫欄位清單沒跟上），副本因此失去文字圖層、退回顯示烤好的合成圖；順帶補上 `page_notes`、`page_prompt`。(2) `buildPageElementsDocument` 把含雙引號的字型堆疊直接塞進 `style="…"`，屬性被截斷，`font-size` 之後的樣式全部失效，烤出來的文字一律是預設 16px 與預設字型（約畫面的三分之一）——影響所有合成圖、匯出與 AI 讀圖；改為逃脫屬性值。驗證：重新合成該頁與畫面一致。守門測試 5 條（style 屬性完整性 3、複製欄位涵蓋性 2）先確認修改前會失敗；相關 31/31、tsc 通過、已 touch 進入點。既有資料未修復：兩份副本共 12 頁的 `elements_path` 仍空、三份簡報共 13 頁的合成圖仍是壞字級 | fix/element-style-quotes-and-copy → master |
| 2026-09-20 | （使用者要求）有元素的頁面可以「換底圖＋AI 微調元素位置」來美化，且元素維持可編輯。查證後換底圖那一半本來就有，缺排版那一半；依裁示連 AI 生成背景一起做。新服務 `pageElementsBeautify`（背景提示詞要求絕對無文字、視覺模型回傳每個 id 的幾何與文字字級顏色、純函式套用、依底圖亮度修正文字對比），新端點 `/elements/beautify` 與 `/beautify/undo`：動手前先存還原點（底圖＋元素成對），兩半各自降級，失敗以 warnings 回報；模型只准動位置大小與文字字級顏色，文字內容與素材一律沿用。前端在元素分頁加「AI 美化排版」面板與「復原美化」。驗證：拋棄式副本實測生成背景 21 秒、元素被移動並改成深底可見的亮色、文字未被改寫；另一輪只排版再復原可完全回到原狀。測試 12 條，後端 39/39、前端 1143/1143、tsc 與 build 通過 | feat/element-beautify → master |
| 2026-09-20 | （使用者回報＋截圖）AI 導師說它沒有學生所在頁（第 31 頁）的內容，要使用者自己貼上。實測語料為 100,810 字元、上限卻是 14,000，而組法是「依頁序串起來、從尾端截掉」——提示詞裡只有第 1–5 頁，學生所在頁被截光；加上系統提示詞宣稱「所有頁面都給你了」，握有 `get_page_*` 工具的模型也不會去補讀。新服務 `askCorpus`：無條件保留所在頁（即使單頁超過整個預算），再以它為中心向外擴散花預算，依頁碼排序輸出；未附上的頁碼以區間列出並明講要用工具讀、不可向學生索取。驗證：同一份簡報同一頁同一個問題，導師改用第 31 頁內容作答。守門測試 8 條（端點接線 1 條先確認修改前會失敗），ask／tutor 76/76、tsc 通過、已 touch 進入點 | fix/ask-corpus-keeps-current-page → master |
| 2026-09-20 | （使用者回報）第 31 頁有評論，但全螢幕沒有圖示。查證後徽章本身沒壞（重新載入後一般畫面與全螢幕四種版面都會顯示）：`has_comment` 是隨簡報資料來的旗標，而 AI 導師「存成評論」與側邊欄留言表單都只更新局部狀態、沒回寫 detail，所以當場寫的第一則評論要重新載入才看得到；全螢幕更嚴重，因為同一個旗標還決定「要不要去抓評論」，false 就永遠不抓。修法：PlayPage 新增 `setPageHasComment` 就地改 detail，兩個寫入路徑寫完打開旗標、刪到剩零則關掉。實測：送出留言後不重新整理，一般畫面立刻出現 💬、全螢幕顯示「💬1」。守門測試 4 條（3 條先確認修改前會失敗），前端 1147/1147、tsc 與 build 通過 | fix/comment-badge-updates-live → master |
| 2026-09-20 | （使用者要求）將 master 同步到 demo16：fast-forward 22 個 commit（ChatGPT connector URL、React 頁進場海報、Markdown 程式碼區塊、插頁後資產版本、本頁問答字數控制、語音合成進度等；無新依賴、無 DB migration），同步前確認無進行中的同步 session。重建前端；後端未 touch 進入點即自行重載，驗證 `tsx watch` 在排除 hoist 的 `node_modules` 後對非進入點檔案恢復正常。驗證：新路由 `audio-progress` 回 401（非 404）、`/` 回 302、啟動後無 ENOSPC。demo16 的 HTTPS 仍為自簽憑證（`.env` 尚未設 `START_HTTPS_*_PATH`，待使用者執行） | master → worktree/demo16 |
| 2026-09-20 | （使用者要求）課後輔導測試的使用記錄：擁有者可看每位使用者的姓名、代碼、使用次數、使用時間、答題數、正確率、目前難度與各輪逐題內容，以及整體每週／每月／全部的使用次數、人數、答題數與時間。使用時間由出題／作答時間戳推算，超過 10 分鐘的空檔不計；週月依瀏覽器時區、週一起算。權限用 `hasOwnerAccess`（`public_editable` 也不外流），學生代碼只讀帳號自己的設定。新端點 2 個、純函式模組前後端各 1、使用記錄視窗、語系各 47 鍵；後端相關 63/63、前端相關 65/65、兩邊 tsc 與 vite build 通過，並以 demo16 真實資料唯讀驗證。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端，後端自行重載 | feat/tutor-quiz-usage → master／worktree/demo16 |
| 2026-09-20 | （使用者回報）語音合成進度「已 62 秒、第 5/7 段，卻約剩 654 秒」。原因：工作量以字元數計（英文被高估數倍，與先前逐字稿時長估計同一個錯），且已完成段落只墊高進度條、不修正剩餘時間。改以語音秒數為單位（CJK 逐字、其餘逐詞），速率為每秒語音的合成秒數並換新速率檔；每段完成回報已合成文字，估計改跟該頁實測速度（依完成比例加權、五分之一後完全採信、重試重新量）。回報情境重現測試等新增 3 條，`audio-progress` 7/7、語音合成相關 71/71、前端 4/4、後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（僅後端邏輯，前端只改註解未重建），後端自行重載 | fix/audio-progress-estimate → master／worktree/demo16 |
| 2026-09-20 | （使用者回報）`rYFD1VwStl` 第 5 頁（8 步）第 1 步語音才播 3 秒，字幕已跳到第 2 步。原因：分步頁播的是單步音檔，字幕卻拿頁層級逐字稿（各步全文相接）攤到單步音檔長度上。新增 `spokenScriptFor()`，字幕改用目前這一步的旁白；無旁白的步驟無字幕；分步頁不採用頁層級的 Whisper 時間軸。回報情境重現等新增 4 條，播放頁相關 214/214、前端 tsc 與 vite build 通過。該簡報不在本機，未能在原資料上驗證；另一台安裝需 pull 並重建前端。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/step-page-caption-script → master／worktree/demo16 |
| 2026-09-20 | （使用者回報）`rYFD1VwStl` 第 8 頁動畫與逐字稿對不上。查證：`stepNarration` 送給模型的訊息**完全沒有影像**，步驟只用「新出現的文字」描述；重建當時輸入後確認 7 個展開步驟得到同一行「沒有文字的圖形」，模型等於沒看過動畫，只能拿整頁文字＋大綱寫完再平均切段（實際第 4 步是把向量收回去，逐字稿卻在講取對數）。依裁示採「首幀＋每步變化區域」：新服務 `stepFrames` 逐像素比對相鄰影格算出變化外框，並以由紙變墨／由墨變紙的像素數分類新增／收起／替換（先前用整塊平均墨水量會被沒變的公式稀釋，測試抓到後改掉）；影格匯入時就已存在，不必重算。沒有影格或解不開時維持原本純文字描述。驗證：重新產生第 8 頁後，第 6 步寫出畫面上才有的「zero, one, and one」，第 5、7 步也都對上。測試 9 條（接線 1 條先確認修改前會失敗），pptx／step 相關 90/90、tsc 通過、已 touch 進入點。待改善：單一步驟在相距很遠的位置同時變化時外框會涵蓋大片區域，前幾步仍偏向照大綱講 | feat/step-narration-sees-frames → master |
| 2026-09-20 | （使用者回報）`VIUWSnfnsK` 第 8 頁動畫 2–6 步沒有變化，應為文字逐行出現。查證：7 張影格中第 0–5 張位元組相同；原始 pptx 的六次點擊全部指向同一形狀 `spid=159`，只差在 `p:txEl/p:pRg` 的段落編號，而解析器只讀 `@spid`，加上可見度規則是「後面會帶進來的先藏起來」，於是形狀被藏到最後一次點擊。修正：解析段落層級目標，新增 `hiddenParagraphsForStep` 與 `removeParagraphs`（裁掉未揭露的 `a:p`、形狀留著），一行都沒出現的形狀整個移除，`canRenderFromOriginal` 改用 `isFullyBuiltStep`；並把可見度規則改寫成依每個目標的事件清單、由前一次點擊決定，一併修掉「同一個東西被兩次進入效果指到也會藏到最後」的通用形式。附帶好處：每一步揭露的文字變成那一行，旁白模型不再只收到「沒有文字的圖形」。驗證：用真實 pptx 重新推導，文字確實逐行出現。測試 11 條（舊版全失敗），pptx／step 101/101、tsc 通過、已 touch 進入點。注意：該頁最後兩次點擊指向空白段落，所以那兩步仍無變化；既有影格需重新匯入才會更新 | fix/pptx-paragraph-level-builds → master |
| 2026-09-21 | （使用者要求）PageUp／PageDown 改成直接翻頁，不再與方向鍵同義（方向鍵仍逐步）。守門更新、44/44、i18n、前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/pageup-pagedown-turn-page → master／worktree/demo16 |
| 2026-09-22 | （使用者要求）圖片供應商設定：`IMAGE_PROVIDER` 在跟著 LLM／OpenAI（gpt-image-2.5-flare）／Gemini（Nano Banana 2，gemini-3.1-flash-image）／Qwen-Image（qwen-image-2.1，DashScope）之間選；新增 `imageAdapters.ts` 讓 Gemini／Qwen 以 OpenAI Images API 的形狀接進所有呼叫點（遮罩以提示代替）；設定頁選單與欄位；固定供應商不走 LLM 失效轉移。後端 17/17、前端 33/33、`tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端。未對真實 Gemini／DashScope 實測 | feat/image-provider-setting → master／worktree/demo16 |
| 2026-09-22 | （使用者要求）Qwen-Image-2.1 改為獨立服務：`scripts/qwen-image-server/`（server.py 包官方 Diffusers pipeline、JSON API、遮罩後合成、token、`--stub`；run.sh 可攜、自動檢查安裝 Python／venv／git／CUDA→torch／磁碟／套件）＋文件；後端 `QWEN_IMAGE_BACKEND=local|dashscope` 與本機轉接器；設定頁執行方式選單。後端 9/9＋11/11（含真起 stub 服務的端到端）、前端 33/33、`tsc`＋`vite build`、`run.sh --stub` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端。未在此機載入真模型（8 GB VRAM） | feat/qwen-image-local-service → master／worktree/demo16 |
| 2026-09-22 | （使用者要求）在 conda `qwen` 環境把 `scripts/qwen-image-server` 跑起來。環境原本的 torch 2.14.0 是 cu130 版，本機驅動只到 CUDA 12.8，`cuda.is_available()` 為 False，改裝 torch 2.11.0+cu128；接著載入模型時因缺 torchvision 而 `ImportError`（Qwen3-VL 文字編碼器的 processor 需要）。服務以 `--cpu-offload` 在 A5000 上啟動（權重 31 GB 超過 24 GB VRAM），1024×768 一張約 54 秒，出圖正常。repo 修正：`requirements.txt` 與 `run.sh` 補 torchvision（和 torch 同一個 wheel 來源，torch 已存在時固定在該版本，避免被換成驅動跑不動的版本）並在環境檢查中匯入；`QWEN_IMAGE_VENV` 指向既有環境時改用該環境的 Python 做版本檢查（原本會抓到 PATH 上的 3.8 而中止）；文件補說明。驗證：qwen 環境 `run.sh --check` 通過；全新 venv 只裝 torch 2.11（CPU）後跑 `--check`，確認只補上 torchvision、torch 維持 2.11 | fix/qwen-image-torchvision → master |
| 2026-09-22 | （使用者回報）Qwen-Image 在 A5000 以 bf16 啟動時 `CUDA out of memory`。原因：bf16 整個 pipeline 約 30 GiB（transformer 14 GB＋Qwen3-VL 文字編碼器 17 GB＋VAE），24 GB 的卡放不下，但 run.sh 只在 VRAM 小於 20 GB 時提醒加 `--cpu-offload`，文件也寫「24 GB 全速」。修正：server.py 預設 auto，權重載入後以實際大小＋6 GiB 餘裕對比 GPU 剩餘 VRAM 決定是否開 model CPU offload 並印出依據，`--cpu-offload`／`--no-cpu-offload`（`QWEN_IMAGE_CPU_OFFLOAD=1/0/auto`）可強制。同時（使用者要求）讓 `--host 0.0.0.0` 好用：列出可連的區網網址、非本機位址未設 token 時警告、`::` 改用 IPv6 雙堆疊 socket、在載入模型前先綁定埠（被佔用時 0.08 秒就報錯，原本要等權重讀完）。驗證：真模型 auto 模式印出「30.2 GiB＋6 GiB vs 15.8 GiB free → offload on」；stub 以 0.0.0.0／:: 啟動，從區網 IP 與 IPv4 皆可連、token 驗證正常；`image-adapters.test.ts` 9/9 | fix/qwen-image-auto-offload-and-listen → master |
| 2026-09-22 | （使用者回報）Qwen-Image 服務回 200 後噴 `BrokenPipeError`。原因：各呼叫點的圖片逾時是照 OpenAI 訂的（`OPENAI_IMAGE_TIMEOUT_MS`，低品質 60 秒），本機服務開 offload 每張約 1–1.5 分鐘且一次只畫一張，`PROCESS_CONCURRENCY=2` 時第二頁還要排隊，後端提早放棄、GPU 照樣畫完才發現對方已斷線。修正：`qwenLocalImageClient` 的逾時改為下限，新增 `QWEN_LOCAL_IMAGE_TIMEOUT_MS`（預設 10 分鐘），較長的逾時與呼叫端的 abort 仍有效；server.py 輪到排隊請求時先 peek socket，對方已斷線就跳過不佔 GPU，回覆時斷線改印一行提示。驗證：新測試修改前失敗、修改後通過，`image-adapters`＋`image-client-provider` 20/20、後端 tsc 通過；慢速假 pipeline 重現「排隊中放棄」（被跳過、pipeline 未執行）與「生圖中放棄」（一行提示）後服務照常。需重啟後端與 Qwen 服務才生效 | fix/qwen-local-image-timeout → master |
| 2026-09-22 | （使用者要求）測驗防弊改為可關閉的選項：新增 `quiz_sets.strict_proctor`（預設開）與測驗表單勾選框；關閉時學生離開只顯示警告、可隨時返回，不倒數、不自動交卷、重整不鎖定，規則頁改載 `quiz-rules-lenient.md`。兩種模式都記錄每次離開（時刻與離開多久）並隨進度回報，後端以離開時刻合併，老師端「測驗中的學員」列出離開次數與時間。問答題移除「選擇檔案」，只能用 App 內相機拍攝。驗證：前端相關守門 49/49、後端新測試與 sync 進度／shuffle／duplicate 13/13、前後端 tsc 通過 | feat/quiz-proctor-optional-leave-log → master |
| 2026-09-23 | （使用者要求）小考分析：新增 `quizAnalysis.ts` 統計每題作答狀態與**每個選項被選的人數**，疊在老師端既有的「答案與解析」上（場次選單預設最近一場、可切換或全部合計，選項旁顯示「N 人選對／N 人答錯」，每題顯示答對率／答錯／未作答）；解析輸入框改用 `AutoGrowTextarea`，長解析不再被兩列高度切掉；新增 `QuizReviewFullscreen` 逐題全螢幕講評（大字題目、正解與被選人數長條、完整解析，方向鍵換題，離開全螢幕即關閉）。驗證：新測 12 條、測驗相關前端測試 66/66、前端 tsc 與 vite build 通過 | feat/quiz-answer-analysis → master／worktree/demo16 |
| 2026-09-23 | （使用者要求）將 master 同步到 demo16：fast-forward 23 個 commit（Qwen-Image 本機服務的 torchvision／自動 offload／區網監聽／逾時修正、測驗防弊可關閉與離開紀錄、小考分析；無新依賴、無 migration 檔，`quiz_sets.strict_proctor` 由後端啟動時自動補欄位，已於 demo16 的 `app.db` 確認）。同步前查到一個 `SFcvP2R3bC` 的同步 session 心跳仍在續期，但停在第 1 頁、未播放、無測驗，判斷為閒置分頁而照常同步。重建前端（6.2 秒）；後端在合併後 2 秒內自行重載、無 ENOSPC。驗證：`/` 回 302、測驗 attempts 路由回 401。`fix/qwen-local-image-timeout` 所需的後端重啟已隨之完成；Qwen 服務若在跑仍需另行重啟 | master → worktree/demo16 |
| 2026-09-23 | （使用者要求）小考全螢幕講評的解析字型放大：解析文字改為與選項相同的 `text-xl`／`sm:text-2xl`（原 `text-lg`／`sm:text-xl`），「解析」標籤改 `text-base`、區塊內距 `p-5`。前端 `tsc`＋`vite build` 通過、`quizAnalysisWiring.test.ts` 4/4。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-review-larger-explanation → master／worktree/demo16 |
| 2026-09-23 | （使用者要求）小考全螢幕講評點選項顯示答錯的人的代碼：`quizAnalysis.ts` 每個選項統計新增 `pickers`（代碼優先、其次登入名稱、否則匿名；長度與 `count` 一致，重複選同一選項只列一次）；`QuizReviewFullscreen` 點選項展開該選項的作答者代碼標籤（錯誤選項紅、正解綠），再點或換題收起，沒有作答紀錄時選項不可點；語系新增 4 鍵。驗證：分析測試新增 2 條、接線測試新增 1 條，測驗相關前端測試 90/90，前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-review-option-pickers → master／worktree/demo16 |
| 2026-09-23 | （使用者要求）小考全螢幕講評分兩段：每題先只顯示題目與選項，按「下一頁」或 → 才顯示解析，再按一次才換題；← 先收起解析、再回上一題（回到上一題時解析為揭曉）。`showExplanation` 狀態、按鈕文字隨階段切換、解析隱藏時以虛線提示取代；語系新增 2 鍵並更新全螢幕說明。驗證：接線測試新增 1 條，測驗相關前端測試 91/91，前端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-review-two-stage → master／worktree/demo16 |
| 2026-09-23 | （使用者要求）測驗歷史加「合併課後輔導」（僅擁有者）：依登入帳號把每位作答學生此刻的課後輔導答題數與能力落點（最近 10 題、與難度評估同公式）快照寫入 `quiz_attempts` 新欄位；未登入留空、沒練習記 0；只做輔導的人不加列但回報人數。分數下載加「課後輔導答題數」「課後輔導能力落點」兩欄，歷史每筆作答顯示徽章。後端新增 2 條、相關 81/81；前端新增 3 條、相關 69/69；兩邊 tsc 與 vite build 通過，並以 demo16 真實資料唯讀試算。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端，後端自行重載並完成 migration | feat/quiz-merge-tutor → master／worktree/demo16 |
| 2026-09-24 | （使用者要求）完整整合 BreezeTTS 2，並可與 Qwen3-TTS 切換。先確認 audio.cpp v0.8.2 確實支援（`model_specs/breeze_tts.json` 標 supported），再讀原始碼釐清兩家族的差異：Breeze 單一套件、無內建講者、複製是 `--task clon`、描述聲音是普通 `tts` 加 `--request-option instruction=`，而且 `session.cpp` 只讀 `instruction` 這個 key（送成 Qwen3 的 `--instruct` 不會報錯、人設卻完全失效）。後端新增 `isBreezeTtsFamily`、依家族決定 task 與人設帶法、Breeze 不送裸的講者名、server 模式的設計限制改成依家族；前端家族欄位改成下拉並連動模型路徑，聲音選單先問家族；文件補上對照表與設定方式。測試：後端 11 條、前端 5 條，後端 92/92、前端 959/959、tsc 與 build 通過、已 touch 進入點。尚未實測：本機 `audiocpp_cli` 是 8/11 建的、不含 breeze_tts，模型也未下載，需重建並下載後才能跑真實合成 | feat/breeze-tts2 → master |
| 2026-09-24 | （使用者要求）重建 audio.cpp 並下載 BreezeTTS 2 模型後實測。重建 965 個目標零錯誤，loader 44→96 並含 `breeze_tts`；模型 4.7 GB。走 makeslide 程式碼路徑實際合成三種情況皆成功（人設描述聲音、附逐字稿的語音複製、Qwen3 回歸）。實測推翻上游文件：Breeze 複製**必填**逐字稿（引擎回 `BreezeTTS clone requires reference_text`），改用明確的 `audioCppCloneNeedsTranscript` 並在送出前擋下。順帶修掉影響所有家族的既有 bug：「GPU 不可用」判斷被每次 CUDA 啟動都會印的 `ggml_cuda_init` 觸發，導致任何失敗都白白用 CPU 重跑一次；改以 CLI 的 `audiocpp_cli failed:` 行為準。測試 3 條以實際 stderr 釘住（舊版失敗），audiocpp 相關通過、tsc 通過、已 touch 進入點。另記：等待建置時的 pgrep 等待器比對到自己的命令列而永遠不會結束，已清除 | fix/breeze-clone-transcript-optional → master |
| 2026-09-24 | （使用者要求）audio.cpp 模型改成依本機已安裝的模型自動產生選單。先修掉家族切換的 bug（帶入相對路徑、且替換條件比對預設值，導致切到 Breeze 時仍指向 Qwen3 目錄）。選單資料來源是 audio.cpp 的 `model_specs/*.json` 套件目錄，檔案全部存在才算已安裝（涵蓋沒有 manifest 的舊 Qwen3 套件）；Qwen3 給目錄、單檔家族給檔案，一律絕對路徑。新端點 `GET /api/system/audiocpp/models`、新元件 `AudioCppModelField`（依家族分組、選模型一併設家族、未知舊路徑原樣保留、讀不到清單退回手打）。瀏覽器實測（未存檔）：正確列出四個已安裝套件並認出目前設定，挑 Breeze 後路徑與家族同步切換。後端 audiocpp 99/99、前端 968/968、tsc 與 build 通過 | fix/audiocpp-family-switch-model-path → master |
| 2026-09-24 | （使用者要求）選 BreezeTTS 2 時，逐字稿自動使用它獨有的聲音事件標記。以 model card 的 Vocal Events 為準（英文圓括號、中文簡體方括號各四種）。新服務 `breezeVocalEvents`：三個寫逐字稿的地方在 Breeze 啟用時附上該語言的標記說明並要求節制；合成時在供應商確定的那一層決定——Breeze 收到正式寫法（繁體嘆氣、全形括號轉換），其他任何 TTS（含失敗備援）一律濾掉；字幕切句（前後端兩份同步修改並有測試比對）與時間估算濾掉標記。Whisper 對照實測：帶標記與不帶的轉寫一字不差，標記沒被唸出來。測試 8 條，後端 237/237、前端 965/965、tsc 與 build 通過。待確認：標記是否演得清楚需人耳確認；model card 建議的 cfg-scale 4 尚未套用 | feat/breeze-vocal-events → master |
| 2026-09-24 | （使用者回報）Voice Design 每一段聲音都不一樣。原因：每段是獨立的 CLI 呼叫，Voice Design 每次都依描述重新發明聲音，且 seed 為空。以頻譜重心客觀重現：同一人設四段差距 78%。修正為「設計一次、之後都複製」：依家族＋模型＋人設＋錨點句產生並快取錨點參考音，段落一律從它複製，改人設才重新設計，同時進行的段落共用一次設計，寫檔採先逐字稿後改名。修正後差距 17%（固定內建講者對照為 28%），四段只建一個錨點。既有的「Qwen3 設計聲音唸成廣東話」測試依新流程更新（錨點用簡體設計、段落以複製讀繁體仍為普通話）；並發現該測試把檔案寫進真正的 accounts/default（測試模式未隔離帳號目錄），已清除並改在獨立帳號執行。audio.cpp 相關 111/111、tsc 與 build 通過 | fix/designed-voice-anchor → master |
| 2026-09-25 | （使用者要求）讓 BreezeTTS 2 讀得懂每段的 `[[ 語氣 ]]`。查證原本 audio.cpp 路徑只送人設、語氣被丟掉。實驗：guidance 1 時 Breeze 不照語氣做，guidance 4（model card 建議）時三個 seed「放慢」都最慢、音色不變、耗時多約 9%。修正：每段語氣接在人設後送進 instruction，錨點仍只依人設；Breeze 帶 instruction 時加 `guidance_scale`（新設定 `AUDIOCPP_BREEZE_GUIDANCE_SCALE`，預設 4，CLI 與 server 都送）；提示詞要求 `[[ ]]` 寫語速情緒音量停頓，並明寫聲音事件是「只允許 [[ ]]」的例外。真引擎完整路徑：放慢 7.36／平穩 6.32／加快 5.36 秒，未新建錨點。新增 5 條、更新 4 條測試，117/117、tsc 通過。順帶更正：Breeze 預設 seed 為 0，上一輪把 seed 列為漂移原因有誤 | feat/breeze-segment-tone → master |
| 2026-09-25 | （使用者要求＋回報）先合併 `git pull`（TODO 工作記錄依日期合併，並去掉遠端那列誤寫的字面 `\n`；測驗／課後輔導變更的後端 283、前端 29 條測試通過），再查「Voice Design 需要人設，但這位講者的人設是空的」。原因：單人簡報 `4BhDMXXVkH` 的聲音是殘留的 `nova`（本機不可用），未標籤段落退到 Speaker 1 的 Voice Design，但人設只在標了 `Speaker N:` 時才取用，聲音借了、人設沒借。以該頁真實逐字稿重現一字不差。修正：`resolveSpeakerVoiceDetailed` 回報聲音來源，audio.cpp 上借 Speaker 1 聲音的段落一併帶 Speaker 1 人設（OpenAI／OpenRouter 不變）。修正後成功合成 29.5 秒、沿用既有錨點。測試 4 條（舊版失敗），199/199 | fix/solo-borrowed-voice-persona → master |
| 2026-10-01 | （使用者要求）CGU Air 作為 TTS 供應商。先查證閘道：起初沒有 TTS 模型（404），稍後已開通 `gpt-4o-mini-tts`／`tts-1`／`tts-1-hd`。新增 `cgu-air` TTS 供應商：走 OpenAI 逐段路徑、換用 CGU Air 的 key 與 base URL；新設定 `CGU_AIR_TTS_MODEL`（預設 gpt-4o-mini-tts）與兩位講者聲音／人設，留空逐位繼承 OpenAI 的；可為主要或備援，試聽、計費、設定頁皆支援。新測試 4 條（假閘道端到端），相關後端 139/140（`tts-preview-body` 一條在 master 即失敗）、前端 167/167、tsc 與 build 通過；真閘道實測雙人 9.1 秒，Whisper 轉寫一字不差。以 `--no-ff` merge 回 master、重建前端、確認後端重載 | feat/cgu-air-tts → master |
| 2026-10-04 | （使用者回報）`VIUWSnfnsK` 第 8 頁仍未逐行顯示。原因：解析器 9/21 已修，但這份簡報的影格全寫於修正前（9/20 夜間匯入），之後沒重匯。重新分析 source.pptx 找出第 8、10 頁用了逐段動畫。完整重匯會清空 23 頁的逐字稿與語音，故新增 `refreshPptxStepFrames` 就地重算指定頁影格（新檔名、保留每步旁白語音、步數不符即跳過）。執行後兩頁各換 5 張影格、旁白語音保留；影格比對確認每次點擊都有新內容（第 8 頁最後兩擊是空白段落）。測試 1 條，pptx／step 102/102 | fix/refresh-pptx-step-frames → master |
| 2026-10-07 | （使用者要求）測驗交卷後自動下載作答證明 PDF，交卷前提醒未作答：前端 canvas 繪製（中文用裝置字型）後包成 A4 PDF，含學號／姓名、伺服器收件編號與時間、場次、作答指紋與每題作答；所有交卷路徑成功即自動下載，最終失敗則產生標明「未確認」的版本；已完成／已鎖定畫面可重新下載。確認框列出未作答題號（問答題以已上傳照片判定）並改為「回去作答／確認，仍要交卷」。作答中的學生現在看得到上傳失敗訊息。新增 12 條測試、相關 46/46、`tsc` 通過，無頭 Chromium 實際產出 PDF 並轉圖檢查。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-answer-receipt-pdf → master／worktree/demo16 |
| 2026-10-18 | （使用者回報＋截圖）自適應練習在英文簡報出中文題目。原因：出題 system 訊息是寫死的中文常數，沒讀輸出語言；主題／評估只點名語言、未在結尾重申。改為 `buildTutorQuestionSystemPrompt(language)` 經 `assistantLanguage()` 開頭點名＋結尾重申，主題與評估也補上重申。新增測試 1 條，相關 60 項 59 通過（唯一失敗在 master 同樣失敗），tsc 通過 | fix/tutor-quiz-output-language → master |
| 2026-10-20 | （使用者回報）`XawAFaNBf6/quizzes` 的題目沒有 Markdown 渲染。原因：渲染器正常，但出題提示詞（整份出題、修改、單題草稿、課後輔導）都沒說顯示端支援 Markdown／LaTeX，模型寫成純文字的 `A^T`、`x_p`。修正：共用的 `QUIZ_MARKDOWN_PROMPT` 接進四條提示詞；編輯頁選項與解析補預覽；課後輔導選項與解析改用 `MarkdownMath`。驗證：三個提示詞測試補 LaTeX 斷言（35/35）、前端測驗與課後輔導相關 106/106、前後端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端，後端自行重載。既有題目需重新出題或下修改指示才會改成 LaTeX | fix/quiz-prompt-latex-format → master／worktree/demo16 |
| 2026-10-20 | （使用者回報）用修改指示改寫題目後，問答題的參考答案不見了。原因：修改樣板沒有 `reference_answer`，模型回傳的 essay 不帶它，`normalizeGeneratedQuestion` 整個物件覆蓋原題，schema 預設的空字串蓋掉參考答案；自訂分數與對應頁碼同樣遺失。修正：合併時 `keepUntouchedFields()` 沿用原題的 `reference_answer`／`score`／`page_number`（模型有給非空值才採用）；樣板與提示詞補上 reference_answer 的要求。驗證：新測試在修正前失敗、修正後通過，`quizzes`＋`quiz-generate-prompt-fields` 36/36，後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`（僅後端，前端未重建），後端自行重載。已遺失的參考答案需手動補回 | fix/quiz-edit-keep-reference-answer → master／worktree/demo16 |
| 2026-10-20 | （使用者要求）用備份檔 `小考四.json` 修正 demo16 上 `XawAFaNBf6` 測驗（quiz_sets id 34）的參考答案。查證：q6 的參考答案不是空的，而是換行被存成字面的 `\n` 兩個字元（內容去掉跳脫後與備份完全相同），六題的自訂分數也全部遺失。直接更新 `questions_json`：q6 `reference_answer` 換成備份原文（300 個真正換行、無殘留 `\n`），六題分數補回 15／15／10／20／20／20（合計 100），其餘欄位（已改成 LaTeX 的題目與選項）不動；更新前先把原列備份到 scratchpad。純資料修正，無程式變更 | （demo16 資料，無分支） |
| 2026-10-20 | （使用者要求）查證「防弊關掉後學生出去仍進不來」。結論：`strict_proctor` 的儲存、API 回傳、`QuizProctorGate` 的非防弊分支都正確（demo16 上近期測驗皆為 0，重整不鎖、只警告），上週 10/13 小考三 48 份作答期間也沒有後端重啟。真正的缺口在「重新進入」的身分比對：學生的已完成／鎖定旗標存在 localStorage（鍵為 quizId:sessionId，換分頁仍在），但老師「允許重新進入」是以 `client_id` 發放，而 `client_id` 存在 sessionStorage——學生關掉瀏覽器、從 LINE 再開一次連結、或分頁被系統回收後就是新的 client_id，許可永遠送不到；且已結束畫面不再回報進度，新 client 也不會出現在老師的學員列表（10/13 已有同一代碼兩個 client 的紀錄）。非防弊模式下受影響的是按過「完成作答並離開」的學生。另一個小缺口：從測驗頁按返回回到 `/play/:id` 時沒有 `?share=` 也沒有 `?fullscreen=1`，不會自動導回測驗。純調查，未改程式；修法建議見當日回覆 | （調查，無分支） |
| 2026-10-20 | （使用者要求，承上調查）四項都做：重進許可改以代碼比對並合併同代碼的進度列、狀態輪詢帶代碼；已結束畫面仍回報進度（submitted:true）；作答暫存 localStorage 並於重進時還原；PlayPage 記住追隨者全螢幕與分享 token。新增 `quizAnswersStorage.ts`、`followerSession.ts` 與各自單元測試、`quizReentryWiring.test.ts` 接線守門、後端端到端測試（舊 client 的許可到達同代碼新 client、名單合併、許可用掉即消失）。驗證：後端 sync 測試 37/37、前端相關 160/160、前後端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端（同步前確認無進行中課程） | fix/quiz-reentry-by-code → master／worktree/demo16 |
| 2026-10-21 | （使用者回報＋截圖）測驗進行中唯一的學生被自動踢出、再進入只看到「No saved quizzes yet」：`GET /quizzes` 判斷學生能否看到進行中的不公開測驗時讀資料庫的 `master_expires_at`，但 master 輪詢續租只更新記憶體，老師十分鐘沒換頁資料庫就顯示過期，學生重抓清單時測驗消失。改從記憶體 session 判斷（`getLiveActiveQuizId`）。新增 1 條回歸測試（修正前失敗），相關 77/77、`tsc` 通過。以 `--no-ff` merge 回 master；使用者要求後立刻 fast-forward `worktree/demo16` 並觸發後端重載 | fix/quiz-list-live-master-lease → master／worktree/demo16 |
| 2026-10-22 | （使用者回報）測驗中開啟相機拍問答題被當成離開頁面：相機權限提示讓視窗失焦、Android 退出全螢幕。新增監考豁免 `proctorExemption.ts`，問答題的 `getUserMedia` 期間（上限 20 秒）與之後 1.5 秒不記離開，結束後重新檢查——真的切走照常計算，只是退出全螢幕則自動或在下一次點畫面時回到全螢幕。新增 4 條測試、監考相關 18/18、`tsc` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/quiz-camera-not-leave → master／worktree/demo16 |
| 2026-10-22 | （使用者回報）iPhone 交卷後作答證明 PDF 不會下載、直接開成頁面：iOS WebKit 的 `<a download>` 對 blob 只會在目前分頁顯示，且非點擊時機不能開分享選單。新增 `saveFileOnDevice.ts`，iOS 改顯示醒目的「儲存作答證明 PDF」按鈕（分享選單→儲存到檔案，否則新分頁開啟），其他平台維持自動下載；順修 `beginProctorExemption` 型別。相關 49/49、`tsc` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/quiz-receipt-ios-save → master／worktree/demo16 |
| 2026-10-22 | （使用者回報，承上）iPhone 按「儲存作答證明 PDF」後仍直接顯示答案：退路 `window.open` 在 iOS 只會顯示 PDF。改成分享選單（不帶 title）或在同一次點擊內 `<a download>`（Safari 跳下載提示）；分享失敗則請學生再按一次改走下載；按鈕下顯示結果。相關 35/35、`tsc` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/quiz-receipt-ios-tap-download → master／worktree/demo16 |
| 2026-10-22 | （使用者回報）問答題照片沒有加入作答證明 PDF：上傳元件改回報照片檔，PDF 在每題問答題下嵌入已上傳照片（等比縮放、放不下換頁、解碼失敗顯示替代文字），渲染改非同步。新增 2 條測試、相關 43/43、`tsc` 通過，無頭 Chromium 實際產出含照片的 PDF 檢查。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-receipt-essay-photos → master／worktree/demo16 |
| 2026-10-22 | （使用者要求＋截圖）老師端「測驗中的學員」列表：名字獨佔一行（長名字可換行），作答進度「1 / 6」與「允許重進」按鈕移到下一行左右對齊，進度條在最下方。前端 `tsc` 通過、測驗頁相關 22/22。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/quiz-progress-name-row → master／worktree/demo16 |
| 2026-10-22 | （使用者要求，承上）「測驗中的學員」進度條不再獨佔一行：第二行改為「1 / 6」、進度條（佔滿中間）、「允許重進」三者並排，名字仍獨佔第一行。前端 `tsc` 通過、測驗頁相關 22/22。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/quiz-progress-bar-inline → master／worktree/demo16 |
| 2026-10-22 | （使用者要求）「測驗中的學員」列表最上面加搜尋框：依學號或名字即時篩選（不分大小寫），無結果顯示「沒有符合的學員」；全班統計移到搜尋框下方、仍計算全部人。前端 `tsc` 通過、相關 51/51。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-progress-search → master／worktree/demo16 |
| 2026-10-25 | （使用者回報）AI 導師似乎不看原始資料：確認導師有附 `source.txt` 但只送前 12,000 字（demo16 27/63 份超過，最常被問的論文只送 25%）。改為開頭＋與問題／所在頁最相關段落（含前後文），標原文位置；新增唯讀工具 `search_source_text`、`read_source_text` 讓模型查略去的部分，提示要求先查再說沒有。新增 7 條測試、相關 127/128（失敗那條在 master 原本就失敗）。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`，後端自動重載 | feat/tutor-source-text-coverage → master／worktree/demo16 |
| 2026-10-26 | （使用者要求）本頁問答的回答改用 Markdown 渲染器顯示：`PlayPageSidebar` 的助理回答由純文字（`whitespace-pre-wrap`）改為 `MarkdownMath`（與 AI 導師面板相同，KaTeX 排版數學式），使用者自己的訊息仍為純文字；後端 `/pages/:n/chat` 提示補上格式要求（answer 可用 Markdown，數學式用 `$...$`／`$$...$$`，不用 `\\(...\\)`）。新增前端守門 1 條；後端相關 40/42，失敗兩條在 master 原本就失敗（`page-chat-concurrency` 仍以 JSON 解析已改串流的回應、`prompt-language` 的無關檔案）。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`、重建前端並觸發後端重載 | fix/page-chat-markdown → master／worktree/demo16 |
| 2026-10-31 | （使用者回報）測驗規則在英文介面仍顯示中文。標題與按鈕有翻譯，但規則內文來自只有中文的 `public/quiz-rules*.md`。新增 `quiz-rules.en.md`、`quiz-rules-lenient.en.md`、`quiz-rules-recording.en.md`，`QuizProctorGate` 依介面語言載入、切換語言時重新載入。測試：英文檔無中文、標題與條列結構和中文一致、引用的按鈕文字與實際按鈕相同；quizProctorGate 5/5、tsc 通過，運行中的網站可取得新檔 | fix/quiz-rules-language → master |
| 2026-10-31 | （使用者要求）沒有使用者代碼時，開始測驗前要先輸入。規則頁在代碼為空時顯示輸入框，未填或代碼還在讀取時開始按鈕不可按；先寫 localStorage，已登入再存進帳號。另外加入時沒代碼的學生出席紀錄永遠空白，故進度回報時補上空白的出席紀錄（已有代碼不覆寫）。只涵蓋跟隨老師的正式測驗，自適應練習未改。測試：前端 8/8、後端 quiz／sync 15/15、tsc 通過；未在真實瀏覽器走過完整流程。**事故**：第一次跑後端測試漏了 `MAKESLIDE_TEST=1`，寫入 `data/app.db` 7 份測試簡報，已逐一刪除（pdfs 7、sessions 6、attendees 5、quiz_sets 1）並確認。`account-1` 名下另有 80 餘份 `detperm-*`、`test-page-animation-01` 是更早的測試殘留，未處理 | feat/require-user-code → master |
| 2026-11-01 | （使用者要求）測驗編輯模式每一題加「AI 修改」按鍵，輸入指示只改這一題。新增 `POST /api/pdfs/:id/quizzes/edit-question`（只有可編輯者能用）；id、分數、對應頁碼不受模型影響，模型漏掉的解析與問答題評分重點保留原文；選擇題少於 2 個選項視為失敗重試。前端以題目 id 套用、等待中換測驗就丟棄結果、可復原、等待中鎖住儲存與整份 AI。測試：後端 quiz 38/38、前端 2/2、tsc 通過；真實瀏覽器以假回應走過開啟、送出、套用、復原、失敗流程，未按儲存。**尚未用真實模型測過**：當時 CGU Air 的 OpenAI 額度用完 | feat/quiz-question-ai-edit → master |
| 2026-11-01 | （使用者要求）測驗編輯模式選項太長要換行。選項由單行 input 改為 `AutoGrowTextarea`，隨內容長高，Enter 不插入換行。順帶修正 `AutoGrowTextarea` 沒把列數傳給 textarea，導致 `minRows={1}` 無效。真實瀏覽器量測：短選項 36px、長文字 116px 且無捲動，未按儲存；前端 3/3、tsc 通過 | fix/quiz-option-wrap → master |
| 2026-11-01 | （使用者回報）`wpsexHjPRA` 第一題選項仍未換行。程式已正確，但 `vite build --watch` 在合併時的 `git checkout master` 瞬間建出舊版，之後沒再重建，網站持續送舊前端。觸發重建後確認新 bundle 生效。無程式變更 | master（重建 dist） |
| 2026-11-01 | （使用者要求）單題 AI 修改常變成六個選項。提示詞原本只寫 2 到 8 個，改為老師沒明確指定時一律 5 個（原題目的數量不算指定）。提示詞測試 6/6、tsc 通過。整份 AI 產生／修改、AI 生成一題未改 | fix/quiz-edit-five-options → master |
| 2026-11-02 | （使用者回報「離開後回不到測驗中」）查出主因與防弊無關：老師分頁停止推狀態後 master 租約逾期，`getSession()` 的 `resetSyncMode()` 把整場測驗清掉——學生被強制交卷（空白卷還因多選部分分拿到 25 分）、重新加入吃 409（當天 387 次）、老師列表變空。修正：測驗進行中不拆場、share-join 放行、擁有者輪詢可救回逾期租約、投影頁心跳（借用 `active_quiz_id` 載投票 id 且不帶 `quiz_mode`）不得清掉測驗；另加作答草稿（重整可接回）、不寫入空白卷、播放頁「回到測驗」按鈕、允許重進認學員代碼、`quiz_session_id` 落地。驗證：後端新測 7 條、sync＋quiz 132/132；前端新測 7 條、相關 133/133；前後端 tsc 與 vite build 通過 | fix/quiz-survives-master-expiry ＋ fix/quiz-return-and-answer-recovery → master |
| 2026-11-02 | （使用者要求）寫 [docs/quiz-pitfalls.md](docs/quiz-pitfalls.md)：從 374 個測驗相關 commit、TODO 工作記錄與當天日誌整理出半年來踩過的坑，分十類（信任客戶端、共用結構的隱性契約、同一同步欄位被兩個功能借用、狀態生命週期沒人負責、模型的系統性偏差、開發環境與教室的差距、防弊誤判、看得見的小事、不是程式的坑、測試釘住錯的行為），並對照 AI 與人會犯的錯。純文件，無程式變更 | docs/quiz-pitfalls → master |
| 2026-11-02 | （使用者要求）完成與遠端 master 的合併，解 7 個檔案的衝突：重進許可沿用 `isReentryAllowedFor`／`adoptProgressFromSameCode`，代碼加上「學生已離線時取進度列」的退路（`userCodes` 逾時會被清掉）；課後輔導出題同時跟隨輸出語言並提示 Markdown／LaTeX，語言重申維持在結尾；測驗編輯的選項用 `AutoGrowTextarea` 並保留公式預覽；`QuizProctorGate` 兩邊的 props 都留；TODO 工作記錄依日期合併。後端 `prompt-language` 的 `every LLM call site consults the content language` 失敗是兩邊原本就有（`cutoutDetect`、`cutoutPlacement`、`pageElementsBeautify` 未讀輸出語言），這次未處理。 | master |
| 2026-11-03 | （使用者要求）測驗頁新增「試卷 PDF」與「解答 PDF」按鈕：後端以無頭 Chrome 輸出 A4 PDF，LaTeX 經 KaTeX 排版；試卷有姓名／學號／得分欄與問答題作答框且不含答案，解答標示正解、解析與參考答案；兩者限可編輯者，沒有 Chrome 時回 503。測試 7 條新增、相關測試與兩邊 tsc 通過，以 demo16 真實測驗實際產出並檢查。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | feat/quiz-paper-pdf → master／worktree/demo16 |
| 2026-11-03 | （使用者要求）測驗中「測驗中的學員」加全螢幕按鈕：進入瀏覽器全螢幕，兩欄、每人一行列出所有學員，Esc 或測驗結束自動收回，全螢幕被拒時退回鋪滿視窗。新增 3 條接線測試，相關 39/39、tsc 通過，真的 Chrome＋模擬 60 位學員實測。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端（純前端改動） | feat/quiz-students-fullscreen → master／worktree/demo16 |
| 2026-11-03 | （使用者要求）查證「今天的測驗仍有學生無法完成」。資料：小考五（quiz 35，`J1aSXvOOUv`）09:13–09:58 共 40 份作答、39 個代碼，5 題選擇題全部答完；問答題 q6 有 7 筆「未上傳作答，自動計 0 分」占位列，其中 1 位（b1428043）之後重進補傳了，6 位沒有。伺服器端 34 次照片上傳全部 201、無失敗；上課時段無後端重啟、無 5xx（4xx 都是開課前的 share-join 409 與無關的 404／401）。這 6 位都只加入一次、交卷時間各自分散，且交卷確認框會把沒照片的問答題列為「第 6 題尚未作答」，所以是在警告下按「仍要交卷」。最可能原因：App 內相機（getUserMedia）在該瀏覽器不支援或被拒（LINE／IG 內建瀏覽器常見），而失敗訊息仍寫「請改用『選擇檔案』上傳」——選檔在 9/22 已依要求移除，學生無路可走。本機沒有反向代理的 access log（7592 在另一台主機），後端日誌沒有 User-Agent，無法確認裝置。純調查，未改程式；修法建議見當日回覆 | （調查，無分支） |
| 2026-11-03 | （使用者要求，承上調查）做 1–3：(1) `EssayAnswerUploader` 在 App 內相機不支援／被拒時退回帶 `capture="environment"` 的原生相機輸入（直接開相機 App、不是相簿，一次一張可重複拍），失敗訊息改為指向這個按鈕並提示改用 Safari／Chrome；(2) 相機失敗隨進度回報 `camera_error`（unsupported／denied），後端存在進度列、沒帶欄位維持原值、照片上傳成功回報 null 清掉，老師「測驗中的學員」列顯示「相機無法使用（原因）」；(3) `logger.ts` 自訂 pino req 序列化器，測驗相關路徑（quizzes、essay-answers、sync/quiz、join、share-join）記 `userAgent`，其他請求不變。驗證：後端 logger＋sync 測試 39/39、前端測驗相關 139/139（更新兩條既有守門：檔案輸入只允許 capture 版且只在相機失敗分支、學生端回報呼叫數 5→6）、前後端 `tsc`＋`vite build` 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端 | fix/essay-camera-fallback → master／worktree/demo16 |
| 2026-11-07 | （使用者要求）查「最近一條 AI tutor 為何失敗」：demo16 session 370–372（11/7 09:41–09:44）都沒出第一題，日誌顯示每次出題／主題分析都是 OpenAI 429 `credit_balance_exhausted`（額度用完，最後一次成功是 11/6 23:30，之後 26 次全失敗），程式本身沒問題，需儲值。依要求改為失敗時把 LLM 訊息顯示給使用者：出題 API 對 LLM 失敗回 `LLM_PROVIDER_ERROR`，訊息含供應商名稱、`describeLlmFailure` 分類原因與供應商原文（新 `sanitizeLlmErrorMessage` 遮掉 sk-／AIza／Bearer／?key= 並移除網址、限 300 字）；主題分析失敗仍回 200 但附 `error`；金鑰未設定仍走 `API_KEY_MISSING`，供應商 401 轉 502 以免觸發前端登入跳轉。`TutorQuizDialog` 在泛用錯誤下方顯示該訊息，主題清單失敗時也顯示。新增 5 條測試，tutor-quiz＋llm-failure-message 42/42、前後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端，確認後端已自動重啟 | fix/tutor-quiz-llm-error-message → master／worktree/demo16 |
| 2026-11-07 | （使用者要求）AI tutor 課後練習加「原始格式」選項：`MarkdownMath` 新增 `raw` prop，原樣輸出文字（保留換行、等寬字、仍為 text node 不走 innerHTML），不經 Markdown／LaTeX 排版；`TutorQuizDialog` 標題列加勾選框，切換題目、選項、解說的輸出方式，選擇記在 localStorage（讀寫失敗時退回預設排版）。評估評語本來就是純文字，不受影響。新增 `MarkdownMath.raw.test.ts` 4 條，MarkdownMath 相關 17/17、前端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端（純前端改動） | feat/tutor-quiz-raw-markdown → master／worktree/demo16 |
| 2026-11-07 | （使用者回報「AI tutor 上似乎沒有這個選項」）上一筆只加在課後練習視窗，側欄「AI 助手」的 AI tutor 問答面板（`PageAskPanel`）沒有。補上：面板標題列加同樣的「原始格式」勾選框，AI 回答改以原始 Markdown 輸出；偏好的 localStorage 讀寫抽成共用 hook `useRawMarkdownPref`，兩處共用同一個設定。新增 1 條接線測試，MarkdownMath 相關＋commentBadgeFlag 22/22、前端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端（純前端改動） | feat/ai-tutor-raw-markdown → master／worktree/demo16 |
| 2026-11-10 | （使用者要求）參考 OpenCode 加入 ChatGPT Plus 的 OAuth 登入作為 LLM 供應商 `chatgpt`。採用裝置碼登入（遠端網頁服務無法用本機回呼網址），權杖每帳號存在 `accounts/<id>/chatgpt-oauth.json`；以自訂 fetch 把 `chat.completions` 轉成 Codex Responses API，呼叫端不用改。設定頁可登入、登出與選模型。後端新測 15 條、相關 45/45，前端新測 4 條、設定相關 31/31，前後端 tsc 通過。依使用者要求在實機驗證前合併（驗證代碼過期未授權） | feat/chatgpt-oauth → master |
| 2026-11-10 | （使用者要求）以使用者的 ChatGPT Plus 登入實測 `chatgpt` 供應商：登入、模型清單、一般文字、串流、工具呼叫、圖片（含 gzip 壓縮的 1.5 MB）都成功，但 JSON 模式全部失敗（Responses API 只在 input 找「json」，system 提示詞被移到 `instructions`）。修正為 input 沒提到 json 時補一則 developer 訊息，並讓 codex `error` 事件的原訊息傳給呼叫端。新測 2 條，ChatGPT 相關 17/17；真實帳號 8/8 通過（含 `callChatJSON`、`streamChatText`） | fix/chatgpt-json-mode → master |
| 2026-11-11 | （使用者要求）查證兩頁測試簡報 `uLnYJH1lHX`（11/11 09:52）是否由 CGU Air 生成：**沒有**。帳號主供應商是 cgu-air（`https://air.cgu.edu.tw/cgullmapi/v1`，gpt-5.6-luna），但第一個呼叫就 401 `invalid_api_key`——閘道現在自稱 MercuryAPI_PJ_CGU，回應「這不是 MercuryAPI_PJ_CGU 的金鑰，金鑰以 `sk-mercury-` 開頭」，表示存的舊 CGU 金鑰已不被接受。LLM 與圖片都因此自動 failover 到 OpenAI：大綱／講稿用 gpt-6-sol，兩頁圖片用 OpenAI 的 gpt-image-2（low，各約 17 秒）。所以「CGU Air 的 gpt-image 還能不能用」這次無法得知（在認證就被擋）。語音用 audio.cpp，因未設 `AUDIOCPP_TTS_MODEL` 兩頁都 424 失敗，雙主持人兩個聲音也都沒設；簡報仍標為 ready 但沒有音訊。純調查，未改程式 | （調查，無分支） |
| 2026-11-11 | （使用者要求）為 audio.cpp 產生正確預設值。起因：`uLnYJH1lHX` 的 TTS 退回 audio.cpp 時欄位全空，兩頁都「尚未設定模型路徑」。CLI 模式下的空白欄位改由本機實際安裝的東西補上（明確設定一律優先、server 模式不動）：checkout 先找本 repo 的 `.audiocpp`，再找主 git worktree 的（demo16 是 linked worktree，自己沒有）；`AUDIOCPP_TTS_BIN` 為預設的 `audiocpp_cli` 且不在 PATH 時，改用 `build/<平台>-<backend>-release/bin/audiocpp_cli`（優先符合 backend 的 build，跳過沒編完的；退到 CPU build 時 `auto` 直接用 cpu，免得每段先白跑一次 cuda）；模型取 catalog 預設套件，否則 Qwen3 CustomVoice，否則第一個，family 由路徑推得；Qwen3 雙主持人沒設聲音時給 `uncle_fu`（男）／`vivian`（女），不再兩人都落到同一個 fallback 講者。設定頁的模型清單也改用同樣的 checkout 解析。demo16 實測解析為 cpu build＋Qwen3-TTS 1.7B CustomVoice＋qwen3_tts，並以兩個預設聲音實際合成成功（各 11–19 秒）。新增 `audiocpp-machine-defaults.test.ts` 7 條；audiocpp／tts-preview／synthesize-audio 共 197 條中 194 過，3 條 tts-preview 失敗在 master 上原本就失敗、與本次無關。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`，確認後端已自動重啟 | fix/audiocpp-defaults → master／worktree/demo16 |
| 2026-11-11 | （使用者要求）確認 audio.cpp CUDA 版能正確產生並執行。原因：`build/linux-cuda-release` 只停在 CMake 設定（`CMAKE_CUDA_COMPILER-NOTFOUND`）；機器上唯一的 nvcc 是 conda `pytorch` 環境的 CUDA 13.3，但驅動 535 只到 CUDA 12.2、且 CUDA 13 已不支援 Quadro P4000（Pascal，sm_61）。處理：另建 conda 環境 `cuda12`（`/home/cluster/.conda/envs/cuda12`，conda-forge `cuda-version=12.4` 的 cuda-nvcc、cuda-cudart-dev、libcublas-dev、libcufft-dev，不需 root、不動系統與 pytorch 環境），以 `CUDACXX=…/cuda12/bin/nvcc CUDAToolkit_ROOT=…/cuda12 scripts/build_linux.sh --backend cuda --cuda-arch 61 --target audiocpp_cli` 重建（第一次缺 cuFFT 在 generate 失敗，補裝後成功）。執行檔 RUNPATH 指向 cuda12/lib，`env -i ldd` 無缺漏。demo16 的自動預設已改選 cuda build、backend 自動偵測為 cuda；實際合成 uncle_fu／vivian 時 nvidia-smi 看到 audiocpp_cli 佔 1.6 GB 顯存，含載入模型各約 3–4 秒（CPU 版 11–19 秒），沒有退回 CPU。未改程式 | （環境建置，無分支） |
| 2026-11-11 | （使用者要求，過程中追加兩次）為 CGU Air 沒有 gpt-image 找替代並提供 fallback。評估：帳號的 Gemini 金鑰已失效（服務帳號被刪）、沒有 Qwen 金鑰、本機 Qwen-Image 20B 放不進 P4000 8 GB；OpenRouter 實測 `openai/gpt-image-2`（low，9.7 秒、$0.005，中文正確，`POST /images` 帶 `input_references` 可改圖，約 10 秒、$0.017）與 `qwen/qwen-image-3`（103 秒、$0.03），選前者。實作：OpenRouter 圖片轉接器（生成與編輯都走 `POST /images`，mask 改為額外參考圖＋提示，openai/* 送像素尺寸、其他送 aspect_ratio）；圖片供應商新增 OpenRouter；新設定 `CGU_AIR_IMAGE_FALLBACK`（LLM 為 CGU Air 且圖片未固定時的替代：自動＝先用帳號自己的 OpenRouter／OpenAI／Gemini 金鑰，再用系統 OpenRouter 金鑰；也可固定或仍用 CGU Air），OpenRouter 圖片模型預設 `openai/` + OpenAI 圖片模型。追加一：沒有自己的 OpenRouter 金鑰時用系統金鑰、每人每週 $5。追加二：與原有額度共用同一個 quota——檢討原有額度發現從未生效（demo16 `account_weekly_usage` 零筆）：LLM 價格表只認得 gpt-4o*／舊 Gemini，現用模型都記 $0；系統金鑰產圖完全沒計量。改為：共用額度預設 $1→$5，涵蓋 LLM／TTS／圖片；未知 LLM 模型用保守費率；所有系統金鑰的圖片都計量（優先用 OpenRouter 回報的 `usage.cost`，否則依品質與尺寸估算），自己的金鑰與本機 Qwen 不計。設定頁新增 OpenRouter 圖片模型、「CGU Air 圖片替代」選單（顯示自動目前選到誰），額度區塊改顯示已用／上限並加進度條。測試：後端圖片／額度相關 129/129、前端設定 21/21＋i18n 25/25、前後端 tsc 與 vite build 通過。demo16 確認該帳號圖片現走 OpenRouter `openai/gpt-image-2`（用自己的金鑰，不計額度）。**demo16 尚未設定系統 OpenRouter 金鑰**（`.env` 的 `OPENROUTER_API_KEY`），沒有自己金鑰的使用者目前不會用到 OpenRouter。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端已自動重啟 | feat/image-fallback-model → master／worktree/demo16 |
| 2026-11-11 | （使用者要求）驗證系統 OpenRouter 金鑰：demo16 `.env` 的 `OPENROUTER_API_KEY` 已設（11:00:06），服務 11:00:21 重啟後生效。以沒有自己金鑰的測試帳號 `quota-probe-20261111`（LLM 設 CGU Air、只改記憶體不寫檔）實測：圖片自動改走 OpenRouter `openai/gpt-image-2`、實際產出正確中文圖（24.5 秒，OpenRouter 回報 $0.004945），共用額度由 $0 記為 $0.004945／$5；把本週用量設滿後再產圖，送出前即以 `DEFAULT_SOURCE_QUOTA_EXCEEDED` 擋下（0 ms，未呼叫 OpenRouter）。測試後已刪除該帳號的用量列，未留下帳號設定。純驗證，未改程式 | （驗證，無分支） |
| 2026-11-11 | （使用者要求）「設定生成風格」對話框太高又無法捲動（手機上看不到下半部與「開始生成」）。對話框改為限制在視窗高度內的直欄：標題、供應商停用提示與底部按鈕固定，中間設定區 `overflow-y-auto` 自己捲動；降低高度：提示詞輸入框 4→3 行、各區塊間距 mt-3→mt-2、手機上三顆按鈕改成同一列。新增 `PromptModal.scroll.test.ts` 3 條，前端 tsc 通過；以 SSR 渲染＋Playwright 在 390×700 實際截圖確認：對話框 676px 不超出視窗、設定區可捲到底、按鈕固定，可捲動區由 440px 增為 530px。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建其前端（純前端改動） | fix/prompt-dialog-scroll → master／worktree/demo16 |
| 2026-11-11 | （使用者回報）新產生的 `2PNJf28PqS` 後設定頁額度沒更新。查證：擁有者 `105666534953208121774` 自己設了 CGU Air 與 OpenRouter 金鑰；LLM 走 CGU Air（自己的金鑰，成功）、2 頁圖片走 OpenRouter `openai/gpt-image-2`（自己的金鑰，200）、語音因 TTS 選 OpenAI 但帳號與伺服器都沒有 OpenAI 金鑰而整段略過。三者都沒用到系統金鑰，依設計不計入共用額度，`account_weekly_usage` 因此仍為空。純調查，未改程式 | （調查，無分支） |
| 2026-11-12 | （使用者回報）設定頁把 OpenRouter 金鑰清空後儲存，沒有真的存下來。原因：前端把空白金鑰送成 `undefined`（＝不更動）；而且設定頁讀到的是「帳號＋系統預設」合併後的值，沒有自己金鑰的帳號會在欄位裡看到（瀏覽器也收到）系統金鑰，誤以為是自己的。修正：`/api/system/ai-settings` 的 GET／PATCH 只回傳帳號自己的金鑰（新增 `getAccountOwnApiKeys`，`has_*_key` 照舊表示可不可用）；前端照實送出金鑰欄位，清空＝移除自己的金鑰，存完欄位顯示存下來的值而非一律清空；空白金鑰在記憶體快取（與 OpenAI 用戶端覆寫）立即退回系統金鑰，不必等重啟；欄位空白但仍可用時提示「使用系統預設金鑰（計入每週共用額度）」。新增 `settings-own-api-keys.test.ts`，後端相關 23/23、前端設定 13/13、前後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端已自動重啟。帳號 `105666534953208121774` 的 OpenRouter 金鑰仍在（未代為刪除），需使用者重新清空儲存 | fix/settings-clear-api-key → master／worktree/demo16 |
| 2026-11-12 | （使用者要求）設定頁「CGU Air LLM Model」由文字框改為選單，列出 CGU Air 支援的所有模型。新增 `GET /api/system/cgu-air/models`（`services/cguAirModels.ts`）：用帳號目前的 CGU Air 金鑰（自己的或系統的）即時讀 CGU Air 的 `/models`，去掉 embedding／語音／圖片類非對話模型（`bge-m3`）、去重，每帳號快取 10 分鐘，CGU Air 金鑰或網址變更時清快取；讀不到（沒金鑰、連不上）時回傳 2026-11-12 實測的內建清單並附原因（遮蔽金鑰），失敗不快取。前端 `CguAirModelField` 依「OpenAI 模型／長庚自架模型」分組，已存但 CGU Air 不再列出的模型仍保留為選項、不會被默默換掉，存檔後重新讀清單。實測 CGU Air 目前列出 13 個對話模型：codex-auto-review、gpt-5.6-luna/sol/terra、gpt-6-luna/sol、gpt-6.1-sol/terra；自架 gemma-4-26b-a4b-it、gemma-4-e4b、gpt-oss-120b、nemotron-3-super-120b-a12b、nemotron-3.5-bolt-74b-a9b。新增後端 `cgu-air-models.test.ts` 3 條、前端 `CguAirModelField.test.ts` 2 條，i18n 43/43、前後端 tsc 通過；demo16 上有金鑰的帳號讀到即時清單、沒金鑰的帳號退回內建清單。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端已自動重啟 | feat/cgu-air-model-menu → master／worktree/demo16 |
| 2026-11-12 | （使用者回報）CGU Air 模型選單只剩「gpt-5.6-luna（目前設定，CGU Air 未列出）」。原因：demo16 後端的 `tsx watch` 已不再偵測檔案變更，merge 後沒有重新載入，新路由 `/api/system/cgu-air/models` 回 404，前端因此得到空清單。以結束 `start.sh` 主行程（unit 為 `Restart=always`）完整重啟服務（08:36），新路由已載入。程式未改 | （部署修正，無分支） |
| 2026-11-12 | （使用者回報）TTS 沒有可用的金鑰時沒有自動改用 OpenRouter 產生語音。原因：只有「選定供應商」與「次要供應商」兩層，帳號 TTS 選 `openai` 而帳號與伺服器都沒有 OpenAI 金鑰、也沒設次要供應商時，整份簡報的語音直接略過。新增自動替代（`providerAvailability.ts`：`ttsAutoFallbackProvider`／`effectiveTtsProvider`／`getTtsRuntimeAiSettings`）：選定的供應商沒有任何金鑰、且沒有帶金鑰的次要供應商時，依 openrouter → openai → gemini 先找帳號自己的金鑰，再用系統金鑰（實務上是系統 OpenRouter，計入每週共用額度）；CGU Air（已不提供 TTS）與 audio.cpp 不列入。`ttsAvailability` 把替代算作可用；合成、整份的語音與模型、為 TTS 寫的講稿風格、簡報語音對話框與上傳時的語音驗證都改看實際使用的供應商，存下的設定不變；設定頁 TTS 選單下顯示「{selected} 沒有可用的金鑰，語音會自動改用 {fallback}」。新增 `tts-auto-fallback.test.ts` 4 條，TTS 相關後端 132 條通過；`provider-availability.test.ts` 有 4 條在 master 上同樣失敗（本機 `.env` 有系統 `GEMINI_API_KEY`，測試假設沒有任何金鑰），與本次無關；前端設定／i18n 69/69、前後端 tsc 通過。demo16 確認帳號 `105666534953208121774`（TTS 仍為 openai）的語音實際改走 OpenRouter 系統金鑰。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 08:45 自動重新載入 | feat/tts-auto-fallback → master／worktree/demo16 |
| 2026-11-12 | （使用者要求）檢查各步驟計費。以 demo16 帳號 `105666534953208121774` 當天兩份 2 頁簡報（`kRPQI383ie`、已刪的 `OIMIdp1tR3`）核對：LLM 走自己的 CGU Air 金鑰（gpt-6-luna），依設計不計；4 張圖走系統 OpenRouter `openai/gpt-image-2` low，按 OpenRouter 回報金額計約 $0.0065／張，正確；語音（第二份，OpenRouter `google/gemini-3.1-flash-tts-preview`，587 字、93 秒）以每百萬字 $15 計 $0.0088，但 Gemini TTS 按音訊輸出 token 計價（約 25 token／秒，$20／百萬），實際約 $0.047。額度記 $0.035，而系統 OpenRouter 金鑰當天實扣 $0.0728，吻合。修正：`estimateTtsCostUsd` 加入音訊長度，Gemini TTS（直連或經 OpenRouter）依模型的輸入＋音訊 token 計價（未知 Gemini 模型用最貴的 flash 費率），gpt-4o-mini-tts 依文字 token＋每分鐘約 $0.015，tts-1／-hd 與按字計價的 OpenRouter 模型照舊，audio.cpp 為 0；不知長度時以每秒 5 字估。`synthesizeAudio` 傳入實測長度。另發現試聽語音走系統金鑰時既不檢查也不計入額度，改為檢查並計費，額度用完回 429。前端價格參考表 Gemini／OpenRouter 語音由每千字 $0.0004（低估 200 倍）改為約 $0.08，並補上 OpenRouter／CGU Air／audio.cpp（原本 OpenRouter 會被當成 OpenAI 計價）。新增 `tts-quota-pricing.test.ts` 5 條，TTS／額度相關後端 135 條通過；前端 `costEstimate.test.ts` 原有「Gemini 比 OpenAI 便宜」的錯誤假設改正，19/19、前後端 tsc 通過。已記錄的 $0.035 未回溯調整。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 08:58 自動重新載入 | fix/tts-quota-pricing → master／worktree/demo16 |
| 2026-11-12 | （使用者回報）CGU Air 整個 gateway 回 503（實測 4 個模型皆是），提示詞大綱對話直接失敗停住。原因：LLM 只在金鑰／額度錯誤時切換，且只切到手動設定的次要供應商。修正：`callChatJSON`／`streamChatText` 改走供應商鏈（選定 → 次要 → openrouter／openai／gemini／cgu-air 中有金鑰者，自己的金鑰優先），5xx／429（SDK 重試後）、連線錯誤、逾時、模型不存在也換下一個，取消與格式錯誤不換；失敗的供應商冷卻 2 分鐘排到最後；全部失敗時列出每家原因。新增 `llm-auto-failover.test.ts` 3 條（含本機假伺服器 503 → OpenRouter 實際回答），既有 failover 13/13、後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`，後端 17:04 自動重新載入 | fix/llm-auto-failover → master／worktree/demo16 |
| 2026-11-12 | （使用者要求）LLM 自動替代改為：選定 → 次要 → 只用系統預設、受每週共用額度限制的 OpenRouter（`LLM_AUTO_FALLBACK_PROVIDER`），不再自動挑 openai／gemini／cgu-air；沒有 OpenRouter 金鑰就不替代。測試改寫，`llm-auto-failover.test.ts` 3/3、既有 failover 13/13、後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`；tsx watch 未偵測到變更，以結束主行程完整重啟（17:09:44 上線，重啟前確認無進行中的同步場次） | fix/llm-failover-system-openrouter → master／worktree/demo16 |
| 2026-11-12 | （使用者要求）核對二頁簡報 `BGwrwes5_N` 花費（記入約 $0.08）。LLM 5 次全走系統 OpenRouter `openai/gpt-5.6-luna`（CGU Air 503），實際約 $0.0043，額度因模型不在價格表以備用價計 $0.0319（約 7.4 倍）；圖片 2 張用 OpenRouter 回報值、語音 75.7 秒計 $0.0384，兩者正確；實際合計約 $0.054。修正：LLM 呼叫保留 OpenRouter `usage.cost`（一般與串流），額度有回報值就用回報值。另修冷卻期間成功的供應商未設為 run 固定供應商。新增 `llm-quota-reported-cost.test.ts` 2 條，額度／failover 相關 44 條、後端 tsc 通過。已記入的多收約 $0.028 未回溯。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`，後端 17:18 自動重新載入 | fix/llm-quota-reported-cost → master／worktree/demo16 |
| 2026-11-12 | （使用者回報）上傳 PDF `qaRqxrGaaF` 失敗（`OPENAI_API_KEY is not set`）。CGU Air 503 → 大綱自動改走系統 OpenRouter 成功，但圖片跟著 run 的 LLM 供應商走，OpenRouter 文字依舊規則用 OpenAI 產圖，而 OpenAI 無任何金鑰。修正：此情況下改用 OpenRouter 產圖（有 OpenAI 金鑰時維持原規則）。`image-client-provider.test.ts` 新增 1 條，相關測試通過（1 條既有失敗與本次無關），後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16`，以結束主行程重啟（17:29:18）。該簡報未代為重產 | fix/image-follow-openrouter-failover → master／worktree/demo16 |
| 2026-11-12 | （使用者回報）`XWa9U7auJD` 無語音頁的自訂動畫播到一半跳回第一點。原因：空白頁預先登記的 `pages/<uid>.m4a` 從未產生，API 仍給 `audio_url`；播放器對 404 每 0.83 秒重試，每次重載觸發 `timeupdate@0` 把播放時間拉回 0。修正：詳情 API 只在音檔存在時給 `audio_url`；語音不可用時忽略 `timeupdate`；無語音但有動畫的頁面播放按鈕不再停用。後端相關 30/30、前端 `pages/play` 200/200、前後端 tsc 通過；瀏覽器實測動畫連續播完不再跳回。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端 | fix/missing-audio-resets-animation、fix/play-button-animation-only-page → master／worktree/demo16 |
| 2026-11-13 | （使用者回報）`utnkoIhzum` TTS 選 cgu-air，CGU Air 回 `404 不支援 POST /v1/audio/speech`，全部頁面無語音，也沒改用 OpenRouter。原因：自動替補只在「沒有 key」時生效，執行期 failover 只切到有設定的次要 TTS。修正：新增 `ttsRuntimeFallbackProvider`，主要／次要失敗後依 openrouter → openai → gemini 找有 key 的 provider（自有 key 優先）並設為 sticky；錯誤訊息列出所有嘗試；log 的 attempts 改為實際次數。相關測試通過、tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` | fix/tts-runtime-auto-fallback → master／worktree/demo16 |
| 2026-11-13 | （使用者回報）學生沒切到 CGU Air（OpenAI 欄位填 CGU key／MCP 網址 → 401，或 OpenAI 429 no credits）時圖片生成失敗、整份簡報失敗，不會自動切換。修正：新增 `failOverImageTarget`，任何非取消的失敗都依序試次要 LLM 對應的圖片 provider、openrouter → openai → gemini 中有 key 的（自有 key 優先），並設為 sticky；批次、重新生成、互動編輯都改為一路試到成功；釘選圖片供應商也會替補。LLM 的 `shouldFailOverLlm` 改為任何 provider 錯誤都切換。相關測試與 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` | fix/image-auto-fallback → master／worktree/demo16 |
| 2026-11-13 | （使用者要求）PDF 頁數上限（`OPENAI_MAX_PAGES`=50）改為只限用系統額度的帳號；`POST /start` 開工前檢查頁數：系統額度超過回 400 `PAGE_LIMIT_EXCEEDED`（含頁數），用自己 key 超過回 409 `PAGE_COUNT_CONFIRMATION_REQUIRED`，對話框顯示「將產生 N 頁」確認框、確認後重送；pipeline 保留系統額度的後備檢查並改寫訊息；MCP `define_prompt` 加 `confirm_page_count`。後端新測試 4/4、前端相關 14/14、前後端 tsc 通過。以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端，後端 17:57 自動重新載入 | feat/page-cap-system-quota-only → master／worktree/demo16 |
| 2026-11-13 | （使用者要求）新增同步測驗課堂壓力模擬 `e2e/specs/quiz-classroom-stress.spec.ts`：45 位學生各自登入的瀏覽器同時作答，混合 idle、斷線、交卷時斷線、重整、關分頁重開、離開、沒代碼、晚到、雙分頁、老師結束時未交卷，結束後逐人核對伺服器紀錄。45 人實跑大多正確，找到 6 個問題（交卷後可在第二分頁重考、學生可自行取得重進許可、返回全螢幕後 0.9 秒內離開不計違規、交卷時斷線顯示已完成但未存、分享連結學生播放頁不輪詢故不會自動進測驗、重整鎖卷訊息誤導），皆已重現、未修。順帶還原本機 playwright 版本漂移，並修正前一工作測試檔造成前端 build 失敗（fix/page-confirm-test-types） | test/quiz-classroom-stress、fix/page-confirm-test-types → master／worktree/demo16 |
| 2026-11-14 | （使用者要求）同步測驗可靠性與防弊逐一修正（文件 docs/quiz-robustness-fixes.md）：重進許可限老師、一人一份作答、作答草稿存伺服器並於結束時自動提交、交卷佇列與離線提示、錄影上傳重試、作答鎖（上一頁手勢留在測驗頁且答案不失）、關掉下拉重整、鎖卷訊息分原因、全螢幕寬限內離開照計、分享連結學生播放頁輪詢、私人簡報分享連結學生可作答（新發現）、合併重複暫存；壓力模擬抓到的鎖卷畫面被覆蓋也已修。後端新測試 5/5＋相關 11 檔、前端相關測試與 tsc、e2e 4/4、45 人壓力模擬 0 個發現。各分支以 `--no-ff` merge 回 master、fast-forward `worktree/demo16` 並重建前端 | fix/quiz-server-authority、fix/quiz-offline-submit、feat/quiz-navigation-lock、fix/quiz-grace-and-play-polling、fix/quiz-share-token-requests、refactor/quiz-answer-storage、fix/quiz-lock-not-overridden → master／worktree/demo16 |
| 2026-11-14 | （使用者要求）設定 AWS Device Farm 實機測試：新增 `devicefarm/`（client-side Appium 經遠端操作工作階段控制 Android Chrome／iOS Safari，老師端在本機打 demo16 API；情境 nav-lock／pull-refresh／teacher-end，真實返回鍵、iOS 邊緣滑動、下拉手勢；專用測試帳號、簡報必刪、cleanup 停工作階段；最小權限 IAM policy 與 README）。本機行動版模擬對 demo16 17/17 通過、無遺留簡報。實機待使用者設定 AWS 憑證後執行。新發現：學生第一次登入時 API key 提示蓋住測驗頁（未修） | feat/devicefarm-real-device-tests → master |
| 2026-11-15 | （使用者要求）AWS Device Farm 實機測試實跑與修正：iOS 27 Safari 導覽（Appium `Page.navigate` 不支援）、iOS 上一頁校正（左緣右滑無效改按 Safari 返回鍵，避免假通過）、登入 cookie 改在 `/api/health` 寫（避免與 Google 登入跳轉搶時間）、新增平板、記錄全螢幕、中斷時停掉排隊中的工作階段。實機 Pixel 10、iPhone 18 Pro Max、iPad 2022、Pixel Tablet 全部情境通過；共 108.98 裝置分鐘。發現：Android 返回鍵會先退出全螢幕觸發離開倒數；iPhone／iPad 沒有進入全螢幕（未修） | fix/devicefarm-ios-safari-navigation → master |
| 2026-11-15 | （使用者回報 bug）老師開始測驗後離開超過 10 分鐘，非公開測驗從學生清單消失（切回、重整、重開、晚到的學生題目不見）：測驗進行中不看主控權租約；新增後端測試與瀏覽器 e2e `quiz-teacher-away.spec.ts`（真實 10 分鐘版通過） | fix/quiz-teacher-away-visibility → master |
| 2026-11-15 | （使用者要求）測驗新增「考試時間」設定（預設 120 分鐘）：開始測驗起算，時間到伺服器自動結束並提交草稿（老師不在也會結束），老師與學生畫面顯示結束時刻；後端與 e2e 測試 | feat/quiz-exam-duration → master |
| 2026-11-15 | （使用者要求）考場驗證碼：開考後老師右側顯示考試連結 QR code、每 2 分鐘更換的六位數驗證碼與現在時間（大字），學生輸入正確才能開始，伺服器端擋未驗證的草稿／交卷；測驗設定可關閉；後端、前端與 e2e 測試 | feat/quiz-access-code → master |
| 2026-11-15 | （使用者要求）測驗加「延長 30 分鐘」按鍵（考場畫面與學員名單旁）；修正考場畫面驗證碼停在舊碼不會換 | feat/quiz-exam-extend → master |
| 2026-11-15 | （順手修正）e2e 收尾只關 npx，tsx／node 後端變孤兒持續執行（累積 40 個約 10 GB）：後端改為獨立程序群組，收尾關整個群組；驗證跑完 e2e 後程序數不增加 | fix/e2e-backend-orphans → master |
| 2026-11-15 | （使用者要求）學生作答中離開測驗畫面時，老師學員名單該列換玫瑰紅底色並標「離開畫面中」，回來後恢復；單元測試與 e2e | feat/quiz-away-highlight → master／worktree/demo16 |
| 2026-11-15 | （使用者回報）學生明明回來了老師端仍顯示「尚未返回」：離開紀錄回報失敗重送並併入一般進度回報；監考事件改用 ref 不因重繪清掉離開狀態；e2e 重現並驗證 | fix/quiz-leave-return-lost → master／worktree/demo16 |
| 2026-11-15 | （使用者要求）測驗學員全螢幕一屏顯示 50 人、名字完整顯示、進度條縮小；e2e 以 1280×720 與 1920×1080 驗證 | feat/quiz-students-fullscreen-dense → master／worktree/demo16 |
| 2026-11-15 | （使用者回報）離開後重新載入被鎖、允許重進回來後老師端仍顯示「尚未返回」：進度回報帶作答頁打開時刻，伺服器補上舊頁面留下的未返回離開；新增 e2e 情境 | fix/quiz-leave-closed-on-reload → master／worktree/demo16 |
| 2026-11-15 | （使用者要求）以 Chrome 模擬 60 人同時上線考 demo16 進行中的測驗：兩輪皆 60/60 交卷、無重複；發現完成畫面後關頁會遺失錄影、前端主程式未壓縮致開頁慢 | test/live-quiz-load → master |
| 2026-11-15 | （使用者回報）60 人同時作答時交卷少題、老師名單顯示作答中：交卷快照同步寫入、進度回報依序送出、伺服器以正式作答為準；e2e 重現並驗證，demo16 重跑 60 人 0 不一致 | fix/quiz-attempt-stale-snapshot → master／worktree/demo16 |
| 2026-11-15 | （部署時發現）老師離開後伺服器重啟會結束進行中的測驗：還原場次時保留進行中的測驗；後端測試 | fix/quiz-survives-restart-with-expired-master → master／worktree/demo16 |
| 2026-11-15 | （壓測工具）loadtest-teacher 建立測試測驗並開考／清除的腳本 | test/live-quiz-setup → master |
| 2026-11-15 | （使用者要求）錄影與拍照上傳顯示進度並提示請勿關閉頁面，上傳中關頁會確認；e2e 驗證 | fix/quiz-upload-progress → master／worktree/demo16 |
| 2026-11-15 | （使用者要求）Device Farm 拍照上傳情境：Android 實機通過（照片全黑為機房環境），iPhone 腳本問題已修待重跑 | test/devicefarm-essay-photo → master |
| 2026-11-15 | （60 人重跑發現）XHR 上傳沒帶分享 token，分享連結學生錄影／拍照上傳 403：修正並重跑 60 人全部正常交卷、錄影 60/60 | fix/xhr-upload-share-token → master／worktree/demo16 |
| 2026-11-16 | （使用者需求）從試卷 PDF 新增測驗：新增 `POST /quizzes/import-pdf`，每頁文字層＋頁面圖片交給 LLM 依原卷分題、判斷單選／多選／問答（參考全卷作答說明、拆小題、保留選項順序、無答案卷時標記 AI 判斷），前端「從 PDF 匯入題目」＋配分選單（依原卷配分（預設，不更改）／換算成 100 分／平均分配），題目附加到編輯器。每題都有分數時滿分＝加總、可超過 100（作答分數、成績單、總分顯示同步）。後端 66／前端 211 項相關測試、前後端 tsc 通過；demo16 以使用者的 2026 期中考 PDF 實測匯入 20 題、配分 115 照原卷 | feat/quiz-import-from-pdf → master／worktree/demo16 |
| 2026-11-16 | （使用者回報）試卷 PDF 匯入時問答題的 (a)(b) 小題被拆成多題。修正：小題整題保留成一題、配分加總、參考答案分小題。連帶修正漏標配分（期中考第 10 題）：AI 沿用同類題配分，前端列出仍沒配分的題號。相關測試、tsc 通過；demo16 實測 16 題、合計 115、可存檔 | fix/quiz-pdf-keep-subquestions → master／worktree/demo16 |
| 2026-11-16 | （使用者需求）拍照批改紙本答卷：老師在問答題閱卷面板用手機拍答卷，AI 一次找姓名學號、讀卷上選擇題答案、逐題評問答題；老師確認／更正後才存——依學號併入線上作答（選擇題不動）或建立紙本作答（`paper-<quizId>` 場次），重拍覆寫。新增 `student_name` 欄位顯示手寫姓名。後端 65、前端 86 項相關測試與 tsc 通過；demo16 以模擬答卷實測辨識與評分正確，未存檔 | feat/paper-answer-sheet-grading → master／worktree/demo16 |
| 2026-11-16 | （使用者需求）紙本答卷手機拍、電腦訂正：待確認答卷改存 `quiz_paper_sheets`，所有裝置每 5 秒同步顯示，可看照片、改學號姓名與各題分數（改過的存成老師分數）再存檔，放棄要按兩次；兩台同時存檔只算一次。問答題閱卷面板改成依學號分組的成績列表（學號、姓名、總分），點開看每一次作答明細（新增 `student-results`）。相關測試與 tsc 通過；demo16 兩分頁實測同步、改分、放棄、分組列表正常，未動使用者記錄 | feat/paper-sheets-shared-review → master／worktree/demo16 |
| 2026-11-16 | （使用者需求）學生成績點開學號後逐題顯示：選擇題的作答／正解／得分、問答題的分數評語與改分，紙本答卷照片在作答上方顯示一次。`student-results` 多回 answers 與 question_scores。相關測試與 tsc 通過；demo16 實測正常。發現紙本答卷沒寫選擇題時空白多選題仍拿部分分數，待使用者決定 | feat/student-results-per-question → master／worktree/demo16 |
| 2026-11-16 | （使用者需求）選擇題與問答題分別計分，照片中沒有選擇題則不計分：成績單／學生成績／紙本存檔一致——選擇題完全沒作答為「未作答」（null），不再讓空白多選題逐選項拿分；CSV 加兩個小計欄，列表並列「選擇題 x / 50　問答題 y / 65」。既有 3 筆紙本作答的 21.75 分清為未作答。相關測試與 tsc 通過；demo16 實測正確 | fix/separate-choice-essay-scores → master／worktree/demo16 |
| 2026-11-16 | （使用者回報）問答題「修正評分標準」只有重新閱卷才會存。新增只儲存的 API 與「儲存評分標準」按鈕（顯示尚未儲存／已儲存），關閉面板時未存的也會存；之後拍照批改與學生上傳都沿用。測試與 tsc 通過；demo16 實測儲存後重新整理仍在，測完已還原 | fix/save-grading-instruction → master／worktree/demo16 |
| 2026-11-16 | （使用者需求）修改學號和姓名：學生成績每列加「修改」，更正後套用到這位學生每份作答與問答題（新增 `PATCH /students`）；紙本作答的 key 跟著換，新學號已有紙本作答時擋下；有帳號者只能改學號。測試與 tsc 通過；demo16 實測表單正常，未改使用者資料 | feat/edit-student-id-name → master／worktree/demo16 |
| 2026-11-29 | （使用者回報）投影片管理「刪除」只刪目前頁：改為刪除所有 Ctrl/Shift 選取的頁面，確認框列出每頁頁碼與逐字稿開頭，由後往前刪、不能刪光、部分失敗會回報。tsc 通過 | feat/delete-selected-slides → master／worktree/demo16 |
| 2026-12-01 | （使用者需求）「從大綱新增多頁投影片」送給 LLM 的上下文改為目前頁＋前後各三頁，標明哪一頁是「這一頁」與插入位置，改為逐頁截斷（原本整段截斷會先丟掉插入點之後的頁）。tsc＋相關測試 28/28 | feat/add-pages-neighbor-context → master／worktree/demo16 |
| 2026-12-13 | （使用者需求）AI 導師面板新增「根據對話新增頁面」：把導師對話＋輸入的需求帶入「從大綱新增多頁投影片」對話框並自動送出給大綱 AI，之後可追問、改大綱、生成。tsc＋相關測試 167/167 | feat/tutor-add-pages → master／worktree/demo16 |
| 2026-12-13 | （使用者需求）新增多頁可勾「只新增頁面與圖片」跳過逐字稿與語音；投影片管理新增「產生逐字稿與語音（N 頁）」一次為所有沒有逐字稿的頁產生；MCP 同步支援 `images_only`。tsc＋後端 30/30＋前端 206/206 | feat/add-pages-images-only → master／worktree/demo16 |
| 2026-12-13 | （使用者回報）`IKXBCnJ4pf` AI 產生 React 頁面失敗：OpenRouter gpt-5.5 兩次都用滿 4000 token 被截斷、沒寫到 `window.SlideComponent`。上限改 16000、要求精簡、截斷時改請精簡重寫並回報明確訊息。新增 3 條測試 | fix/react-slide-truncated-output → master／worktree/demo16 |
| 2026-12-13 | （使用者需求）更換底圖改為貼上面板：Ctrl+V／右鍵貼上／拖放／「從剪貼簿貼上」，預覽後確認才套用，檔案選擇器僅作備援；剪貼簿取圖抽成共用 `lib/clipboardImage.ts`。tsc＋新增 4 條測試 | feat/replace-base-paste → master／worktree/demo16 |
| 2026-12-13 | （使用者需求）新增多頁的大綱不一定要 `-` 條列：每頁標題＋至少 2 行內容即可（句子、編號、markdown 標題皆可），舊格式相容。後端 tsc＋outline 11/11＋add-pages 33/33 | feat/outline-relaxed-bullets → master／worktree/demo16 |
| 2026-12-13 | （使用者回報）含 `\[ … \]` 數學式的例題大綱被拆成 11 頁：數學式收成一行並跟著所在頁、延續段落不再自成一頁、明確標記時空行不分頁；確認大綱時先顯示將新增的頁數與標題（新 dry-run 端點）。tsc＋相關 31/31 | fix/outline-math-blocks → master／worktree/demo16 |
| 2026-12-13 | （使用者需求）大綱只要有 `Slide:`／`Slide N:` 就只依它分頁（之間的空行、標題、數學式都屬同頁，1 行內容即可），沒有才用原規則。tsc＋相關 31/31 | feat/outline-slide-marker-only → master／worktree/demo16 |
| 2026-12-15 | （使用者回報）平板往下滑跑出網址列（退出全螢幕）被當成離開測驗：觸控裝置退出全螢幕但仍在作答頁、可見且沒失焦時不算離開，只提示點畫面回到全螢幕；真的切走照算，桌機不變。點畫面回全螢幕改聽 `pointerup`。tsc＋監考相關 23/23 | fix/proctor-tablet-fullscreen-swipe → master／worktree/demo16 |
| 2026-12-15 | （使用者需求）測驗全螢幕防退出：桌機以 Keyboard Lock 鎖 Esc（長按才退出）；manifest `display_override` 讓主畫面 App 全螢幕無網址列；規則頁記下測驗路徑，App 顯示「回到測驗」，平板在瀏覽器作答時提示加入主畫面。tsc＋監考相關 31/31 | feat/proctor-keyboard-lock-pwa-fullscreen → master／worktree/demo16 |
| 2026-12-15 | （使用者需求）iPad 作答改善：監考改用全螢幕相容層（webkit 前綴），舊版 iPadOS 也能全螢幕；iOS 測驗頁暫時拿掉 manifest，「加入主畫面」直接記下測驗網址、從圖示開啟就進測驗；iOS 專用提示。tsc＋監考相關 36/36 | feat/proctor-ipad-fullscreen-homescreen → master／worktree/demo16 |
| 2026-12-15 | （使用者要求）Device Farm iPad 實測：新增 `ipad-fullscreen` 情境並修正 iOS 導覽競態（`gotoSite` 只比網域）。iPad 2022 6/6 通過：測驗頁拿掉 manifest、真的觸控後進入全螢幕（之前沒進入是合成 click 造成）、往下滑不算離開。加入主畫面因無可用 iPad 未測完 | test/devicefarm-ipad-fullscreen → master |
| 2026-12-16 | （使用者需求）課後報告「最容易答錯的題目」每題加「複製」，複製完整題目、選項、答案與解析；修正複製摘要失敗仍顯示成功。tsc＋相關 37/37 | feat/report-copy-hardest-question → master／worktree/demo16 |
| 2026-12-20 | （使用者需求）新增 VoAI TTS 供應商：`POST /TTS/Speech`、講者「名字:風格」、長文分段、529 重試、設定頁即時講者選單；可當主要／備援。tsc＋voai 8/8＋前端相關 224/224；未以真金鑰實測 | feat/voai-tts → master／worktree/demo16 |
| 2026-12-20 | （使用者告知）VoAI 計價改為每點最高 NT$0.01（1 字 1 點）：後端配額與前端估算由 $15 改為每百萬字 $312.5（NT$10,000，以 NT$32/USD 換算、取上限避免低估）。voai 8/8＋costEstimate 16/16 | fix/voai-tts-price → master／worktree/demo16 |
| 2026-12-20 | （使用者需求）VoAI 的 `[[ 語氣 ]]` 以 style 與速度模擬：經 GetSpeaker（快取 10 分鐘）找講者實有的 style，語氣直接寫出 style 名稱優先、否則查同義詞表（開心／悲傷／生氣／驚訝／緊張／溫柔／沉穩／輕鬆）；輕快語氣 ×1.1、緩慢嚴肅 ×0.9；清單讀不到時只調速度、不影響合成。voai 10/10、前後端 tsc | feat/voai-tone-style → master／worktree/demo16 |
| 2026-12-20 | （使用者回報）VoAI 試聽不能用：中文聲音名（佑希）放進 `x-preview-voice` header 觸發 ERR_INVALID_CHAR，合成成功卻一律回 500；header 改 URI 編碼（ASCII 名稱不變）。新增以假 VoAI 跑試聽路由的測試（修正前重現 500）；tts-preview 另 2 條為 master 既有失敗 | fix/voai-preview-header → master／worktree/demo16 |
| 2026-12-20 | （使用者需求）設定按儲存後不再跳回首頁，改顯示「設定已儲存」確認視窗（確定／Esc／點背景關閉），文字由「AI 設定已儲存」改為「設定已儲存」。tsc＋vite build＋相關 30/30 | feat/settings-save-dialog → master／worktree/demo16 |
| 2026-12-21 | （使用者回報）JSON 匯入題目 5 題只剩 1 題：匯入器把「沒有選項」的題目當壞題目靜靜丟掉，問答題（essay）因此全部消失；改為 type=essay 或無選項者匯入成問答題，並保留 reference_answer、page_number（匯出再匯入可完整還原）。純前端；quizImport 6/6、tsc | fix/quiz-json-import-essay → master／worktree/demo16 |
| 2026-12-21 | （使用者需求）試卷 PDF 學生版分區：選擇題集中一區、問答題一區只給題目（拿掉作答框），並加「請將問答題答案寫在答案卷上。」；題號沿用測驗原題號（拍照批改靠它對題）。教師版依使用者要求維持原狀（已比對 HTML 內容與原版相同）。quiz-paper-pdf 6/6、tsc | feat/quiz-paper-sections → master／worktree/demo16 |
| 2026-12-21 | （使用者回報）試卷 PDF 的 `\ne` 顯示成方框：內嵌 KaTeX 字型的正規式要求 `src` 後接 `;`，但壓縮 CSS 的最後一個宣告後直接是 `}`，比對吃進下一個 @font-face 而把規則黏在一起，所有 KaTeX 字型失效（數學退回系統字型、U+E020 斜線變方框）。改為停在 `;` 或 `}`；pdffonts 確認已嵌入 KaTeX_Main／KaTeX_Math，轉圖確認 ≠ 正確。投影片元素畫面同受惠。quiz-paper-pdf 7/7（新測試修正前失敗）、page-elements 20/20、tsc | fix/katex-inline-fonts → master／worktree/demo16 |
| 2026-11-29 | （使用者要求）完成與遠端 master 的合併（本地 7 個 ChatGPT 方案登入相關 commit ↔ 遠端 223 個），解 5 個檔案的衝突：`openai.ts` 保留 ChatGPT codex/OAuth import 並採用遠端的圖片 sticky 與額度計費函式；`providerAvailability.ts` TTS 可用性沿用遠端的自動替代供應商並帶入 accountId；前端 `LlmProvider` 加上 `chatgpt`、`ImageProvider` 加上 `openrouter` 與 `CguAirImageFallback`；設定頁同時引入 `ChatGptLoginField` 與 `CguAirModelField`；TODO 兩邊章節與工作記錄依日期併入 | master（merge commit） |
| 2026-12-02 | （使用者要求）課後輔導測試開始前可自行勾選「包含多選題」：session 新增 `allow_multi`，勾選時出題提示詞改用 `correct_indices` 並混入約三分之一的多選題；題目另存完整正解／作答集合（`correct_indices_json`／`answered_indices_json`），`correct_index`／`answered_index` 仍填第一個以相容既有統計。判分以集合完全相同為準；單選題送多個答案回 400；未勾選時模型多給的正解只留一個。前端加勾選框、多選題標籤與可勾多個選項、逐選項標示對錯；使用記錄列出所有選擇與正解。驗證：前後端 tsc＋vite build、後端課後輔導測試 73/73、前端相關 28/28＋i18n 43/43 | feat/tutor-quiz-multi-select（已 merge 回 master） |
| 2026-12-02 | （使用者要求）課後輔導多選題比例由約三分之一提高到約一半：改由後端逐題以 50% 抽籤決定單選／多選（`pickQuestionType`），並在出題訊息指定本題題型，因為每題獨立呼叫、模型無法自行掌握整輪比例；勾選框說明同步更新。驗證：前後端 tsc、課後輔導後端測試 67/67 | feat/tutor-quiz-multi-half（已 merge 回 master） |
| 2026-12-17 | （使用者要求）先實測 ChatGPT Plus 登入能透過 Codex 端點的 `image_generation` 工具產圖（可行，每張約 20–30 秒），再把它加成圖片供應商 `chatgpt`：新增 `chatgptImage.ts` 轉接層（強制呼叫一次工具、提示詞原封不動），並從 `chatgptCodex.ts` 抽出請求與錯誤處理共用；設定頁加上選項，選了就顯示登入欄位。實測抓到兩個問題並修正：工具自帶的遮罩會讓遮罩外變透明，改用 `MASK_HINT`；修圖結果有透明帶，存成 JPEG 會出現黑邊，改為鋪回原圖或白色。後端新測 7 條，相關 52/52；前端相關 37/37；tsc 通過。尚未合併 | feat/chatgpt-image-provider |
| 2026-12-17 | （使用者要求）把 `feat/chatgpt-image-provider` 以 `--no-ff` 合併回 master，沒有衝突。合併前確認沒有進行中的重生工作或處理中的簡報；合併後強制重載後端與重建前端：後端在 13:16:10 重啟並正常回應，前端 dist 已含新選項。master 上 tsc 通過，相關測試 52/52 | feat/chatgpt-image-provider → master |
| 2026-12-17 | （使用者回報）YouTube 字幕無法下載：三層全部失敗。yt-dlp 因為這台機器沒有 Python 3.10 以上而從未執行，`youtube-caption-extractor` 1.9.1 的 player API 回 400，下載音訊再轉文字也要靠 yt-dlp。已把套件升級到 1.10.3，並加上語言檢查：要求的語言沒有字幕時它會退回第一條字幕軌，這支英文影片要求 zh-TW 時拿回阿拉伯文。另外用 conda 建了 Python 3.12，以新的 `YT_DLP_PYTHON` 指定給 yt-dlp。實測拿到英文 725 行；yt-dlp 抓字幕仍被 YouTube 回 429（需要 curl_cffi 模擬瀏覽器，安裝被權限分類器拒絕，等使用者決定）。新測 2 條，YouTube 相關 7/7。尚未合併 | fix/youtube-captions |
| 2026-12-17 | （使用者要求）把 `fix/youtube-captions` 以 `--no-ff` 合併回 master，沒有衝突。合併時 `hY1PKFQFvh` 的重新產生圖片還在跑，所以在暫時的 worktree 裡合併：主目錄從分支切到 master 時只有 TODO.md 不同，不會動到 `backend/src`、不會觸發重載。服務在 13:22 重載後跑的就是這個分支的程式碼（也已讀到 `YT_DLP_PYTHON`），所以不必再重載 | fix/youtube-captions → master |
| 2026-12-19 | （使用者回報＋追加要求）React 頁的程式在全螢幕收不到點擊與按鍵：全螢幕沒傳 `interactive`，iframe 一直不收滑鼠，按鍵也沒有路徑進 sandbox。新增 `reactSlideWantsInput()` 讓有事件處理的頁面拿到滑鼠；按鍵沿用 custom-script 的宣告協定（`MS_CAPTURE_KEYS`／`MS_RELEASE_KEYS`），焦點在投影片時未處理的 keydown 送回播放器。MCP `set_page_react_slide` 說明互動頁寫法並附範例（測試保證能編譯）。tsc 通過、前端相關 98/98、後端新測 3 條＋`mcp-react-slide` 14/14、Playwright 驗證 sandbox 行為；尚未在完整 app 全螢幕實測。尚未合併 | fix/react-slide-fullscreen-input |
| 2026-12-19 | （使用者要求）把 `fix/react-slide-fullscreen-input` 以 `--no-ff` 合併回 master，沒有衝突。在暫時的 worktree 裡合併：主目錄原本就在這個分支，後端與前端 dist 跑的已是同一份程式碼，切回 master 時只有 TODO.md 不同，不會觸發後端重載 | fix/react-slide-fullscreen-input → master |
| 2026-12-23 | （使用者回報）電腦上按「拍答卷」找不到攝影機：按鈕是 `<input capture>`，電腦版瀏覽器會忽略 `capture`、只開選檔視窗。電腦改在頁面內用 getUserMedia 預覽並拍照（可選攝影機並記住、可連續拍多面、出錯有說明），另留「選擇圖片檔」；手機維持開原生相機。tsc 與新增的 5 項測試通過；用獨立測試頁在 Chrome 以實際攝影機驗證拍照與送出（送出回應為模擬）。已以 `--no-ff` 合併，build watcher 自動重建前端，線上已是新版；登入後的正式頁面尚未實測 | feat/paper-sheet-webcam → master |
| 2026-12-24 | （使用者要求）問答題批改先顯示完整答案，再逐項說明得分與扣分的點：模型分欄回傳，後端組成 Markdown 存進原評語欄位，線上上傳、重新閱卷、紙本答卷共用；前端改用 `MarkdownMath` 顯示。tsc 通過、後端相關測試 49/49；未實際呼叫 LLM、未做瀏覽器實測。尚未合併 | feat/essay-grading-full-answer |
| 2026-12-24 | （使用者要求）把 `feat/essay-grading-full-answer` 以 `--no-ff` 合併回 master，沒有衝突。合併前確認沒有進行中的重生工作、處理中的簡報或測驗；合併後後端已重啟、前端 dist 已含新版。master 上 tsc 通過、相關測試 49/49 | feat/essay-grading-full-answer → master |
| 2026-12-24 | （使用者更正）問答題評語的「完整答案」指的是學生寫的答案，不是 AI 的正確解答：改為「學生的答案」，逐字抄錄、不訂正不翻譯，未作答就不顯示；正確內容寫在「扣分的點」。（使用者要求）公式正確顯示：手寫式子改寫成意思相同的 LaTeX、還原模型漏跳脫的反斜線、條列裡的獨立公式改成行內。tsc 與相關測試 16/16 通過；用合成答卷實測提示詞（Claude Opus 5.6，非正式站設定的模型），並以 `MarkdownMath` 在 Chrome 確認公式顯示。既有評語要重新閱卷才會更新。已隨 feat/paper-sheet-choice-scores 合併 | fix/essay-feedback-student-answer → master |
| 2026-12-24 | （使用者要求）紙本答卷的選擇題一併評分：待確認答卷逐題顯示對錯、得分與正解，可訂正 AI 讀錯的選項並即時重算，加上選擇題合計與總分；由程式依標準答案計分（標準答案不給 AI），規則與存檔後的成績相同。學號已有線上作答時仍以線上選擇題為準、不計入總分。公式旁多餘的捲軸一併修掉。前後端 tsc 通過、後端相關測試 16/16、新增前端測試 3 項；Chrome 以虛構資料實測計分、訂正、存檔與手機寬度。（使用者要求）已以 `--no-ff` 合併回 master（包含 fix/essay-feedback-student-answer），合併前確認沒有進行中的測驗、待確認答卷或 AI 呼叫；後端已重啟、前端 dist 已是新版，master 上 tsc 與相關測試 16/16 通過。尚未以真實考卷與正式站模型實測 | feat/paper-sheet-choice-scores → master |
| 2026-12-24 | （使用者要求）問答題逐項修正與批改影像：每個得分／扣分項目可單獨修正分數與說明，留下修正前後、理由、圈選影像、人與時間，可撤銷；同一份試卷之後的拍照批改、學生上傳與重新閱卷都帶入修正，已修正的作答不被重新閱卷覆蓋。批改影像為單一 HTML 檔（照片、公式字型、程式內嵌），每項一張影像加評分原因。新增資料表 `quiz_grading_corrections` 與欄位 `quiz_essay_answers.breakdown_json`。前後端 tsc 通過、後端相關測試 28/28、前端新增 2 項；Chrome 以虛構答卷實測全流程，現有 20 筆評語都能拆回逐項；未以正式站的模型測試。尚未合併 | feat/essay-grading-corrections |
| 2026-12-24 | （使用者要求）把 `feat/essay-grading-corrections` 以 `--no-ff` 合併回 master，沒有衝突。合併前確認沒有待確認答卷或處理中的簡報；合併後後端已重啟、資料表與欄位已建立、前端 dist 已含新版。master 上前後端 tsc 通過，相關測試後端 28/28、前端 20/20 | feat/essay-grading-corrections → master |
| 2026-12-25 | （使用者回報）測驗歷史紀錄只有選擇題：把問答題成績併進同一筆作答，顯示兩部分分數與總分、平均改用總分，展開可看問答題照片與評語；只有老師看得到。tsc、相關測試（後端 58、前端 144）與新增 e2e 通過。尚未合併 | feat/quiz-history-essays |
| 2026-12-25 | （使用者要求）學生也能在測驗歷史紀錄看到自己的問答題分數、評語與照片；評語含完整答案，所以測驗已公開且沒有正在進行時才給。tsc、相關測試與 e2e 通過。尚未合併 | feat/quiz-history-essays |
| 2026-12-25 | （使用者要求）把 `feat/quiz-history-essays` 以 `--no-ff` 合併回 master，沒有衝突。合併前確認沒有進行中的重生工作、處理中的簡報或測驗；合併後後端已重啟、前端 dist 已含新版。master 上 tsc 通過，相關測試後端 58/58、前端 144/144 | feat/quiz-history-essays → master |
| 2026-12-25 | （使用者要求）完成本地 master 與遠端 origin/master 的合併（遠端：ChatGPT 方案登入、問答題批改更正、紙本答卷選擇題計分、測驗歷程問答題等）；5 檔衝突皆為兩邊各自新增（本地 VoAI ↔ 遠端 ChatGPT 登入），全部保留，`shared.ts` 供應商列表合併為 LLM 含 chatgpt、TTS 含 voai | master（merge origin/master） |
