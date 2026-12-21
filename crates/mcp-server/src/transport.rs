use crate::protocol::JsonRpcResponse;
use klingkrunk_core::local_ipc::{FrameLimitError, MAX_IPC_FRAME_BYTES, encode_framed_message};
use std::fmt;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Maximum newline-delimited JSON-RPC frame size accepted over stdio (1 MiB).
pub const MAX_STDIO_FRAME_BYTES: usize = MAX_IPC_FRAME_BYTES;

/// Errors raised while reading or writing MCP stdio frames.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StdioTransportError {
    FrameTooLarge {
        actual_bytes: usize,
        max_bytes: usize,
    },
    EmbeddedNewline,
    Io(String),
}

impl fmt::Display for StdioTransportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::FrameTooLarge {
                actual_bytes,
                max_bytes,
            } => write!(
                f,
                "MCP stdio message ({actual_bytes} bytes) exceeds maximum limit ({max_bytes} bytes)"
            ),
            Self::EmbeddedNewline => {
                f.write_str("MCP stdio message contains unexpected embedded newline")
            }
            Self::Io(msg) => write!(f, "MCP stdio I/O error: {msg}"),
        }
    }
}

impl std::error::Error for StdioTransportError {}

/// Reads the next non-empty newline-delimited JSON-RPC frame from `reader`.
///
/// Returns `Ok(None)` on clean EOF and skips blank whitespace-only lines. When a
/// line exceeds `max_bytes`, drains the remainder of that line so subsequent
/// messages remain frame-aligned before returning `Err(StdioTransportError::FrameTooLarge)`.
pub async fn read_stdio_frame<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> Result<Option<Vec<u8>>, StdioTransportError> {
    let cap = max_bytes.saturating_add(1) as u64;
    loop {
        let mut frame = Vec::new();
        let bytes_read = reader
            .take(cap)
            .read_until(b'\n', &mut frame)
            .await
            .map_err(|e| StdioTransportError::Io(e.to_string()))?;

        if bytes_read == 0 {
            return Ok(None);
        }

        if frame.len() > max_bytes {
            let ended_with_newline = frame.ends_with(b"\n");
            let actual_bytes = frame.len();
            frame.fill(0);
            if !ended_with_newline {
                drain_until_newline(reader).await?;
            }
            return Err(StdioTransportError::FrameTooLarge {
                actual_bytes,
                max_bytes,
            });
        }

        let mut body = frame.as_slice();
        if let Some(stripped) = body.strip_suffix(b"\n") {
            body = stripped.strip_suffix(b"\r").unwrap_or(stripped);
        }
        if body.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        if body.contains(&b'\n') || body.contains(&b'\r') {
            return Err(StdioTransportError::EmbeddedNewline);
        }
        return Ok(Some(body.to_vec()));
    }
}

async fn drain_until_newline<R: AsyncBufRead + Unpin>(
    reader: &mut R,
) -> Result<(), StdioTransportError> {
    loop {
        let buf = reader
            .fill_buf()
            .await
            .map_err(|e| StdioTransportError::Io(e.to_string()))?;
        if buf.is_empty() {
            return Ok(());
        }
        if let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            reader.consume(pos + 1);
            return Ok(());
        }
        let len = buf.len();
        reader.consume(len);
    }
}

/// Encodes and writes a single-line newline-delimited JSON-RPC response to `writer`.
pub async fn write_stdio_response<W: AsyncWrite + Unpin>(
    writer: &mut W,
    response: &JsonRpcResponse,
    max_bytes: usize,
) -> Result<(), StdioTransportError> {
    let encoded = encode_framed_message(response, max_bytes).map_err(|err| match err {
        FrameLimitError::TooLarge {
            actual_bytes,
            max_bytes,
        } => StdioTransportError::FrameTooLarge {
            actual_bytes,
            max_bytes,
        },
        other => StdioTransportError::Io(other.to_string()),
    })?;

    writer
        .write_all(&encoded)
        .await
        .map_err(|e| StdioTransportError::Io(e.to_string()))?;
    writer
        .flush()
        .await
        .map_err(|e| StdioTransportError::Io(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{RequestId, error_code};
    use serde_json::json;
    use tokio::io::BufReader;

    #[tokio::test]
    async fn skips_blank_lines_and_returns_none_at_eof() {
        let input = b"\n   \r\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n\n";
        let mut reader = BufReader::new(&input[..]);

        let frame = read_stdio_frame(&mut reader, 1024).await.unwrap().unwrap();
        assert_eq!(frame, br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#);

        assert_eq!(read_stdio_frame(&mut reader, 1024).await.unwrap(), None);
    }

    #[tokio::test]
    async fn rejects_oversized_frame_and_drains_line_for_next_request() {
        let oversized = format!(
            "{}\n{{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}}\n",
            "x".repeat(64)
        );
        let mut reader = BufReader::new(oversized.as_bytes());

        let err = read_stdio_frame(&mut reader, 32).await.unwrap_err();
        assert!(matches!(
            err,
            StdioTransportError::FrameTooLarge {
                actual_bytes: 33,
                max_bytes: 32
            }
        ));

        let next = read_stdio_frame(&mut reader, 128).await.unwrap().unwrap();
        assert_eq!(next, br#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#);
        assert_eq!(read_stdio_frame(&mut reader, 128).await.unwrap(), None);
    }

    #[tokio::test]
    async fn rejects_exact_max_plus_one_newline_frame_without_swallowing_next_line() {
        // 32 payload bytes + '\n' = 33 bytes = max_bytes + 1; the newline is already consumed.
        let boundary = format!(
            "{}\n{{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"ping\"}}\n",
            "x".repeat(32)
        );
        let mut reader = BufReader::new(boundary.as_bytes());

        let err = read_stdio_frame(&mut reader, 32).await.unwrap_err();
        assert!(matches!(
            err,
            StdioTransportError::FrameTooLarge {
                actual_bytes: 33,
                max_bytes: 32
            }
        ));

        let next = read_stdio_frame(&mut reader, 128).await.unwrap().unwrap();
        assert_eq!(next, br#"{"jsonrpc":"2.0","id":3,"method":"ping"}"#);
        assert_eq!(read_stdio_frame(&mut reader, 128).await.unwrap(), None);
    }

    #[tokio::test]
    async fn writes_single_line_newline_delimited_response() {
        let (mut client, server) = tokio::io::duplex(1024);
        let resp = JsonRpcResponse::ok(RequestId::Int(1), json!({"ok": true}));
        write_stdio_response(&mut client, &resp, MAX_STDIO_FRAME_BYTES)
            .await
            .unwrap();
        drop(client);

        let mut reader = BufReader::new(server);
        let frame = read_stdio_frame(&mut reader, MAX_STDIO_FRAME_BYTES)
            .await
            .unwrap()
            .unwrap();
        let decoded: JsonRpcResponse = serde_json::from_slice(&frame).unwrap();
        assert_eq!(decoded.id, Some(RequestId::Int(1)));
        assert_eq!(decoded.result, Some(json!({"ok": true})));

        let err_resp = JsonRpcResponse::error(None, error_code::INVALID_REQUEST, "bad");
        assert_eq!(err_resp.id, None);
    }
}
