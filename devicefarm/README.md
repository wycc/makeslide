# AWS Device Farm 實機測試

用 AWS Device Farm 的**真實手機**跑測驗相關的情境，補上 e2e（桌機 Chromium）測不到的部份：
系統層的上一頁手勢、下拉重新整理、行動版 Chrome／Safari 的實際行為。

## 架構

```
本機（這個資料夾）                                AWS Device Farm（us-west-2）
┌──────────────────────────────┐   Appium（HTTPS）  ┌──────────────────────────┐
│ cli.ts                       │ ─────────────────▶ │ 遠端操作工作階段          │
│  ├ 老師端：直接打 API         │                   │  Android Chrome／iOS Safari│
│  │  （建立測驗、開始／結束）   │                   └─────────────┬────────────┘
│  └ 學生端：WebdriverIO 控制手機│                                 │ 公開網址
└──────────────┬───────────────┘                                 ▼
               └──────────────── API ─────────────────▶  demo16（MAKESLIDE_PUBLIC_URL）
```

- 採用 Device Farm 的「client-side Appium」：開一個遠端操作工作階段（remote access session），
  拿到 `endpoints.remoteDriverEndpoint`，本機的 WebdriverIO 直接連過去。不用打包上傳測試，老師端的
  操作留在本機，除錯也可以同時在 Device Farm 主控台看手機畫面。
- 手機在 AWS 機房，只能連**公開網址**。預設目標是 demo16 的 `MAKESLIDE_PUBLIC_URL`。
- 身分：專用測試帳號 `devicefarm-teacher`／`devicefarm-student-*`，用目標站台的 `AUTH_SESSION_SECRET`
  在本機簽 session cookie（格式同 `e2e/harness/session.ts`）。**金鑰不寫進 repo、不上傳 AWS**；
  手機上只會拿到測試學生的 cookie。每個情境建立的簡報結束時一定刪除。

## 一次性設定

1. **IAM 使用者**：在 AWS 主控台建立一個只給這件事用的 IAM 使用者，附上 [iam-policy.json](iam-policy.json)
   （只有 Device Farm 遠端操作需要的權限），建立 access key。
2. **本機設定 profile**（AWS CLI 已裝在 `~/.local/bin/aws`）：
   ```bash
   aws configure --profile makeslide-devicefarm   # region 填 us-west-2
   ```
3. **安裝與建立專案**：
   ```bash
   cd devicefarm
   npm install
   npm run setup        # 建立（或找到）Device Farm 專案 makeslide-real-device，ARN 存在 .state.json
   npm run devices      # 看目前有哪些可遠端操作的手機
   ```

需要 Node 20 以上（`PATH=/home/cluster/.nvm/versions/node/v22.12.0/bin:$PATH`）。

## 跑

```bash
npm run test:local                                    # 本機 Chrome 行動版模擬，不花錢，先確認腳本與目標站台正常
npm run test:device                                   # Android + iOS 各取最新系統的一支
npm run test:device -- --devices android              # 只跑 Android
npm run test:device -- --devices android-tablet,ios-tablet   # 平板（Pixel Tablet、iPad）
npm run test:device -- --devices arn:aws:devicefarm:… # 指定某支手機（ARN 從 npm run devices 取得）
npm run test:device -- --scenarios nav-lock,pull-refresh
npm run cleanup                                       # 停掉所有還在跑的工作階段＋刪掉遺留的測試簡報
```

可用環境變數：`AWS_PROFILE`（預設 `makeslide-devicefarm`）、`DF_TARGET_URL`、`DF_SESSION_SECRET`、
`DF_TARGET_ENV_FILE`（預設 demo16 的 `.env`）、`DF_PROJECT_ARN`、`DF_HEADED=1`（本機模式顯示瀏覽器）。

## 情境

