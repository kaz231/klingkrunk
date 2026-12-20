use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

/// Maximum file size (2 MiB) allowed for in-app read-only preview.
pub const MAX_PREVIEW_FILE_BYTES: u64 = 2 * 1024 * 1024;

/// Validated project-relative file path resolved strictly inside a project root directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectFilePath {
    absolute_path: PathBuf,
    relative_path: String,
}

/// Read-only UTF-8 text file content returned for previewing a project file.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ProjectFileContent {
    pub relative_path: String,
    pub content: String,
}

impl ProjectFilePath {
    /// Resolves `relative_path` inside `project_path`, rejecting traversal, symlinks escaping
    /// the project root, missing files, and non-file paths.
    pub fn resolve(project_path: &str, relative_path: &str) -> Result<Self, String> {
        let trimmed_project = project_path.trim();
        if trimmed_project.is_empty() {
            return Err("Project directory path is empty".to_string());
        }

        let trimmed_rel = relative_path.trim();
        if trimmed_rel.is_empty() {
            return Err("File path is empty".to_string());
        }
        if trimmed_rel.contains('\0') {
            return Err("File path contains invalid NUL byte".to_string());
        }

        let project_dir = Path::new(trimmed_project);
        if !project_dir.is_dir() {
            return Err(format!("Project folder does not exist: {trimmed_project}"));
        }
        let canonical_root = project_dir
            .canonicalize()
            .map_err(|e| format!("Invalid project directory '{trimmed_project}': {e}"))?;

        let rel_path = Path::new(trimmed_rel);
        if rel_path.is_absolute() {
            return Err(format!(
                "File path must be relative to the project directory: {trimmed_rel}"
            ));
        }

        let mut clean_segments: Vec<String> = Vec::new();
        for component in rel_path.components() {
            match component {
                Component::Normal(seg) => {
                    clean_segments.push(seg.to_string_lossy().into_owned());
                }
                Component::CurDir => {}
                Component::ParentDir => {
                    return Err(format!(
                        "Path traversal outside project directory is not allowed: {trimmed_rel}"
                    ));
                }
                Component::RootDir | Component::Prefix(_) => {
                    return Err(format!(
                        "File path must be relative to the project directory: {trimmed_rel}"
                    ));
                }
            }
        }

        if clean_segments.is_empty() {
            return Err("File path is empty".to_string());
        }

        let normalized_rel = clean_segments.join("/");
        let mut candidate = canonical_root.clone();
        for seg in &clean_segments {
            candidate.push(seg);
        }

        let canonical_target = candidate.canonicalize().map_err(|err| {
            if err.kind() == ErrorKind::NotFound {
                format!("File does not exist: {normalized_rel}")
            } else {
                format!("Failed to access file '{normalized_rel}': {err}")
            }
        })?;

        if !canonical_target.starts_with(&canonical_root) {
            return Err(format!(
                "File path escapes project directory: {normalized_rel}"
            ));
        }

        if !canonical_target.is_file() {
            return Err(format!("Path is not a file: {normalized_rel}"));
        }

        Ok(Self {
            absolute_path: canonical_target,
            relative_path: normalized_rel,
        })
    }

    pub fn as_path(&self) -> &Path {
        &self.absolute_path
    }

    pub fn relative_path(&self) -> &str {
        &self.relative_path
    }
}

