# ABC Translate 中文说明

Windows 和 macOS 的下载、安装及使用说明统一维护在 [README.md](README.md)。本项目基于 [VoxMinutes](https://github.com/Longt-audio/voxminutes)，沿用 [AGPL-3.0](LICENSE)。上游历史资料保存在 [UPSTREAM.md](UPSTREAM.md)，功能差异见[同步指南](docs/UPSTREAM_SYNC.md)。

## 手动安装默认模型

打开「设置 → 模型」确认应用当前使用的模型目录。已有对应文件时可以直接复用。

- **中英转写**　下载 [X-ASR 960ms INT8 官方压缩包](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-960ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2)，在设置中导入。手动解压时，将完整的 `sherpa-onnx-x-asr-960ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05` 子目录放入模型目录。
- **翻译**　下载 [Hy-MT3-1.8B Q4_K_M 官方文件](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/0296962/Hy-MT3-1.8B-Q4_K_M.gguf)或使用 [ModelScope 备用源](https://modelscope.cn/models/Tencent-Hunyuan/Hy-MT3-1.8B-GGUF/resolve/d90a5d2b61c8598c9cc313464bd74930f526fb2b/Hy-MT3-1.8B-Q4_K_M.gguf)。将 `Hy-MT3-1.8B-Q4_K_M.gguf` 放入模型目录或其中的 `hy-mt3-1.8b` 子目录。
