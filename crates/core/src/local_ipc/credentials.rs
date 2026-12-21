use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use sha2::{Digest, Sha256};
use std::fmt;

/// Raw random byte length for ephemeral session tokens (256 bits).
pub const SESSION_TOKEN_BYTES: usize = 32;

/// Canonical unpadded URL-safe base64 length for a 32-byte session token.
pub const SESSION_TOKEN_ENCODED_LEN: usize = 43;

/// Minimum distinct byte values required across 32 decoded token bytes to reject
/// static, repeated, or degenerate placeholder secrets.
const MIN_DISTINCT_TOKEN_BYTES: usize = 12;

/// Uniform opaque wire error returned when authentication fails.
pub const OPAQUE_AUTH_ERROR_MESSAGE: &str = "Authentication failed";

/// Overwrites an owned `Vec<u8>` buffer with zeros before releasing it.
pub(crate) fn clear_bytes_secret(secret: &mut Vec<u8>) {
    for b in secret.iter_mut() {
        *b = 0;
    }
    std::hint::black_box(secret.as_slice());
    secret.clear();
}

/// Overwrites an owned `String` buffer with zeros before releasing it.
pub(crate) fn clear_string_secret(secret: &mut String) {
    let mut bytes = std::mem::take(secret).into_bytes();
    clear_bytes_secret(&mut bytes);
}

/// Overwrites a fixed-size stack byte array with zeros.
pub(crate) fn clear_array_secret<const N: usize>(secret: &mut [u8; N]) {
    for b in secret.iter_mut() {
        *b = 0;
    }
    std::hint::black_box(secret.as_slice());
}

/// Compares two byte slices in constant time without short-circuiting on length
/// or content differences by hashing both inputs with SHA-256 and folding XORs.
pub fn constant_time_eq(lhs: &[u8], rhs: &[u8]) -> bool {
    let lhs_digest = Sha256::digest(lhs);
    let rhs_digest = Sha256::digest(rhs);

    let mut diff: u8 = 0;
    for (a, b) in lhs_digest.iter().zip(rhs_digest.iter()) {
        diff |= a ^ b;
    }

    let len_diff = lhs.len() ^ rhs.len();
    let combined = std::hint::black_box(diff as usize | len_diff);
    combined == 0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CredentialError {
    EntropyUnavailable,
    InvalidFormat,
    DegenerateToken,
}

impl fmt::Display for CredentialError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EntropyUnavailable => f.write_str("OS cryptographic RNG unavailable"),
            Self::InvalidFormat => f.write_str("Session token format is invalid"),
            Self::DegenerateToken => f.write_str("Session token rejected as static or low-entropy"),
        }
    }
}

impl std::error::Error for CredentialError {}

/// Ephemeral, cryptographically random local IPC session token.
///
/// Redacts its value from `Debug` output and overwrites its heap buffer with
/// zeros on `Drop`. Equality uses [`constant_time_eq`].
#[derive(Clone)]
pub struct SessionToken(String);

impl SessionToken {
    /// Generates a fresh 256-bit unpredictable token from the OS CSPRNG.
    pub fn generate() -> Result<Self, CredentialError> {
        let mut raw = [0u8; SESSION_TOKEN_BYTES];
        let fill_res = getrandom::fill(&mut raw);
        if fill_res.is_err() {
            clear_array_secret(&mut raw);
            return Err(CredentialError::EntropyUnavailable);
        }

        if validate_decoded_entropy(&raw).is_err() {
            clear_array_secret(&mut raw);
            return Err(CredentialError::DegenerateToken);
        }

        let encoded = URL_SAFE_NO_PAD.encode(raw);
        clear_array_secret(&mut raw);
        Ok(Self(encoded))
    }

    /// Parses and validates an encoded session token, rejecting static,
    /// malformed, embedded, or low-entropy credentials.
    pub fn parse(raw: &str) -> Result<Self, CredentialError> {
        if raw.len() != SESSION_TOKEN_ENCODED_LEN || !raw.bytes().all(is_base64url_byte) {
            return Err(CredentialError::InvalidFormat);
        }

        let mut decoded = URL_SAFE_NO_PAD
            .decode(raw)
            .map_err(|_| CredentialError::InvalidFormat)?;
        let entropy_check = if decoded.len() == SESSION_TOKEN_BYTES {
            validate_decoded_entropy(&decoded)
        } else {
            Err(CredentialError::InvalidFormat)
        };
        clear_bytes_secret(&mut decoded);
        entropy_check?;

        // URL_SAFE_NO_PAD.decode rejects non-canonical trailing bits by default.
        Ok(Self(raw.to_string()))
    }

