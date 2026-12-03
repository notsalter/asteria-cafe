#[path = "../database/seeders.rs"]
pub mod seeders;

fn main() -> std::process::ExitCode {
    if let Err(message) = asteria_cafe_rust::app::assert_public_is_safe() {
        eprintln!("refusing to start: {message}");
        return std::process::ExitCode::FAILURE;
    }
    asteria_cafe_rust::app::configure().run()
}
