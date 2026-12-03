#[cfg(debug_assertions)]
use std::ffi::OsStr;

use axum::body::Body;
use http_body_util::{BodyExt, Limited};
use laravel::db::{self, AnyTransaction, FromRow};
use laravel::http::{HeaderMap, Json, Request, StatusCode};
use laravel::prelude::Session;
use serde_json::{Value, json};

use crate::checkout::{
    DUPLICATE_KEY, ORDER_NOT_FOUND, OrderError, RECEIPT_DENIED, ValidOrder, canonical_request,
    tax_for, validate_order,
};
use crate::menu::api_response;

const BODY_LIMIT: usize = 65_536;
const SERVICE_UNAVAILABLE: &str = "Layanan sementara tidak tersedia. Silakan coba lagi.";

#[derive(Debug, FromRow)]
struct MenuRow {
    id: String,
    name: String,
    price: u32,
    available: bool,
}

#[derive(Debug, FromRow)]
struct OrderRow {
    id: String,
    customer_name: String,
    order_type: String,
    table_number: Option<u8>,
    subtotal: u32,
    tax: u32,
    total: u32,
    status: String,
    created_at: String,
    receipt_token: String,
    request_fingerprint: String,
}

#[derive(Debug, FromRow)]
struct ItemRow {
    id: String,
    name: String,
    price: u32,
    quantity: u8,
}

enum Checkout {
    Created(Value),
    Replayed(Value),
    Conflict,
    Rejected(String),
    Unavailable,
}

fn injected_failure_requested() -> bool {
    #[cfg(debug_assertions)]
    {
        // Test-only hook: debug builds only, and only the exact value "1".
        std::env::var_os("ASTERIA_TEST_FAIL_ORDER_WRITE").as_deref() == Some(OsStr::new("1"))
    }
    #[cfg(not(debug_assertions))]
    {
        false
    }
}

const STATUS_INVALID: &str = "Status tidak valid.";
const ID_INVALID: &str = "ID pesanan tidak valid.";
const TRANSITION_DENIED: &str = "Perubahan status tidak diizinkan.";

pub async fn patch(
    session: Session,
    headers: HeaderMap,
    body: Body,
) -> (StatusCode, HeaderMap, Json<Value>) {
    if !crate::auth::authenticated(&session).await {
        return error(StatusCode::UNAUTHORIZED, "Silakan masuk sebagai admin.");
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
        return error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Gunakan application/json.",
        );
    }
    let body = match Limited::new(body, BODY_LIMIT).collect().await {
        Ok(collected) => collected.to_bytes(),
        Err(_) => return error(StatusCode::PAYLOAD_TOO_LARGE, "Permintaan terlalu besar."),
    };
    let input = match json_body(&body) {
        Ok(value) => value,
        Err((status, message)) => return error(status, message),
    };
    let order_id = match input
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_hex(id, 32))
    {
        Some(id) => id.to_owned(),
        None => return error(StatusCode::UNPROCESSABLE_ENTITY, ID_INVALID),
    };
    let next_status = match input.get("status").and_then(Value::as_str) {
        Some(status) => status.to_owned(),
        None => return error(StatusCode::UNPROCESSABLE_ENTITY, STATUS_INVALID),
    };

    match db::transaction(async |tx| transition(tx, &order_id, &next_status).await).await {
        Ok(Transition::Updated(order)) => api_response(StatusCode::OK, json!({ "order": order })),
        Ok(Transition::NotFound) => error(StatusCode::NOT_FOUND, ORDER_NOT_FOUND),
        Ok(Transition::Denied) => error(StatusCode::CONFLICT, TRANSITION_DENIED),
        Err(_) => error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE),
    }
}

enum Transition {
    Updated(Value),
    NotFound,
    Denied,
}

fn allowed_transition(current: &str, next: &str) -> bool {
    match current {
        "received" => matches!(next, "preparing" | "cancelled"),
        "preparing" => matches!(next, "ready" | "cancelled"),
        "ready" => matches!(next, "completed" | "cancelled"),
        _ => false,
    }
}

