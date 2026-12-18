use crate::domains::telemetry::{self as db, LlmUsageLog, NewLlmUsageLog};
use crate::paths;
#[cfg(feature = "local-llm")]
use mistralrs::{
    Constraint, DeviceMapSetting, GgufModelBuilder, Model, RequestBuilder, StopTokens,
    TextMessageRole,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::future::Future;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const LLM_DOWNLOAD_PROGRESS_EVENT: &str = "llm-download-progress";
pub const LLM_USAGE_RECORDED_EVENT: &str = "llm-usage-recorded";
pub const LLMS_SUBDIR: &str = "llms";
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(120);
#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
const IDLE_UNLOAD_DURATION: Duration = Duration::from_secs(300);
const DEFAULT_MODEL_ID: &str = "qwen3-4b-instruct-2507";
const MAX_AI_SLUG_LENGTH: usize = 80;
const MAX_DESCRIPTION_CHARS: usize = 1500;
const QWEN3_LLGUIDANCE_EOS_STOP_TOKEN: &str = "<|endoftext|>";

pub const LLM_TASK_BRANCH_TITLE: &str = "branch_title";
pub const LLM_TASK_COMMIT_SUMMARY: &str = "commit_summary";
pub const LLM_TASK_CREATE_PR: &str = "create_pr";
pub const LLM_TASK_UPDATE_PR_DESCRIPTION: &str = "update_pr_description";

const MAX_TOKENS_BRANCH_TITLE: usize = 64;
const MAX_TOKENS_COMMIT_SUMMARY: usize = 128;
const MAX_TOKENS_CREATE_PR: usize = 2048;
const MAX_TOKENS_UPDATE_PR_DESCRIPTION: usize = 2048;
const MAX_TOKENS_DEFAULT: usize = 1024;
const INFERENCE_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy)]
pub struct LlmModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub filename: &'static str,
    pub download_url: &'static str,
    pub expected_size_bytes: u64,
    pub sha256: &'static str,
    pub json_schema_stop_tokens: &'static [&'static str],
}

pub const SUPPORTED_MODELS: &[LlmModelSpec] = &[LlmModelSpec {
    id: DEFAULT_MODEL_ID,
    name: "Qwen3-4B-Instruct-2507",
    description: "Fast 4B local model (Q4_K_M GGUF) for short tasks like branch naming and summarization.",
    filename: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    download_url: "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    expected_size_bytes: 2_497_281_120,
    sha256: "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
    json_schema_stop_tokens: &[QWEN3_LLGUIDANCE_EOS_STOP_TOKEN],
}];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmModelInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub filename: String,
    pub expected_size_bytes: u64,
    pub sha256: String,
    pub status: String,
    pub installed_bytes: Option<u64>,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub local_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmDownloadProgress {
    pub model_id: String,
    pub model_name: String,
    pub status: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub error: Option<String>,
}

pub trait LlmEventSink: Send + Sync + 'static {
    fn on_download_progress(&self, payload: LlmDownloadProgress);
    fn on_usage_recorded(&self);
}

pub type LlmBoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone)]
pub struct LlmCompletionMetrics {
    pub cold_load: bool,
    pub model_load_ms: i64,
    pub inference_ms: i64,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct LlmCompletionOutput {
    pub text: String,
    pub metrics: LlmCompletionMetrics,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
pub enum LlmCompletionErrorKind {
    Load,
    Inference,
    Timeout,
    Disabled,
}

#[derive(Debug, Clone)]
pub struct LlmCompletionError {
    pub kind: LlmCompletionErrorKind,
    pub message: String,
    pub metrics: LlmCompletionMetrics,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LlmRequestConfig {
    pub max_tokens: usize,
    pub timeout: Duration,
    pub enable_thinking: Option<bool>,
    pub stop_tokens: Vec<String>,
}

impl LlmRequestConfig {
    pub fn for_task(spec: &LlmModelSpec, task_type: &str, has_json_schema: bool) -> Self {
        let max_tokens = match task_type {
            LLM_TASK_BRANCH_TITLE => MAX_TOKENS_BRANCH_TITLE,
            LLM_TASK_COMMIT_SUMMARY => MAX_TOKENS_COMMIT_SUMMARY,
            LLM_TASK_CREATE_PR => MAX_TOKENS_CREATE_PR,
            LLM_TASK_UPDATE_PR_DESCRIPTION => MAX_TOKENS_UPDATE_PR_DESCRIPTION,
            _ => MAX_TOKENS_DEFAULT,
        };
        let (enable_thinking, stop_tokens) = if has_json_schema {
            (
                Some(false),
                spec.json_schema_stop_tokens
                    .iter()
                    .map(|tok| (*tok).to_string())
                    .collect(),
            )
        } else {
            (None, Vec::new())
        };
        Self {
            max_tokens,
            timeout: INFERENCE_TIMEOUT,
            enable_thinking,
            stop_tokens,
        }
    }
}

#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
async fn run_with_inference_timeout<T, E, Fut>(
    timeout: Duration,
    cold_load: bool,
    model_load_ms: i64,
    fut: Fut,
) -> Result<(T, i64), LlmCompletionError>
where
    Fut: Future<Output = Result<T, E>>,
    E: std::fmt::Display,
{
    let inference_start = Instant::now();
    match tokio::time::timeout(timeout, fut).await {
        Ok(Ok(value)) => Ok((value, inference_start.elapsed().as_millis() as i64)),
        Ok(Err(err)) => Err(LlmCompletionError {
            kind: LlmCompletionErrorKind::Inference,
            message: err.to_string(),
            metrics: LlmCompletionMetrics {
                cold_load,
                model_load_ms,
                inference_ms: inference_start.elapsed().as_millis() as i64,
                prompt_tokens: None,
                completion_tokens: None,
            },
        }),
        Err(_) => Err(LlmCompletionError {
            kind: LlmCompletionErrorKind::Timeout,
            message: format!("Local LLM inference timed out after {}s", timeout.as_secs()),
            metrics: LlmCompletionMetrics {
                cold_load,
                model_load_ms,
                inference_ms: inference_start.elapsed().as_millis() as i64,
                prompt_tokens: None,
                completion_tokens: None,
            },
        }),
    }
}

#[cfg(feature = "local-llm")]
fn build_mistral_request(
    system_prompt: &str,
    user_prompt: &str,
    json_schema: Option<&serde_json::Value>,
    config: &LlmRequestConfig,
) -> RequestBuilder {
    let mut builder = RequestBuilder::new()
        .add_message(TextMessageRole::System, system_prompt)
        .add_message(TextMessageRole::User, user_prompt)
        .set_sampler_max_len(config.max_tokens);

    if let Some(enable_thinking) = config.enable_thinking {
        builder = builder.enable_thinking(enable_thinking);
    }
    if !config.stop_tokens.is_empty() {
        builder = builder.set_sampler_stop_toks(StopTokens::Seqs(config.stop_tokens.clone()));
    }
    if let Some(schema) = json_schema {
        builder = builder.set_constraint(Constraint::JsonSchema(schema.clone()));
    }

    builder
}

pub trait LlmInferenceBackend: Send + Sync {
    fn is_enabled(&self) -> bool {
        true
    }

    fn complete<'a>(
        &'a self,
        model_dir: &'a Path,
        spec: &'static LlmModelSpec,
        system_prompt: &'a str,
        user_prompt: &'a str,
        json_schema: Option<&'a serde_json::Value>,
        request_config: &'a LlmRequestConfig,
    ) -> LlmBoxFuture<'a, Result<LlmCompletionOutput, LlmCompletionError>>;

    fn invalidate_model(&self) -> LlmBoxFuture<'_, ()>;
}

#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
struct LoadedEngineState<M> {
    model: Option<Arc<M>>,
    active_requests: usize,
    generation: u64,
}

impl<M> Default for LoadedEngineState<M> {
    fn default() -> Self {
        Self {
            model: None,
            active_requests: 0,
            generation: 0,
        }
    }
}

#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
struct ActiveRequestGuard<M: Send + Sync + 'static> {
    model: Arc<M>,
    state: Arc<Mutex<LoadedEngineState<M>>>,
    idle_unload_duration: Duration,
}

#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
impl<M: Send + Sync + 'static> ActiveRequestGuard<M> {
    fn model(&self) -> &Arc<M> {
        &self.model
    }
}

impl<M: Send + Sync + 'static> Drop for ActiveRequestGuard<M> {
    fn drop(&mut self) {
        let schedule_gen = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            guard.active_requests = guard.active_requests.saturating_sub(1);
            if guard.active_requests == 0 && guard.model.is_some() {
                guard.generation = guard.generation.wrapping_add(1);
                Some(guard.generation)
            } else {
                None
            }
        };

        if let Some(expected_gen) = schedule_gen
            && let Ok(handle) = tokio::runtime::Handle::try_current()
        {
            let state_for_timer = Arc::clone(&self.state);
            let delay = self.idle_unload_duration;
            handle.spawn(async move {
                tokio::time::sleep(delay).await;
                let mut guard = state_for_timer.lock().unwrap_or_else(|e| e.into_inner());
                if guard.active_requests == 0 && guard.generation == expected_gen {
                    guard.model = None;
                }
            });
        }
    }
}

#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
struct LoadedEngine<M> {
    state: Arc<Mutex<LoadedEngineState<M>>>,
    load_lock: tokio::sync::Mutex<()>,
    idle_unload_duration: Duration,
}

#[cfg_attr(not(any(feature = "local-llm", test)), allow(dead_code))]
impl<M: Send + Sync + 'static> LoadedEngine<M> {
    fn new(idle_unload_duration: Duration) -> Self {
        Self {
            state: Arc::new(Mutex::new(LoadedEngineState::default())),
            load_lock: tokio::sync::Mutex::new(()),
            idle_unload_duration,
        }
    }

    fn try_acquire_existing(&self) -> Option<ActiveRequestGuard<M>> {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let model = Arc::clone(guard.model.as_ref()?);
        guard.active_requests += 1;
        guard.generation = guard.generation.wrapping_add(1);
        Some(ActiveRequestGuard {
            model,
            state: Arc::clone(&self.state),
            idle_unload_duration: self.idle_unload_duration,
        })
    }

    async fn get_or_load<F, Fut>(
        &self,
        loader: F,
    ) -> Result<(ActiveRequestGuard<M>, bool, i64), String>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<M, String>>,
    {
        let load_start = Instant::now();
        if let Some(lease) = self.try_acquire_existing() {
            return Ok((lease, false, load_start.elapsed().as_millis() as i64));
        }

        let _load_guard = self.load_lock.lock().await;
        if let Some(lease) = self.try_acquire_existing() {
            return Ok((lease, false, load_start.elapsed().as_millis() as i64));
        }

        let built = loader().await?;
        let arc_model = Arc::new(built);
        let lease = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            guard.model = Some(Arc::clone(&arc_model));
            guard.active_requests += 1;
            guard.generation = guard.generation.wrapping_add(1);
            ActiveRequestGuard {
                model: arc_model,
                state: Arc::clone(&self.state),
                idle_unload_duration: self.idle_unload_duration,
            }
        };

        Ok((lease, true, load_start.elapsed().as_millis() as i64))
    }

    async fn invalidate(&self) {
        let _load_guard = self.load_lock.lock().await;
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        guard.model = None;
        guard.generation = guard.generation.wrapping_add(1);
    }

    #[cfg(test)]
    fn is_loaded(&self) -> bool {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .model
            .is_some()
    }

    #[cfg(test)]
    fn active_requests(&self) -> usize {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .active_requests
    }
}

