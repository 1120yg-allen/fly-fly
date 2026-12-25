# 小規模試用計畫（2 週）

目標：上架前找 12～20 位真實使用者，在自己的手機上用 2 週，找出自動測試抓不到的問題（通知、相機、真實的健康資料、長輩的操作習慣）。Google Play 個人開發者帳號正式上架前，本來就要求 **至少 12 位測試人員連續封閉測試 14 天**，這個試用可以一起完成。

## 快速開始（照順序做）

1. **先換成你自己的 Android 簽章金鑰**（邀請試用者之前做，之後就不用請大家重裝）：在你自己的電腦執行
   `bash health-mobile/scripts/setup-android-signing.sh`（Windows：`setup-android-signing.ps1`）。腳本會產生金鑰、存進 GitHub Secrets，並提醒你備份。
2. **iPhone 要用 TestFlight 的話**（需要 Apple Developer Program，每年 US$99）：下載 App Store Connect API 金鑰後執行
   `bash health-mobile/scripts/setup-testflight.sh ~/Downloads/AuthKey_XXXX.p8`。沒有開發者帳號時，iPhone 先用網頁版（加入主畫面）。
3. **發邀請**：[`beta/invite.pdf`](beta/invite.pdf) 可列印（QR code 指向網頁版、Android 最新版與試用指南，App 更新後不用重印），[`beta/invite.png`](beta/invite.png) 和 [`beta/invite-message.txt`](beta/invite-message.txt) 可以直接傳 LINE。重新產生：`cd tests && node beta-invite.cjs`
4. 試用期間每週看一次回饋，第 14 天請大家回答第 4 節的問題。

## 1. 招募

| 對象 | 人數 | 為什麼 |
| --- | --- | --- |
| 有高血壓、糖尿病等慢性病、每天吃藥的長輩 | 4–6 | 主要使用者：服藥提醒、大字模式、門診報告 |
| 照顧爸媽的子女（和上面配對） | 3–4 | 照顧家人提醒、雲端同步、兩支手機 |
| 正在做復健的人＋1～2 位物理治療師 | 3–4 | 居家運動、回報、個案總覽 |
| iPhone 與 Android 各半，至少 2 支舊手機（Android 8–10、iPhone SE） | — | 不同系統與螢幕大小 |

## 2. 發送測試版

| 平台 | 方式 | 準備 |
| --- | --- | --- |
| iPhone | **TestFlight**：內部測試（最多 100 人，不用審核）或外部測試（最多 1 萬人，第一版要經過簡單審核） | 設定 `ASC_*` 4 個 GitHub Secrets 後，Actions 會自動上傳（見 [store/README.md](store/README.md)） |
| Android | **Google Play 封閉測試**：建立測試群組（Google 群組或 Email 清單），把測試連結傳給大家 | 設定 Android 簽章 Secrets 後，Actions 產生 `.aab`（見 [store/google-play.md](store/google-play.md)） |
| Android（快速） | GitHub Releases 的 `android-latest` .apk | 不用任何設定，但要允許「安裝不明來源的應用程式」 |
| 任何裝置 | 網頁版 + 加入主畫面 | 已上線 |

把 [試用指南](https://1120yg-allen.github.io/fly-fly/health-tracker/beta.html)（`health-tracker/beta.html`）傳給測試人員：裡面有安裝方式、14 天的試用清單和回報方式。

## 3. 收集回饋

- App 內「設定 → 關於 → 意見回饋」：試用者選類別、寫內容，預設附上 App 版本、裝置與錯誤紀錄（不含健康資料、姓名），用 LINE 或系統分享傳給你。
- 想集中整理時，建一個 Google 表單，把網址填在 `health-tracker/config.js` 的 `feedbackUrl`：App 會多一個「開啟回饋表單」按鈕，並先把回饋內容複製好。
- 建議建一個 LINE 群組，第 1、7、14 天各提醒一次。

### 回饋整理表（每則一列）

| 日期 | 試用者 | 平台／版本 | 類別 | 畫面 | 發生什麼事 | 嚴重度（擋住使用／不方便／建議） | 狀態 |
| --- | --- | --- | --- | --- | --- | --- | --- |

## 4. 結束時要回答的問題

1. 2 週內你用了幾天？最常用哪個功能？
2. 哪裡最不順、看不懂或找不到？
3. 服藥提醒有沒有漏響或響錯？
4. 會不會推薦給家人朋友？（0–10 分）為什麼？
5. 願不願意為這個 App 付費？哪個功能值得付費？

## 5. 成功標準（決定能不能上架）

- 沒有「擋住使用」的問題（閃退、資料不見、通知不響）
- 服藥提醒在所有測試手機上都準時（含重新開機後）
- 7 成以上的人第 14 天還在用
- 推薦分數平均 7 分以上

## 自動化已經涵蓋的部分

每次推送程式碼，GitHub Actions 會自動：

- 用 Chrome 與 Safari（WebKit）的引擎跑完整的網頁測試（含無障礙、大字模式、窄螢幕）
- 編譯 Android 與 iPhone App
- **在 Android 14 模擬器上安裝 App 實際測試**（[android-e2e.yml](../.github/workflows/android-e2e.yml)）：通知排程、照顧家人通知、Health Connect 狀態、檔案存取、還原點、重新開啟後資料仍在、大字版面；每一步的手機截圖在 Actions 的 Artifacts「android-e2e」

自動化無法取代的：真的相機拍檢驗報告、真實的 Apple 健康／Health Connect 資料、長輩實際的操作、不同廠牌手機的省電設定（可能讓通知延遲）。這些就是試用要找的問題。
