<?php
declare(strict_types=1);

// Environment wins over the optional, explicitly selected private config file.
$envFile = getenv('ASTERIA_ENV_FILE') ?: dirname(__DIR__) . '/.env';
if (is_file($envFile)) {
    foreach (file($envFile, FILE_IGNORE_NEW_LINES) as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#')) continue;
        if (!str_contains($line, '=')) throw new RuntimeException('Invalid environment file');
        [$key, $value] = explode('=', $line, 2);
        $key = trim($key);
        if (!preg_match('/^[A-Z][A-Z0-9_]*$/D', $key)) throw new RuntimeException('Invalid environment key');
        if (getenv($key) === false) putenv($key . '=' . trim(trim($value), "\"'"));
    }
}

function database(): PDO
{
    static $pdo;
    if ($pdo instanceof PDO) return $pdo;
    foreach (['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'] as $key) {
        if (getenv($key) === false || getenv($key) === '') throw new RuntimeException('Database configuration incomplete');
    }
    $host = getenv('DB_HOST');
    $name = getenv('DB_NAME');
    $port = getenv('DB_PORT');
    if (!preg_match('/^[a-zA-Z0-9_.:-]+$/D', $host) || !preg_match('/^[a-zA-Z0-9_]+$/D', $name) || !ctype_digit($port)) {
        throw new RuntimeException('Invalid database configuration');
    }
    $pdo = new PDO("mysql:host=$host;port=$port;dbname=$name;charset=utf8mb4", getenv('DB_USER'), getenv('DB_PASSWORD'), [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 3,
    ]);
    $pdo->exec("SET time_zone = '+00:00'");
    return $pdo;
}