    /// Returns the raw token string for transport serialization or session storage.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl Drop for SessionToken {
    fn drop(&mut self) {
        clear_string_secret(&mut self.0);
    }
}

impl fmt::Debug for SessionToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SessionToken([REDACTED])")
    }
}

impl PartialEq for SessionToken {
    fn eq(&self, other: &Self) -> bool {
        constant_time_eq(self.0.as_bytes(), other.0.as_bytes())
    }
}

impl Eq for SessionToken {}

impl Serialize for SessionToken {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for SessionToken {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let mut raw = String::deserialize(deserializer)?;
        let parsed = Self::parse(&raw).map_err(serde::de::Error::custom);
        clear_string_secret(&mut raw);
        parsed
    }
}

fn is_base64url_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'-' || b == b'_'
}

fn validate_decoded_entropy(bytes: &[u8]) -> Result<(), CredentialError> {
    if bytes.len() != SESSION_TOKEN_BYTES {
        return Err(CredentialError::InvalidFormat);
    }

    // Reject uniform bytes (0x00.., 0xff.., etc.).
    if bytes.iter().all(|&b| b == bytes[0]) {
        return Err(CredentialError::DegenerateToken);
    }

    // Reject strictly sequential ascending/descending patterns.
    let ascending = bytes.windows(2).all(|w| w[1] == w[0].wrapping_add(1));
    let descending = bytes.windows(2).all(|w| w[1] == w[0].wrapping_sub(1));
    if ascending || descending {
        return Err(CredentialError::DegenerateToken);
    }

    // Reject short repeating periods (1, 2, 4, 8 bytes) common in hardcoded strings.
    for period in [1usize, 2, 4, 8] {
        if bytes
            .iter()
            .enumerate()
            .all(|(idx, &b)| b == bytes[idx % period])
        {
            return Err(CredentialError::DegenerateToken);
        }
    }

    let mut seen = [false; 256];
    let mut distinct = 0usize;
    for &b in bytes {
        let idx = b as usize;
        if !seen[idx] {
            seen[idx] = true;
            distinct += 1;
        }
    }
    if distinct < MIN_DISTINCT_TOKEN_BYTES {
        return Err(CredentialError::DegenerateToken);
    }

    Ok(())
}

/// Verified OS peer identity attached to an incoming local IPC connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PeerIdentity {
    pub uid: u32,
    pub pid: Option<u32>,
}

/// Internal reason an authentication check failed; never exposed verbatim over IPC.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthFailureReason {
    CrossUserPeer,
    TokenMismatch,
}

/// Fail-closed authentication error with an opaque public wire message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AuthError {
    reason: AuthFailureReason,
}

impl AuthError {
    pub(crate) fn new(reason: AuthFailureReason) -> Self {
        Self { reason }
    }

    /// Returns the opaque wire message safe to return to untrusted peers.
    pub fn public_message(&self) -> &'static str {
        OPAQUE_AUTH_ERROR_MESSAGE
    }

    /// Returns the internal classification for host-side diagnostics only.
    pub fn internal_reason(&self) -> AuthFailureReason {
        self.reason
    }
}

impl fmt::Display for AuthError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.public_message())
    }
}

impl std::error::Error for AuthError {}

/// Host-side session credential manager supporting per-instance generation and rotation.
#[derive(Debug)]
pub struct SessionAuthenticator {
    host_uid: u32,
    active_token: SessionToken,
    generation: u64,
}

impl SessionAuthenticator {
    /// Creates a new authenticator bound to `host_uid` with a fresh ephemeral token.
    pub fn new(host_uid: u32) -> Result<Self, CredentialError> {
        Ok(Self {
            host_uid,
            active_token: SessionToken::generate()?,
            generation: 1,
        })
    }

    /// Rotates the active session token, clearing the previous secret from memory.
    pub fn rotate(&mut self) -> Result<&SessionToken, CredentialError> {
        let next = SessionToken::generate()?;
        self.active_token = next;
        self.generation = self.generation.saturating_add(1);
        Ok(&self.active_token)
    }

