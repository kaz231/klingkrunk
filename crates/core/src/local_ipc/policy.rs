use super::auth::AuthenticatedPeer;
use super::protocol::{IpcError, IpcErrorCode, IpcRequest, IpcRequestPayload};
use crate::domains::agents::PERMISSION_MODE_PLAN;
use crate::domains::projects::Project;
use crate::domains::workflows::{
    STEP_TYPE_AI_AGENT, STEP_TYPE_COMMIT_PUSH, STEP_TYPE_CREATE_PULL_REQUEST, STEP_TYPE_GITHUB_MCP,
    STEP_TYPE_ISSUE_UPDATE, STEP_TYPE_JS_INSTALL, STEP_TYPE_JS_SCRIPT, STEP_TYPE_MAKEFILE,
    STEP_TYPE_SCRIPT, STEP_TYPE_SLACK_NOTIFICATION, STEP_TYPE_UPDATE_PR_DESCRIPTION,
    WorkflowStepInput, validate_workflow_inputs,
};
use crate::paths::relative_path_segments;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

/// Authorization scopes enforced on the host for authenticated IPC requests.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum IpcScope {
    ProjectsRead,
    WorkflowsRead,
    WorkflowsWrite,
    PrivilegedActions,
}

/// Risk classification for host actions used by [`SecondaryApprovalPolicy`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionRiskClass {
    ReadOnly,
    StandardWrite,
    Privileged,
    Destructive,
    Irreversible,
}

impl ActionRiskClass {
    pub fn requires_secondary_approval(self) -> bool {
        matches!(
            self,
            Self::Privileged | Self::Destructive | Self::Irreversible
        )
    }
}

/// Detailed risk classification for an IPC action.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActionClassification {
    pub risk_class: ActionRiskClass,
    pub reasons: Vec<String>,
}

/// Host-side scope, project, and filesystem root constraints re-validated on every request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostScopePolicy {
    allowed_scopes: BTreeSet<IpcScope>,
    allowed_project_roots: Vec<PathBuf>,
    allowed_project_ids: Option<HashSet<i64>>,
}

impl Default for HostScopePolicy {
    fn default() -> Self {
        Self {
            allowed_scopes: BTreeSet::from([
                IpcScope::ProjectsRead,
                IpcScope::WorkflowsRead,
                IpcScope::WorkflowsWrite,
                IpcScope::PrivilegedActions,
            ]),
            allowed_project_roots: Vec::new(),
            allowed_project_ids: None,
        }
    }
}

impl HostScopePolicy {
    pub fn read_only() -> Self {
        Self {
            allowed_scopes: BTreeSet::from([IpcScope::ProjectsRead, IpcScope::WorkflowsRead]),
            allowed_project_roots: Vec::new(),
            allowed_project_ids: None,
        }
    }

    pub fn with_allowed_scopes(mut self, scopes: impl IntoIterator<Item = IpcScope>) -> Self {
        self.allowed_scopes = scopes.into_iter().collect();
        self
    }

    pub fn with_allowed_project_roots(mut self, roots: impl IntoIterator<Item = PathBuf>) -> Self {
        self.allowed_project_roots = roots.into_iter().collect();
        self
    }

    pub fn with_allowed_project_ids(mut self, ids: impl IntoIterator<Item = i64>) -> Self {
        self.allowed_project_ids = Some(ids.into_iter().collect());
        self
    }

    pub fn allows_scope(&self, scope: IpcScope) -> bool {
        self.allowed_scopes.contains(&scope)
    }

    pub fn allows_project_id(&self, project_id: i64) -> bool {
        self.allowed_project_ids
            .as_ref()
            .is_none_or(|allowed| allowed.contains(&project_id))
    }

    pub fn allowed_project_roots(&self) -> &[PathBuf] {
        &self.allowed_project_roots
    }

    /// Returns `true` when `project` satisfies both ID and filesystem root allowlists.
    pub fn allows_project(&self, project: &Project) -> bool {
        if !self.allows_project_id(project.id) {
            return false;
        }
        if self.allowed_project_roots.is_empty() {
            return true;
        }
        validate_project_path_for_scope(&project.path, &self.allowed_project_roots).is_ok()
    }
}

