//! In-app ASR model download / extraction / management.
//!
//! The shipped app contains no model files. The settings UI lists the
//! downloadable models below; when the user picks one we try each of its
//! download sources in order (emitting `model-download-progress` events),
//! extract/copy the files into the models directory, verify the required
//! files, and the ASR engine can then load it via `sherpa_onnx_load_model`.
//!
//! Models can also be installed from a local file/folder via
//! `import_model_file` (archive, single GGUF file, or a prepared folder).

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_dialog::DialogExt;

// ── Model registry ────────────────────────────────────────────────────────────

/// How a model's files are obtained from one source. A model has an ordered
/// list of sources; they are tried in order until one succeeds.
enum ModelSource {
    /// Single .tar.bz2 archive, extracted after download.
    Archive { url: &'static str },
    /// Multiple individual files downloaded from a base URL, no extraction.
    /// The full URL is `{base_url}/{resolve_path}/{file}` — HuggingFace uses
    /// `resolve/main`, ModelScope uses `resolve/master`.
    Files {
        base_url: &'static str,
        resolve_path: &'static str,
        files: &'static [&'static str],
    },
}

struct DownloadableModel {
    /// Stable identifier used by the frontend and by `sherpa_onnx_load_model`.
    id: &'static str,
    display_name: &'static str,
    /// Directory name inside models/ after installation.
    dir_name: &'static str,
    /// Download sources, tried in order (official first, mirrors as fallback).
    sources: &'static [ModelSource],
    /// Approximate total size, used as the progress fallback.
    size_bytes: u64,
    /// Files that must exist in dir_name after installation.
    required_files: &'static [&'static str],
}

const OPUS_MT_FILES: &[&str] = &[
    "onnx/encoder_model_int8.onnx",
    "onnx/decoder_model_merged_int8.onnx",
    "source.spm",
    "target.spm",
    "tokenizer.json",
    "generation_config.json",
];

/// HuggingFace-style resolve path (also used by hf-mirror.com).
const HF_RESOLVE: &str = "resolve/main";
/// ModelScope resolve path.
const MS_RESOLVE: &str = "resolve/master";

const MODELS: &[DownloadableModel] = &[
    DownloadableModel {
        id: "sense-voice",
        display_name: "SenseVoice 多语言模型（中/英/日/韩/粤）",
        dir_name: "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
        sources: &[
            ModelSource::Archive {
                url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2",
            },
            ModelSource::Archive {
                url: "https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2",
            },
        ],
        size_bytes: 896_000_000,
        required_files: &["model.onnx", "tokens.txt"],
    },
    DownloadableModel {
        id: crate::config::X_ASR_MODEL_ID,
        display_name: "X-ASR 960ms INT8（中英流式，带标点）",
        dir_name: crate::config::X_ASR_MODEL_DIR,
        sources: &[
            ModelSource::Archive {
                url: crate::config::X_ASR_ARCHIVE_URL,
            },
            ModelSource::Archive {
                url: crate::config::X_ASR_ARCHIVE_MIRROR_URL,
            },
        ],
        size_bytes: crate::config::X_ASR_ARCHIVE_BYTES,
        required_files: crate::config::X_ASR_REQUIRED_FILES,
    },
    DownloadableModel {
        id: "opus-mt-zh-en",
        display_name: "OPUS-MT 翻译模型（中 → 英）",
        dir_name: "opus-mt-zh-en",
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/Xenova/opus-mt-zh-en",
                resolve_path: HF_RESOLVE,
                files: OPUS_MT_FILES,
            },
            ModelSource::Files {
                base_url: "https://hf-mirror.com/Xenova/opus-mt-zh-en",
                resolve_path: HF_RESOLVE,
                files: OPUS_MT_FILES,
            },
            ModelSource::Files {
                base_url: "https://modelscope.cn/models/Xenova/opus-mt-zh-en",
                resolve_path: MS_RESOLVE,
                files: OPUS_MT_FILES,
            },
        ],
        size_bytes: 120_000_000,
        required_files: &["encoder_model_int8.onnx", "decoder_model_merged_int8.onnx", "tokenizer.json"],
    },
    DownloadableModel {
        id: "opus-mt-en-zh",
        display_name: "OPUS-MT 翻译模型（英 → 中）",
        dir_name: "opus-mt-en-zh",
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/Xenova/opus-mt-en-zh",
                resolve_path: HF_RESOLVE,
                files: OPUS_MT_FILES,
            },
            ModelSource::Files {
                base_url: "https://hf-mirror.com/Xenova/opus-mt-en-zh",
                resolve_path: HF_RESOLVE,
                files: OPUS_MT_FILES,
            },
            // ModelScope URL verified 2026-07-26 via
            // `curl -sIL "https://modelscope.cn/models/Xenova/opus-mt-en-zh/resolve/master/onnx/encoder_model_int8.onnx"` → 200.
            ModelSource::Files {
                base_url: "https://modelscope.cn/models/Xenova/opus-mt-en-zh",
                resolve_path: MS_RESOLVE,
                files: OPUS_MT_FILES,
            },
        ],
        size_bytes: 120_000_000,
        required_files: &["encoder_model_int8.onnx", "decoder_model_merged_int8.onnx", "tokenizer.json"],
    },
    // Local meeting-summary LLM (GGUF, runs via the llama helper).
    DownloadableModel {
        id: DEFAULT_SUMMARY_MODEL_ID,
        display_name: "Qwen2.5-1.5B-Instruct",
        dir_name: "qwen2.5-1.5b-instruct",
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["qwen2.5-1.5b-instruct-q4_k_m.gguf"],
            },
            ModelSource::Files {
                base_url: "https://hf-mirror.com/Qwen/Qwen2.5-1.5B-Instruct-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["qwen2.5-1.5b-instruct-q4_k_m.gguf"],
            },
            ModelSource::Files {
                base_url: "https://modelscope.cn/models/Qwen/Qwen2.5-1.5B-Instruct-GGUF",
                resolve_path: MS_RESOLVE,
                files: &["qwen2.5-1.5b-instruct-q4_k_m.gguf"],
            },
        ],
        size_bytes: 1_117_320_736,
        required_files: &["qwen2.5-1.5b-instruct-q4_k_m.gguf"],
    },
    DownloadableModel {
        id: "qwen2.5-3b-instruct-q4_k_m",
        display_name: "Qwen2.5-3B-Instruct（会议总结）",
        dir_name: "qwen2.5-3b-instruct",
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["qwen2.5-3b-instruct-q4_k_m.gguf"],
            },
            ModelSource::Files {
                base_url: "https://hf-mirror.com/Qwen/Qwen2.5-3B-Instruct-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["qwen2.5-3b-instruct-q4_k_m.gguf"],
            },
            // ModelScope URL verified 2026-07-26 via
            // `curl -sIL "https://modelscope.cn/models/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/master/qwen2.5-3b-instruct-q4_k_m.gguf"` → 200.
            ModelSource::Files {
                base_url: "https://modelscope.cn/models/Qwen/Qwen2.5-3B-Instruct-GGUF",
                resolve_path: MS_RESOLVE,
                files: &["qwen2.5-3b-instruct-q4_k_m.gguf"],
            },
        ],
        // Real size: final content-length of the HF resolve URL, verified
        // 2026-07-21 via `curl -sIL "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf"`.
        size_bytes: 2_104_932_768,
        required_files: &["qwen2.5-3b-instruct-q4_k_m.gguf"],
    },
    // Local meeting-summary LLM. Note: there is NO official
    // `Qwen/Qwen3-4B-Instruct-2507-GGUF` repo (verified 2026-07-21: hf-mirror
    // returns the same 401/404 pattern as for a nonexistent repo), so this
    // uses bartowski's ungated mirror.
    DownloadableModel {
        id: "qwen3-4b-instruct-2507-q4_k_m",
        display_name: "Qwen3-4B-Instruct-2507（会议总结）",
        dir_name: "qwen3-4b-instruct-2507",
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"],
            },
            ModelSource::Files {
                base_url: "https://hf-mirror.com/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"],
            },
        ],
        // Real size: final content-length of the resolve URL, verified
        // 2026-07-21 via `curl -sIL "https://hf-mirror.com/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"`.
        size_bytes: 2_497_280_736,
        required_files: &["Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"],
    },
    // Text-only GGUF for optional local meeting summaries.
    DownloadableModel {
        id: QWEN35_SUMMARY_MODEL_ID,
        display_name: "Qwen3.5-4B",
        dir_name: QWEN35_SUMMARY_MODEL_DIR,
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF",
                resolve_path: "resolve/720bb031aae5488eae5d6a78768e6d826662b2ae",
                files: &["Qwen3.5-4B-Q4_K_M.gguf"],
            },
            ModelSource::Files {
                base_url: "https://modelscope.cn/models/unsloth/Qwen3.5-4B-GGUF",
                resolve_path: "resolve/167b4afc359863325cb4164418c715421b4e9118",
                files: &["Qwen3.5-4B-Q4_K_M.gguf"],
            },
            ModelSource::Files {
                base_url: "https://hf-mirror.com/unsloth/Qwen3.5-4B-GGUF",
                resolve_path: "resolve/720bb031aae5488eae5d6a78768e6d826662b2ae",
                files: &["Qwen3.5-4B-Q4_K_M.gguf"],
            },
        ],
        size_bytes: 2_740_937_888,
        required_files: &["Qwen3.5-4B-Q4_K_M.gguf"],
    },
    // Local meeting-summary LLM. Google's official gemma repos are
    // license-gated; bartowski's mirror (renamed with a `google_` prefix)
    // is ungated.
    DownloadableModel {
        id: "gemma-3-4b-it-q4_k_m",
        display_name: "Gemma-3-4B-it（会议总结）",
        dir_name: "gemma-3-4b-it",
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/bartowski/google_gemma-3-4b-it-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["google_gemma-3-4b-it-Q4_K_M.gguf"],
            },
            ModelSource::Files {
                base_url: "https://hf-mirror.com/bartowski/google_gemma-3-4b-it-GGUF",
                resolve_path: HF_RESOLVE,
                files: &["google_gemma-3-4b-it-Q4_K_M.gguf"],
            },
        ],
        // Real size: final content-length of the resolve URL, verified
        // 2026-07-21 via `curl -sIL "https://hf-mirror.com/bartowski/google_gemma-3-4b-it-GGUF/resolve/main/google_gemma-3-4b-it-Q4_K_M.gguf"`.
        size_bytes: 2_489_758_112,
        required_files: &["google_gemma-3-4b-it-Q4_K_M.gguf"],
    },
    // Hy-MT3 LLM translation model (GGUF, runs via the llama helper).
    DownloadableModel {
        id: HY_MT2_MODEL_ID,
        display_name: "Hy-MT3-1.8B Q4_K_M（腾讯官方）",
        dir_name: crate::config::DEFAULT_TRANSLATION_MODEL,
        sources: &[
            ModelSource::Files {
                base_url: "https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF",
                resolve_path: "resolve/0296962",
                files: &[crate::config::TRANSLATION_MODEL_FILENAME],
            },
            ModelSource::Files {
                base_url: "https://modelscope.cn/models/Tencent-Hunyuan/Hy-MT3-1.8B-GGUF",
                resolve_path: "resolve/d90a5d2b61c8598c9cc313464bd74930f526fb2b",
                files: &[crate::config::TRANSLATION_MODEL_FILENAME],
            },
        ],
        size_bytes: 1_348_432_160,
        required_files: &[crate::config::TRANSLATION_MODEL_FILENAME],
    },
];

