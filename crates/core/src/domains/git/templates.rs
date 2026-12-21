use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrTemplateInfo {
    pub name: String,
    pub relative_path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GithubWorkflowInfo {
    pub name: String,
    pub relative_path: String,
    pub filename: String,
}

fn parse_github_workflow_name(yaml_content: &str) -> Option<String> {
    for raw_line in yaml_content.lines() {
        let trimmed_end = raw_line.trim_end();
        if trimmed_end.is_empty()
            || trimmed_end == "---"
            || trimmed_end.starts_with('#')
            || trimmed_end.starts_with(char::is_whitespace)
        {
            continue;
        }
        let Some(rest) = trimmed_end.strip_prefix("name:") else {
            continue;
        };
        let mut value = rest.trim();
        if value.is_empty() || value.starts_with('#') {
            return None;
        }
        if let Some(quoted) = value.strip_prefix('"') {
            if let Some(end_idx) = quoted.find('"') {
                value = &quoted[..end_idx];
            } else {
                value = quoted;
            }
        } else if let Some(quoted) = value.strip_prefix('\'') {
            if let Some(end_idx) = quoted.find('\'') {
                value = &quoted[..end_idx];
            } else {
                value = quoted;
            }
        } else if let Some((before_comment, _)) = value.split_once(" #") {
            value = before_comment.trim();
        }
        let cleaned = value.trim();
        if !cleaned.is_empty() {
            return Some(cleaned.to_string());
        }
    }
    None
}

/// Scans `.github/workflows` in `repo_path` and returns selectable GitHub Actions workflow files.
pub fn list_github_workflows(repo_path: &str) -> Vec<GithubWorkflowInfo> {
    let workflows_dir = Path::new(repo_path).join(".github/workflows");
    let Ok(entries) = std::fs::read_dir(&workflows_dir) else {
        return Vec::new();
    };
    let mut files: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_file())
        .filter_map(|e| {
            let fname = e.file_name().to_string_lossy().into_owned();
            let lower = fname.to_lowercase();
            if lower.ends_with(".yml") || lower.ends_with(".yaml") {
                Some(fname)
            } else {
                None
            }
        })
        .collect();
    files.sort_by_key(|f| f.to_lowercase());

    files
        .into_iter()
        .map(|filename| {
            let relative_path = format!(".github/workflows/{filename}");
            let parsed_name = std::fs::read_to_string(workflows_dir.join(&filename))
                .ok()
                .and_then(|content| parse_github_workflow_name(&content));
            GithubWorkflowInfo {
                name: parsed_name.unwrap_or_else(|| filename.clone()),
                relative_path,
                filename,
            }
        })
        .collect()
}

/// Scans standard GitHub PR template locations in `repo_path` and returns found templates.
pub fn list_pr_templates(repo_path: &str) -> Vec<PrTemplateInfo> {
    let root = Path::new(repo_path);
    if !root.is_dir() {
        return Vec::new();
    }

    let mut results = Vec::new();
    let mut seen = std::collections::HashSet::new();

    let single_candidates = [
        ".github/pull_request_template.md",
        ".github/PULL_REQUEST_TEMPLATE.md",
        "docs/pull_request_template.md",
        "docs/PULL_REQUEST_TEMPLATE.md",
        "pull_request_template.md",
        "PULL_REQUEST_TEMPLATE.md",
    ];
    for rel in single_candidates {
        let full = root.join(rel);
        if full.is_file() {
            let key = rel.to_lowercase();
            if seen.insert(key) {
                results.push(PrTemplateInfo {
                    name: rel.to_string(),
                    relative_path: rel.to_string(),
                });
            }
        }
    }

    let dir_candidates = [
        ".github/PULL_REQUEST_TEMPLATE",
        "docs/PULL_REQUEST_TEMPLATE",
    ];
    for dir_rel in dir_candidates {
        let dir_path = root.join(dir_rel);
        if let Ok(entries) = std::fs::read_dir(&dir_path) {
            let mut files: Vec<String> = entries
                .filter_map(|e| e.ok())
                .filter(|e| e.path().is_file())
                .filter_map(|e| {
                    let fname = e.file_name().to_string_lossy().into_owned();
                    if fname.to_lowercase().ends_with(".md") {
                        Some(format!("{dir_rel}/{fname}"))
                    } else {
                        None
                    }
                })
                .collect();
            files.sort();
            for rel in files {
                let key = rel.to_lowercase();
                if seen.insert(key) {
                    let display = rel.rsplit('/').next().unwrap_or(&rel).to_string();
                    results.push(PrTemplateInfo {
                        name: format!("{display} ({dir_rel})"),
                        relative_path: rel,
                    });
                }
            }
        }
    }

    results
}

