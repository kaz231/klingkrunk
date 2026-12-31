use std::sync::{Arc, Mutex};

const SLEEP_LOCK_REASON: &str = "KlingKrunk workflow run in progress";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SleepLockKind {
    SystemIdle,
    Display,
}

impl SleepLockKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::SystemIdle => "idle system sleep",
            Self::Display => "display sleep",
        }
    }
}

/// Opaque platform token representing an acquired OS sleep-prevention lock.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SleepLockHandle(u64);

impl SleepLockHandle {
    pub const NOOP: Self = Self(0);

    pub fn new(raw: u64) -> Self {
        Self(raw)
    }

    pub fn as_raw(self) -> u64 {
        self.0
    }
}

pub trait SleepLockAdapter: Send + Sync + 'static {
    fn acquire(&self, kind: SleepLockKind, reason: &str) -> Result<SleepLockHandle, String>;
    fn release(&self, kind: SleepLockKind, handle: SleepLockHandle) -> Result<(), String>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct SleepSettings {
    pub prevent_system_sleep: bool,
    pub prevent_display_sleep: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SleepInhibitorSnapshot {
    pub active_runs: usize,
    pub settings: SleepSettings,
    pub holding_system_lock: bool,
    pub holding_display_lock: bool,
    pub shutting_down: bool,
}

#[derive(Default)]
struct SleepInhibitorState {
    active_runs: usize,
    shutting_down: bool,
    settings: SleepSettings,
    system_handle: Option<SleepLockHandle>,
    display_handle: Option<SleepLockHandle>,
}

/// Reference-counted coordinator that holds at most one OS sleep lock per enabled sleep type
/// while one or more workflow runs are active, and responds immediately to live setting toggles.
pub struct SleepInhibitor {
    adapter: Arc<dyn SleepLockAdapter>,
    state: Mutex<SleepInhibitorState>,
}

/// RAII guard for a single active workflow run; decrements the reference count on drop.
pub struct WorkflowSleepGuard {
    inhibitor: Arc<SleepInhibitor>,
}

impl Drop for WorkflowSleepGuard {
    fn drop(&mut self) {
        self.inhibitor.release_run();
    }
}

fn reconcile_lock_slot(
    adapter: &dyn SleepLockAdapter,
    kind: SleepLockKind,
    should_hold: bool,
    slot: &mut Option<SleepLockHandle>,
) {
    if should_hold && slot.is_none() {
        match adapter.acquire(kind, SLEEP_LOCK_REASON) {
            Ok(handle) => {
                *slot = Some(handle);
            }
            Err(err) => {
                crate::logging::warn(
                    "os.sleep",
                    "Failed to acquire sleep lock",
                    serde_json::json!({
                        "lock_kind": kind.label(),
                        "origin_error": err,
                    }),
                );
            }
        }
    } else if !should_hold
        && let Some(handle) = slot.take()
        && let Err(err) = adapter.release(kind, handle)
    {
        crate::logging::warn(
            "os.sleep",
            "Failed to release sleep lock",
            serde_json::json!({
                "lock_kind": kind.label(),
                "origin_error": err,
            }),
        );
    }
}

fn reconcile_state(adapter: &dyn SleepLockAdapter, state: &mut SleepInhibitorState) {
    let active = !state.shutting_down && state.active_runs > 0;
    reconcile_lock_slot(
        adapter,
        SleepLockKind::SystemIdle,
        active && state.settings.prevent_system_sleep,
        &mut state.system_handle,
    );
    reconcile_lock_slot(
        adapter,
        SleepLockKind::Display,
        active && state.settings.prevent_display_sleep,
        &mut state.display_handle,
    );
}

impl SleepInhibitor {
    pub fn new(adapter: Arc<dyn SleepLockAdapter>, settings: SleepSettings) -> Self {
        Self {
            adapter,
            state: Mutex::new(SleepInhibitorState {
                settings,
                ..Default::default()
            }),
        }
    }

    pub fn acquire_run(self: &Arc<Self>) -> WorkflowSleepGuard {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.active_runs = state.active_runs.saturating_add(1);
        reconcile_state(self.adapter.as_ref(), &mut state);
        WorkflowSleepGuard {
            inhibitor: Arc::clone(self),
        }
    }

    fn release_run(&self) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.active_runs = state.active_runs.saturating_sub(1);
        reconcile_state(self.adapter.as_ref(), &mut state);
    }

    pub fn set_prevent_system_sleep(&self, enabled: bool) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.settings.prevent_system_sleep = enabled;
        reconcile_state(self.adapter.as_ref(), &mut state);
    }

    pub fn set_prevent_display_sleep(&self, enabled: bool) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.settings.prevent_display_sleep = enabled;
        reconcile_state(self.adapter.as_ref(), &mut state);
    }

    pub fn shutdown(&self) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.shutting_down = true;
        reconcile_state(self.adapter.as_ref(), &mut state);
    }

    pub fn snapshot(&self) -> SleepInhibitorSnapshot {
        let state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        SleepInhibitorSnapshot {
            active_runs: state.active_runs,
            settings: state.settings,
            holding_system_lock: state.system_handle.is_some(),
            holding_display_lock: state.display_handle.is_some(),
            shutting_down: state.shutting_down,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    struct MockSleepLockAdapter {
        next_id: Mutex<u64>,
        acquires: Mutex<Vec<(SleepLockKind, String)>>,
        releases: Mutex<Vec<(SleepLockKind, SleepLockHandle)>>,
        fail_acquire_for: Mutex<HashMap<SleepLockKind, String>>,
        fail_release_for: Mutex<HashMap<SleepLockKind, String>>,
    }

    impl MockSleepLockAdapter {
        fn new() -> Self {
            Self {
                next_id: Mutex::new(1),
                acquires: Mutex::new(Vec::new()),
                releases: Mutex::new(Vec::new()),
                fail_acquire_for: Mutex::new(HashMap::new()),
                fail_release_for: Mutex::new(HashMap::new()),
            }
        }

        fn set_acquire_error(&self, kind: SleepLockKind, msg: Option<&str>) {
            let mut map = self.fail_acquire_for.lock().unwrap();
            match msg {
                Some(m) => {
                    map.insert(kind, m.to_string());
                }
                None => {
                    map.remove(&kind);
                }
            }
        }

        fn set_release_error(&self, kind: SleepLockKind, msg: Option<&str>) {
            let mut map = self.fail_release_for.lock().unwrap();
            match msg {
                Some(m) => {
                    map.insert(kind, m.to_string());
                }
                None => {
                    map.remove(&kind);
                }
            }
        }

        fn acquire_calls(&self) -> Vec<(SleepLockKind, String)> {
            self.acquires.lock().unwrap().clone()
        }

        fn release_calls(&self) -> Vec<(SleepLockKind, SleepLockHandle)> {
            self.releases.lock().unwrap().clone()
        }
    }

    impl SleepLockAdapter for MockSleepLockAdapter {
        fn acquire(&self, kind: SleepLockKind, reason: &str) -> Result<SleepLockHandle, String> {
            if let Some(err) = self.fail_acquire_for.lock().unwrap().get(&kind).cloned() {
                return Err(err);
            }
            let mut next = self.next_id.lock().unwrap();
            let handle = SleepLockHandle::new(*next);
            *next += 1;
            self.acquires
                .lock()
                .unwrap()
                .push((kind, reason.to_string()));
            Ok(handle)
        }

        fn release(&self, kind: SleepLockKind, handle: SleepLockHandle) -> Result<(), String> {
            if let Some(err) = self.fail_release_for.lock().unwrap().get(&kind).cloned() {
                return Err(err);
            }
            self.releases.lock().unwrap().push((kind, handle));
            Ok(())
        }
    }

    #[test]
    fn default_off_does_not_acquire_locks_during_workflow_runs() {
        let adapter = Arc::new(MockSleepLockAdapter::new());
        let inhibitor = Arc::new(SleepInhibitor::new(
            Arc::clone(&adapter) as Arc<dyn SleepLockAdapter>,
            SleepSettings::default(),
        ));

        let guard = inhibitor.acquire_run();
        let snap = inhibitor.snapshot();
        assert_eq!(snap.active_runs, 1);
        assert!(!snap.holding_system_lock);
        assert!(!snap.holding_display_lock);
        assert!(adapter.acquire_calls().is_empty());

        drop(guard);
        assert_eq!(inhibitor.snapshot().active_runs, 0);
        assert!(adapter.release_calls().is_empty());
    }

    #[test]
    fn reference_counting_holds_one_lock_per_enabled_type_across_concurrent_runs() {
        let adapter = Arc::new(MockSleepLockAdapter::new());
        let inhibitor = Arc::new(SleepInhibitor::new(
            Arc::clone(&adapter) as Arc<dyn SleepLockAdapter>,
            SleepSettings {
                prevent_system_sleep: true,
                prevent_display_sleep: true,
            },
        ));

        // No runs -> no locks held.
        assert!(!inhibitor.snapshot().holding_system_lock);
        assert!(!inhibitor.snapshot().holding_display_lock);
        assert!(adapter.acquire_calls().is_empty());

        // First run acquires one lock of each enabled type.
        let run1 = inhibitor.acquire_run();
        assert_eq!(inhibitor.snapshot().active_runs, 1);
        assert!(inhibitor.snapshot().holding_system_lock);
        assert!(inhibitor.snapshot().holding_display_lock);
        assert_eq!(adapter.acquire_calls().len(), 2);

        // Concurrent second run increments refcount without acquiring duplicate locks.
        let run2 = inhibitor.acquire_run();
        assert_eq!(inhibitor.snapshot().active_runs, 2);
        assert_eq!(adapter.acquire_calls().len(), 2);
        assert!(adapter.release_calls().is_empty());

        // Dropping first run keeps locks held until second run completes.
        drop(run1);
        assert_eq!(inhibitor.snapshot().active_runs, 1);
        assert!(inhibitor.snapshot().holding_system_lock);
        assert!(inhibitor.snapshot().holding_display_lock);
        assert!(adapter.release_calls().is_empty());

        // Dropping last run releases both locks.
        drop(run2);
        let snap = inhibitor.snapshot();
        assert_eq!(snap.active_runs, 0);
        assert!(!snap.holding_system_lock);
        assert!(!snap.holding_display_lock);
        assert_eq!(adapter.release_calls().len(), 2);

        // Starting a new run after refcount reached zero acquires fresh locks.
        let run3 = inhibitor.acquire_run();
        assert_eq!(adapter.acquire_calls().len(), 4);
        drop(run3);
        assert_eq!(adapter.release_calls().len(), 4);
    }

    #[test]
    fn live_toggle_updates_apply_immediately_when_run_is_active_or_idle() {
        let adapter = Arc::new(MockSleepLockAdapter::new());
        let inhibitor = Arc::new(SleepInhibitor::new(
            Arc::clone(&adapter) as Arc<dyn SleepLockAdapter>,
            SleepSettings::default(),
        ));

        // Toggling while idle does not acquire any lock.
        inhibitor.set_prevent_system_sleep(true);
        assert!(adapter.acquire_calls().is_empty());
        inhibitor.set_prevent_system_sleep(false);

        // Start active run with both off.
        let run = inhibitor.acquire_run();
        assert!(adapter.acquire_calls().is_empty());

        // Enable idle system sleep mid-run -> acquired immediately.
        inhibitor.set_prevent_system_sleep(true);
        assert_eq!(adapter.acquire_calls().len(), 1);
        assert_eq!(adapter.acquire_calls()[0].0, SleepLockKind::SystemIdle);
        assert!(inhibitor.snapshot().holding_system_lock);
        assert!(!inhibitor.snapshot().holding_display_lock);

        // Enable display sleep mid-run -> display acquired immediately, system untouched.
        inhibitor.set_prevent_display_sleep(true);
        assert_eq!(adapter.acquire_calls().len(), 2);
        assert_eq!(adapter.acquire_calls()[1].0, SleepLockKind::Display);
        assert!(inhibitor.snapshot().holding_system_lock);
        assert!(inhibitor.snapshot().holding_display_lock);

        // Disable idle system sleep mid-run -> system released immediately, display remains held.
        inhibitor.set_prevent_system_sleep(false);
        assert_eq!(adapter.release_calls().len(), 1);
        assert_eq!(adapter.release_calls()[0].0, SleepLockKind::SystemIdle);
        assert!(!inhibitor.snapshot().holding_system_lock);
        assert!(inhibitor.snapshot().holding_display_lock);

        // Finish run -> display lock released.
        drop(run);
        assert_eq!(adapter.release_calls().len(), 2);
        assert_eq!(adapter.release_calls()[1].0, SleepLockKind::Display);
        assert!(!inhibitor.snapshot().holding_display_lock);
    }

    #[test]
    fn errors_during_acquire_or_release_do_not_panic_and_recover_cleanly() {
        let adapter = Arc::new(MockSleepLockAdapter::new());
        adapter.set_acquire_error(SleepLockKind::SystemIdle, Some("powerd unavailable"));
        let inhibitor = Arc::new(SleepInhibitor::new(
            Arc::clone(&adapter) as Arc<dyn SleepLockAdapter>,
            SleepSettings {
                prevent_system_sleep: true,
                prevent_display_sleep: true,
            },
        ));

        let run1 = inhibitor.acquire_run();
        let snap1 = inhibitor.snapshot();
        // SystemIdle failed, Display succeeded.
        assert!(!snap1.holding_system_lock);
        assert!(snap1.holding_display_lock);

        // Clear acquire error and inject release error for Display.
        adapter.set_acquire_error(SleepLockKind::SystemIdle, None);
        adapter.set_release_error(SleepLockKind::Display, Some("invalid assertion"));

        // Second concurrent run retries SystemIdle acquisition cleanly.
        let run2 = inhibitor.acquire_run();
        assert!(inhibitor.snapshot().holding_system_lock);
        assert!(inhibitor.snapshot().holding_display_lock);

        // Dropping both runs clears slot state even when Display release returns an error.
        drop(run1);
        drop(run2);
        let snap_end = inhibitor.snapshot();
        assert_eq!(snap_end.active_runs, 0);
        assert!(!snap_end.holding_system_lock);
        assert!(!snap_end.holding_display_lock);
    }

    #[test]
    fn shutdown_releases_all_active_locks_even_with_active_runs() {
        let adapter = Arc::new(MockSleepLockAdapter::new());
        let inhibitor = Arc::new(SleepInhibitor::new(
            Arc::clone(&adapter) as Arc<dyn SleepLockAdapter>,
            SleepSettings {
                prevent_system_sleep: true,
                prevent_display_sleep: true,
            },
        ));

        let _run = inhibitor.acquire_run();
        assert!(inhibitor.snapshot().holding_system_lock);
        assert!(inhibitor.snapshot().holding_display_lock);

        inhibitor.shutdown();
        let snap = inhibitor.snapshot();
        assert!(snap.shutting_down);
        assert!(!snap.holding_system_lock);
        assert!(!snap.holding_display_lock);
        assert_eq!(adapter.release_calls().len(), 2);

        // New runs during shutdown do not re-acquire locks.
        let _run2 = inhibitor.acquire_run();
        assert!(!inhibitor.snapshot().holding_system_lock);
        assert!(!inhibitor.snapshot().holding_display_lock);
        assert_eq!(adapter.acquire_calls().len(), 2);
    }
}
