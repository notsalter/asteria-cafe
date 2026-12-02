//! Login throttling shared by the admin login handler.
//!
//! Mirrors `public/api/auth.php`: attempts are counted per hashed client
//! address inside a 900-second window, and the sixth attempt in a window is
//! refused until the window ages out.

/// Seconds a throttle window stays open, matching the retained PHP.
pub const WINDOW_SECONDS: u64 = 900;
/// Failed attempts allowed inside one window, matching the retained PHP.
pub const MAX_ATTEMPTS: u32 = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LoginWindow {
    pub attempts: u32,
    pub age_seconds: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoginDecision {
    /// The attempt may proceed; a stale window was reset.
    Allow { reset: bool },
    /// The window is full; the caller responds 429 with this `Retry-After`.
    Blocked { retry_after: u64 },
}

/// Decide whether a login attempt may proceed.
pub fn evaluate(window: Option<LoginWindow>) -> LoginDecision {
    match window {
        Some(window) if window.age_seconds >= WINDOW_SECONDS => {
            LoginDecision::Allow { reset: true }
        }
        Some(window) if window.attempts >= MAX_ATTEMPTS => LoginDecision::Blocked {
            retry_after: WINDOW_SECONDS.saturating_sub(window.age_seconds).max(1),
        },
        _ => LoginDecision::Allow { reset: false },
    }
}

/// Number of attempts to persist after a failed credential check.
pub fn next_attempts(window: Option<LoginWindow>) -> u32 {
    match window {
        Some(window) if window.age_seconds >= WINDOW_SECONDS => 1,
        Some(window) => window.attempts.saturating_add(1),
        None => 1,
    }
}