/// Prompt metadata passed to a host-side secondary approval gate.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SecondaryApprovalPrompt {
    pub method: String,
    pub risk_class: ActionRiskClass,
    pub target_project_id: Option<i64>,
    pub target_workflow_id: Option<i64>,
    pub summary: String,
    pub reasons: Vec<String>,
    pub peer_uid: u32,
    pub client_pid: Option<u32>,
    pub client_name: Option<String>,
}

/// Result of evaluating [`SecondaryApprovalPolicy`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApprovalRequirement {
    NotRequired,
    Required(SecondaryApprovalPrompt),
}

/// Decision returned by a [`SecondaryApprovalGate`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SecondaryApprovalDecision {
    Allow,
    Deny { reason: Option<String> },
}

/// Context provided to [`SecondaryApprovalPolicy::evaluate`].
#[derive(Debug, Clone)]
pub struct HostPolicyContext<'a> {
    pub peer: &'a AuthenticatedPeer,
    pub request: &'a IpcRequest,
    pub classification: &'a ActionClassification,
    pub target_project: Option<&'a Project>,
}

/// Policy interface deciding whether an authenticated IPC request requires
/// explicit secondary approval on the host before execution.
pub trait SecondaryApprovalPolicy: Send + Sync {
    fn evaluate(&self, ctx: &HostPolicyContext<'_>) -> ApprovalRequirement;
}

/// Host approval handler invoked when [`SecondaryApprovalPolicy`] requires secondary approval.
pub trait SecondaryApprovalGate: Send + Sync {
    fn request_approval(
        &self,
        prompt: &SecondaryApprovalPrompt,
    ) -> Result<SecondaryApprovalDecision, String>;
}

/// Default host policy requiring secondary approval for any destructive,
/// irreversible, or privileged action.
#[derive(Debug, Clone, Copy, Default)]
pub struct DefaultHostApprovalPolicy {
    pub require_for_all_writes: bool,
}

impl SecondaryApprovalPolicy for DefaultHostApprovalPolicy {
    fn evaluate(&self, ctx: &HostPolicyContext<'_>) -> ApprovalRequirement {
        let needs_approval = ctx.classification.risk_class.requires_secondary_approval()
            || (self.require_for_all_writes
                && ctx.classification.risk_class == ActionRiskClass::StandardWrite);

        if !needs_approval {
            return ApprovalRequirement::NotRequired;
        }

        let (target_project_id, target_workflow_id, summary) =
            summarize_target(&ctx.request.payload, ctx.target_project);

        ApprovalRequirement::Required(SecondaryApprovalPrompt {
            method: ctx.request.payload.method_name().to_string(),
            risk_class: ctx.classification.risk_class,
            target_project_id,
            target_workflow_id,
            summary,
            reasons: ctx.classification.reasons.clone(),
            peer_uid: ctx.peer.peer.uid,
            client_pid: ctx.peer.client_pid,
            client_name: ctx.peer.client_name.clone(),
        })
    }
}

/// Fail-closed approval gate rejecting every action requiring secondary approval.
#[derive(Debug, Default)]
pub struct DenyAllApprovalGate;

impl SecondaryApprovalGate for DenyAllApprovalGate {
    fn request_approval(
        &self,
        prompt: &SecondaryApprovalPrompt,
    ) -> Result<SecondaryApprovalDecision, String> {
        Ok(SecondaryApprovalDecision::Deny {
            reason: Some(format!(
                "Secondary host approval denied for '{}' (no interactive approval gate configured)",
                prompt.method
            )),
        })
    }
}

/// Host-side policy enforcer combining user isolation, scope/path/input validation,
/// and secondary approval checks.
pub struct HostPolicyEngine {
    host_uid: u32,
    scope_policy: HostScopePolicy,
    approval_policy: Arc<dyn SecondaryApprovalPolicy>,
    approval_gate: Arc<dyn SecondaryApprovalGate>,
}

impl HostPolicyEngine {
    pub fn new(
        host_uid: u32,
        scope_policy: HostScopePolicy,
        approval_policy: Arc<dyn SecondaryApprovalPolicy>,
        approval_gate: Arc<dyn SecondaryApprovalGate>,
    ) -> Self {
        Self {
            host_uid,
            scope_policy,
            approval_policy,
            approval_gate,
        }
    }

