<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/src/config.php';
try {
    $pdo = database();
    // DDL is restartable; MySQL implicitly commits DDL. Seed is one transaction.
    $pdo->exec(file_get_contents(dirname(__DIR__) . '/database/001_schema.sql'));
    $items = json_decode(file_get_contents(dirname(__DIR__) . '/data/menu.json'), true, 32, JSON_THROW_ON_ERROR);
    $pdo->beginTransaction();
    $insert = $pdo->prepare('INSERT IGNORE INTO menu (id,name,description,category,price,available) VALUES (?,?,?,?,?,?)');
    foreach ($items as $item) $insert->execute([$item['id'], $item['name'], $item['description'], $item['category'], $item['price'], (int) $item['available']]);
    $pdo->commit();
    echo "Migration complete; existing menu edits preserved.\n";
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    fwrite(STDERR, "Migration failed: " . $e->getMessage() . "\n");
    exit(1);
}
