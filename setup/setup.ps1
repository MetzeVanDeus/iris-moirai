# Installs a private Python and pinned packages into .\runtime. Nothing outside the IRIS folder changes.
#   setup.ps1 [-Mode core|auto|gpu|cpu] [-Yes] [-Shortcut] [-Repair]
#   core  the gallery alone      auto  the gallery and the libraries for local models, for the graphics card or the processor
# -Wait and -Open are used by IRIS itself: wait for that process to end, and open IRIS afterwards.
param([ValidateSet('ask', 'core', 'auto', 'gpu', 'cpu')][string]$Mode = 'ask', [switch]$Yes, [switch]$Shortcut, [switch]$Repair, [int]$Wait, [switch]$Open)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
$Host.UI.RawUI.WindowTitle = 'IRIS setup'
$root = Split-Path $PSScriptRoot
if ($root -match '[\[\]]') {                                  # PowerShell reads these as a pattern and cannot work there
  Write-Host ''; Write-Host "  The setup cannot work in a folder with [ or ] in its path:`n  $root`n  Rename that folder and start again." -ForegroundColor Yellow
  exit 1
}
Set-Location -LiteralPath $root
[Environment]::CurrentDirectory = $root
$rt = 'runtime'
$full = [IO.Path]::Combine($root, $rt)
$UV = '0.12.17'; $UVSHA = 'a252121d5b59398fcb137c6ea448176459a44010f33f67e0072305a637119ca7'; $PY = '3.12.14'
$rev = (Get-Content 'setup\revision' -TotalCount 1).Trim()
$ready = Join-Path $rt 'ready'
$had = if (Test-Path $ready) { ((Get-Content $ready -TotalCount 1) -split ' ')[0] } else { $null }

function Stop-Setup($text) {
  Write-Host ''; Write-Host "  $text" -ForegroundColor Yellow
  if ($Open) { Write-Host ''; Read-Host '  Press Enter to close this window' | Out-Null }
  exit 1
}
function New-Shortcut {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'IRIS.lnk'))
  $s.TargetPath = Join-Path $root 'IRIS.cmd'; $s.WorkingDirectory = $root; $s.WindowStyle = 7; $s.Save()
}
if ($Shortcut -and $had -and -not $Repair) { New-Shortcut; Write-Host '  The shortcut is on the desktop.'; exit 0 }
if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { Stop-Setup 'IRIS needs 64-bit Windows on an Intel or AMD processor.' }
$card = if (Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object Name -Match 'NVIDIA') { 'gpu' } else { 'cpu' }
$sizes = @{ gpu = @('2.2 GB', '3.5 GB', 6GB); cpu = @('250 MB', '1.5 GB', 3GB); core = @('50 MB', '250 MB', 600MB) }
if ($had -and $Mode -eq 'ask') { $Mode = $had }              # an update or a repair keeps what was chosen
if ($Mode -eq 'auto') { $Mode = $card }

Write-Host ''
if ($Mode -eq 'ask') {
  Write-Host '  Welcome to IRIS.' -ForegroundColor White
  Write-Host ''
  Write-Host '  It needs its own Python and a few libraries. They go into this folder and nowhere else:'
  Write-Host "  $full"
  Write-Host ''
  Write-Host "  Enter     The gallery. $($sizes.core[0]) to download. Search by meaning can be added later, inside IRIS."
  Write-Host "  A, Enter  The gallery and the libraries for search by meaning. $($sizes[$card][0]) to download, $($sizes[$card][1]) on disk."
  Write-Host ''
  Write-Host '  From github.com, pypi.org and, for A, pytorch.org. Nothing about you or your pictures is sent.'
  Write-Host ''
  if ($Yes) { $Mode = 'core' } else { $Mode = if ((Read-Host '  Your choice') -match '^\s*a') { $card } else { 'core' } }
} else {
  Write-Host "  IRIS: $(if ($Repair) { 'repairing' } elseif ($had) { 'updating' } else { 'installing' }) its libraries" -ForegroundColor White
  Write-Host "  Up to $($sizes[$Mode][0]) to download, $($sizes[$Mode][1]) on disk, in $full"
  Write-Host '  Your pictures, favorites and collections are not touched.'
  if (-not $Yes -and -not $Wait) { Write-Host ''; Read-Host '  Press Enter to go on, or close this window' | Out-Null }
}
Write-Host ''
$free = ([IO.DriveInfo][IO.Path]::GetPathRoot($root)).AvailableFreeSpace
if ($root -notlike '\\*' -and $free -lt $sizes[$Mode][2]) { Stop-Setup ("Not enough free space on {0}: {1:N1} GB needed, {2:N1} GB free." -f [IO.Path]::GetPathRoot($root), ($sizes[$Mode][2] / 1GB), ($free / 1GB)) }
if ($Wait) { Write-Host '  Waiting for IRIS to close...'; Wait-Process -Id $Wait -Timeout 60 -ErrorAction SilentlyContinue }

try { New-Item -ItemType Directory -Force $rt | Out-Null; Set-Content (Join-Path $rt 'test') 1; Remove-Item (Join-Path $rt 'test') }
catch { Stop-Setup 'IRIS cannot write into its own folder. Move the folder somewhere else, for example to C:\IRIS, and start again.' }

