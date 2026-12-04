# 无窗口逐帧录制

录制素材不使用桌面显示器抓取，也不使用 `canvas.captureStream()` 的实时编码。桌面抓取需要窗口前台，浏览器实时编码在高分辨率场景下可能因编码回压掉帧；这两条路径都不作为成片源。

`scripts/record-spin-canvas-cdp.py` 会启动临时的 headless Chrome，通过 CDP 注入手动时间步：每次先推进一帧 Three.js/Rapier 场景，再截取一张 1920×1080 PNG。录制结束后脚本会关闭 WebSocket、终止 Chrome 进程组并删除临时用户目录，不留下浏览器窗口或远程调试端口。

示例：

```bash
python3 scripts/record-spin-canvas-cdp.py \
  --mode standard \
  --frames 720 \
  --fps 60 \
  --duration 29.389 \
  --out-dir /Users/norman/Movies/pingpong-sim/raw/standard
```

`--mode` 可选 `standard`、`critical`、`reversal`。截图序列保存在仓库外，用本机 ffmpeg 按目标帧率编码后，再通过 HTML 播放检查画面、旁白和字幕。脚本只负责真实三维仿真画面，不生成音频，也不自动发布。

验收至少包括：PNG 为 1920×1080；序列数量等于 `--frames`；编码后的媒体用 `ffprobe` 得到目标帧率和完整帧数；全量解码无错误；抽帧能看到球、球网、两次落台和接触提示；HTML 中的 `<video>` 链接返回 HTTP 200。