/// Reads a PR template file relative to `repo_path`, guarding against path traversal.
pub fn read_pr_template(repo_path: &str, relative_path: &str) -> Result<String, String> {
    let root = Path::new(repo_path)
        .canonicalize()
        .map_err(|e| format!("Invalid repository path: {e}"))?;
    let target = root
        .join(relative_path)
        .canonicalize()
        .map_err(|e| format!("PR template '{relative_path}' not found: {e}"))?;
    if !target.starts_with(&root) {
        return Err("PR template path must be inside the repository".to_string());
    }
    std::fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read PR template '{relative_path}': {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn test_list_and_read_pr_templates() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let path_str = dir.to_str().unwrap();

        assert!(list_pr_templates(path_str).is_empty());

        fs::create_dir_all(dir.join(".github/PULL_REQUEST_TEMPLATE")).unwrap();
        fs::write(
            dir.join(".github/pull_request_template.md"),
            "## Default PR\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/PULL_REQUEST_TEMPLATE/bugfix.md"),
            "## Bugfix\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/PULL_REQUEST_TEMPLATE/feature.md"),
            "## Feature\n",
        )
        .unwrap();

        let templates = list_pr_templates(path_str);
        let paths: Vec<&str> = templates.iter().map(|t| t.relative_path.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                ".github/pull_request_template.md",
                ".github/PULL_REQUEST_TEMPLATE/bugfix.md",
                ".github/PULL_REQUEST_TEMPLATE/feature.md",
            ]
        );

        let content =
            read_pr_template(path_str, ".github/PULL_REQUEST_TEMPLATE/bugfix.md").unwrap();
        assert_eq!(content, "## Bugfix\n");

        assert!(read_pr_template(path_str, "../etc/passwd").is_err());
    }

    #[test]
    fn test_list_github_workflows_scans_yml_and_yaml_with_name_fallback() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let path_str = dir.to_str().unwrap();

        assert!(list_github_workflows(path_str).is_empty());

        fs::create_dir_all(dir.join(".github/workflows")).unwrap();
        fs::write(
            dir.join(".github/workflows/ci.yml"),
            "---\n# CI pipeline\nname: \"CI Tests\" # inline comment\non: [push, pull_request]\njobs:\n  test:\n    name: Unit Tests\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/workflows/deploy.yaml"),
            "on: [workflow_dispatch]\nname: 'Deploy Preview'\njobs: {}\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/workflows/lint.yml"),
            "on: [pull_request]\njobs:\n  lint:\n    name: ESLint\n",
        )
        .unwrap();
        fs::write(dir.join(".github/workflows/README.md"), "ignore me").unwrap();

        let workflows = list_github_workflows(path_str);
        assert_eq!(
            workflows,
            vec![
                GithubWorkflowInfo {
                    name: "CI Tests".to_string(),
                    relative_path: ".github/workflows/ci.yml".to_string(),
                    filename: "ci.yml".to_string(),
                },
                GithubWorkflowInfo {
                    name: "Deploy Preview".to_string(),
                    relative_path: ".github/workflows/deploy.yaml".to_string(),
                    filename: "deploy.yaml".to_string(),
                },
                GithubWorkflowInfo {
                    name: "lint.yml".to_string(),
                    relative_path: ".github/workflows/lint.yml".to_string(),
                    filename: "lint.yml".to_string(),
                },
            ]
        );
    }
}
