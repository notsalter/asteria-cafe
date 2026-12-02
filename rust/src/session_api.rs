//! `GET /api/session.php` issues the per-session CSRF token the browser must
//! send back on state-changing requests, matching the retained PHP endpoint.

use axum::http::{HeaderMap, StatusCode};
use laravel::prelude::*;

use crate::auth::authenticated;
use crate::menu::api_response;
use crate::security::csrf_token;

pub async fn show(
    session: Session,
) -> (
    StatusCode,
    HeaderMap,
    laravel::http::Json<serde_json::Value>,
) {
    api_response(
        StatusCode::OK,
        serde_json::json!({
            "csrf_token": csrf_token(&session),
            "authenticated": authenticated(&session),
        }),
    )
}
