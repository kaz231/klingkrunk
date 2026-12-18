use crate::diagnostics;
use rusqlite::Connection;
use std::sync::Mutex;

pub struct DbState(pub Mutex<Connection>);

impl DbState {
    pub fn new(conn: Connection) -> Self {
        Self(Mutex::new(conn))
    }

    pub fn lock(&self, site: &'static str) -> Result<diagnostics::TimedDbGuard<'_>, String> {
        diagnostics::lock_db_mutex(&self.0, site)
    }

    pub fn lock_with_sink(
        &self,
        site: &'static str,
        sink: std::sync::Arc<dyn diagnostics::DiagnosticSink>,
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
    fn db_state_lock_and_lock_with_sink_access_connection() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite should open");
        let state = DbState::new(conn);

        {
            let guard = state
                .lock("db_state_test::lock")
                .expect("lock should succeed");
            let val: i64 = guard
                .query_row("SELECT 1", [], |row| row.get(0))
                .expect("query via lock guard should succeed");
            assert_eq!(val, 1);
        }

        let sink = std::sync::Arc::new(diagnostics::RecordingDiagnosticSink::new());
        let guard = state
            .lock_with_sink("db_state_test::lock_with_sink", sink)
            .expect("lock_with_sink should succeed");
        let val: i64 = guard
            .query_row("SELECT 2", [], |row| row.get(0))
            .expect("query via lock_with_sink guard should succeed");
        assert_eq!(val, 2);
    }
}
