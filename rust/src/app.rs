use std::time::Duration;

use laravel::Application;
use laravel::foundation::ApplicationBuilder;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_routing(|routing, _| {
            routing.api(crate::routes::api::routes).health("/up");
        })
        .with_migrations(laravel::db::migrations!("database/migrations"))
        .with_seeders(|seeders, _| {
            seeders.discover(env!("CARGO_CRATE_NAME"));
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
