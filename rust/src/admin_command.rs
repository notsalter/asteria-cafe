//! Administrator provisioning for the Rust runtime, replacing the retired
//! `bin/create-admin.php` helper.

use laravel::console::{Console, clap};
use laravel::db;
use laravel::hash;

/// Create an administrator who can sign in at /admin.html.
#[derive(clap::Parser)]
#[command(
    name = "admin:create",
    about = "Create or update an administrator account"
)]
pub struct CreateAdmin {
    /// The administrator's user name (1-80 characters).
    pub username: String,
}

#[laravel::console::command]
impl CreateAdmin {
    async fn handle(self, console: &mut Console) -> laravel::Result<()> {
        let username = self.username;
        if username.is_empty() || username.len() > 80 {
            console.error("Nama pengguna harus 1-80 karakter.");
            return Ok(());
        }

        let secret = console
            .password("Kata sandi admin (minimal 8 karakter)")
            .required(true)
            .await?;
        if secret.len() < 8 {
            console.error("Kata sandi minimal 8 karakter.");
            return Ok(());
        }

        let password_hash = hash::make(&secret).await?.into_string();
        db::query!(
            "INSERT INTO admins (username, password_hash) VALUES ({username}, {password_hash})
             ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)"
        )
        .insert()
        .await?;

        console.success(format!("Admin `{username}` disimpan."));
        Ok(())
    }
}