async fn transition(
    tx: &mut AnyTransaction<'_>,
    order_id: &str,
    next_status: &str,
) -> laravel::Result<Transition> {
    let mut rows: Vec<OrderRow> = db::query!(
        tx,
        "SELECT id, customer_name, order_type, table_number, subtotal, tax, total, status,
                DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, receipt_token,
                request_fingerprint
         FROM orders WHERE id = {order_id} FOR UPDATE"
    )
    .select_as::<OrderRow>()
    .await?;
    let Some(mut row) = rows.pop() else {
        return Ok(Transition::NotFound);
    };
    if !allowed_transition(&row.status, next_status) {
        return Ok(Transition::Denied);
    }
    db::query!(
        tx,
        "UPDATE orders SET status = {next_status} WHERE id = {order_id}"
    )
    .statement()
    .await?;
    row.status = next_status.to_owned();
    let items = load_items(tx, &row.id).await?;
    Ok(Transition::Updated(order_json(&row, &items)))
}

async fn list_orders() -> (StatusCode, HeaderMap, Json<Value>) {
    let rows: Vec<OrderRow> = match db::query!(
        "SELECT id, customer_name, order_type, table_number, subtotal, tax, total, status,
                DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, receipt_token,
                request_fingerprint
         FROM orders ORDER BY created_at DESC, id DESC"
    )
    .select_as::<OrderRow>()
    .await
    {
        Ok(rows) => rows,
        Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE),
    };

    let mut orders = Vec::with_capacity(rows.len());
    for row in &rows {
        let order_id = row.id.clone();
        let items: Vec<ItemRow> = match db::query!(
            "SELECT menu_id AS id, name, price, quantity FROM order_items
             WHERE order_id = {order_id} ORDER BY menu_id"
        )
        .select_as::<ItemRow>()
        .await
        {
            Ok(items) => items,
            Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE),
        };
        orders.push(order_json(row, &items));
    }
    api_response(StatusCode::OK, json!({ "orders": orders }))
}

fn error(status: StatusCode, message: &str) -> (StatusCode, HeaderMap, Json<Value>) {
    api_response(status, json!({ "error": message }))
}

pub async fn method_not_allowed() -> (StatusCode, HeaderMap, Json<Value>) {
    let (status, mut headers, body) = api_response(
        StatusCode::METHOD_NOT_ALLOWED,
        json!({ "error": "Metode tidak diizinkan." }),
    );
    headers.insert(
        "allow",
        laravel::http::HeaderValue::from_static("GET, POST, PATCH"),
    );
    (status, headers, body)
}

fn order_json(row: &OrderRow, items: &[ItemRow]) -> Value {
    let items: Vec<Value> = items
        .iter()
        .map(|item| {
            json!({
                "id": item.id,
                "name": item.name,
                "price": item.price,
                "quantity": item.quantity,
            })
        })
        .collect();
    json!({
        "id": row.id,
        "customer_name": row.customer_name,
        "order_type": row.order_type,
        "table_number": row.table_number,
        "items": items,
        "subtotal": row.subtotal,
        "tax": row.tax,
        "total": row.total,
        "status": row.status,
        "created_at": row.created_at,
        "receipt_token": row.receipt_token,
        "demo": true,
    })
}

fn random_hex(bytes: usize) -> Option<String> {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer).ok()?;
    Some(buffer.iter().map(|byte| format!("{byte:02x}")).collect())
}

async fn load_items(tx: &mut AnyTransaction<'_>, order_id: &str) -> laravel::Result<Vec<ItemRow>> {
    let order_id = order_id.to_string();
    db::query!(
        tx,
        "SELECT menu_id AS id, name, price, quantity FROM order_items
         WHERE order_id = {order_id} ORDER BY menu_id"
    )
    .select_as::<ItemRow>()
    .await
}

