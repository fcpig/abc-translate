# ABC Translate 分支差异与同步指南

上游是 [Longt-audio/voxminutes](https://github.com/Longt-audio/voxminutes)，本分支从 `46ce972` 分出，接近上游 `v0.2.2`。本项目的 `origin` 为 `fcpig/abc-translate`，`upstream` 为上游源码仓库。[UPSTREAM.md](../UPSTREAM.md) 保存原项目说明，面向 ABC Translate 用户的安装和使用入口是 [README.md](../README.md)。

## 有意保留的分支差异

| 范围 | 当前行为与实现位置 |
| --- | --- |
| 产品标识与数据 | 产品名、安装包、图标、悬浮球、托盘、启动提示和日志改为 ABC Translate，主界面、播放器与字幕控件使用紫色强调色。Tauri ID 为 `com.abctranslate.app`，Windows 模型和 SQLite 默认在 `%APPDATA%\com.abctranslate.app`，默认录音在 `%LOCALAPPDATA%\com.abctranslate.app\recordings`。`voxminutes` 配置键或内部标识有部分保留以减小上游合并冲突，其中自定义模型路径仍读 `%APPDATA%\voxminutes\models_dir.json`。入口为 `tauri.conf.json`、`bundle_paths.rs`、`recording_preferences.rs`、`diagnostics.rs` 和 `generate-icon.py`。 |
| 云端和账户 | 主界面、设置和 IPC 注册停用上游自营远程 ASR/翻译/总结入口、账户充值、兑换、计费和反馈等服务。主流程不需要账户。部分未挂载的界面、IPC 包装和远程实现仍留在源码中。合并上游时重点核查 `AppShell.tsx`、设置页、`services/ipc.ts` 和 `lib.rs` 的命令注册。 |
| 朗读 | 移除文字朗读页面和独立 TTS Rust 后端。原有的前端路由辅助代码和单测仍在，应用没有朗读入口。 |
| 转写 | 直播默认使用 sherpa-onnx 的中英流式 X-ASR 960ms 带标点 INT8。官方压缩包正好 133,895,831 字节，应用和脚本按官方 SHA-256 校验。模型实际加载 `encoder.int8.onnx`、`decoder.onnx`、`joiner.int8.onnx`、`tokens.txt`。保留 SenseVoice 等上游本地路径以及旧记录的模型 ID 兼容。核查 `config.rs`、`model_download.rs`、`sherpa_onnx_engine`、录音和重转录入口。 |
| 翻译 | 默认腾讯官方 Hy-MT3-1.8B `Q4_K_M` GGUF，文件 1,348,432,160 字节。保留内部 `hymt2` 引擎键用于兼容既有设置。OPUS-MT 继续按需可选。翻译模型入口改为原翻译页的模型弹窗和设置页，资源路径和本地推理调整集中在 `translation`、`llama-helper` 和 `bundle_paths.rs`。 |
| 会议总结 | 主流程使用本地 GGUF，界面默认选择 Unsloth 量化的 Qwen3.5-4B `Q4_K_M`，模型可选安装，保留其他已注册的本地模型。对话、结果展示和导出继续使用上游历史记录的入口。模型、提示词及停止条件见 `model_download.rs`、`summary/local.rs` 和 `summaryModelStore.ts`。 |
| 安装引导与模型管理 | 打开应用后，缺少默认识别或翻译模型就提示下载。只请求缺失文件，按实际模型显示总量，两项全缺约 1.48 GB。可稍后处理，或去设置导入。应用复用现有模型目录、下载进度和镜像回退。重复导入当前模型文件夹会复用现有文件，新的文件夹先验证再替换。 |
| 录音与历史 | 保留上游的录音、屏幕悬浮字幕、暂停恢复、导入、重转录、合并、历史搜索和导出。分支调整过默认录音目录、模型 ID、录音页待机布局、音量监测、音频测试入口及导出菜单。早期分支的 30 天自动清理已移除，保留 `20261210000000_recording_access.sql` 的原字节用于既有数据库迁移兼容。不要删除或重写已发布迁移。 |
| 录音 AAC 编码 | 本分支在 `audio/encode.rs` 和 `audio/incremental_saver.rs` 的录音分片及最终合并中显式使用 `-aac_coder fast`。Windows 的 FFmpeg 9.1 默认编码模式曾对实际录音停滞，导致保存卡在 90%；同一录音改用 fast 后合并及解码成功。输出仍为 AAC/MP4，但音质可能略有差异。同步上游录音编码逻辑或升级 FFmpeg 时保留该设置，或先复现并验证上游替代修复；需复测完整录音保存及恢复。 |
| 构建与分发 | Windows 10/11 x64 使用 GitHub Actions 生成 NSIS 安装包，设置「关于」从分支的 GitHub Release 检查 Windows 更新。分支为上游已有的 macOS 平台代码增加独立的 ARM64 体验版构建。两种安装包的发布页均链接对应的源码提交。沿用 AGPL-3.0 和原项目署名。 |

## 发布 Windows 安装包

把通过验证的提交推送到 GitHub 后，运行 **Actions → Build Windows (nsis) → Run workflow**，选择 `release`。GitHub 的 Windows runner 准备原生 DLL、编译 `llama-helper` 和 Tauri、打包 NSIS，并上传到 [Windows Release](https://github.com/fcpig/abc-translate/releases/tag/windows-latest)。`dev` 写入单独的预发布。安装包保持轻量，权重由应用下载到模型目录。公开发布前核对安装包实际对应的提交，以及下载、启动、录音和本地转写。

## 构建 macOS ARM64 体验版

工作流合入默认分支后，在 **Actions → Build macOS ARM64 preview → Run workflow** 选择要构建的分支。默认上传 DMG、校验值和 FFmpeg 源码到 Actions Artifacts。勾选 `publish_preview` 时，校验成功后会创建独立的 GitHub 预发布，供体验者下载。安装包使用 ad-hoc 签名，面向 Apple Silicon 和 macOS 15.5 或更新版本。

0.6.0 体验版的专用分支 `macos-preview/0.6.0` 在推送后自动构建，通过校验后仅上传 Actions 构建产物，不自动发布。

同步上游时复核 [macOS workflow](../.github/workflows/build-macos.yml)、[构建脚本](../frontend/scripts/build-macos-preview.sh) 和 [Tauri 平台配置](../frontend/src-tauri/tauri.macos.conf.json)。构建脚本编译 FFmpeg 和 `llama-helper`，让 Sherpa 和 OPUS-MT 使用随包携带的同一份 ONNX Runtime，再对整个应用签名。升级 Sherpa/ORT 时重新核对归档哈希、动态库文件名、ORT API 版本和最低系统版本，并复测本地转写、OPUS-MT 与录音保存。

CI 校验安装包结构、签名、推理库加载和 FFmpeg AAC 编解码。麦克风、系统声音、字幕和完整会议流程由体验者在真机验证。体验版更新从 GitHub 预发布手动下载。

## 同步上游

1. 先保留当前分支并 `git fetch upstream`，用 `git merge-base HEAD upstream/main` 与 `git diff $(git merge-base HEAD upstream/main)..HEAD` 找出分叉和本地改动。当前说明的初始分叉为 `46ce972`。
2. 合并时优先保留上游通用录音、历史、导出和组件实现。按上表重放分支需要的设置、模型、服务和发布差异。重点复核 IPC 命令名、模型目录优先级和历史数据库迁移。
3. 用现有权重验证首次启动缺两个、缺一个、已安装三种状态，再检查停止录音、回放、重转录和导出。新增的模型或下载源先用发布方资产的文件名、字节数、SHA-256 检查，再更新代码和文档。
4. 同步完成后更新本页，记录新的上游基线、保留的差异和已完成的验证。
