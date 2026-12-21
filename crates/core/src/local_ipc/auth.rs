use super::IPC_PROTOCOL_VERSION;
use super::credentials::{PeerIdentity, SessionAuthenticator};
use super::limits::{
    AuthRateLimiter, FrameLimitError, MAX_AUTH_FRAME_BYTES, MAX_IPC_FRAME_BYTES,
    decode_framed_message, validate_frame_size,
};
use super::protocol::{
    AuthenticateResponse, IpcErrorCode, IpcRequest, IpcRequestPayload, IpcResponse, IpcResponseData,
};
use std::time::Instant;

/// Verified identity metadata attached to an authenticated local IPC connection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthenticatedPeer {
    pub peer: PeerIdentity,
    pub client_pid: Option<u32>,
    pub client_name: Option<String>,
    pub authenticated_at: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum AuthState {
    Unauthenticated,
    Authenticated(AuthenticatedPeer),
    Terminated,
}

/// Outcome of processing a framed request through [`ConnectionAuthSession`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthStepOutcome {
    /// First-message authentication succeeded; send `response` back to client.
    Authenticated { response: IpcResponse },
    /// Connection is authenticated and `request` is ready for host policy/dispatch.
    Command {
        peer: AuthenticatedPeer,
        request: IpcRequest,
    },
}

/// Per-connection authentication state machine requiring valid client authentication
/// on the first message before any command executes and failing closed on violations.
#[derive(Debug)]
pub struct ConnectionAuthSession {
    peer: PeerIdentity,
    rate_limit_key: String,
    state: AuthState,
}

impl ConnectionAuthSession {
    pub fn new(peer: PeerIdentity) -> Self {
        Self {
            rate_limit_key: format!("uid:{}", peer.uid),
            peer,
            state: AuthState::Unauthenticated,
        }
    }

    pub fn peer(&self) -> PeerIdentity {
        self.peer
    }

    pub fn is_authenticated(&self) -> bool {
        matches!(self.state, AuthState::Authenticated(_))
    }

    pub fn is_terminated(&self) -> bool {
        matches!(self.state, AuthState::Terminated)
    }

    pub fn authenticated_peer(&self) -> Option<&AuthenticatedPeer> {
        match &self.state {
            AuthState::Authenticated(peer) => Some(peer),
            AuthState::Unauthenticated | AuthState::Terminated => None,
        }
    }

    /// Maximum allowed frame size for the current connection state.
    pub fn max_frame_bytes(&self) -> usize {
        if self.is_authenticated() {
            MAX_IPC_FRAME_BYTES
        } else {
            MAX_AUTH_FRAME_BYTES
        }
    }

    /// Processes a single incoming frame against the connection auth state machine.
    ///
    /// Returns `Ok(AuthStepOutcome)` on valid handshake or authorized command, or
    /// `Err(Box<IpcResponse>)` when the request must be rejected. Any unauthenticated
    /// failure transitions the session into `Terminated` (fail closed).
    pub fn process_frame(
        &mut self,
        raw_frame: &[u8],
        authenticator: &SessionAuthenticator,
        rate_limiter: &mut AuthRateLimiter,
        now: Instant,
    ) -> Result<AuthStepOutcome, Box<IpcResponse>> {
        match &self.state {
            AuthState::Terminated => Err(Box::new(IpcResponse::unauthorized(None))),
            AuthState::Unauthenticated => {
                self.handle_unauthenticated_frame(raw_frame, authenticator, rate_limiter, now)
            }
            AuthState::Authenticated(auth_peer) => {
                let auth_peer = auth_peer.clone();
                Self::handle_authenticated_frame(raw_frame, auth_peer)
            }
        }
    }

