//! The Rust runtime must verify the bcrypt hashes the retained PHP application
//! already stores, so an admin keeps the same credential across runtimes.

const PHP_HASH: &str = "$2y$12$uRgtDISGbPBkWCiMMasZmegkJtqb4bmdxdjgPlBmTiZSQTEWsJoj.";

#[tokio::test]
async fn verifies_a_php_generated_bcrypt_hash() {
    assert!(laravel::hash::check("asteria-admin-test", PHP_HASH).await);
}

#[tokio::test]
async fn rejects_a_wrong_password_against_the_php_hash() {
    assert!(!laravel::hash::check("wrong-password", PHP_HASH).await);
}

#[tokio::test]
async fn rejects_a_malformed_hash_without_panicking() {
    assert!(!laravel::hash::check("asteria-admin-test", "not-a-hash").await);
}
