<?php
declare(strict_types=1);
require dirname(__DIR__, 2) . '/src/http.php';
$method = api_start(['GET', 'PATCH']);
if ($method === 'PATCH') {
    require_admin();
    $input = body();
    $id = $input['id'] ?? null;
    $price = $input['price'] ?? null;
    $available = $input['available'] ?? null;
    if (!is_string($id) || !preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $id) || !is_int($price) || $price < 1000 || $price > 1000000 || !is_bool($available)) fail('Menu, harga, atau ketersediaan tidak valid.', 422);
    $pdo = database();
    $query = $pdo->prepare('SELECT id FROM menu WHERE id=?');
    $query->execute([$id]);
    if (!$query->fetch()) fail('Menu tidak ditemukan.', 404);
    $update = $pdo->prepare('UPDATE menu SET price=?,available=? WHERE id=?');
    $update->execute([$price, (int) $available, $id]);
}
$items = database()->query('SELECT id,name,description,category,price,available FROM menu ORDER BY FIELD(category,\'Kopi\',\'Non-kopi\',\'Makanan\',\'Manis\'), id')->fetchAll();
foreach ($items as &$item) {
    $item['price'] = (int) $item['price'];
    $item['available'] = (bool) $item['available'];
}
unset($item);
respond(['items' => $items, 'tax_rate' => 0.1, 'demo' => true]);
