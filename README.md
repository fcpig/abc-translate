# ABC Translate

ABC Translate 是基于 [VoxMinutes](https://github.com/Longt-audio/voxminutes) 的独立分支，面向 Windows 普通办公电脑，聚焦本地会议转写、双语字幕和录音。

专为SpaceBridge全球青年太空创新黑客松打造，助力跨国会议。

本分支沿用 [AGPL-3.0](LICENSE)，保留上游版权、许可及[第三方声明](THIRD_PARTY_NOTICES.md)。原项目说明见 [UPSTREAM.md](UPSTREAM.md)。分发安装包时应提供与该安装包对应的源码和构建脚本。模型按其各自许可证提供。

## 下载和使用

1. 从 [GitHub Releases](https://github.com/fcpig/abc-translate/releases/tag/windows-latest) 下载并安装 Windows 10/11 x64 版。
2. 首次启动时，如果缺少本地模型，在弹窗中点击「一键下载缺失模型」。中英转写使用 sherpa-onnx 官方 X-ASR 960ms INT8，翻译使用腾讯官方 Hy-MT3-1.8B Q4_K_M。首次下载合计约 1.48 GB。已有文件可在「设置 → 模型」导入或直接复用。
3. 在录音页选择麦克风和要录制的系统声音，点击开始录音。录音与转写保存在「历史记录」，可从那里重转录、搜索或导出。会议总结模型按需安装。

应用使用自己的数据目录，历史录音由用户管理。模型权重按各自许可证从发布方下载。

macOS 体验版发布后可在 [GitHub Releases](https://github.com/fcpig/abc-translate/releases) 找到，适用于 Apple Silicon 和 macOS 15.5 或更新版本。安装方式和验证状态见对应预发布说明。

开发构建参阅 [Windows 构建说明](WINDOWS_BUILD.md)。发布和同步上游参阅 [分支差异与同步指南](docs/UPSTREAM_SYNC.md)。