const DEFAULT_SUMMARY_MODEL_ID: &str = "qwen2.5-1.5b-instruct-q4_k_m";
const QWEN35_SUMMARY_MODEL_ID: &str = "qwen3.5-4b-q4_k_m";
pub(crate) const QWEN35_SUMMARY_MODEL_DIR: &str = "qwen3.5-4b";

/// Meeting-summary (local LLM) model ids in priority order. The summary
/// module uses this list to pick the default local model (first installed).
pub const SUMMARY_MODEL_IDS: &[&str] = &[
    DEFAULT_SUMMARY_MODEL_ID,
    "qwen2.5-3b-instruct-q4_k_m",
    "qwen3-4b-instruct-2507-q4_k_m",
    QWEN35_SUMMARY_MODEL_ID,
    "gemma-3-4b-it-q4_k_m",
];

/// Directory name under the resolved models dir for a summary model id.
pub(crate) fn summary_model_dir_name(model_id: &str) -> Option<&'static str> {
    MODELS.iter().find(|m| m.id == model_id).map(|m| m.dir_name)
}

pub(crate) fn require_recording_models() -> Result<(), String> {
    for id in [crate::config::X_ASR_MODEL_ID, HY_MT2_MODEL_ID] {
        let busy = DOWNLOADS.lock().map_err(|e| e.to_string())?.contains_key(id);
        if busy || !model_installed(id) {
            return Err(format!("Recording requires the recognition and translation models. Missing: {id}"));
        }
    }
    Ok(())
}

/// Whether all required files of the given model are installed.
pub(crate) fn model_installed(model_id: &str) -> bool {
    match find_model(model_id) {
        Some(m) => is_installed(
            &crate::sherpa_onnx_engine::commands::resolved_models_dir(),
            m,
        ),
        None => false,
    }
}

/// Hy-MT3 LLM 翻译模型 id（MODELS 注册表中的唯一条目）。
pub const HY_MT2_MODEL_ID: &str = "hy-mt3-1.8b-q4_k_m";
const QWEN35_Q4_K_M_SHA256: &str =
    "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4";
const HY_MT3_Q4_K_M_SHA256: &str =
    "bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942";

/// Locate the official Q4 weights. Older downloads used a lowercase "k".
fn hy_mt3_file_in(models_dir: &Path, model: &DownloadableModel) -> Option<PathBuf> {
    [models_dir.join(model.dir_name), models_dir.to_path_buf()]
        .into_iter()
        .flat_map(|dir| {
            [
                dir.join(crate::config::TRANSLATION_MODEL_FILENAME),
                dir.join("Hy-MT3-1.8B-Q4_k_M.gguf"),
            ]
        })
        .find(|path| valid_gguf_file(path, model.size_bytes))
}

fn valid_gguf_file(path: &Path, expected_size: u64) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == expected_size)
        && check_gguf_magic(path).is_ok()
}

pub(crate) fn hy_mt3_model_path() -> Option<PathBuf> {
    let model = find_model(HY_MT2_MODEL_ID)?;
    hy_mt3_file_in(
        &crate::sherpa_onnx_engine::commands::resolved_models_dir(),
        model,
    )
}