#[cfg(feature = "local-llm")]
pub struct MistralRsBackend {
    engine: Arc<LoadedEngine<Model>>,
}

#[cfg(feature = "local-llm")]
impl MistralRsBackend {
    pub fn new() -> Self {
        Self {
            engine: Arc::new(LoadedEngine::new(IDLE_UNLOAD_DURATION)),
        }
    }
}

#[cfg(feature = "local-llm")]
impl Default for MistralRsBackend {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(feature = "local-llm")]
impl LlmInferenceBackend for MistralRsBackend {
    fn complete<'a>(
        &'a self,
        model_dir: &'a Path,
        spec: &'static LlmModelSpec,
        system_prompt: &'a str,
        user_prompt: &'a str,
        json_schema: Option<&'a serde_json::Value>,
        request_config: &'a LlmRequestConfig,
    ) -> LlmBoxFuture<'a, Result<LlmCompletionOutput, LlmCompletionError>> {
        Box::pin(async move {
            let load_start = Instant::now();
            let (active_request, cold_load, model_load_ms) =
                match get_or_load_model(model_dir, spec, &self.engine).await {
                    Ok(loaded) => loaded,
                    Err(err) => {
                        return Err(LlmCompletionError {
                            kind: LlmCompletionErrorKind::Load,
                            message: err,
                            metrics: LlmCompletionMetrics {
                                cold_load: true,
                                model_load_ms: load_start.elapsed().as_millis() as i64,
                                inference_ms: 0,
                                prompt_tokens: None,
                                completion_tokens: None,
                            },
                        });
                    }
                };

            let request =
                build_mistral_request(system_prompt, user_prompt, json_schema, request_config);

            let (response, inference_ms) = run_with_inference_timeout(
                request_config.timeout,
                cold_load,
                model_load_ms,
                active_request.model().send_chat_request(request),
            )
            .await?;

            let prompt_tokens = Some(response.usage.prompt_tokens as i64);
            let completion_tokens = Some(response.usage.completion_tokens as i64);
            let text = response
                .choices
                .first()
                .and_then(|choice| choice.message.content.as_deref())
                .unwrap_or("")
                .to_string();

            Ok(LlmCompletionOutput {
                text,
                metrics: LlmCompletionMetrics {
                    cold_load,
                    model_load_ms,
                    inference_ms,
                    prompt_tokens,
                    completion_tokens,
                },
            })
        })
    }

    fn invalidate_model(&self) -> LlmBoxFuture<'_, ()> {
        Box::pin(async move {
            self.engine.invalidate().await;
        })
    }
}

#[cfg(not(feature = "local-llm"))]
pub struct DisabledLlmBackend;

#[cfg(not(feature = "local-llm"))]
impl LlmInferenceBackend for DisabledLlmBackend {
    fn is_enabled(&self) -> bool {
        false
    }

    fn complete<'a>(
        &'a self,
        _model_dir: &'a Path,
        _spec: &'static LlmModelSpec,
        _system_prompt: &'a str,
        _user_prompt: &'a str,
        _json_schema: Option<&'a serde_json::Value>,
        _request_config: &'a LlmRequestConfig,
    ) -> LlmBoxFuture<'a, Result<LlmCompletionOutput, LlmCompletionError>> {
        Box::pin(async {
            Err(LlmCompletionError {
                kind: LlmCompletionErrorKind::Disabled,
                message: local_llm_disabled_error(),
                metrics: LlmCompletionMetrics {
                    cold_load: false,
                    model_load_ms: 0,
                    inference_ms: 0,
                    prompt_tokens: None,
                    completion_tokens: None,
                },
            })
        })
    }

    fn invalidate_model(&self) -> LlmBoxFuture<'_, ()> {
        Box::pin(async {})
    }
}

#[derive(Debug, Clone)]
struct ActiveDownload {
    cancel_flag: Arc<AtomicBool>,
    cancel_notify: Arc<tokio::sync::Notify>,
    downloaded_bytes: u64,
    total_bytes: u64,
}

pub struct LlmState {
    downloads: Arc<Mutex<HashMap<String, ActiveDownload>>>,
    backend: Arc<dyn LlmInferenceBackend>,
}

impl Default for LlmState {
    fn default() -> Self {
        Self::new()
    }
}

impl LlmState {
    pub fn new() -> Self {
        #[cfg(feature = "local-llm")]
        let backend: Arc<dyn LlmInferenceBackend> = Arc::new(MistralRsBackend::new());
        #[cfg(not(feature = "local-llm"))]
        let backend: Arc<dyn LlmInferenceBackend> = Arc::new(DisabledLlmBackend);
        Self::with_backend(backend)
    }

    pub fn with_backend(backend: Arc<dyn LlmInferenceBackend>) -> Self {
        Self {
            downloads: Arc::new(Mutex::new(HashMap::new())),
            backend,
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.backend.is_enabled()
    }
}

pub fn local_llm_disabled_error() -> String {
    "Local LLM inference is disabled in this build (compiled without the `local-llm` Cargo feature)."
        .to_string()
}

pub fn find_model_spec(model_id: &str) -> Option<&'static LlmModelSpec> {
    SUPPORTED_MODELS.iter().find(|spec| spec.id == model_id)
}

#[allow(dead_code)]
pub fn model_dir_from_home(home: &Path) -> PathBuf {
    paths::app_dir_from_home(home, LLMS_SUBDIR)
}

pub fn model_path_in_dir(dir: &Path, spec: &LlmModelSpec) -> PathBuf {
    dir.join(spec.filename)
}

