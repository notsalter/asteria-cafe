<?php
declare(strict_types=1);
require_once __DIR__ . '/config.php';

function respond(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $message, int $status): never
{
    respond(['error' => $message], $status);
}

function api_start(array $methods): string
{
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    ini_set('display_errors', '0');
    set_exception_handler(function (Throwable $e): void {
        error_log('Asteria API failure: ' . get_class($e));
        respond(['error' => 'Layanan sementara tidak tersedia. Silakan coba lagi.'], 503);
    });
    $method = $_SERVER['REQUEST_METHOD'];
    if (!in_array($method, $methods, true)) {
        header('Allow: ' . implode(', ', $methods));
        fail('Metode tidak diizinkan.', 405);
    }
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    session_name('asteria_session');
    session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Strict']);
    session_start();
    if (isset($_SESSION['last_seen']) && time() - $_SESSION['last_seen'] > 1800) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    $_SESSION['last_seen'] = time();
    $_SESSION['csrf_token'] ??= bin2hex(random_bytes(32));
    if (!in_array($method, ['GET', 'HEAD'], true)) {
        $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
        if (!is_string($token) || !hash_equals($_SESSION['csrf_token'], $token)) fail('Token CSRF tidak valid.', 403);
    }
    return $method;
}

function body(): array
{
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') fail('Gunakan application/json.', 415);
    $raw = file_get_contents('php://input', false, null, 0, 65537);
    if (strlen($raw) > 65536) fail('Permintaan terlalu besar.', 413);
    try { $value = json_decode($raw, false, 32, JSON_THROW_ON_ERROR); }
    catch (JsonException) { fail('JSON tidak valid.', 400); }
    if (!$value instanceof stdClass) fail('Objek JSON diperlukan.', 400);
    return (array) $value;
}

function require_admin(): void
{
    if (empty($_SESSION['admin_id'])) fail('Silakan masuk sebagai admin.', 401);
}