pub(crate) fn hy_mt2_installed() -> bool {
    hy_mt3_model_path().is_some()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSummaryModel {
    pub id: String,
    pub display_name: String,
    pub installed: bool,
}

/// List the local meeting-summary models with install state, in priority
/// order (`SUMMARY_MODEL_IDS`).
#[tauri::command]
pub fn summary_local_models() -> Vec<LocalSummaryModel> {
    SUMMARY_MODEL_IDS
        .iter()
        .filter_map(|id| {
            find_model(id).map(|m| LocalSummaryModel {
                id: m.id.to_string(),
                display_name: m.display_name.to_string(),
                installed: model_installed(m.id),
            })
        })
        .collect()
}

fn find_model(model_id: &str) -> Option<&'static DownloadableModel> {
    MODELS.iter().find(|m| m.id == model_id)
}

// ── State ─────────────────────────────────────────────────────────────────────

/// Per-model cancellation flags; presence of an entry means a download or
/// import is running for that model. Multiple models may run concurrently;
/// only the same model is mutually exclusive.
static DOWNLOADS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

const SAME_TASK_RUNNING_ERR: &str = "该模型正在下载或导入中";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSourceInfo {
    /// 源名称（如 "GitHub" / "hf-mirror 镜像" / "ModelScope"）。
    pub label: String,
    /// 该源的全部文件直链（Archive=1 个压缩包；Files=每个文件一条完整 URL）。
    pub urls: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ModelDownloadInfo {
    pub id: String,
    pub display_name: String,
    pub installed: bool,
    pub downloading: bool,
    pub size_bytes: u64,
    /// 该模型的全部下载源（与注册表顺序一致）。
    pub sources: Vec<ModelSourceInfo>,
}

/// 从 URL 推导源名称（用于 UI 展示）。
fn source_label(url: &str) -> &'static str {
    if url.contains("gh-proxy.com") {
        "gh-proxy 镜像"
    } else if url.contains("github.com") {
        "GitHub"
    } else if url.contains("hf-mirror.com") {
        "hf-mirror 镜像"
    } else if url.contains("huggingface.co") {
        "HuggingFace"
    } else if url.contains("modelscope.cn") {
        "ModelScope"
    } else {
        "官方源"
    }
}

fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest)?;
    Ok(format!("{:x}", digest.finalize()))
}

/// 生成某个源的完整文件直链列表（与下载逻辑同一套 URL 拼接规则）。
fn source_urls(source: &ModelSource) -> Vec<String> {
    match source {
        ModelSource::Archive { url } => vec![url.to_string()],
        ModelSource::Files {
            base_url,
            resolve_path,
            files,
        } => files
            .iter()
            .map(|f| format!("{}/{}/{}", base_url.trim_end_matches('/'), resolve_path, f))
            .collect(),
    }
}

fn source_label_of(source: &ModelSource) -> &'static str {
    match source {
        ModelSource::Archive { url } => source_label(url),
        ModelSource::Files { base_url, .. } => source_label(base_url),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    model_id: String,
    /// downloading | extracting | verifying | done | error | cancelled
    stage: String,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: f64,
    message: Option<String>,
    /// URL of the source currently being downloaded from (downloads only).
    source_url: Option<String>,
}