async fn load_items_plain(order_id: &str) -> Option<Vec<ItemRow>> {
    let order_id = order_id.to_string();
    db::query!(
        "SELECT menu_id AS id, name, price, quantity FROM order_items
         WHERE order_id = {order_id} ORDER BY menu_id"
    )
    .select_as::<ItemRow>()
    .await
    .ok()
}

async fn replay_after_race(
    order: &ValidOrder,
    fingerprint: &str,
) -> Option<(StatusCode, HeaderMap, Json<Value>)> {
    let key = order.idempotency_key.clone();
    let mut rows: Vec<OrderRow> = db::query!(
        "SELECT id, customer_name, order_type, table_number, subtotal, tax, total, status,
                DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, receipt_token,
                request_fingerprint
         FROM orders WHERE idempotency_key = {key}"
    )
    .select_as::<OrderRow>()
    .await
    .ok()?;
    let row = rows.pop()?;
    if row.request_fingerprint != fingerprint {
        return Some(error(StatusCode::CONFLICT, DUPLICATE_KEY));
    }
    let items = load_items_plain(&row.id).await?;
    Some(api_response(
        StatusCode::OK,
        json!({ "order": order_json(&row, &items) }),
    ))
}

async fn existing_order(
    tx: &mut AnyTransaction<'_>,
    key: &str,
) -> laravel::Result<Option<OrderRow>> {
    let key = key.to_string();
    let mut rows: Vec<OrderRow> = db::query!(
        tx,
        "SELECT id, customer_name, order_type, table_number, subtotal, tax, total, status,
                DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, receipt_token,
                request_fingerprint
         FROM orders WHERE idempotency_key = {key}"
    )
    .select_as::<OrderRow>()
    .await?;
    Ok(rows.pop())
}

async fn checkout(
    tx: &mut AnyTransaction<'_>,
    order: &ValidOrder,
    fingerprint: &str,
) -> laravel::Result<Checkout> {
    if let Some(row) = existing_order(tx, &order.idempotency_key).await? {
        if row.request_fingerprint != fingerprint {
            return Ok(Checkout::Conflict);
        }
        let items = load_items(tx, &row.id).await?;
        return Ok(Checkout::Replayed(order_json(&row, &items)));
    }

    let mut subtotal: u64 = 0;
    let mut snapshots: Vec<ItemRow> = Vec::with_capacity(order.items.len());
    for line in &order.items {
        let menu_id = line.id.clone();
        let mut rows: Vec<MenuRow> = db::query!(
            tx,
            "SELECT id, name, price, available FROM menu WHERE id = {menu_id} FOR SHARE"
        )
        .select_as::<MenuRow>()
        .await?;
        match rows.pop() {
            Some(menu) if menu.available => {
                subtotal += u64::from(menu.price) * u64::from(line.quantity);
                snapshots.push(ItemRow {
                    id: menu.id,
                    name: menu.name,
                    price: menu.price,
                    quantity: line.quantity as u8,
                });
            }
            _ => return Ok(Checkout::Rejected("Menu tidak tersedia.".to_string())),
        }
    }

    let tax = tax_for(subtotal);
    let total = subtotal + tax;
    let (Some(id), Some(token)) = (random_hex(16), random_hex(32)) else {
        return Ok(Checkout::Unavailable);
    };

    let customer_name = order.customer_name.clone();
    let order_type = order.order_type.as_str();
    let table_number = order.table_number;
    let idempotency_key = order.idempotency_key.clone();
    let fingerprint = fingerprint.to_string();
    let (Ok(subtotal), Ok(tax), Ok(total)) = (
        u32::try_from(subtotal),
        u32::try_from(tax),
        u32::try_from(total),
    ) else {
        return Ok(Checkout::Unavailable);
    };

    db::query!(
        tx,
        "INSERT INTO orders
         (id, customer_name, order_type, table_number, subtotal, tax, total, receipt_token,
          idempotency_key, request_fingerprint)
         VALUES ({id}, {customer_name}, {order_type}, {table_number}, {subtotal}, {tax}, {total},
                 {token}, {idempotency_key}, {fingerprint})"
    )
    .insert()
    .await?;

    for snapshot in &snapshots {
        let menu_id = snapshot.id.clone();
        let name = snapshot.name.clone();
        let price = snapshot.price;
        let quantity = snapshot.quantity;
        db::query!(
            tx,
            "INSERT INTO order_items (order_id, menu_id, name, price, quantity)
             VALUES ({id}, {menu_id}, {name}, {price}, {quantity})"
        )
        .insert()
        .await?;
    }

    // Test-only fault injection: the injected error must roll the whole
    // transaction back, so the process-level rollback test can prove that no
    // partial order survives. Never enabled outside an explicit test run.
    if injected_failure_requested() {
        return Err(laravel::Error::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            std::io::Error::other("injected order write failure"),
        ));
    }

    let order_id = id.clone();
    let mut rows: Vec<OrderRow> = db::query!(
        tx,
        "SELECT id, customer_name, order_type, table_number, subtotal, tax, total, status,
                DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, receipt_token,
                request_fingerprint
         FROM orders WHERE id = {order_id}"
    )
    .select_as::<OrderRow>()
    .await?;
    match rows.pop() {
        Some(row) => {
            let items = load_items(tx, &row.id).await?;
            Ok(Checkout::Created(order_json(&row, &items)))
        }
        None => Ok(Checkout::Unavailable),
    }
}

