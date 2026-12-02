use laravel::http::Method;
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.get("/menu.php", crate::menu::index);
    route
        .patch("/menu.php", crate::menu::update)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::StrictSession)
        .middleware(crate::security::VerifyCsrfToken);
    route
        .get("/session.php", crate::session_api::show)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::StrictSession);
    route
        .post("/orders.php", crate::orders::create)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::StrictSession)
        .middleware(crate::security::VerifyCsrfToken);
    route
        .get("/orders.php", crate::orders::show)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::StrictSession);
    route
        .patch("/orders.php", crate::orders::patch)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::StrictSession)
        .middleware(crate::security::VerifyCsrfToken);
    route
        .post("/auth.php", crate::auth::login)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::StrictSession)
        .middleware(crate::security::VerifyCsrfToken);
    route
        .delete("/auth.php", crate::auth::logout)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::StrictSession)
        .middleware(crate::security::VerifyCsrfToken);
    route.on(
        &[
            Method::HEAD,
            Method::OPTIONS,
            Method::PUT,
            Method::DELETE,
            Method::TRACE,
            Method::CONNECT,
        ],
        "/orders.php",
        crate::orders::method_not_allowed,
    );
    route.on(
        &[
            Method::HEAD,
            Method::OPTIONS,
            Method::GET,
            Method::PUT,
            Method::PATCH,
            Method::TRACE,
            Method::CONNECT,
        ],
        "/auth.php",
        crate::auth::method_not_allowed,
    );
    route.on(
        &[
            Method::HEAD,
            Method::OPTIONS,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::TRACE,
            Method::CONNECT,
        ],
        "/session.php",
        crate::session_api::method_not_allowed,
    );
    route.on(
        &[
            Method::HEAD,
            Method::OPTIONS,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::TRACE,
            Method::CONNECT,
        ],
        "/menu.php",
        crate::menu::method_not_allowed,
    );
}