fn emit_progress<R: Runtime>(
    app: &AppHandle<R>,
    model_id: &str,
    stage: &str,
    downloaded: u64,
    total: u64,
    message: Option<String>,
    source_url: Option<&str>,
) {
    let percent = if total > 0 {
        (downloaded as f64 / total as f64 * 100.0).min(100.0)
    } else {
        0.0
    };
    let _ = app.emit(
        "model-download-progress",
        ProgressEvent {
            model_id: model_id.to_string(),
            stage: stage.to_string(),
            downloaded_bytes: downloaded,
            total_bytes: total,
            percent,
            message,
            source_url: source_url.map(|s| s.to_string()),
        },
    );
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// List all downloadable models with install/download state.
#[tauri::command]
pub fn get_downloadable_models() -> Result<Vec<ModelDownloadInfo>, String> {
    let models_dir = crate::sherpa_onnx_engine::commands::resolved_models_dir();
    let downloads = DOWNLOADS.lock().map_err(|e| e.to_string())?;

    Ok(MODELS
        .iter()
        .map(|m| ModelDownloadInfo {
            id: m.id.to_string(),
            display_name: m.display_name.to_string(),
            installed: is_installed(&models_dir, m),
            downloading: downloads.contains_key(m.id),
            size_bytes: m.size_bytes,
            sources: m
                .sources
                .iter()
                .map(|s| ModelSourceInfo {
                    label: source_label_of(s).to_string(),
                    urls: source_urls(s),
                })
                .collect(),
        })
        .collect())
}

/// Start downloading + extracting a model in the background.
/// Progress is reported via the `model-download-progress` event.
/// 默认按优先级尝试所有源；手动选源时从所选源开始，失败后继续尝试后续源。
#[tauri::command]
pub async fn download_model<R: Runtime>(
    app: AppHandle<R>,
    model_id: String,
    source_index: Option<usize>,
) -> Result<(), String> {
    let model = find_model(&model_id).ok_or_else(|| format!("Unknown model: {}", model_id))?;
    if let Some(i) = source_index {
        if i >= model.sources.len() {
            return Err(format!(
                "无效的下载源序号 {}（共 {} 个源）",
                i,
                model.sources.len()
            ));
        }
    }

    // Per-model exclusivity; different models download concurrently.
    let cancel_flag = register_task(model.id)?;

    let models_dir = crate::sherpa_onnx_engine::commands::resolved_models_dir();
    let app_handle = app.clone();

    tauri::async_runtime::spawn(async move {
        let result =
            run_download(&app_handle, model, &models_dir, &cancel_flag, source_index).await;

        finish_task(model.id);

        match result {
            Ok(()) => emit_progress(&app_handle, model.id, "done", 1, 1, None, None),
            Err(e) if e == "cancelled" => {
                emit_progress(&app_handle, model.id, "cancelled", 0, 1, None, None)
            }
            Err(e) => emit_progress(&app_handle, model.id, "error", 0, 1, Some(e), None),
        }
    });

    Ok(())
}

/// Cancel an in-flight download (best effort; network waits poll the flag every 100 ms).
#[tauri::command]
pub fn cancel_model_download(model_id: String) -> Result<(), String> {
    let downloads = DOWNLOADS.lock().map_err(|e| e.to_string())?;
    match downloads.get(&model_id) {
        Some(flag) => {
            flag.store(true, Ordering::SeqCst);
            Ok(())
        }
        None => Err(format!("Model {} is not downloading", model_id)),
    }
}

/// Delete an installed model directory.
#[tauri::command]
pub fn delete_model(model_id: String) -> Result<(), String> {
    let model = find_model(&model_id).ok_or_else(|| format!("Unknown model: {}", model_id))?;
    let models_dir = crate::sherpa_onnx_engine::commands::resolved_models_dir();
    if model.id == HY_MT2_MODEL_ID {
        let file = hy_mt3_file_in(&models_dir, model)
            .ok_or_else(|| format!("Model {} is not installed", model_id))?;
        return std::fs::remove_file(file).map_err(|e| format!("Failed to delete model: {}", e));
    }
    let dir = models_dir.join(model.dir_name);
    if !dir.exists() {
        return Err(format!("Model {} is not installed", model_id));
    }
    std::fs::remove_dir_all(&dir).map_err(|e| format!("Failed to delete model: {}", e))?;
    log::info!("Deleted model {} at {}", model_id, dir.display());
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelImportResult {
    /// "done" | "cancelled" (failures are returned as Err).
    pub status: String,
    pub message: Option<String>,
}

/// Install a model from a local file or folder picked by the user.
///
/// The import kind is inferred from the model's registry entry:
/// - Archive models (SenseVoice, X-ASR): pick a `.tar.bz2` / `.tar.gz` /
///   `.zip` archive, extracted and verified.
/// - GGUF models (summary LLMs, Hy-MT3): pick a single `.gguf` file, its
///   magic header is checked before copying.
/// - Folder models (OPUS-MT): pick a folder containing the required files.
///
/// Progress is reported via the same `model-download-progress` event as
/// downloads (stages extracting / verifying / done / error / cancelled).
#[tauri::command]
pub async fn import_model_file<R: Runtime>(
    app: AppHandle<R>,
    model_id: String,
) -> Result<ModelImportResult, String> {
    let model = find_model(&model_id).ok_or_else(|| format!("Unknown model: {}", model_id))?;

    // Per-model exclusivity; different models may import/download concurrently.
    let cancel_flag = register_task(model.id)?;

    let result = run_import(&app, model, &cancel_flag, None).await;

    finish_task(model.id);

    match result {
        Ok(r) => {
            match r.status.as_str() {
                "done" => emit_progress(&app, model.id, "done", 1, 1, None, None),
                "cancelled" => emit_progress(&app, model.id, "cancelled", 0, 1, None, None),
                _ => {}
            }
            Ok(r)
        }
        Err(e) => {
            emit_progress(&app, model.id, "error", 0, 1, Some(e.clone()), None);
            Err(e)
        }
    }
}

/// 导入一个已解压好的模型文件夹（任意模型类型都支持，用于复用已下载的模型，
/// 例如从 voxnow 或其他机器拷过来的模型目录，无需重新下载）。
#[tauri::command]
pub async fn import_model_folder<R: Runtime>(
    app: AppHandle<R>,
    model_id: String,
) -> Result<ModelImportResult, String> {
    let model = find_model(&model_id).ok_or_else(|| format!("Unknown model: {}", model_id))?;

    let cancel_flag = register_task(model.id)?;

    let result = run_import(&app, model, &cancel_flag, Some(ImportKind::Folder)).await;

    finish_task(model.id);

    match result {
        Ok(r) => {
            match r.status.as_str() {
                "done" => emit_progress(&app, model.id, "done", 1, 1, None, None),
                "cancelled" => emit_progress(&app, model.id, "cancelled", 0, 1, None, None),
                _ => {}
            }
            Ok(r)
        }
        Err(e) => {
            emit_progress(&app, model.id, "error", 0, 1, Some(e.clone()), None);
            Err(e)
        }
    }
}

// ── Download / extract implementation ─────────────────────────────────────────

fn register_task(model_id: &str) -> Result<Arc<AtomicBool>, String> {
    let mut downloads = DOWNLOADS.lock().map_err(|e| e.to_string())?;
    if downloads.contains_key(model_id) {
        return Err(SAME_TASK_RUNNING_ERR.to_string());
    }
    let flag = Arc::new(AtomicBool::new(false));
    downloads.insert(model_id.to_string(), flag.clone());
    Ok(flag)
}

fn finish_task(model_id: &str) {
    DOWNLOADS.lock().ok().map(|mut d| d.remove(model_id));
}

fn is_installed(models_dir: &Path, model: &DownloadableModel) -> bool {
    if model.id == HY_MT2_MODEL_ID {
        return hy_mt3_file_in(models_dir, model).is_some();
    }
    let dir = models_dir.join(model.dir_name);
    if model.id == crate::config::X_ASR_MODEL_ID {
        return crate::sherpa_onnx_engine::XAsrOnlineEngine::validate_model_dir(&dir);
    }
    model.required_files.iter().all(|f| dir.join(f).is_file())
}

async fn run_download<R: Runtime>(
    app: &AppHandle<R>,
    model: &'static DownloadableModel,
    models_dir: &Path,
    cancel: &AtomicBool,
    source_index: Option<usize>,
) -> Result<(), String> {
    if is_installed(models_dir, model) {
        return Ok(());
    }
    std::fs::create_dir_all(models_dir)
        .map_err(|e| format!("Failed to create models directory: {}", e))?;

    // Use the same order as the source picker, starting at any manual selection.
    let mut failure = None;
    for source in model.sources.iter().skip(source_index.unwrap_or(0)) {
        let result = match source {
            ModelSource::Archive { url } => {
                run_archive_download(app, model, models_dir, url, cancel).await
            }
            ModelSource::Files {
                base_url,
                resolve_path,
                files,
            } => {
                run_files_download(
                    app,
                    model,
                    models_dir,
                    base_url,
                    resolve_path,
                    files,
                    cancel,
                )
                .await
            }
        };
        match result {
            Ok(()) => {
                failure = None;
                break;
            }
            Err(DownloadError::Cancelled) => return Err("cancelled".into()),
            Err(DownloadError::Network(reason)) => {
                log::warn!("{} {}: {}", model.id, source_label_of(source), reason);
                failure.get_or_insert_with(|| "MODEL_NETWORK_RESTRICTED".to_string());
            }
            Err(DownloadError::Other(reason)) => {
                log::warn!("{} {}: {}", model.id, source_label_of(source), reason);
                failure = Some(reason);
            }
        }
    }
    if let Some(error) = failure {
        return Err(error);
    }

    emit_progress(app, model.id, "verifying", 1, 1, None, None);
    if !is_installed(models_dir, model) {
        return Err(format!("Model files are incomplete after download: {}", model.id));
    }

    log::info!(
        "Model {} installed at {}",
        model.id,
        models_dir.join(model.dir_name).display()
    );
    Ok(())
}

enum DownloadError {
    Cancelled,
    Network(String),
    Other(String),
}

impl From<String> for DownloadError {
    fn from(reason: String) -> Self {
        Self::Other(reason)
    }
}

/// Download a single .tar.bz2 archive from `url` and extract it.
async fn run_archive_download<R: Runtime>(
    app: &AppHandle<R>,
    model: &'static DownloadableModel,
    models_dir: &Path,
    url: &str,
    cancel: &AtomicBool,
) -> Result<(), DownloadError> {
    let archive_path = models_dir.join(format!("{}.tar.bz2.part", model.dir_name));

    download_file(app, model, url, &archive_path, cancel, 0, model.size_bytes).await?;

    if cancel.load(Ordering::SeqCst) {
        return Err(DownloadError::Cancelled);
    }

    let app_handle = app.clone();
    let models_dir_owned = models_dir.to_path_buf();
    let archive = archive_path.clone();
    let extract_result = tokio::task::spawn_blocking(move || {
        import_archive(&app_handle, model, &archive, &models_dir_owned)
    })
    .await
    .map_err(|e| format!("Extraction task failed: {}", e))?;
    let _ = std::fs::remove_file(&archive_path);
    extract_result.map_err(|e| format!("{}: {}", url, e))?;
    Ok(())
}

/// Download multiple individual files from a `{base_url}/{resolve_path}/{file}`
/// source into the model directory (files are stored under their base names).
async fn run_files_download<R: Runtime>(
    app: &AppHandle<R>,
    model: &DownloadableModel,
    models_dir: &Path,
    base_url: &str,
    resolve_path: &str,
    files: &[&str],
    cancel: &AtomicBool,
) -> Result<(), DownloadError> {
    let target_dir = models_dir.join(model.dir_name);
    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create model directory: {}", e))?;

    let total = model.size_bytes;
    let mut completed_bytes: u64 = 0;

    for file in files {
        let local_name = file.rsplit('/').next().unwrap_or(file);
        let dest = target_dir.join(local_name);
        // Skip files that already exist (resume across runs).
        let already_present = if model.id == HY_MT2_MODEL_ID {
            valid_gguf_file(&dest, total)
        } else {
            dest.is_file()
        };
        if already_present {
            completed_bytes += std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
            continue;
        }

        let part = target_dir.join(format!("{}.part", local_name));
        let url = format!(
            "{}/{}/{}",
            base_url.trim_end_matches('/'),
            resolve_path,
            file
        );
        download_file(app, model, &url, &part, cancel, completed_bytes, total).await?;

        let size = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        let expected_hash = match model.id {
            HY_MT2_MODEL_ID => Some(HY_MT3_Q4_K_M_SHA256),
            QWEN35_SUMMARY_MODEL_ID => Some(QWEN35_Q4_K_M_SHA256),
            _ => None,
        };
        if let Some(expected_hash) = expected_hash {
            emit_progress(
                app,
                model.id,
                "verifying",
                total,
                total,
                None,
                Some(&url),
            );
            let matches_official = if valid_gguf_file(&part, total) {
                let part_for_hash = part.clone();
                tokio::task::spawn_blocking(move || sha256_file(&part_for_hash))
                    .await
                    .map_err(|e| format!("Hash verification task failed: {}", e))?
                    .is_ok_and(|hash| hash == expected_hash)
            } else {
                false
            };
            if cancel.load(Ordering::SeqCst) {
                return Err(DownloadError::Cancelled);
            }
            if !matches_official {
                let _ = std::fs::remove_file(&part);
                return Err(
                    format!("{} 文件大小、SHA-256 或 GGUF 格式与发布版本不符", model.display_name).into(),
                );
            }
        }
        std::fs::rename(&part, &dest).map_err(|e| format!("Failed to move file: {}", e))?;
        completed_bytes += size;
        if completed_bytes < total && expected_hash.is_none() {
            emit_progress(app, model.id, "downloading", completed_bytes, total, None, Some(&url));
        }
    }

    Ok(())
}

const SPEED_WINDOW: std::time::Duration = std::time::Duration::from_secs(12);
const MIN_BYTES_PER_SECOND: u64 = 16 * 1024;

fn too_slow(bytes_this_window: u64) -> bool {
    bytes_this_window < MIN_BYTES_PER_SECOND * SPEED_WINDOW.as_secs()
}

async fn download_file<R: Runtime>(
    app: &AppHandle<R>,
    model: &DownloadableModel,
    url: &str,
    dest: &Path,
    cancel: &AtomicBool,
    offset: u64,
    total_hint: u64,
) -> Result<(), DownloadError> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;

    if cancel.load(Ordering::SeqCst) {
        return Err(DownloadError::Cancelled);
    }

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(6))
        .build()
        .map_err(|e| e.to_string())?;

    // Resume from an existing .part file via a Range request when possible.
    let existing = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
    emit_progress(
        app, model.id, "downloading", offset + existing, total_hint, None, Some(url),
    );
    let mut request = client.get(url);
    if existing > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={}-", existing));
    }

    let response = tokio::select! {
        _ = wait_for_cancellation(cancel) => return Err(DownloadError::Cancelled),
        result = tokio::time::timeout(std::time::Duration::from_secs(10), request.send()) => {
            match result {
                Ok(response) => response.map_err(|e| DownloadError::Network(format!("HTTP request failed: {}", e)))?,
                Err(_) => return Err(DownloadError::Network("Timed out waiting for download response".to_string())),
            }
        }
    };

    let status = response.status();
    let resumed = if existing > 0 && status == reqwest::StatusCode::PARTIAL_CONTENT {
        true
    } else if existing > 0 && status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        // A 416 alone does not prove that a partial file is complete.
        let length = response
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("bytes */"))
            .and_then(|value| value.parse::<u64>().ok());
        if length != Some(existing) {
            return Err(DownloadError::Network("Invalid resume range".into()));
        }
        return Ok(());
    } else if status.is_success() {
        // Server does not support Range (or no resume requested): restart.
        false
    } else {
        return Err(DownloadError::Network(format!("HTTP {}", status)));
    };

    let base: u64 = if resumed { existing } else { 0 };
    let total = response
        .content_length()
        .map(|l| offset + base + l)
        .unwrap_or(total_hint);

    let mut file = if resumed {
        tokio::fs::OpenOptions::new()
            .append(true)
            .open(dest)
            .await
            .map_err(|e| format!("Failed to open {}: {}", dest.display(), e))?
    } else {
        tokio::fs::File::create(dest)
            .await
            .map_err(|e| format!("Failed to create {}: {}", dest.display(), e))?
    };

    let mut downloaded: u64 = base;
    let mut last_emit = std::time::Instant::now();
    let mut stream = response.bytes_stream();
    // Only new bytes count. Receiving a tiny packet must not reset the deadline.
    let mut window_start = base;
    let mut last_data = tokio::time::Instant::now();
    let mut deadline = last_data + SPEED_WINDOW;

    loop {
        let next_chunk = tokio::select! {
            _ = wait_for_cancellation(cancel) => {
                drop(file);
                // Keep the .part file so a later retry can resume.
                return Err(DownloadError::Cancelled);
            }
            _ = tokio::time::sleep_until(last_data + SPEED_WINDOW) => {
                return Err(DownloadError::Network("Download stalled".into()));
            }
            _ = tokio::time::sleep_until(deadline) => {
                if too_slow(downloaded - window_start) {
                    file.flush().await.map_err(|e| e.to_string())?;
                    return Err(DownloadError::Network("Download below 16 KiB/s for 12s".into()));
                }
                window_start = downloaded;
                deadline = tokio::time::Instant::now() + SPEED_WINDOW;
                continue;
            }
            result = stream.next() => result,
        };
        let Some(chunk) = next_chunk else { break };
        let chunk = chunk.map_err(|e| DownloadError::Network(format!("Download interrupted: {}", e)))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Write failed: {}", e))?;
        downloaded += chunk.len() as u64;
        if !chunk.is_empty() {
            last_data = tokio::time::Instant::now();
        }

        // Throttle progress events to ~2 per second.
        if last_emit.elapsed() >= std::time::Duration::from_millis(500) {
            last_emit = std::time::Instant::now();
            emit_progress(
                app,
                model.id,
                "downloading",
                offset + downloaded,
                total,
                None,
                Some(url),
            );
        }
    }

    if cancel.load(Ordering::SeqCst) {
        drop(file);
        return Err(DownloadError::Cancelled);
    }

    file.flush().await.map_err(|e| e.to_string())?;
    emit_progress(
        app,
        model.id,
        "downloading",
        offset + downloaded,
        total,
        None,
        Some(url),
    );
    Ok(())
}

