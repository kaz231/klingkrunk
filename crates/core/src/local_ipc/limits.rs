use serde::Serialize;
use serde::de::DeserializeOwned;
use std::collections::HashMap;
use std::fmt;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt};

/// Maximum wire frame size for authenticated local IPC messages (1 MiB).
pub const MAX_IPC_FRAME_BYTES: usize = 1024 * 1024;

/// Maximum wire frame size for the unauthenticated first-message handshake (4 KiB).
pub const MAX_AUTH_FRAME_BYTES: usize = 4 * 1024;

pub const DEFAULT_AUTH_MAX_ATTEMPTS: u32 = 5;
pub const DEFAULT_AUTH_WINDOW_SECS: u64 = 60;
pub const DEFAULT_AUTH_LOCKOUT_SECS: u64 = 60;
pub const DEFAULT_RATE_LIMIT_MAX_BUCKETS: usize = 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameLimitError {
    Empty,
    TooLarge {
        actual_bytes: usize,
        max_bytes: usize,
    },
    ContainsEmbeddedNewline,
    InvalidJson(String),
    Io(String),
}

impl fmt::Display for FrameLimitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => f.write_str("IPC frame is empty"),
            Self::TooLarge {
                actual_bytes,
                max_bytes,
            } => write!(
                f,
                "IPC frame size ({actual_bytes} bytes) exceeds limit ({max_bytes} bytes)"
            ),
            Self::ContainsEmbeddedNewline => {
                f.write_str("IPC frame contains unexpected embedded newline")
            }
            Self::InvalidJson(msg) => write!(f, "Malformed IPC frame JSON: {msg}"),
            Self::Io(msg) => write!(f, "IPC frame I/O error: {msg}"),
        }
    }
}

impl std::error::Error for FrameLimitError {}

/// Validates that a frame byte length is non-empty and within `max_bytes`.
pub fn validate_frame_size(len: usize, max_bytes: usize) -> Result<(), FrameLimitError> {
    if len == 0 {
        return Err(FrameLimitError::Empty);
    }
    if len > max_bytes {
        return Err(FrameLimitError::TooLarge {
            actual_bytes: len,
            max_bytes,
        });
    }
    Ok(())
}

/// Encodes a serializable message as a single newline-delimited JSON frame
/// while enforcing `max_bytes`.
pub fn encode_framed_message<T: Serialize>(
    value: &T,
    max_bytes: usize,
) -> Result<Vec<u8>, FrameLimitError> {
    let mut encoded =
        serde_json::to_vec(value).map_err(|e| FrameLimitError::InvalidJson(e.to_string()))?;
    encoded.push(b'\n');
    validate_frame_size(encoded.len(), max_bytes)?;
    Ok(encoded)
}

/// Decodes a single newline-delimited JSON frame while enforcing `max_bytes`
/// before parsing and rejecting embedded newlines.
pub fn decode_framed_message<T: DeserializeOwned>(
    raw: &[u8],
    max_bytes: usize,
) -> Result<T, FrameLimitError> {
    validate_frame_size(raw.len(), max_bytes)?;

    let mut body = raw;
    if let Some(stripped) = body.strip_suffix(b"\n") {
        body = stripped.strip_suffix(b"\r").unwrap_or(stripped);
    }

    if body.is_empty() {
        return Err(FrameLimitError::Empty);
    }
    if body.contains(&b'\n') || body.contains(&b'\r') {
        return Err(FrameLimitError::ContainsEmbeddedNewline);
    }

    serde_json::from_slice(body).map_err(|e| FrameLimitError::InvalidJson(e.to_string()))
}

/// Reads at most `max_bytes` bytes up to the first `\n` delimiter from `reader`
/// without allocating unbounded memory on unterminated frames.
pub async fn read_bounded_frame<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> Result<Vec<u8>, FrameLimitError> {
    let mut buf = Vec::new();
    let cap = max_bytes.saturating_add(1) as u64;
    let bytes_read = reader
        .take(cap)
        .read_until(b'\n', &mut buf)
        .await
        .map_err(|e| FrameLimitError::Io(e.to_string()))?;

    if bytes_read == 0 {
        return Err(FrameLimitError::Empty);
    }
    if buf.len() > max_bytes {
        let actual_bytes = buf.len();
        buf.fill(0);
        return Err(FrameLimitError::TooLarge {
            actual_bytes,
            max_bytes,
        });
    }
    Ok(buf)
}

