//! Session CSRF tokens and the request guard that checks them.
//!
//! The retained PHP application stores a 64-character lowercase hex token in
//! the session and requires it in `X-CSRF-Token` on every state-changing
//! request. The same shape and failure response are used here.

use laravel::prelude::*;

pub const CSRF_SESSION_KEY: &str = "csrf_token";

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
