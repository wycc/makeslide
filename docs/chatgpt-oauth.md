# ChatGPT 方案登入（LLM／圖片供應商 `chatgpt`）

讓帳號用自己的 ChatGPT 方案（Plus／Pro…）做文字生成，不需要 API key。做法參考 OpenCode
（`packages/core/src/plugin/provider/openai.ts` 的「Codex device code」方式）。

## 登入：裝置碼

| 步驟 | 端點 |
|---|---|
| 取得代碼 | `POST https://auth.openai.com/api/accounts/deviceauth/usercode`，`{ client_id }` |
| 使用者授權 | 在任何裝置打開 `https://auth.openai.com/codex/device` 輸入代碼 |
| 輪詢 | `POST …/api/accounts/deviceauth/token`，`{ device_auth_id, user_code }`；尚未授權時回 403 `deviceauth_authorization_pending` |
| 換權杖 | `POST https://auth.openai.com/oauth/token`（`authorization_code`，`redirect_uri = https://auth.openai.com/deviceauth/callback`，`code_verifier` 由上一步提供） |
| 續期 | 同一端點 `refresh_token`；refresh token 會輪替，並行請求共用一次續期 |

`client_id` 是 Codex CLI 的公開 OAuth client（`app_EMoamEEZ73f0CkXaXp7hrann`）。

**為什麼不用瀏覽器轉址**：這個 client 只接受 loopback（`localhost:1455`）的 redirect URI，而 makeslide
通常是遠端連線，使用者電腦上的 localhost 不是伺服器。OpenCode 較新的「token sharing」方式
（`chatgpt.ts`，動態註冊 client、`api.openai.com/v1`）也只能用 loopback 回呼，因此同樣不適用。

權杖存在 `accounts/<帳號>/chatgpt-oauth.json`（0600），不寫進 `settings.env`，因此設定頁的讀寫永遠不會
帶出權杖。

## 請求：Chat Completions → Codex Responses

ChatGPT 登入只能呼叫 `https://chatgpt.com/backend-api/codex/responses`：只有 Responses API、必須串流、
`store: false`，而且不接受輸出 token 上限。程式裡所有 LLM 呼叫都是 `client.chat.completions.create`，
所以 `chatgpt` 供應商的 OpenAI SDK client 換上一個自訂 `fetch`（`backend/src/services/chatgptCodex.ts`）：

- 請求：system → `instructions`、圖片 → `input_image`、工具呼叫往返 → `function_call`／
  `function_call_output`、JSON 模式 → `text.format`；`max_tokens`、`temperature` 丟掉。
- 回應：讀 SSE，非串流呼叫組成 `ChatCompletion`，串流呼叫轉成 `chat.completion.chunk`。
- 標頭：`Authorization: Bearer <access token>`、`chatgpt-account-id`、`originator`。
- 請求超過約 900 KB（頁面圖片）就壓縮：Node 有 `zstdCompressSync`（≥ 22.15）用 zstd，否則 gzip。
- 401 會強制續期一次再重送；方案額度用完（429 `usage_limit_reached`）標成 `insufficient_quota`
  並帶 `x-should-retry: false`，讓產生流程切到次要供應商，而不是重試。

## 圖片供應商 `chatgpt`（2026-12-17）

同一個登入也可以在「設定 → AI 設定 → 圖片供應商」選「ChatGPT（方案登入）」來產生與修改投影片圖片
（[chatgptImage.ts](../backend/src/services/chatgptImage.ts)）。ChatGPT 登入不能用 Images API，
但 Codex 端點會執行內建的 `image_generation` 工具（Codex 自己的 imagegen 技能用的就是它）：

- 一張圖＝一次 Responses 請求。模型是帳號的 ChatGPT LLM 模型（`CHATGPT_LLM_MODEL`），用
  `tool_choice: { type: 'image_generation' }` 強制呼叫一次工具。instructions 要求把提示詞原封不動交給工具，
  因為投影片的提示詞是逐字調過的。結果是 `image_generation_call` 的 base64 `result`。
- 尺寸對到工具接受的 `1024x1024`／`1536x1024`／`1024x1536` 中比例最接近的一個，`quality` 照傳。
  實際輸出的尺寸不一定照要求（`1536x1024` 曾回 1672x941），呼叫端本來就會縮放。
- 修圖時，參考圖用 `input_image` 送出。遮罩**不**走工具的 `input_image_mask`：實測遮罩修圖時，
  遮罩外的區域回來是透明的，存成 JPEG 後會變黑。所以改成跟 Gemini／OpenRouter 一樣，把遮罩當成多一張圖片，
  再加上 `MASK_HINT` 提示。
- 要求 `background: 'opaque'`；萬一回傳的圖還有透明區域（實測修圖時上下各有 64 px 透明帶），
  修圖時鋪回原圖、產圖時鋪白色，避免存成 JPEG 後出現黑邊。
- 用的是帳號自己的訂閱，不計入共用每週額度。沒登入時一開始就丟 `ApiKeyMissingError`。
  方案額度用完（429）跟其他失敗一樣，由圖片 failover 切到下一個有 key 的供應商。
- 只能明確選擇：圖片供應商設為「跟著 LLM」時，即使 LLM 是 ChatGPT，圖片也照舊走原本的供應商。
- 實測（Plus）：每張約 20–30 秒。

## 範圍

語音合成、語音轉文字、embeddings 沒有對應的 Codex API，仍走各自的供應商
（`resolveTranscriptionProvider` 對 `chatgpt` 會退回 OpenAI）。圖片只有明確選擇圖片供應商 `chatgpt`
時才會走 ChatGPT，見上一節。
