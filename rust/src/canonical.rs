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

pub struct CanonicalPaths;

impl Middleware for CanonicalPaths {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        if !is_canonical(request.path()) {
            return Ok(not_found(&request));
        }
        Ok(next.run(request).await)
    }
}

fn is_canonical(path: &str) -> bool {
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
