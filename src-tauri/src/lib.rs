pub mod app;
pub mod backoff;
pub mod cli;
pub mod db;
pub mod diagnostics;
pub mod domains;
pub mod exit_envelope;
pub mod http;
pub mod os;
pub mod paths;
pub mod process_registry;
#[cfg(test)]
pub(crate) mod test_support;
pub mod text;
pub mod workflow_runner;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    app::run();
}
