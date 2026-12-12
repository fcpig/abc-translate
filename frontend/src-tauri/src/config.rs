/// Application configuration constants
///
/// Centralized definitions for default models and settings.
/// Used across database initialization, import, and retranscription.

pub const X_ASR_MODEL_ID: &str = "x-asr-960ms";
pub const X_ASR_MODEL_DIR: &str =
    "sherpa-onnx-x-asr-960ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05";
pub const X_ASR_REQUIRED_FILES: &[&str] =
    &["encoder.int8.onnx", "decoder.onnx", "joiner.int8.onnx", "tokens.txt"];

// Official sherpa-onnx 960 ms, punctuation-enabled INT8 release. The FP32
// asset has a different filename and digest. The bundled decoder is decoder.onnx.
pub const X_ASR_ARCHIVE_BYTES: u64 = 133_895_831;
pub const X_ASR_ARCHIVE_SHA256: &str =
    "0a92b798bd6801c333c7ce8aebf5ba769bfe7f3f3511699a67837b2288428603";
pub const X_ASR_ARCHIVE_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-960ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2";
pub const X_ASR_ARCHIVE_MIRROR_URL: &str =
    "https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-960ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2";

/// Default translation model.
pub const DEFAULT_TRANSLATION_MODEL: &str = "hy-mt3-1.8b";

/// Translation model filename (Q4_K_M is the recommended quantization for the 1.8B model)
/// Official GGUF repo: https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF
pub const TRANSLATION_MODEL_FILENAME: &str = "Hy-MT3-1.8B-Q4_K_M.gguf";

/// Translation model download URL (HuggingFace — official Tencent Hy-MT3-1.8B-GGUF repo)
pub const TRANSLATION_MODEL_URL: &str =
    "https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/0296962/Hy-MT3-1.8B-Q4_K_M.gguf";

/// Translation model mirror download URL
pub const TRANSLATION_MODEL_MIRROR_URL: &str =
    "https://modelscope.cn/models/Tencent-Hunyuan/Hy-MT3-1.8B-GGUF/resolve/d90a5d2b61c8598c9cc313464bd74930f526fb2b/Hy-MT3-1.8B-Q4_K_M.gguf";

// === Translation inference parameters (official Hy-MT3 for 1.8B) ===
// Reference: https://huggingface.co/tencent/Hy-MT3-1.8B
pub const TRANSLATION_TEMPERATURE: f32 = 0.7;
pub const TRANSLATION_TOP_K: i32 = 20;
pub const TRANSLATION_TOP_P: f32 = 0.6;
pub const TRANSLATION_REPEAT_PENALTY: f32 = 1.05;
pub const TRANSLATION_MAX_TOKENS: i32 = 4096;
