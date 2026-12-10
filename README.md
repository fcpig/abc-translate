# ABC Translate

ABC Translate 是基于 [VoxMinutes](https://github.com/Longt-audio/voxminutes) 的独立分支，面向 Windows 普通办公电脑，聚焦本地会议转写、双语字幕和录音。

本分支沿用 [AGPL-3.0](LICENSE)，保留上游版权、许可及[第三方声明](THIRD_PARTY_NOTICES.md)。原项目说明见 [UPSTREAM.md](UPSTREAM.md)。分发安装包时应提供与该安装包对应的源码和构建脚本。模型按其各自许可证提供。

本分支的改动包括 ABC Translate 产品标识、简化模型下载、本地推理和翻译线程限制。上游录音、字幕和会议记录功能作为实现基础。默认翻译模型为腾讯 Hy-MT3-1.8B Q4_K_M，识别模型为 X-ASR 480 ms。应用内会议保存到独立目录，连续 30 天未打开的会议会清理音频和文字。导出文件由用户管理。

开发构建参阅 [Windows 构建说明](WINDOWS_BUILD.md)。
