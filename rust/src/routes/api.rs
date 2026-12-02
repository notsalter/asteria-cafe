use laravel::http::Method;
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.get("/menu.php", crate::menu::index);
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