    pub fn scope_policy(&self) -> &HostScopePolicy {
        &self.scope_policy
    }

    /// Validates peer isolation, protocol version, scopes, and request inputs
    /// without invoking the secondary approval gate.
    pub fn validate_policy_and_inputs(
        &self,
        peer: &AuthenticatedPeer,
        request: &IpcRequest,
        target_project: Option<&Project>,
    ) -> Result<ActionClassification, IpcError> {
        if peer.peer.uid != self.host_uid {
            return Err(IpcError::new(
                IpcErrorCode::Forbidden,
                "Peer UID does not match host user",
            ));
        }

        request.validate_version()?;

        let classification = classify_ipc_action(&request.payload);
        for scope in required_scopes(&request.payload, &classification) {
            if !self.scope_policy.allows_scope(scope) {
                return Err(IpcError::new(
                    IpcErrorCode::Forbidden,
                    format!("Scope {scope:?} is not permitted for this IPC session"),
                ));
            }
        }

        validate_request_inputs(&request.payload, &self.scope_policy, target_project)?;
        Ok(classification)
    }

    /// Re-validates user isolation, scopes, paths, inputs, and secondary approval
    /// before executing an authenticated IPC request on the host.
    pub fn authorize_request(
        &self,
        peer: &AuthenticatedPeer,
        request: &IpcRequest,
        target_project: Option<&Project>,
    ) -> Result<ActionClassification, IpcError> {
        let classification = self.validate_policy_and_inputs(peer, request, target_project)?;

        let ctx = HostPolicyContext {
            peer,
            request,
            classification: &classification,
            target_project,
        };
        if let ApprovalRequirement::Required(prompt) = self.approval_policy.evaluate(&ctx) {
            match self.approval_gate.request_approval(&prompt) {
                Ok(SecondaryApprovalDecision::Allow) => {}
                Ok(SecondaryApprovalDecision::Deny { reason }) => {
                    return Err(IpcError::new(
                        IpcErrorCode::ApprovalRequired,
                        reason.unwrap_or_else(|| {
                            format!("Secondary host approval denied for '{}'", prompt.method)
                        }),
                    ));
                }
                Err(err) => {
                    return Err(IpcError::new(
                        IpcErrorCode::ApprovalRequired,
                        format!("Secondary host approval failed closed: {err}"),
                    ));
                }
            }
        }

        Ok(classification)
    }
}

/// Computes the scopes required to execute `payload` given its risk `classification`.
pub fn required_scopes(
    payload: &IpcRequestPayload,
    classification: &ActionClassification,
) -> Vec<IpcScope> {
    let mut scopes = match payload {
        IpcRequestPayload::Authenticate(_) => Vec::new(),
        IpcRequestPayload::ListProjects(_) | IpcRequestPayload::GetProject(_) => {
            vec![IpcScope::ProjectsRead]
        }
        IpcRequestPayload::ListWorkflows(_) => vec![IpcScope::WorkflowsRead],
        IpcRequestPayload::CreateWorkflow(_) | IpcRequestPayload::UpdateWorkflow(_) => {
            vec![IpcScope::WorkflowsWrite]
        }
    };
    if classification.risk_class.requires_secondary_approval() {
        scopes.push(IpcScope::PrivilegedActions);
    }
    scopes
}

/// Classifies an IPC request payload as read-only, standard write, privileged,
/// or destructive/irreversible.
pub fn classify_ipc_action(payload: &IpcRequestPayload) -> ActionClassification {
    match payload {
        IpcRequestPayload::Authenticate(_)
        | IpcRequestPayload::ListProjects(_)
        | IpcRequestPayload::GetProject(_)
        | IpcRequestPayload::ListWorkflows(_) => ActionClassification {
            risk_class: ActionRiskClass::ReadOnly,
            reasons: Vec::new(),
        },
        IpcRequestPayload::CreateWorkflow(req) => {
            let mut reasons = Vec::new();
            if req.is_default {
                reasons.push("Marks workflow as project default".to_string());
            }
            collect_privileged_step_reasons(&req.steps, "step", &mut reasons);
            let risk_class = if reasons.is_empty() {
                ActionRiskClass::StandardWrite
            } else {
                ActionRiskClass::Privileged
            };
            ActionClassification {
                risk_class,
                reasons,
            }
        }
        IpcRequestPayload::UpdateWorkflow(req) => {
            let mut reasons = vec![format!(
                "Replaces existing workflow {} configuration and steps",
                req.workflow_id
            )];
            if req.is_default {
                reasons.push("Marks workflow as project default".to_string());
            }
            collect_privileged_step_reasons(&req.steps, "step", &mut reasons);
            ActionClassification {
                risk_class: ActionRiskClass::Destructive,
                reasons,
            }
        }
    }
}

/// Validates a project directory path on the host against basic path safety
/// invariants and optional canonical workspace root allowlists.
pub fn validate_project_path_for_scope(
    raw_path: &str,
    allowed_roots: &[PathBuf],
) -> Result<PathBuf, IpcError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            "Project path is empty or contains NUL bytes",
        ));
    }

    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            "Project path must be absolute",
        ));
    }
    if path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(IpcError::new(
            IpcErrorCode::Forbidden,
            "Project path cannot contain parent traversal segments",
        ));
    }

    let meta = fs::metadata(path).map_err(|_| {
        IpcError::new(
            IpcErrorCode::NotFound,
            format!("Project directory does not exist: {trimmed}"),
        )
    })?;
    if !meta.is_dir() {
        return Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            format!("Project path is not a directory: {trimmed}"),
        ));
    }

    let canonical = fs::canonicalize(path).map_err(|e| {
        IpcError::new(
            IpcErrorCode::InvalidInput,
            format!("Failed to resolve canonical project path: {e}"),
        )
    })?;

    if !allowed_roots.is_empty() {
        let mut inside_root = false;
        for root in allowed_roots {
            if let Ok(canonical_root) = fs::canonicalize(root)
                && canonical.starts_with(&canonical_root)
            {
                inside_root = true;
                break;
            }
        }
        if !inside_root {
            return Err(IpcError::new(
                IpcErrorCode::Forbidden,
                format!(
                    "Project path {} is outside allowed host roots",
                    canonical.display()
                ),
            ));
        }
    }

    Ok(canonical)
}

