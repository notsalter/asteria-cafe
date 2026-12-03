//! Refuses request paths that are not already in canonical form.
//!
//! The router matches canonical paths only, so `//`, `/./` and percent-encoded
//! separators fall through to the static file server. Because `public/api`
//! holds the retained PHP endpoints, such a fall-through would serve PHP
//! source as text. Any non-canonical path is answered with the API's 404 JSON
//! instead, and dotfile segments are refused outright.

use laravel::http::{Middleware, Next, Request, Response};
use laravel::prelude::*;
use percent_encoding::percent_decode_str;

/// The only API paths the runtime routes. Any other `/api/...` path is refused
/// before the static fallback, so a stray script file under `public/api` is
/// never served as source.
const API_PATHS: [&str; 4] = [
    "/api/menu.php",
    "/api/orders.php",
    "/api/auth.php",
    "/api/session.php",
];

/// Extensions that must never be served as static files.
const BLOCKED_EXTENSIONS: [&str; 18] = [
    "php", "php3", "php4", "php5", "php7", "php8", "phtml", "phar", "pht", "bak", "orig", "sql",
    "env", "ini", "log", "swp", "sh", "py",
];

pub struct CanonicalPaths;

impl Middleware for CanonicalPaths {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let path = request.path();
        if !is_canonical(path) || !is_allowed(path) {
            return Ok(not_found(&request));
        }
        // A symlink can appear after boot in an in-place deployment; refuse to
        // serve through one on the request that would follow it.
        if !path.starts_with("/api/") && !path_is_contained(&public_root(), path) {
            return Ok(not_found(&request));
        }
        Ok(next.run(request).await)
    }
}

fn public_root() -> std::path::PathBuf {
    laravel::config::config().app.base_path.join("public")
}

/// Whether every existing component of `request_path` under `root` is a real
/// directory or file rather than a symlink. Missing components are allowed: the
/// static server answers them with its own 404.
pub fn path_is_contained(root: &std::path::Path, request_path: &str) -> bool {
    let mut current = root.to_path_buf();
    for segment in request_path
        .split('/')
        .filter(|segment| !segment.is_empty())
    {
        current.push(segment);
        match std::fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_type().is_symlink() => return false,
            Ok(_) => {}
            Err(_) => return true,
        }
    }
    true
}

pub fn is_allowed(path: &str) -> bool {
    if path.starts_with("/api/") {
        // Exactly the routed endpoints, nothing else under /api.
        return API_PATHS.contains(&path);
    }
    let segment = path.rsplit('/').next().unwrap_or("");
    match segment.rsplit_once('.') {
        Some((_, extension)) => {
            let extension = extension.to_ascii_lowercase();
            !BLOCKED_EXTENSIONS.contains(&extension.as_str())
        }
        None => true,
    }
}

pub fn is_canonical(path: &str) -> bool {
    if path == "/" {
        return true;
    }
    if !path.starts_with('/') {
        return false;
    }
    let mut depth: usize = 0;
    for segment in path.split('/').skip(1) {
        if segment.is_empty() {
            // `//` or a trailing slash: the router never matches these, so the
            // static fallback would answer with a file instead.
            return false;
        }
        if segment.starts_with('.') {
            // Dotfiles are never part of the application, and `.`/`..` would be
            // resolved by the file server.
            return false;
        }
        let decoded = percent_decode_str(segment).decode_utf8_lossy();
        if decoded.contains('/') || decoded.contains('\\') || decoded.contains('\0') {
            return false;
        }
        if decoded != segment {
            // Encoded characters never appear in a route we registered.
            return false;
        }
        depth += 1;
    }
    depth > 0
}

fn not_found(_request: &Request) -> Response {
    Response::new(crate::menu::api_response(
        StatusCode::NOT_FOUND,
        serde_json::json!({ "error": "Sumber daya tidak ditemukan." }),
    ))
}