fn json_body(body: &[u8]) -> Result<Value, (StatusCode, &'static str)> {
    if body.len() > BODY_LIMIT {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "Permintaan terlalu besar."));
    }
    let value: Value =
        serde_json::from_slice(body).map_err(|_| (StatusCode::BAD_REQUEST, "JSON tidak valid."))?;
    if !value.is_object() {
        return Err((StatusCode::BAD_REQUEST, "Objek JSON diperlukan."));
    }
    Ok(value)
}

pub async fn create(headers: HeaderMap, body: Body) -> (StatusCode, HeaderMap, Json<Value>) {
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
        return error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Gunakan application/json.",
        );
    }
    let body = match Limited::new(body, BODY_LIMIT).collect().await {
        Ok(collected) => collected.to_bytes(),
        Err(_) => {
            return error(StatusCode::PAYLOAD_TOO_LARGE, "Permintaan terlalu besar.");
        }
    };
    let input = match json_body(&body) {
        Ok(value) => value,
        Err((status, message)) => return error(status, message),
    };
    let order = match validate_order(&input) {
        Ok(order) => order,
        Err(OrderError::Unprocessable(message)) => {
            return error(StatusCode::UNPROCESSABLE_ENTITY, &message);
        }
        Err(_) => return error(StatusCode::UNPROCESSABLE_ENTITY, "Permintaan tidak valid."),
    };
    let fingerprint = canonical_request(&order);

    match db::transaction(async |tx| checkout(tx, &order, &fingerprint).await).await {
        Ok(Checkout::Created(order)) => {
            api_response(StatusCode::CREATED, json!({ "order": order }))
        }
        Ok(Checkout::Replayed(order)) => api_response(StatusCode::OK, json!({ "order": order })),
        Ok(Checkout::Conflict) => error(StatusCode::CONFLICT, DUPLICATE_KEY),
        Ok(Checkout::Rejected(message)) => error(StatusCode::UNPROCESSABLE_ENTITY, &message),
        Ok(Checkout::Unavailable) => error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE),
        Err(failure) => {
            if db::is_unique_violation(&failure)
                && let Some(response) = replay_after_race(&order, &fingerprint).await
            {
                return response;
            }
            error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE)
        }
    }
}

