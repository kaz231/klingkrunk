use super::IPC_PROTOCOL_VERSION;
use super::credentials::{SessionToken, clear_bytes_secret, clear_string_secret};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

pub const IPC_DIR_NAME: &str = "ipc";
pub const MCP_SESSION_FILE_NAME: &str = "mcp-session.json";
pub const MCP_SOCKET_FILE_NAME: &str = "mcp.sock";

pub const IPC_DIR_MODE: u32 = 0o700;
pub const MCP_SESSION_FILE_MODE: u32 = 0o600;
pub const MCP_SOCKET_FILE_MODE: u32 = 0o600;

/// Maximum accepted `mcp-session.json` file size to avoid unbounded reads.
pub const MAX_SESSION_FILE_BYTES: u64 = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionError {
    InvalidInput(String),
    Io(String),
    PermissionDenied(String),
    SymlinkRejected(PathBuf),
    InvalidSession(String),
}

impl fmt::Display for SessionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput(msg) | Self::Io(msg) | Self::InvalidSession(msg) => f.write_str(msg),
            Self::PermissionDenied(msg) => f.write_str(msg),
            Self::SymlinkRejected(path) => {
                write!(f, "Refusing symlinked IPC path: {}", path.display())
            }
        }
    }
}

impl std::error::Error for SessionError {}

/// Session metadata stored at `<data_dir>/ipc/mcp-session.json`.
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SessionFile {
    pub version: u32,
    pub pid: u32,
    pub endpoint: String,
    pub token: SessionToken,
}

impl SessionFile {
    /// Constructs a validated `SessionFile` for the current protocol version.
    pub fn new(pid: u32, endpoint: String, token: SessionToken) -> Result<Self, SessionError> {
        let trimmed = endpoint.trim();
        if pid == 0 {
            return Err(SessionError::InvalidInput(
                "Session PID must be greater than zero".to_string(),
            ));
        }
        if trimmed.is_empty() || trimmed.contains('\0') {
            return Err(SessionError::InvalidInput(
                "Session endpoint must be a non-empty valid path".to_string(),
            ));
        }
        Ok(Self {
            version: IPC_PROTOCOL_VERSION,
            pid,
            endpoint: trimmed.to_string(),
            token,
        })
    }
}

impl fmt::Debug for SessionFile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SessionFile")
            .field("version", &self.version)
            .field("pid", &self.pid)
            .field("endpoint", &self.endpoint)
            .field("token", &self.token)
            .finish()
    }
}

/// Returns `<data_dir>/ipc`.
pub fn ipc_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(IPC_DIR_NAME)
}

/// Returns `<data_dir>/ipc/mcp-session.json`.
pub fn session_file_path(data_dir: &Path) -> PathBuf {
    ipc_dir(data_dir).join(MCP_SESSION_FILE_NAME)
}

/// Returns `<data_dir>/ipc/mcp.sock`.
pub fn socket_file_path(data_dir: &Path) -> PathBuf {
    ipc_dir(data_dir).join(MCP_SOCKET_FILE_NAME)
}

/// Atomically writes `<data_dir>/ipc/mcp-session.json` with owner-only (`0600`)
/// permissions and clears serialized secret buffers from memory after writing.
pub fn write_session_file_atomic(
    data_dir: &Path,
    session: &SessionFile,
) -> Result<PathBuf, SessionError> {
    validate_session_fields(session)?;

    let dir = ipc_dir(data_dir);
    ensure_secure_ipc_dir(&dir)?;

    let mut payload = serde_json::to_vec_pretty(session)
        .map_err(|e| SessionError::Io(format!("Failed to serialize session metadata: {e}")))?;
    payload.push(b'\n');

    let tmp_path = dir.join(format!(
        ".{MCP_SESSION_FILE_NAME}.tmp.{}.{}",
        std::process::id(),
        unique_temp_suffix()
    ));

    let write_res = write_owner_only_temp_file(&tmp_path, &payload);
    clear_bytes_secret(&mut payload);
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    let target_path = session_file_path(data_dir);
    if let Ok(meta) = fs::symlink_metadata(&target_path)
        && meta.file_type().is_symlink()
    {
        let _ = fs::remove_file(&tmp_path);
        return Err(SessionError::SymlinkRejected(target_path));
    }

    if let Err(err) = fs::rename(&tmp_path, &target_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(SessionError::Io(format!(
            "Failed to atomically replace {}: {err}",
            target_path.display()
        )));
    }

    Ok(target_path)
}

