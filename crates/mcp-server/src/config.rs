pub use klingkrunk_core::paths::DATA_DIR_ENV;
use klingkrunk_core::paths::{HOME_DIR_ENV, resolve_dir_with, resolve_home_dir_with};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// Desktop bundle identifier matching `src-tauri/tauri.conf.json`.
pub const APP_IDENTIFIER: &str = "com.klingkrunk.app";

/// Canonical client identifier sent during the `local_ipc` authenticate handshake.
pub const MCP_CLIENT_NAME: &str = "mcp-server";

/// Validated non-empty data directory path for resolving `<data_dir>/ipc/mcp-session.json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataDirPath(PathBuf);

impl DataDirPath {
    /// Parses and validates a candidate data directory path, rejecting blank or NUL-containing paths.
    pub fn parse(raw: &OsStr) -> Result<Self, String> {
        let text = raw
            .to_str()
            .ok_or_else(|| "Data directory path must be valid UTF-8".to_string())?;
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Err("Data directory path cannot be empty".to_string());
        }
        if trimmed.contains('\0') {
            return Err("Data directory path cannot contain NUL bytes".to_string());
        }
        Ok(Self(PathBuf::from(trimmed)))
    }

    /// Wraps an already-resolved [`PathBuf`] after checking it is non-empty.
    pub fn try_from_path_buf(path: PathBuf) -> Result<Self, String> {
        Self::parse(path.as_os_str())
    }

    pub fn as_path(&self) -> &Path {
        &self.0
    }

    pub fn into_path_buf(self) -> PathBuf {
        self.0
    }
}

/// Parsed CLI options for the `klingkrunk-mcp` stdio binary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliAction {
    Run(ServerConfig),
    Help,
    Version,
}

/// Runtime configuration for the MCP stdio server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerConfig {
    pub data_dir: DataDirPath,
}

/// Parses command-line arguments and resolves `data_dir` from `--data-dir`,
/// `KLINGKRUNK_DATA_DIR`, or the OS default application data directory.
pub fn parse_cli_args(args: &[String]) -> Result<CliAction, String> {
    let mut cli_data_dir: Option<DataDirPath> = None;
    let mut iter = args.iter().skip(1);

    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "-h" | "--help" => return Ok(CliAction::Help),
            "-V" | "--version" => return Ok(CliAction::Version),
            "--data-dir" => {
                let value = iter
                    .next()
                    .ok_or_else(|| "Missing path value after `--data-dir`".to_string())?;
                cli_data_dir = Some(DataDirPath::parse(OsStr::new(value))?);
            }
            _ if arg.starts_with("--data-dir=") => {
                let value = arg.trim_start_matches("--data-dir=");
                cli_data_dir = Some(DataDirPath::parse(OsStr::new(value))?);
            }
            other => {
                return Err(format!(
                    "Unsupported argument `{other}` (use `--help` for usage)"
                ));
            }
        }
    }

    let data_dir = match cli_data_dir {
        Some(path) => path,
        None => resolve_default_data_dir()?,
    };

    Ok(CliAction::Run(ServerConfig { data_dir }))
}

/// Resolves the KlingKrunk application data directory using `KLINGKRUNK_DATA_DIR`
/// or the platform's standard Tauri `app_data_dir` location.
pub fn resolve_default_data_dir() -> Result<DataDirPath, String> {
    let env_override = std::env::var_os(DATA_DIR_ENV);
    let home_override = std::env::var_os(HOME_DIR_ENV);
    let home_env = std::env::var_os("HOME");
    let xdg_data_home = std::env::var_os("XDG_DATA_HOME");
    let app_data = std::env::var_os("APPDATA");

    resolve_data_dir_from_env(
        env_override.as_deref(),
        home_override.as_deref(),
        home_env.as_deref(),
        xdg_data_home.as_deref(),
        app_data.as_deref(),
    )
}

pub(crate) fn resolve_data_dir_from_env(
    data_dir_override: Option<&OsStr>,
    home_dir_override: Option<&OsStr>,
    home_env: Option<&OsStr>,
    xdg_data_home: Option<&OsStr>,
    app_data: Option<&OsStr>,
) -> Result<DataDirPath, String> {
    let path = resolve_dir_with(data_dir_override, || {
        platform_app_data_dir(home_dir_override, home_env, xdg_data_home, app_data)
    })?;
    DataDirPath::try_from_path_buf(path)
}

