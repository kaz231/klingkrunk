pub use klingkrunk_core::diagnostics::{
    DB_LOCK_WARN_THRESHOLD, DIAGNOSTICS_ENABLED, DiagnosticEvent, DiagnosticKind, DiagnosticSink,
    IPC_WARN_THRESHOLD, IpcTimingGuard, RecordingDiagnosticSink, TimedDbGuard, capture_diagnostics,
    evaluate_duration, ipc_guard, lock_db_mutex, lock_db_mutex_with, measure_ipc_async,
    measure_ipc_sync,
};

#[cfg(test)]
mod tests {
    fn strip_cfg_test_blocks(src: &str) -> String {
        let mut out = String::with_capacity(src.len());
        let mut skipping = false;
        let mut saw_open_brace = false;
        let mut brace_depth: usize = 0;
        let mut in_block_comment = false;
        let mut in_string = false;
        let mut escape = false;
        let mut raw_hashes: Option<usize> = None;

        for line in src.split_inclusive('\n') {
            let trimmed = line.trim();
            let has_newline = line.ends_with('\n');
            if !skipping
                && !in_block_comment
                && !in_string
                && raw_hashes.is_none()
                && trimmed.starts_with("#[cfg(test)]")
            {
                skipping = true;
                saw_open_brace = false;
                brace_depth = 0;
            }

            let bytes = line.as_bytes();
            let mut i = 0;
            let mut finished_semicolon = false;
            let was_skipping = skipping;

            while i < bytes.len() {
                if in_block_comment {
                    if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                        in_block_comment = false;
                        i += 2;
                        continue;
                    }
                    i += 1;
                    continue;
                }
                if let Some(hashes) = raw_hashes {
                    if bytes[i] == b'"' {
                        let mut matched = 0usize;
                        while matched < hashes
                            && i + 1 + matched < bytes.len()
                            && bytes[i + 1 + matched] == b'#'
                        {
                            matched += 1;
                        }
                        if matched == hashes {
                            raw_hashes = None;
                            i += 1 + hashes;
                            continue;
                        }
                    }
                    i += 1;
                    continue;
                }
                if in_string {
                    if escape {
                        escape = false;
                    } else if bytes[i] == b'\\' {
                        escape = true;
                    } else if bytes[i] == b'"' {
                        in_string = false;
                    }
                    i += 1;
                    continue;
                }
                if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'/' {
                    break;
                }
                if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
                    in_block_comment = true;
                    i += 2;
                    continue;
                }
                // Detect raw string literals: r"..." or r#"..."# (not preceded by ident char)
                if bytes[i] == b'r'
                    && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
                {
                    let mut j = i + 1;
                    while j < bytes.len() && bytes[j] == b'#' {
                        j += 1;
                    }
                    if j < bytes.len() && bytes[j] == b'"' {
                        raw_hashes = Some(j - (i + 1));
                        i = j + 1;
                        continue;
                    }
                }
                // Skip char literals like `'{'`, `'}'`, `'"'`, `'\\'` (avoid lifetimes `'a`)
                if bytes[i] == b'\'' && i + 2 < bytes.len() {
                    if bytes[i + 1] == b'\\' && i + 3 < bytes.len() && bytes[i + 3] == b'\'' {
                        i += 4;
                        continue;
                    }
                    if bytes[i + 1] != b'\\' && bytes[i + 2] == b'\'' {
                        i += 3;
                        continue;
                    }
                }
                if bytes[i] == b'"' {
                    in_string = true;
                    i += 1;
                    continue;
                }
                if skipping {
                    match bytes[i] {
                        b'{' => {
                            saw_open_brace = true;
                            brace_depth += 1;
                        }
                        b'}' => {
                            brace_depth = brace_depth.saturating_sub(1);
                            if saw_open_brace && brace_depth == 0 {
                                skipping = false;
                            }
                        }
                        b';' if !saw_open_brace => {
                            finished_semicolon = true;
                        }
                        _ => {}
                    }
                }
                i += 1;
            }

