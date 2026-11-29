<?php
declare(strict_types=1);
require dirname(__DIR__, 2) . '/src/http.php';
$method = api_start(['POST', 'DELETE']);
if ($method === 'DELETE') {
    $_SESSION = [];
    session_regenerate_id(true);
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    respond(['authenticated' => false]);
}
$input = body();
$username = $input['username'] ?? null;
$password = $input['password'] ?? null;
if (!is_string($username) || !is_string($password) || strlen($username) > 80 || strlen($password) > 1024) fail('Kredensial tidak valid.', 422);
$pdo = database();
$bucket = hash('sha256', $_SERVER['REMOTE_ADDR'] ?? 'unknown');
$pdo->beginTransaction();
$insert = $pdo->prepare('INSERT IGNORE INTO login_attempts (bucket,attempts,window_start) VALUES (?,0,UTC_TIMESTAMP())');
$insert->execute([$bucket]);
$stmt = $pdo->prepare('SELECT attempts,TIMESTAMPDIFF(SECOND,window_start,UTC_TIMESTAMP()) AS age FROM login_attempts WHERE bucket=? FOR UPDATE');
$stmt->execute([$bucket]);
$attempt = $stmt->fetch();
if ((int) $attempt['age'] >= 900) {
    $reset = $pdo->prepare('UPDATE login_attempts SET attempts=0,window_start=UTC_TIMESTAMP() WHERE bucket=?');
    $reset->execute([$bucket]);
    $attempt = ['attempts' => 0, 'age' => 0];
}
if ((int) $attempt['attempts'] >= 5) {
    $pdo->commit();
    header('Retry-After: ' . max(1, 900 - (int) $attempt['age']));
    fail('Terlalu banyak percobaan. Coba lagi nanti.', 429);
}
$stmt = $pdo->prepare('SELECT id,password_hash FROM admins WHERE username=?');
$stmt->execute([$username]);
$admin = $stmt->fetch();
// Use an expensive comparison even when the username does not exist.
$hash = $admin['password_hash'] ?? '$2y$12$ZSkQdpPTf2eVtxPrH47zbu6lpBd75PbB7TWHrjI3H677Xl8YP6NfC';
if (!password_verify($password, $hash) || !$admin) {
    $increment = $pdo->prepare('UPDATE login_attempts SET attempts=attempts+1 WHERE bucket=?');
    $increment->execute([$bucket]);
    $pdo->commit();
    fail('Nama pengguna atau kata sandi salah.', 401);
}
$reset = $pdo->prepare('DELETE FROM login_attempts WHERE bucket=?');
$reset->execute([$bucket]);
$pdo->commit();
session_regenerate_id(true);
$_SESSION['admin_id'] = (int) $admin['id'];
$_SESSION['last_seen'] = time();
respond(['authenticated' => true]);
