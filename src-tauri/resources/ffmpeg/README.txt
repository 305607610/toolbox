把 ffmpeg.exe 和 ffprobe.exe 放在这个目录，安装包就会自带转码引擎。

也可以从命令行运行（Windows PowerShell）：

  powershell -ExecutionPolicy Bypass -File scripts\prepare-ffmpeg.ps1

脚本会从 PATH 找到 ffmpeg/ffprobe 并复制到这里。

没有随包 ffmpeg 时，应用会继续查找 PATH；只要系统里装有 ffmpeg，
“保留原格式”和“转码”都能正常工作。