    fn handle_unauthenticated_frame(
        &mut self,
        raw_frame: &[u8],
        authenticator: &SessionAuthenticator,
        rate_limiter: &mut AuthRateLimiter,
        now: Instant,
    ) -> Result<AuthStepOutcome, Box<IpcResponse>> {
        if let Err(FrameLimitError::TooLarge {
            actual_bytes,
            max_bytes,
        }) = validate_frame_size(raw_frame.len(), MAX_AUTH_FRAME_BYTES)
        {
            self.state = AuthState::Terminated;
            return Err(Box::new(IpcResponse::err(
                None,
                IpcErrorCode::FrameTooLarge,
                format!("Frame size ({actual_bytes} bytes) exceeds limit ({max_bytes} bytes)"),
            )));
        }

        if rate_limiter
            .check_allowed(&self.rate_limit_key, now)
            .is_err()
        {
            self.state = AuthState::Terminated;
            return Err(Box::new(IpcResponse::err(
                None,
                IpcErrorCode::RateLimited,
                "Too many authentication attempts; try again later",
            )));
        }

        let req: IpcRequest = match decode_framed_message(raw_frame, MAX_AUTH_FRAME_BYTES) {
            Ok(req) => req,
            Err(_) => {
                // Fail closed with opaque error without leaking token/parse failure specifics.
                self.state = AuthState::Terminated;
                rate_limiter.record_failure(&self.rate_limit_key, now);
                return Err(Box::new(IpcResponse::unauthorized(None)));
            }
        };

        let request_id = req.request_id.clone();
        if let Err(err) = req.validate_version() {
            self.state = AuthState::Terminated;
            return Err(Box::new(IpcResponse::err(
                request_id,
                err.code,
                err.message,
            )));
        }

        let IpcRequestPayload::Authenticate(auth_req) = req.payload else {
            // First message must be `authenticate` before any command executes.
            self.state = AuthState::Terminated;
            rate_limiter.record_failure(&self.rate_limit_key, now);
            return Err(Box::new(IpcResponse::unauthorized(request_id)));
        };

        if authenticator.verify(&auth_req.token, &self.peer).is_err() {
            self.state = AuthState::Terminated;
            rate_limiter.record_failure(&self.rate_limit_key, now);
            return Err(Box::new(IpcResponse::unauthorized(request_id)));
        }

        rate_limiter.record_success(&self.rate_limit_key);
        let auth_peer = AuthenticatedPeer {
            peer: self.peer,
            client_pid: auth_req.client_pid,
            client_name: auth_req.client_name,
            authenticated_at: now,
        };
        self.state = AuthState::Authenticated(auth_peer);

        let response = IpcResponse::ok(
            request_id,
            IpcResponseData::Authenticate(AuthenticateResponse {
                protocol_version: IPC_PROTOCOL_VERSION,
                host_pid: std::process::id(),
            }),
        );
        Ok(AuthStepOutcome::Authenticated { response })
    }

