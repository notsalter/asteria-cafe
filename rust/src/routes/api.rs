use laravel::http::Method;
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.get("/menu.php", crate::menu::index);
    route
        .get("/session.php", crate::session_api::show)
        .middleware(laravel::session::StartSession);
    route
        .post("/orders.php", crate::orders::create)
        .middleware(laravel::session::StartSession)
        .middleware(crate::security::VerifyCsrfToken);
    route.get("/orders.php", crate::orders::show);
    route.on(
        &[
            Method::HEAD,
            Method::OPTIONS,
            Method::PUT,
            Method::DELETE,
            Method::PATCH,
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
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::PATCH,
            Method::TRACE,
            Method::CONNECT,
        ],
        "/menu.php",
        crate::menu::method_not_allowed,
    );
}
