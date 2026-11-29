<?php
declare(strict_types=1);
require dirname(__DIR__, 2) . '/src/http.php';
require dirname(__DIR__, 2) . '/src/orders.php';
$method = api_start(['GET', 'POST', 'PATCH']);
if ($method === 'PATCH') {
    require_admin();
    $input = body();
    $id = $input['id'] ?? null;
    $status = $input['status'] ?? null;
    if (!is_string($id) || !preg_match('/^[a-f0-9]{32}$/D', $id)) fail('ID pesanan tidak valid.', 422);
    if (!is_string($status)) fail('Status tidak valid.', 422);
    $pdo = database();
    try {
        $pdo->beginTransaction();
        $query = $pdo->prepare('SELECT * FROM orders WHERE id=? FOR UPDATE');
        $query->execute([$id]);
        $row = $query->fetch();
        if (!$row) { $pdo->rollBack(); fail('Pesanan tidak ditemukan.', 404); }
        $transitions = ['received' => ['preparing', 'cancelled'], 'preparing' => ['ready', 'cancelled'], 'ready' => ['completed', 'cancelled'], 'completed' => [], 'cancelled' => []];
        if (!in_array($status, $transitions[$row['status']], true)) {
            $pdo->rollBack();
            fail('Perubahan status tidak diizinkan.', 409);
        }
        $update = $pdo->prepare('UPDATE orders SET status=? WHERE id=?');
        $update->execute([$status, $id]);
        $row['status'] = $status;
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    respond(['order' => order_view($pdo, $row)]);
}
if ($method === 'POST') create_order(database(), body());
$id = $_GET['id'] ?? null;
if ($id === null) {
    require_admin();
    $pdo = database();
    $rows = $pdo->query('SELECT * FROM orders ORDER BY created_at DESC,id DESC')->fetchAll();
    respond(['orders' => array_map(fn($row) => order_view($pdo, $row), $rows)]);
}
$token = $_SERVER['HTTP_X_RECEIPT_TOKEN'] ?? '';
if (empty($_SESSION['admin_id']) && (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/D', $token))) fail('Akses struk ditolak.', 403);
if (!is_string($id) || !preg_match('/^[a-f0-9]{32}$/D', $id)) fail('Pesanan tidak ditemukan.', 404);
$pdo = database();
$query = $pdo->prepare('SELECT * FROM orders WHERE id=?');
$query->execute([$id]);
$row = $query->fetch();
if (empty($_SESSION['admin_id']) && (!$row || !hash_equals($row['receipt_token'], $token))) fail('Akses struk ditolak.', 403);
if (!$row) fail('Pesanan tidak ditemukan.', 404);
respond(['order' => order_view($pdo, $row)]);
