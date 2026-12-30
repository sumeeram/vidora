use crate::db;
use crate::paths::{default_output_dir, missing_engine_hint, resolve_sidecar};
use crate::queue;
use crate::types::{
    EnqueueRequest, FavoriteItem, FormatSpec, HistoryItem, Job, JobOptions, JobStatus, MediaInfo,
    Settings, SidecarStatus,
};
use crate::ytdlp;
use chrono::Utc;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

#[tauri::command]
pub fn get_settings(state: State<'_, crate::AppState>) -> Result<Settings, String> {
    db::load_settings(&state.db.lock())
}

#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    let mut next = settings;
    next.concurrency = next.concurrency.clamp(1, 4);
    {
        let state = app.state::<crate::AppState>();
        db::save_settings(&state.db.lock(), &next)?;
    }
    queue::apply_settings(&app, &next);
    Ok(next)
}

#[tauri::command]
pub fn sidecar_status(app: AppHandle) -> SidecarStatus {
    let yt = resolve_sidecar(&app, "yt-dlp").ok();
    let ff = resolve_sidecar(&app, "ffmpeg").ok();
    let ready = yt.is_some() && ff.is_some();
    SidecarStatus {
        ready,
        yt_dlp: yt.map(|p| p.to_string_lossy().to_string()),
        ffmpeg: ff.map(|p| p.to_string_lossy().to_string()),
        message: if ready {
            "Engine ready".into()
        } else {
            missing_engine_hint().into()
        },
    }
}

#[tauri::command]
pub async fn fetch_info(app: AppHandle, url: String) -> Result<MediaInfo, String> {
    let url = url.trim().to_string();
    if !ytdlp::is_youtube(&url) {
        return Err("Paste a YouTube video, playlist, or channel link.".into());
    }
    let args = ytdlp::build_info_args(&app, &url);
    let (stdout, stderr, code) = ytdlp::run_ytdlp_collect(&app, args).await?;
    if code != 0 {
        let err = stderr
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("Could not read this link.");
        return Err(ytdlp::friendly_error(err));
    }
    let json = stdout
        .lines()
        .find(|line| line.starts_with('{'))
        .unwrap_or(&stdout);
    let info = ytdlp::parse_media_info(json, &url)?;
    if info.kind == "playlist" && info.entries.is_empty() {
        return Err("No downloadable videos were found at that link.".into());
    }
    Ok(info)
}

#[tauri::command]
pub fn enqueue(app: AppHandle, request: EnqueueRequest) -> Result<Job, String> {
    let job = build_job(&app, request)?;
    queue::enqueue(&app, vec![job.clone()]);
    Ok(job)
}

#[tauri::command]
pub fn enqueue_batch(app: AppHandle, requests: Vec<EnqueueRequest>) -> Result<Vec<Job>, String> {
    let jobs = requests
        .into_iter()
        .map(|request| build_job(&app, request))
        .collect::<Result<Vec<_>, _>>()?;
    queue::enqueue(&app, jobs.clone());
    Ok(jobs)
}

fn build_job(app: &AppHandle, request: EnqueueRequest) -> Result<Job, String> {
    if !ytdlp::is_youtube(&request.url) {
        return Err("Only YouTube links can be queued.".into());
    }
    let state = app.state::<crate::AppState>();
    let settings = db::load_settings(&state.db.lock())?;
    let mut options = request.options;
    if options.output_dir.trim().is_empty() {
        options.output_dir = settings.output_dir.clone();
    }
    if options.filename_template.trim().is_empty() {
        options.filename_template = settings.filename_template.clone();
    }
    if options.rate_limit.trim().is_empty() {
        options.rate_limit = settings.rate_limit.clone();
    }
    if options.sub_langs.trim().is_empty() {
        options.sub_langs = settings.sub_langs.clone();
    }
    if let Some(suffix) = name_suffix(&state, &request.video_id, &request.format, &options)? {
        options.filename_template = with_suffix(&options.filename_template, &suffix);
    }
    let title = if request.title.trim().is_empty() {
        request.url.clone()
    } else {
        request.title
    };
    Ok(Job {
        conversion: None,
        id: Uuid::new_v4().to_string(),
        url: request.url,
        title,
        thumbnail: request.thumbnail,
        channel: request.channel,
        video_id: request.video_id,
        format: request.format,
        status: JobStatus::Queued,
        progress: 0.0,
        stage: None,
        speed: None,
        eta: None,
        error: None,
        output_path: None,
        options,
        added_at: Utc::now().to_rfc3339(),
    })
}

/// yt-dlp skips a download when the target name exists, so a clip or a second
/// quality of the same video needs its own file name.
fn name_suffix(
    state: &crate::AppState,
    video_id: &Option<String>,
    format: &FormatSpec,
    options: &JobOptions,
) -> Result<Option<String>, String> {
    let (start, end) = (options.trim_start.trim(), options.trim_end.trim());
    let mut parts = Vec::new();
    if let (Some(id), true) = (video_id, format.kind != "audio") {
        let queued = state.queue.lock().jobs.iter().any(|j| {
            j.video_id.as_ref() == Some(id)
                && j.status != JobStatus::Cancelled
                && j.format.kind != "audio"
                && j.format.label != format.label
        });
        let saved = db::list_history(&state.db.lock())?.iter().any(|h| {
            h.video_id.as_ref() == Some(id)
                && h.filesize.is_some()
                && !h.filepath.as_deref().is_some_and(is_audio_file)
                && h.format_label.as_ref() != Some(&format.label)
        });
        if queued || saved {
            parts.push(format.label.clone());
        }
    }
    if !start.is_empty() || !end.is_empty() {
        let from = if start.is_empty() { "start" } else { start };
        let to = if end.is_empty() { "end" } else { end };
        parts.push(format!("clip {from}-{to}"));
    }
    Ok((!parts.is_empty()).then(|| parts.join(", ")))
}