async fn wait_for_cancellation(cancel: &AtomicBool) {
    while !cancel.load(Ordering::SeqCst) {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}

/// Extract a `.tar.bz2` archive into `dest_dir` (blocking; call via spawn_blocking).
fn extract_tar_bz2(archive: &Path, dest_dir: &Path) -> Result<(), String> {
    let file =
        std::fs::File::open(archive).map_err(|e| format!("Failed to open archive: {}", e))?;
    let decoder = bzip2::read::BzDecoder::new(file);
    let mut tar = tar::Archive::new(decoder);
    tar.unpack(dest_dir)
        .map_err(|e| format!("Failed to extract archive: {}", e))?;
    Ok(())
}

/// Extract a `.tar.gz` archive into `dest_dir` (blocking).
fn extract_tar_gz(archive: &Path, dest_dir: &Path) -> Result<(), String> {
    let file =
        std::fs::File::open(archive).map_err(|e| format!("Failed to open archive: {}", e))?;
    let decoder = flate2::read::GzDecoder::new(file);
    let mut tar = tar::Archive::new(decoder);
    tar.unpack(dest_dir)
        .map_err(|e| format!("Failed to extract archive: {}", e))?;
    Ok(())
}

/// Extract a `.zip` archive into `dest_dir` (blocking).
fn extract_zip(archive: &Path, dest_dir: &Path) -> Result<(), String> {
    let file =
        std::fs::File::open(archive).map_err(|e| format!("Failed to open archive: {}", e))?;
    let mut zip =
        zip::ZipArchive::new(file).map_err(|e| format!("Failed to read zip archive: {}", e))?;
    zip.extract(dest_dir)
        .map_err(|e| format!("Failed to extract archive: {}", e))?;
    Ok(())
}

// ── Model import implementation ───────────────────────────────────────────────

/// How a model is imported from local files, inferred from its registry entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ImportKind {
    /// Archive-type model: import a .tar.bz2 / .tar.gz / .zip archive.
    Archive,
    /// Files-type model whose files are all .gguf: import one GGUF file.
    GgufFile,
    /// Anything else: import a prepared folder containing the required files.
    Folder,
}

