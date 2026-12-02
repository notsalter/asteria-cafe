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
    headers.insert("allow", HeaderValue::from_static("GET"));
    (status, headers, body)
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
             ELSE 5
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
