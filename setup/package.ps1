# Makes the release files from a commit: the package people download, the full source, and their checksums.
#   setup\package.ps1 [-Ref v0.9.0] [-Out ..\dist]
# Only committed files are read, so the same commit gives the same bytes.
param([string]$Ref = 'HEAD', [string]$Out = (Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'dist'))
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$version = [regex]::Match((git -C $root show "${Ref}:iris/__init__.py" | Out-String), '\d+\.\d+\.\d+').Value
if (-not $version) { throw "No version found in $Ref" }
New-Item -ItemType Directory -Force $Out | Out-Null
$app = "iris-moirai-$version-windows.zip"; $src = "iris-moirai-$version-source.zip"
$skip = '.gitattributes', '.gitignore', 'tests', 'docs/media', 'setup/dev.txt', 'setup/package.ps1', 'CONTRIBUTING.md', 'README.md' | ForEach-Object { ":(exclude)$_" }
$start = 'Open IRIS.cmd. The first start asks before it downloads anything.', '', 'Help: docs\install.md   Privacy: docs\privacy.md', 'https://github.com/MetzeVanDeus/iris-moirai', '' -join "`r`n"
git -C $root archive --format=zip --prefix=IRIS/ "--add-virtual-file=IRIS/Start here.txt:$start" -o (Join-Path $Out $app) $Ref -- . @skip
if ($LASTEXITCODE) { throw 'git archive failed' }
git -C $root archive --format=zip "--prefix=iris-moirai-$version/" -o (Join-Path $Out $src) $Ref
if ($LASTEXITCODE) { throw 'git archive failed' }
$lines = foreach ($f in $app, $src) { '{0}  {1}' -f (Get-FileHash (Join-Path $Out $f) -Algorithm SHA256).Hash.ToLower(), $f }
[IO.File]::WriteAllText((Join-Path $Out 'SHA256SUMS'), ($lines -join "`n") + "`n")
$lines