$busy = @(Get-Process python, pythonw -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith("$full\", [StringComparison]::OrdinalIgnoreCase) })
if ($busy) {
  if (-not $Yes -and -not $Wait) { Write-Host '  IRIS is still running. It does so for a while after its window is closed.'; Read-Host '  Press Enter to end it and go on' | Out-Null }
  try {
    $data = 'data'; if (Test-Path 'iris.json') { $set = (Get-Content -Raw 'iris.json' | ConvertFrom-Json).data; if ($set) { $data = $set } }
    $port = [int](Get-Content -LiteralPath (Join-Path $data 'port') -TotalCount 1)
    Invoke-WebRequest "http://127.0.0.1:$port/api/quit" -Method Post -Headers @{ 'X-IRIS' = '1' } -Body '{}' -ContentType 'application/json' -UseBasicParsing -TimeoutSec 5 | Out-Null
  } catch { }
  $busy | Wait-Process -Timeout 15 -ErrorAction SilentlyContinue
  $busy | Where-Object { -not $_.HasExited } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep 1
}
# a repair that is interrupted is asked for again, and what was chosen stays chosen
if ($Repair) { if ($had) { Set-Content $ready "$had 0" -Encoding ascii }; Get-ChildItem $rt -Directory -Filter 'cpython-*' | Remove-Item -Recurse -Force; $had = $null }

$exe = Join-Path $rt 'uv.exe'
if (-not (Test-Path $exe)) {
  $zip = Join-Path $rt 'uv.zip'
  try { Invoke-WebRequest "https://github.com/astral-sh/uv/releases/download/$UV/uv-x86_64-pc-windows-msvc.zip" -OutFile $zip -UseBasicParsing }
  catch { Stop-Setup "The installer could not be downloaded ($($_.Exception.Message)). Check the connection and start IRIS again." }
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $UVSHA) { Remove-Item $zip; Stop-Setup 'The downloaded installer does not match its checksum and was discarded. Start IRIS again.' }
  Expand-Archive $zip $rt -Force
  Remove-Item $zip, (Join-Path $rt 'uvx.exe'), (Join-Path $rt 'uvw.exe') -ErrorAction SilentlyContinue
}
$env:UV_PYTHON_INSTALL_DIR = $full
$temp = $env:TEMP, $env:TMP
New-Item -ItemType Directory -Force (Join-Path $rt 'tmp') | Out-Null
$env:TEMP = $env:TMP = Join-Path $full 'tmp'                  # its scratch files stay in here too
$own = -not $env:UV_CACHE_DIR
if ($own) { $env:UV_CACHE_DIR = Join-Path $full 'cache' }      # on the same disk; kept after an interruption, gone when done
$env:UV_NO_CONFIG = '1'
$env:UV_PYTHON_INSTALL_MIRROR = 'https://github.com/astral-sh/python-build-standalone/releases/download'
$env:UV_LINK_MODE = 'copy'
$ErrorActionPreference = 'Continue'                           # uv reports progress on stderr
& $exe python install $PY --no-bin --no-registry
if ($LASTEXITCODE) { Stop-Setup 'Python could not be installed. Check the connection and start IRIS again; it continues where it stopped.' }
$python = Join-Path $rt (Join-Path (Get-ChildItem $rt -Directory -Filter "cpython-$PY*" | Select-Object -First 1).Name 'python.exe')
$opts = @(); if ($Mode -ne 'core') { $opts = @('--torch-backend', @{ gpu = 'cu130'; cpu = 'cpu' }[$Mode]) }
& $exe pip sync --python $python --break-system-packages --require-hashes @opts "setup\$Mode.lock"
$synced = -not $LASTEXITCODE
if ($synced) { $env:PYTHONNOUSERSITE = '1'; & $python -s -c 'import fastapi, uvicorn, numpy, PIL, watchdog, psutil, piexif, lxml'; $synced = -not $LASTEXITCODE }
if (-not $synced) {
  if ($had) { Stop-Setup "The libraries could not be changed. IRIS should start as before. If it does not, run setup\repair.cmd." }
  Stop-Setup 'The libraries could not be installed. Start IRIS again; what is already there is kept.'
}
$ErrorActionPreference = 'Stop'
$lib = Split-Path $python                                       # IRIS never installs anything itself, so pip has no business here
Remove-Item -Recurse -Force "$lib\Lib\site-packages\pip", "$lib\Lib\site-packages\pip-*.dist-info", "$lib\Lib\ensurepip" -ErrorAction SilentlyContinue
if ($own) { Remove-Item -Recurse -Force (Join-Path $rt 'cache') -ErrorAction SilentlyContinue }
Set-Content $ready "$Mode $rev" -Encoding ascii
$env:TEMP, $env:TMP = $temp
Remove-Item -Recurse -Force (Join-Path $rt 'tmp') -ErrorAction SilentlyContinue
if ($Shortcut) { New-Shortcut }
Write-Host '  Ready.' -ForegroundColor Green
if ($Open) {
  $start = New-Object Diagnostics.ProcessStartInfo 'cmd.exe', '/c .\IRIS.cmd'
  $start.WorkingDirectory = $root; $start.WindowStyle = 'Minimized'; [Diagnostics.Process]::Start($start) | Out-Null
}
exit 0
