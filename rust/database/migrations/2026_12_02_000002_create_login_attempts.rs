use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.query(
        "CREATE TABLE IF NOT EXISTS login_attempts (
            bucket CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
            attempts INT UNSIGNED NOT NULL DEFAULT 0,
            window_start DATETIME NOT NULL,
            CHECK (attempts <= 1000)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    )
    .statement()
    .await?;

    Ok(())
}
