# 在「你自己的 Windows 電腦」上執行：啟動同步伺服器，並用 Tailscale Funnel 給它一個 https 網址。
#   需要：Node.js 18 以上、Tailscale（已登入，並在管理頁開啟 Funnel：https://login.tailscale.com/admin/acls）
#   啟動：powershell -ExecutionPolicy Bypass -File start-funnel.ps1
#   停止：powershell -ExecutionPolicy Bypass -File start-funnel.ps1 stop
#   資料存在「使用者資料夾\health-sync-data」（可用環境變數 DATA_DIR 改），請定期備份（含即時通知的金鑰）。
param([ValidateSet('start', 'stop', 'status')][string]$Action = 'start')
$ErrorActionPreference = 'Stop'

$Here = Split-Path -Parent $PSScriptRoot
$Port = if ($env:PORT) { $env:PORT } else { '8787' }
$DataDir = if ($env:DATA_DIR) { $env:DATA_DIR } else { Join-Path $HOME 'health-sync-data' }
$PidFile = Join-Path $DataDir 'server.pid'
$LogFile = Join-Path $DataDir 'server.log'

function Test-Health { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/api/health").StatusCode -eq 200 } catch { $false } }
function Get-ServerProcess { if (Test-Path $PidFile) { Get-Process -Id ([int](Get-Content $PidFile)) -ErrorAction SilentlyContinue } }
# 外部程式寫到 stderr 時，Windows PowerShell 5.1 在 'Stop' 模式會中斷，所以呼叫 tailscale 時暫時改成 'Continue'
function Invoke-Tailscale([string[]]$TsArgs) {
  $ErrorActionPreference = 'Continue'
  $out = & tailscale @TsArgs 2>&1 | Out-String
  return @{ Ok = ($LASTEXITCODE -eq 0); Text = $out }
}
function Get-FunnelUrl { $r = Invoke-Tailscale @('funnel', 'status'); if ($r.Text -match '(https://\S+)') { $Matches[1] } else { '' } }

if ($Action -eq 'stop') {
  $p = Get-ServerProcess
  if ($p) { Stop-Process -Id $p.Id; Write-Host '已停止同步伺服器' } else { Write-Host '同步伺服器沒有在執行' }
  Remove-Item $PidFile -ErrorAction SilentlyContinue
  if (Get-Command tailscale -ErrorAction SilentlyContinue) { [void](Invoke-Tailscale @('funnel', 'reset')); Write-Host '已關閉 Tailscale Funnel' }
  exit 0
}
if ($Action -eq 'status') {
  if ((Get-ServerProcess) -and (Test-Health)) { Write-Host "同步伺服器執行中，網址：$(Get-FunnelUrl)" } else { Write-Host '同步伺服器沒有在執行' }
  exit 0
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '找不到 node：請先安裝 Node.js 18 以上（https://nodejs.org）' }
if ([int](& node -p "process.versions.node.split('.')[0]") -lt 18) { throw 'Node.js 版本太舊，請安裝 18 以上' }
if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) { throw '找不到 tailscale：請先安裝 Tailscale 並登入（https://tailscale.com/download）' }
if (-not (Invoke-Tailscale @('status')).Ok) { throw 'Tailscale 還沒登入：請打開 Tailscale 登入後再執行' }

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
if ((Get-ServerProcess) -and (Test-Health)) {
  Write-Host "同步伺服器已經在執行"
} else {
  # 只聽本機（只有 Funnel 連得進來）；在 Funnel 後面要用 X-Forwarded-For 計算密碼錯誤次數
  $env:HOST = '127.0.0.1'; $env:PORT = $Port; $env:TRUST_PROXY = '1'; $env:DATA_DIR = $DataDir
  $start = @{ FilePath = 'node'; ArgumentList = "`"$(Join-Path $Here 'server.js')`""; PassThru = $true; RedirectStandardOutput = $LogFile; RedirectStandardError = "$LogFile.err" }
  if ($PSVersionTable.PSEdition -eq 'Desktop' -or $IsWindows) { $start.WindowStyle = 'Hidden' } # 不開黑色視窗（只有 Windows 支援）
  $p = Start-Process @start
  Set-Content -Path $PidFile -Value $p.Id
  for ($i = 0; $i -lt 50 -and -not (Test-Health); $i++) { Start-Sleep -Milliseconds 200 }
  if (-not (Test-Health)) { Get-Content "$LogFile.err" -Tail 20 -ErrorAction SilentlyContinue; throw "同步伺服器沒有啟動成功，請看記錄：$LogFile" }
  Write-Host "✅ 同步伺服器已啟動（資料：$DataDir）"
}

if (-not (Invoke-Tailscale @('funnel', '--bg', $Port)).Ok) {
  Write-Host '⚠️ Tailscale Funnel 開不起來：請到 https://login.tailscale.com/admin/acls 允許這台電腦使用 Funnel，再執行一次。'
  exit 1
}
$Url = Get-FunnelUrl
Write-Host ""
Write-Host "✅ 已對外開放：$(if ($Url) { $Url } else { '（執行 tailscale funnel status 查看網址）' })"
Write-Host '   1. 用手機打開這個網址，確認看得到「健康紀錄」'
Write-Host '   2. 在每台手機的 App：「設定 → 資料儲存方式 → 雲端同步」，伺服器填上面的網址，所有手機用同一組帳號與同步密碼'
Write-Host '   3. 照顧家人的即時通知：照顧者在「設定 → 照顧家人」按「在這支手機開啟即時通知」'
Write-Host ''
Write-Host '   電腦要保持開機與連網，同步和即時通知才會運作。重新開機後再執行一次即可（資料不會不見）。'