/// Validates and reads a UTF-8 text file inside `project_path`.
pub fn read_project_file(
    project_path: &str,
    relative_path: &str,
) -> Result<ProjectFileContent, String> {
    let resolved = ProjectFilePath::resolve(project_path, relative_path)?;
    let metadata = std::fs::metadata(resolved.as_path())
        .map_err(|e| format!("Failed to inspect file '{}': {e}", resolved.relative_path()))?;
    if metadata.len() > MAX_PREVIEW_FILE_BYTES {
        return Err(format!(
            "File '{}' is too large to preview ({} bytes; max {} bytes)",
            resolved.relative_path(),
            metadata.len(),
            MAX_PREVIEW_FILE_BYTES
        ));
    }

    let bytes = std::fs::read(resolved.as_path())
        .map_err(|e| format!("Failed to read file '{}': {e}", resolved.relative_path()))?;
    let content = String::from_utf8(bytes).map_err(|_| {
        format!(
            "File '{}' is not valid UTF-8 text and cannot be previewed",
            resolved.relative_path()
        )
    })?;

    Ok(ProjectFileContent {
        relative_path: resolved.relative_path().to_string(),
        content,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn resolves_and_reads_valid_relative_files_including_dot_prefix() {
        let temp = TempDir::new().unwrap();
        let project_dir = temp.path().join("repo");
        fs::create_dir_all(project_dir.join("src/lib")).unwrap();
        let target = project_dir.join("src/lib/hello.js");
        fs::write(&target, "export const hello = 'world';\n").unwrap();

        let project_str = project_dir.to_str().unwrap();

        let file = read_project_file(project_str, "src/lib/hello.js").unwrap();
        assert_eq!(file.relative_path, "src/lib/hello.js");
        assert_eq!(file.content, "export const hello = 'world';\n");

        let dot_file = read_project_file(project_str, "./src/lib/hello.js").unwrap();
        assert_eq!(dot_file.relative_path, "src/lib/hello.js");
        assert_eq!(dot_file.content, "export const hello = 'world';\n");
    }

    #[test]
    fn rejects_empty_missing_and_non_file_paths() {
        let temp = TempDir::new().unwrap();
        let project_dir = temp.path().join("repo");
        fs::create_dir_all(project_dir.join("src")).unwrap();
        let project_str = project_dir.to_str().unwrap();

        assert!(
            ProjectFilePath::resolve("", "src/a.txt")
                .unwrap_err()
                .contains("Project directory path is empty")
        );
        assert!(
            ProjectFilePath::resolve(project_str, "   ")
                .unwrap_err()
                .contains("File path is empty")
        );
        assert!(
            ProjectFilePath::resolve(project_str, ".")
                .unwrap_err()
                .contains("File path is empty")
        );
        assert!(
            ProjectFilePath::resolve(project_str, "src/missing.rs")
                .unwrap_err()
                .contains("File does not exist:")
        );
        assert!(
            ProjectFilePath::resolve(project_str, "src")
                .unwrap_err()
                .contains("Path is not a file:")
        );
    }

    #[test]
    fn rejects_path_traversal_absolute_paths_nul_bytes_and_escaping_symlinks() {
        let temp = TempDir::new().unwrap();
        let project_dir = temp.path().join("repo");
        let outside_dir = temp.path().join("outside");
        fs::create_dir_all(project_dir.join("nested")).unwrap();
        fs::create_dir_all(&outside_dir).unwrap();
        let outside_file = outside_dir.join("secret.txt");
        fs::write(&outside_file, "top secret").unwrap();

        let project_str = project_dir.to_str().unwrap();

        assert!(
            ProjectFilePath::resolve(project_str, "../outside/secret.txt")
                .unwrap_err()
                .contains("Path traversal outside project directory is not allowed")
        );
        assert!(
            ProjectFilePath::resolve(project_str, "nested/../../outside/secret.txt")
                .unwrap_err()
                .contains("Path traversal outside project directory is not allowed")
        );
        assert!(
            ProjectFilePath::resolve(project_str, outside_file.to_str().unwrap())
                .unwrap_err()
                .contains("must be relative")
        );
        assert!(
            ProjectFilePath::resolve(project_str, "/etc/passwd")
                .unwrap_err()
                .contains("must be relative")
        );
        assert!(
            ProjectFilePath::resolve(project_str, "src/a\0b.txt")
                .unwrap_err()
                .contains("invalid NUL byte")
        );

        #[cfg(unix)]
        {
            let link_path = project_dir.join("nested/escape.txt");
            std::os::unix::fs::symlink(&outside_file, &link_path).unwrap();
            let err = ProjectFilePath::resolve(project_str, "nested/escape.txt").unwrap_err();
            assert!(err.contains("escapes project directory"));
        }
    }

    #[test]
    fn rejects_non_utf8_and_oversized_files() {
        let temp = TempDir::new().unwrap();
        let project_dir = temp.path().join("repo");
        fs::create_dir_all(&project_dir).unwrap();
        let project_str = project_dir.to_str().unwrap();

        fs::write(project_dir.join("binary.bin"), [0xff, 0xfe, 0x00, 0x80]).unwrap();
        let err_utf8 = read_project_file(project_str, "binary.bin").unwrap_err();
        assert!(err_utf8.contains("not valid UTF-8"));

        let oversized = vec![b'a'; (MAX_PREVIEW_FILE_BYTES as usize) + 1];
        fs::write(project_dir.join("huge.txt"), oversized).unwrap();
        let err_size = read_project_file(project_str, "huge.txt").unwrap_err();
        assert!(err_size.contains("too large to preview"));
    }
}
