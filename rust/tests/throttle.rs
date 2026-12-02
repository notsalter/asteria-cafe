use asteria_cafe_rust::throttle::{LoginDecision, LoginWindow, evaluate, next_attempts};

#[test]
fn a_fresh_window_allows_the_attempt() {
    assert_eq!(evaluate(None), LoginDecision::Allow { reset: false });
    assert_eq!(
        evaluate(Some(LoginWindow {
            attempts: 0,
            age_seconds: 0
        })),
        LoginDecision::Allow { reset: false }
    );
}

#[test]
fn four_failures_still_allow_a_fifth_attempt() {
    assert_eq!(
        evaluate(Some(LoginWindow {
            attempts: 4,
            age_seconds: 30
        })),
        LoginDecision::Allow { reset: false }
    );
}

#[test]
fn the_sixth_attempt_is_blocked_with_the_remaining_window() {
    assert_eq!(
        evaluate(Some(LoginWindow {
            attempts: 5,
            age_seconds: 0
        })),
        LoginDecision::Blocked { retry_after: 900 }
    );
    assert_eq!(
        evaluate(Some(LoginWindow {
            attempts: 5,
            age_seconds: 899
        })),
        LoginDecision::Blocked { retry_after: 1 }
    );
    assert_eq!(
        evaluate(Some(LoginWindow {
            attempts: 9,
            age_seconds: 450
        })),
        LoginDecision::Blocked { retry_after: 450 }
    );
}

#[test]
fn the_retry_after_never_drops_below_one_second() {
    assert_eq!(
        evaluate(Some(LoginWindow {
            attempts: 5,
            age_seconds: 899
        })),
        LoginDecision::Blocked { retry_after: 1 }
    );
}

#[test]
fn an_expired_window_is_reset_and_allows_the_attempt() {
    for age in [900, 901, 3_600] {
        assert_eq!(
            evaluate(Some(LoginWindow {
                attempts: 5,
                age_seconds: age
            })),
            LoginDecision::Allow { reset: true }
        );
    }
}

#[test]
fn failures_are_counted_and_an_expired_window_starts_over() {
    assert_eq!(next_attempts(None), 1);
    assert_eq!(
        next_attempts(Some(LoginWindow {
            attempts: 0,
            age_seconds: 10
        })),
        1
    );
    assert_eq!(
        next_attempts(Some(LoginWindow {
            attempts: 4,
            age_seconds: 10
        })),
        5
    );
    assert_eq!(
        next_attempts(Some(LoginWindow {
            attempts: 5,
            age_seconds: 899
        })),
        6
    );
    assert_eq!(
        next_attempts(Some(LoginWindow {
            attempts: 7,
            age_seconds: 900
        })),
        1
    );
}

#[test]
fn saturated_attempts_do_not_overflow() {
    assert_eq!(
        next_attempts(Some(LoginWindow {
            attempts: u32::MAX,
            age_seconds: 1
        })),
        u32::MAX
    );
}