fn part_path_for(final_path: &Path) -> PathBuf {
    let file_name = final_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("model.gguf");
    final_path.with_file_name(format!("{file_name}.part"))
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn verify_sha256_hex(actual_digest: &[u8], expected_hex: &str) -> Result<(), String> {
    let actual_hex = hex_encode(actual_digest);
    if actual_hex.eq_ignore_ascii_case(expected_hex.trim()) {
        Ok(())
    } else {
        Err(format!(
            "SHA-256 verification failed: expected {}, got {}",
            expected_hex.trim(),
            actual_hex
        ))
    }
}

pub async fn list_llm_models(
    model_dir: &Path,
    state: &LlmState,
) -> Result<Vec<LlmModelInfo>, String> {
    let paths: Vec<PathBuf> = SUPPORTED_MODELS
        .iter()
        .map(|spec| model_path_in_dir(model_dir, spec))
        .collect();

    let paths_for_fs = paths.clone();
    let installed_sizes = tokio::task::spawn_blocking(move || {
        paths_for_fs
            .into_iter()
            .map(|p| {
                fs::metadata(&p)
                    .ok()
                    .filter(|m| m.is_file())
                    .map(|m| m.len())
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| format!("Failed to inspect LLM model files: {e}"))?;

    let downloads = state.downloads.lock().map_err(|e| e.to_string())?;

    let models = SUPPORTED_MODELS
        .iter()
        .zip(paths)
        .zip(installed_sizes)
        .map(|((spec, path), installed_bytes)| {
            let active = downloads.get(spec.id);

            let (status, downloaded_bytes, total_bytes) = if let Some(dl) = active {
                (
                    "downloading".to_string(),
                    dl.downloaded_bytes,
                    dl.total_bytes,
                )
            } else if let Some(bytes) = installed_bytes {
                ("installed".to_string(), bytes, bytes)
            } else {
                ("not_installed".to_string(), 0, spec.expected_size_bytes)
            };

            LlmModelInfo {
                id: spec.id.to_string(),
                name: spec.name.to_string(),
                description: spec.description.to_string(),
                filename: spec.filename.to_string(),
                expected_size_bytes: spec.expected_size_bytes,
                sha256: spec.sha256.to_string(),
                status,
                installed_bytes,
                downloaded_bytes,
                total_bytes,
                local_path: path.to_string_lossy().into_owned(),
            }
        })
        .collect();

    Ok(models)
}

#[cfg(test)]
pub(crate) struct MockDownloadResponse {
    pub status: reqwest::StatusCode,
    pub content_length: Option<u64>,
    pub chunks: tokio::sync::mpsc::Receiver<Result<Vec<u8>, String>>,
}

#[cfg(test)]
pub(crate) type LocalDownloadFetcher =
    Box<dyn FnOnce(String) -> Result<MockDownloadResponse, String> + Send>;

enum DownloadResponseStream {
    Reqwest(reqwest::Response),
    #[cfg(test)]
    Mock(MockDownloadResponse),
}

impl DownloadResponseStream {
    fn status(&self) -> reqwest::StatusCode {
        match self {
            Self::Reqwest(r) => r.status(),
            #[cfg(test)]
            Self::Mock(m) => m.status,
        }
    }

    fn content_length(&self) -> Option<u64> {
        match self {
            Self::Reqwest(r) => r.content_length(),
            #[cfg(test)]
            Self::Mock(m) => m.content_length,
        }
    }

    async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, String> {
        match self {
            Self::Reqwest(r) => r
                .chunk()
                .await
                .map(|opt| opt.map(|b| b.to_vec()))
                .map_err(|e| e.to_string()),
            #[cfg(test)]
            Self::Mock(m) => match m.chunks.recv().await {
                Some(Ok(bytes)) => Ok(Some(bytes)),
                Some(Err(e)) => Err(e),
                None => Ok(None),
            },
        }
    }
}

pub async fn start_download_model(
    model_id: &str,
    model_dir: &Path,
    state: &LlmState,
    http: &reqwest::Client,
    sink: Arc<dyn LlmEventSink>,
) -> Result<tokio::task::JoinHandle<()>, String> {
    let spec = find_model_spec(model_id).ok_or_else(|| format!("Unknown LLM model: {model_id}"))?;
    start_download_model_with_url(
        spec,
        spec.download_url,
        spec.sha256,
        model_dir,
        state,
        http,
        #[cfg(test)]
        None,
        sink,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn start_download_model_with_url(
    spec: &'static LlmModelSpec,
    download_url: &str,
    expected_sha256: &'static str,
    model_dir: &Path,
    state: &LlmState,
    http: &reqwest::Client,
    #[cfg(test)] local_fetcher: Option<LocalDownloadFetcher>,
    sink: Arc<dyn LlmEventSink>,
) -> Result<tokio::task::JoinHandle<()>, String> {
    let final_path = model_path_in_dir(model_dir, spec);
    let dir_for_fs = model_dir.to_path_buf();
    let final_for_fs = final_path.clone();
    let already_installed = tokio::task::spawn_blocking(move || {
        fs::create_dir_all(&dir_for_fs).map_err(|e| {
            format!(
                "Failed to create LLMs directory {}: {e}",
                dir_for_fs.display()
            )
        })?;
        Ok::<bool, String>(final_for_fs.is_file())
    })
    .await
    .map_err(|e| format!("Failed to prepare LLM directory: {e}"))??;

    if already_installed {
        return Err(format!("{} is already installed", spec.name));
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    let cancel_notify = Arc::new(tokio::sync::Notify::new());
    {
        let mut downloads = state.downloads.lock().map_err(|e| e.to_string())?;
        if downloads.contains_key(spec.id) {
            return Err(format!("{} is already downloading", spec.name));
        }
        downloads.insert(
            spec.id.to_string(),
            ActiveDownload {
                cancel_flag: Arc::clone(&cancel_flag),
                cancel_notify: Arc::clone(&cancel_notify),
                downloaded_bytes: 0,
                total_bytes: spec.expected_size_bytes,
            },
        );
    }

    let downloads_map = Arc::clone(&state.downloads);
    let http_client = http.clone();
    let url = download_url.to_string();

    let handle = tokio::spawn(async move {
        let result = run_download_from_url(
            spec,
            &url,
            expected_sha256,
            &http_client,
            #[cfg(test)]
            local_fetcher,
            &final_path,
            &cancel_flag,
            &cancel_notify,
            &downloads_map,
            &*sink,
        )
        .await;

        {
            if let Ok(mut downloads) = downloads_map.lock() {
                downloads.remove(spec.id);
            }
        }

        match result {
            Ok(total_bytes) => {
                sink.on_download_progress(LlmDownloadProgress {
                    model_id: spec.id.to_string(),
                    model_name: spec.name.to_string(),
                    status: "completed".to_string(),
                    downloaded_bytes: total_bytes,
                    total_bytes,
                    error: None,
                });
            }
            Err(DownloadError::Cancelled) => {
                sink.on_download_progress(LlmDownloadProgress {
                    model_id: spec.id.to_string(),
                    model_name: spec.name.to_string(),
                    status: "cancelled".to_string(),
                    downloaded_bytes: 0,
                    total_bytes: spec.expected_size_bytes,
                    error: None,
                });
            }
            Err(DownloadError::Failed(err)) => {
                sink.on_download_progress(LlmDownloadProgress {
                    model_id: spec.id.to_string(),
                    model_name: spec.name.to_string(),
                    status: "error".to_string(),
                    downloaded_bytes: 0,
                    total_bytes: spec.expected_size_bytes,
                    error: Some(err),
                });
            }
        }
    });

    Ok(handle)
}

enum DownloadError {
    Cancelled,
    Failed(String),
}

type PartWriterChannel<B> = (
    tokio::sync::mpsc::Sender<Option<B>>,
    tokio::task::JoinHandle<Result<Option<Sha256>, String>>,
);

fn spawn_part_writer<B>(part_path: PathBuf) -> PartWriterChannel<B>
where
    B: AsRef<[u8]> + Send + 'static,
{
    let (tx, mut rx) = tokio::sync::mpsc::channel::<Option<B>>(16);
    let handle = tokio::task::spawn_blocking(move || {
        let _ = fs::remove_file(&part_path);
        let file = File::create(&part_path)
            .map_err(|e| format!("Failed to create {}: {e}", part_path.display()))?;
        let mut writer = BufWriter::new(file);
        let mut hasher = Sha256::new();

        let mut clean_eof = false;
        while let Some(msg) = rx.blocking_recv() {
            match msg {
                Some(chunk) => {
                    let bytes = chunk.as_ref();
                    if let Err(e) = writer.write_all(bytes) {
                        drop(writer);
                        let _ = fs::remove_file(&part_path);
                        return Err(format!("Failed to write model file: {e}"));
                    }
                    hasher.update(bytes);
                }
                None => {
                    clean_eof = true;
                    break;
                }
            }
        }

        if !clean_eof {
            drop(writer);
            let _ = fs::remove_file(&part_path);
            return Ok(None);
        }

        if let Err(e) = writer.flush() {
            drop(writer);
            let _ = fs::remove_file(&part_path);
            return Err(format!("Failed to flush model file: {e}"));
        }
        drop(writer);
        Ok(Some(hasher))
    });
    (tx, handle)
}

fn finalize_downloaded_part(
    part_path: &Path,
    final_path: &Path,
    hasher: Sha256,
    expected_sha256: &str,
) -> Result<(), String> {
    let digest = hasher.finalize();
    if let Err(err) = verify_sha256_hex(&digest, expected_sha256) {
        let _ = fs::remove_file(part_path);
        return Err(err);
    }
    fs::rename(part_path, final_path).map_err(|e| {
        let _ = fs::remove_file(part_path);
        format!(
            "Failed to finalize model file {}: {e}",
            final_path.display()
        )
    })?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_download_from_url(
    spec: &LlmModelSpec,
    download_url: &str,
    expected_sha256: &str,
    http: &reqwest::Client,
    #[cfg(test)] local_fetcher: Option<LocalDownloadFetcher>,
    final_path: &Path,
    cancel_flag: &AtomicBool,
    cancel_notify: &tokio::sync::Notify,
    downloads_map: &Arc<Mutex<HashMap<String, ActiveDownload>>>,
    sink: &dyn LlmEventSink,
) -> Result<u64, DownloadError> {
    let part_path = part_path_for(final_path);

    if cancel_flag.load(Ordering::SeqCst) {
        return Err(DownloadError::Cancelled);
    }

    let mut response = {
        #[cfg(test)]
        if let Some(fetcher) = local_fetcher {
            DownloadResponseStream::Mock(
                fetcher(download_url.to_string())
                    .map_err(|e| DownloadError::Failed(format!("Download request failed: {e}")))?,
            )
        } else {
            let resp = tokio::select! {
                biased;
                _ = cancel_notify.notified() => return Err(DownloadError::Cancelled),
                res = http.get(download_url).send() => {
                    res.map_err(|e| DownloadError::Failed(format!("Download request failed: {e}")))?
                }
            };
            DownloadResponseStream::Reqwest(resp)
        }
        #[cfg(not(test))]
        {
            let resp = tokio::select! {
                biased;
                _ = cancel_notify.notified() => return Err(DownloadError::Cancelled),
                res = http.get(download_url).send() => {
                    res.map_err(|e| DownloadError::Failed(format!("Download request failed: {e}")))?
                }
            };
            DownloadResponseStream::Reqwest(resp)
        }
    };

    if !response.status().is_success() {
        return Err(DownloadError::Failed(format!(
            "Download failed with HTTP {}",
            response.status()
        )));
    }

    let total_bytes = response
        .content_length()
        .filter(|&len| len > 0)
        .unwrap_or(spec.expected_size_bytes);

    if let Ok(mut downloads) = downloads_map.lock()
        && let Some(entry) = downloads.get_mut(spec.id)
    {
        entry.total_bytes = total_bytes;
    }

    sink.on_download_progress(LlmDownloadProgress {
        model_id: spec.id.to_string(),
        model_name: spec.name.to_string(),
        status: "downloading".to_string(),
        downloaded_bytes: 0,
        total_bytes,
        error: None,
    });

    let (tx, writer_handle) = spawn_part_writer(part_path.clone());
    let mut downloaded_bytes: u64 = 0;
    let mut last_emit = Instant::now();

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            drop(tx);
            let _ = writer_handle.await;
            return Err(DownloadError::Cancelled);
        }

        let chunk = tokio::select! {
            biased;
            _ = cancel_notify.notified() => {
                drop(tx);
                let _ = writer_handle.await;
                return Err(DownloadError::Cancelled);
            }
            res = response.next_chunk() => {
                match res {
                    Ok(c) => c,
                    Err(e) => {
                        drop(tx);
                        let _ = writer_handle.await;
                        return Err(DownloadError::Failed(format!("Download stream error: {e}")));
                    }
                }
            }
        };

        let Some(bytes) = chunk else {
            break;
        };

        if cancel_flag.load(Ordering::SeqCst) {
            drop(tx);
            let _ = writer_handle.await;
            return Err(DownloadError::Cancelled);
        }

        let chunk_len = bytes.len() as u64;
        if tx.send(Some(bytes)).await.is_err() {
            drop(tx);
            let writer_err = match writer_handle.await {
                Ok(Err(err)) => err,
                Ok(Ok(_)) => "Model writer closed unexpectedly".to_string(),
                Err(e) => format!("Model writer task failed: {e}"),
            };
            return Err(DownloadError::Failed(writer_err));
        }

        downloaded_bytes += chunk_len;

        if let Ok(mut downloads) = downloads_map.lock()
            && let Some(entry) = downloads.get_mut(spec.id)
        {
            entry.downloaded_bytes = downloaded_bytes;
        }

        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            sink.on_download_progress(LlmDownloadProgress {
                model_id: spec.id.to_string(),
                model_name: spec.name.to_string(),
                status: "downloading".to_string(),
                downloaded_bytes,
                total_bytes,
                error: None,
            });
            last_emit = Instant::now();
        }
    }

    if tx.send(None).await.is_err() {
        drop(tx);
        let writer_err = match writer_handle.await {
            Ok(Err(err)) => err,
            Ok(Ok(_)) => "Model writer closed unexpectedly".to_string(),
            Err(e) => format!("Model writer task failed: {e}"),
        };
        return Err(DownloadError::Failed(writer_err));
    }
    drop(tx);

    let writer_res = writer_handle
        .await
        .map_err(|e| DownloadError::Failed(format!("Model writer task failed: {e}")))?;
    let Some(hasher) = writer_res.map_err(DownloadError::Failed)? else {
        return Err(DownloadError::Cancelled);
    };

    sink.on_download_progress(LlmDownloadProgress {
        model_id: spec.id.to_string(),
        model_name: spec.name.to_string(),
        status: "verifying".to_string(),
        downloaded_bytes,
        total_bytes,
        error: None,
    });

    let part_for_finalize = part_path;
    let final_for_finalize = final_path.to_path_buf();
    let expected_sha = expected_sha256.to_string();
    tokio::task::spawn_blocking(move || {
        finalize_downloaded_part(
            &part_for_finalize,
            &final_for_finalize,
            hasher,
            &expected_sha,
        )
    })
    .await
    .map_err(|e| DownloadError::Failed(format!("Model verification task failed: {e}")))?
    .map_err(DownloadError::Failed)?;

    Ok(downloaded_bytes)
}

pub fn cancel_llm_download(model_id: &str, state: &LlmState) -> Result<(), String> {
    let downloads = state.downloads.lock().map_err(|e| e.to_string())?;
    if let Some(active) = downloads.get(model_id) {
        active.cancel_flag.store(true, Ordering::SeqCst);
        active.cancel_notify.notify_one();
        Ok(())
    } else {
        Err(format!("No active download for model: {model_id}"))
    }
}

pub async fn delete_llm_model(
    model_id: &str,
    model_dir: &Path,
    state: &LlmState,
) -> Result<(), String> {
    let spec = find_model_spec(model_id).ok_or_else(|| format!("Unknown LLM model: {model_id}"))?;

    {
        let downloads = state.downloads.lock().map_err(|e| e.to_string())?;
        if downloads.contains_key(spec.id) {
            return Err("Cannot delete model while download is in progress".to_string());
        }
    }

    state.backend.invalidate_model().await;

    let final_path = model_path_in_dir(model_dir, spec);
    let part_path = part_path_for(&final_path);

    tokio::task::spawn_blocking(move || delete_model_files(&part_path, &final_path))
        .await
        .map_err(|e| format!("Failed to delete model files: {e}"))??;

    Ok(())
}

fn delete_model_files(part_path: &Path, final_path: &Path) -> Result<(), String> {
    if part_path.exists() {
        let _ = fs::remove_file(part_path);
    }
    if final_path.exists() {
        fs::remove_file(final_path)
            .map_err(|e| format!("Failed to delete {}: {e}", final_path.display()))?;
    }
    Ok(())
}

#[cfg(feature = "local-llm")]
async fn get_or_load_model(
    dir: &Path,
    spec: &LlmModelSpec,
    engine: &LoadedEngine<Model>,
) -> Result<(ActiveRequestGuard<Model>, bool, i64), String> {
    let dir_str = dir.to_string_lossy().into_owned();
    let filename = spec.filename.to_string();
    let model_name = spec.name;
    engine
        .get_or_load(move || async move {
            GgufModelBuilder::new(dir_str, vec![filename])
                .with_device_mapping(DeviceMapSetting::Map(Default::default()))
                .build()
                .await
                .map_err(|e| format!("Failed to load {model_name} with mistral.rs: {e}"))
        })
        .await
}

pub(crate) fn strip_think_blocks(raw: &str) -> &str {
    if let Some(end_idx) = raw.find("</think>") {
        &raw[end_idx + "</think>".len()..]
    } else {
        raw
    }
}

pub fn sanitize_branch_slug(raw: &str, max_len: usize) -> String {
    let cleaned = strip_think_blocks(raw)
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");

    let normalized: String = cleaned
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                ' '
            }
        })
        .collect();

    let mut slug = String::new();
    for word in normalized.split_whitespace() {
        let trimmed = word.trim_matches(|c| c == '-' || c == '_');
        if trimmed.is_empty() {
            continue;
        }
        let candidate_len = if slug.is_empty() {
            trimmed.len()
        } else {
            slug.len() + 1 + trimmed.len()
        };
        if candidate_len > max_len {
            break;
        }
        if !slug.is_empty() {
            slug.push('-');
        }
        slug.push_str(trimmed);
    }

    if slug.is_empty() && max_len > 0 {
        let fallback: String = normalized
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_matches(|c| c == '-' || c == '_')
            .chars()
            .take(max_len)
            .collect();
        return fallback;
    }

    slug
}

#[allow(clippy::too_many_arguments)]
async fn run_completion_with_state<F>(
    spec: &'static LlmModelSpec,
    task_type: &str,
    inference_error_label: &str,
    empty_output_error: &str,
    system_prompt: &str,
    user_prompt: String,
    json_schema: Option<&serde_json::Value>,
    model_dir: &Path,
    state: &LlmState,
    db_conn: &Mutex<rusqlite::Connection>,
    sink: &dyn LlmEventSink,
    transform: F,
) -> Result<String, String>
where
    F: FnOnce(&str) -> String,
{
    if !state.is_enabled() {
        return Err(local_llm_disabled_error());
    }

    let total_start = Instant::now();
    let model_path = model_path_in_dir(model_dir, spec);
    let is_installed = tokio::task::spawn_blocking(move || model_path.is_file())
        .await
        .map_err(|e| format!("Failed to check model file: {e}"))?;
    if !is_installed {
        return Err(format!(
            "{} is not installed. Download it in Settings > LLMs.",
            spec.name
        ));
    }

    let prompt_chars = user_prompt.chars().count() as i64;
    let request_config = LlmRequestConfig::for_task(spec, task_type, json_schema.is_some());
    let output = match state
        .backend
        .complete(
            model_dir,
            spec,
            system_prompt,
            &user_prompt,
            json_schema,
            &request_config,
        )
        .await
    {
        Ok(out) => out,
        Err(err) => {
            if err.kind == LlmCompletionErrorKind::Disabled {
                return Err(err.message);
            }
            let total_ms = total_start.elapsed().as_millis() as i64;
            let formatted_err = match err.kind {
                LlmCompletionErrorKind::Load => err.message,
                LlmCompletionErrorKind::Inference | LlmCompletionErrorKind::Timeout => {
                    format!(
                        "Failed to generate {inference_error_label}: {}",
                        err.message
                    )
                }
                LlmCompletionErrorKind::Disabled => unreachable!(),
            };
            record_usage(
                db_conn,
                sink,
                spec.id,
                task_type,
                err.metrics.cold_load,
                err.metrics.model_load_ms,
                err.metrics.inference_ms,
                total_ms,
                prompt_chars,
                err.metrics.prompt_tokens,
                err.metrics.completion_tokens,
                None,
                Some(&formatted_err),
            );
            return Err(formatted_err);
        }
    };

    let total_ms = total_start.elapsed().as_millis() as i64;
    let transformed = transform(&output.text);
    if transformed.is_empty() {
        record_usage(
            db_conn,
            sink,
            spec.id,
            task_type,
            output.metrics.cold_load,
            output.metrics.model_load_ms,
            output.metrics.inference_ms,
            total_ms,
            prompt_chars,
            output.metrics.prompt_tokens,
            output.metrics.completion_tokens,
            None,
            Some(empty_output_error),
        );
        return Err(empty_output_error.to_string());
    }

    record_usage(
        db_conn,
        sink,
        spec.id,
        task_type,
        output.metrics.cold_load,
        output.metrics.model_load_ms,
        output.metrics.inference_ms,
        total_ms,
        prompt_chars,
        output.metrics.prompt_tokens,
        output.metrics.completion_tokens,
        Some(&transformed),
        None,
    );

    Ok(transformed)
}

pub async fn generate_branch_title(
    title: &str,
    description: &str,
    model_dir: &Path,
    state: &LlmState,
    db_conn: &Mutex<rusqlite::Connection>,
    sink: &dyn LlmEventSink,
) -> Result<String, String> {
    if !state.is_enabled() {
        return Err(local_llm_disabled_error());
    }
    let spec = find_model_spec(DEFAULT_MODEL_ID)
        .ok_or_else(|| "Default LLM model spec not found".to_string())?;
    let trimmed_title = title.trim();
    let trimmed_desc: String = description
        .trim()
        .chars()
        .take(MAX_DESCRIPTION_CHARS)
        .collect();
    let user_prompt = if trimmed_desc.is_empty() {
        format!("/no_think\nTitle: {trimmed_title}")
    } else {
        format!("/no_think\nTitle: {trimmed_title}\n\nDescription:\n{trimmed_desc}")
    };

    run_completion_with_state(
        spec,
        LLM_TASK_BRANCH_TITLE,
        "branch title",
        "Model returned an empty branch title",
        "You generate concise git branch slugs from task titles and descriptions. Output ONLY 3 to 8 lowercase words separated by hyphens (for example: fix-oauth-token-refresh-timeout). Do not include quotes, backticks, explanations, or branch prefixes.",
        user_prompt,
        None,
        model_dir,
        state,
        db_conn,
        sink,
        |raw| sanitize_branch_slug(raw, MAX_AI_SLUG_LENGTH),
    )
    .await
}

/// Normalizes an AI-generated commit summary into a single clean line.
pub fn sanitize_commit_summary(raw: &str) -> String {
    let without_think = strip_think_blocks(raw);
    let first_line = without_think
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("```"))
        .unwrap_or("");
    let trimmed_quotes = first_line
        .trim_matches(|c: char| c == '"' || c == '\'' || c == '`')
        .trim();
    trimmed_quotes
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[allow(clippy::too_many_arguments)]
async fn generate_prompt_completion(
    model_id: Option<&str>,
    task_type: &str,
    system_prompt: &str,
    user_prompt: &str,
    json_schema: Option<&serde_json::Value>,
    model_dir: &Path,
    state: &LlmState,
    db_conn: &Mutex<rusqlite::Connection>,
    sink: &dyn LlmEventSink,
) -> Result<String, String> {
    if !state.is_enabled() {
        return Err(local_llm_disabled_error());
    }
    let selected_id = model_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_MODEL_ID);
    let spec = find_model_spec(selected_id)
        .ok_or_else(|| format!("Local LLM model '{selected_id}' is not supported"))?;
    let formatted_user_prompt = format!("/no_think\n{user_prompt}");
    let empty_err = format!("Model returned an empty response for {task_type}");

    run_completion_with_state(
        spec,
        task_type,
        task_type,
        &empty_err,
        system_prompt,
        formatted_user_prompt,
        json_schema,
        model_dir,
        state,
        db_conn,
        sink,
        |raw| raw.trim().to_string(),
    )
    .await
}

/// Runs a single-turn chat completion against a downloaded local LLM and logs usage.
#[allow(clippy::too_many_arguments)]
pub async fn generate_raw_completion(
    model_id: Option<&str>,
    task_type: &str,
    system_prompt: &str,
    user_prompt: &str,
    model_dir: &Path,
    state: &LlmState,
    db_conn: &Mutex<rusqlite::Connection>,
    sink: &dyn LlmEventSink,
) -> Result<String, String> {
    generate_prompt_completion(
        model_id,
        task_type,
        system_prompt,
        user_prompt,
        None,
        model_dir,
        state,
        db_conn,
        sink,
    )
    .await
}

/// Runs a single-turn chat completion constrained by a JSON schema against a downloaded local LLM.
#[allow(clippy::too_many_arguments)]
pub async fn generate_json_completion(
    model_id: Option<&str>,
    task_type: &str,
    system_prompt: &str,
    user_prompt: &str,
    json_schema: &serde_json::Value,
    model_dir: &Path,
    state: &LlmState,
    db_conn: &Mutex<rusqlite::Connection>,
    sink: &dyn LlmEventSink,
) -> Result<String, String> {
    generate_prompt_completion(
        model_id,
        task_type,
        system_prompt,
        user_prompt,
        Some(json_schema),
        model_dir,
        state,
        db_conn,
        sink,
    )
    .await
}

/// Generates a single-line commit summary using a local GGUF model.
pub async fn generate_commit_summary(
    model_id: Option<&str>,
    system_prompt: &str,
    user_prompt: &str,
    model_dir: &Path,
    state: &LlmState,
    db_conn: &Mutex<rusqlite::Connection>,
    sink: &dyn LlmEventSink,
) -> Result<String, String> {
    let raw = generate_raw_completion(
        model_id,
        LLM_TASK_COMMIT_SUMMARY,
        system_prompt,
        user_prompt,
        model_dir,
        state,
        db_conn,
        sink,
    )
    .await?;
    let summary = sanitize_commit_summary(&raw);
    if summary.is_empty() {
        return Err("Model returned an empty commit summary".to_string());
    }
    Ok(summary)
}

#[allow(clippy::too_many_arguments)]
fn record_usage(
    db_conn: &Mutex<rusqlite::Connection>,
    sink: &dyn LlmEventSink,
    model_id: &str,
    task_type: &str,
    cold_load: bool,
    model_load_ms: i64,
    inference_ms: i64,
    total_ms: i64,
    prompt_chars: i64,
    prompt_tokens: Option<i64>,
    completion_tokens: Option<i64>,
    output_text: Option<&str>,
    error: Option<&str>,
) {
    if let Ok(conn) = crate::diagnostics::lock_db_mutex(db_conn, "llm::record_usage") {
        let _ = db::insert_llm_usage_log(
            &conn,
            &NewLlmUsageLog {
                model_id,
                task_type,
                cold_load,
                model_load_ms,
                inference_ms,
                total_ms,
                prompt_chars,
                prompt_tokens,
                completion_tokens,
                output_text,
                error,
            },
        );
    }
    sink.on_usage_recorded();
}

pub fn list_llm_usage_logs(
    db_conn: &Mutex<rusqlite::Connection>,
    limit: Option<i64>,
) -> Result<Vec<LlmUsageLog>, String> {
    let conn = crate::diagnostics::lock_db_mutex(db_conn, "llm::list_llm_usage_logs")?;
    db::list_llm_usage_logs(&conn, limit.unwrap_or(50).clamp(1, 200)).map_err(|e| e.to_string())
}

pub fn clear_llm_usage_logs(db_conn: &Mutex<rusqlite::Connection>) -> Result<(), String> {
    let conn = crate::diagnostics::lock_db_mutex(db_conn, "llm::clear_llm_usage_logs")?;
    db::clear_llm_usage_logs(&conn).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_model_registry_contains_qwen3_4b() {
        let spec = find_model_spec(DEFAULT_MODEL_ID).expect("Qwen3-4B spec should exist");
        assert_eq!(spec.name, "Qwen3-4B-Instruct-2507");
        assert!(spec.filename.ends_with(".gguf"));
        assert_eq!(spec.sha256.len(), 64);
    }

    #[test]
    fn test_model_paths_under_llms_dir() {
        let home = Path::new("/Users/test");
        let dir = paths::app_dir_from_home(home, LLMS_SUBDIR);
        let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();
        assert_eq!(
            model_path_in_dir(&dir, spec),
            PathBuf::from("/Users/test/.sfapp/llms/Qwen3-4B-Instruct-2507-Q4_K_M.gguf")
        );
        assert_eq!(
            part_path_for(&model_path_in_dir(&dir, spec)),
            PathBuf::from("/Users/test/.sfapp/llms/Qwen3-4B-Instruct-2507-Q4_K_M.gguf.part")
        );
    }

    #[test]
    fn test_sha256_verification_success_and_mismatch() {
        let digest = Sha256::digest(b"hello world");
        let expected = "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9";
        assert!(verify_sha256_hex(&digest, expected).is_ok());
        assert!(verify_sha256_hex(&digest, &expected.to_uppercase()).is_ok());

        let wrong = "0000000000000000000000000000000000000000000000000000000000000000";
        assert!(verify_sha256_hex(&digest, wrong).is_err());
    }

    #[test]
    fn test_sanitize_branch_slug_strips_think_and_formats() {
        assert_eq!(
            sanitize_branch_slug("<think>reasoning</think>\n`Fix Login Timeout!`", 60),
            "fix-login-timeout"
        );
        assert_eq!(
            sanitize_branch_slug("add-oauth-refresh-flow", 60),
            "add-oauth-refresh-flow"
        );
        assert_eq!(sanitize_branch_slug("   ", 60), "");
    }

    #[test]
    fn test_sanitize_commit_summary_strips_think_fences_and_quotes() {
        assert_eq!(
            sanitize_commit_summary(
                "<think>thinking</think>\n```\n\"feat: add commit & push step\"\n```"
            ),
            "feat: add commit & push step"
        );
        assert_eq!(
            sanitize_commit_summary("  `fix: handle   empty diff`  \n\nextra line"),
            "fix: handle empty diff"
        );
        assert_eq!(sanitize_commit_summary("   "), "");
    }

    #[cfg(not(feature = "local-llm"))]
    #[test]
    fn test_local_llm_disabled_stub_and_state() {
        let err = local_llm_disabled_error();
        assert!(err.contains("local-llm"));
        assert!(err.to_lowercase().contains("disabled"));

        let state = LlmState::new();
        assert!(!state.is_enabled());
        assert!(state.downloads.lock().unwrap().is_empty());

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let db_conn = Mutex::new(conn);
        let sink = MockLlmEventSink::default();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let e1 = generate_branch_title(
                "Title",
                "Desc",
                Path::new("/nonexistent"),
                &state,
                &db_conn,
                &sink,
            )
            .await
            .unwrap_err();
            assert!(e1.contains("local-llm"));

            let e2 = generate_raw_completion(
                None,
                LLM_TASK_CREATE_PR,
                "sys",
                "usr",
                Path::new("/nonexistent"),
                &state,
                &db_conn,
                &sink,
            )
            .await
            .unwrap_err();
            assert!(e2.contains("local-llm"));
        });
        assert!(list_llm_usage_logs(&db_conn, None).unwrap().is_empty());
    }

    #[test]
    fn test_spawn_part_writer_and_finalize_success() {
        let dir = crate::test_support::tempdir().unwrap();
        let final_path = dir.path().join("model.gguf");
        let part_path = part_path_for(&final_path);
        let expected_sha = hex_encode(&Sha256::digest(b"hello world"));

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let (tx, handle) = spawn_part_writer::<Vec<u8>>(part_path.clone());
            tx.send(Some(b"hello ".to_vec())).await.unwrap();
            tx.send(Some(b"world".to_vec())).await.unwrap();
            tx.send(None).await.unwrap();
            drop(tx);

            let hasher = handle.await.unwrap().unwrap().unwrap();
            finalize_downloaded_part(&part_path, &final_path, hasher, &expected_sha).unwrap();
        });

        assert!(!part_path.exists());
        assert_eq!(fs::read(&final_path).unwrap(), b"hello world");
    }

    #[test]
    fn test_spawn_part_writer_and_finalize_sha256_mismatch_cleans_up_part() {
        let dir = crate::test_support::tempdir().unwrap();
        let final_path = dir.path().join("bad.gguf");
        let part_path = part_path_for(&final_path);
        let wrong_sha = "0000000000000000000000000000000000000000000000000000000000000000";

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let (tx, handle) = spawn_part_writer::<Vec<u8>>(part_path.clone());
            tx.send(Some(b"corrupt-bytes".to_vec())).await.unwrap();
            tx.send(None).await.unwrap();
            drop(tx);

            let hasher = handle.await.unwrap().unwrap().unwrap();
            let err =
                finalize_downloaded_part(&part_path, &final_path, hasher, wrong_sha).unwrap_err();
            assert!(err.contains("SHA-256 verification failed"));
        });

        assert!(!part_path.exists());
        assert!(!final_path.exists());
    }

    #[test]
    fn test_spawn_part_writer_drop_cancels_and_cleans_up_part() {
        let dir = crate::test_support::tempdir().unwrap();
        let final_path = dir.path().join("cancelled.gguf");
        let part_path = part_path_for(&final_path);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let (tx, handle) = spawn_part_writer::<Vec<u8>>(part_path.clone());
            tx.send(Some(b"partial-chunk".to_vec())).await.unwrap();
            drop(tx);

            let res = handle.await.unwrap().unwrap();
            assert!(res.is_none());
        });

        assert!(!part_path.exists());
        assert!(!final_path.exists());
    }

    #[test]
    fn test_delete_model_files_removes_part_and_final() {
        let dir = crate::test_support::tempdir().unwrap();
        let final_path = dir.path().join("delete-me.gguf");
        let part_path = part_path_for(&final_path);
        fs::write(&part_path, b"part").unwrap();
        fs::write(&final_path, b"final").unwrap();

        delete_model_files(&part_path, &final_path).unwrap();
        assert!(!part_path.exists());
        assert!(!final_path.exists());

        // Deleting when absent is a no-op Ok(())
        delete_model_files(&part_path, &final_path).unwrap();
    }

    #[derive(Default)]
    struct MockLlmEventSink {
        progress: Mutex<Vec<LlmDownloadProgress>>,
        usage_count: std::sync::atomic::AtomicUsize,
    }

    impl LlmEventSink for MockLlmEventSink {
        fn on_download_progress(&self, payload: LlmDownloadProgress) {
            self.progress.lock().unwrap().push(payload);
        }

        fn on_usage_recorded(&self) {
            self.usage_count.fetch_add(1, Ordering::SeqCst);
        }
    }

    struct MockLlmBackend {
        calls: Mutex<Vec<(String, String, String)>>,
        schemas: Mutex<Vec<Option<serde_json::Value>>>,
        configs: Mutex<Vec<LlmRequestConfig>>,
        invalidate_count: std::sync::atomic::AtomicUsize,
        next_result: Mutex<Result<LlmCompletionOutput, LlmCompletionError>>,
    }

    impl MockLlmBackend {
        fn returning(res: Result<LlmCompletionOutput, LlmCompletionError>) -> Self {
            Self {
                calls: Mutex::new(Vec::new()),
                schemas: Mutex::new(Vec::new()),
                configs: Mutex::new(Vec::new()),
                invalidate_count: std::sync::atomic::AtomicUsize::new(0),
                next_result: Mutex::new(res),
            }
        }
    }

    impl LlmInferenceBackend for MockLlmBackend {
        fn complete<'a>(
            &'a self,
            _model_dir: &'a Path,
            spec: &'static LlmModelSpec,
            system_prompt: &'a str,
            user_prompt: &'a str,
            json_schema: Option<&'a serde_json::Value>,
            request_config: &'a LlmRequestConfig,
        ) -> LlmBoxFuture<'a, Result<LlmCompletionOutput, LlmCompletionError>> {
            self.calls.lock().unwrap().push((
                spec.id.to_string(),
                system_prompt.to_string(),
                user_prompt.to_string(),
            ));
            self.schemas.lock().unwrap().push(json_schema.cloned());
            self.configs.lock().unwrap().push(request_config.clone());
            let res = self.next_result.lock().unwrap().clone();
            Box::pin(async move { res })
        }

        fn invalidate_model(&self) -> LlmBoxFuture<'_, ()> {
            self.invalidate_count.fetch_add(1, Ordering::SeqCst);
            Box::pin(async {})
        }
    }

    fn setup_llm_test_env(
        install_default_gguf: bool,
    ) -> (
        crate::test_support::TempDir,
        PathBuf,
        Mutex<rusqlite::Connection>,
    ) {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = model_dir_from_home(tmp.path());
        fs::create_dir_all(&dir).unwrap();
        if install_default_gguf {
            let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();
            fs::write(model_path_in_dir(&dir, spec), b"fake-gguf").unwrap();
        }
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        (tmp, dir, Mutex::new(conn))
    }

    #[test]
    fn test_generate_branch_title_with_mock_backend_records_usage_and_emits_event() {
        let (_tmp, dir, db_conn) = setup_llm_test_env(true);
        let backend = Arc::new(MockLlmBackend::returning(Ok(LlmCompletionOutput {
            text: "<think>plan</think>\n`Fix OAuth Refresh!`".to_string(),
            metrics: LlmCompletionMetrics {
                cold_load: true,
                model_load_ms: 15,
                inference_ms: 25,
                prompt_tokens: Some(42),
                completion_tokens: Some(9),
            },
        })));
        let state = LlmState::with_backend(Arc::clone(&backend) as Arc<dyn LlmInferenceBackend>);
        let sink = MockLlmEventSink::default();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let slug = rt
            .block_on(generate_branch_title(
                "  OAuth Refresh  ",
                "Handle expiry gracefully",
                &dir,
                &state,
                &db_conn,
                &sink,
            ))
            .unwrap();

        assert_eq!(slug, "fix-oauth-refresh");
        assert_eq!(sink.usage_count.load(Ordering::SeqCst), 1);
        let calls = backend.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, DEFAULT_MODEL_ID);
        assert!(
            calls[0]
                .2
                .starts_with("/no_think\nTitle: OAuth Refresh\n\nDescription:\n")
        );

        let logs = list_llm_usage_logs(&db_conn, None).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].task_type, LLM_TASK_BRANCH_TITLE);
        assert!(logs[0].cold_load);
        assert_eq!(logs[0].prompt_tokens, Some(42));
        assert_eq!(logs[0].completion_tokens, Some(9));
        assert_eq!(logs[0].output_text.as_deref(), Some("fix-oauth-refresh"));
        assert_eq!(logs[0].error, None);
    }

    #[test]
    fn test_generate_raw_completion_and_commit_summary_with_mock_backend() {
        let (_tmp, dir, db_conn) = setup_llm_test_env(true);
        let backend = Arc::new(MockLlmBackend::returning(Ok(LlmCompletionOutput {
            text: "  PR body content  ".to_string(),
            metrics: LlmCompletionMetrics {
                cold_load: false,
                model_load_ms: 0,
                inference_ms: 12,
                prompt_tokens: Some(20),
                completion_tokens: Some(5),
            },
        })));
        let state = LlmState::with_backend(Arc::clone(&backend) as Arc<dyn LlmInferenceBackend>);
        let sink = MockLlmEventSink::default();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let raw = rt
            .block_on(generate_raw_completion(
                None,
                LLM_TASK_CREATE_PR,
                "sys-pr",
                "diff here",
                &dir,
                &state,
                &db_conn,
                &sink,
            ))
            .unwrap();
        assert_eq!(raw, "PR body content");

        *backend.next_result.lock().unwrap() = Ok(LlmCompletionOutput {
            text: "<think>reason</think>\n```\n\"feat: add decoupling\"\n```".to_string(),
            metrics: LlmCompletionMetrics {
                cold_load: false,
                model_load_ms: 0,
                inference_ms: 10,
                prompt_tokens: Some(30),
                completion_tokens: Some(7),
            },
        });
        let summary = rt
            .block_on(generate_commit_summary(
                Some(DEFAULT_MODEL_ID),
                "sys-commit",
                "diff summary",
                &dir,
                &state,
                &db_conn,
                &sink,
            ))
            .unwrap();
        assert_eq!(summary, "feat: add decoupling");
        assert_eq!(sink.usage_count.load(Ordering::SeqCst), 2);
        assert_eq!(backend.calls.lock().unwrap()[0].2, "/no_think\ndiff here");
        assert_eq!(backend.schemas.lock().unwrap()[0], None);

        let schema = serde_json::json!({
            "type": "object",
            "properties": {
                "title": { "type": "string" },
                "summary": { "type": "string" }
            },
            "required": ["title", "summary"]
        });
        *backend.next_result.lock().unwrap() = Ok(LlmCompletionOutput {
            text: r#"{"title":"feat: json","summary":"ok"}"#.to_string(),
            metrics: LlmCompletionMetrics {
                cold_load: false,
                model_load_ms: 0,
                inference_ms: 8,
                prompt_tokens: Some(25),
                completion_tokens: Some(12),
            },
        });
        let structured = rt
            .block_on(generate_json_completion(
                None,
                LLM_TASK_CREATE_PR,
                "sys-pr",
                "prompt here",
                &schema,
                &dir,
                &state,
                &db_conn,
                &sink,
            ))
            .unwrap();
        assert_eq!(structured, r#"{"title":"feat: json","summary":"ok"}"#);
        assert_eq!(backend.schemas.lock().unwrap()[2].as_ref(), Some(&schema));
    }

    #[test]
    fn test_completion_error_and_empty_output_paths_record_usage_errors() {
        let (_tmp, dir, db_conn) = setup_llm_test_env(false);
        let backend = Arc::new(MockLlmBackend::returning(Ok(LlmCompletionOutput {
            text: "   ".to_string(),
            metrics: LlmCompletionMetrics {
                cold_load: false,
                model_load_ms: 0,
                inference_ms: 5,
                prompt_tokens: Some(11),
                completion_tokens: Some(2),
            },
        })));
        let state = LlmState::with_backend(Arc::clone(&backend) as Arc<dyn LlmInferenceBackend>);
        let sink = MockLlmEventSink::default();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            // 1. Unknown model_id
            let err_unknown = generate_raw_completion(
                Some("unknown-model"),
                LLM_TASK_CREATE_PR,
                "sys",
                "usr",
                &dir,
                &state,
                &db_conn,
                &sink,
            )
            .await
            .unwrap_err();
            assert!(err_unknown.contains("is not supported"));
            assert!(backend.calls.lock().unwrap().is_empty());
            assert!(list_llm_usage_logs(&db_conn, None).unwrap().is_empty());

            // 2. Missing GGUF on disk
            let err_missing = generate_branch_title("T", "D", &dir, &state, &db_conn, &sink)
                .await
                .unwrap_err();
            assert!(err_missing.contains("is not installed"));
            assert!(backend.calls.lock().unwrap().is_empty());

            // Install dummy GGUF
            let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();
            fs::write(model_path_in_dir(&dir, spec), b"gguf").unwrap();

            // 3. Load error & Inference error
            *backend.next_result.lock().unwrap() = Err(LlmCompletionError {
                kind: LlmCompletionErrorKind::Load,
                message: "Failed to load model: oom".to_string(),
                metrics: LlmCompletionMetrics {
                    cold_load: true,
                    model_load_ms: 50,
                    inference_ms: 0,
                    prompt_tokens: None,
                    completion_tokens: None,
                },
            });
            let err_load = generate_branch_title("T", "", &dir, &state, &db_conn, &sink)
                .await
                .unwrap_err();
            assert_eq!(err_load, "Failed to load model: oom");

            *backend.next_result.lock().unwrap() = Err(LlmCompletionError {
                kind: LlmCompletionErrorKind::Inference,
                message: "context exceeded".to_string(),
                metrics: LlmCompletionMetrics {
                    cold_load: false,
                    model_load_ms: 0,
                    inference_ms: 33,
                    prompt_tokens: None,
                    completion_tokens: None,
                },
            });
            let err_inf = generate_raw_completion(
                None,
                LLM_TASK_CREATE_PR,
                "sys",
                "usr",
                &dir,
                &state,
                &db_conn,
                &sink,
            )
            .await
            .unwrap_err();
            assert_eq!(err_inf, "Failed to generate create_pr: context exceeded");

            // 4. Empty sanitized output preserves token counts in usage log
            *backend.next_result.lock().unwrap() = Ok(LlmCompletionOutput {
                text: "<think>only thought</think>   ".to_string(),
                metrics: LlmCompletionMetrics {
                    cold_load: false,
                    model_load_ms: 0,
                    inference_ms: 9,
                    prompt_tokens: Some(15),
                    completion_tokens: Some(3),
                },
            });
            let err_empty = generate_branch_title("T", "", &dir, &state, &db_conn, &sink)
                .await
                .unwrap_err();
            assert_eq!(err_empty, "Model returned an empty branch title");
        });

        assert_eq!(sink.usage_count.load(Ordering::SeqCst), 3);
        let logs = list_llm_usage_logs(&db_conn, None).unwrap();
        assert_eq!(logs.len(), 3);
        // Ordered newest first
        assert_eq!(logs[0].prompt_tokens, Some(15));
        assert_eq!(logs[0].completion_tokens, Some(3));
        assert_eq!(
            logs[0].error.as_deref(),
            Some("Model returned an empty branch title")
        );
        assert_eq!(
            logs[1].error.as_deref(),
            Some("Failed to generate create_pr: context exceeded")
        );
        assert_eq!(logs[2].error.as_deref(), Some("Failed to load model: oom"));
    }

    #[test]
    fn test_list_and_delete_llm_models_and_usage_logs_crud() {
        let (_tmp, dir, db_conn) = setup_llm_test_env(false);
        let backend = Arc::new(MockLlmBackend::returning(Ok(LlmCompletionOutput {
            text: "ok".to_string(),
            metrics: LlmCompletionMetrics {
                cold_load: false,
                model_load_ms: 0,
                inference_ms: 1,
                prompt_tokens: None,
                completion_tokens: None,
            },
        })));
        let state = LlmState::with_backend(Arc::clone(&backend) as Arc<dyn LlmInferenceBackend>);
        let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();
        let final_path = model_path_in_dir(&dir, spec);
        let part_path = part_path_for(&final_path);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            // not_installed
            let list1 = list_llm_models(&dir, &state).await.unwrap();
            assert_eq!(list1[0].status, "not_installed");
            assert_eq!(list1[0].installed_bytes, None);

            // installed
            fs::write(&final_path, b"123456789").unwrap();
            fs::write(&part_path, b"part").unwrap();
            let list2 = list_llm_models(&dir, &state).await.unwrap();
            assert_eq!(list2[0].status, "installed");
            assert_eq!(list2[0].installed_bytes, Some(9));

            // downloading overrides status
            state.downloads.lock().unwrap().insert(
                spec.id.to_string(),
                ActiveDownload {
                    cancel_flag: Arc::new(AtomicBool::new(false)),
                    cancel_notify: Arc::new(tokio::sync::Notify::new()),
                    downloaded_bytes: 50,
                    total_bytes: 100,
                },
            );
            let list3 = list_llm_models(&dir, &state).await.unwrap();
            assert_eq!(list3[0].status, "downloading");
            assert_eq!(list3[0].downloaded_bytes, 50);
            assert_eq!(list3[0].total_bytes, 100);

            // delete rejected while downloading
            assert!(
                delete_llm_model(spec.id, &dir, &state)
                    .await
                    .unwrap_err()
                    .contains("download is in progress")
            );
            state.downloads.lock().unwrap().remove(spec.id);

            // delete invalidates backend and deletes both .part and .gguf
            delete_llm_model(spec.id, &dir, &state).await.unwrap();
            assert_eq!(backend.invalidate_count.load(Ordering::SeqCst), 1);
            assert!(!final_path.exists());
            assert!(!part_path.exists());
        });

        // Usage logs CRUD + clamp
        let sink = MockLlmEventSink::default();
        for i in 0..3 {
            record_usage(
                &db_conn,
                &sink,
                DEFAULT_MODEL_ID,
                LLM_TASK_BRANCH_TITLE,
                false,
                0,
                i,
                i,
                10,
                None,
                None,
                Some("slug"),
                None,
            );
        }
        assert_eq!(list_llm_usage_logs(&db_conn, Some(0)).unwrap().len(), 1); // clamped to >= 1
        assert_eq!(list_llm_usage_logs(&db_conn, None).unwrap().len(), 3);
        clear_llm_usage_logs(&db_conn).unwrap();
        assert!(list_llm_usage_logs(&db_conn, None).unwrap().is_empty());
    }

    #[test]
    fn test_download_local_fetcher_success_sha256_error_and_cancel() {
        let (_tmp, dir, _db_conn) = setup_llm_test_env(false);
        let state = LlmState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();
        let final_path = model_path_in_dir(&dir, spec);
        let part_path = part_path_for(&final_path);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            // 1. Valid payload matching expected SHA-256
            let payload = b"valid-gguf-payload".to_vec();
            let sha_static: &'static str =
                Box::leak(hex_encode(&Sha256::digest(&payload)).into_boxed_str());
            let sink1 = Arc::new(MockLlmEventSink::default());
            let (tx1, rx1) = tokio::sync::mpsc::channel(4);
            tx1.send(Ok(payload.clone())).await.unwrap();
            drop(tx1);
            let handle1 = start_download_model_with_url(
                spec,
                "http://mock.llm.local/model.gguf",
                sha_static,
                &dir,
                &state,
                &http,
                Some(Box::new(move |_| {
                    Ok(MockDownloadResponse {
                        status: reqwest::StatusCode::OK,
                        content_length: Some(payload.len() as u64),
                        chunks: rx1,
                    })
                })),
                Arc::clone(&sink1) as Arc<dyn LlmEventSink>,
            )
            .await
            .unwrap();
            handle1.await.unwrap();
            let statuses1: Vec<String> = sink1
                .progress
                .lock()
                .unwrap()
                .iter()
                .map(|p| p.status.clone())
                .collect();
            assert_eq!(statuses1, vec!["downloading", "verifying", "completed"]);
            assert!(final_path.is_file());
            assert!(!part_path.exists());
            assert!(state.downloads.lock().unwrap().is_empty());

            // Remove so next download can run
            fs::remove_file(&final_path).unwrap();

            // 2. Corrupt payload -> SHA-256 mismatch
            let sink2 = Arc::new(MockLlmEventSink::default());
            let (tx2, rx2) = tokio::sync::mpsc::channel(4);
            tx2.send(Ok(b"corrupt".to_vec())).await.unwrap();
            drop(tx2);
            let handle2 = start_download_model_with_url(
                spec,
                "http://mock.llm.local/model.gguf",
                "0000000000000000000000000000000000000000000000000000000000000000",
                &dir,
                &state,
                &http,
                Some(Box::new(move |_| {
                    Ok(MockDownloadResponse {
                        status: reqwest::StatusCode::OK,
                        content_length: Some(7),
                        chunks: rx2,
                    })
                })),
                Arc::clone(&sink2) as Arc<dyn LlmEventSink>,
            )
            .await
            .unwrap();
            handle2.await.unwrap();
            let last2 = sink2.progress.lock().unwrap().last().unwrap().clone();
            assert_eq!(last2.status, "error");
            assert!(last2.error.unwrap().contains("SHA-256 verification failed"));
            assert!(!final_path.exists());
            assert!(!part_path.exists());
            assert!(state.downloads.lock().unwrap().is_empty());

            // 3. HTTP 500 error
            let sink3 = Arc::new(MockLlmEventSink::default());
            let (_tx3, rx3) = tokio::sync::mpsc::channel(1);
            let handle3 = start_download_model_with_url(
                spec,
                "http://mock.llm.local/model.gguf",
                sha_static,
                &dir,
                &state,
                &http,
                Some(Box::new(move |_| {
                    Ok(MockDownloadResponse {
                        status: reqwest::StatusCode::INTERNAL_SERVER_ERROR,
                        content_length: None,
                        chunks: rx3,
                    })
                })),
                Arc::clone(&sink3) as Arc<dyn LlmEventSink>,
            )
            .await
            .unwrap();
            handle3.await.unwrap();
            let last3 = sink3.progress.lock().unwrap().last().unwrap().clone();
            assert_eq!(last3.status, "error");
            assert!(last3.error.unwrap().contains("HTTP 500"));

            // 4. Chunked download + cancel_llm_download
            let sink4 = Arc::new(MockLlmEventSink::default());
            let (tx4, rx4) = tokio::sync::mpsc::channel(4);
            tx4.send(Ok(b"part-1".to_vec())).await.unwrap();
            let handle4 = start_download_model_with_url(
                spec,
                "http://mock.llm.local/model.gguf",
                sha_static,
                &dir,
                &state,
                &http,
                Some(Box::new(move |_| {
                    Ok(MockDownloadResponse {
                        status: reqwest::StatusCode::OK,
                        content_length: Some(12),
                        chunks: rx4,
                    })
                })),
                Arc::clone(&sink4) as Arc<dyn LlmEventSink>,
            )
            .await
            .unwrap();

            // Yield so run_download processes chunk 1, then cancel and send chunk 2
            tokio::task::yield_now().await;
            cancel_llm_download(spec.id, &state).unwrap();
            let _ = tx4.send(Ok(b"part-2".to_vec())).await;
            drop(tx4);
            handle4.await.unwrap();

            let last4 = sink4.progress.lock().unwrap().last().unwrap().clone();
            assert_eq!(last4.status, "cancelled");
            assert!(!final_path.exists());
            assert!(!part_path.exists());
            assert!(state.downloads.lock().unwrap().is_empty());

            // Cancel when idle returns Err
            assert!(
                cancel_llm_download(spec.id, &state)
                    .unwrap_err()
                    .contains("No active download")
            );
        });
    }

    #[test]
    fn test_cancel_llm_download_interrupts_stalled_stream_immediately() {
        let (_tmp, dir, _db_conn) = setup_llm_test_env(false);
        let state = LlmState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();
        let final_path = model_path_in_dir(&dir, spec);
        let part_path = part_path_for(&final_path);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let sink = Arc::new(MockLlmEventSink::default());
            let (tx, rx) = tokio::sync::mpsc::channel(4);
            // Send one chunk, then keep `tx` alive and never send another byte (stalled stream).
            tx.send(Ok(b"first-chunk".to_vec())).await.unwrap();

            let handle = start_download_model_with_url(
                spec,
                "http://mock.llm.local/stalled.gguf",
                "0000000000000000000000000000000000000000000000000000000000000000",
                &dir,
                &state,
                &http,
                Some(Box::new(move |_| {
                    Ok(MockDownloadResponse {
                        status: reqwest::StatusCode::OK,
                        content_length: Some(1024),
                        chunks: rx,
                    })
                })),
                Arc::clone(&sink) as Arc<dyn LlmEventSink>,
            )
            .await
            .unwrap();

            // Yield so the download task drains chunk 1 and awaits `next_chunk()` on the stalled channel.
            for _ in 0..5 {
                tokio::task::yield_now().await;
            }
            cancel_llm_download(spec.id, &state).unwrap();

            tokio::time::timeout(Duration::from_millis(250), handle)
                .await
                .expect("stalled download must cancel immediately without waiting for next chunk")
                .unwrap();

            drop(tx);
            let last = sink.progress.lock().unwrap().last().unwrap().clone();
            assert_eq!(last.status, "cancelled");
            assert!(!final_path.exists());
            assert!(!part_path.exists());
            assert!(state.downloads.lock().unwrap().is_empty());
        });
    }

    #[test]
    fn test_request_config_sets_bounded_max_tokens_and_qwen3_json_stop_tokens() {
        let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();

        let branch_cfg = LlmRequestConfig::for_task(spec, LLM_TASK_BRANCH_TITLE, false);
        assert_eq!(branch_cfg.max_tokens, MAX_TOKENS_BRANCH_TITLE);
        assert_eq!(branch_cfg.timeout, INFERENCE_TIMEOUT);
        assert_eq!(branch_cfg.enable_thinking, None);
        assert!(branch_cfg.stop_tokens.is_empty());

        let commit_cfg = LlmRequestConfig::for_task(spec, LLM_TASK_COMMIT_SUMMARY, false);
        assert_eq!(commit_cfg.max_tokens, MAX_TOKENS_COMMIT_SUMMARY);
        assert!(commit_cfg.stop_tokens.is_empty());

        let create_pr_cfg = LlmRequestConfig::for_task(spec, LLM_TASK_CREATE_PR, true);
        assert_eq!(create_pr_cfg.max_tokens, MAX_TOKENS_CREATE_PR);
        assert_eq!(create_pr_cfg.enable_thinking, Some(false));
        assert_eq!(
            create_pr_cfg.stop_tokens,
            vec![QWEN3_LLGUIDANCE_EOS_STOP_TOKEN.to_string()]
        );

        let update_pr_cfg = LlmRequestConfig::for_task(spec, LLM_TASK_UPDATE_PR_DESCRIPTION, false);
        assert_eq!(update_pr_cfg.max_tokens, MAX_TOKENS_UPDATE_PR_DESCRIPTION);
        assert_eq!(update_pr_cfg.enable_thinking, None);
        assert!(update_pr_cfg.stop_tokens.is_empty());

        let fallback_cfg = LlmRequestConfig::for_task(spec, "custom_task", false);
        assert_eq!(fallback_cfg.max_tokens, MAX_TOKENS_DEFAULT);
        assert!(fallback_cfg.max_tokens < 4096);
    }

    #[test]
    fn test_run_with_inference_timeout_and_usage_log_recording() {
        let (_tmp, dir, db_conn) = setup_llm_test_env(true);
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let timeout_err = rt.block_on(async {
            let (ok_val, _) =
                run_with_inference_timeout(Duration::from_millis(200), false, 0, async {
                    Ok::<_, &str>("done")
                })
                .await
                .expect("fast future should succeed");
            assert_eq!(ok_val, "done");

            let inf_err = run_with_inference_timeout(Duration::from_millis(200), true, 12, async {
                Err::<String, _>("cuda oom")
            })
            .await
            .expect_err("failed future should return Inference error");
            assert_eq!(inf_err.kind, LlmCompletionErrorKind::Inference);
            assert_eq!(inf_err.message, "cuda oom");
            assert!(inf_err.metrics.cold_load);
            assert_eq!(inf_err.metrics.model_load_ms, 12);

            run_with_inference_timeout(
                Duration::from_millis(25),
                false,
                0,
                std::future::pending::<Result<String, String>>(),
            )
            .await
            .expect_err("stalled future should time out")
        });

        assert_eq!(timeout_err.kind, LlmCompletionErrorKind::Timeout);
        assert!(timeout_err.message.contains("timed out"));

        let backend = Arc::new(MockLlmBackend::returning(Err(timeout_err)));
        let state = LlmState::with_backend(Arc::clone(&backend) as Arc<dyn LlmInferenceBackend>);
        let sink = MockLlmEventSink::default();
        let schema = serde_json::json!({
            "type": "object",
            "properties": { "title": { "type": "string" } },
            "required": ["title"]
        });

        let err_msg = rt
            .block_on(generate_json_completion(
                None,
                LLM_TASK_CREATE_PR,
                "sys",
                "usr",
                &schema,
                &dir,
                &state,
                &db_conn,
                &sink,
            ))
            .unwrap_err();
        assert!(err_msg.contains("Failed to generate create_pr"));
        assert!(err_msg.contains("timed out"));

        let configs = backend.configs.lock().unwrap();
        assert_eq!(configs.len(), 1);
        assert_eq!(configs[0].max_tokens, MAX_TOKENS_CREATE_PR);
        assert_eq!(configs[0].enable_thinking, Some(false));
        assert_eq!(
            configs[0].stop_tokens,
            vec![QWEN3_LLGUIDANCE_EOS_STOP_TOKEN.to_string()]
        );

        let logs = list_llm_usage_logs(&db_conn, None).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].task_type, LLM_TASK_CREATE_PR);
        assert!(logs[0].error.as_deref().unwrap().contains("timed out"));
        assert_eq!(sink.usage_count.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn test_loaded_engine_keeps_model_while_active_and_unloads_after_idle() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let idle_delay = Duration::from_millis(40);
            assert!(IDLE_UNLOAD_DURATION >= Duration::from_secs(60));
            let engine = LoadedEngine::<usize>::new(idle_delay);
            let load_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));

            let load_model = || {
                let counter = Arc::clone(&load_count);
                async move {
                    let id = counter.fetch_add(1, Ordering::SeqCst) + 1;
                    Ok::<usize, String>(id)
                }
            };

            let (guard1, cold1, _) = engine.get_or_load(load_model).await.unwrap();
            assert!(cold1);
            assert_eq!(*guard1.model().as_ref(), 1);
            assert_eq!(engine.active_requests(), 1);
            assert!(engine.is_loaded());

            // Staying active longer than idle_delay must NOT unload the model.
            tokio::time::sleep(idle_delay * 2).await;
            assert!(engine.is_loaded());
            assert_eq!(engine.active_requests(), 1);

            // A concurrent request reuses the exact same loaded model (no duplicate load).
            let (guard2, cold2, _) = engine.get_or_load(load_model).await.unwrap();
            assert!(!cold2);
            assert!(Arc::ptr_eq(guard1.model(), guard2.model()));
            assert_eq!(load_count.load(Ordering::SeqCst), 1);
            assert_eq!(engine.active_requests(), 2);

            // Dropping one of two active guards must NOT schedule unload.
            drop(guard1);
            assert_eq!(engine.active_requests(), 1);
            tokio::time::sleep(idle_delay * 2).await;
            assert!(engine.is_loaded());

            // Dropping the last guard schedules idle unload; a new request before the deadline cancels it.
            drop(guard2);
            assert_eq!(engine.active_requests(), 0);
            tokio::time::sleep(idle_delay / 2).await;
            assert!(engine.is_loaded());

            let (guard3, cold3, _) = engine.get_or_load(load_model).await.unwrap();
            assert!(!cold3);
            assert_eq!(load_count.load(Ordering::SeqCst), 1);
            // Wait past guard2's original deadline while guard3 is active.
            tokio::time::sleep(idle_delay * 2).await;
            assert!(engine.is_loaded());

            // Now drop guard3 and wait for the idle unload to complete.
            drop(guard3);
            assert_eq!(engine.active_requests(), 0);
            tokio::time::sleep(idle_delay * 2).await;
            assert!(!engine.is_loaded());

            // Next request cold-loads a new instance.
            let (guard4, cold4, _) = engine.get_or_load(load_model).await.unwrap();
            assert!(cold4);
            assert_eq!(*guard4.model().as_ref(), 2);
            assert_eq!(load_count.load(Ordering::SeqCst), 2);

            // Invalidate clears cache without affecting the in-flight guard.
            engine.invalidate().await;
            assert!(!engine.is_loaded());
            drop(guard4);
            assert_eq!(engine.active_requests(), 0);
        });
    }

    #[test]
    fn test_loaded_engine_raii_guard_decrements_on_panic_and_timeout() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let idle_delay = Duration::from_millis(30);
            let engine = LoadedEngine::<usize>::new(idle_delay);

            // 1. Panic unwind drops the guard and decrements active_requests to 0.
            let (guard, cold, _) = engine
                .get_or_load(|| async { Ok::<usize, String>(7) })
                .await
                .unwrap();
            assert!(cold);
            assert_eq!(engine.active_requests(), 1);

            let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
                let _held = guard;
                panic!("simulated inference panic");
            }));
            assert!(panicked.is_err());
            assert_eq!(engine.active_requests(), 0);

            tokio::time::sleep(idle_delay * 2).await;
            assert!(!engine.is_loaded());

            // 2. Inference error path drops the guard and decrements active_requests to 0.
            let (guard_err, _, _) = engine
                .get_or_load(|| async { Ok::<usize, String>(8) })
                .await
                .unwrap();
            assert_eq!(engine.active_requests(), 1);
            let failed = async {
                let _held = guard_err;
                run_with_inference_timeout(Duration::from_millis(50), false, 0, async {
                    Err::<String, _>("simulated inference error")
                })
                .await
            }
            .await;
            assert_eq!(failed.unwrap_err().kind, LlmCompletionErrorKind::Inference);
            assert_eq!(engine.active_requests(), 0);

            tokio::time::sleep(idle_delay * 2).await;
            assert!(!engine.is_loaded());

            // 3. Timeout error path drops the guard and decrements active_requests to 0.
            let (guard_timeout, _, _) = engine
                .get_or_load(|| async { Ok::<usize, String>(9) })
                .await
                .unwrap();
            assert_eq!(engine.active_requests(), 1);
            let timed_out = async {
                let _held = guard_timeout;
                run_with_inference_timeout(
                    Duration::from_millis(15),
                    false,
                    0,
                    std::future::pending::<Result<String, String>>(),
                )
                .await
            }
            .await;
            assert_eq!(timed_out.unwrap_err().kind, LlmCompletionErrorKind::Timeout);
            assert_eq!(engine.active_requests(), 0);

            tokio::time::sleep(idle_delay * 2).await;
            assert!(!engine.is_loaded());
        });
    }

    #[cfg(feature = "local-llm")]
    #[test]
    #[ignore = "Requires locally downloaded Qwen3-4B-Instruct-2507-Q4_K_M.gguf in ~/.sfapp/llms"]
    fn test_live_qwen3_create_pr_json_completion_terminates_promptly() {
        let home = PathBuf::from(std::env::var("HOME").expect("HOME env var should be set"));
        let model_dir = model_dir_from_home(&home);
        let spec = find_model_spec(DEFAULT_MODEL_ID).unwrap();
        let model_path = model_path_in_dir(&model_dir, spec);
        assert!(
            model_path.is_file(),
            "Expected local model at {}",
            model_path.display()
        );

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let db_conn = Mutex::new(conn);
        let backend = Arc::new(MistralRsBackend::new());
        let state = LlmState::with_backend(Arc::clone(&backend) as Arc<dyn LlmInferenceBackend>);
        let sink = MockLlmEventSink::default();

        let schema = serde_json::json!({
            "type": "object",
            "properties": {
                "title": { "type": "string", "minLength": 1 },
                "summary": { "type": "string", "minLength": 1 }
            },
            "required": ["title", "summary"],
            "additionalProperties": false
        });
        let system_prompt = "You generate GitHub Pull Request titles and concise summaries. Respond ONLY with a valid JSON object containing keys \"title\" (string) and \"summary\" (string). Do not include any commentary outside the JSON.";
        let user_prompt = "Instructions: Generate a clear, concise pull request title and description based on the commits and issue context.\n\nIssue Key: #130\nIssue Title: Fix local LLM hang, bound generation, and track active requests\n\nCommits (main..HEAD):\n- fix(llm): configure <|endoftext|> stop token for Qwen3 JSON schema completions\n- fix(llm): bound max_len per completion type and add inference timeout\n- fix(llm): track active requests with RAII guard before idle unload\n\nReturn JSON: {\"title\": \"...\", \"summary\": \"...\"}";

        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let start1 = Instant::now();
            let raw1 = generate_json_completion(
                Some(DEFAULT_MODEL_ID),
                LLM_TASK_CREATE_PR,
                system_prompt,
                user_prompt,
                &schema,
                &model_dir,
                &state,
                &db_conn,
                &sink,
            )
            .await
            .expect("First Create PR JSON completion should succeed");
            let elapsed1 = start1.elapsed();
            let parsed1: serde_json::Value =
                serde_json::from_str(&raw1).expect("First output should be valid JSON");
            assert!(!parsed1["title"].as_str().unwrap_or("").trim().is_empty());
            assert!(!parsed1["summary"].as_str().unwrap_or("").trim().is_empty());
            assert_eq!(backend.engine.active_requests(), 0);
            assert!(backend.engine.is_loaded());

            let start2 = Instant::now();
            let raw2 = generate_json_completion(
                Some(DEFAULT_MODEL_ID),
                LLM_TASK_CREATE_PR,
                system_prompt,
                user_prompt,
                &schema,
                &model_dir,
                &state,
                &db_conn,
                &sink,
            )
            .await
            .expect("Second Create PR JSON completion should reuse loaded engine");
            let elapsed2 = start2.elapsed();
            let parsed2: serde_json::Value =
                serde_json::from_str(&raw2).expect("Second output should be valid JSON");
            assert!(!parsed2["title"].as_str().unwrap_or("").trim().is_empty());
            assert!(!parsed2["summary"].as_str().unwrap_or("").trim().is_empty());
            assert_eq!(backend.engine.active_requests(), 0);

            let logs = list_llm_usage_logs(&db_conn, None).unwrap();
            assert_eq!(logs.len(), 2);
            // logs[0] is newest (call 2), logs[1] is call 1
            assert!(logs[1].cold_load, "First call should cold-load model");
            assert!(
                !logs[0].cold_load,
                "Second call should reuse cached model without duplicate load"
            );
            assert!(
                logs[1].completion_tokens.unwrap_or(0) < MAX_TOKENS_CREATE_PR as i64,
                "First call should stop promptly after JSON ends, not hit max_tokens"
            );
            assert!(
                logs[0].completion_tokens.unwrap_or(0) < MAX_TOKENS_CREATE_PR as i64,
                "Second call should stop promptly after JSON ends, not hit max_tokens"
            );

            eprintln!(
                "Call 1 (cold): {:?}, tokens={:?}, output={}",
                elapsed1, logs[1].completion_tokens, raw1
            );
            eprintln!(
                "Call 2 (warm): {:?}, tokens={:?}, output={}",
                elapsed2, logs[0].completion_tokens, raw2
            );
        });
    }
}
