//! Admin login, logout and the session state the browser reads, matching the
//! retained PHP `auth.php` and `session.php` contracts.

use laravel::db::{self, AnyTransaction, FromRow};
use laravel::http::{HeaderMap, Json, Request, StatusCode};
use laravel::prelude::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::menu::api_response;
use crate::throttle::{LoginDecision, LoginWindow, evaluate, next_attempts};

const BODY_LIMIT: usize = 65_536;
const CREDENTIALS_INVALID: &str = "Kredensial tidak valid.";
const CREDENTIALS_WRONG: &str = "Nama pengguna atau kata sandi salah.";
const TOO_MANY_ATTEMPTS: &str = "Terlalu banyak percobaan. Coba lagi nanti.";
const SERVICE_UNAVAILABLE: &str = "Layanan sementara tidak tersedia. Silakan coba lagi.";

#[derive(Debug, FromRow)]
struct AdminRow {
    id: i64,
    password_hash: String,
    session_epoch: i64,
}

#[derive(Debug, FromRow)]
struct EpochRow {
    session_epoch: i64,
}

#[derive(Debug)]
enum Authenticated {
    Success { id: i64, session_epoch: i64 },
    Rejected,
    Blocked { retry_after: u64 },
}

pub async fn method_not_allowed() -> (StatusCode, HeaderMap, Json<Value>) {
    let (status, mut headers, body) =
        error(StatusCode::METHOD_NOT_ALLOWED, "Metode tidak diizinkan.");
    headers.insert(
        "allow",
        laravel::http::HeaderValue::from_static("POST, DELETE"),
    );
    (status, headers, body)
}

pub async fn login(request: Request) -> (StatusCode, HeaderMap, Json<Value>) {
    if !is_json(request.header("content-type")) {
        return error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Gunakan application/json.",
        );
    }

    let bucket = bucket_for(request.ip());
    let session = match request.session() {
        Ok(session) => session.clone(),
        Err(_) => return error(StatusCode::INTERNAL_SERVER_ERROR, SERVICE_UNAVAILABLE),
    };
    let body = request.into_http().into_body();

    let bytes = match read_body(body).await {
        Ok(bytes) => bytes,
        Err(()) => return error(StatusCode::PAYLOAD_TOO_LARGE, "Permintaan terlalu besar."),
    };
    let input = match json_body(&bytes) {
        Ok(input) => input,
        Err((status, message)) => return error(status, message),
    };

    let (username, secret) = match credentials(&input) {
        Some(pair) => pair,
        None => return error(StatusCode::UNPROCESSABLE_ENTITY, CREDENTIALS_INVALID),
    };

    let outcome =
        db::transaction(async |tx| authenticate(tx, &bucket, &username, &secret).await).await;

    match outcome {
        Ok(Authenticated::Success {
            id: admin_id,
            session_epoch,
        }) => {
            if session.regenerate().is_err() {
                return error(StatusCode::INTERNAL_SERVER_ERROR, SERVICE_UNAVAILABLE);
            }
            // The epoch is read inside the same locked transaction that
            // verified the hash, so a reset cannot slip between the check and
            // the value this session stores.
            session.put("admin_id", admin_id);
            session.put("admin_epoch", session_epoch);
            session.put("last_seen", now_seconds());
            api_response(StatusCode::OK, json!({ "authenticated": true }))
        }
        Ok(Authenticated::Rejected) => error(StatusCode::UNAUTHORIZED, CREDENTIALS_WRONG),
        Ok(Authenticated::Blocked { retry_after }) => {
            let (status, mut headers, body) =
                error(StatusCode::TOO_MANY_REQUESTS, TOO_MANY_ATTEMPTS);
            headers.insert(
                "retry-after",
                axum::http::HeaderValue::from_str(&retry_after.to_string())
                    .expect("a decimal header"),
            );
            (status, headers, body)
        }
        Err(_) => error(StatusCode::SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE),
    }
}

pub async fn logout(session: Session) -> (StatusCode, HeaderMap, Json<Value>) {
    if session.invalidate().is_err() {
        return error(StatusCode::INTERNAL_SERVER_ERROR, SERVICE_UNAVAILABLE);
    }
    api_response(StatusCode::OK, json!({ "authenticated": false }))
}

/// The authenticated flag for `GET /api/session.php`, expiring idle sessions
/// and rejecting sessions opened before the admin's password was reset.
pub async fn authenticated(session: &Session) -> bool {
    let admin: Option<i64> = session.get("admin_id");
    let last_seen: Option<i64> = session.get("last_seen");
    let active = match (admin, last_seen) {
        (Some(_), Some(last_seen)) => now_seconds().saturating_sub(last_seen) < 1_800,
        _ => false,
    };
    if active && let Some(admin_id) = admin {
        let stored: Option<i64> = session.get("admin_epoch");
        let current: Option<i64> =
            db::query!("SELECT session_epoch FROM admins WHERE id = {admin_id}")
                .select_as::<EpochRow>()
                .await
                .ok()
                .and_then(|mut rows| rows.pop())
                .map(|row| row.session_epoch);
        if current.is_some() && current == stored {
            // The window slides on activity, as PHP refreshes `last_seen`.
            session.put("last_seen", now_seconds());
            return true;
        }
    }
    if session.exists("admin_id") {
        session.flush();
        let _ = session.regenerate();
    }
    false
}

