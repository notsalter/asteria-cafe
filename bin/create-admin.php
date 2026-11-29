<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/src/config.php';
$username = $argv[1] ?? '';
if (!preg_match('/^[A-Za-z0-9_.-]{3,80}$/D', $username)) {
    fwrite(STDERR, "Usage: php bin/create-admin.php USERNAME (password on stdin, 12–72 bytes)\n");
    exit(1);
}
$interactive = function_exists('stream_isatty') && stream_isatty(STDIN);
if ($interactive) {
    fwrite(STDERR, 'Password: ');
    system('stty -echo');
}
try { $password = rtrim(fgets(STDIN, 1024) ?: '', "\r\n"); }
finally { if ($interactive) { system('stty echo'); fwrite(STDERR, "\n"); } }
if (strlen($password) < 12 || strlen($password) > 72 || str_contains($password, "\0")) {
    fwrite(STDERR, "Password must be 12–72 bytes. No administrator created.\n");
    exit(1);
}
try {
    $stmt = database()->prepare('INSERT INTO admins (username,password_hash) VALUES (?,?)');
    $stmt->execute([$username, password_hash($password, PASSWORD_DEFAULT)]);
    echo "Administrator created.\n";
} catch (Throwable $e) {
    fwrite(STDERR, "Administrator creation failed; check database and unique username.\n");
    exit(1);
}
