[CmdletBinding()]
param(
  [string]$Version = "",
  [string]$Notes = "",
  [string]$NotesFile = "",
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

function Fail([string]$Message) {
  Write-Host "release: $Message" -ForegroundColor Red
  exit 1
}

$config = Get-Content -LiteralPath "src-tauri\tauri.conf.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$appVersion = [string]$config.version
if (-not $appVersion) { Fail "tauri.conf.json 缺少 version" }
if ($Version -and $Version -ne $appVersion) {
  Fail "参数版本 $Version 与 tauri.conf.json 的 $appVersion 不一致"
}
$Version = $appVersion

$packageVersion = (Get-Content -LiteralPath "package.json" -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($packageVersion -ne $Version) {
  Fail "package.json 是 $packageVersion，tauri.conf.json 是 $Version；请先统一版本号"
}
$cargo = Get-Content -LiteralPath "src-tauri\Cargo.toml" -Raw -Encoding UTF8
if ($cargo -notmatch ('(?m)^version\s*=\s*"' + [regex]::Escape($Version) + '"')) {
  Fail "src-tauri/Cargo.toml 的版本不是 $Version；请先统一版本号"
}

if (-not $env:TAURI_SIGNING_PRIVATE_KEY) {
  $keyPath = Join-Path $root ".keys\dingdang-updater.key"
  if (-not (Test-Path -LiteralPath $keyPath)) {
    Fail "未设置 TAURI_SIGNING_PRIVATE_KEY，也找不到 .keys\dingdang-updater.key"
  }
  $env:TAURI_SIGNING_PRIVATE_KEY = (Resolve-Path -LiteralPath $keyPath).Path
  if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
    $passwordPath = "$keyPath.password"
    if (Test-Path -LiteralPath $passwordPath) {
      $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content -LiteralPath $passwordPath -Raw -Encoding UTF8).Trim()
    }
  }
}

if (-not $SkipBuild) {
  & npm run tauri build
  if ($LASTEXITCODE -ne 0) { Fail "tauri build 失败" }
}

$resolvedNotesFile = ""
$temporaryNotesFile = ""
if ($NotesFile) {
  if (-not (Test-Path -LiteralPath $NotesFile)) { Fail "找不到更新说明文件：$NotesFile" }
  $resolvedNotesFile = (Resolve-Path -LiteralPath $NotesFile).Path
} elseif ($Notes) {
  $temporaryNotesFile = Join-Path ([System.IO.Path]::GetTempPath()) "dingdang-release-notes-$PID.txt"
  [System.IO.File]::WriteAllText($temporaryNotesFile, $Notes, (New-Object System.Text.UTF8Encoding($false)))
  $resolvedNotesFile = $temporaryNotesFile
} else {
  $defaultNotes = Join-Path $root "release-notes\$Version.md"
  if (Test-Path -LiteralPath $defaultNotes) {
    $resolvedNotesFile = (Resolve-Path -LiteralPath $defaultNotes).Path
  }
}

$collectArgs = @("scripts\collect-update.mjs", "--version", $Version)
if ($resolvedNotesFile) { $collectArgs += @("--notes-file", $resolvedNotesFile) }
try {
  & node @collectArgs
  if ($LASTEXITCODE -ne 0) { Fail "生成更新文件失败" }
} finally {
  if ($temporaryNotesFile -and (Test-Path -LiteralPath $temporaryNotesFile)) {
    Remove-Item -LiteralPath $temporaryNotesFile -Force
  }
}

# A restricted workspace can inherit a Low integrity label onto the generated
# installer; NSIS then cannot write its temporary files when launched. Reset the
# release output to the normal Medium integrity level before handing it to users.
$releaseDir = Join-Path $root "release\$Version"
if (Test-Path -LiteralPath $releaseDir) {
  & icacls.exe $releaseDir /setintegritylevel "(OI)(CI)Medium" 2>$null | Out-Null
  Get-ChildItem -LiteralPath $releaseDir -File | ForEach-Object {
    & icacls.exe $_.FullName /setintegritylevel Medium 2>$null | Out-Null
  }
}

Write-Host ""
Write-Host "已生成 release\$Version\。发布时按以下顺序上传到同名 GitHub Release："
Write-Host "  1. dingdang_${Version}_x64-setup.exe"
Write-Host "  2. dingdang_${Version}_x64-setup.exe.sig"
Write-Host "  3. latest.json（最后上传）"
Write-Host "也可以提交并推送 tag $Version，由 .github/workflows/release.yml 自动发布。"