    fn handle_authenticated_frame(
        raw_frame: &[u8],
        auth_peer: AuthenticatedPeer,
    ) -> Result<AuthStepOutcome, Box<IpcResponse>> {
        let req: IpcRequest = match decode_framed_message(raw_frame, MAX_IPC_FRAME_BYTES) {
            Ok(req) => req,
            Err(FrameLimitError::TooLarge {
                actual_bytes,
                max_bytes,
            }) => {
                return Err(Box::new(IpcResponse::err(
                    None,
                    IpcErrorCode::FrameTooLarge,
                    format!("Frame size ({actual_bytes} bytes) exceeds limit ({max_bytes} bytes)"),
                )));
            }
            Err(err) => {
                return Err(Box::new(IpcResponse::err(
                    None,
                    IpcErrorCode::InvalidFrame,
                    err.to_string(),
                )));
            }
        };

        let request_id = req.request_id.clone();
        if let Err(err) = req.validate_version() {
            return Err(Box::new(IpcResponse::err(
                request_id,
                err.code,
                err.message,
            )));
        }

        if req.payload.is_authenticate() {
            return Err(Box::new(IpcResponse::err(
                request_id,
                IpcErrorCode::InvalidInput,
                "IPC connection is already authenticated",
            )));
        }

        Ok(AuthStepOutcome::Command {
            peer: auth_peer,
            request: req,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_ipc::credentials::{OPAQUE_AUTH_ERROR_MESSAGE, SessionToken};
    use crate::local_ipc::limits::{AuthRateLimitConfig, encode_framed_message};
    use crate::local_ipc::protocol::{AuthenticateRequest, IpcResult, ListProjectsRequest};
    use std::time::Duration;

    #[test]
    fn requires_authentication_on_first_message_before_any_command() {
        let auth = SessionAuthenticator::new(501).unwrap();
        let mut limiter = AuthRateLimiter::default();
        let mut session = ConnectionAuthSession::new(PeerIdentity {
            uid: 501,
            pid: Some(1001),
        });

        let command_first = IpcRequest::new(
            Some("cmd-1".to_string()),
            IpcRequestPayload::ListProjects(ListProjectsRequest {}),
        );
        let frame = encode_framed_message(&command_first, MAX_AUTH_FRAME_BYTES).unwrap();
        let err_resp = session
            .process_frame(&frame, &auth, &mut limiter, Instant::now())
            .unwrap_err();

        assert!(session.is_terminated());
        assert!(!session.is_authenticated());
        match err_resp.result {
            IpcResult::Error { error } => {
                assert_eq!(error.code, IpcErrorCode::Unauthorized);
                assert_eq!(error.message, OPAQUE_AUTH_ERROR_MESSAGE);
            }
            IpcResult::Ok { .. } => panic!("expected unauthorized error"),
        }

        // Subsequent authenticate after termination still fails closed.
        let valid_auth = IpcRequest::new(
            Some("auth-late".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: auth.active_token().clone(),
                client_pid: Some(1001),
                client_name: None,
            }),
        );
        let auth_frame = encode_framed_message(&valid_auth, MAX_AUTH_FRAME_BYTES).unwrap();
        assert!(
            session
                .process_frame(&auth_frame, &auth, &mut limiter, Instant::now())
                .is_err()
        );
    }

    #[test]
    fn authenticates_first_message_then_dispatches_commands() {
        let auth = SessionAuthenticator::new(501).unwrap();
        let mut limiter = AuthRateLimiter::default();
        let mut session = ConnectionAuthSession::new(PeerIdentity {
            uid: 501,
            pid: Some(1001),
        });
        let now = Instant::now();

        let auth_req = IpcRequest::new(
            Some("auth-1".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: auth.active_token().clone(),
                client_pid: Some(1001),
                client_name: Some("mcp-server".to_string()),
            }),
        );
        let auth_frame = encode_framed_message(&auth_req, MAX_AUTH_FRAME_BYTES).unwrap();
        let outcome = session
            .process_frame(&auth_frame, &auth, &mut limiter, now)
            .unwrap();
        assert!(matches!(outcome, AuthStepOutcome::Authenticated { .. }));
        assert!(session.is_authenticated());
        assert_eq!(session.max_frame_bytes(), MAX_IPC_FRAME_BYTES);

        // Now commands succeed.
        let list_req = IpcRequest::new(
            Some("cmd-2".to_string()),
            IpcRequestPayload::ListProjects(ListProjectsRequest {}),
        );
        let cmd_frame = encode_framed_message(&list_req, MAX_IPC_FRAME_BYTES).unwrap();
        let cmd_outcome = session
            .process_frame(&cmd_frame, &auth, &mut limiter, now)
            .unwrap();
        match cmd_outcome {
            AuthStepOutcome::Command { peer, request } => {
                assert_eq!(peer.peer.uid, 501);
                assert_eq!(peer.client_name.as_deref(), Some("mcp-server"));
                assert_eq!(request, list_req);
            }
            AuthStepOutcome::Authenticated { .. } => panic!("expected command outcome"),
        }

        // Duplicate authenticate on already-authenticated connection is rejected.
        let dup_err = session
            .process_frame(&auth_frame, &auth, &mut limiter, now)
            .unwrap_err();
        assert!(matches!(
            dup_err.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::InvalidInput,
                    ..
                }
            }
        ));
    }

    #[test]
    fn enforces_rate_limits_cross_user_rejection_and_auth_frame_cap() {
        let auth = SessionAuthenticator::new(501).unwrap();
        let mut limiter = AuthRateLimiter::new(AuthRateLimitConfig {
            max_attempts: 2,
            window: Duration::from_secs(60),
            lockout_duration: Duration::from_secs(60),
            max_tracked_keys: 16,
        });
        let now = Instant::now();

        // Cross-user attempt with valid token still fails with opaque Unauthorized.
        let mut cross_session = ConnectionAuthSession::new(PeerIdentity {
            uid: 502,
            pid: Some(2000),
        });
        let valid_token_req = IpcRequest::new(
            Some("c-1".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: auth.active_token().clone(),
                client_pid: None,
                client_name: None,
            }),
        );
        let frame = encode_framed_message(&valid_token_req, MAX_AUTH_FRAME_BYTES).unwrap();
        let err1 = cross_session
            .process_frame(&frame, &auth, &mut limiter, now)
            .unwrap_err();
        assert!(cross_session.is_terminated());
        match err1.result {
            IpcResult::Error { error } => {
                assert_eq!(error.code, IpcErrorCode::Unauthorized);
                assert_eq!(error.message, OPAQUE_AUTH_ERROR_MESSAGE);
            }
            IpcResult::Ok { .. } => panic!("expected error"),
        }

        // Wrong token attempt triggers lockout after max_attempts=2.
        let wrong_req = IpcRequest::new(
            Some("w-1".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: SessionToken::generate().unwrap(),
                client_pid: None,
                client_name: None,
            }),
        );
        let wrong_frame = encode_framed_message(&wrong_req, MAX_AUTH_FRAME_BYTES).unwrap();
        let mut s2 = ConnectionAuthSession::new(PeerIdentity {
            uid: 501,
            pid: Some(2001),
        });
        let _ = s2.process_frame(&wrong_frame, &auth, &mut limiter, now);

        let mut s3 = ConnectionAuthSession::new(PeerIdentity {
            uid: 501,
            pid: Some(2002),
        });
        let _ = s3.process_frame(&wrong_frame, &auth, &mut limiter, now);

        // 3rd attempt (even with valid token!) is rate-limited.
        let mut s4 = ConnectionAuthSession::new(PeerIdentity {
            uid: 501,
            pid: Some(2003),
        });
        let valid_frame = encode_framed_message(&valid_token_req, MAX_AUTH_FRAME_BYTES).unwrap();
        let rate_err = s4
            .process_frame(&valid_frame, &auth, &mut limiter, now)
            .unwrap_err();
        assert!(matches!(
            rate_err.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::RateLimited,
                    ..
                }
            }
        ));

        // Malformed/static-token attempts while locked out also return RateLimited.
        let mut s4_malformed = ConnectionAuthSession::new(PeerIdentity {
            uid: 501,
            pid: Some(2005),
        });
        let malformed_err = s4_malformed
            .process_frame(
                br#"{"version":1,"payload":{"method":"authenticate","params":{"token":"static-bad"}}}"#,
                &auth,
                &mut limiter,
                now,
            )
            .unwrap_err();
        assert!(s4_malformed.is_terminated());
        assert!(matches!(
            malformed_err.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::RateLimited,
                    ..
                }
            }
        ));

        // Oversized auth frame fails closed with FrameTooLarge.
        let mut s5 = ConnectionAuthSession::new(PeerIdentity {
            uid: 501,
            pid: Some(2004),
        });
        let huge = vec![b' '; MAX_AUTH_FRAME_BYTES + 10];
        let size_err = s5
            .process_frame(&huge, &auth, &mut limiter, now)
            .unwrap_err();
        assert!(s5.is_terminated());
        assert!(matches!(
            size_err.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::FrameTooLarge,
                    ..
                }
            }
        ));
    }
}
