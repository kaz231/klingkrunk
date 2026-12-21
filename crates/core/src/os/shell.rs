use std::path::Path;

const DEFAULT_MACOS_SHELL_PATH: &str = "/bin/zsh";
const DEFAULT_MACOS_SHELL_FALLBACK: &str = "zsh";
const LOGIN_SHELL_ARG: &str = "-l";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellSpec {
    pub program: String,
    pub args: Vec<String>,
}

pub trait DefaultShellAdapter: Send + Sync + 'static {
    fn default_shell(&self) -> ShellSpec;
}

pub fn resolve_macos_shell(zsh_exists: bool) -> ShellSpec {
    ShellSpec {
        program: if zsh_exists {
            DEFAULT_MACOS_SHELL_PATH.to_string()
        } else {
            DEFAULT_MACOS_SHELL_FALLBACK.to_string()
        },
        args: vec![LOGIN_SHELL_ARG.to_string()],
    }
}

pub struct MacosDefaultShellAdapter;

impl DefaultShellAdapter for MacosDefaultShellAdapter {
    fn default_shell(&self) -> ShellSpec {
        resolve_macos_shell(Path::new(DEFAULT_MACOS_SHELL_PATH).exists())
    }
}

pub fn resolve_linux_shell(
    env_shell: Option<&str>,
    path_exists: impl Fn(&Path) -> bool,
) -> ShellSpec {
    let program = env_shell
        .map(str::trim)
        .filter(|s| !s.is_empty() && path_exists(Path::new(s)))
        .map(str::to_string)
        .or_else(|| {
            ["/bin/bash", "/bin/sh"]
                .into_iter()
                .find(|candidate| path_exists(Path::new(candidate)))
                .map(str::to_string)
        })
        .unwrap_or_else(|| "sh".to_string());

    ShellSpec {
        program,
        args: vec![LOGIN_SHELL_ARG.to_string()],
    }
}

pub struct LinuxDefaultShellAdapter;

impl DefaultShellAdapter for LinuxDefaultShellAdapter {
    fn default_shell(&self) -> ShellSpec {
        let env_shell = std::env::var("SHELL").ok();
        resolve_linux_shell(env_shell.as_deref(), |p| p.exists())
    }
}

pub fn resolve_fallback_shell(env_shell: Option<&str>, env_comspec: Option<&str>) -> ShellSpec {
    if let Some(shell) = env_shell.map(str::trim).filter(|s| !s.is_empty()) {
        return ShellSpec {
            program: shell.to_string(),
            args: Vec::new(),
        };
    }
    if let Some(comspec) = env_comspec.map(str::trim).filter(|s| !s.is_empty()) {
        return ShellSpec {
            program: comspec.to_string(),
            args: Vec::new(),
        };
    }
    ShellSpec {
        program: "/bin/sh".to_string(),
        args: Vec::new(),
    }
}

pub struct FallbackDefaultShellAdapter;

impl DefaultShellAdapter for FallbackDefaultShellAdapter {
    fn default_shell(&self) -> ShellSpec {
        let env_shell = std::env::var("SHELL").ok();
        let env_comspec = std::env::var("COMSPEC").ok();
        resolve_fallback_shell(env_shell.as_deref(), env_comspec.as_deref())
    }
}

pub fn native_default_shell_adapter() -> std::sync::Arc<dyn DefaultShellAdapter> {
    #[cfg(target_os = "macos")]
    {
        std::sync::Arc::new(MacosDefaultShellAdapter)
    }
    #[cfg(target_os = "linux")]
    {
        std::sync::Arc::new(LinuxDefaultShellAdapter)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        std::sync::Arc::new(FallbackDefaultShellAdapter)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_default_shell_prefers_bin_zsh_login_shell() {
        assert_eq!(
            resolve_macos_shell(true),
            ShellSpec {
                program: "/bin/zsh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_macos_shell(false),
            ShellSpec {
                program: "zsh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
    }

    #[test]
    fn linux_default_shell_prefers_existing_env_shell_then_bash_then_sh() {
        assert_eq!(
            resolve_linux_shell(Some("/usr/bin/fish"), |p| p == Path::new("/usr/bin/fish")),
            ShellSpec {
                program: "/usr/bin/fish".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_linux_shell(Some("/missing/shell"), |p| p == Path::new("/bin/bash")),
            ShellSpec {
                program: "/bin/bash".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_linux_shell(None, |p| p == Path::new("/bin/sh")),
            ShellSpec {
                program: "/bin/sh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_linux_shell(None, |_| false),
            ShellSpec {
                program: "sh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
    }

    #[test]
    fn fallback_default_shell_prefers_shell_then_comspec_then_sh() {
        assert_eq!(
            resolve_fallback_shell(Some("/bin/zsh"), Some("C:\\Windows\\System32\\cmd.exe")),
            ShellSpec {
                program: "/bin/zsh".to_string(),
                args: Vec::new(),
            }
        );
        assert_eq!(
            resolve_fallback_shell(None, Some("C:\\Windows\\System32\\cmd.exe")),
            ShellSpec {
                program: "C:\\Windows\\System32\\cmd.exe".to_string(),
                args: Vec::new(),
            }
        );
        assert_eq!(
            resolve_fallback_shell(None, None),
            ShellSpec {
                program: "/bin/sh".to_string(),
                args: Vec::new(),
            }
        );
    }
}
