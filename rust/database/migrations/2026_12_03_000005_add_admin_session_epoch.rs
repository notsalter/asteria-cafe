use laravel::db::{AnyTransaction, FromRow};

#[derive(Debug, FromRow)]
struct ColumnCount {
    total: i64,
}

/// Bumped whenever an administrator's password is reset, so sessions opened
/// before the reset stop authenticating. The guard keeps a retried migration
/// from failing on a column that already exists.
pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    let mut rows: Vec<ColumnCount> = tx
        .query(
            "SELECT COUNT(*) AS total FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'admins'
               AND COLUMN_NAME = 'session_epoch'",
        )
        .select_as::<ColumnCount>()
        .await?;

    if rows.pop().is_none_or(|row| row.total == 0) {
        tx.query("ALTER TABLE admins ADD COLUMN session_epoch INT UNSIGNED NOT NULL DEFAULT 0")
            .statement()
            .await?;
    }

    Ok(())
}
