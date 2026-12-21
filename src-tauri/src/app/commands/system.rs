use crate::app;
use klingkrunk_core::domains::agents;
use klingkrunk_core::domains::git::{self, GitInfo, WorktreeInfo};
use klingkrunk_core::domains::projects;

/// Reads git branch and remote information for a repository directory.
#[tauri::command]
pub async fn get_git_info(path: String) -> Result<GitInfo, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_git_info");
    tauri::async_runtime::spawn_blocking(move || git::get_git_info(&path))
        .await
        .map_err(|e| e.to_string())
}

/// Detects languages, frameworks, and tooling present in a project folder.
#[tauri::command]
pub async fn detect_project_technologies(
    path: String,
) -> Result<projects::ProjectTechnologies, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_project_technologies");
    tauri::async_runtime::spawn_blocking(move || projects::detect_project_technologies(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Lists git worktrees managed for the given project repository.
#[tauri::command]
pub async fn list_worktrees(
    path: String,
    app: tauri::AppHandle,
) -> Result<Vec<WorktreeInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_worktrees");
    let worktrees_root = app::paths::app_dir(&app, "worktrees")?;

    tauri::async_runtime::spawn_blocking(move || git::list_worktrees_in_dir(&worktrees_root, &path))
        .await
        .map_err(|e| e.to_string())?
}

/// Creates a git worktree for a project repository under the app worktrees directory.
#[tauri::command]
pub async fn create_worktree(
    path: String,
    name: String,
    app: tauri::AppHandle,
) -> Result<WorktreeInfo, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_worktree");
    let worktrees_root = app::paths::app_dir(&app, "worktrees")?;

    tauri::async_runtime::spawn_blocking(move || {
        git::create_worktree_in_dir(&worktrees_root, &path, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Removes a managed git worktree for a project repository.
#[tauri::command]
pub async fn remove_worktree(
    path: String,
    name: String,
    force: Option<bool>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("remove_worktree");
    let worktrees_root = app::paths::app_dir(&app, "worktrees")?;

    tauri::async_runtime::spawn_blocking(move || {
        git::remove_worktree_in_dir(&worktrees_root, &path, &name, force.unwrap_or(false))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Detects locally installed coding agent CLIs.
#[tauri::command]
pub fn detect_coding_agents() -> Vec<agents::DetectedCodingAgent> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_coding_agents");
    agents::CodingAgentsDetector::new().detect_available()
}

/// Lists models supported by the specified coding agent CLI.
#[tauri::command]
pub async fn list_coding_agent_models(
    agent_id: String,
) -> Result<Vec<agents::CodingAgentModel>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_coding_agent_models");
    tauri::async_runtime::spawn_blocking(move || match agents::resolve_coding_agent(&agent_id) {
        Some(agent) => agent.list_models(),
        None => Ok(Vec::new()),
    })
    .await
    .map_err(|e| format!("Failed to list coding agent models: {e}"))?
}

/// Opens a project folder in the OS file manager.
#[tauri::command]
pub fn open_project_folder(path: String, app: tauri::AppHandle) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_project_folder");
    let dir = std::path::Path::new(&path);
    if !dir.is_dir() {
        return Err(format!("Folder does not exist: {path}"));
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Returns whether the VS Code CLI is available on the system.
#[tauri::command]
pub fn is_vscode_available() -> bool {
    let _ipc_guard = crate::diagnostics::ipc_guard("is_vscode_available");
    projects::is_vscode_available()
}

/// Opens a project folder in VS Code.
#[tauri::command]
pub async fn open_project_in_vscode(path: String) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_project_in_vscode");
    tauri::async_runtime::spawn_blocking(move || projects::open_project_in_vscode(&path))
        .await
        .map_err(|e| format!("Failed to launch VS Code: {e}"))?
}

/// Reads a project file's text contents after validating it stays inside `project_path`.
#[tauri::command]
pub async fn read_project_file(
    project_path: String,
    relative_path: String,
) -> Result<projects::ProjectFileContent, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("read_project_file");
    tauri::async_runtime::spawn_blocking(move || {
        projects::read_project_file(&project_path, &relative_path)
    })
    .await
    .map_err(|e| format!("Failed to read project file: {e}"))?
}

/// Opens a project file in VS Code after validating it stays inside `project_path`.
#[tauri::command]
pub async fn open_project_file_in_vscode(
    project_path: String,
    relative_path: String,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_project_file_in_vscode");
    tauri::async_runtime::spawn_blocking(move || {
        projects::open_project_file_in_vscode(&project_path, &relative_path)
    })
    .await
    .map_err(|e| format!("Failed to launch VS Code: {e}"))?
}

/// Reveals a project file in the OS file manager (Finder on macOS).
#[tauri::command]
pub async fn reveal_project_file_in_finder(
    project_path: String,
    relative_path: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("reveal_project_file_in_finder");
    let resolved = tauri::async_runtime::spawn_blocking(move || {
        projects::ProjectFilePath::resolve(&project_path, &relative_path)
    })
    .await
    .map_err(|e| format!("Failed to resolve project file: {e}"))??;
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .reveal_item_in_dir(resolved.as_path())
        .map_err(|e| e.to_string())
}

/// Opens an `http` or `https` URL in the user's default browser.
#[tauri::command]
pub fn open_external_url(url: String, app: tauri::AppHandle) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_external_url");
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Only http and https URLs can be opened externally".to_string());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| e.to_string())
}
