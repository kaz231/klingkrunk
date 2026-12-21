pub mod identity;
pub mod shell;
pub mod sleep;

#[cfg(unix)]
pub use identity::current_uid;

pub use shell::{
    DefaultShellAdapter, FallbackDefaultShellAdapter, LinuxDefaultShellAdapter,
    MacosDefaultShellAdapter, ShellSpec, native_default_shell_adapter, resolve_fallback_shell,
    resolve_linux_shell, resolve_macos_shell,
};
pub use sleep::{
    SleepInhibitor, SleepInhibitorSnapshot, SleepLockAdapter, SleepLockHandle, SleepLockKind,
    SleepSettings, WorkflowSleepGuard,
};
