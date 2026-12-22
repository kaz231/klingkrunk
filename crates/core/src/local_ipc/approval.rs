use super::policy::{
    ActionRiskClass, SecondaryApprovalDecision, SecondaryApprovalGate, SecondaryApprovalPrompt,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const DEFAULT_SECONDARY_APPROVAL_TIMEOUT_SECS: u64 = 60;
pub const EVENT_LOCAL_IPC_APPROVAL_REQUIRED: &str = "local-ipc://approval-required";
pub const EVENT_LOCAL_IPC_APPROVAL_RESOLVED: &str = "local-ipc://approval-resolved";

pub const DECISION_ALLOW: &str = "allow";
pub const DECISION_DENY: &str = "deny";

/// Serializable prompt payload emitted to interactive host frontends when secondary approval is required.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalIpcApprovalEventPayload {
    pub request_id: String,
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

impl LocalIpcApprovalEventPayload {
    pub fn from_prompt(request_id: String, prompt: &SecondaryApprovalPrompt) -> Self {
        Self {
            request_id,
            method: prompt.method.clone(),
            risk_class: prompt.risk_class,
            target_project_id: prompt.target_project_id,
            target_workflow_id: prompt.target_workflow_id,
            summary: prompt.summary.clone(),
            reasons: prompt.reasons.clone(),
            peer_uid: prompt.peer_uid,
            client_pid: prompt.client_pid,
            client_name: prompt.client_name.clone(),
        }
    }
}

/// Event payload emitted when a pending local IPC secondary approval is resolved, timed out, or cancelled.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalIpcApprovalResolvedPayload {
    pub request_id: String,
    pub decision: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl LocalIpcApprovalResolvedPayload {
    pub fn from_decision(request_id: String, decision: &SecondaryApprovalDecision) -> Self {
        match decision {
            SecondaryApprovalDecision::Allow => Self {
                request_id,
                decision: DECISION_ALLOW.to_string(),
                reason: None,
            },
            SecondaryApprovalDecision::Deny { reason } => Self {
                request_id,
                decision: DECISION_DENY.to_string(),
                reason: reason.clone(),
            },
        }
    }
}

/// Host UI adapter invoked by [`InteractiveApprovalGate`] to surface approval prompts.
pub trait LocalIpcApprovalHost: Send + Sync {
    /// Attempts to unminimize, show, and focus the main application window.
    /// Returns `false` if no main window exists.
    fn focus_main_window(&self) -> bool;

    /// Emits a secondary approval request to the interactive host UI.
    fn emit_approval_required(&self, payload: &LocalIpcApprovalEventPayload) -> Result<(), String>;

    /// Notifies the interactive host UI that a pending request was resolved or expired.
    fn emit_approval_resolved(&self, payload: &LocalIpcApprovalResolvedPayload);
}

struct PendingSecondaryApproval {
    tx: mpsc::SyncSender<SecondaryApprovalDecision>,
}

/// Fail-closed interactive [`SecondaryApprovalGate`] that focuses the main window,
/// emits prompts to a host UI, and waits up to `timeout` (default 60s) for user resolution.
pub struct InteractiveApprovalGate {
    host: Arc<dyn LocalIpcApprovalHost>,
    timeout: Duration,
    pending: Mutex<HashMap<String, PendingSecondaryApproval>>,
    is_shutdown: AtomicBool,
}

impl InteractiveApprovalGate {
    pub fn new(host: Arc<dyn LocalIpcApprovalHost>) -> Self {
        Self::with_timeout(
            host,
            Duration::from_secs(DEFAULT_SECONDARY_APPROVAL_TIMEOUT_SECS),
        )
    }

    pub fn with_timeout(host: Arc<dyn LocalIpcApprovalHost>, timeout: Duration) -> Self {
        Self {
            host,
            timeout,
            pending: Mutex::new(HashMap::new()),
            is_shutdown: AtomicBool::new(false),
        }
    }

    /// Resolves a pending secondary approval request and unblocks the waiting IPC worker.
    pub fn resolve_approval(
        &self,
        request_id: &str,
        decision: SecondaryApprovalDecision,
    ) -> Result<LocalIpcApprovalResolvedPayload, String> {
        let trimmed_id = request_id.trim();
        if trimmed_id.is_empty() {
            return Err("request_id cannot be empty".to_string());
        }

        let entry = {
            let mut guard = self
                .pending
                .lock()
                .map_err(|_| "Local IPC approval gate lock poisoned".to_string())?;
            guard.remove(trimmed_id)
        };

        let Some(entry) = entry else {
            return Err(format!(
                "No pending local IPC approval request found for request_id `{trimmed_id}`"
            ));
        };

        let resolved =
            LocalIpcApprovalResolvedPayload::from_decision(trimmed_id.to_string(), &decision);
        if entry.tx.send(decision).is_err() {
            return Err(format!(
                "Local IPC approval request `{trimmed_id}` is no longer waiting for a decision"
            ));
        }

        self.host.emit_approval_resolved(&resolved);
        Ok(resolved)
    }

    pub fn pending_count(&self) -> usize {
        self.pending.lock().map(|g| g.len()).unwrap_or(0)
    }

    /// Fails closed on all pending requests so blocking IPC workers unblock immediately.
    pub fn shutdown(&self) {
        if self.is_shutdown.swap(true, Ordering::AcqRel) {
            return;
        }
        let drained: Vec<(String, PendingSecondaryApproval)> = self
            .pending
            .lock()
            .map(|mut guard| guard.drain().collect())
            .unwrap_or_default();

        for (request_id, entry) in drained {
            let decision = SecondaryApprovalDecision::Deny {
                reason: Some("Host is shutting down".to_string()),
            };
            let resolved = LocalIpcApprovalResolvedPayload::from_decision(request_id, &decision);
            let _ = entry.tx.send(decision);
            self.host.emit_approval_resolved(&resolved);
        }
    }

    fn remove_pending(&self, request_id: &str) -> Option<PendingSecondaryApproval> {
        self.pending
            .lock()
            .ok()
            .and_then(|mut guard| guard.remove(request_id))
    }
}

impl SecondaryApprovalGate for InteractiveApprovalGate {
    fn request_approval(
        &self,
        prompt: &SecondaryApprovalPrompt,
    ) -> Result<SecondaryApprovalDecision, String> {
        if self.is_shutdown.load(Ordering::Acquire) {
            return Err("Interactive approval gate is shutting down".to_string());
        }

        if !self.host.focus_main_window() {
            return Err(format!(
                "No main application window available to approve '{}'",
                prompt.method
            ));
        }

        let request_id = generate_local_ipc_request_id();
        let payload = LocalIpcApprovalEventPayload::from_prompt(request_id.clone(), prompt);
        let (tx, rx) = mpsc::sync_channel(1);

        {
            let mut guard = self
                .pending
                .lock()
                .map_err(|_| "Local IPC approval gate lock poisoned".to_string())?;
            if self.is_shutdown.load(Ordering::Acquire) {
                return Err("Interactive approval gate is shutting down".to_string());
            }
            guard.insert(request_id.clone(), PendingSecondaryApproval { tx });
        }

        if let Err(err) = self.host.emit_approval_required(&payload) {
            self.remove_pending(&request_id);
            return Err(err);
        }

        match rx.recv_timeout(self.timeout) {
            Ok(decision) => {
                if self.is_shutdown.load(Ordering::Acquire) {
                    return Err("Interactive approval gate is shutting down".to_string());
                }
                Ok(decision)
            }
            Err(RecvTimeoutError::Timeout) => {
                if self.remove_pending(&request_id).is_some() {
                    let reason = format!(
                        "Secondary host approval timed out after {}s for '{}'",
                        self.timeout.as_secs(),
                        prompt.method
                    );
                    self.host
                        .emit_approval_resolved(&LocalIpcApprovalResolvedPayload {
                            request_id,
                            decision: DECISION_DENY.to_string(),
                            reason: Some(reason.clone()),
                        });
                    Err(reason)
                } else if let Ok(decision) = rx.try_recv() {
                    if self.is_shutdown.load(Ordering::Acquire) {
                        Err("Interactive approval gate is shutting down".to_string())
                    } else {
                        Ok(decision)
                    }
                } else {
                    Err("Secondary host approval timed out".to_string())
                }
            }
            Err(RecvTimeoutError::Disconnected) => {
                if self.remove_pending(&request_id).is_some() {
                    self.host
                        .emit_approval_resolved(&LocalIpcApprovalResolvedPayload {
                            request_id,
                            decision: DECISION_DENY.to_string(),
                            reason: Some("Approval request cancelled before decision".to_string()),
                        });
                }
                Err("Approval request cancelled before decision".to_string())
            }
        }
    }
}

impl Drop for InteractiveApprovalGate {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn generate_local_ipc_request_id() -> String {
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        return format!("ipc-req-{nanos:x}-{}", std::process::id());
    }
    let mut out = String::with_capacity(40);
    out.push_str("ipc-req-");
    for b in bytes {
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    struct MockApprovalHost {
        has_window: AtomicBool,
        focus_calls: AtomicUsize,
        emit_error: Mutex<Option<String>>,
        required: Mutex<Vec<LocalIpcApprovalEventPayload>>,
        resolved: Mutex<Vec<LocalIpcApprovalResolvedPayload>>,
    }

    impl MockApprovalHost {
        fn with_window() -> Self {
            Self {
                has_window: AtomicBool::new(true),
                focus_calls: AtomicUsize::new(0),
                emit_error: Mutex::new(None),
                required: Mutex::new(Vec::new()),
                resolved: Mutex::new(Vec::new()),
            }
        }

        fn without_window() -> Self {
            Self {
                has_window: AtomicBool::new(false),
                ..Self::with_window()
            }
        }

        fn failing_emit(msg: &str) -> Self {
            Self {
                emit_error: Mutex::new(Some(msg.to_string())),
                ..Self::with_window()
            }
        }
    }

    impl LocalIpcApprovalHost for MockApprovalHost {
        fn focus_main_window(&self) -> bool {
            self.focus_calls.fetch_add(1, Ordering::AcqRel);
            self.has_window.load(Ordering::Acquire)
        }

        fn emit_approval_required(
            &self,
            payload: &LocalIpcApprovalEventPayload,
        ) -> Result<(), String> {
            if let Some(err) = self.emit_error.lock().unwrap().as_ref() {
                return Err(err.clone());
            }
            self.required.lock().unwrap().push(payload.clone());
            Ok(())
        }

        fn emit_approval_resolved(&self, payload: &LocalIpcApprovalResolvedPayload) {
            self.resolved.lock().unwrap().push(payload.clone());
        }
    }

    fn sample_prompt() -> SecondaryApprovalPrompt {
        SecondaryApprovalPrompt {
            method: "update_workflow".to_string(),
            risk_class: ActionRiskClass::Destructive,
            target_project_id: Some(3),
            target_workflow_id: Some(9),
            summary: "Update workflow 9 ('CI') on project 'Repo' (/tmp/repo)".to_string(),
            reasons: vec!["Replaces existing workflow 9 configuration and steps".to_string()],
            peer_uid: 501,
            client_pid: Some(4321),
            client_name: Some("klingkrunk-mcp".to_string()),
        }
    }

    fn wait_for_required(host: &MockApprovalHost) -> LocalIpcApprovalEventPayload {
        for _ in 0..100 {
            if let Some(item) = host.required.lock().unwrap().first().cloned() {
                return item;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("timed out waiting for approval required event");
    }

    #[test]
    fn allow_decision_focuses_window_emits_prompt_and_returns_allow() {
        let host = Arc::new(MockApprovalHost::with_window());
        let gate = Arc::new(InteractiveApprovalGate::with_timeout(
            host.clone(),
            Duration::from_secs(5),
        ));

        let gate_bg = Arc::clone(&gate);
        let prompt = sample_prompt();
        let handle = std::thread::spawn(move || gate_bg.request_approval(&prompt));

        let emitted = wait_for_required(&host);
        assert_eq!(host.focus_calls.load(Ordering::Acquire), 1);
        assert_eq!(emitted.method, "update_workflow");
        assert_eq!(emitted.risk_class, ActionRiskClass::Destructive);
        assert_eq!(emitted.target_project_id, Some(3));
        assert_eq!(emitted.target_workflow_id, Some(9));
        assert_eq!(emitted.client_name.as_deref(), Some("klingkrunk-mcp"));
        assert_eq!(gate.pending_count(), 1);

        let resolved = gate
            .resolve_approval(&emitted.request_id, SecondaryApprovalDecision::Allow)
            .unwrap();
        assert_eq!(resolved.decision, DECISION_ALLOW);
        assert_eq!(gate.pending_count(), 0);

        let decision = handle.join().unwrap().unwrap();
        assert_eq!(decision, SecondaryApprovalDecision::Allow);
        assert_eq!(host.resolved.lock().unwrap().len(), 1);
    }

    #[test]
    fn deny_decision_returns_deny_with_reason_and_clears_pending() {
        let host = Arc::new(MockApprovalHost::with_window());
        let gate = Arc::new(InteractiveApprovalGate::with_timeout(
            host.clone(),
            Duration::from_secs(5),
        ));

        let gate_bg = Arc::clone(&gate);
        let prompt = sample_prompt();
        let handle = std::thread::spawn(move || gate_bg.request_approval(&prompt));

        let emitted = wait_for_required(&host);
        gate.resolve_approval(
            &emitted.request_id,
            SecondaryApprovalDecision::Deny {
                reason: Some("User clicked Deny".to_string()),
            },
        )
        .unwrap();

        let decision = handle.join().unwrap().unwrap();
        assert_eq!(
            decision,
            SecondaryApprovalDecision::Deny {
                reason: Some("User clicked Deny".to_string()),
            }
        );
        assert_eq!(gate.pending_count(), 0);
        assert_eq!(host.resolved.lock().unwrap()[0].decision, DECISION_DENY);
    }

    #[test]
    fn missing_main_window_fails_closed_immediately_without_emitting() {
        let host = Arc::new(MockApprovalHost::without_window());
        let gate = InteractiveApprovalGate::with_timeout(host.clone(), Duration::from_secs(5));

        let err = gate.request_approval(&sample_prompt()).unwrap_err();
        assert!(err.contains("No main application window"));
        assert_eq!(host.focus_calls.load(Ordering::Acquire), 1);
        assert!(host.required.lock().unwrap().is_empty());
        assert_eq!(gate.pending_count(), 0);
    }

    #[test]
    fn emit_error_fails_closed_and_clears_pending() {
        let host = Arc::new(MockApprovalHost::failing_emit("webview unavailable"));
        let gate = InteractiveApprovalGate::with_timeout(host, Duration::from_secs(5));

        let err = gate.request_approval(&sample_prompt()).unwrap_err();
        assert_eq!(err, "webview unavailable");
        assert_eq!(gate.pending_count(), 0);
    }

    #[test]
    fn timeout_fails_closed_and_emits_resolved_cleanup() {
        let host = Arc::new(MockApprovalHost::with_window());
        let gate = InteractiveApprovalGate::with_timeout(host.clone(), Duration::from_millis(60));

        let err = gate.request_approval(&sample_prompt()).unwrap_err();
        assert!(err.contains("timed out"));
        assert_eq!(gate.pending_count(), 0);
        let resolved = host.resolved.lock().unwrap();
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].decision, DECISION_DENY);
    }

    #[test]
    fn shutdown_fails_closed_on_pending_requests() {
        let host = Arc::new(MockApprovalHost::with_window());
        let gate = Arc::new(InteractiveApprovalGate::with_timeout(
            host.clone(),
            Duration::from_secs(5),
        ));

        let gate_bg = Arc::clone(&gate);
        let prompt = sample_prompt();
        let handle = std::thread::spawn(move || gate_bg.request_approval(&prompt));

        let _emitted = wait_for_required(&host);
        gate.shutdown();

        let err = handle.join().unwrap().unwrap_err();
        assert!(err.contains("shutting down"));
        assert_eq!(gate.pending_count(), 0);
        assert_eq!(host.resolved.lock().unwrap().len(), 1);
    }

    #[test]
    fn resolve_approval_rejects_empty_or_unknown_request_ids() {
        let host = Arc::new(MockApprovalHost::with_window());
        let gate = InteractiveApprovalGate::new(host);

        assert!(
            gate.resolve_approval("   ", SecondaryApprovalDecision::Allow)
                .is_err()
        );
        assert!(
            gate.resolve_approval("ipc-req-missing", SecondaryApprovalDecision::Allow)
                .is_err()
        );
    }
}
