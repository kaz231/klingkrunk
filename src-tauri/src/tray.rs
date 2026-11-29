use tauri::{
    AppHandle,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};

const TRAY_ID: &str = "main-tray";
const MENU_OPEN_APP_ID: &str = "tray_open_app";
const MENU_QUIT_ID: &str = "tray_quit";

#[cfg(target_os = "macos")]
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, MENU_OPEN_APP_ID, "Open App", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT_ID, "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &separator, &quit_item])?;

    let icon = Image::from_bytes(include_bytes!("../../resources/logo_mac.png"))?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .icon_as_template(true)
        .tooltip("KlingKrunk")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN_APP_ID => crate::notifications::focus_main_window(app),
            MENU_QUIT_ID => {
                crate::tauri_adapters::shutdown_step_logs(app);
                crate::window_state::flush(app);
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn init(_app: &AppHandle) -> tauri::Result<()> {
    Ok(())
}
