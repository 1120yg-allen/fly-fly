#!/usr/bin/env bash
# 在你自己的電腦上執行：把 App Store Connect API 金鑰存進 GitHub Secrets，之後 GitHub Actions 會自動上傳 TestFlight。
#   事前準備（需要 Apple Developer Program 會員）：
#     1. App Store Connect → 使用者與存取 → 整合 → App Store Connect API → 產生金鑰（權限選 Admin），下載 AuthKey_XXXXXXXXXX.p8
#     2. 記下頁面上的 Issuer ID，以及 developer.apple.com → Membership 的 Team ID
#   用法：bash setup-testflight.sh ~/Downloads/AuthKey_XXXXXXXXXX.p8
set -euo pipefail
REPO="${REPO:-1120yg-allen/fly-fly}"
P8="${1:-}"
[ -f "$P8" ] || { echo "用法：bash setup-testflight.sh <AuthKey_XXXX.p8 的路徑>"; exit 1; }
command -v gh >/dev/null && gh auth status >/dev/null 2>&1 || { echo "請先安裝 GitHub CLI 並執行 gh auth login"; exit 1; }
grep -q 'BEGIN PRIVATE KEY' "$P8" || { echo "這不是 App Store Connect 的 .p8 金鑰檔"; exit 1; }

KEY_ID="$(basename "$P8" | sed -n 's/^AuthKey_\([A-Z0-9]*\)\.p8$/\1/p')"
[ -n "$KEY_ID" ] || read -rp "金鑰 ID（Key ID）：" KEY_ID
read -rp "Issuer ID（App Store Connect API 頁面上方）：" ISSUER
read -rp "Team ID（10 碼）：" TEAM
[[ "$TEAM" =~ ^[A-Z0-9]{10}$ ]] || { echo "Team ID 應該是 10 碼英數字"; exit 1; }

gh secret set ASC_KEY_P8 -R "$REPO" < "$P8"
printf '%s' "$KEY_ID" | gh secret set ASC_KEY_ID -R "$REPO"
printf '%s' "$ISSUER" | gh secret set ASC_ISSUER_ID -R "$REPO"
printf '%s' "$TEAM" | gh secret set APPLE_TEAM_ID -R "$REPO"

echo ""
echo "✅ 已設定 4 個 TestFlight Secrets。下一次推送或在 Actions 手動執行「iOS App」，會自動簽章並上傳到 TestFlight。"
echo "   .p8 檔只能下載一次，請備份到安全的地方，不要放進 repo 或傳到聊天室。"
