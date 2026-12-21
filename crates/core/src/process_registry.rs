use std::collections::HashSet;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[cfg(unix)]
use std::os::unix::process::CommandExt;

#[cfg(unix)]
const SIGTERM: i32 = 15;
#[cfg(unix)]
const SIGKILL: i32 = 9;
#[cfg(unix)]
const TERM_GRACE_PERIOD: Duration = Duration::from_millis(250);
#[cfg(unix)]
const TERM_POLL_INTERVAL: Duration = Duration::from_millis(25);

#[cfg(unix)]
unsafe extern "C" {
    fn kill(pid: i32, sig: i32) -> i32;
}

/// Configures a `Command` to spawn in its own Unix process group (`pgid == pid`) so that
/// terminating the process group on app exit cleans up the child and all of its descendants.
pub fn configure_process_group(command: &mut Command) {
    #[cfg(unix)]
    {
        command.process_group(0);
    }
    #[cfg(not(unix))]
    {
        let _ = command;
    }
}

/// Shared registry of active workflow child process PIDs (each spawned as its own Unix process
/// group leader) so `RunEvent::Exit` can cleanly terminate orphaned commands and headless agents.
#[derive(Default)]
pub struct ProcessRegistry {
    active_pids: Mutex<HashSet<u32>>,
}

/// RAII guard that removes a tracked PID from [`ProcessRegistry`] when dropped.
pub struct TrackedProcessGuard {
    registry: Arc<ProcessRegistry>,
    pid: u32,
}

impl Drop for TrackedProcessGuard {
    fn drop(&mut self) {
        self.registry.unregister(self.pid);
    }
}

impl ProcessRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(self: &Arc<Self>, pid: u32) -> TrackedProcessGuard {
        if let Ok(mut guard) = self.active_pids.lock() {
            guard.insert(pid);
        }
        TrackedProcessGuard {
            registry: Arc::clone(self),
            pid,
        }
    }

    pub fn unregister(&self, pid: u32) {
        if let Ok(mut guard) = self.active_pids.lock() {
            guard.remove(&pid);
        }
    }

    pub fn active_count(&self) -> usize {
        self.active_pids
            .lock()
            .map(|guard| guard.len())
            .unwrap_or(0)
    }

    /// Terminates all currently tracked process groups with `SIGTERM`, waits briefly for graceful
    /// shutdown, and escalates any surviving process groups to `SIGKILL`.
    pub fn terminate_all(&self) {
        let pids: Vec<u32> = self
            .active_pids
            .lock()
            .map(|mut guard| guard.drain().collect())
            .unwrap_or_default();

        if pids.is_empty() {
            return;
        }

        terminate_process_groups(&pids);
    }
}

#[cfg(unix)]
fn signal_process_group(pid: u32, signal: i32) -> i32 {
    let Ok(pgid) = i32::try_from(pid) else {
        return -1;
    };
    if pgid <= 0 {
        return -1;
    }
    // Negative PID targets the entire process group whose PGID == pid.
    unsafe { kill(-pgid, signal) }
}

#[cfg(unix)]
fn process_group_is_alive(pid: u32) -> bool {
    signal_process_group(pid, 0) == 0
}

#[cfg(unix)]
fn terminate_process_groups(pids: &[u32]) {
    for &pid in pids {
        let _ = signal_process_group(pid, SIGTERM);
    }

    let deadline = Instant::now() + TERM_GRACE_PERIOD;
    while Instant::now() < deadline {
        if !pids.iter().any(|&pid| process_group_is_alive(pid)) {
            return;
        }
        std::thread::sleep(TERM_POLL_INTERVAL);
    }

    for &pid in pids {
        if process_group_is_alive(pid) {
            let _ = signal_process_group(pid, SIGKILL);
        }
    }
}

#[cfg(not(unix))]
fn terminate_process_groups(_pids: &[u32]) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn register_guard_tracks_and_unregisters_on_drop() {
        let registry = Arc::new(ProcessRegistry::new());
        assert_eq!(registry.active_count(), 0);
        {
            let _guard = registry.register(42_424);
            assert_eq!(registry.active_count(), 1);
        }
        assert_eq!(registry.active_count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn terminate_all_kills_tracked_process_group() {
        let registry = Arc::new(ProcessRegistry::new());
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg("sleep 30 & wait");
        configure_process_group(&mut cmd);

        let mut child = cmd.spawn().expect("spawn sleep shell");
        let pid = child.id();
        let _guard = registry.register(pid);
        assert_eq!(registry.active_count(), 1);

        registry.terminate_all();
        assert_eq!(registry.active_count(), 0);

        let status = child.wait().expect("wait for terminated child");
        assert!(!status.success(), "child should have been terminated");
    }
}
