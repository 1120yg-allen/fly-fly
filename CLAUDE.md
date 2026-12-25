# 健康紀錄 App：給 Claude 的工作規則

## 專案結構
- `health-tracker/`：App 本體（純 JavaScript PWA，沒有建置步驟；GitHub Pages 直接提供）
- `health-mobile/`：Capacitor 手機 App（Android／iOS）、上架資料、試用邀請、簽章設定腳本
- `health-sync-server/`：自架的同步與即時通知伺服器（Node.js，無外部套件）
- `tests/`：Playwright 測試與產生器（藥名、臨床審閱清單、邀請卡）；`docs/`：臨床審閱清單

## 規則
- 回覆使用者用繁體中文，先講結論；技術細節放後面。
- 不在對話裡索取 API 金鑰、密碼；AI 金鑰只存在使用者裝置（`local.ai`），不同步、不進備份。
- 簽章金鑰、keystore、.p8 一律由使用者在自己的電腦用 `health-mobile/scripts/` 的腳本產生，不在這裡產生或保存真的金鑰。
- 使用者的 Email 等個人資料不送到任何外部服務。repo 裡不寫模型名稱。
- 改了 `health-tracker/` 的程式就把 `health-tracker/version.js` 的版本號加一（離線快取與意見回饋都靠它）。
- 改了判讀門檻、警示文字、檢驗目錄或復健內容：執行 `cd tests && node clinical-review.cjs`，把 `docs/clinical-review.*` 一起提交（CI 會檢查一致）。
- Windows 的 `.ps1` 要存成「UTF-8 含 BOM」（Windows PowerShell 5.1 才不會把中文讀成亂碼）；呼叫外部程式時先把 `$ErrorActionPreference` 改成 `'Continue'` 再看 `$LASTEXITCODE`。

## 測試
- `cd tests && npm ci && node run.cjs`（全部）或 `node run.cjs carepush`（依檔名篩選）。
- `BROWSER=webkit` 換引擎；`TEST_TZ=America/New_York` 換時區（檢查跨午夜、時區問題）。
- 不要執行 `playwright install`（瀏覽器已預裝）；停止自己開的程式時用 PID，不要用 `pkill -f`。
- 要攔截網路請求（`page.route`）的測試用 `newPage(browser, base, { blockSW: true })`。

## 回報「完成」之前的自我檢查清單
每次都要做完，並在回報裡簡短交代結果：
1. **測試**：相關測試與完整測試都跑過；推上去後確認 CI 全部通過才說完成。
2. **最可能出錯的 3 個地方**：列出來，逐一確認或修掉（含使用者的實際使用情境，例如沒網路、換手機、長輩操作）。
3. **極端情況**：至少想 3 個（空值、0、重複、很長、跨午夜、不同時區、日光節約、舊資料、同時操作），寫成測試。
4. **數字重新量過**：回報裡的筆數、大小、測試數、版本號都重新計算，不憑記憶或估計。
5. **對照原始要求**：逐條比對使用者這次與先前的要求和限制，有沒有漏掉或做過頭。
6. **重新讀一次自己的修改**：用審查者的角度找邏輯漏洞（條件反了、錯誤被吞掉、呼叫端沒跟著改）。
7. **誠實列出沒驗證到的部分**：例如需要實機、真實健康存摺檔案、使用者的帳號或電腦才能確認的事。
