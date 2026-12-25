#!/usr/bin/env bash
# 在「你自己的電腦」上執行（不要在別人的電腦或雲端執行）：
# 產生 Google Play 上傳用的私人金鑰，並存進 GitHub Secrets，之後 GitHub Actions 會用它簽章 APK 與 .aab。
#   需要：JDK 的 keytool、GitHub CLI（先執行 gh auth login）
#   用法：bash setup-android-signing.sh
set -euo pipefail

REPO="${REPO:-1120yg-allen/fly-fly}"
DIR="${SIGNING_DIR:-$HOME/health-tracker-signing}"
KS="$DIR/release.keystore"
ALIAS=health

command -v keytool >/dev/null || { echo "找不到 keytool：請先安裝 JDK（例如 Temurin 21）"; exit 1; }
command -v gh >/dev/null || { echo "找不到 gh：請先安裝 GitHub CLI 並執行 gh auth login"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "請先執行 gh auth login"; exit 1; }

mkdir -p "$DIR" && chmod 700 "$DIR"
read -rsp "金鑰密碼（至少 8 個字元，請記下來）：" PW; echo
[ ${#PW} -ge 8 ] || { echo "密碼太短"; exit 1; }
if [ -e "$KS" ]; then
  echo "已經有 $KS，沿用這把金鑰（不會覆蓋）"
  KS_PW="$PW" keytool -list -keystore "$KS" -storepass:env KS_PW -alias "$ALIAS" >/dev/null || { echo "密碼不對"; exit 1; }
else
  read -rsp "再輸入一次：" PW2; echo
  [ "$PW" = "$PW2" ] || { echo "兩次輸入不同"; exit 1; }
  KS_PW="$PW" keytool -genkeypair -keystore "$KS" -alias "$ALIAS" -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass:env KS_PW -keypass:env KS_PW -dname "CN=Health Tracker, O=Personal, C=TW"
  chmod 600 "$KS"
fi

base64 < "$KS" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64 -R "$REPO"
printf '%s' "$PW" | gh secret set ANDROID_KEYSTORE_PASSWORD -R "$REPO"
printf '%s' "$ALIAS" | gh secret set ANDROID_KEY_ALIAS -R "$REPO"
printf '%s' "$PW" | gh secret set ANDROID_KEY_PASSWORD -R "$REPO"

cat <<MSG

✅ 已把 Android 簽章金鑰存進 GitHub Secrets（$REPO）。
   下一次推送或在 Actions 手動執行「Android APK」後，Artifacts 會多一個 health-tracker-aab（上傳 Google Play 用）。

⚠️ 請立刻備份：$KS 和剛才的密碼（例如存進密碼管理器、隨身碟各一份）。
   遺失這把金鑰，就無法在 Google Play 上更新 App。
   之前用共用測試金鑰安裝的 APK，要先備份資料、解除安裝，再安裝新版並還原。
MSG
