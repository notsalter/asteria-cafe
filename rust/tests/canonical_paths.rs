use asteria_cafe_rust::canonical::{is_allowed, is_canonical, path_is_contained};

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

#[test]
fn a_regular_file_under_public_is_contained() {
    let root = std::env::temp_dir().join(format!("asteria-contain-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("assets")).unwrap();
    std::fs::write(root.join("assets/app.js"), "// test").unwrap();
    assert!(path_is_contained(&root, "/assets/app.js"));
    assert!(path_is_contained(&root, "/assets/missing.js"));
    let _ = std::fs::remove_dir_all(&root);
}

#[cfg(unix)]
#[test]
fn a_symlink_anywhere_in_the_path_is_refused() {
    use std::os::unix::fs::symlink;
    let root = std::env::temp_dir().join(format!("asteria-symlink-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("assets")).unwrap();
    std::fs::write(root.join("secret.txt"), "secret").unwrap();
    symlink(root.join("secret.txt"), root.join("assets/leak.txt")).unwrap();
    assert!(
        !path_is_contained(&root, "/assets/leak.txt"),
        "a symlinked file must be refused"
    );
    let _ = std::fs::remove_dir_all(&root);
}