            if finished_semicolon {
                skipping = false;
            }
            if was_skipping {
                if has_newline {
                    out.push('\n');
                }
            } else {
                out.push_str(line);
            }
        }
        out
    }

    #[test]
    fn strip_cfg_test_blocks_preserves_trailing_production_code_and_line_numbers() {
        let sample = concat!(
            "fn prod_before() {}\n",
            "#[cfg(test)]\n",
            "mod tests {\n",
            "    fn helper() {\n",
            "        let _s = \"}} // not real brace\";\n",
            "        let _c = '}';\n",
            "        let _raw = r#\"}}}\"#;\n",
            "    }\n",
            "}\n",
            "#[cfg(test)]\n",
            "use std::collections::HashMap;\n",
            "fn prod_after() {}\n",
        );
        let stripped = strip_cfg_test_blocks(sample);
        let lines: Vec<&str> = stripped.lines().collect();
        assert_eq!(lines[0], "fn prod_before() {}");
        assert!(!stripped.contains("helper"));
        assert!(!stripped.contains("HashMap"));
        assert_eq!(lines[11], "fn prod_after() {}");
    }

    fn collect_rs(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                collect_rs(&path, out);
            } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
                out.push(path);
            }
        }
    }

    fn strip_comments_and_strings(src: &str) -> String {
        let mut out = String::with_capacity(src.len());
        let bytes = src.as_bytes();
        let mut i = 0;
        let mut in_block_comment = 0usize;

        while i < bytes.len() {
            if in_block_comment > 0 {
                if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
                    in_block_comment += 1;
                    i += 2;
                    continue;
                }
                if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                    in_block_comment -= 1;
                    i += 2;
                    continue;
                }
                if bytes[i] == b'\n' {
                    out.push('\n');
                }
                i += 1;
                continue;
            }

            if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'/' {
                while i < bytes.len() && bytes[i] != b'\n' {
                    i += 1;
                }
                continue;
            }
            if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
                in_block_comment = 1;
                i += 2;
                continue;
            }

            // Raw strings: r"...", r#"..."#, br"...", br#"..."#
            let raw_prefix_len = if bytes[i] == b'r'
                && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
            {
                Some(1)
            } else if i + 1 < bytes.len()
                && bytes[i] == b'b'
                && bytes[i + 1] == b'r'
                && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
            {
                Some(2)
            } else {
                None
            };
            if let Some(plen) = raw_prefix_len {
                let mut j = i + plen;
                while j < bytes.len() && bytes[j] == b'#' {
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == b'"' {
                    let hashes = j - (i + plen);
                    i = j + 1;
                    while i < bytes.len() {
                        if bytes[i] == b'"' {
                            let mut matched = 0usize;
                            while matched < hashes
                                && i + 1 + matched < bytes.len()
                                && bytes[i + 1 + matched] == b'#'
                            {
                                matched += 1;
                            }
                            if matched == hashes {
                                i += 1 + hashes;
                                break;
                            }
                        }
                        if bytes[i] == b'\n' {
                            out.push('\n');
                        }
                        i += 1;
                    }
                    out.push(' ');
                    continue;
                }
            }

            // Byte string literal b"..."
            if bytes[i] == b'b'
                && i + 1 < bytes.len()
                && bytes[i + 1] == b'"'
                && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
            {
                i += 2;
                while i < bytes.len() {
                    if bytes[i] == b'\\' {
                        i += 2;
                        continue;
                    }
                    if bytes[i] == b'"' {
                        i += 1;
                        break;
                    }
                    if bytes[i] == b'\n' {
                        out.push('\n');
                    }
                    i += 1;
                }
                out.push(' ');
                continue;
            }

            // Regular string literal "..."
            if bytes[i] == b'"' {
                i += 1;
                while i < bytes.len() {
                    if bytes[i] == b'\\' {
                        i += 2;
                        continue;
                    }
                    if bytes[i] == b'"' {
                        i += 1;
                        break;
                    }
                    if bytes[i] == b'\n' {
                        out.push('\n');
                    }
                    i += 1;
                }
                out.push(' ');
                continue;
            }

            // Char literal 'x' or '\x' (avoiding lifetimes like 'a)
            if bytes[i] == b'\'' && i + 2 < bytes.len() {
                if bytes[i + 1] == b'\\' && i + 3 < bytes.len() && bytes[i + 3] == b'\'' {
                    out.push(' ');
                    i += 4;
                    continue;
                }
                if bytes[i + 1] != b'\\' && bytes[i + 2] == b'\'' {
                    out.push(' ');
                    i += 3;
                    continue;
                }
            }

            out.push(bytes[i] as char);
            i += 1;
        }
        out
    }

    fn find_forbidden_tauri_usage(
        src: &str,
        allow_mobile_entry_point: bool,
    ) -> Option<&'static str> {
        let mut sanitized = strip_comments_and_strings(src);
        if allow_mobile_entry_point {
            sanitized = sanitized.replace("tauri::mobile_entry_point", "");
        }
        [
            "tauri::",
            "tauri_plugin_",
            "AppHandle",
            "use tauri;",
            "use tauri ",
            "extern crate tauri",
        ]
        .into_iter()
        .find(|needle| sanitized.contains(needle))
    }

    fn find_forbidden_app_shell_import(src: &str) -> Option<&'static str> {
        let sanitized = strip_comments_and_strings(src);
        if let Some(needle) = [
            "crate::app::",
            "crate::app;",
            "crate::app ",
            "crate::app,",
            "crate::app}",
            "super::app::",
            "super::app;",
            "super::app ",
        ]
        .into_iter()
        .find(|needle| sanitized.contains(needle))
        {
            return Some(needle);
        }
        for (idx, matched) in sanitized.match_indices("crate::{") {
            let after = &sanitized[idx + matched.len()..];
            let group = after.split('}').next().unwrap_or(after);
            let imports_app = group.split(',').any(|item| {
                let first_seg = item
                    .trim()
                    .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .next()
                    .unwrap_or("");
                first_seg == "app"
            });
            if imports_app {
                return Some("crate::{app}");
            }
        }
        None
    }

    fn find_exposed_submodule_declaration(src: &str) -> Option<&'static str> {
        let sanitized = strip_comments_and_strings(src);
        for line in sanitized.lines() {
            let trimmed = line.trim_start();
            if trimmed.starts_with("pub mod ") {
                return Some("pub mod ");
            }
            if let Some(rest) = trimmed.strip_prefix("pub(")
                && let Some((_, after_vis)) = rest.split_once(')')
                && after_vis.trim_start().starts_with("mod ")
            {
                return Some("pub(...) mod ");
            }
        }
        None
    }

    #[test]
    fn find_forbidden_tauri_usage_detects_imports_and_ignores_comments_and_strings() {
        let clean = r##"
            // use tauri::Manager;
            /* AppHandle */
            let path = "src-tauri/src/db/schema.rs";
            let raw = r#"use tauri::State;"#;
            let bytes = br#"tauri::Builder"#;
        "##;
        assert_eq!(find_forbidden_tauri_usage(clean, false), None);

        assert_eq!(
            find_forbidden_tauri_usage("#[cfg_attr(mobile, tauri::mobile_entry_point)]", true),
            None
        );
        assert_eq!(
            find_forbidden_tauri_usage("use tauri::AppHandle;", true),
            Some("tauri::")
        );
        assert_eq!(
            find_forbidden_tauri_usage("use tauri as t;", false),
            Some("use tauri ")
        );
        assert_eq!(
            find_forbidden_tauri_usage("use tauri_plugin_opener::OpenerExt;", false),
            Some("tauri_plugin_")
        );
        assert_eq!(
            find_forbidden_tauri_usage("fn foo(app: &AppHandle) {}", false),
            Some("AppHandle")
        );
    }

    #[test]
    fn find_forbidden_app_shell_import_and_exposed_submodule_helpers_work() {
        let clean_app = r##"
            // use crate::app::notifications;
            let s = "crate::app::commands";
            super::append_captured_output(&mut buf, "ok");
        "##;
        assert_eq!(find_forbidden_app_shell_import(clean_app), None);
        assert_eq!(
            find_forbidden_app_shell_import("use crate::app::notifications;"),
            Some("crate::app::")
        );
        assert_eq!(
            find_forbidden_app_shell_import("use crate::{app, db};"),
            Some("crate::{app}")
        );
        assert_eq!(
            find_forbidden_app_shell_import("use crate::{db, http};"),
            None
        );
        assert_eq!(
            find_forbidden_app_shell_import("use crate::app;"),
            Some("crate::app;")
        );
        assert_eq!(
            find_forbidden_app_shell_import("use super::app::paths;"),
            Some("super::app::")
        );

        let clean_facade = r#"
            // pub mod internal;
            mod repository;
            pub use repository::Item;
        "#;
        assert_eq!(find_exposed_submodule_declaration(clean_facade), None);
        assert_eq!(
            find_exposed_submodule_declaration("pub mod repository;"),
            Some("pub mod ")
        );
        assert_eq!(
            find_exposed_submodule_declaration("pub(crate) mod repository;"),
            Some("pub(...) mod ")
        );
        assert_eq!(
            find_exposed_submodule_declaration("pub(in crate::domains) mod service;"),
            Some("pub(...) mod ")
        );
    }

    fn workspace_root() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("src-tauri must live under workspace root")
            .to_path_buf()
    }

    #[test]
    fn all_tauri_commands_and_db_state_locks_are_instrumented() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let app_src_dir = manifest_dir.join("src");
        let core_src_dir = workspace_root().join("crates/core/src");

        let command_attr = ["#", "[tauri", "::command]"].concat();
        let mut command_count = 0usize;

        for (label, base_dir, allow_commands) in [
            ("src-tauri/src", &app_src_dir, true),
            ("crates/core/src", &core_src_dir, false),
        ] {
            let mut rs_files = Vec::new();
            collect_rs(base_dir, &mut rs_files);
            rs_files.sort();

            for path in rs_files {
                let rel = path
                    .strip_prefix(base_dir)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                let full = std::fs::read_to_string(&path).unwrap();
                let prod = strip_cfg_test_blocks(&full);

                let exempt_raw_lock = !allow_commands
                    && (rel == "domains/telemetry/service.rs"
                        || rel == "domains/pull_requests/state.rs");
                if !exempt_raw_lock {
                    assert!(
                        !prod.contains(".0.lock("),
                        "raw .0.lock( found in production code of {label}/{rel}"
                    );
                }

                let lines: Vec<&str> = prod.lines().collect();
                for (idx, line) in lines.iter().enumerate() {
                    if line.trim() == command_attr {
                        assert!(
                            allow_commands,
                            "forbidden command handler found in core crate at {label}/{rel}:{}",
                            idx + 1
                        );
                        command_count += 1;
                        let window = lines[idx..lines.len().min(idx + 30)].join("\n");
                        assert!(
                            window.contains("diagnostics::ipc_guard(")
                                || window.contains("diagnostics::measure_ipc_"),
                            "command handler at {label}/{rel}:{} is missing diagnostics IPC instrumentation",
                            idx + 1
                        );
                    }
                }
            }
        }

        assert_eq!(
            command_count, 122,
            "expected 122 command handlers, found {command_count}"
        );
    }

    #[test]
    fn tauri_commands_and_handles_stay_inside_app_shell() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let root_dir = workspace_root();
        let app_src_dir = manifest_dir.join("src");
        let core_dir = root_dir.join("crates/core");

        let mut app_rs_files = Vec::new();
        collect_rs(&app_src_dir, &mut app_rs_files);
        app_rs_files.sort();

        for path in app_rs_files {
            let rel = path
                .strip_prefix(&app_src_dir)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if rel.starts_with("app/") {
                continue;
            }
            let full = std::fs::read_to_string(&path).unwrap();
            let body = if rel == "diagnostics.rs" {
                strip_cfg_test_blocks(&full)
            } else {
                full
            };
            let allow_mobile = rel == "lib.rs";
            if let Some(needle) = find_forbidden_tauri_usage(&body, allow_mobile) {
                panic!("forbidden Tauri reference '{needle}' found outside app shell in src/{rel}");
            }
            if rel != "lib.rs"
                && let Some(needle) = find_forbidden_app_shell_import(&body)
            {
                panic!(
                    "forbidden app shell import '{needle}' found outside app shell in src/{rel}"
                );
            }
        }

        // Core and MCP server crates must stay strictly free of Tauri dependencies, handles, and app-shell imports.
        let mcp_dir = root_dir.join("crates/mcp-server");
        for (crate_label, crate_dir) in [
            ("crates/core", core_dir.as_path()),
            ("crates/mcp-server", mcp_dir.as_path()),
        ] {
            let cargo_toml = std::fs::read_to_string(crate_dir.join("Cargo.toml")).unwrap();
            for forbidden_dep in ["tauri", "tauri-plugin", "klingkrunk-app"] {
                assert!(
                    !cargo_toml.contains(forbidden_dep),
                    "forbidden dependency '{forbidden_dep}' found in {crate_label}/Cargo.toml"
                );
            }

            let crate_src_dir = crate_dir.join("src");
            let mut rs_files = Vec::new();
            collect_rs(&crate_src_dir, &mut rs_files);
            rs_files.sort();
            for path in rs_files {
                let rel = path
                    .strip_prefix(&crate_src_dir)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                let full = std::fs::read_to_string(&path).unwrap();
                if let Some(needle) = find_forbidden_tauri_usage(&full, false) {
                    panic!("forbidden Tauri reference '{needle}' found in {crate_label}/src/{rel}");
                }
                if let Some(needle) = find_forbidden_app_shell_import(&full) {
                    panic!(
                        "forbidden app shell import '{needle}' found in {crate_label}/src/{rel}"
                    );
                }
                let sanitized = strip_comments_and_strings(&full);
                assert!(
                    !sanitized.contains("klingkrunk_app"),
                    "forbidden reference to klingkrunk_app found in {crate_label}/src/{rel}"
                );
            }
        }

        for base in [manifest_dir, core_dir.as_path(), mcp_dir.as_path()] {
            for extra_dir in ["tests", "benches"] {
                let dir = base.join(extra_dir);
                if !dir.is_dir() {
                    continue;
                }
                let mut extra_files = Vec::new();
                collect_rs(&dir, &mut extra_files);
                extra_files.sort();
                for path in extra_files {
                    let rel = path
                        .strip_prefix(base)
                        .unwrap()
                        .to_string_lossy()
                        .replace('\\', "/");
                    let full = std::fs::read_to_string(&path).unwrap();
                    if let Some(needle) = find_forbidden_tauri_usage(&full, false) {
                        panic!(
                            "forbidden Tauri reference '{needle}' found outside app shell in {rel}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn core_db_lib_and_domain_facade_boundaries_are_enforced() {
        let root_dir = workspace_root();
        let app_src_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let core_src_dir = root_dir.join("crates/core/src");

        // 0. Root Cargo.toml must declare the workspace with crates/core, crates/mcp-server, and src-tauri.
        let root_cargo = std::fs::read_to_string(root_dir.join("Cargo.toml")).unwrap();
        assert!(
            root_cargo.contains("[workspace]")
                && root_cargo.contains("\"crates/core\"")
                && root_cargo.contains("\"crates/mcp-server\"")
                && root_cargo.contains("\"src-tauri\""),
            "root Cargo.toml must define workspace members crates/core, crates/mcp-server, and src-tauri"
        );

        // 1. Business logic directories must live in crates/core, not src-tauri/src/.
        for moved_dir in ["db", "domains", "workflow_runner"] {
            assert!(
                !app_src_dir.join(moved_dir).exists(),
                "src-tauri/src/{moved_dir} must live in crates/core/src/{moved_dir}, not src-tauri"
            );
        }

        // 2. crates/core/src/db/ must contain only core infrastructure files.
        let mut db_entries: Vec<String> = std::fs::read_dir(core_src_dir.join("db"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        db_entries.sort();
        assert_eq!(
            db_entries,
            vec!["mod.rs", "schema.rs", "state.rs"],
            "crates/core/src/db/ must contain only core db modules"
        );

        let db_mod = strip_comments_and_strings(&strip_cfg_test_blocks(
            &std::fs::read_to_string(core_src_dir.join("db/mod.rs")).unwrap(),
        ));
        assert!(
            !db_mod.contains("domains::") && !db_mod.contains("pub use crate::"),
            "crates/core/src/db/mod.rs must not re-export domain modules"
        );

        // 3. crates/core/src/lib.rs and src-tauri/src/lib.rs must contain no legacy `pub use` re-exports.
        for (label, path) in [
            ("crates/core/src/lib.rs", core_src_dir.join("lib.rs")),
            ("src-tauri/src/lib.rs", app_src_dir.join("lib.rs")),
        ] {
            let lib_rs = strip_comments_and_strings(&strip_cfg_test_blocks(
                &std::fs::read_to_string(path).unwrap(),
            ));
            assert!(
                !lib_rs.contains("pub use "),
                "{label} must not contain legacy `pub use` re-exports"
            );
        }

        // 4. Domain catalogs in crates/core/src/domains/ must keep internal submodules private behind their mod.rs facades.
        let mut domain_files = Vec::new();
        collect_rs(&core_src_dir.join("domains"), &mut domain_files);
        domain_files.sort();
        for path in domain_files {
            if path.file_name().and_then(|n| n.to_str()) != Some("mod.rs") {
                continue;
            }
            let rel = path
                .strip_prefix(&core_src_dir)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if rel == "domains/mod.rs" || rel == "domains/connectors/mod.rs" {
                continue;
            }
            let prod = strip_cfg_test_blocks(&std::fs::read_to_string(&path).unwrap());
            if let Some(needle) = find_exposed_submodule_declaration(&prod) {
                panic!(
                    "internal domain module exposed via `{needle}` in {rel}; re-export via facade instead"
                );
            }
        }
    }

    #[test]
    fn macos_bundle_builds_and_packages_mcp_server_and_hook_shim() {
        let root_dir = workspace_root();
        let tauri_conf_raw = std::fs::read_to_string(root_dir.join("src-tauri/tauri.conf.json"))
            .expect("src-tauri/tauri.conf.json must exist");
        let tauri_conf: serde_json::Value = serde_json::from_str(&tauri_conf_raw)
            .expect("src-tauri/tauri.conf.json must be valid JSON");

        let before_build = tauri_conf["build"]["beforeBuildCommand"]
            .as_str()
            .expect("build.beforeBuildCommand must be a string");
        assert!(
            before_build.contains("--bin hook-shim"),
            "beforeBuildCommand must build hook-shim: {before_build}"
        );
        assert!(
            before_build.contains("--bin klingkrunk-mcp"),
            "beforeBuildCommand must build klingkrunk-mcp: {before_build}"
        );

        let macos_files = tauri_conf["bundle"]["macOS"]["files"]
            .as_object()
            .expect("bundle.macOS.files must be an object");
        assert_eq!(
            macos_files.get("MacOS/hook-shim").and_then(|v| v.as_str()),
            Some("../target/release/hook-shim")
        );
        assert_eq!(
            macos_files
                .get("MacOS/klingkrunk-mcp")
                .and_then(|v| v.as_str()),
            Some("../target/release/klingkrunk-mcp")
        );

        let mcp_cargo = std::fs::read_to_string(root_dir.join("crates/mcp-server/Cargo.toml"))
            .expect("crates/mcp-server/Cargo.toml must exist");
        assert!(
            mcp_cargo.contains("name = \"klingkrunk-mcp\""),
            "crates/mcp-server/Cargo.toml must define the klingkrunk-mcp binary"
        );
    }
}
