pub mod go;
pub mod javascript;

pub use go::GoTechInfo;
pub use javascript::{JavascriptTechInfo, PackageManager, detect_package_manager};

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    "dist",
    "build",
    "target",
    ".next",
    ".svelte-kit",
    ".nuxt",
    ".turbo",
    ".cache",
    "coverage",
    "out",
    ".worktrees",
    "vendor",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProjectTechnologies {
    pub javascript: Option<JavascriptTechInfo>,
    pub go: Option<GoTechInfo>,
}

fn should_skip_dir(name: &str) -> bool {
    SKIP_DIRS.contains(&name)
}

#[derive(Default)]
struct CollectedProjectFiles {
    javascript: javascript::CollectedFiles,
    go: go::CollectedFiles,
}

fn collect_project_files(dir: &Path, out: &mut CollectedProjectFiles) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if file_type.is_dir() {
            let name = entry.file_name();
            if let Some(name_str) = name.to_str()
                && should_skip_dir(name_str)
            {
                continue;
            }
            collect_project_files(&path, out);
        } else if file_type.is_file() {
            let file_name = entry.file_name();
            if !javascript::collect_file(&file_name, &path, &mut out.javascript) {
                go::collect_file(&file_name, &path, &mut out.go);
            }
        }
    }
}

pub(super) fn cmp_cwd(a: &str, b: &str) -> std::cmp::Ordering {
    match (a, b) {
        (".", ".") => std::cmp::Ordering::Equal,
        (".", _) => std::cmp::Ordering::Less,
        (_, ".") => std::cmp::Ordering::Greater,
        (x, y) => x.cmp(y),
    }
}

pub(super) fn relative_cwd(root: &Path, dir: &Path) -> String {
    match dir.strip_prefix(root) {
        Ok(rel) if rel.as_os_str().is_empty() => ".".to_string(),
        Ok(rel) => rel
            .components()
            .filter_map(|c| c.as_os_str().to_str())
            .collect::<Vec<_>>()
            .join("/"),
        Err(_) => ".".to_string(),
    }
}

pub fn detect_project_technologies(project_path: &str) -> Result<ProjectTechnologies, String> {
    let root = Path::new(project_path);
    if !root.is_dir() {
        return Ok(ProjectTechnologies {
            javascript: None,
            go: None,
        });
    }

    let mut collected = CollectedProjectFiles::default();
    collect_project_files(root, &mut collected);

    let javascript = javascript::detect(root, collected.javascript);
    let go = go::detect(root, collected.go);

    Ok(ProjectTechnologies { javascript, go })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_js_project_returns_none() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"demo\"\n").unwrap();

        let res = detect_project_technologies(dir.to_str().unwrap()).unwrap();
        assert!(res.javascript.is_none());
    }

    #[test]
    fn detects_go_work_and_coexists_with_javascript_in_monorepo() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(dir.join("go.work"), "go 1.22\n\nuse ./backend\n").unwrap();
        fs::create_dir_all(dir.join("backend")).unwrap();
        fs::write(
            dir.join("backend").join("go.mod"),
            "module example.com/backend\n",
        )
        .unwrap();
        fs::write(
            dir.join("backend").join("Makefile"),
            "test:\n\tgo test ./...\n",
        )
        .unwrap();

        let web = dir.join("frontend");
        fs::create_dir_all(&web).unwrap();
        fs::write(
            web.join("package.json"),
            r#"{"name":"frontend","scripts":{"build":"vite build"}}"#,
        )
        .unwrap();

        let res = detect_project_technologies(dir.to_str().unwrap()).unwrap();
        let js = res.javascript.unwrap();
        assert!(js.detected);
        assert_eq!(js.packages[0].cwd, "frontend");

        let go = res.go.unwrap();
        assert!(go.detected);
        assert_eq!(go.makefiles.len(), 1);
        assert_eq!(go.makefiles[0].cwd, "backend");
        assert_eq!(go.makefiles[0].targets, vec!["test"]);
    }
}
