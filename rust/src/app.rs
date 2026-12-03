use std::time::Duration;

use laravel::Application;
use laravel::foundation::ApplicationBuilder;

/// Refuse to serve a `public` tree that contains a symlink: the static file
/// server follows links, so a single link would expose files outside `public`.
///
/// The check runs against the resolved configuration inside the boot hook, so
/// it sees the same base path the static server uses even when `APP_BASE_PATH`
/// comes from a `.env` file rather than the process environment.
pub fn assert_public_is_safe(base: &std::path::Path) -> Result<(), laravel::Error> {
    let public = base.join("public");
    let fail = |message: String| {
        laravel::Error::new(
            laravel::http::StatusCode::INTERNAL_SERVER_ERROR,
            std::io::Error::other(message),
        )
    };

    match std::fs::symlink_metadata(&public) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            return Err(fail("public must not be a symlink".to_owned()));
        }
        Ok(metadata) if metadata.is_dir() => {}
        _ => {
            return Err(fail(format!(
                "public directory is missing at {}",
                public.display()
            )));
        }
    }

    scan_for_symlinks(&public).map_err(fail)
}

fn scan_for_symlinks(directory: &std::path::Path) -> Result<(), String> {
    for entry in std::fs::read_dir(directory).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let file_type = entry.file_type().map_err(|error| error.to_string())?;
        if file_type.is_symlink() {
            return Err(format!("public contains a symlink: {}", path.display()));
        }
        if file_type.is_dir() {
            scan_for_symlinks(&path)?;
        }
    }
    Ok(())
}

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_routing(|routing, _| {
            routing.api(crate::routes::api::routes).health("/up");
        })
        .with_migrations(laravel::db::migrations!("database/migrations"))
        .with_commands(|commands, _| {
            commands.add::<crate::admin_command::CreateAdmin>();
        })
        .with_seeders(|seeders, _| {
            seeders.discover(env!("CARGO_CRATE_NAME"));
        })
        .booted(|_app| async move {
            let config = laravel::config::config();
            assert_public_is_safe(&config.app.base_path)
        })
        .with_middleware(|middleware, _| {
            // The static fallback must never answer a non-canonical path: the
            // retained PHP endpoints live under public/api and would be served
            // as source.
            middleware.prepend(crate::canonical::CanonicalPaths);
        })
        .with_config(|config, _| {
            // The retained PHP app answers same-origin requests only and sends
            // no CORS headers; do not expose the API cross-origin by default.
            config.cors.paths.clear();
            // Match the retained PHP session policy: a server-side store, the
            // `asteria_session` cookie, thirty idle minutes, and a session
            // cookie that disappears when the browser closes.
            config.session.driver = laravel::config::session::Driver::Database;
            config.session.cookie = crate::security::SESSION_COOKIE.to_owned();
            config.session.lifetime = Duration::from_secs(1_800).into();
            config.session.expire_on_close = true;
            config.session.http_only = true;
            config.session.same_site = laravel::cookie::SameSite::Strict;
            let default_connection = config.database.default.clone();
            if let Some(connection) = config.database.connections.get_mut(&default_connection) {
                connection.acquire_timeout = Duration::from_secs(3).into();
            }
        })
}