fn validate_request_inputs(
    payload: &IpcRequestPayload,
    scope_policy: &HostScopePolicy,
    target_project: Option<&Project>,
) -> Result<(), IpcError> {
    if let Some(project) = target_project {
        if !scope_policy.allows_project_id(project.id) {
            return Err(IpcError::new(
                IpcErrorCode::Forbidden,
                format!("Access to project {} is not permitted", project.id),
            ));
        }
        validate_project_path_for_scope(&project.path, scope_policy.allowed_project_roots())?;
    }

    match payload {
        IpcRequestPayload::Authenticate(_) => Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            "Authenticate is only valid as the initial handshake message",
        )),
        IpcRequestPayload::ListProjects(_) => Ok(()),
        IpcRequestPayload::GetProject(req) => {
            validate_positive_project_id(req.project_id, scope_policy, target_project)
        }
        IpcRequestPayload::ListWorkflows(req) => {
            validate_positive_project_id(req.project_id, scope_policy, target_project)
        }
        IpcRequestPayload::CreateWorkflow(req) => {
            validate_positive_project_id(req.project_id, scope_policy, target_project)?;
            validate_workflow_payload_on_host(
                &req.name,
                &req.branch_template,
                req.base_branch.as_deref(),
                &req.steps,
            )
        }
        IpcRequestPayload::UpdateWorkflow(req) => {
            if req.workflow_id <= 0 {
                return Err(IpcError::new(
                    IpcErrorCode::InvalidInput,
                    "workflow_id must be positive",
                ));
            }
            validate_workflow_payload_on_host(
                &req.name,
                &req.branch_template,
                req.base_branch.as_deref(),
                &req.steps,
            )
        }
    }
}

