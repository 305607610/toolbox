param(
  [string]$Ffmpeg = "",
  [string]$Ffprobe = ""
)

$target = Join-Path $PSScriptRoot "..\src-tauri\resources\ffmpeg"
New-Item -ItemType Directory -Force -Path $target | Out-Null

if (-not $Ffmpeg) {
  $command = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
  if (-not $command) {
    Write-Error "PATH 中找不到 ffmpeg.exe；请先安装 ffmpeg，或用 -Ffmpeg 指定路径。"
    exit 1
  }
  $Ffmpeg = $command.Source
}

if (-not $Ffprobe) {
  $candidate = Join-Path (Split-Path $Ffmpeg) "ffprobe.exe"
  if (Test-Path $candidate) {
    $Ffprobe = $candidate
  }
}

Copy-Item $Ffmpeg (Join-Path $target "ffmpeg.exe") -Force
Write-Host "已复制 ffmpeg.exe"

if ($Ffprobe -and (Test-Path $Ffprobe)) {
  Copy-Item $Ffprobe (Join-Path $target "ffprobe.exe") -Force
  Write-Host "已复制 ffprobe.exe"
} else {
  Write-Warning "未找到 ffprobe.exe；转码可用，但进度与时长信息会缺失。"
}

Write-Host "目标目录：$target"