/// Configuration for authentication attempt rate limiting.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AuthRateLimitConfig {
    pub max_attempts: u32,
    pub window: Duration,
    pub lockout_duration: Duration,
    pub max_tracked_keys: usize,
}

impl Default for AuthRateLimitConfig {
    fn default() -> Self {
        Self {
            max_attempts: DEFAULT_AUTH_MAX_ATTEMPTS,
            window: Duration::from_secs(DEFAULT_AUTH_WINDOW_SECS),
            lockout_duration: Duration::from_secs(DEFAULT_AUTH_LOCKOUT_SECS),
            max_tracked_keys: DEFAULT_RATE_LIMIT_MAX_BUCKETS,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct AuthAttemptBucket {
    window_started_at: Instant,
    failures: u32,
    locked_until: Option<Instant>,
    last_seen_at: Instant,
}

/// In-memory per-key authentication attempt rate limiter with sliding-window reset
/// and temporary lockout after repeated failures.
#[derive(Debug)]
pub struct AuthRateLimiter {
    config: AuthRateLimitConfig,
    buckets: HashMap<String, AuthAttemptBucket>,
}

impl AuthRateLimiter {
    pub fn new(config: AuthRateLimitConfig) -> Self {
        Self {
            config: AuthRateLimitConfig {
                max_attempts: config.max_attempts.max(1),
                window: config.window.max(Duration::from_millis(1)),
                lockout_duration: config.lockout_duration,
                max_tracked_keys: config.max_tracked_keys.max(1),
            },
            buckets: HashMap::new(),
        }
    }

    pub fn config(&self) -> AuthRateLimitConfig {
        self.config
    }

    /// Checks whether `key` is allowed to attempt authentication at `now`.
    /// Returns `Err(retry_after)` if currently locked out.
    pub fn check_allowed(&mut self, key: &str, now: Instant) -> Result<(), Duration> {
        let Some(bucket) = self.buckets.get_mut(key) else {
            return Ok(());
        };

        if let Some(locked_until) = bucket.locked_until {
            if now < locked_until {
                return Err(locked_until.saturating_duration_since(now));
            }
            // Lockout elapsed: reset window cleanly.
            bucket.locked_until = None;
            bucket.failures = 0;
            bucket.window_started_at = now;
        } else if now.saturating_duration_since(bucket.window_started_at) >= self.config.window {
            bucket.failures = 0;
            bucket.window_started_at = now;
        }

        bucket.last_seen_at = now;
        Ok(())
    }

    /// Records a failed authentication attempt for `key` at `now`.
    /// Returns `Some(lockout_duration)` if this failure triggered a lockout.
    pub fn record_failure(&mut self, key: &str, now: Instant) -> Option<Duration> {
        if !self.buckets.contains_key(key) && self.buckets.len() >= self.config.max_tracked_keys {
            self.evict_stale_or_oldest(now);
        }

        let bucket = self
            .buckets
            .entry(key.to_string())
            .or_insert(AuthAttemptBucket {
                window_started_at: now,
                failures: 0,
                locked_until: None,
                last_seen_at: now,
            });

        if now.saturating_duration_since(bucket.window_started_at) >= self.config.window
            && bucket.locked_until.is_none_or(|until| now >= until)
        {
            bucket.window_started_at = now;
            bucket.failures = 0;
            bucket.locked_until = None;
        }

        bucket.last_seen_at = now;
        bucket.failures = bucket.failures.saturating_add(1);

        if bucket.failures >= self.config.max_attempts {
            let until = now + self.config.lockout_duration;
            bucket.locked_until = Some(until);
            Some(self.config.lockout_duration)
        } else {
            None
        }
    }

    /// Clears failure history for `key` after a successful authentication.
    pub fn record_success(&mut self, key: &str) {
        self.buckets.remove(key);
    }

    fn evict_stale_or_oldest(&mut self, now: Instant) {
        let window = self.config.window;
        self.buckets.retain(|_, bucket| {
            let active_lock = bucket.locked_until.is_some_and(|until| now < until);
            let within_window = now.saturating_duration_since(bucket.window_started_at) < window;
            active_lock || within_window
        });

        if self.buckets.len() >= self.config.max_tracked_keys
            && let Some(oldest_key) = self
                .buckets
                .iter()
                .min_by_key(|(_, b)| b.last_seen_at)
                .map(|(k, _)| k.clone())
        {
            self.buckets.remove(&oldest_key);
        }
    }
}

impl Default for AuthRateLimiter {
    fn default() -> Self {
        Self::new(AuthRateLimitConfig::default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;
    use tokio::io::BufReader;

    #[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
    struct DummyMsg {
        text: String,
    }

    #[test]
    fn frame_codec_enforces_size_caps_and_rejects_embedded_newlines() {
        let small = DummyMsg {
            text: "hello".to_string(),
        };
        let encoded = encode_framed_message(&small, 128).unwrap();
        assert!(encoded.ends_with(b"\n"));
        let decoded: DummyMsg = decode_framed_message(&encoded, 128).unwrap();
        assert_eq!(decoded, small);

        // Reject oversized encode and decode.
        assert!(matches!(
            encode_framed_message(&small, 5),
            Err(FrameLimitError::TooLarge { .. })
        ));
        assert!(matches!(
            decode_framed_message::<DummyMsg>(&encoded, 5),
            Err(FrameLimitError::TooLarge { .. })
        ));

        // Reject empty and embedded newline frame smuggling.
        assert_eq!(
            decode_framed_message::<DummyMsg>(b"", 128),
            Err(FrameLimitError::Empty)
        );
        assert_eq!(
            decode_framed_message::<DummyMsg>(b"\n", 128),
            Err(FrameLimitError::Empty)
        );
        assert_eq!(
            decode_framed_message::<DummyMsg>(b"{\"text\":\"a\"}\n{\"text\":\"b\"}\n", 128),
            Err(FrameLimitError::ContainsEmbeddedNewline)
        );
    }

    #[test]
    fn bounded_async_frame_reader_caps_unterminated_stream() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let valid = b"{\"text\":\"ok\"}\n";
            let mut reader = BufReader::new(&valid[..]);
            let frame = read_bounded_frame(&mut reader, 64).await.unwrap();
            let decoded: DummyMsg = decode_framed_message(&frame, 64).unwrap();
            assert_eq!(decoded.text, "ok");

            let oversized_unterminated = [b'a'; 128];
            let mut bad_reader = BufReader::new(&oversized_unterminated[..]);
            let err = read_bounded_frame(&mut bad_reader, 32).await.unwrap_err();
            assert!(matches!(
                err,
                FrameLimitError::TooLarge {
                    actual_bytes: 33,
                    max_bytes: 32
                }
            ));
        });
    }

    #[test]
    fn auth_rate_limiter_locks_out_after_threshold_and_resets_after_cooldown() {
        let config = AuthRateLimitConfig {
            max_attempts: 3,
            window: Duration::from_secs(30),
            lockout_duration: Duration::from_secs(60),
            max_tracked_keys: 2,
        };
        let mut limiter = AuthRateLimiter::new(config);
        let t0 = Instant::now();

        assert!(limiter.check_allowed("uid:501", t0).is_ok());
        assert_eq!(limiter.record_failure("uid:501", t0), None);
        assert_eq!(
            limiter.record_failure("uid:501", t0 + Duration::from_secs(1)),
            None
        );
        assert_eq!(
            limiter.record_failure("uid:501", t0 + Duration::from_secs(2)),
            Some(Duration::from_secs(60))
        );

        let retry_after = limiter
            .check_allowed("uid:501", t0 + Duration::from_secs(10))
            .unwrap_err();
        assert_eq!(retry_after, Duration::from_secs(52));

        // After lockout expires, attempts are allowed again.
        assert!(
            limiter
                .check_allowed("uid:501", t0 + Duration::from_secs(63))
                .is_ok()
        );

        // Success clears failure history.
        assert_eq!(
            limiter.record_failure("uid:501", t0 + Duration::from_secs(64)),
            None
        );
        limiter.record_success("uid:501");
        assert_eq!(
            limiter.record_failure("uid:501", t0 + Duration::from_secs(65)),
            None
        );

        // Bounded bucket eviction keeps map within max_tracked_keys.
        limiter.record_failure("uid:1", t0 + Duration::from_secs(70));
        limiter.record_failure("uid:2", t0 + Duration::from_secs(71));
        limiter.record_failure("uid:3", t0 + Duration::from_secs(72));
        assert!(limiter.buckets.len() <= 2);
    }
}