fn valid_hex(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn constant_time_eq(left: &str, right: &str) -> bool {
    let (left, right) = (left.as_bytes(), right.as_bytes());
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0u8;
    for (a, b) in left.iter().zip(right) {
        difference |= a ^ b;
    }
    difference == 0
}

/// What PHP's `$_GET['id']` would hold: a decoded string, an array, or nothing.
enum IdParameter {
    Missing,
    Value(String),
    Array,
}

fn query_id(request: &Request) -> IdParameter {
    let Some(query) = request.uri().query() else {
        return IdParameter::Missing;
    };
    let mut found = IdParameter::Missing;
    for pair in query.split('&') {
        // A pair without `=` is a valueless parameter, as PHP parses it.
        let (raw_key, raw_value) = pair.split_once('=').unwrap_or((pair, ""));
        let key = percent_encoding::percent_decode_str(raw_key)
            .decode_utf8_lossy()
            .into_owned();
        let value = percent_encoding::percent_decode_str(raw_value)
            .decode_utf8_lossy()
            .into_owned();
        if key == "id" {
            found = IdParameter::Value(value);
        } else if key.starts_with("id[") && key[3..].contains(']') {
            // PHP parses any `id[...` key that contains a closing bracket as an
            // array, even with trailing bytes (`?id[]x=1`); a key with no
            // closing bracket (`?id[=1`, `?id[x=1`) becomes `id_`/`id_x`.
            found = IdParameter::Array;
        }
    }
    found
}

pub async fn show(request: Request) -> (StatusCode, HeaderMap, Json<Value>) {
    let admin = match request.session() {
        Ok(session) => crate::auth::authenticated(session).await,
        Err(_) => false,
    };

    let id = match query_id(&request) {
        IdParameter::Missing => {
            return if admin {
                list_orders().await
            } else {
                error(StatusCode::UNAUTHORIZED, "Silakan masuk sebagai admin.")
            };
        }
        IdParameter::Value(id) => id,
        IdParameter::Array => {
            if !admin {
                // The token shape is checked before the id type, as in PHP.
                match request.header("x-receipt-token") {
                    Some(token) if valid_hex(token, 64) => {}
                    _ => return error(StatusCode::FORBIDDEN, RECEIPT_DENIED),
                }
            }
            return error(StatusCode::NOT_FOUND, ORDER_NOT_FOUND);
        }
    };

    // An authenticated admin may read any order without the receipt token; the
    // retained PHP only requires the token for guests.
    if !admin {
        let Some(token) = request.header("x-receipt-token") else {
            return error(StatusCode::FORBIDDEN, RECEIPT_DENIED);
        };
        if !valid_hex(token, 64) {
            return error(StatusCode::FORBIDDEN, RECEIPT_DENIED);
        }
        // The retained PHP checks the token before the id shape, so a malformed
        // id without a valid token is refused as 403 rather than 404.
        if !valid_hex(&id, 32) {
            return error(StatusCode::NOT_FOUND, ORDER_NOT_FOUND);
        }
    } else if !valid_hex(&id, 32) {
        return error(StatusCode::NOT_FOUND, ORDER_NOT_FOUND);
    }

    let token = request
        .header("x-receipt-token")
        .unwrap_or_default()
        .to_string();
    let order_id = id.clone();

    let result = db::query!(
        "SELECT id, customer_name, order_type, table_number, subtotal, tax, total, status,
                DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, receipt_token,
                request_fingerprint
         FROM orders WHERE id = {order_id}"
    )
    .select_as::<OrderRow>()
    .await;

    let mut rows = match result {
        Ok(rows) => rows,
        Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE),
    };
    let Some(row) = rows.pop() else {
        return if admin {
            error(StatusCode::NOT_FOUND, ORDER_NOT_FOUND)
        } else {
            error(StatusCode::FORBIDDEN, RECEIPT_DENIED)
        };
    };
    if !admin && !constant_time_eq(&row.receipt_token, &token) {
        return error(StatusCode::FORBIDDEN, RECEIPT_DENIED);
    }

    let order_id = row.id.clone();
    match db::query!(
        "SELECT menu_id AS id, name, price, quantity FROM order_items
         WHERE order_id = {order_id} ORDER BY menu_id"
    )
    .select_as::<ItemRow>()
    .await
    {
        Ok(items) => api_response(StatusCode::OK, json!({ "order": order_json(&row, &items) })),
        Err(_) => error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE),
    }
}
