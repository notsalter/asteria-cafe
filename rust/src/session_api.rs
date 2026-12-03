//! `GET /api/session.php` issues the per-session CSRF token the browser must
//! send back on state-changing requests, matching the retained PHP endpoint.

use axum::http::{HeaderMap, StatusCode};
use laravel::prelude::*;

use crate::auth::authenticated;
use crate::menu::api_response;
use crate::security::csrf_token;

pub async fn method_not_allowed() -> (
    StatusCode,
    HeaderMap,
    laravel::http::Json<serde_json::Value>,
) {
    let (status, mut headers, body) = api_response(
        StatusCode::METHOD_NOT_ALLOWED,
        serde_json::json!({ "error": "Metode tidak diizinkan." }),
    );
    headers.insert("allow", laravel::http::HeaderValue::from_static("GET"));
    (status, headers, body)
}

pub async fn show(
    session: Session,
) -> (
    StatusCode,
    HeaderMap,
    laravel::http::Json<serde_json::Value>,
) {
    // Expiry may flush the session, so check it before issuing the token that
    // this response returns.
    let signed_in = authenticated(&session).await;
    let token = csrf_token(&session);
    api_response(
        StatusCode::OK,
        serde_json::json!({
            "csrf_token": token,
            "authenticated": signed_in,
        }),
    )
}
