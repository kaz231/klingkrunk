use crate::os::{OsAdapters, TrayAdapter, TrayIconSpec};
use std::sync::Arc;
use tauri::{
    AppHandle, Manager,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};

const MENU_OPEN_APP_ID: &str = "tray_open_app";
const MENU_QUIT_ID: &str = "tray_quit";

pub fn init(app: &AppHandle, adapter: &dyn TrayAdapter) -> tauri::Result<()> {
    init_with_spec(app, adapter.tray_icon_spec())
}

fn init_with_spec(app: &AppHandle, spec: Option<TrayIconSpec>) -> tauri::Result<()> {
    let Some(spec) = spec else {
        return Ok(());
    };

    let open_item = MenuItem::with_id(app, MENU_OPEN_APP_ID, "Open App", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT_ID, "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &separator, &quit_item])?;

    let icon = Image::from_bytes(spec.icon_png_bytes)?;

    TrayIconBuilder::with_id(spec.id)
        .icon(icon)
        .icon_as_template(spec.icon_as_template)
        .tooltip(spec.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(spec.show_menu_on_left_click)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN_APP_ID => {
                if let Some(os) = app.try_state::<Arc<OsAdapters>>() {
                    crate::notifications::focus_main_window(app, os.window_focus.as_ref());
                }
            }
            MENU_QUIT_ID => {
                crate::tauri_adapters::shutdown_app_resources(app);
                crate::window_state::flush(app);
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}
