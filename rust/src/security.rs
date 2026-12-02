//! Session CSRF tokens and the request guard that checks them.
//!
//! The retained PHP application stores a 64-character lowercase hex token in
//! the session and requires it in `X-CSRF-Token` on every state-changing
//! request. The same shape and failure response are used here.

use axum::http::StatusCode;
use laravel::http::{Method, Middleware, Next, Request, Response};
use laravel::prelude::*;

pub const CSRF_SESSION_KEY: &str = "csrf_token";

/// Rejects state-changing requests without the session's CSRF token, sending
/// the retained PHP 403 body.
pub struct VerifyCsrfToken;

impl Middleware for VerifyCsrfToken {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        if matches!(
            request.method(),
            &Method::GET | &Method::HEAD | &Method::OPTIONS
        ) {
            return Ok(next.run(request).await);
        }

        let expected = match request.session() {
            Ok(session) => csrf_token(session),
            // Without a started session there is nothing to compare against;
            // refuse rather than fall through on two empty strings.
            Err(_) => return Ok(mismatch()),
        };
        let provided = request.header("x-csrf-token").unwrap_or_default();
        if expected.is_empty() || !constant_time_eq(expected.as_bytes(), provided.as_bytes()) {
            return Ok(mismatch());
        }

        Ok(next.run(request).await)
    }
}

fn mismatch() -> Response {
    Response::new(crate::menu::api_response(
        StatusCode::FORBIDDEN,
        serde_json::json!({ "error": "Token CSRF tidak valid." }),
    ))
}

/// The session cookie name, matching the retained PHP app.
pub const SESSION_COOKIE: &str = "asteria_session";

/// Reissues a fresh session id when the request carries a cookie whose session
/// no longer exists. The payload test is a proxy for store existence: the app
/// stores only `csrf_token`, `admin_id`, `last_seen` and the framework's
/// `_token`/`_previous.url`, and `last_seen` always accompanies `admin_id`.
/// Adding a session key outside that set would cause benign id churn here., the way PHP's `session.use_strict_mode` refuses ids the
/// server did not issue. An expired row is deleted by the store, so this is the
/// path that actually rotates an idle session.
pub struct StrictSession;

impl Middleware for StrictSession {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        if request.cookie(SESSION_COOKIE).is_some()
            && let Ok(session) = request.session()
            && !session.exists("csrf_token")
            && !session.exists("admin_id")
        {
            // The incoming id had no stored payload: it expired or was planted.
            // Application sessions always carry our CSRF token or an admin id.
            let _ = session.regenerate();
        }
        Ok(next.run(request).await)
    }
}

/// Compare two byte strings without an early exit on the first difference.
pub fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0u8;
    for (a, b) in left.iter().zip(right) {
        difference |= a ^ b;
    }
    difference == 0
}

/// Return the session's CSRF token, creating one on first use.
pub fn csrf_token(session: &Session) -> String {
    if let Some(token) = session
        .get::<String>(CSRF_SESSION_KEY)
        .filter(|token| is_csrf_token(token))
    {
        return token;
    }

    let token = random_hex(32);
    session.put(CSRF_SESSION_KEY, &token);
    token
}

/// Whether a value has the exact shape of a session CSRF token.
pub fn is_csrf_token(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

/// `N` random bytes as lowercase hex.
pub fn random_hex(bytes: usize) -> String {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer).expect("operating-system randomness");
    let mut out = String::with_capacity(bytes * 2);
    for byte in buffer {
        out.push(char::from_digit(u32::from(byte >> 4), 16).expect("nibble"));
        out.push(char::from_digit(u32::from(byte & 0x0f), 16).expect("nibble"));
    }
    out
}
