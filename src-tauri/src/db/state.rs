use crate::diagnostics;
use rusqlite::Connection;
use std::sync::{Arc, Mutex};

/// Managed SQLite connection state with timed lock diagnostics.
pub struct DbState(pub Mutex<Connection>);

impl DbState {
    /// Wrap a SQLite connection in a `DbState` mutex.
    pub fn new(conn: Connection) -> Self {
        Self(Mutex::new(conn))
    }

    /// Acquire the database mutex while recording lock contention diagnostics.
    pub fn lock(&self, site: &'static str) -> Result<diagnostics::TimedDbGuard<'_>, String> {
        diagnostics::lock_db_mutex(&self.0, site)
    }

    /// Acquire the database mutex and report timings to the provided diagnostic sink.
    pub fn lock_with_sink(
        &self,
        site: &'static str,
        sink: Arc<dyn diagnostics::DiagnosticSink>,
    ) -> Result<diagnostics::TimedDbGuard<'_>, String> {
        diagnostics::lock_db_mutex_with(
            &self.0,
            site,
            diagnostics::DB_LOCK_WARN_THRESHOLD,
            diagnostics::DIAGNOSTICS_ENABLED,
            Some(sink),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn db_state_lock_and_lock_with_sink_execute_queries() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite should open");
        let state = DbState::new(conn);

        {
            let guard = state
                .lock("db::state::tests::lock")
                .expect("lock should succeed");
            let value: i64 = guard
                .query_row("SELECT 1", [], |row| row.get(0))
                .expect("query should succeed");
            assert_eq!(value, 1);
        }

        let sink = Arc::new(diagnostics::RecordingDiagnosticSink::new());
        {
            let guard = state
                .lock_with_sink(
                    "db::state::tests::lock_with_sink",
                    Arc::clone(&sink) as Arc<dyn diagnostics::DiagnosticSink>,
                )
                .expect("lock_with_sink should succeed");
            let value: i64 = guard
                .query_row("SELECT 2", [], |row| row.get(0))
                .expect("query should succeed");
            assert_eq!(value, 2);
        }
        assert!(sink.events().is_empty());
    }
}