    pub fn host_uid(&self) -> u32 {
        self.host_uid
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn active_token(&self) -> &SessionToken {
        &self.active_token
    }

    /// Verifies same-user peer isolation and compares the candidate token in constant time.
    pub fn verify(&self, candidate: &SessionToken, peer: &PeerIdentity) -> Result<(), AuthError> {
        if peer.uid != self.host_uid {
            return Err(AuthError::new(AuthFailureReason::CrossUserPeer));
        }
        if !constant_time_eq(
            candidate.expose().as_bytes(),
            self.active_token.expose().as_bytes(),
        ) {
            return Err(AuthError::new(AuthFailureReason::TokenMismatch));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn generated_tokens_are_unique_valid_and_redacted_in_debug() {
        let mut seen = HashSet::new();
        for _ in 0..32 {
            let token = SessionToken::generate().expect("CSPRNG token generation should succeed");
            assert_eq!(token.expose().len(), SESSION_TOKEN_ENCODED_LEN);
            assert!(SessionToken::parse(token.expose()).is_ok());
            assert_eq!(format!("{token:?}"), "SessionToken([REDACTED])");
            assert!(seen.insert(token.expose().to_string()));
        }
    }

    #[test]
    fn rejects_static_malformed_and_low_entropy_tokens() {
        assert_eq!(SessionToken::parse(""), Err(CredentialError::InvalidFormat));
        assert_eq!(
            SessionToken::parse("dev-token"),
            Err(CredentialError::InvalidFormat)
        );
        assert_eq!(
            SessionToken::parse("static-hardcoded-embedded-credential-value"),
            Err(CredentialError::InvalidFormat)
        );

        let all_a = "A".repeat(SESSION_TOKEN_ENCODED_LEN);
        assert_eq!(
            SessionToken::parse(&all_a),
            Err(CredentialError::DegenerateToken)
        );

        let repeated_4 = URL_SAFE_NO_PAD.encode(b"test".repeat(8));
        assert_eq!(
            SessionToken::parse(&repeated_4),
            Err(CredentialError::DegenerateToken)
        );

        let seq: Vec<u8> = (0u8..32).collect();
        let seq_encoded = URL_SAFE_NO_PAD.encode(seq);
        assert_eq!(
            SessionToken::parse(&seq_encoded),
            Err(CredentialError::DegenerateToken)
        );
    }

    #[test]
    fn constant_time_eq_handles_equal_different_and_unequal_lengths() {
        assert!(constant_time_eq(b"alpha-secret", b"alpha-secret"));
        assert!(!constant_time_eq(b"alpha-secret", b"alpha-secreT"));
        assert!(!constant_time_eq(b"alpha-secret", b"alpha"));
        assert!(!constant_time_eq(b"", b"non-empty"));
        assert!(constant_time_eq(b"", b""));
    }

    #[test]
    fn authenticator_rotates_and_rejects_cross_user_with_opaque_error() {
        let mut auth = SessionAuthenticator::new(501).unwrap();
        let initial_token = auth.active_token().clone();
        assert_eq!(auth.generation(), 1);

        let same_user = PeerIdentity {
            uid: 501,
            pid: Some(1234),
        };
        assert!(auth.verify(&initial_token, &same_user).is_ok());

        let other_user = PeerIdentity {
            uid: 502,
            pid: Some(1234),
        };
        let cross_err = auth.verify(&initial_token, &other_user).unwrap_err();
        assert_eq!(cross_err.public_message(), OPAQUE_AUTH_ERROR_MESSAGE);
        assert_eq!(cross_err.to_string(), OPAQUE_AUTH_ERROR_MESSAGE);
        assert_eq!(
            cross_err.internal_reason(),
            AuthFailureReason::CrossUserPeer
        );

        let wrong_token = SessionToken::generate().unwrap();
        let mismatch_err = auth.verify(&wrong_token, &same_user).unwrap_err();
        assert_eq!(mismatch_err.public_message(), OPAQUE_AUTH_ERROR_MESSAGE);
        assert_eq!(
            mismatch_err.internal_reason(),
            AuthFailureReason::TokenMismatch
        );

        // Ensure wire error messages are indistinguishable between failure modes.
        assert_eq!(cross_err.public_message(), mismatch_err.public_message());

        // Rotation invalidates the previous token immediately.
        auth.rotate().unwrap();
        assert_eq!(auth.generation(), 2);
        assert_ne!(auth.active_token(), &initial_token);
        assert!(auth.verify(&initial_token, &same_user).is_err());
        assert!(auth.verify(auth.active_token(), &same_user).is_ok());
    }

    #[test]
    fn clear_string_secret_overwrites_buffer_bytes() {
        let mut secret = "sensitive-session-token-material".to_string();
        clear_string_secret(&mut secret);
        assert!(secret.is_empty());
        assert_eq!(secret.capacity(), 0);
    }
}
