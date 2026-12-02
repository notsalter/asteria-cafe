use serde::Serialize;
use serde_json::Value;

/// Errors the checkout and receipt paths share with the retained PHP contract.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OrderError {
    /// HTTP 422 with the retained Indonesian message.
    Unprocessable(String),
    /// HTTP 409 when an idempotency key is reused for a different request.
    Conflict(String),
    /// HTTP 403 when a receipt token does not match.
    ReceiptDenied(String),
    /// HTTP 404 when an order id does not exist.
    NotFound(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OrderType {
    DineIn,
    Takeaway,
}

impl OrderType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::DineIn => "dine-in",
            Self::Takeaway => "takeaway",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OrderLine {
    pub id: String,
    pub quantity: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidOrder {
    pub customer_name: String,
    pub order_type: OrderType,
    pub table_number: Option<u8>,
    pub items: Vec<OrderLine>,
    pub idempotency_key: String,
}

const NAME_REQUIRED: &str = "Nama diperlukan.";
const NAME_RANGE: &str = "Nama harus berisi 1–80 karakter.";
const ORDER_TYPE: &str = "Jenis pesanan tidak valid.";
const TABLE_RANGE: &str = "Nomor meja harus 1–50.";
const TAKEAWAY_TABLE: &str = "Pesanan bawa pulang tidak memakai nomor meja.";
const IDEMPOTENCY_KEY: &str = "Kunci idempotensi tidak valid.";
const LINE_COUNT: &str = "Pesanan harus berisi 1–30 baris.";
const LINE_SHAPE: &str = "Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat.";
const DUPLICATE_KEY: &str = "Kunci sudah digunakan untuk pesanan berbeda.";
const RECEIPT_DENIED: &str = "Akses struk ditolak.";
const ORDER_NOT_FOUND: &str = "Pesanan tidak ditemukan.";

fn unprocessable(message: &str) -> OrderError {
    OrderError::Unprocessable(message.to_string())
}

fn allowed_charset(value: &str) -> bool {
    value
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

/// Validate and canonicalise a guest checkout payload.
///
/// Mirrors `order_input()` in the retained PHP application: names are trimmed,
/// values are type-checked as the PHP code checks them, and menu ids are sorted
/// so a repeated request produces an identical canonical form.
pub fn validate_order(input: &Value) -> Result<ValidOrder, OrderError> {
    let name = match input.get("customer_name") {
        None => return Err(unprocessable(NAME_REQUIRED)),
        Some(Value::String(name)) => name.trim(),
        Some(_) => return Err(unprocessable(NAME_REQUIRED)),
    };
    let name_length = name.chars().count();
    if !(1..=80).contains(&name_length)
        || name
            .chars()
            .any(|ch| (ch as u32) < 0x20 || ch as u32 == 0x7f)
    {
        return Err(unprocessable(NAME_RANGE));
    }

    let order_type = match input.get("order_type").and_then(Value::as_str) {
        Some("dine-in") => OrderType::DineIn,
        Some("takeaway") => OrderType::Takeaway,
        _ => return Err(unprocessable(ORDER_TYPE)),
    };

    let table_number = match input.get("table_number") {
        None | Some(Value::Null) => None,
        Some(value) => match value.as_u64() {
            Some(table) if (1..=50).contains(&table) => Some(table as u8),
            _ => return Err(unprocessable(TABLE_RANGE)),
        },
    };
    match (order_type, table_number) {
        (OrderType::DineIn, None) => return Err(unprocessable(TABLE_RANGE)),
        (OrderType::Takeaway, Some(_)) => return Err(unprocessable(TAKEAWAY_TABLE)),
        _ => {}
    }

    let idempotency_key = match input.get("idempotency_key").and_then(Value::as_str) {
        Some(key) if (16..=128).contains(&key.len()) && allowed_charset(key) => key.to_string(),
        _ => return Err(unprocessable(IDEMPOTENCY_KEY)),
    };

    let items = match input.get("items") {
        Some(Value::Array(items)) if (1..=30).contains(&items.len()) => items,
        _ => return Err(unprocessable(LINE_COUNT)),
    };

    let mut lines: Vec<OrderLine> = Vec::with_capacity(items.len());
    for item in items {
        let id = match item.get("id").and_then(Value::as_str) {
            Some(id) if (1..=64).contains(&id.len()) && allowed_charset(id) => id.to_string(),
            _ => return Err(unprocessable(LINE_SHAPE)),
        };
        let quantity = match item.get("quantity").and_then(Value::as_u64) {
            Some(quantity) if (1..=20).contains(&quantity) => quantity as u32,
            _ => return Err(unprocessable(LINE_SHAPE)),
        };
        if lines.iter().any(|line| line.id == id) {
            return Err(unprocessable(LINE_SHAPE));
        }
        lines.push(OrderLine { id, quantity });
    }
    lines.sort_by(|left, right| left.id.cmp(&right.id));

    Ok(ValidOrder {
        customer_name: name.to_string(),
        order_type,
        table_number,
        items: lines,
        idempotency_key,
    })
}

/// Canonical request fingerprint used for idempotent replay.
///
/// Item order is irrelevant once validated, so the fingerprint sorts by id and
/// includes the normalised fields in a fixed order.
pub fn canonical_request(order: &ValidOrder) -> String {
    let lines: Vec<Value> = order
        .items
        .iter()
        .map(|line| serde_json::json!({"id": line.id, "quantity": line.quantity}))
        .collect();
    serde_json::json!({
        "customer_name": order.customer_name,
        "order_type": order.order_type.as_str(),
        "table_number": order.table_number,
        "items": lines,
        "idempotency_key": order.idempotency_key,
    })
    .to_string()
}

/// Tax follows the retained PHP rounding: `intdiv(subtotal + 5, 10)`.
pub fn tax_for(subtotal: u64) -> u64 {
    (subtotal + 5) / 10
}

pub fn duplicate_key_error() -> OrderError {
    OrderError::Conflict(DUPLICATE_KEY.to_string())
}

pub fn receipt_denied_error() -> OrderError {
    OrderError::ReceiptDenied(RECEIPT_DENIED.to_string())
}

pub fn order_not_found_error() -> OrderError {
    OrderError::NotFound(ORDER_NOT_FOUND.to_string())
}