/// Reads and validates `<data_dir>/ipc/mcp-session.json`, verifying ownership by
/// `expected_uid`, strict owner-only permissions, and non-symlink paths.
pub fn read_session_file_checked(
    data_dir: &Path,
    expected_uid: u32,
) -> Result<SessionFile, SessionError> {
    let dir = ipc_dir(data_dir);
    verify_dir_security(&dir, expected_uid)?;

    let path = session_file_path(data_dir);
    let meta = fs::symlink_metadata(&path)
        .map_err(|e| SessionError::Io(format!("Failed to stat {}: {e}", path.display())))?;
    if meta.file_type().is_symlink() {
        return Err(SessionError::SymlinkRejected(path));
    }
    if !meta.is_file() {
        return Err(SessionError::InvalidSession(format!(
            "Session path {} is not a regular file",
            path.display()
        )));
    }
    if meta.len() > MAX_SESSION_FILE_BYTES {
        return Err(SessionError::InvalidSession(format!(
            "Session file {} exceeds maximum size ({} bytes)",
            path.display(),
            MAX_SESSION_FILE_BYTES
        )));
    }

    #[cfg(unix)]
    verify_unix_ownership_and_mode(&path, &meta, expected_uid)?;

    let mut raw = fs::read_to_string(&path)
        .map_err(|e| SessionError::Io(format!("Failed to read {}: {e}", path.display())))?;
    let parsed = serde_json::from_str::<SessionFile>(&raw);
    clear_string_secret(&mut raw);

    let session =
        parsed.map_err(|e| SessionError::InvalidSession(format!("Malformed session file: {e}")))?;
    validate_session_fields(&session)?;
    validate_endpoint_inside_ipc_dir(&dir, &session.endpoint)?;
    Ok(session)
}

/// Removes `<data_dir>/ipc/mcp-session.json` if present.
pub fn remove_session_file(data_dir: &Path) -> Result<(), SessionError> {
    let path = session_file_path(data_dir);
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(SessionError::Io(format!(
            "Failed to remove {}: {err}",
            path.display()
        ))),
    }
}

fn validate_session_fields(session: &SessionFile) -> Result<(), SessionError> {
    if session.version != IPC_PROTOCOL_VERSION {
        return Err(SessionError::InvalidSession(format!(
            "Unsupported session version {} (expected {IPC_PROTOCOL_VERSION})",
            session.version
        )));
    }
    if session.pid == 0 {
        return Err(SessionError::InvalidSession(
            "Session PID must be greater than zero".to_string(),
        ));
    }
    let endpoint = session.endpoint.trim();
    if endpoint.is_empty() || endpoint.contains('\0') {
        return Err(SessionError::InvalidSession(
            "Session endpoint cannot be empty".to_string(),
        ));
    }
    Ok(())
}

fn validate_endpoint_inside_ipc_dir(ipc_dir: &Path, endpoint: &str) -> Result<(), SessionError> {
    let endpoint_path = Path::new(endpoint);
    if !endpoint_path.is_absolute() {
        return Err(SessionError::InvalidSession(
            "Session endpoint must be an absolute path".to_string(),
        ));
    }
    if endpoint_path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
        || endpoint_path.file_name().is_none()
    {
        return Err(SessionError::PermissionDenied(format!(
            "Session endpoint {} contains invalid traversal or missing filename",
            endpoint_path.display()
        )));
    }
    if let Ok(meta) = fs::symlink_metadata(endpoint_path)
        && meta.file_type().is_symlink()
    {
        return Err(SessionError::SymlinkRejected(endpoint_path.to_path_buf()));
    }
    let canonical_dir = fs::canonicalize(ipc_dir).map_err(|e| {
        SessionError::Io(format!(
            "Failed to canonicalize IPC dir {}: {e}",
            ipc_dir.display()
        ))
    })?;
    let parent = endpoint_path.parent().ok_or_else(|| {
        SessionError::InvalidSession("Session endpoint missing parent directory".to_string())
    })?;
    let canonical_parent = fs::canonicalize(parent).map_err(|e| {
        SessionError::InvalidSession(format!(
            "Session endpoint parent {} is invalid: {e}",
            parent.display()
        ))
    })?;
    if canonical_parent != canonical_dir {
        return Err(SessionError::PermissionDenied(format!(
            "Session endpoint {} escapes IPC directory {}",
            endpoint_path.display(),
            ipc_dir.display()
        )));
    }
    Ok(())
}

