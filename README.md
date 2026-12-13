# ABC Translate

为 SpaceBridge 全球青年太空创新黑客松的跨国团队打造。开会时，ABC Translate 在本地实时转写中英文对话，显示双语字幕。会后，搜一个词就能找到原文、译文和对应的录音。

已有数十名真实用户参与测试并提供反馈。我们根据反馈持续改进使用细节。

## [下载最新版](https://github.com/fcpig/abc-translate/releases/latest)

| 系统 | 安装方式 |
| --- | --- |
| Windows 10 / 11（x64） | 下载以 `x64-setup.exe` 结尾的安装程序并运行。 |
| macOS 15.5 及以上（Apple Silicon） | 打开 `.dmg`，将应用拖入「应用程序」。Mac 版尚未经 Apple 公证，首次打开请参阅发布页说明。 |

## 第一次开会

1. **准备模型**　首次启动会下载缺少的转写和翻译模型，合计约 1.48 GB。两个模型就绪后即可录音，会议总结模型可按需安装。
2. **试录回放**　按提示授予权限，录一小段并保存。在「历史记录」回放，确认能听到自己和对方的声音。
3. **保存会议**　清屏不会删除转写。停止录音后选择「保存」保留音频和文字，选择「不保存」会永久删除本次内容。

<details>
<summary>下载中断或已有模型？手动安装默认模型</summary>

打开「设置 → 模型」，重试下载或导入以下文件。

- **中英转写**　下载 [X-ASR 960ms INT8 官方压缩包](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-960ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2)，导入完整压缩包。
- **翻译**　下载 [Hy-MT3-1.8B Q4_K_M 官方文件](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/0296962/Hy-MT3-1.8B-Q4_K_M.gguf)或使用 [ModelScope 备用源](https://modelscope.cn/models/Tencent-Hunyuan/Hy-MT3-1.8B-GGUF/resolve/d90a5d2b61c8598c9cc313464bd74930f526fb2b/Hy-MT3-1.8B-Q4_K_M.gguf)，导入 GGUF 文件。

</details>

## 查找和导出

在「历史记录」打开一条录音，输入中文或英文关键词。搜索框会显示匹配的片段数，原文和译文中的关键词会高亮。点击时间戳回听，按 `Esc` 清空搜索。

搜索只筛选当前视图。复制、总结和导出仍使用完整内容。支持导出 MP3 音频、双语 TXT、SRT 字幕和 Markdown。

## 开发与许可

ABC Translate 基于 [VoxMinutes](https://github.com/Longt-audio/voxminutes)，沿用 [AGPL-3.0](LICENSE) 并保留上游版权。模型按各自许可证提供。

[开发与构建](docs/DEV_COMMANDS.md) · [分支差异与发布](docs/UPSTREAM_SYNC.md) · [第三方声明](legal/THIRD_PARTY_NOTICES.md) · [反馈问题](https://github.com/fcpig/abc-translate/issues)
