# 健康紀錄同步伺服器

[健康紀錄 App](../health-tracker/README.md) 的選用雲端同步伺服器。單一檔案、**不需安裝任何套件**（Node.js 18 以上）。

伺服器只保存加密後的資料，不知道裡面的內容，也不知道帳號名稱：

- 每個同步帳號是一個「保險箱」，以帳號雜湊命名，存成 `data/<id>.json`
- 檔案內容：版本號、存取權杖的 SHA-256 雜湊、AES-GCM 密文
- 第一個上傳的裝置建立保險箱；之後必須使用相同的帳號與密碼才能讀寫

## 啟動

```bash
node server.js
# 健康紀錄同步伺服器已啟動：http://localhost:8787
```

伺服器同時會提供 `../health-tracker` 的 App 網頁，開啟 <http://localhost:8787> 即可使用，在設定中選「雲端同步」，伺服器網址會自動填好。

| 環境變數 | 預設 | 說明 |
| --- | --- | --- |
| `PORT` | `8787` | 監聽埠 |
| `HOST` | `0.0.0.0` | 監聽位址 |
| `DATA_DIR` | `./data` | 資料存放位置（請定期備份這個資料夾） |
| `STATIC_DIR` | `../health-tracker` | App 網頁位置；設為空字串則只提供 API |
| `MAX_BYTES` | `10485760` | 單一保險箱大小上限 |
| `PUSH_SUBJECT` | 專案網址 | 即時通知（Web Push）VAPID 的聯絡網址或 `mailto:` |
| `TRUST_PROXY` | （不設定） | 放在反向代理後面（Tailscale Funnel、Caddy、Nginx）時設為 `1`：密碼錯誤次數改依真正的連線來源計算，否則一台裝置輸錯太多次，所有人都會被暫停 10 分鐘。直接對外時不要設定 |

## 部署到網路上（讓手機使用）

瀏覽器只在 **HTTPS** 或 localhost 下提供加密功能與推播通知，所以對外必須使用 HTTPS。選一種最適合你的方式：

### 方式 A：家裡的電腦＋ Tailscale Funnel（免費、不用買網域，最簡單）

適合家人自己用。電腦要一直開著（或用不關機的迷你電腦、NAS）。