pub(crate) fn ensure_secure_ipc_dir(dir: &Path) -> Result<(), SessionError> {
    if let Ok(meta) = fs::symlink_metadata(dir) {
        if meta.file_type().is_symlink() {
            return Err(SessionError::SymlinkRejected(dir.to_path_buf()));
        }
        if !meta.is_dir() {
            return Err(SessionError::Io(format!(
                "IPC path {} exists and is not a directory",
                dir.display()
            )));
        }
    } else {
        fs::create_dir_all(dir)
            .map_err(|e| SessionError::Io(format!("Failed to create {}: {e}", dir.display())))?;
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(IPC_DIR_MODE)).map_err(|e| {
            SessionError::Io(format!(
                "Failed to set 0700 permissions on {}: {e}",
                dir.display()
            ))
        })?;
        let meta = fs::symlink_metadata(dir)
            .map_err(|e| SessionError::Io(format!("Failed to stat {}: {e}", dir.display())))?;
        verify_unix_ownership_and_mode(dir, &meta, crate::os::current_uid())?;
    }

    Ok(())
}

fn verify_dir_security(dir: &Path, expected_uid: u32) -> Result<(), SessionError> {
    let meta = fs::symlink_metadata(dir)
        .map_err(|e| SessionError::Io(format!("Failed to stat {}: {e}", dir.display())))?;
    if meta.file_type().is_symlink() {
        return Err(SessionError::SymlinkRejected(dir.to_path_buf()));
    }
    if !meta.is_dir() {
        return Err(SessionError::InvalidSession(format!(
            "IPC directory {} is not a directory",
            dir.display()
        )));
    }
    #[cfg(unix)]
    verify_unix_ownership_and_mode(dir, &meta, expected_uid)?;
    #[cfg(not(unix))]
    let _ = expected_uid;
    Ok(())
}

#[cfg(unix)]
fn verify_unix_ownership_and_mode(
    path: &Path,
    meta: &fs::Metadata,
    expected_uid: u32,
) -> Result<(), SessionError> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    let owner_uid = meta.uid();
    if owner_uid != expected_uid {
        return Err(SessionError::PermissionDenied(format!(
            "Cross-user IPC path {} owned by UID {owner_uid} (expected {expected_uid})",
            path.display()
        )));
    }
    let mode = meta.permissions().mode() & 0o777;
    if (mode & 0o077) != 0 {
        return Err(SessionError::PermissionDenied(format!(
            "Insecure permissions {mode:04o} on {} (group/other access forbidden)",
            path.display()
        )));
    }
    Ok(())
}

fn write_owner_only_temp_file(tmp_path: &Path, payload: &[u8]) -> Result<(), SessionError> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(MCP_SESSION_FILE_MODE);
    }

    let mut file = opts.open(tmp_path).map_err(|e| {
        SessionError::Io(format!(
            "Failed to create temp session file {}: {e}",
            tmp_path.display()
        ))
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(tmp_path, fs::Permissions::from_mode(MCP_SESSION_FILE_MODE)).map_err(
            |e| {
                SessionError::Io(format!(
                    "Failed to set 0600 permissions on {}: {e}",
                    tmp_path.display()
                ))
            },
        )?;
    }

    file.write_all(payload)
        .and_then(|_| file.sync_all())
        .map_err(|e| {
            SessionError::Io(format!(
                "Failed to write temp session file {}: {e}",
                tmp_path.display()
            ))
        })?;
    drop(file);
    Ok(())
}