fn validate_positive_project_id(
    project_id: i64,
    scope_policy: &HostScopePolicy,
    target_project: Option<&Project>,
) -> Result<(), IpcError> {
    if project_id <= 0 {
        return Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            "project_id must be positive",
        ));
    }
    if let Some(project) = target_project
        && project.id != project_id
    {
        return Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            format!(
                "Target project {} does not match requested project_id {project_id}",
                project.id
            ),
        ));
    }
    if !scope_policy.allows_project_id(project_id) {
        return Err(IpcError::new(
            IpcErrorCode::Forbidden,
            format!("Access to project {project_id} is not permitted"),
        ));
    }
    Ok(())
}

fn validate_workflow_payload_on_host(
    name: &str,
    branch_template: &str,
    base_branch: Option<&str>,
    steps: &[WorkflowStepInput],
) -> Result<(), IpcError> {
    if let Some(base) = base_branch
        && (base.contains('\0') || base.chars().any(char::is_control))
    {
        return Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            "base_branch contains invalid control characters",
        ));
    }

    validate_workflow_inputs(name, branch_template, steps)
        .map_err(|err| IpcError::new(IpcErrorCode::InvalidInput, err))?;

    validate_step_paths_recursive(steps)
}

fn validate_step_paths_recursive(steps: &[WorkflowStepInput]) -> Result<(), IpcError> {
    for (idx, step) in steps.iter().enumerate() {
        if let Some(pr_cfg) = &step.create_pr_config {
            if let Some(tpl) = pr_cfg
                .template_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                && relative_path_segments(tpl).is_err()
            {
                return Err(IpcError::new(
                    IpcErrorCode::Forbidden,
                    format!(
                        "Workflow step {} create_pr_config.template_path must be a safe relative path",
                        idx + 1
                    ),
                ));
            }
            validate_step_paths_recursive(&pr_cfg.review_sub_workflow)?;
            validate_step_paths_recursive(&pr_cfg.conflict_sub_workflow)?;
            validate_step_paths_recursive(&pr_cfg.merged_sub_workflow)?;
            for manual in &pr_cfg.manual_sub_workflows {
                validate_step_paths_recursive(&manual.steps)?;
            }
            if let Some(af) = &pr_cfg.action_failure_sub_workflow {
                validate_step_paths_recursive(&af.steps)?;
            }
        }
        validate_step_paths_recursive(&step.failure_sub_workflow)?;
    }
    Ok(())
}

