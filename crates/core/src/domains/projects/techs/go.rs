use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

use super::{cmp_cwd, relative_cwd};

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

#[derive(Default)]
pub(super) struct CollectedFiles {
    has_go_marker: bool,
    makefiles: Vec<PathBuf>,
}

fn is_go_marker_file(name: &OsStr) -> bool {
    name == "go.mod" || name == "go.work"
}

fn is_makefile_name(name: &OsStr) -> bool {
    name == "Makefile" || name == "makefile"
}

pub(super) fn collect_file(file_name: &OsStr, path: &Path, out: &mut CollectedFiles) -> bool {
    if is_go_marker_file(file_name) {
        out.has_go_marker = true;
        true
    } else if is_makefile_name(file_name) {
        out.makefiles.push(path.to_path_buf());
        true
    } else {
        false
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

pub(super) fn detect(root: &Path, collected: CollectedFiles) -> Option<GoTechInfo> {
    if !collected.has_go_marker {
        return None;
    }

    let mut makefiles = Vec::new();
    for mk_path in collected.makefiles {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::projects::detect_project_technologies;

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
