# ABC Translate

ABC Translate 是基于 [VoxMinutes](https://github.com/Longt-audio/voxminutes) 的独立分支，支持 Windows 和 Apple Silicon Mac，聚焦本地会议转写、双语字幕和录音。

专为SpaceBridge全球青年太空创新黑客松打造，帮助大家跨国组队完成项目。

本分支沿用 [AGPL-3.0](LICENSE)，保留上游版权、许可及[第三方声明](THIRD_PARTY_NOTICES.md)。原项目说明见 [UPSTREAM.md](UPSTREAM.md)。分发安装包时应提供与该安装包对应的源码和构建脚本。模型按其各自许可证提供。

## 下载和使用

| 平台 | 安装方式 |
| --- | --- |
| Windows 10/11 x64 | 在 [Windows 下载页](https://github.com/fcpig/abc-translate/releases/latest) 下载 `x64-setup.exe` 并运行。 |
| macOS 15.5 及以上，Apple Silicon | 打开 [Mac 下载页](https://github.com/fcpig/abc-translate/releases/latest)，下载 DMG，将应用拖入「应用程序」。此版本尚未经 Apple 公证，校验和权限说明见发布页。 |

从 1.0.0 起，两个平台使用同一版本号，分别提供安装包。可在「设置 → 关于 → 检查更新」查看当前平台的新版本。

录音时清空屏幕只影响当前显示。停止后可在历史记录中查看完整转写。从历史记录中删除条目会保留本地音频和转写文件。如需清理磁盘，请另外删除对应的录音文件夹。

1. 首次启动时自动下载缺失的转写和翻译模型。可取消下载，在「设置 → 模型」[重试下载或手动导入已有文件](README.zh-CN.md#手动安装默认模型)。默认使用 X-ASR 960ms INT8 中英转写和 Hy-MT3-1.8B Q4_K_M 翻译，两者合计约 1.48 GB。会议总结模型按需安装。
2. 按系统提示授予录音权限。建议先试录一小段，在「历史记录」里回放，确认能听到麦克风和系统声音。历史记录也支持重转录、搜索和导出。

在「历史记录」中单独删除一条记录会移除数据库里的条目，录音目录中的音频和转写文件仍会保留。模型权重按各自许可证从发布方下载。

开发构建参阅 [Windows 构建说明](WINDOWS_BUILD.md)。发布和同步上游参阅 [分支差异与同步指南](docs/UPSTREAM_SYNC.md)。