async fn authenticate(
    tx: &mut AnyTransaction<'_>,
    bucket: &str,
    username: &str,
    secret: &str,
) -> laravel::Result<Authenticated> {
    db::query!(
        tx,
        "INSERT IGNORE INTO login_attempts (bucket, attempts, window_start)
         VALUES ({bucket}, 0, UTC_TIMESTAMP())"
    )
    .insert()
    .await?;

    let window = load_window(tx, bucket).await?;
    let attempt = evaluate(window);
    let mut attempts = window;
    if let LoginDecision::Allow { reset: true } = attempt {
        db::query!(
            tx,
            "UPDATE login_attempts SET attempts = 0, window_start = UTC_TIMESTAMP()
             WHERE bucket = {bucket}"
        )
        .statement()
        .await?;
        attempts = Some(LoginWindow {
            attempts: 0,
            age_seconds: 0,
        });
    }

    if let LoginDecision::Blocked { retry_after } = attempt {
        return Ok(Authenticated::Blocked { retry_after });
    }

    let mut rows: Vec<AdminRow> = db::query!(
        tx,
        "SELECT id, password_hash, session_epoch FROM admins WHERE username = {username} FOR UPDATE"
    )
    .select_as::<AdminRow>()
    .await?;
    let admin = rows.pop();

    // A missing username still pays for one full bcrypt operation. The input is
    // truncated to bcrypt's 72-byte limit first, so an over-long password costs
    // the same whether or not the account exists and no timing difference
    // reveals valid usernames.
    let matches = match &admin {
        Some(admin) => laravel::hash::check(secret, &admin.password_hash).await,
        None => {
            let _ = laravel::hash::make(bcrypt_prefix(secret)).await;
            false
        }
    };

    match admin {
        Some(admin) if matches => {
            db::query!(tx, "DELETE FROM login_attempts WHERE bucket = {bucket}")
                .statement()
                .await?;
            Ok(Authenticated::Success {
                id: admin.id,
                session_epoch: admin.session_epoch,
            })
        }
        _ => {
            let counted = next_attempts(attempts);
            db::query!(
                tx,
                "UPDATE login_attempts SET attempts = {counted} WHERE bucket = {bucket}"
            )
            .statement()
            .await?;
            Ok(Authenticated::Rejected)
        }
    }
}

async fn load_window(
    tx: &mut AnyTransaction<'_>,
    bucket: &str,
) -> laravel::Result<Option<LoginWindow>> {
    #[derive(Debug, FromRow)]
    struct WindowRow {
        attempts: u32,
        age: i64,
    }

    let mut rows: Vec<WindowRow> = db::query!(
        tx,
        "SELECT attempts, TIMESTAMPDIFF(SECOND, window_start, UTC_TIMESTAMP()) AS age
         FROM login_attempts WHERE bucket = {bucket} FOR UPDATE"
    )
    .select_as::<WindowRow>()
    .await?;

    Ok(rows.pop().map(|row| LoginWindow {
        attempts: row.attempts,
        age_seconds: row.age.max(0) as u64,
    }))
}

/// The first 72 bytes of a password, cut on a character boundary.
fn bcrypt_prefix(secret: &str) -> &str {
    if secret.len() <= 72 {
        return secret;
    }
    let mut end = 72;
    while end > 0 && !secret.is_char_boundary(end) {
        end -= 1;
    }
    &secret[..end]
}

fn credentials(input: &Value) -> Option<(String, String)> {
    let username = input.get("username")?.as_str()?;
    let secret = input.get("password")?.as_str()?;
    if username.len() > 80 || secret.len() > 1_024 {
        return None;
    }
    Some((username.to_owned(), secret.to_owned()))
}

fn bucket_for(ip: std::net::IpAddr) -> String {
    let digest = Sha256::digest(ip.to_string().as_bytes());
    to_hex(&digest)
}

fn to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(char::from_digit(u32::from(byte >> 4), 16).expect("nibble"));
        out.push(char::from_digit(u32::from(byte & 0x0f), 16).expect("nibble"));
    }
    out
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0)
}

fn is_json(content_type: Option<&str>) -> bool {
    content_type
        .map(|value| {
            value
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case("application/json")
        })
        .unwrap_or(false)
}

async fn read_body(body: axum::body::Body) -> Result<axum::body::Bytes, ()> {
    use http_body_util::BodyExt;
    http_body_util::Limited::new(body, BODY_LIMIT)
        .collect()
        .await
        .map(|collected| collected.to_bytes())
        .map_err(|_| ())
}

fn json_body(body: &[u8]) -> Result<Value, (StatusCode, &'static str)> {
    let value: Value =
        serde_json::from_slice(body).map_err(|_| (StatusCode::BAD_REQUEST, "JSON tidak valid."))?;
    if !value.is_object() {
        return Err((StatusCode::BAD_REQUEST, "Objek JSON diperlukan."));
    }
    Ok(value)
}

fn error(status: StatusCode, message: &str) -> (StatusCode, HeaderMap, Json<Value>) {
    api_response(status, json!({ "error": message }))
}