1. 在電腦上安裝 [Node.js 22](https://nodejs.org/) 與 [Tailscale](https://tailscale.com/download)，登入 Tailscale，並在 [Tailscale 管理頁](https://login.tailscale.com/admin/acls) 允許這台電腦使用 Funnel
2. 一行指令啟動（會啟動伺服器、只聽本機、設定 `TRUST_PROXY`，並開啟 Funnel、顯示網址）：
   - Mac／Linux：`bash scripts/start-funnel.sh`（停止：`bash scripts/start-funnel.sh stop`，狀態：`… status`）
   - Windows：在這個資料夾按右鍵開 PowerShell，執行 `powershell -ExecutionPolicy Bypass -File scripts\start-funnel.ps1`（停止：結尾加 `stop`）
   - 資料存在使用者資料夾的 `health-sync-data`（可用 `DATA_DIR` 改），請定期備份。電腦重新開機後再執行一次即可
3. 想手動啟動也可以：`HOST=127.0.0.1 TRUST_PROXY=1 node server.js`，再執行 `tailscale funnel --bg 8787`，畫面會顯示網址，例如 `https://家裡電腦.tail1234.ts.net`（要開機自動啟動，可以用方式 B 的 Docker，或 Windows 的工作排程器、macOS 的 launchd）
4. 家人的手機打開這個網址就能使用 App；在「設定 → 資料儲存方式」選「雲端同步」，伺服器網址會自動帶入，大家用**同一組同步帳號與密碼**

### 方式 B：自己的網域＋ Docker（VPS、NAS、家用伺服器）

[`docker-compose.yml`](docker-compose.yml) 會啟動同步伺服器與 [Caddy](https://caddyserver.com/)（自動申請、更新 HTTPS 憑證）：

1. 把網域（例如 `health.example.com`）的 DNS A 記錄指到這台主機，開放 80、443 埠
2. 在這個資料夾執行：`DOMAIN=health.example.com docker compose up -d`
3. 打開 `https://health.example.com` 使用 App
4. 定期備份資料（含即時通知的 VAPID 金鑰）：
   ```bash
   docker run --rm -v health-sync-server_health-data:/data -v "$PWD":/backup alpine tar czf /backup/health-data.tgz -C /data .
   ```

只要 Docker、不需要 Caddy 時（例如前面已經有反向代理）：
```bash
# 在 repo 根目錄
docker build -f health-sync-server/Dockerfile -t health-sync .
docker run -d --restart unless-stopped -p 8787:8787 -v health-data:/data health-sync
```

### 方式 C：其他雲端主機

任何能跑 Docker 或 Node.js 的主機都可以（Fly.io、Render、Railway、GCP、AWS…）。注意兩件事：資料夾（`DATA_DIR`，Docker 映像檔裡是 `/data`）一定要放在**持久化的磁碟**，否則重新部署會遺失資料；以及對外要有 HTTPS。

> 每次推送程式碼，GitHub Actions 的「同步伺服器」會實際建置 Docker 映像檔並啟動測試（API、App 網頁、即時通知金鑰、重新啟動後資料仍在、以非 root 身分執行）。

## API

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康檢查 |
| `GET` | `/api/vault/:id` | 取得 `{ version, iv, ct }`；不存在回 404 |
| `PUT` | `/api/vault/:id` | 上傳 `{ iv, ct }`，需帶 `If-Match: <目前版本>`（新建為 0）；版本不符回 409 |
| `DELETE` | `/api/vault/:id` | 刪除保險箱 |

所有保險箱操作都需要 `Authorization: Bearer <權杖>`。同一 IP 10 分鐘內驗證失敗 20 次會暫時封鎖（429）。

## 即時通知（照顧家人，選用）

讓照顧者在 **App 沒開的時候** 也能收到「家人漏藥」「量到危急數值」的通知（Web Push）。

- 照顧者在 App 的「設定 → 照顧家人 → 即時通知」開啟後，手機向推播服務（Google、Apple、Mozilla、Microsoft）註冊，推播位址存在同步資料裡（端對端加密）
- 任何一台同步的裝置在同步完成後，算出接下來 72 小時「如果漏藥就要通知」的時間點，把通知內容 **用照顧者手機的金鑰加密**（RFC 8291）後交給伺服器；記錄「已服用」後重新同步就會取消
- 另外預定一則「已經 N 天沒有任何紀錄」的保險通知（N 是照顧者設定的天數）：家人每次記錄都會把它往後延；如果所有手機都沒開 App 或沒有網路，伺服器仍會在那個時間提醒照顧者，不會悄悄失效
- 限制：家人記錄「已服用」時如果手機沒有網路，同步之前照顧者可能先收到漏藥通知
- 伺服器只在時間到時把密文轉送給推播服務，並用自己的 VAPID 金鑰簽章（第一次啟動時自動產生，存在 `DATA_DIR/vapid.json`，請和資料一起備份；遺失後照顧者要重新開啟一次即時通知）。**伺服器與推播服務都看不到通知內容**
- 只會轉送到已知的推播服務網域，不能拿來對其他網址發送請求
- 推播服務暫時出錯或連不上時會重試（1 分鐘後，之後間隔加倍，最多 30 分鐘一次），直到通知的有效時間過了；照顧者關掉通知或換瀏覽器（推播服務回 404／410）後，就不再送到那個位址
- 漏藥通知的時間依「設定這個藥的手機」所在時區計算，家人和照顧者在不同時區也不會提早或延後
- 伺服器拒絕排程時（例如同步密碼已在別的裝置變更），照顧者的設定頁會顯示警告
- 照顧者需要用瀏覽器或「加入主畫面」的網頁版開啟（Android 的 Chrome；iPhone 要 iOS 16.4 以上並加入主畫面）。手機 App 版需要另外設定 Firebase／APNs，目前不支援

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| `GET` | `/api/push/key` | 伺服器的 VAPID 公鑰 |
| `PUT` | `/api/push/:id` | 以 `{ jobs: [{ id, endpoint, at, body }] }` 整份取代這個同步帳號的預定通知（`body` 是已加密的內容，base64url）；格式不對或位址不在允許清單的那一筆略過，回傳 `{ scheduled, dropped }` |
| `POST` | `/api/push/:id/now` | 立即送出；同一個 `id` 3 天內只送一次 |

預定與立即送出都需要該同步帳號的 `Authorization: Bearer <權杖>`。預定的通知存在 `DATA_DIR/<id>.push.json`，刪除同步帳號時一起刪除。
