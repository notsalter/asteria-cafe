<?php
declare(strict_types=1);

function order_view(PDO $pdo, array $row): array
{
    $query = $pdo->prepare('SELECT menu_id AS id,name,price,quantity FROM order_items WHERE order_id=? ORDER BY menu_id');
    $query->execute([$row['id']]);
    $items = $query->fetchAll();
    foreach ($items as &$item) {
        $item['price'] = (int) $item['price'];
        $item['quantity'] = (int) $item['quantity'];
    }
    unset($item);
    return ['id' => $row['id'], 'customer_name' => $row['customer_name'], 'order_type' => $row['order_type'],
        'table_number' => $row['table_number'] === null ? null : (int) $row['table_number'], 'items' => $items,
        'subtotal' => (int) $row['subtotal'], 'tax' => (int) $row['tax'], 'total' => (int) $row['total'],
        'status' => $row['status'], 'created_at' => str_replace(' ', 'T', $row['created_at']) . 'Z',
        'receipt_token' => $row['receipt_token'], 'demo' => true];
}

function order_input(array $input): array
{
    $name = $input['customer_name'] ?? null;
    if (!is_string($name)) fail('Nama diperlukan.', 422);
    $name = preg_replace('/^\s+|\s+$/u', '', $name);
    if ($name === null || mb_strlen($name, 'UTF-8') < 1 || mb_strlen($name, 'UTF-8') > 80 || preg_match('/[\x00-\x1F\x7F]/u', $name)) fail('Nama harus berisi 1–80 karakter.', 422);
    $type = $input['order_type'] ?? null;
    if (!in_array($type, ['dine-in', 'takeaway'], true)) fail('Jenis pesanan tidak valid.', 422);
    $table = $input['table_number'] ?? null;
    if ($type === 'dine-in' && (!is_int($table) || $table < 1 || $table > 50)) fail('Nomor meja harus 1–50.', 422);
    if ($type === 'takeaway' && $table !== null) fail('Pesanan bawa pulang tidak memakai nomor meja.', 422);
    $key = $input['idempotency_key'] ?? null;
    if (!is_string($key) || !preg_match('/^[A-Za-z0-9_-]{16,128}$/D', $key)) fail('Kunci idempotensi tidak valid.', 422);
    $items = $input['items'] ?? null;
    if (!is_array($items) || !array_is_list($items) || count($items) < 1 || count($items) > 30) fail('Pesanan harus berisi 1–30 baris.', 422);
    $normal = [];
    foreach ($items as $item) {
        if (!$item instanceof stdClass) fail('Item tidak valid.', 422);
        $id = $item->id ?? null;
        $quantity = $item->quantity ?? null;
        if (!is_string($id) || !preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $id) || !is_int($quantity) || $quantity < 1 || $quantity > 20 || isset($normal[$id])) fail('Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat.', 422);
        $normal[$id] = ['id' => $id, 'quantity' => $quantity];
    }
    ksort($normal);
    return ['customer_name' => $name, 'order_type' => $type, 'table_number' => $table, 'items' => array_values($normal), 'idempotency_key' => $key];
}

function create_order(PDO $pdo, array $input): never
{
    $data = order_input($input);
    $hash = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    $find = $pdo->prepare('SELECT * FROM orders WHERE idempotency_key=?');
    $find->execute([$data['idempotency_key']]);
    if ($existing = $find->fetch()) {
        if (!hash_equals($existing['request_hash'], $hash)) fail('Kunci sudah digunakan untuk pesanan berbeda.', 409);
        respond(['order' => order_view($pdo, $existing)]);
    }
    try {
        $pdo->beginTransaction();
        $items = [];
        $subtotal = 0;
        $lookup = $pdo->prepare('SELECT id,name,price,available FROM menu WHERE id=? LOCK IN SHARE MODE');
        foreach ($data['items'] as $item) {
            $lookup->execute([$item['id']]);
            $menu = $lookup->fetch();
            if (!$menu || !$menu['available']) {
                $pdo->rollBack();
                fail('Menu tidak tersedia.', 422);
            }
            $items[] = ['id' => $menu['id'], 'name' => $menu['name'], 'price' => (int) $menu['price'], 'quantity' => $item['quantity']];
            $subtotal += (int) $menu['price'] * $item['quantity'];
        }
        $tax = intdiv($subtotal + 5, 10);
        $id = bin2hex(random_bytes(16));
        $token = bin2hex(random_bytes(32));
        $insert = $pdo->prepare('INSERT INTO orders (id,customer_name,order_type,table_number,subtotal,tax,total,receipt_token,idempotency_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)');
        $insert->execute([$id, $data['customer_name'], $data['order_type'], $data['table_number'], $subtotal, $tax, $subtotal + $tax, $token, $data['idempotency_key'], $hash]);
        $line = $pdo->prepare('INSERT INTO order_items (order_id,menu_id,name,price,quantity) VALUES (?,?,?,?,?)');
        foreach ($items as $item) $line->execute([$id, $item['id'], $item['name'], $item['price'], $item['quantity']]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        // A concurrent identical request may win the unique-key race.
        if ($e instanceof PDOException && ($e->errorInfo[1] ?? null) === 1062) {
            $find->execute([$data['idempotency_key']]);
            if ($existing = $find->fetch()) {
                if (!hash_equals($existing['request_hash'], $hash)) fail('Kunci sudah digunakan untuk pesanan berbeda.', 409);
                respond(['order' => order_view($pdo, $existing)]);
            }
        }
        throw $e;
    }
    $find->execute([$data['idempotency_key']]);
    respond(['order' => order_view($pdo, $find->fetch())], 201);
}