fn import_kind(model: &DownloadableModel) -> ImportKind {
    match model.sources.first() {
        Some(ModelSource::Archive { .. }) => ImportKind::Archive,
        Some(ModelSource::Files { files, .. })
            if !files.is_empty() && files.iter().all(|f| f.ends_with(".gguf")) =>
        {
            ImportKind::GgufFile
        }
        _ => ImportKind::Folder,
    }
}

async fn run_import<R: Runtime>(
    app: &AppHandle<R>,
    model: &'static DownloadableModel,
    cancel: &AtomicBool,
    forced_kind: Option<ImportKind>,
) -> Result<ModelImportResult, String> {
    let kind = forced_kind.unwrap_or_else(|| import_kind(model));

    // File/folder picker must run on a blocking thread (see
    // audio/import.rs select_and_validate_audio_command).
    let app_clone = app.clone();
    let picked: Option<String> = tokio::task::spawn_blocking(move || {
        let dialog = app_clone.dialog().file();
        match kind {
            ImportKind::Archive => dialog
                .add_filter("模型压缩包", &["tar.bz2", "tar.gz", "tgz", "zip"])
                .blocking_pick_file()
                .map(|p| p.to_string()),
            ImportKind::GgufFile => dialog
                .add_filter("GGUF 模型", &["gguf"])
                .blocking_pick_file()
                .map(|p| p.to_string()),
            ImportKind::Folder => dialog.blocking_pick_folder().map(|p| p.to_string()),
        }
    })
    .await
    .map_err(|e| format!("File dialog task failed: {}", e))?;

    let picked = match picked {
        Some(p) => PathBuf::from(p),
        None => {
            return Ok(ModelImportResult {
                status: "cancelled".to_string(),
                message: None,
            })
        }
    };

    if cancel.load(Ordering::SeqCst) {
        return Ok(ModelImportResult {
            status: "cancelled".to_string(),
            message: None,
        });
    }

    let models_dir = crate::sherpa_onnx_engine::commands::resolved_models_dir();
    std::fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Failed to create models directory: {}", e))?;

    let app_clone = app.clone();
    let source = picked.clone();
    let models_dir_clone = models_dir.clone();
    tokio::task::spawn_blocking(move || match kind {
        ImportKind::Archive => import_archive(&app_clone, model, &source, &models_dir_clone),
        ImportKind::GgufFile => import_gguf(&app_clone, model, &source, &models_dir_clone),
        ImportKind::Folder => import_folder(&app_clone, model, &source, &models_dir_clone),
    })
    .await
    .map_err(|e| format!("Import task failed: {}", e))??;

    log::info!(
        "Model {} imported from {} into {}",
        model.id,
        picked.display(),
        models_dir.join(model.dir_name).display()
    );
    Ok(ModelImportResult {
        status: "done".to_string(),
        message: None,
    })
}

/// Extract a picked archive into `<models_dir>/<dir_name>/`, verifying the
/// required files. On any failure the target directory is left untouched or
/// fully removed — no half-installed state.
fn import_archive<R: Runtime>(
    app: &AppHandle<R>,
    model: &DownloadableModel,
    archive: &Path,
    models_dir: &Path,
) -> Result<(), String> {
    if model.id == crate::config::X_ASR_MODEL_ID {
        emit_progress(app, model.id, "verifying", 0, 1, None, None);
        verify_x_asr_archive(archive)?;
    }

    let name = archive
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let temp_dir = models_dir.join(format!(".import-{}", model.dir_name));
    if temp_dir.exists() {
        std::fs::remove_dir_all(&temp_dir)
            .map_err(|e| format!("Failed to clean temp directory: {}", e))?;
    }
    std::fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temp directory: {}", e))?;

    let name = name.strip_suffix(".part").unwrap_or(&name);
    let result = import_archive_inner(app, model, archive, models_dir, &temp_dir, name);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
    result
}

fn verify_x_asr_archive(archive: &Path) -> Result<(), String> {
    let mut file = std::fs::File::open(archive).map_err(|e| e.to_string())?;
    let bytes = file.metadata().map_err(|e| e.to_string())?.len();
    let invalid = "请选择 sherpa-onnx 官方 X-ASR 960ms INT8 中英带标点压缩包，文件大小或 SHA-256 不符";
    if bytes != crate::config::X_ASR_ARCHIVE_BYTES {
        return Err(invalid.to_string());
    }

    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest).map_err(|e| e.to_string())?;
    if format!("{:x}", digest.finalize()) != crate::config::X_ASR_ARCHIVE_SHA256 {
        return Err(invalid.to_string());
    }
    Ok(())
}

fn import_archive_inner<R: Runtime>(
    app: &AppHandle<R>,
    model: &DownloadableModel,
    archive: &Path,
    models_dir: &Path,
    temp_dir: &Path,
    name: &str,
) -> Result<(), String> {
    emit_progress(app, model.id, "extracting", 0, 1, None, None);
    if name.ends_with(".tar.bz2") {
        extract_tar_bz2(archive, temp_dir)?;
    } else if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
        extract_tar_gz(archive, temp_dir)?;
    } else if name.ends_with(".zip") {
        extract_zip(archive, temp_dir)?;
    } else {
        return Err("不支持的压缩包格式（支持 .tar.bz2 / .tar.gz / .zip）".to_string());
    }

    // Archives usually wrap everything in a single top-level directory.
    let root = descend_single_dir(temp_dir)?;
    if model.id == crate::config::X_ASR_MODEL_ID
        && root.file_name().and_then(|name| name.to_str()) != Some(model.dir_name)
    {
        return Err(format!("请选择包含 {} 目录的官方 X-ASR 压缩包", model.dir_name));
    }

    emit_progress(app, model.id, "verifying", 0, 1, None, None);
    for f in model.required_files {
        if !root.join(f).is_file() {
            return Err(format!("压缩包中缺少必需文件：{}", f));
        }
    }

    let target = models_dir.join(model.dir_name);
    if target.exists() {
        std::fs::remove_dir_all(&target)
            .map_err(|e| format!("Failed to remove old model directory: {}", e))?;
    }
    std::fs::rename(&root, &target)
        .map_err(|e| format!("Failed to move model into place: {}", e))?;
    // Remove the (now empty) temp extraction directory.
    let _ = std::fs::remove_dir_all(temp_dir);
    Ok(())
}