| 名稱 | 檢查 | 對應 |
|---|---|---|
| `nav-lock` | 系統上一頁（Android 返回鍵、iOS 左緣右滑）、連按三次、網址被改：都留在測驗頁、答案還在、沒被鎖卷；伺服器有作答草稿；交卷後上一頁可以離開 | quiz-robustness-fixes #9、#16 |
| `pull-refresh` | 作答中在頁面頂端往下拉：頁面沒有重新整理、沒被鎖卷、答案還在（本機模式無法做，只記一筆說明） | #10 |
| `teacher-end` | 作答中老師結束測驗：學生被帶回播放頁、伺服器有 1 份正確作答 | #9、#16 |
| `essay-photo` | 問答題拍照上傳：按「開啟相機」並在系統權限對話框按允許（記錄按了哪些）、相機有畫面、拍兩張、上傳；權限對話框不算離開（沒有離開倒數、沒鎖卷、老師端沒有離開紀錄與「相機無法使用」）；老師端拿得到 2 張 JPEG（存成 `uploaded-photo-N.jpg`，可看手機實際拍到什麼） | 問答題拍照（EssayAnswerUploader）、監考豁免 |

本機模式（`--local`）用 Chrome 的假相機與自動允許權限，只檢查腳本流程。

Android 上在全螢幕作答時，返回鍵通常會先退出全螢幕，觸發離開倒數。腳本會按「返回全螢幕繼續作答」，
並把這件事記成一項檢查，所以報告裡看得出每支手機的實際行為。

## 產出

`artifacts/<run-id>/`：
- `report.md`：每支手機、每個情境的檢查結果與步驟時間軸（先看這個）
- `<裝置類別>/<scenario>/NN.png`（裝置類別：android、ios、android-tablet、ios-tablet）：每一步的截圖
- `<裝置類別>/devicefarm/`：Device Farm 錄的手機畫面影片與 Appium log
- `results.json`：機器可讀的完整結果

## 費用與安全網

- 計費方式為 `METERED`（按裝置分鐘數計費），從工作階段開始算到停止。每個工作階段都在 `finally` 裡停掉；
  按 Ctrl-C 也會先停掉再離開。若程式被強制結束，執行 `npm run cleanup`。
- 工作階段閒置 5 分鐘會被 Device Farm 自動結束，最長 150 分鐘。
- 實測計費：Android 一輪約 4–5 分鐘；iOS 一輪約 15–19 分鐘（大部份是 iOS 工作階段停止的時間）。

## iOS 注意事項

- Device Farm 目前的 Appium（v2.11.5／xcuitest 9.10.5）在 iOS 27 上 `url()` 無效（Safari 回 `'Page.navigate' was not found`，停在 about:blank）。
  腳本會改用頁面內 `location.href`，再不行就在 Safari 網址列輸入；用了替代方法時報告裡會註明。重新整理也用頁面內 `location.reload()`。
- Safari 工作階段的 script 逾時預設接近 0，連線後設定為 30 秒（`executeAsync` 才不會「after 1 ms」逾時）。
- iOS 工作階段停止要很久（實測超過 10 分鐘），下載錄影最多等 12 分鐘；還沒好就略過，可稍後到主控台或用 `aws devicefarm list-artifacts` 取。
- iOS 的「上一頁」：Device Farm 上用 Appium 做左緣右滑**不會**觸發 Safari 的上一頁（實測 iPhone 18 Pro Max、iPad 2022）。
  每個情境進測驗前先在首頁推一筆歷史紀錄校正：滑動無效就改按 Safari 工具列的返回鍵，並寫進報告。沒有校正，上一頁相關的檢查會「假通過」。
- 登入 cookie 寫在 `/api/health`（同站、不需登入、不跳轉）：未登入時首頁會自動導向 Google 登入，在首頁寫會和跳轉搶時間。
- 每個情境都記錄開始作答後是否真的進入全螢幕（實測 Android 手機與平板會進入，iPhone 與 iPad 不會）。