fn collect_privileged_step_reasons(
    steps: &[WorkflowStepInput],
    prefix: &str,
    reasons: &mut Vec<String>,
) {
    for (idx, step) in steps.iter().enumerate() {
        let label = format!("{prefix} {}", idx + 1);
        match step.step_type.as_str() {
            STEP_TYPE_SCRIPT | STEP_TYPE_JS_SCRIPT | STEP_TYPE_JS_INSTALL | STEP_TYPE_MAKEFILE => {
                reasons.push(format!(
                    "{label} executes shell/build commands ({})",
                    step.step_type
                ));
            }
            STEP_TYPE_COMMIT_PUSH
            | STEP_TYPE_CREATE_PULL_REQUEST
            | STEP_TYPE_UPDATE_PR_DESCRIPTION
            | STEP_TYPE_GITHUB_MCP
            | STEP_TYPE_ISSUE_UPDATE
            | STEP_TYPE_SLACK_NOTIFICATION => {
                reasons.push(format!(
                    "{label} performs external git/provider mutation ({})",
                    step.step_type
                ));
            }
            STEP_TYPE_AI_AGENT => {
                let is_sandboxed_readonly = step.config.as_ref().is_some_and(|cfg| {
                    cfg.sandbox && cfg.permission_mode.trim() == PERMISSION_MODE_PLAN
                });
                if !is_sandboxed_readonly {
                    reasons.push(format!(
                        "{label} runs an AI agent with non-readonly permissions"
                    ));
                }
            }
            _ => {}
        }

        if !step.failure_sub_workflow.is_empty() {
            collect_privileged_step_reasons(
                &step.failure_sub_workflow,
                &format!("{label} failure_sub_workflow"),
                reasons,
            );
        }
        if let Some(pr_cfg) = &step.create_pr_config {
            collect_privileged_step_reasons(
                &pr_cfg.review_sub_workflow,
                &format!("{label} review_sub_workflow"),
                reasons,
            );
            collect_privileged_step_reasons(
                &pr_cfg.conflict_sub_workflow,
                &format!("{label} conflict_sub_workflow"),
                reasons,
            );
            collect_privileged_step_reasons(
                &pr_cfg.merged_sub_workflow,
                &format!("{label} merged_sub_workflow"),
                reasons,
            );
            for manual in &pr_cfg.manual_sub_workflows {
                collect_privileged_step_reasons(
                    &manual.steps,
                    &format!("{label} manual_sub_workflow"),
                    reasons,
                );
            }
            if let Some(af) = &pr_cfg.action_failure_sub_workflow {
                collect_privileged_step_reasons(
                    &af.steps,
                    &format!("{label} action_failure_sub_workflow"),
                    reasons,
                );
            }
        }
    }
}

