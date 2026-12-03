use asteria_cafe_rust::canonical::{is_allowed, is_canonical};

#[test]
fn canonical_application_paths_pass() {
    for path in [
        "/",
        "/menu.html",
        "/assets/app.js",
        "/api/menu.php",
        "/api/orders.php",
    ] {
        assert!(is_canonical(path), "{path} must be canonical");
        assert!(is_allowed(path), "{path} must be allowed");
    }
}

#[test]
fn alternate_spellings_of_the_same_path_are_refused() {
    for path in [
        "//menu.html",
        "/./menu.html",
        "/menu.html/",
        "/api//menu.php",
        "/api/./menu.php",
        "/api/menu.php%2f",
        "/api/menu%2ephp",
        "/api/menu.php%00",
        "/.env",
        "/assets/../.local/rust.env",
    ] {
        assert!(!is_canonical(path), "{path} must not be canonical");
    }
}

#[test]
fn only_the_routed_api_paths_are_served() {
    for path in [
        "/api/extra.php",
        "/api/menu.php.bak",
        "/api/menu.php.orig",
        "/api/notes.txt",
    ] {
        assert!(!is_allowed(path), "{path} must be refused");
    }
    for path in [
        "/api/menu.php",
        "/api/orders.php",
        "/api/auth.php",
        "/api/session.php",
    ] {
        assert!(is_allowed(path), "{path} must be allowed");
    }
}

#[test]
fn source_and_secret_extensions_are_never_served() {
    for path in [
        "/index.php",
        "/assets/app.js.bak",
        "/data.sql",
        "/.env",
        "/notes.log",
        "/swap.swp",
    ] {
        assert!(!is_allowed(path), "{path} must not be served");
    }
    for path in ["/menu.html", "/assets/app.js", "/assets/style.css"] {
        assert!(is_allowed(path), "{path} must be served");
    }
}
