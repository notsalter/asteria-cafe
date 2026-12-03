//! Administrator provisioning for the Rust runtime, replacing the retired
//! `bin/create-admin.php` helper.

use std::path::{Path, PathBuf};

use laravel::console::{Console, clap};
use laravel::db;
use laravel::hash;

/// Create or reset an administrator who can sign in at /admin.html.
///
/// The command upserts: an existing user name keeps its row and gets the new
/// password, and its `session_epoch` is bumped so sessions opened before the
/// reset stop authenticating.
#[derive(clap::Parser)]
#[command(
    name = "admin:create",
    about = "Create or reset an administrator account"
)]
pub struct CreateAdmin {
    /// The administrator's user name (3-80 of A-Z a-z 0-9 _ . -).
    pub username: String,

    /// Read the password from this mode-0600 file instead of prompting, for
    /// scripted provisioning. The file is read once and never echoed.
    #[arg(long, value_name = "FILE")]
    pub password_file: Option<PathBuf>,
}

/// The user name contract the retired helper enforced and the schema expects.
fn valid_username(username: &str) -> bool {
    (3..=80).contains(&username.len())
        && username
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

/// Password policy: 12-72 bytes, no NUL. Bcrypt only reads the first 72 bytes,
/// so anything longer is refused instead of being silently truncated.
fn valid_password(secret: &str) -> bool {
    (12..=72).contains(&secret.len()) && !secret.contains('\0')
}

#[cfg(unix)]
fn read_private_password(path: &Path) -> laravel::Result<String> {
    use std::os::unix::fs::PermissionsExt;

    let metadata = std::fs::symlink_metadata(path)?;
    if !metadata.file_type().is_file() {
        return Err(laravel::Error::new(
            422,
            std::io::Error::other("the password file must be a regular file"),
        ));
    }
    if metadata.len() > 4096 {
        return Err(laravel::Error::new(
            422,
            std::io::Error::other("the password file must be at most 4 KiB"),
        ));
    }
    if metadata.permissions().mode() & 0o077 != 0 {
        return Err(laravel::Error::new(
            422,
            std::io::Error::other("the password file must be mode 0600"),
        ));
    }
    let bytes = std::fs::read(path)?;
    let text = String::from_utf8(bytes).map_err(|_| {
        laravel::Error::new(
            422,
            std::io::Error::other("the password file must be UTF-8"),
        )
    })?;
    Ok(text.trim_end_matches(['\r', '\n']).to_owned())
}

#[cfg(not(unix))]
fn read_private_password(path: &Path) -> laravel::Result<String> {
    let text = std::fs::read_to_string(path)?;
    Ok(text.trim_end_matches(['\r', '\n']).to_owned())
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

        let secret = match self.password_file {
            Some(path) => read_private_password(&path)?,
            None => {
                console
                    .password("Kata sandi admin (12-72 byte)")
                    .required(true)
                    .validate(|secret| {
                        if valid_password(secret) {
                            Ok(())
                        } else {
                            Err("Kata sandi harus 12-72 byte tanpa byte NUL.")
                        }
                    })
                    .await?
            }
        };
        if !valid_password(&secret) {
            console.error("Kata sandi harus 12-72 byte tanpa byte NUL.");
            return Err(laravel::Error::new(
                422,
                std::io::Error::other("invalid administrator password"),
            ));
        }

        let password_hash = hash::make(&secret).await?.into_string();
        db::query!(
            "INSERT INTO admins (username, password_hash) VALUES ({username}, {password_hash})
             AS new ON DUPLICATE KEY UPDATE
                 password_hash = new.password_hash,
                 session_epoch = session_epoch + 1"
        )
        .insert()
        .await?;

        console.success(format!(
            "Admin `{username}` disimpan; sesi admin itu tidak lagi berlaku."
        ));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{valid_password, valid_username};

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

    #[test]
    fn the_password_bounds_match_bcrypt() {
        assert!(valid_password("rahasia12345"));
        assert!(valid_password(&"a".repeat(72)));
        assert!(!valid_password(&"a".repeat(11)));
        assert!(!valid_password(&"a".repeat(73)));
        assert!(!valid_password("rahasia 1234\0"));
    }
}
