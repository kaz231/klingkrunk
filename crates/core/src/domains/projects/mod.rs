mod files;
mod repository;
mod techs;
mod vscode;

pub use files::{MAX_PREVIEW_FILE_BYTES, ProjectFileContent, ProjectFilePath, read_project_file};

pub use repository::{
    DEFAULT_ORCHESTRATOR_AGENT_ID, DEFAULT_ORCHESTRATOR_MODEL, Project, ProjectName, ProjectNote,
    add_project, clear_github_connector_from_projects, clear_slack_connector_from_projects,
    count_projects_using_github_connector, count_projects_using_slack_connector,
    create_project_note, delete_project_note, get_project, get_project_note,
    insert_or_update_project, list_project_notes, list_projects, remove_project, rename_project,
    set_project_github_connector, set_project_issue_source, set_project_jira_jql,
    set_project_orchestrator_settings, set_project_slack_connector, update_project_note,
    validate_issue_source, validate_project_folder,
};
pub use techs::{
    GoTechInfo, JavascriptTechInfo, PackageManager, ProjectTechnologies, detect_package_manager,
    detect_project_technologies,
};
pub use vscode::{
    VSCODE_CLI_BINARY, is_vscode_available, open_project_file_in_vscode,
    open_project_file_in_vscode_with, open_project_in_vscode, open_project_in_vscode_with,
    resolve_vscode_binary, resolve_vscode_binary_with, vscode_bin,
};
