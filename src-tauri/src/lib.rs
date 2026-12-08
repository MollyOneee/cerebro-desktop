mod engine;
mod voice;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(engine::Engine::new())
        .setup(|app| {
            engine::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine::engine_request,
            voice::voice_token
        ])
        .build(tauri::generate_context!())
        .expect("failed to build cerebro")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<engine::Engine>().stop();
            }
        });
}
