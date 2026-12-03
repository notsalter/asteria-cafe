use laravel::db;
use laravel::http::{HeaderMap, HeaderValue, StatusCode};
use laravel::prelude::*;
use serde::Serialize;

#[derive(Debug, db::FromRow, Serialize)]
struct MenuItem {
    id: String,
    name: String,
    description: String,
    category: String,
    price: u32,
    available: bool,
}

pub(crate) fn api_response(
    status: StatusCode,
    body: serde_json::Value,
) -> (StatusCode, HeaderMap, Json<serde_json::Value>) {
    let mut headers = HeaderMap::new();
    headers.insert(
        "content-type",
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    headers.insert("cache-control", HeaderValue::from_static("no-store"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));

    (status, headers, Json(body))
}

pub async fn method_not_allowed() -> (StatusCode, HeaderMap, Json<serde_json::Value>) {
    let (status, mut headers, body) = api_response(
        StatusCode::METHOD_NOT_ALLOWED,
        serde_json::json!({"error": "Metode tidak diizinkan."}),
    );
    headers.insert("allow", HeaderValue::from_static("GET, PATCH"));
    (status, headers, body)
}

const MENU_INVALID: &str = "Menu, harga, atau ketersediaan tidak valid.";
const MENU_NOT_FOUND: &str = "Menu tidak ditemukan.";
const BODY_LIMIT: usize = 65_536;

pub async fn update(
    session: Session,
    headers: HeaderMap,
    body: axum::body::Body,
) -> (StatusCode, HeaderMap, Json<serde_json::Value>) {
    use http_body_util::BodyExt;

    if !crate::auth::authenticated(&session).await {
        return api_response(
            StatusCode::UNAUTHORIZED,
            serde_json::json!({"error": "Silakan masuk sebagai admin."}),
        );
    }
    let content_type = headers
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .map(|value| {
            value
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
        })
        .unwrap_or_default();
    if content_type != "application/json" {
        return api_response(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            serde_json::json!({"error": "Gunakan application/json."}),
        );
    }
    let bytes = match http_body_util::Limited::new(body, BODY_LIMIT)
        .collect()
        .await
    {
        Ok(collected) => collected.to_bytes(),
        Err(_) => {
            return api_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                serde_json::json!({"error": "Permintaan terlalu besar."}),
            );
        }
    };
    let input: serde_json::Value = match serde_json::from_slice::<serde_json::Value>(&bytes) {
        Ok(value) if value.is_object() => value,
        Ok(_) => {
            return api_response(
                StatusCode::BAD_REQUEST,
                serde_json::json!({"error": "Objek JSON diperlukan."}),
            );
        }
        Err(_) => {
            return api_response(
                StatusCode::BAD_REQUEST,
                serde_json::json!({"error": "JSON tidak valid."}),
            );
        }
    };

    let id = match input.get("id").and_then(serde_json::Value::as_str) {
        Some(id) if valid_menu_id(id) => id.to_owned(),
        _ => {
            return api_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                serde_json::json!({"error": MENU_INVALID}),
            );
        }
    };
    let price = match input.get("price").and_then(serde_json::Value::as_i64) {
        Some(price) if (1_000..=1_000_000).contains(&price) => price,
        _ => {
            return api_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                serde_json::json!({"error": MENU_INVALID}),
            );
        }
    };
    let available = match input.get("available").and_then(serde_json::Value::as_bool) {
        Some(available) => available,
        None => {
            return api_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                serde_json::json!({"error": MENU_INVALID}),
            );
        }
    };

    let menu_id = id.clone();
    let exists = match db::query!("SELECT id FROM menu WHERE id = {menu_id}")
        .select_as::<String>()
        .await
    {
        Ok(rows) => !rows.is_empty(),
        Err(_) => {
            return api_response(
                StatusCode::SERVICE_UNAVAILABLE,
                serde_json::json!({"error": "Layanan sementara tidak tersedia. Silakan coba lagi."}),
            );
        }
    };
    if !exists {
        return api_response(
            StatusCode::NOT_FOUND,
            serde_json::json!({"error": MENU_NOT_FOUND}),
        );
    }

    if db::query!("UPDATE menu SET price = {price}, available = {available} WHERE id = {menu_id}")
        .statement()
        .await
        .is_err()
    {
        return api_response(
            StatusCode::SERVICE_UNAVAILABLE,
            serde_json::json!({"error": "Layanan sementara tidak tersedia. Silakan coba lagi."}),
        );
    }

    index().await
}

fn valid_menu_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

pub async fn index() -> (StatusCode, HeaderMap, Json<serde_json::Value>) {
    let items: Vec<MenuItem> = match db::query!(
        "SELECT id, name, description, category, price, available
         FROM menu
         ORDER BY CASE category
             WHEN 'Kopi' THEN 1
             WHEN 'Non-kopi' THEN 2
             WHEN 'Makanan' THEN 3
             WHEN 'Manis' THEN 4
             ELSE 0
         END, id"
    )
    .select_as()
    .await
    {
        Ok(items) => items,
        Err(_) => {
            return api_response(
                StatusCode::SERVICE_UNAVAILABLE,
                serde_json::json!({"error": "Layanan sementara tidak tersedia. Silakan coba lagi."}),
            );
        }
    };

    api_response(
        StatusCode::OK,
        serde_json::json!({
            "items": items,
            "tax_rate": 0.1,
            "demo": true
        }),
    )
}
