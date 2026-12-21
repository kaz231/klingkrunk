pub mod app;
pub mod diagnostics;
pub mod os;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    app::run();
}
