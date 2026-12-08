use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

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
pub struct JsScriptEntry {
    pub name: String,
    pub command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JsInstallTarget {
    pub cwd: String,
    pub name: Option<String>,
    pub package_manager: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JsPackageInfo {
    pub cwd: String,
    pub name: Option<String>,
    pub package_manager: String,
    pub scripts: Vec<JsScriptEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JavascriptTechInfo {
    pub detected: bool,
    pub primary_package_manager: String,
    pub packages: Vec<JsPackageInfo>,
    pub install_targets: Vec<JsInstallTarget>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MakefileInfo {
    pub cwd: String,
    pub filename: String,
    pub targets: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GoTechInfo {
    pub detected: bool,
    pub makefiles: Vec<MakefileInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProjectTechnologies {
    pub javascript: Option<JavascriptTechInfo>,
    pub go: Option<GoTechInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PackageManager {
    Pnpm,
    Npm,
}

impl PackageManager {
    pub fn as_str(self) -> &'static str {
        match self {
            PackageManager::Pnpm => "pnpm",
            PackageManager::Npm => "npm",
        }
    }

    pub fn command_str(self) -> &'static str {
        match self {
            PackageManager::Pnpm => "pnpm install",
            PackageManager::Npm => "npm install",
        }
    }
}

fn should_skip_dir(name: &str) -> bool {
    SKIP_DIRS.contains(&name)
}

fn parse_package_manager_field(json: &Value) -> Option<PackageManager> {
    let raw = json.get("packageManager")?.as_str()?.trim();
    let tool = raw.split('@').next()?.trim().to_ascii_lowercase();
    match tool.as_str() {
        "pnpm" => Some(PackageManager::Pnpm),
        "npm" => Some(PackageManager::Npm),
        _ => None,
    }
}

fn read_package_json(path: &Path) -> Option<Value> {
    let content = fs::read_to_string(path).ok()?;
    serde_json::from_str(&content).ok()
}

/// Detects `pnpm` vs `npm` for `pkg_dir` by checking:
/// 1. `packageManager` field in `package.json` walking up from `pkg_dir` to `root_dir`.
/// 2. Lockfiles (`pnpm-lock.yaml` / `package-lock.json`) walking up from `pkg_dir` to `root_dir`.
/// 3. Fallback to `PackageManager::Npm`.
pub(crate) fn detect_package_manager_in_scope(
    pkg_dir: &Path,
    root_dir: &Path,
    pkg_json: Option<&Value>,
) -> PackageManager {
    if let Some(json) = pkg_json
        && let Some(pm) = parse_package_manager_field(json)
    {
        return pm;
    }

    // Walk up from pkg_dir to root_dir checking packageManager in ancestor package.json files
    let mut cur = pkg_dir.parent();
    while let Some(dir) = cur {
        if !dir.starts_with(root_dir) {
            break;
        }
        let candidate = dir.join("package.json");
        if candidate.is_file()
            && let Some(json) = read_package_json(&candidate)
            && let Some(pm) = parse_package_manager_field(&json)
        {
            return pm;
        }
        if dir == root_dir {
            break;
        }
        cur = dir.parent();
    }

    // Walk up from pkg_dir to root_dir checking lockfiles
    let mut lock_dir = Some(pkg_dir);
    while let Some(dir) = lock_dir {
        if !dir.starts_with(root_dir) {
            break;
        }
        if dir.join("pnpm-lock.yaml").is_file() {
            return PackageManager::Pnpm;
        }
        if dir.join("package-lock.json").is_file() {
            return PackageManager::Npm;
        }
        if dir == root_dir {
            break;
        }
        lock_dir = dir.parent();
    }

    PackageManager::Npm
}

/// Detects whether a single project directory uses `pnpm` or `npm`.
///
/// Precedence matches `detect_package_manager_in_scope`:
/// `packageManager` field in `package.json` > `pnpm-lock.yaml` > `package-lock.json` > `npm`.
/// Returns `None` if neither `package.json` nor a supported lockfile exists.
pub fn detect_package_manager(project_dir: &Path) -> Option<PackageManager> {
    let pkg_json_path = project_dir.join("package.json");
    if pkg_json_path.is_file() {
        let json = read_package_json(&pkg_json_path);
        return Some(detect_package_manager_in_scope(
            project_dir,
            project_dir,
            json.as_ref(),
        ));
    }

    if project_dir.join("pnpm-lock.yaml").is_file() {
        return Some(PackageManager::Pnpm);
    }
    if project_dir.join("package-lock.json").is_file() {
        return Some(PackageManager::Npm);
    }

    None
}

#[derive(Default)]
struct CollectedProjectFiles {
    package_jsons: Vec<PathBuf>,
    has_go_marker: bool,
    makefiles: Vec<PathBuf>,
}

fn is_go_marker_file(name: &std::ffi::OsStr) -> bool {
    name == "go.mod" || name == "go.work"
}

fn is_makefile_name(name: &std::ffi::OsStr) -> bool {
    name == "Makefile" || name == "makefile"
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
            if file_name == "package.json" {
                out.package_jsons.push(path);
            } else if is_go_marker_file(&file_name) {
                out.has_go_marker = true;
            } else if is_makefile_name(&file_name) {
                out.makefiles.push(path);
            }
        }
    }
}

fn cmp_cwd(a: &str, b: &str) -> std::cmp::Ordering {
    match (a, b) {
        (".", ".") => std::cmp::Ordering::Equal,
        (".", _) => std::cmp::Ordering::Less,
        (_, ".") => std::cmp::Ordering::Greater,
        (x, y) => x.cmp(y),
    }
}

fn is_makefile_directive(trimmed: &str) -> bool {
    const EXACT_DIRECTIVES: &[&str] = &["else", "endif", "endef", "define"];
    if EXACT_DIRECTIVES.contains(&trimmed) {
        return true;
    }
    const PREFIX_DIRECTIVES: &[&str] = &[
        "ifeq", "ifneq", "ifdef", "ifndef", "else ", "else\t", "include", "-include", "sinclude",
        "vpath", "export", "unexport", "override", "private", "undefine", "define",
    ];
    PREFIX_DIRECTIVES.iter().any(|kw| {
        trimmed.strip_prefix(kw).is_some_and(|rest| {
            rest.is_empty()
                || rest.starts_with(' ')
                || rest.starts_with('\t')
                || rest.starts_with('(')
        })
    })
}

fn is_valid_makefile_target(candidate: &str) -> bool {
    !candidate.is_empty()
        && !candidate.starts_with('.')
        && !candidate.contains('%')
        && !candidate.contains('$')
        && !candidate.contains('(')
        && !candidate.contains(')')
        && !candidate.contains('=')
        && !candidate.contains(';')
        && !candidate.contains('#')
}

/// Parses runnable target names from Makefile contents, preserving order of appearance.
pub fn parse_makefile_targets(content: &str) -> Vec<String> {
    let mut targets = Vec::new();
    let mut in_define = false;
    let mut in_recipe_continuation = false;
    let mut continued_line = String::new();

    for raw_line in content.lines() {
        let has_trailing_backslash = raw_line.ends_with('\\');
        if in_define {
            if raw_line.trim() == "endef" {
                in_define = false;
            }
            continue;
        }

        if continued_line.is_empty() && (raw_line.starts_with('\t') || in_recipe_continuation) {
            in_recipe_continuation = has_trailing_backslash;
            continue;
        }
        in_recipe_continuation = false;

        let piece = if has_trailing_backslash {
            &raw_line[..raw_line.len() - 1]
        } else {
            raw_line
        };
        if continued_line.is_empty() {
            continued_line.push_str(piece);
        } else {
            continued_line.push(' ');
            continued_line.push_str(piece.trim_start());
        }

        if has_trailing_backslash {
            continue;
        }

        let logical = std::mem::take(&mut continued_line);
        let trimmed = logical.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        if trimmed == "define"
            || trimmed.starts_with("define ")
            || trimmed.starts_with("override define ")
            || trimmed.starts_with("export define ")
            || trimmed.starts_with("private define ")
        {
            in_define = true;
            continue;
        }

        if is_makefile_directive(trimmed) {
            continue;
        }

        let eq_idx = trimmed.find('=');
        let Some(colon_idx) = trimmed.find(':') else {
            continue;
        };
        if eq_idx.is_some_and(|eq| eq < colon_idx) {
            continue;
        }

        let after_colon = &trimmed[colon_idx + 1..];
        if after_colon.starts_with('=') || after_colon.starts_with(":=") {
            continue;
        }

        let lhs = trimmed[..colon_idx].trim();
        if lhs.is_empty() {
            continue;
        }

        for candidate in lhs.split_whitespace() {
            if is_valid_makefile_target(candidate) && !targets.iter().any(|t| t == candidate) {
                targets.push(candidate.to_string());
            }
        }
    }

    targets
}

fn relative_cwd(root: &Path, pkg_dir: &Path) -> String {
    match pkg_dir.strip_prefix(root) {
        Ok(rel) if rel.as_os_str().is_empty() => ".".to_string(),
        Ok(rel) => rel
            .components()
            .filter_map(|c| c.as_os_str().to_str())
            .collect::<Vec<_>>()
            .join("/"),
        Err(_) => ".".to_string(),
    }
}

fn detect_javascript(root: &Path, pkg_files: Vec<PathBuf>) -> Option<JavascriptTechInfo> {
    if pkg_files.is_empty() {
        return None;
    }

    let mut packages = Vec::new();
    let mut install_targets = Vec::new();
    let mut root_pm: Option<String> = None;

    for pkg_file in pkg_files {
        let pkg_dir = pkg_file.parent().unwrap_or(root);
        let cwd = relative_cwd(root, pkg_dir);
        let json = read_package_json(&pkg_file);
        let pm = detect_package_manager_in_scope(pkg_dir, root, json.as_ref())
            .as_str()
            .to_string();

        if cwd == "." {
            root_pm = Some(pm.clone());
        }

        let name = json
            .as_ref()
            .and_then(|v| v.get("name"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        install_targets.push(JsInstallTarget {
            cwd: cwd.clone(),
            name: name.clone(),
            package_manager: pm.clone(),
        });

        let Some(json_val) = json else {
            continue;
        };

        let mut sorted_scripts = BTreeMap::new();
        if let Some(scripts_obj) = json_val.get("scripts").and_then(|v| v.as_object()) {
            for (k, v) in scripts_obj {
                if let Some(cmd) = v.as_str() {
                    let key = k.trim();
                    if !key.is_empty() {
                        sorted_scripts.insert(key.to_string(), cmd.to_string());
                    }
                }
            }
        }

        if sorted_scripts.is_empty() {
            continue;
        }

        let scripts = sorted_scripts
            .into_iter()
            .map(|(name, command)| JsScriptEntry { name, command })
            .collect();

        packages.push(JsPackageInfo {
            cwd,
            name,
            package_manager: pm,
            scripts,
        });
    }

    packages.sort_by(|a, b| cmp_cwd(&a.cwd, &b.cwd));
    install_targets.sort_by(|a, b| cmp_cwd(&a.cwd, &b.cwd));

    let primary_package_manager = root_pm
        .or_else(|| install_targets.first().map(|p| p.package_manager.clone()))
        .unwrap_or_else(|| {
            detect_package_manager_in_scope(root, root, None)
                .as_str()
                .to_string()
        });

    Some(JavascriptTechInfo {
        detected: true,
        primary_package_manager,
        packages,
        install_targets,
    })
}

fn detect_go(root: &Path, has_go_marker: bool, makefile_paths: Vec<PathBuf>) -> Option<GoTechInfo> {
    if !has_go_marker {
        return None;
    }

    let mut makefiles = Vec::new();
    for mk_path in makefile_paths {
        let mk_dir = mk_path.parent().unwrap_or(root);
        let cwd = relative_cwd(root, mk_dir);
        let Some(filename) = mk_path
            .file_name()
            .and_then(|n| n.to_str())
            .map(ToString::to_string)
        else {
            continue;
        };
        let Ok(content) = fs::read_to_string(&mk_path) else {
            continue;
        };
        let targets = parse_makefile_targets(&content);
        makefiles.push(MakefileInfo {
            cwd,
            filename,
            targets,
        });
    }

    makefiles.sort_by(|a, b| cmp_cwd(&a.cwd, &b.cwd).then_with(|| a.filename.cmp(&b.filename)));

    Some(GoTechInfo {
        detected: true,
        makefiles,
    })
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

    let javascript = detect_javascript(root, collected.package_jsons);
    let go = detect_go(root, collected.has_go_marker, collected.makefiles);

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
    fn detects_pnpm_from_lockfile_and_skips_node_modules() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(
            dir.join("package.json"),
            r#"{"name":"app","scripts":{"dev":"vite","build":"vite build"}}"#,
        )
        .unwrap();
        fs::write(dir.join("pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();

        let nm = dir.join("node_modules").join("pkg");
        fs::create_dir_all(&nm).unwrap();
        fs::write(
            nm.join("package.json"),
            r#"{"name":"ignored","scripts":{"test":"echo nope"}}"#,
        )
        .unwrap();

        let res = detect_project_technologies(dir.to_str().unwrap()).unwrap();
        let js = res.javascript.unwrap();
        assert!(js.detected);
        assert_eq!(js.primary_package_manager, "pnpm");
        assert_eq!(js.packages.len(), 1);
        assert_eq!(js.packages[0].cwd, ".");
        assert_eq!(js.packages[0].package_manager, "pnpm");
        assert_eq!(js.packages[0].scripts.len(), 2);
    }

    #[test]
    fn package_manager_field_takes_precedence_over_lockfile() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(
            dir.join("package.json"),
            r#"{"name":"app","packageManager":"pnpm@9.1.0","scripts":{"test":"vitest"}}"#,
        )
        .unwrap();
        fs::write(dir.join("package-lock.json"), "{}").unwrap();

        let res = detect_project_technologies(dir.to_str().unwrap()).unwrap();
        let js = res.javascript.unwrap();
        assert_eq!(js.primary_package_manager, "pnpm");
        assert_eq!(js.packages[0].package_manager, "pnpm");
    }

    #[test]
    fn monorepo_inherits_root_lockfile_and_hides_empty_scripts() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(
            dir.join("package.json"),
            r#"{"name":"root","private":true}"#,
        )
        .unwrap();
        fs::write(dir.join("pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();

        let web = dir.join("apps").join("web");
        fs::create_dir_all(&web).unwrap();
        fs::write(
            web.join("package.json"),
            r#"{"name":"web","scripts":{"dev":"vite"}}"#,
        )
        .unwrap();

        let lib = dir.join("packages").join("types");
        fs::create_dir_all(&lib).unwrap();
        fs::write(lib.join("package.json"), r#"{"name":"types"}"#).unwrap();

        let res = detect_project_technologies(dir.to_str().unwrap()).unwrap();
        let js = res.javascript.unwrap();
        assert!(js.detected);
        assert_eq!(js.primary_package_manager, "pnpm");
        assert_eq!(js.packages.len(), 1);
        assert_eq!(js.packages[0].cwd, "apps/web");
        assert_eq!(js.packages[0].package_manager, "pnpm");
    }

    #[test]
    fn detect_package_manager_unifies_precedence_and_none_case() {
        let empty = crate::test_support::tempdir().unwrap();
        assert_eq!(detect_package_manager(empty.path()), None);

        let pkg_field_wins = crate::test_support::tempdir().unwrap();
        fs::write(
            pkg_field_wins.path().join("package.json"),
            r#"{"packageManager":"npm@10.0.0"}"#,
        )
        .unwrap();
        fs::write(pkg_field_wins.path().join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(
            detect_package_manager(pkg_field_wins.path()),
            Some(PackageManager::Npm)
        );
        assert_eq!(PackageManager::Pnpm.as_str(), "pnpm");
        assert_eq!(PackageManager::Npm.as_str(), "npm");
        assert_eq!(PackageManager::Pnpm.command_str(), "pnpm install");
        assert_eq!(PackageManager::Npm.command_str(), "npm install");
    }

    #[test]
    fn non_go_project_with_makefile_returns_none_for_go() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"demo\"\n").unwrap();
        fs::write(dir.join("Makefile"), "build:\n\tcargo build\n").unwrap();

        let res = detect_project_technologies(dir.to_str().unwrap()).unwrap();
        assert!(res.javascript.is_none());
        assert!(res.go.is_none());
    }

    #[test]
    fn detects_go_mod_nested_makefiles_and_skips_ignored_dirs() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(dir.join("go.mod"), "module example.com/app\n\ngo 1.22\n").unwrap();
        fs::write(
            dir.join("Makefile"),
            ".PHONY: build test\nbuild: ## Build app\n\tgo build ./...\ntest:\n\tgo test ./...\n",
        )
        .unwrap();

        let api_dir = dir.join("services").join("api");
        fs::create_dir_all(&api_dir).unwrap();
        fs::write(
            api_dir.join("makefile"),
            "lint:\n\tgolangci-lint run\nrun-dev:\n\tgo run .\n",
        )
        .unwrap();

        for ignored in ["vendor", "node_modules", ".git", "target", ".worktrees"] {
            let ignored_dir = dir.join(ignored).join("dep");
            fs::create_dir_all(&ignored_dir).unwrap();
            fs::write(ignored_dir.join("Makefile"), "secret:\n\techo nope\n").unwrap();
        }

        let res = detect_project_technologies(dir.to_str().unwrap()).unwrap();
        assert!(res.javascript.is_none());
        let go = res.go.unwrap();
        assert!(go.detected);
        assert_eq!(go.makefiles.len(), 2);

        assert_eq!(go.makefiles[0].cwd, ".");
        assert_eq!(go.makefiles[0].filename, "Makefile");
        assert_eq!(go.makefiles[0].targets, vec!["build", "test"]);

        assert_eq!(go.makefiles[1].cwd, "services/api");
        assert_eq!(go.makefiles[1].filename, "makefile");
        assert_eq!(go.makefiles[1].targets, vec!["lint", "run-dev"]);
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

    #[test]
    fn parse_makefile_targets_handles_variables_directives_and_rules() {
        let makefile = r#"
SHELL := /bin/bash
URL = https://example.com:8080/api
MULTI = foo \
	bar:baz
export CGO_ENABLED=0

define HELPTEXT
Usage:
  ignored: target
endef

.PHONY: all build test clean
.DEFAULT_GOAL := build

ifeq ($(GOOS),linux)
linux-build:
	go build .
endif

all: build test
build: ## Build binary
	go build -o bin/app ./cmd/app
	echo "done: ok" \
	&& echo "next: ok"

fmt lint: ; gofmt -l .
double-colon::
	echo "double"

%.pb.go: %.proto
	protoc $<

$(OUT_DIR)/bin:
	mkdir -p $(OUT_DIR)

build:
	@true
"#;
        let targets = parse_makefile_targets(makefile);
        assert_eq!(
            targets,
            vec!["linux-build", "all", "build", "fmt", "lint", "double-colon"]
        );
    }
}
