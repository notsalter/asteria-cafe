use laravel::db::AnyTransaction;

/// Bumped whenever an administrator's password is reset, so sessions opened
/// before the reset stop authenticating.
pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.query(
        "ALTER TABLE admins ADD COLUMN session_epoch INT UNSIGNED NOT NULL DEFAULT 0",
    )
    .statement()
    .await?;

    Ok(())
}