fn summarize_target(
    payload: &IpcRequestPayload,
    target_project: Option<&Project>,
) -> (Option<i64>, Option<i64>, String) {
    let project_suffix = target_project
        .map(|p| format!(" on project '{}' ({})", p.name, p.path))
        .unwrap_or_default();

    match payload {
        IpcRequestPayload::CreateWorkflow(req) => (
            Some(req.project_id),
            None,
            format!("Create workflow '{}'{}", req.name, project_suffix),
        ),
        IpcRequestPayload::UpdateWorkflow(req) => (
            target_project.map(|p| p.id),
            Some(req.workflow_id),
            format!(
                "Update workflow {} ('{}'){}",
                req.workflow_id, req.name, project_suffix
            ),
        ),
        other => (
            target_project.map(|p| p.id),
            None,
            format!("Execute '{}'{}", other.method_name(), project_suffix),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::workflows::{AiAgentConfig, CreatePullRequestStepConfig};
    use crate::local_ipc::credentials::PeerIdentity;
    use crate::local_ipc::protocol::{
        CreateWorkflowRequest, GetProjectRequest, ListProjectsRequest, UpdateWorkflowRequest,
    };
    use std::sync::Mutex;
    use std::time::Instant;
    use tempfile::TempDir;

    struct RecordingGate {
        decision: SecondaryApprovalDecision,
        prompts: Mutex<Vec<SecondaryApprovalPrompt>>,
    }

    impl RecordingGate {
        fn allow() -> Self {
            Self {
                decision: SecondaryApprovalDecision::Allow,
                prompts: Mutex::new(Vec::new()),
            }
        }

        fn deny(reason: &str) -> Self {
            Self {
                decision: SecondaryApprovalDecision::Deny {
                    reason: Some(reason.to_string()),
                },
                prompts: Mutex::new(Vec::new()),
            }
        }
    }

    impl SecondaryApprovalGate for RecordingGate {
        fn request_approval(
            &self,
            prompt: &SecondaryApprovalPrompt,
        ) -> Result<SecondaryApprovalDecision, String> {
            self.prompts.lock().unwrap().push(prompt.clone());
            Ok(self.decision.clone())
        }
    }

    fn auth_peer(uid: u32) -> AuthenticatedPeer {
        AuthenticatedPeer {
            peer: PeerIdentity {
                uid,
                pid: Some(1234),
            },
            client_pid: Some(1234),
            client_name: Some("mcp-server".to_string()),
            authenticated_at: Instant::now(),
        }
    }

    fn sample_project(id: i64, path: &Path) -> Project {
        Project {
            id,
            name: "Repo".to_string(),
            path: path.to_string_lossy().into_owned(),
            issue_source: "github".to_string(),
            jira_jql: None,
            github_connector_id: None,
            slack_connector_id: None,
            orchestrator_agent_id: "claude".to_string(),
            orchestrator_model: "sonnet".to_string(),
            orchestrator_workflow_id: None,
            updated_at: "2026-12-21T00:00:00Z".to_string(),
            created_at: "2026-12-21T00:00:00Z".to_string(),
        }
    }

    fn sandboxed_readonly_agent_step() -> WorkflowStepInput {
        WorkflowStepInput {
            step_type: STEP_TYPE_AI_AGENT.to_string(),
            label: Some("Plan".to_string()),
            command: String::new(),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("sonnet".to_string()),
                effort: None,
                permission_mode: PERMISSION_MODE_PLAN.to_string(),
                sandbox: true,
                interactive: false,
                prompt: "Inspect repo".to_string(),
            }),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        }
    }

    fn script_step(command: &str) -> WorkflowStepInput {
        WorkflowStepInput {
            step_type: STEP_TYPE_SCRIPT.to_string(),
            label: Some("Run".to_string()),
            command: command.to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        }
    }

    #[test]
    fn enforces_scopes_project_ids_and_host_path_roots() {
        let root = TempDir::new().unwrap();
        let inside_project = root.path().join("project-a");
        fs::create_dir(&inside_project).unwrap();
        let outside = TempDir::new().unwrap();

        let engine = HostPolicyEngine::new(
            501,
            HostScopePolicy::read_only()
                .with_allowed_project_roots([root.path().to_path_buf()])
                .with_allowed_project_ids([1]),
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        );

        let peer = auth_peer(501);
        let proj_inside = sample_project(1, &inside_project);
        let proj_outside = sample_project(1, outside.path());

        let get_ok = IpcRequest::new(
            None,
            IpcRequestPayload::GetProject(GetProjectRequest { project_id: 1 }),
        );
        assert!(
            engine
                .authorize_request(&peer, &get_ok, Some(&proj_inside))
                .is_ok()
        );

        // Outside allowed root is forbidden.
        let outside_err = engine
            .authorize_request(&peer, &get_ok, Some(&proj_outside))
            .unwrap_err();
        assert_eq!(outside_err.code, IpcErrorCode::Forbidden);

        // Disallowed project ID is forbidden.
        let disallowed_id = IpcRequest::new(
            None,
            IpcRequestPayload::GetProject(GetProjectRequest { project_id: 2 }),
        );
        assert_eq!(
            engine
                .authorize_request(&peer, &disallowed_id, None)
                .unwrap_err()
                .code,
            IpcErrorCode::Forbidden
        );

        // Write scope rejected on read-only policy.
        let write_req = IpcRequest::new(
            None,
            IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                project_id: 1,
                name: "Safe".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: None,
                steps: vec![sandboxed_readonly_agent_step()],
            }),
        );
        assert_eq!(
            engine
                .authorize_request(&peer, &write_req, Some(&proj_inside))
                .unwrap_err()
                .code,
            IpcErrorCode::Forbidden
        );

        // Cross-user peer rejected even after auth object construction.
        let wrong_peer = auth_peer(502);
        assert_eq!(
            engine
                .authorize_request(&wrong_peer, &get_ok, Some(&proj_inside))
                .unwrap_err()
                .code,
            IpcErrorCode::Forbidden
        );
    }

    #[test]
    fn rejects_path_traversal_in_project_or_workflow_steps() {
        let root = TempDir::new().unwrap();
        let proj_dir = root.path().join("repo");
        fs::create_dir(&proj_dir).unwrap();
        let project = sample_project(1, &proj_dir);

        let engine = HostPolicyEngine::new(
            501,
            HostScopePolicy::default(),
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(RecordingGate::allow()),
        );
        let peer = auth_peer(501);

        assert_eq!(
            validate_project_path_for_scope("../escape", &[])
                .unwrap_err()
                .code,
            IpcErrorCode::InvalidInput
        );
        assert_eq!(
            validate_project_path_for_scope("/tmp/../etc", &[])
                .unwrap_err()
                .code,
            IpcErrorCode::Forbidden
        );

        // Reject traversal in create_pr_config.template_path.
        let mut pr_step = sandboxed_readonly_agent_step();
        pr_step.step_type = STEP_TYPE_CREATE_PULL_REQUEST.to_string();
        pr_step.create_pr_config = Some(CreatePullRequestStepConfig {
            agent: "local".to_string(),
            template_path: Some("../../etc/passwd".to_string()),
            ..CreatePullRequestStepConfig::default()
        });
        let req = IpcRequest::new(
            None,
            IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                project_id: 1,
                name: "PR".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: None,
                steps: vec![pr_step],
            }),
        );
        assert_eq!(
            engine
                .authorize_request(&peer, &req, Some(&project))
                .unwrap_err()
                .code,
            IpcErrorCode::Forbidden
        );
    }

    #[test]
    fn secondary_approval_policy_gates_destructive_and_privileged_actions() {
        let root = TempDir::new().unwrap();
        let proj_dir = root.path().join("repo");
        fs::create_dir(&proj_dir).unwrap();
        let project = sample_project(1, &proj_dir);
        let peer = auth_peer(501);

        let allow_gate = Arc::new(RecordingGate::allow());
        let allow_engine = HostPolicyEngine::new(
            501,
            HostScopePolicy::default(),
            Arc::new(DefaultHostApprovalPolicy::default()),
            allow_gate.clone(),
        );

        // Read-only and non-privileged workflow creation do not trigger secondary approval.
        let list_req = IpcRequest::new(
            None,
            IpcRequestPayload::ListProjects(ListProjectsRequest {}),
        );
        let list_class = allow_engine
            .authorize_request(&peer, &list_req, None)
            .unwrap();
        assert_eq!(list_class.risk_class, ActionRiskClass::ReadOnly);

        let safe_create = IpcRequest::new(
            None,
            IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                project_id: 1,
                name: "Plan Only".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: None,
                steps: vec![sandboxed_readonly_agent_step()],
            }),
        );
        let safe_class = allow_engine
            .authorize_request(&peer, &safe_create, Some(&project))
            .unwrap();
        assert_eq!(safe_class.risk_class, ActionRiskClass::StandardWrite);
        assert!(allow_gate.prompts.lock().unwrap().is_empty());

        // Privileged script step requires secondary approval.
        let priv_create = IpcRequest::new(
            None,
            IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                project_id: 1,
                name: "Build".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: None,
                steps: vec![script_step("cargo test")],
            }),
        );
        let priv_class = allow_engine
            .authorize_request(&peer, &priv_create, Some(&project))
            .unwrap();
        assert_eq!(priv_class.risk_class, ActionRiskClass::Privileged);
        assert_eq!(allow_gate.prompts.lock().unwrap().len(), 1);

        // Destructive update_workflow fails closed when denied by gate.
        let deny_engine = HostPolicyEngine::new(
            501,
            HostScopePolicy::default(),
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(RecordingGate::deny("User rejected workflow overwrite")),
        );
        let update_req = IpcRequest::new(
            None,
            IpcRequestPayload::UpdateWorkflow(UpdateWorkflowRequest {
                workflow_id: 7,
                name: "Overwrite".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: None,
                steps: vec![sandboxed_readonly_agent_step()],
            }),
        );
        let deny_err = deny_engine
            .authorize_request(&peer, &update_req, Some(&project))
            .unwrap_err();
        assert_eq!(deny_err.code, IpcErrorCode::ApprovalRequired);
        assert!(
            deny_err
                .message
                .contains("User rejected workflow overwrite")
        );

        // Fail-closed DenyAllApprovalGate blocks destructive/privileged actions by default.
        let default_deny = HostPolicyEngine::new(
            501,
            HostScopePolicy::default(),
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        );
        assert_eq!(
            default_deny
                .authorize_request(&peer, &priv_create, Some(&project))
                .unwrap_err()
                .code,
            IpcErrorCode::ApprovalRequired
        );
    }
}
