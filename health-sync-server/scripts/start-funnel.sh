#!/usr/bin/env bash
# 在「你自己的電腦」（Mac／Linux）上執行：啟動同步伺服器，並用 Tailscale Funnel 給它一個 https 網址。
#   需要：Node.js 18 以上、Tailscale（已登入，並在管理頁開啟 Funnel：https://login.tailscale.com/admin/acls）
#   啟動：bash start-funnel.sh          停止：bash start-funnel.sh stop          狀態：bash start-funnel.sh status
#   資料存在 ~/health-sync-data（可用 DATA_DIR 改），請定期備份這個資料夾（含即時通知的金鑰）。
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8787}"
DATA_DIR="${DATA_DIR:-$HOME/health-sync-data}"
PID_FILE="$DATA_DIR/server.pid"
LOG_FILE="$DATA_DIR/server.log"
# Mac 從 App Store 安裝的 Tailscale 沒有把指令放進 PATH
MAC_TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
if ! command -v tailscale >/dev/null && [ -x "$MAC_TS" ]; then tailscale() { "$MAC_TS" "$@"; }; fi
health() { curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; }
running() { [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; }
funnel_url() { tailscale funnel status 2>/dev/null | grep -o 'https://[^ ]*' | head -1 || true; }

case "${1:-start}" in
  stop)
    if running; then kill "$(cat "$PID_FILE")"; echo "已停止同步伺服器"; else echo "同步伺服器沒有在執行"; fi
    rm -f "$PID_FILE"
    command -v tailscale >/dev/null && tailscale funnel reset >/dev/null 2>&1 && echo "已關閉 Tailscale Funnel" || true
    exit 0 ;;
  status)
    if running && health; then echo "同步伺服器執行中（PID $(cat "$PID_FILE")），網址：$(funnel_url)"; else echo "同步伺服器沒有在執行"; fi
    exit 0 ;;
  start) ;;
  *) echo "用法：bash start-funnel.sh [start|stop|status]"; exit 1 ;;
esac

command -v node >/dev/null || { echo "找不到 node：請先安裝 Node.js 18 以上（https://nodejs.org）"; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { echo "Node.js 版本太舊，請安裝 18 以上"; exit 1; }
command -v tailscale >/dev/null || { echo "找不到 tailscale：請先安裝 Tailscale 並登入（https://tailscale.com/download）"; exit 1; }
tailscale status >/dev/null 2>&1 || { echo "Tailscale 還沒登入：請先執行 tailscale up（或打開 Tailscale App 登入）"; exit 1; }

mkdir -p "$DATA_DIR" && chmod 700 "$DATA_DIR"
if running && health; then
  echo "同步伺服器已經在執行（PID $(cat "$PID_FILE")）"
else
  # 只聽本機（只有 Funnel 連得進來）；在 Funnel 後面要用 X-Forwarded-For 計算密碼錯誤次數
  HOST=127.0.0.1 PORT="$PORT" TRUST_PROXY=1 DATA_DIR="$DATA_DIR" nohup node "$HERE/server.js" >>"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"
  for _ in $(seq 1 50); do health && break; sleep 0.2; done
  health || { echo "同步伺服器沒有啟動成功，請看記錄：$LOG_FILE"; tail -20 "$LOG_FILE" || true; exit 1; }
  echo "✅ 同步伺服器已啟動（PID $(cat "$PID_FILE")，資料：$DATA_DIR）"
fi

if ! tailscale funnel --bg "$PORT" >/dev/null 2>&1; then
  echo "⚠️ Tailscale Funnel 開不起來：請到 https://login.tailscale.com/admin/acls 允許這台電腦使用 Funnel，再執行一次。"
  echo "   （同步伺服器已在本機執行，同一個 Tailscale 網路裡的裝置也可以用 http://$(tailscale ip -4 2>/dev/null | head -1):$PORT 連線測試）"
  exit 1
fi
URL="$(funnel_url)"
cat <<MSG

✅ 已對外開放：${URL:-（執行 tailscale funnel status 查看網址）}
   1. 用手機打開這個網址，確認看得到「健康紀錄」
   2. 在每台手機的 App：「設定 → 資料儲存方式 → 雲端同步」，伺服器填上面的網址，所有手機用同一組帳號與同步密碼
   3. 照顧家人的即時通知：照顧者在「設定 → 照顧家人」按「在這支手機開啟即時通知」

   電腦要保持開機與連網，同步和即時通知才會運作。重新開機後再執行一次這個腳本即可（資料不會不見）。
   停止：bash $(basename "$0") stop
MSG
