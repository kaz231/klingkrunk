use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::settings;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, Window, WindowEvent,
};

pub const MAIN_WINDOW_STATE_KEY: &str = "main_window_state";
const SAVE_DEBOUNCE_MS: u64 = 300;
const MIN_VISIBLE_OVERLAP_PX: i64 = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub struct WindowStateTracker {
    latest: Mutex<Option<WindowState>>,
    generation: AtomicU64,
}

impl WindowStateTracker {
    pub fn new(initial: Option<WindowState>) -> Self {
        Self {
            latest: Mutex::new(initial),
            generation: AtomicU64::new(0),
        }
    }

    fn current(&self) -> Option<WindowState> {
        self.latest.lock().ok().and_then(|guard| *guard)
    }

    fn update_with<F>(&self, f: F) -> Option<WindowState>
    where
        F: FnOnce(Option<WindowState>) -> Option<WindowState>,
    {
        let mut guard = self.latest.lock().ok()?;
        let next = f(*guard)?;
        *guard = Some(next);
        Some(next)
    }
}

pub fn load_window_state(conn: &Connection) -> Option<WindowState> {
    let raw = settings::get_app_setting(conn, MAIN_WINDOW_STATE_KEY).ok()??;
    serde_json::from_str::<WindowState>(&raw)
        .ok()
        .filter(|s| s.width > 0 && s.height > 0)
}

pub fn save_window_state(conn: &Connection, state: &WindowState) -> Result<(), String> {
    if state.width == 0 || state.height == 0 {
        return Ok(());
    }
    let json = serde_json::to_string(state).map_err(|e| e.to_string())?;
    settings::set_app_setting(conn, MAIN_WINDOW_STATE_KEY, &json).map_err(|e| e.to_string())
}

pub fn is_rect_visible_on_monitors(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[MonitorRect],
) -> bool {
    if width == 0 || height == 0 {
        return false;
    }
    if monitors.is_empty() {
        return true;
    }

    let win_left = i64::from(x);
    let win_top = i64::from(y);
    let win_right = win_left + i64::from(width);
    let win_bottom = win_top + i64::from(height);
    let min_x_overlap = MIN_VISIBLE_OVERLAP_PX.min(i64::from(width));
    let min_y_overlap = MIN_VISIBLE_OVERLAP_PX.min(i64::from(height));

    monitors.iter().any(|m| {
        let mon_left = i64::from(m.x);
        let mon_top = i64::from(m.y);
        let mon_right = mon_left + i64::from(m.width);
        let mon_bottom = mon_top + i64::from(m.height);

        let overlap_x = win_right.min(mon_right) - win_left.max(mon_left);
        let overlap_y = win_bottom.min(mon_bottom) - win_top.max(mon_top);

        overlap_x >= min_x_overlap && overlap_y >= min_y_overlap
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowSnapshot {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
    pub minimized: bool,
    pub fullscreen: bool,
}

pub fn compute_next_state(
    previous: Option<WindowState>,
    snapshot: WindowSnapshot,
) -> Option<WindowState> {
    if snapshot.minimized || snapshot.fullscreen || snapshot.width == 0 || snapshot.height == 0 {
        return None;
    }

    if snapshot.maximized {
        // Preserve the last non-maximized position and size so unmaximizing restores them.
        let base = previous.unwrap_or(WindowState {
            x: snapshot.x,
            y: snapshot.y,
            width: snapshot.width,
            height: snapshot.height,
            maximized: true,
        });
        return Some(WindowState {
            maximized: true,
            ..base
        });
    }

    Some(WindowState {
        x: snapshot.x,
        y: snapshot.y,
        width: snapshot.width,
        height: snapshot.height,
        maximized: false,
    })
}

pub fn restore_main_window(app: &AppHandle, saved: Option<WindowState>) {
    let Some(state) = saved else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    if state.width > 0 && state.height > 0 {
        let _ = window.set_size(Size::Physical(PhysicalSize::new(state.width, state.height)));
    }

    let monitors: Vec<MonitorRect> = window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            MonitorRect {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
            }
        })
        .collect();

    if is_rect_visible_on_monitors(state.x, state.y, state.width, state.height, &monitors) {
        let _ = window.set_position(Position::Physical(PhysicalPosition::new(state.x, state.y)));
    }

    if state.maximized {
        let _ = window.maximize();
    }
}

fn capture_window_state(window: &Window, tracker: &WindowStateTracker) -> Option<WindowState> {
    let minimized = window.is_minimized().unwrap_or(false);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    let maximized = window.is_maximized().unwrap_or(false);
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;

    tracker.update_with(|prev| {
        compute_next_state(
            prev,
            WindowSnapshot {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                maximized,
                minimized,
                fullscreen,
            },
        )
    })
}

pub fn flush(app: &AppHandle) {
    let Some(tracker) = app.try_state::<WindowStateTracker>() else {
        return;
    };
    let Some(state) = tracker.current() else {
        return;
    };
    let Some(db_state) = app.try_state::<DbState>() else {
        return;
    };
    if let Ok(conn) = db_state.lock("window_state::flush") {
        let _ = save_window_state(&conn, &state);
    }
}

fn schedule_debounced_save(app: &AppHandle, tracker: &WindowStateTracker) {
    let generation = tracker.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(SAVE_DEBOUNCE_MS)).await;
        let Some(tracker) = app_handle.try_state::<WindowStateTracker>() else {
            return;
        };
        if tracker.generation.load(Ordering::SeqCst) != generation {
            return;
        }
        flush(&app_handle);
    });
}

pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }

    let app = window.app_handle();
    let Some(tracker) = app.try_state::<WindowStateTracker>() else {
        return;
    };

    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if capture_window_state(window, &tracker).is_some() {
                schedule_debounced_save(app, &tracker);
            }
        }
        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
            let _ = capture_window_state(window, &tracker);
            flush(app);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::db;

    #[test]
    fn test_save_and_load_window_state_roundtrip() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();

        assert_eq!(load_window_state(&conn), None);

        let state = WindowState {
            x: 120,
            y: 80,
            width: 1440,
            height: 900,
            maximized: false,
        };
        save_window_state(&conn, &state).unwrap();
        assert_eq!(load_window_state(&conn), Some(state));

        let maximized_state = WindowState {
            maximized: true,
            ..state
        };
        save_window_state(&conn, &maximized_state).unwrap();
        assert_eq!(load_window_state(&conn), Some(maximized_state));
    }

    #[test]
    fn test_load_window_state_rejects_invalid_or_zero_size() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();

        settings::set_app_setting(&conn, MAIN_WINDOW_STATE_KEY, "not-json").unwrap();
        assert_eq!(load_window_state(&conn), None);

        settings::set_app_setting(
            &conn,
            MAIN_WINDOW_STATE_KEY,
            r#"{"x":0,"y":0,"width":0,"height":600,"maximized":false}"#,
        )
        .unwrap();
        assert_eq!(load_window_state(&conn), None);
    }

    #[test]
    fn test_is_rect_visible_on_monitors() {
        let monitors = vec![
            MonitorRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
            },
            MonitorRect {
                x: 1920,
                y: 0,
                width: 1920,
                height: 1080,
            },
        ];

        assert!(is_rect_visible_on_monitors(100, 100, 800, 600, &monitors));
        assert!(is_rect_visible_on_monitors(1800, 100, 800, 600, &monitors));
        assert!(!is_rect_visible_on_monitors(4000, 100, 800, 600, &monitors));
        assert!(!is_rect_visible_on_monitors(-900, 100, 800, 600, &monitors));
        assert!(!is_rect_visible_on_monitors(100, 100, 0, 600, &monitors));
        assert!(is_rect_visible_on_monitors(4000, 100, 800, 600, &[]));
    }

    #[test]
    fn test_compute_next_state_preserves_normal_bounds_when_maximized() {
        let normal = compute_next_state(
            None,
            WindowSnapshot {
                x: 100,
                y: 120,
                width: 1200,
                height: 800,
                maximized: false,
                minimized: false,
                fullscreen: false,
            },
        )
        .unwrap();
        assert_eq!(
            normal,
            WindowState {
                x: 100,
                y: 120,
                width: 1200,
                height: 800,
                maximized: false,
            }
        );

        let maximized = compute_next_state(
            Some(normal),
            WindowSnapshot {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                maximized: true,
                minimized: false,
                fullscreen: false,
            },
        )
        .unwrap();
        assert_eq!(
            maximized,
            WindowState {
                x: 100,
                y: 120,
                width: 1200,
                height: 800,
                maximized: true,
            }
        );

        assert_eq!(
            compute_next_state(
                Some(normal),
                WindowSnapshot {
                    x: 0,
                    y: 0,
                    width: 800,
                    height: 600,
                    maximized: false,
                    minimized: true,
                    fullscreen: false,
                },
            ),
            None
        );
        assert_eq!(
            compute_next_state(
                Some(normal),
                WindowSnapshot {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1080,
                    maximized: false,
                    minimized: false,
                    fullscreen: true,
                },
            ),
            None
        );
    }
}
