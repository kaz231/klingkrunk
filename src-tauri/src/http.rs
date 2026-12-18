#[derive(Clone)]
pub struct HttpClientState {
    pub api: reqwest::Client,
    pub download: reqwest::Client,
}

impl HttpClientState {
    pub fn new() -> Result<Self, String> {
        let api = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build API HTTP client: {e}"))?;
        let download = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(30))
            .read_timeout(std::time::Duration::from_secs(60))
            .user_agent("KlingKrunk/0.1.0")
            .build()
            .map_err(|e| format!("Failed to build download HTTP client: {e}"))?;
        Ok(Self { api, download })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_client_state_new_succeeds_and_is_cloneable() {
        let state = HttpClientState::new().expect("HttpClientState::new should succeed");
        let cloned = state.clone();
        let _ = (&state.api, &state.download, &cloned.api, &cloned.download);
    }
}
