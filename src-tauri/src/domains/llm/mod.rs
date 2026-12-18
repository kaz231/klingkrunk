pub mod service;

#[cfg(not(feature = "local-llm"))]
pub use service::DisabledLlmBackend;
#[cfg(feature = "local-llm")]
pub use service::MistralRsBackend;
pub(crate) use service::strip_think_blocks;
pub use service::{
    LLM_DOWNLOAD_PROGRESS_EVENT, LLM_TASK_BRANCH_TITLE, LLM_TASK_COMMIT_SUMMARY,
    LLM_TASK_CREATE_PR, LLM_TASK_UPDATE_PR_DESCRIPTION, LLM_USAGE_RECORDED_EVENT, LLMS_SUBDIR,
    LlmBoxFuture, LlmCompletionError, LlmCompletionErrorKind, LlmCompletionMetrics,
    LlmCompletionOutput, LlmDownloadProgress, LlmEventSink, LlmInferenceBackend, LlmModelInfo,
    LlmModelSpec, LlmRequestConfig, LlmState, SUPPORTED_MODELS, cancel_llm_download,
    clear_llm_usage_logs, delete_llm_model, find_model_spec, generate_branch_title,
    generate_commit_summary, generate_json_completion, generate_raw_completion, list_llm_models,
    list_llm_usage_logs, local_llm_disabled_error, model_dir_from_home, model_path_in_dir,
    sanitize_branch_slug, sanitize_commit_summary, start_download_model,
};