fn platform_app_data_dir(
    home_dir_override: Option<&OsStr>,
    home_env: Option<&OsStr>,
    xdg_data_home: Option<&OsStr>,
    app_data: Option<&OsStr>,
) -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = (xdg_data_home, app_data);
        let home = resolve_home_dir(home_dir_override, home_env)?;
        Ok(home
            .join("Library")
            .join("Application Support")
            .join(APP_IDENTIFIER))
    }

    #[cfg(target_os = "windows")]
    {
        let _ = xdg_data_home;
        if let Some(dir) = non_empty_path(app_data) {
            return Ok(dir.join(APP_IDENTIFIER));
        }
        let home = resolve_home_dir(home_dir_override, home_env)?;
        Ok(home.join("AppData").join("Roaming").join(APP_IDENTIFIER))
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = app_data;
        if let Some(dir) = non_empty_path(xdg_data_home) {
            return Ok(dir.join(APP_IDENTIFIER));
        }
        let home = resolve_home_dir(home_dir_override, home_env)?;
        Ok(home.join(".local").join("share").join(APP_IDENTIFIER))
    }
}

fn resolve_home_dir(
    home_dir_override: Option<&OsStr>,
    home_env: Option<&OsStr>,
) -> Result<PathBuf, String> {
    resolve_home_dir_with(home_dir_override, || {
        non_empty_path(home_env).ok_or_else(|| {
            "Unable to determine KlingKrunk data directory (set KLINGKRUNK_DATA_DIR or --data-dir)"
                .to_string()
        })
    })
}

fn non_empty_path(raw: Option<&OsStr>) -> Option<PathBuf> {
    raw.and_then(|value| {
        let s = value.to_str()?;
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(PathBuf::from(trimmed))
        }
    })
}

/// Returns CLI help text for `klingkrunk-mcp`.
pub fn help_text() -> &'static str {
    "klingkrunk-mcp - MCP server with stdio transport for KlingKrunk\n\n\
USAGE:\n    klingkrunk-mcp [OPTIONS]\n\n\
OPTIONS:\n    --data-dir <PATH>    Override KlingKrunk data directory (default: KLINGKRUNK_DATA_DIR or OS app data dir)\n    -h, --help           Print help information\n    -V, --version        Print version information\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_dir_path_rejects_empty_and_nul() {
        assert!(DataDirPath::parse(OsStr::new("")).is_err());
        assert!(DataDirPath::parse(OsStr::new("   \t")).is_err());
        assert!(DataDirPath::parse(OsStr::new("/tmp/a\0b")).is_err());
        let valid = DataDirPath::parse(OsStr::new("  /tmp/kk-data  ")).unwrap();
        assert_eq!(valid.as_path(), Path::new("/tmp/kk-data"));
    }

    #[test]
    fn resolve_data_dir_prefers_explicit_override_then_platform_default() {
        let overridden = resolve_data_dir_from_env(
            Some(OsStr::new("/tmp/custom-data")),
            Some(OsStr::new("/tmp/custom-home")),
            Some(OsStr::new("/Users/default")),
            None,
            None,
        )
        .unwrap();
        assert_eq!(overridden.as_path(), Path::new("/tmp/custom-data"));

        let from_home_override = resolve_data_dir_from_env(
            Some(OsStr::new("  ")),
            Some(OsStr::new("/tmp/custom-home")),
            Some(OsStr::new("/Users/default")),
            None,
            None,
        )
        .unwrap();
        #[cfg(target_os = "macos")]
        assert_eq!(
            from_home_override.as_path(),
            Path::new("/tmp/custom-home/Library/Application Support/com.klingkrunk.app")
        );
        #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
        assert_eq!(
            from_home_override.as_path(),
            Path::new("/tmp/custom-home/.local/share/com.klingkrunk.app")
        );
    }

    #[test]
    fn parse_cli_args_handles_flags_and_errors() {
        let help = parse_cli_args(&["klingkrunk-mcp".into(), "--help".into()]).unwrap();
        assert_eq!(help, CliAction::Help);

        let version = parse_cli_args(&["klingkrunk-mcp".into(), "-V".into()]).unwrap();
        assert_eq!(version, CliAction::Version);

        let run = parse_cli_args(&[
            "klingkrunk-mcp".into(),
            "--data-dir".into(),
            "/tmp/kk-ipc".into(),
        ])
        .unwrap();
        assert_eq!(
            run,
            CliAction::Run(ServerConfig {
                data_dir: DataDirPath::parse(OsStr::new("/tmp/kk-ipc")).unwrap()
            })
        );

        let run_eq =
            parse_cli_args(&["klingkrunk-mcp".into(), "--data-dir=/tmp/kk-eq".into()]).unwrap();
        assert_eq!(
            run_eq,
            CliAction::Run(ServerConfig {
                data_dir: DataDirPath::parse(OsStr::new("/tmp/kk-eq")).unwrap()
            })
        );

        assert!(parse_cli_args(&["klingkrunk-mcp".into(), "--data-dir".into()]).is_err());
        assert!(parse_cli_args(&["klingkrunk-mcp".into(), "--unknown".into()]).is_err());
    }
}
