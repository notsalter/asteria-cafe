use asteria_cafe_rust::security::{is_csrf_token, random_hex};

#[test]
fn tokens_are_sixty_four_lowercase_hex_characters() {
    for _ in 0..32 {
        let token = random_hex(32);
        assert_eq!(token.len(), 64);
        assert!(is_csrf_token(&token), "{token} must be a valid token");
    }
}

#[test]
fn random_tokens_do_not_repeat() {
    let first = random_hex(32);
    let second = random_hex(32);
    assert_ne!(first, second);
}

#[test]
fn malformed_tokens_are_rejected() {
    assert!(!is_csrf_token(""));
    assert!(!is_csrf_token(&"a".repeat(63)));
    assert!(!is_csrf_token(&"a".repeat(65)));
    assert!(
        !is_csrf_token(&"A".repeat(64)),
        "uppercase hex must not pass"
    );
    assert!(!is_csrf_token(&"g".repeat(64)), "non-hex must not pass");
}