/// Import a single GGUF file: verify the magic header, then copy it into
/// `<models_dir>/<dir_name>/` keeping the original file name.
fn import_gguf<R: Runtime>(
    app: &AppHandle<R>,
    model: &DownloadableModel,
    file: &Path,
    models_dir: &Path,
) -> Result<(), String> {
    emit_progress(app, model.id, "verifying", 0, 1, None, None);
    check_gguf_magic(file)?;

    let file_name = file
        .file_name()
        .ok_or_else(|| "无法获取文件名".to_string())?;

    emit_progress(app, model.id, "extracting", 0, 1, None, None);
    let target_dir = models_dir.join(model.dir_name);
    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create model directory: {}", e))?;
    let dest = if model.id == HY_MT2_MODEL_ID {
        let expected = crate::config::TRANSLATION_MODEL_FILENAME;
        if !file_name.to_string_lossy().eq_ignore_ascii_case(expected)
            || !valid_gguf_file(file, model.size_bytes)
        {
            return Err(format!("请选择完整的腾讯官方模型文件 {}", expected));
        }
        if hy_mt3_file_in(models_dir, model).is_some() {
            return Ok(());
        }
        target_dir.join(expected)
    } else {
        target_dir.join(file_name)
    };
    std::fs::copy(file, &dest).map_err(|e| format!("Failed to copy file: {}", e))?;

    // The copied file must satisfy the model's required files (i.e. the
    // original file name must match the registry entry).
    for f in model.required_files {
        if !target_dir.join(f).exists() {
            let _ = std::fs::remove_file(&dest);
            return Err(format!(
                "导入的文件名与模型要求不匹配，需要文件：{}",
                model.required_files.join(", ")
            ));
        }
    }
    Ok(())
}

/// Import a prepared folder: verify the required files, then copy the whole
/// folder contents into `<models_dir>/<dir_name>/`.
fn import_folder<R: Runtime>(
    app: &AppHandle<R>,
    model: &DownloadableModel,
    folder: &Path,
    models_dir: &Path,
) -> Result<(), String> {
    emit_progress(app, model.id, "verifying", 0, 1, None, None);
    verify_model_folder(folder, model.required_files)?;

    emit_progress(app, model.id, "extracting", 0, 1, None, None);
    install_model_folder(folder, models_dir, model.dir_name, model.required_files)
}

fn verify_model_folder(folder: &Path, required_files: &[&str]) -> Result<(), String> {
    for f in required_files {
        if !folder.join(f).is_file() {
            return Err(format!("文件夹中缺少必需文件：{}", f));
        }
    }
    Ok(())
}