fn unique_temp_suffix() -> String {
    let mut bytes = [0u8; 8];
    if getrandom::fill(&mut bytes).is_ok() {
        let mut out = String::with_capacity(16);
        for b in bytes {
            use std::fmt::Write as _;
            let _ = write!(&mut out, "{b:02x}");
        }
        return out;
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{nanos:x}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn test_uid() -> u32 {
        #[cfg(unix)]
        {
            crate::os::current_uid()
        }
        #[cfg(not(unix))]
        {
            0
        }
    }

    #[test]
    fn writes_reads_and_removes_session_file_atomically_with_owner_only_perms() {
        let tmp = TempDir::new().unwrap();
        let data_dir = tmp.path();
        let token = SessionToken::generate().unwrap();
        let endpoint = socket_file_path(data_dir).to_string_lossy().into_owned();
        let session = SessionFile::new(4242, endpoint.clone(), token.clone()).unwrap();

        let written_path = write_session_file_atomic(data_dir, &session).unwrap();
        assert_eq!(written_path, session_file_path(data_dir));
        assert!(!format!("{session:?}").contains(token.expose()));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir_mode = fs::metadata(ipc_dir(data_dir))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            let file_mode = fs::metadata(&written_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(dir_mode, IPC_DIR_MODE);
            assert_eq!(file_mode, MCP_SESSION_FILE_MODE);
        }

        let uid = test_uid();
        let loaded = read_session_file_checked(data_dir, uid).unwrap();
        assert_eq!(loaded, session);

        // Cross-user read check rejects mismatched UID.
        let cross_user_err =
            read_session_file_checked(data_dir, uid.saturating_add(1)).unwrap_err();
        assert!(matches!(cross_user_err, SessionError::PermissionDenied(_)));

        // Overwrite atomically with a rotated token.
        let rotated_token = SessionToken::generate().unwrap();
        let rotated = SessionFile::new(4243, endpoint, rotated_token.clone()).unwrap();
        write_session_file_atomic(data_dir, &rotated).unwrap();
        let reloaded = read_session_file_checked(data_dir, uid).unwrap();
        assert_eq!(reloaded.pid, 4243);
        assert_eq!(reloaded.token, rotated_token);

        remove_session_file(data_dir).unwrap();
        assert!(!written_path.exists());
        // Idempotent cleanup.
        remove_session_file(data_dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn rejects_insecure_permissions_and_symlinks() {
        use std::os::unix::fs::{PermissionsExt, symlink};

        let tmp = TempDir::new().unwrap();
        let data_dir = tmp.path();
        let token = SessionToken::generate().unwrap();
        let endpoint = socket_file_path(data_dir).to_string_lossy().into_owned();
        let session = SessionFile::new(100, endpoint, token).unwrap();
        let path = write_session_file_atomic(data_dir, &session).unwrap();

        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        let err = read_session_file_checked(data_dir, crate::os::current_uid()).unwrap_err();
        assert!(matches!(err, SessionError::PermissionDenied(_)));

        // Replace with symlink and verify both read and write reject it.
        fs::remove_file(&path).unwrap();
        let decoy = data_dir.join("decoy.json");
        fs::write(&decoy, "{}").unwrap();
        symlink(&decoy, &path).unwrap();

        let read_err = read_session_file_checked(data_dir, crate::os::current_uid()).unwrap_err();
        assert!(matches!(read_err, SessionError::SymlinkRejected(_)));

        let write_err = write_session_file_atomic(data_dir, &session).unwrap_err();
        assert!(matches!(write_err, SessionError::SymlinkRejected(_)));
    }

    #[test]
    fn rejects_endpoint_escaping_ipc_dir() {
        let tmp = TempDir::new().unwrap();
        let data_dir = tmp.path();
        let outside = TempDir::new().unwrap();
        let outside_sock = outside.path().join("evil.sock");
        let token = SessionToken::generate().unwrap();
        let session =
            SessionFile::new(100, outside_sock.to_string_lossy().into_owned(), token).unwrap();

        write_session_file_atomic(data_dir, &session).unwrap();
        let err = read_session_file_checked(data_dir, test_uid()).unwrap_err();
        assert!(matches!(err, SessionError::PermissionDenied(_)));

        // Reject `..` traversal even when `Path::parent()` points to `ipc_dir`.
        let traversal_endpoint = ipc_dir(data_dir).join("..");
        let traversal_session = SessionFile::new(
            100,
            traversal_endpoint.to_string_lossy().into_owned(),
            SessionToken::generate().unwrap(),
        )
        .unwrap();
        write_session_file_atomic(data_dir, &traversal_session).unwrap();
        let traversal_err = read_session_file_checked(data_dir, test_uid()).unwrap_err();
        assert!(matches!(traversal_err, SessionError::PermissionDenied(_)));

        // Reject symlinked endpoint inside ipc_dir.
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let symlink_sock = socket_file_path(data_dir);
            symlink(&outside_sock, &symlink_sock).unwrap();
            let symlink_session = SessionFile::new(
                100,
                symlink_sock.to_string_lossy().into_owned(),
                SessionToken::generate().unwrap(),
            )
            .unwrap();
            write_session_file_atomic(data_dir, &symlink_session).unwrap();
            let symlink_err = read_session_file_checked(data_dir, test_uid()).unwrap_err();
            assert!(matches!(symlink_err, SessionError::SymlinkRejected(_)));
        }
    }
}
