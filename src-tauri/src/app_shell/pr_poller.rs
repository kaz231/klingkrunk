use crate::{DbState, db, pr_poller};
use tauri::State;

/// Returns cached and live-hydrated status records for all tracked pull requests.
#[tauri::command]
pub fn get_tracked_pr_statuses(
    state: State<'_, DbState>,
    poller: State<'_, pr_poller::PrPollerState>,
) -> Result<Vec<pr_poller::PrUpdatedPayload>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_tracked_pr_statuses");
    let records = {
        let conn = state.lock("get_tracked_pr_statuses")?;
        db::list_pr_statuses(&conn).map_err(|e| e.to_string())?
    };
    Ok(pr_poller::hydrate_tracked_pr_statuses(&records, &poller))
}

/// Requests an immediate background refresh cycle from the PR poller.
#[tauri::command]
pub fn refresh_tracked_prs(poller: State<'_, pr_poller::PrPollerState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("refresh_tracked_prs");
    poller.trigger_refresh();
    Ok(())
}

/// Returns the current PR poller status snapshot.
#[tauri::command]
pub fn get_pr_poll_status(
    poller: State<'_, pr_poller::PrPollerState>,
) -> pr_poller::PrPollStatusPayload {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_poll_status");
    poller.current_status()
}
