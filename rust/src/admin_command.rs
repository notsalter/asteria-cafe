//! Administrator provisioning for the Rust runtime, replacing the retired
//! `bin/create-admin.php` helper.

use laravel::console::{Console, clap};
use laravel::db;
use laravel::hash;

/// Create or reset an administrator who can sign in at /admin.html.
///
/// The command upserts: an existing user name keeps its row and gets the new
/// password. Sessions that are already signed in stay valid until they expire
/// or are signed out, so reset a password and then sign that admin out.
#[derive(clap::Parser)]
#[command(
    name = "admin:create",
    about = "Create or reset an administrator account"
)]
pub struct CreateAdmin {
    /// The administrator's user name (3-80 of A-Z a-z 0-9 _ . -).
    pub username: String,
}

/// The user name contract the retired helper enforced and the schema expects.
fn valid_username(username: &str) -> bool {
    (3..=80).contains(&username.len())
        && username
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

#[laravel::console::command]
impl CreateAdmin {
    async fn handle(self, console: &mut Console) -> laravel::Result<()> {
        let username = self.username;
        if !valid_username(&username) {
            console.error("Nama pengguna harus 3-80 karakter A-Z, a-z, 0-9, _, . atau -.");
            return Err(laravel::Error::new(
                422,
                std::io::Error::other("invalid administrator user name"),
            ));
        }

        let secret = console
            .password("Kata sandi admin (12-72 byte)")
            .required(true)
            .validate(|secret| {
                if (12..=72).contains(&secret.len()) && !secret.contains('\0') {
                    Ok(())
                } else {
                    Err("Kata sandi harus 12-72 byte tanpa byte NUL.")
                }
            })
            .await?;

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

#[cfg(test)]
mod tests {
    use super::valid_username;

    #[test]
    fn the_user_name_contract_matches_the_schema() {
        assert!(valid_username("admin"));
        assert!(valid_username("manager.satu_dua-tiga"));
        assert!(!valid_username("ab"));
        assert!(!valid_username(&"a".repeat(81)));
        assert!(!valid_username("ad min"));
        assert!(!valid_username("admin;drop"));
        assert!(!valid_username("admin\n"));
    }
}
