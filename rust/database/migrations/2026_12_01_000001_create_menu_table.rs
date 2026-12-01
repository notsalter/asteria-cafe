use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.query(
        "CREATE TABLE menu (
            id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            description VARCHAR(500) NOT NULL,
            category VARCHAR(30) NOT NULL,
            price INT UNSIGNED NOT NULL,
            available BOOLEAN NOT NULL DEFAULT TRUE,
            CHECK (price BETWEEN 1000 AND 1000000)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    )
    .statement()
    .await?;

    Ok(())
}