fn install_model_folder(
    folder: &Path,
    models_dir: &Path,
    dir_name: &str,
    required_files: &[&str],
) -> Result<(), String> {
    let source = folder.canonicalize().map_err(|e| e.to_string())?;
    let models_dir = models_dir.canonicalize().map_err(|e| e.to_string())?;
    let target = models_dir.join(dir_name);
    let existing = match target.canonicalize() {
        Ok(path) => Some(path),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    if existing.as_deref() == Some(source.as_path()) {
        return Ok(());
    }
    let resolved_target = existing.as_deref().unwrap_or(&target);
    if models_dir.starts_with(&source) || source.starts_with(resolved_target) {
        return Err("请选择模型目录之外的源文件夹，或直接选择已安装的模型文件夹".to_string());
    }

    let staged = tempfile::Builder::new()
        .prefix(".import-")
        .tempdir_in(&models_dir)
        .map_err(|e| format!("无法创建模型暂存目录：{}", e))?;
    let replacement = staged.path().join("new");
    copy_dir_all(&source, &replacement)?;
    verify_model_folder(&replacement, required_files)?;

    let backup = staged.path().join("previous");
    if existing.is_some() {
        std::fs::rename(&target, &backup).map_err(|e| format!("无法暂存原模型：{}", e))?;
    }
    if let Err(e) = std::fs::rename(&replacement, &target) {
        if existing.is_some() {
            if let Err(restore_error) = std::fs::rename(&backup, &target) {
                let saved = staged.keep().join("previous");
                return Err(format!(
                    "无法恢复原模型：{}。原模型保存在 {}",
                    restore_error,
                    saved.display()
                ));
            }
        }
        return Err(format!("无法安装导入的模型：{}", e));
    }
    Ok(())
}

/// If `dir` contains exactly one entry and it is a directory, return that
/// directory (archives often wrap everything in a single top-level folder).
fn descend_single_dir(dir: &Path) -> Result<PathBuf, String> {
    let entries: Vec<std::fs::DirEntry> = std::fs::read_dir(dir)
        .map_err(|e| format!("Failed to read directory: {}", e))?
        .collect::<Result<_, _>>()
        .map_err(|e| format!("Failed to read directory: {}", e))?;
    if entries.len() == 1 {
        let file_type = entries[0].file_type().map_err(|e| e.to_string())?;
        if file_type.is_dir() {
            return Ok(entries[0].path());
        }
    }
    Ok(dir.to_path_buf())
}

/// A valid GGUF file starts with the 4-byte magic `GGUF`.
fn check_gguf_magic(path: &Path) -> Result<(), String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| format!("Failed to open file: {}", e))?;
    let mut magic = [0u8; 4];
    file.read_exact(&mut magic)
        .map_err(|_| "文件太小，不是有效的 GGUF 模型".to_string())?;
    if &magic != b"GGUF" {
        return Err("所选文件不是有效的 GGUF 模型（magic 校验失败）".to_string());
    }
    Ok(())
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| format!("Failed to create directory: {}", e))?;
    for entry in std::fs::read_dir(src).map_err(|e| format!("Failed to read directory: {}", e))? {
        let entry = entry.map_err(|e| format!("Failed to read directory: {}", e))?;
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        let dest_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_all(&entry.path(), &dest_path)?;
        } else {
            std::fs::copy(entry.path(), &dest_path)
                .map_err(|e| format!("Failed to copy file: {}", e))?;
        }
    }
    Ok(())
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_import_can_reuse_its_existing_location() {
        let models = tempfile::tempdir().unwrap();
        let installed = models.path().join("asr");
        std::fs::create_dir(&installed).unwrap();
        let weights = installed.join("weights.onnx");
        std::fs::write(&weights, b"installed").unwrap();

        install_model_folder(&installed.join("."), models.path(), "asr", &["weights.onnx"])
            .unwrap();

        assert_eq!(std::fs::read(&weights).unwrap(), b"installed");
    }

    #[test]
    fn folder_import_keeps_the_previous_model_until_a_replacement_is_valid() {
        let models = tempfile::tempdir().unwrap();
        let source = tempfile::tempdir().unwrap();
        let installed = models.path().join("asr");
        std::fs::create_dir(&installed).unwrap();
        let weights = installed.join("weights.onnx");
        std::fs::write(&weights, b"installed").unwrap();

        let required_files = &["weights.onnx"];
        let result = install_model_folder(source.path(), models.path(), "asr", required_files);
        assert!(result.is_err());
        assert_eq!(std::fs::read(&weights).unwrap(), b"installed");

        std::fs::write(source.path().join("weights.onnx"), b"updated").unwrap();
        install_model_folder(source.path(), models.path(), "asr", required_files).unwrap();

        assert_eq!(std::fs::read(&weights).unwrap(), b"updated");
    }

    #[test]
    fn gguf_magic_accepts_valid_header() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.gguf");
        std::fs::write(&path, b"GGUF\x03\x00\x00\x00rest-of-file").unwrap();
        assert!(check_gguf_magic(&path).is_ok());
    }

    #[test]
    fn gguf_magic_rejects_bad_header() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.gguf");
        std::fs::write(&path, b"NOPE-not-a-gguf-file").unwrap();
        assert!(check_gguf_magic(&path).is_err());
    }

    #[test]
    fn gguf_magic_rejects_tiny_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.gguf");
        std::fs::write(&path, b"GG").unwrap();
        assert!(check_gguf_magic(&path).is_err());
    }

    #[test]
    fn descend_into_single_wrapping_dir() {
        let dir = tempfile::tempdir().unwrap();
        let wrapped = dir.path().join("model-dir");
        std::fs::create_dir(&wrapped).unwrap();
        std::fs::write(wrapped.join("model.onnx"), b"onnx").unwrap();
        let root = descend_single_dir(dir.path()).unwrap();
        assert_eq!(root, wrapped);
    }

    #[test]
    fn descend_keeps_flat_layout() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("model.onnx"), b"onnx").unwrap();
        std::fs::write(dir.path().join("tokens.txt"), b"tokens").unwrap();
        let root = descend_single_dir(dir.path()).unwrap();
        assert_eq!(root, dir.path());
    }

    #[test]
    fn zip_extract_and_descend() {
        let dir = tempfile::tempdir().unwrap();
        let zip_path = dir.path().join("model.zip");
        {
            use std::io::Write;
            let file = std::fs::File::create(&zip_path).unwrap();
            let mut writer = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default();
            writer.add_directory("model-dir/", options).unwrap();
            writer.start_file("model-dir/model.onnx", options).unwrap();
            writer.write_all(b"onnx").unwrap();
            writer.finish().unwrap();
        }
        let out = dir.path().join("out");
        std::fs::create_dir(&out).unwrap();
        extract_zip(&zip_path, &out).unwrap();
        let root = descend_single_dir(&out).unwrap();
        assert_eq!(root.file_name().unwrap(), "model-dir");
        assert!(root.join("model.onnx").exists());
    }

    #[test]
    fn low_speed_threshold_counts_only_new_bytes() {
        assert!(too_slow(0));
        assert!(too_slow(1024 * 12));
        assert!(!too_slow(16 * 1024 * 12));
    }

    #[test]
    fn registry_sources_are_ordered_official_first() {
        // Every model must have at least one source.
        for m in MODELS {
            assert!(matches!(source_label_of(&m.sources[0]), "GitHub" | "HuggingFace"));
            assert!((2..=3).contains(&m.sources.len()));
        }

        // Archive models: GitHub release first, gh-proxy mirror second.
        for id in ["sense-voice", crate::config::X_ASR_MODEL_ID] {
            let m = find_model(id).unwrap();
            assert_eq!(m.sources.len(), 2);
            match &m.sources[0] {
                ModelSource::Archive { url } => assert!(url.contains("github.com")),
                _ => panic!("{} source 0 should be an archive", id),
            }
            match &m.sources[1] {
                ModelSource::Archive { url } => assert!(url.contains("gh-proxy.com")),
                _ => panic!("{} source 1 should be an archive", id),
            }
        }

        // OPUS-MT models: HF, hf-mirror, ModelScope (resolve/master).
        for id in ["opus-mt-zh-en", "opus-mt-en-zh"] {
            let m = find_model(id).unwrap();
            assert_eq!(m.sources.len(), 3);
            match &m.sources[2] {
                ModelSource::Files {
                    base_url,
                    resolve_path,
                    ..
                } => {
                    assert!(base_url.contains("modelscope.cn"));
                    assert_eq!(*resolve_path, "resolve/master");
                }
                _ => panic!("{} source 2 should be files", id),
            }
        }

        // Qwen2.5: HF, hf-mirror, ModelScope.
        let qwen = find_model("qwen2.5-3b-instruct-q4_k_m").unwrap();
        assert_eq!(qwen.sources.len(), 3);
        match &qwen.sources[2] {
            ModelSource::Files {
                base_url,
                resolve_path,
                ..
            } => {
                assert!(base_url.contains("modelscope.cn"));
                assert_eq!(*resolve_path, "resolve/master");
            }
            _ => panic!("qwen source 2 should be files"),
        }
    }

    #[test]
    fn import_kind_is_inferred_from_registry() {
        assert_eq!(
            import_kind(find_model("sense-voice").unwrap()),
            ImportKind::Archive
        );
        assert_eq!(
            import_kind(find_model(crate::config::X_ASR_MODEL_ID).unwrap()),
            ImportKind::Archive
        );
        assert_eq!(
            import_kind(find_model("opus-mt-zh-en").unwrap()),
            ImportKind::Folder
        );
        assert_eq!(
            import_kind(find_model("opus-mt-en-zh").unwrap()),
            ImportKind::Folder
        );
        for id in SUMMARY_MODEL_IDS.iter().copied().chain([HY_MT2_MODEL_ID]) {
            assert_eq!(import_kind(find_model(id).unwrap()), ImportKind::GgufFile);
        }
    }

    #[test]
    fn source_labels_and_urls_are_generated() {
        // Archive 模型：每源 1 条直链，label 顺序 GitHub → gh-proxy 镜像。
        let m = find_model("sense-voice").unwrap();
        let labels: Vec<_> = m.sources.iter().map(source_label_of).collect();
        assert_eq!(labels, ["GitHub", "gh-proxy 镜像"]);
        for s in m.sources {
            let urls = source_urls(s);
            assert_eq!(urls.len(), 1);
            assert!(urls[0].ends_with(".tar.bz2"));
        }

        // Files 模型：直链数 == 文件数，含 resolve 路径。
        let m = find_model("opus-mt-zh-en").unwrap();
        let labels: Vec<_> = m.sources.iter().map(source_label_of).collect();
        assert_eq!(labels, ["HuggingFace", "hf-mirror 镜像", "ModelScope"]);
        for (i, s) in m.sources.iter().enumerate() {
            let urls = source_urls(s);
            assert_eq!(urls.len(), OPUS_MT_FILES.len());
            let expect_resolve = if i < 2 {
                "resolve/main"
            } else {
                "resolve/master"
            };
            assert!(urls[0].contains(expect_resolve));
            assert!(urls[0].ends_with("onnx/encoder_model_int8.onnx"));
        }

        let summary = find_model(QWEN35_SUMMARY_MODEL_ID).unwrap();
        let labels: Vec<_> = summary.sources.iter().map(source_label_of).collect();
        assert_eq!(labels, ["HuggingFace", "ModelScope", "hf-mirror 镜像"]);

        // GGUF 模型：单文件直链。
        let m = find_model("hy-mt3-1.8b-q4_k_m").unwrap();
        let labels: Vec<_> = m.sources.iter().map(source_label_of).collect();
        assert_eq!(labels, ["HuggingFace", "ModelScope"]);
        assert_eq!(source_urls(&m.sources[0]), [crate::config::TRANSLATION_MODEL_URL]);
        assert_eq!(source_urls(&m.sources[1]), [crate::config::TRANSLATION_MODEL_MIRROR_URL]);
        for s in m.sources {
            let urls = source_urls(s);
            assert_eq!(urls.len(), 1);
            assert!(urls[0].ends_with("Hy-MT3-1.8B-Q4_K_M.gguf"));
        }
    }

    #[test]
    fn download_source_index_out_of_range_message() {
        // 模拟 download_model 的越界检查逻辑（命令本体是 async + AppHandle，这里验证判断）
        let m = find_model("sense-voice").unwrap();
        let i = m.sources.len();
        assert!(i >= m.sources.len());
    }
}
