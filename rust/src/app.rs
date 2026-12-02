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
            let default_connection = config.database.default.clone();
            if let Some(connection) = config.database.connections.get_mut(&default_connection) {
                connection.acquire_timeout = Duration::from_secs(3).into();
            }
        })
}
