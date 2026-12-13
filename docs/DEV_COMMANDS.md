# ABC Translate 开发常用命令

以下命令从仓库根目录开始。Windows 本地构建需要 MSVC、Rust、LLVM/libclang、Node.js 22 和 pnpm 11。先按 [Windows 工作流](../.github/workflows/build-windows.yml) 准备运行时 DLL、FFmpeg 和 llama-helper。发布步骤见[分支差异与同步指南](UPSTREAM_SYNC.md)。

## 安装与开发

```powershell
cd frontend
pnpm install --ignore-workspace
pnpm tauri:dev
```

`tauri:dev` 使用 `http://localhost:3118` 上的 Next.js 开发服务器；修改前端通常可热更新，不需要事先运行 `pnpm build`。Rust 代码修改后由 Tauri 开发进程重新编译。首次运行前仍需准备 Tauri 所需的原生依赖和 sidecar。

端口被占用时，先在 PowerShell 中使用 `Get-NetTCPConnection -LocalPort 3118` 查找对应进程，确认用途后再处理；不要直接结束所有 Node 进程。

## 检查与构建

```powershell
# frontend 目录：前端单元测试和静态构建
pnpm test:unit
pnpm build

# 仓库根目录：Rust 工作区检查
cargo check --workspace
```

在 `frontend/` 运行 `pnpm tauri build --bundles nsis` 打包 Windows 安装程序。CI 发布见[发布指南](UPSTREAM_SYNC.md#发布-windows-安装包)。仓库根目录是 Cargo workspace，因此构建产物在根目录的 `target/` 下。

## 模型和数据

缺少默认转写或翻译模型时，可通过应用的首次启动提示或设置页面下载或导入；会议总结模型按需安装。根目录的 `download-models.ps1` 和 `download-models.sh` 是额外的 ASR 模型下载脚本，会下载不止默认模型，并非启动应用的必需步骤。

Windows 默认数据库和模型位于 `%APPDATA%\com.abctranslate.app`，默认录音位于 `%LOCALAPPDATA%\com.abctranslate.app\recordings`；用户可更改模型或录音路径。兼容旧设置的模型路径规则见[分支差异说明](UPSTREAM_SYNC.md)。
