use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.query(
        "CREATE TABLE IF NOT EXISTS orders (
            id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
            customer_name VARCHAR(80) NOT NULL,
            order_type ENUM('dine-in','takeaway') NOT NULL,
            table_number TINYINT UNSIGNED NULL,
            subtotal INT UNSIGNED NOT NULL,
            tax INT UNSIGNED NOT NULL,
            total INT UNSIGNED NOT NULL,
            status ENUM('received','preparing','ready','completed','cancelled') NOT NULL DEFAULT 'received',
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            receipt_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
            idempotency_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
            request_fingerprint VARCHAR(4000) NOT NULL,
            CHECK (table_number IS NULL OR table_number BETWEEN 1 AND 50),
            CHECK (total = subtotal + tax)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    )
    .statement()
    .await?;

    tx.query(
        "CREATE TABLE IF NOT EXISTS order_items (
            order_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
            menu_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
            name VARCHAR(120) NOT NULL,
            price INT UNSIGNED NOT NULL,
            quantity TINYINT UNSIGNED NOT NULL,
            PRIMARY KEY (order_id, menu_id),
            FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
            FOREIGN KEY (menu_id) REFERENCES menu(id),
            CHECK (quantity BETWEEN 1 AND 20)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    )
    .statement()
    .await?;

    Ok(())
}
