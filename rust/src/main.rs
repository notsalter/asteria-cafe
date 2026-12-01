#[path = "../database/seeders.rs"]
pub mod seeders;

fn main() -> std::process::ExitCode {
    asteria_cafe_rust::app::configure().run()
}