fn is_audio_file(path: &str) -> bool {
    let path = path.to_lowercase();
    [".mp3", ".m4a", ".opus"].iter().any(|ext| path.ends_with(ext))
}

fn with_suffix(template: &str, suffix: &str) -> String {
    let safe = suffix
        .replace(':', ".")
        .replace(['/', '\\', '%', '"', '*', '?', '<', '>', '|'], "");
    match template.strip_suffix(".%(ext)s") {
        Some(stem) => format!("{stem} ({safe}).%(ext)s"),
        None => format!("{template} ({safe})"),
    }
}

#[tauri::command]
pub fn get_queue(state: State<'_, crate::AppState>) -> Vec<Job> {
    state.queue.lock().jobs.clone()
}

#[tauri::command]
pub fn pause_job(app: AppHandle, id: String) -> Result<(), String> {
    queue::pause_job(&app, &id)
}

#[tauri::command]
pub fn resume_job(app: AppHandle, id: String) -> Result<(), String> {
    queue::resume_job(&app, &id)
}

#[tauri::command]
pub fn cancel_job(app: AppHandle, id: String) -> Result<(), String> {
    queue::cancel_job(&app, &id)
}

#[tauri::command]
pub fn retry_job(app: AppHandle, id: String) -> Result<(), String> {
    queue::retry_job(&app, &id)
}

#[tauri::command]
pub fn move_job(app: AppHandle, id: String, to: String) -> Result<(), String> {
    queue::move_job(&app, &id, &to)
}

#[tauri::command]
pub fn pause_all(app: AppHandle) {
    queue::pause_all(&app)
}

#[tauri::command]
pub fn resume_all(app: AppHandle) {
    queue::resume_all(&app)
}

#[tauri::command]
pub fn remove_jobs(app: AppHandle, ids: Vec<String>) {
    queue::remove_jobs(&app, &ids)
}

#[tauri::command]
pub fn get_history(state: State<'_, crate::AppState>) -> Result<Vec<HistoryItem>, String> {
    db::list_history(&state.db.lock())
}

#[tauri::command]
pub fn clear_history(state: State<'_, crate::AppState>) -> Result<(), String> {
    db::clear_history(&state.db.lock())
}

/// Removes one library entry, optionally sending its file to the Recycle Bin.
#[tauri::command]
pub fn delete_history(
    state: State<'_, crate::AppState>,
    id: String,
    delete_file: bool,
) -> Result<(), String> {
    let db = state.db.lock();
    if delete_file {
        if let Some(path) = db::history_path(&db, &id)?.filter(|p| std::path::Path::new(p).is_file()) {
            trash::delete(&path).map_err(|e| format!("Could not delete the file: {e}"))?;
        }
    }
    db::delete_history(&db, &id)
}

#[tauri::command]
pub fn get_favorites(state: State<'_, crate::AppState>) -> Result<Vec<FavoriteItem>, String> {
    db::list_favorites(&state.db.lock())
}

#[tauri::command]
pub fn toggle_favorite(
    state: State<'_, crate::AppState>,
    url: String,
    title: String,
    thumbnail: Option<String>,
    channel: Option<String>,
    video_id: Option<String>,
) -> Result<bool, String> {
    let db = state.db.lock();
    if let Some(id) = db::find_favorite(&db, &url, video_id.as_deref())? {
        db::delete_favorite(&db, &id)?;
        return Ok(false);
    }
    db::insert_favorite(
        &db,
        &FavoriteItem {
            id: Uuid::new_v4().to_string(),
            video_id,
            title,
            channel,
            thumbnail,
            url,
            created_at: Utc::now().to_rfc3339(),
        },
    )?;
    Ok(true)
}

#[tauri::command]
pub fn is_favorite(
    state: State<'_, crate::AppState>,
    url: String,
    video_id: Option<String>,
) -> Result<bool, String> {
    Ok(db::find_favorite(&state.db.lock(), &url, video_id.as_deref())?.is_some())
}

#[tauri::command]
pub async fn engine_version(app: AppHandle) -> Result<String, String> {
    let (stdout, _, _) = ytdlp::run_ytdlp_collect(&app, vec!["--version".into()]).await?;
    Ok(stdout.trim().to_string())
}

#[tauri::command]
pub async fn update_ytdlp(app: AppHandle) -> Result<String, String> {
    let (stdout, stderr, code) = ytdlp::run_ytdlp_collect(&app, vec!["-U".into()]).await?;
    let combined = format!("{stdout}\n{stderr}");
    if code != 0 {
        return Err(combined.trim().to_string());
    }
    Ok(combined.trim().to_string())
}

#[tauri::command]
pub fn reveal_path(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    app.opener().open_path(&path, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn default_folder(app: AppHandle) -> String {
    default_output_dir(&app).to_string_lossy().to_string()
}

#[cfg(test)]
mod tests {
    use super::with_suffix;

    #[test]
    fn suffix_goes_before_the_extension() {
        assert_eq!(
            with_suffix("%(title)s [%(id)s].%(ext)s", "1080p, clip 0:15-1:30"),
            "%(title)s [%(id)s] (1080p, clip 0.15-1.30).%(ext)s"
        );
        assert_eq!(with_suffix("%(title)s", "a/%b"), "%(title)s (ab)");
    }
}
