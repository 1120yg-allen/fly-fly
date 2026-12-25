# 在「你自己的 Windows 電腦」上執行：產生 Google Play 上傳用的私人金鑰，並存進 GitHub Secrets。
#   需要：JDK 的 keytool、GitHub CLI（先執行 gh auth login）
#   用法：在 PowerShell 執行  powershell -ExecutionPolicy Bypass -File setup-android-signing.ps1
$ErrorActionPreference = 'Stop'
$Repo = if ($env:REPO) { $env:REPO } else { '1120yg-allen/fly-fly' }
$Dir = Join-Path $HOME 'health-tracker-signing'
$Ks = Join-Path $Dir 'release.keystore'
$Alias = 'health'

if (-not (Get-Command keytool -ErrorAction SilentlyContinue)) { throw '找不到 keytool：請先安裝 JDK（例如 Temurin 21）' }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw '找不到 gh：請先安裝 GitHub CLI 並執行 gh auth login' }
# Windows PowerShell 5.1：外部程式寫到 stderr 的訊息在 'Stop' 模式下會變成錯誤而中斷，所以檢查時暫時改成 'Continue'
$ErrorActionPreference = 'Continue'
gh auth status 2>&1 | Out-Null
$ghOk = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $ghOk) { throw '請先執行 gh auth login' }
# 傳給 gh 的密碼用 UTF-8（5.1 預設是 ASCII，中文或全形字會變成「?」，和 keytool 用的密碼不同）
$OutputEncoding = New-Object System.Text.UTF8Encoding $false

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$sec = Read-Host '金鑰密碼（至少 8 個字元，請記下來）' -AsSecureString
$Pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
if ($Pw.Length -lt 8) { throw '密碼太短' }
$env:KS_PW = $Pw
if (Test-Path $Ks) {
  Write-Host "已經有 $Ks，沿用這把金鑰（不會覆蓋）"
  $ErrorActionPreference = 'Continue'
  keytool -list -keystore $Ks -storepass:env KS_PW -alias $Alias 2>&1 | Out-Null
  $ksOk = $LASTEXITCODE -eq 0
  $ErrorActionPreference = 'Stop'
  if (-not $ksOk) { throw '密碼不對' }
} else {
  $sec2 = Read-Host '再輸入一次' -AsSecureString
  $Pw2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec2))
  if ($Pw -ne $Pw2) { throw '兩次輸入不同' }
  $ErrorActionPreference = 'Continue'
  keytool -genkeypair -keystore $Ks -alias $Alias -keyalg RSA -keysize 2048 -validity 10000 -storepass:env KS_PW -keypass:env KS_PW -dname 'CN=Health Tracker, O=Personal, C=TW' 2>&1 | Write-Host
  $genOk = $LASTEXITCODE -eq 0
  $ErrorActionPreference = 'Stop'
  if (-not $genOk) { throw '產生金鑰失敗' }
}
[Convert]::ToBase64String([IO.File]::ReadAllBytes($Ks)) | gh secret set ANDROID_KEYSTORE_BASE64 -R $Repo
$Pw | gh secret set ANDROID_KEYSTORE_PASSWORD -R $Repo
$Alias | gh secret set ANDROID_KEY_ALIAS -R $Repo
$Pw | gh secret set ANDROID_KEY_PASSWORD -R $Repo
Remove-Item Env:KS_PW

Write-Host ""
Write-Host "✅ 已把 Android 簽章金鑰存進 GitHub Secrets（$Repo）。下一次編譯後，Actions 的 Artifacts 會多一個 health-tracker-aab。"
Write-Host "⚠️ 請立刻備份 $Ks 和密碼。遺失這把金鑰，就無法在 Google Play 上更新 App。"
