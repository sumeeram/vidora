mod commands;
mod convert;
mod db;
mod paths;
mod queue;
mod types;
mod ytdlp;

use parking_lot::Mutex;
use rusqlite::Connection;
use tauri::Manager;

pub struct AppState {
    pub db: Mutex<Connection>,
    pub queue: Mutex<queue::QueueState>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be first: a second launch focuses the running window instead.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let output = paths::default_output_dir(app.handle());
            let _ = std::fs::create_dir_all(&output);
            let conn = db::open(app.handle(), &output.to_string_lossy())
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            let settings = db::load_settings(&conn).unwrap_or_else(|_| {
                types::Settings::with_output_dir(output.to_string_lossy().to_string())
            });
            let mut queue_state = queue::QueueState::default();
            queue_state.concurrency = settings.concurrency.clamp(1, 4);
            queue_state.jobs = db::load_queue(&conn);
            app.manage(AppState {
                db: Mutex::new(conn),
                queue: Mutex::new(queue_state),
            });
            queue::spawn_scheduler(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::sidecar_status,
            commands::fetch_info,
            commands::enqueue,
            commands::enqueue_batch,
            convert::inspect_media,
            convert::enqueue_conversions,
            commands::get_queue,
            commands::pause_job,
            commands::resume_job,
            commands::cancel_job,
            commands::retry_job,
            commands::move_job,
            commands::pause_all,
            commands::resume_all,
            commands::remove_jobs,
            commands::get_history,
            commands::clear_history,
            commands::delete_history,
            commands::get_favorites,
            commands::toggle_favorite,
            commands::is_favorite,
            commands::engine_version,
            commands::update_ytdlp,
            commands::reveal_path,
            commands::open_path,
            commands::default_folder
        ])
        .build(tauri::generate_context!())
        .expect("error while running Vidora")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                queue::shutdown(app);
            }
        });
}
