use crate::db;
use crate::types::{HistoryItem, Job, JobStatus, Settings};
use crate::ytdlp::{self, LineSplitter, OutputTracker};
use chrono::Utc;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use uuid::Uuid;

/// Caps UI updates per download; yt-dlp can report many times a second.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);

pub struct QueueState {
    pub jobs: Vec<Job>,
    pub concurrency: u32,
    children: HashMap<String, Arc<Mutex<Option<CommandChild>>>>,
    flags: HashMap<String, Arc<JobFlags>>,
}

#[derive(Default)]
struct JobFlags {
    cancel: AtomicBool,
    pause: AtomicBool,
}

impl Default for QueueState {
    fn default() -> Self {
        Self {
            jobs: Vec::new(),
            concurrency: 2,
            children: HashMap::new(),
            flags: HashMap::new(),
        }
    }
}

pub fn emit_queue(app: &AppHandle) {
    let jobs = app.state::<crate::AppState>().queue.lock().jobs.clone();
    let _ = app.emit("queue:update", jobs);
}

pub fn spawn_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            try_start(&app);
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    });
}

fn try_start(app: &AppHandle) {
    let state = app.state::<crate::AppState>();
    let job = {
        let mut q = state.queue.lock();
        let running = q
            .jobs
            .iter()
            .filter(|j| j.status == JobStatus::Running)
            .count() as u32;
        if running >= q.concurrency.max(1) {
            return;
        }
        if let Some(index) = next_startable(&q.jobs) {
            let job = &mut q.jobs[index];
            job.status = JobStatus::Running;
            job.error = None;
            job.stage = Some("Preparing".into());
            let job = job.clone();
            // Registered under the same lock, so an immediate pause or cancel is never missed.
            let flags = Arc::new(JobFlags::default());
            q.flags.insert(job.id.clone(), flags.clone());
            Some((job, flags))
        } else {
            None
        }
    };
    if let Some((job, flags)) = job {
        emit_queue(app);
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            run_job(handle, job, flags).await;
        });
    }
}

/// First waiting job whose video is not already downloading. Two jobs for one
/// video share temporary files (cover, subtitles) and would delete each other's.
fn next_startable(jobs: &[Job]) -> Option<usize> {
    jobs.iter().position(|job| {
        job.status == JobStatus::Queued
            && !jobs.iter().any(|other| {
                other.status == JobStatus::Running
                    && (other.url == job.url
                        || (job.video_id.is_some() && other.video_id == job.video_id))
            })
    })
}

async fn run_job(app: AppHandle, job: Job, flags: Arc<JobFlags>) {
    let child_slot: Arc<Mutex<Option<CommandChild>>> = Arc::new(Mutex::new(None));
    {
        let state = app.state::<crate::AppState>();
        let mut q = state.queue.lock();
        q.children.insert(job.id.clone(), child_slot.clone());
    }

    let args = match ytdlp::build_download_args(&app, &job) {
        Ok(args) => args,
        Err(err) => {
            finish(&app, &job.id, JobStatus::Failed, None, Some(err));
            return;
        }
    };

    if let Err(err) = std::fs::create_dir_all(&job.options.output_dir) {
        finish(
            &app,
            &job.id,
            JobStatus::Failed,
            None,
            Some(format!("Cannot create output folder: {err}")),
        );
        return;
    }

    let spawned = ytdlp::spawn_ytdlp(&app, args);
    let (mut rx, child) = match spawned {
        Ok(pair) => pair,
        Err(err) => {
            finish(&app, &job.id, JobStatus::Failed, None, Some(err));
            return;
        }
    };
    *child_slot.lock() = Some(child);
    if flags.cancel.load(Ordering::SeqCst) || flags.pause.load(Ordering::SeqCst) {
        kill_slot(&child_slot);
    }

    let mut splitter = LineSplitter::new();
    let mut tracker = OutputTracker::default();
    let mut last_emit = Instant::now() - PROGRESS_INTERVAL;
    let mut exit_code = 1;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) | CommandEvent::Stderr(bytes) => {
                let mut important = false;
                for line in splitter.push(&bytes) {
                    important |= tracker.line(&line);
                }
                if important || last_emit.elapsed() >= PROGRESS_INTERVAL {
                    last_emit = Instant::now();
                    update_progress(&app, &job.id, &tracker);
                }
            }
            CommandEvent::Terminated(payload) => exit_code = payload.code.unwrap_or(1),
            CommandEvent::Error(err) => tracker.error = Some(err),
            _ => {}
        }
    }

    let output_path = tracker.output_path;
    // A job that finished just before the click is done, not paused or cancelled.
    if exit_code == 0 {
        persist_history(&app, &job, output_path.clone());
        notify(&app, format!("Finished · {}", job.title));
        finish(&app, &job.id, JobStatus::Completed, output_path, None);
    } else if flags.cancel.load(Ordering::SeqCst) {
        finish(&app, &job.id, JobStatus::Cancelled, None, None);
    } else if flags.pause.load(Ordering::SeqCst) {
        finish(&app, &job.id, JobStatus::Paused, None, None);
    } else {
        let msg = tracker
            .error
            .unwrap_or_else(|| format!("yt-dlp exited with code {exit_code}"));
        notify(&app, format!("Failed · {}", job.title));
        finish(&app, &job.id, JobStatus::Failed, None, Some(msg));
    }
}

fn update_progress(app: &AppHandle, id: &str, tracker: &OutputTracker) {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    if let Some(job) = q.jobs.iter_mut().find(|j| j.id == id) {
        // A resumed download re-reads what is on disk; do not flash back to zero.
        job.progress = job.progress.max(tracker.percent);
        job.speed = tracker.speed.clone();
        job.eta = tracker.eta.clone();
        job.stage = tracker.stage.clone();
    }
    let _ = app.emit("queue:update", &q.jobs);
}

fn finish(
    app: &AppHandle,
    id: &str,
    status: JobStatus,
    output_path: Option<String>,
    error: Option<String>,
) {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    if let Some(job) = q.jobs.iter_mut().find(|j| j.id == id) {
        job.status = status.clone();
        job.output_path = output_path;
        job.error = error;
        job.speed = None;
        job.eta = None;
        job.stage = None;
        if status == JobStatus::Completed {
            job.progress = 100.0;
        }
    }
    q.children.remove(id);
    q.flags.remove(id);
    emit_locked(app, &q.jobs);
}

/// Publishes a change to the queue and saves it. Lock order is always queue, then db.
fn emit_locked(app: &AppHandle, jobs: &[Job]) {
    let state = app.state::<crate::AppState>();
    if let Err(err) = db::save_queue(&state.db.lock(), jobs) {
        eprintln!("could not save queue: {err}");
    }
    let _ = app.emit("queue:update", jobs);
}

fn persist_history(app: &AppHandle, job: &Job, output_path: Option<String>) {
    let item = HistoryItem {
        id: Uuid::new_v4().to_string(),
        video_id: job.video_id.clone(),
        title: job.title.clone(),
        channel: job.channel.clone(),
        thumbnail: job.thumbnail.clone(),
        url: job.url.clone(),
        format_label: Some(job.format.label.clone()),
        filepath: output_path,
        created_at: Utc::now().to_rfc3339(),
        filesize: None,
    };
    let state = app.state::<crate::AppState>();
    let db = state.db.lock();
    let _ = db::insert_history(&db, &item);
    drop(db);
    let _ = app.emit("history:update", ());
}

fn notify(app: &AppHandle, body: String) {
    let enabled = db::load_settings(&app.state::<crate::AppState>().db.lock())
        .map(|s| s.notify)
        .unwrap_or(true);
    if !enabled {
        return;
    }
    let _ = app
        .notification()
        .builder()
        .title("Vidora")
        .body(body)
        .show();
}

pub fn enqueue(app: &AppHandle, jobs: Vec<Job>) {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    q.jobs.extend(jobs);
    emit_locked(app, &q.jobs);
}

pub fn pause_job(app: &AppHandle, id: &str) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let q = state.queue.lock();
    let Some(job) = q.jobs.iter().find(|j| j.id == id) else {
        return Err("Job not found".into());
    };
    if job.status != JobStatus::Running {
        return Err("Job is not running".into());
    }
    stop(&q, id, |flags| &flags.pause);
    Ok(())
}

pub fn pause_all(app: &AppHandle) {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    for job in q.jobs.iter_mut().filter(|j| j.status == JobStatus::Queued) {
        job.status = JobStatus::Paused;
    }
    for job in q.jobs.iter().filter(|j| j.status == JobStatus::Running) {
        stop(&q, &job.id, |flags| &flags.pause);
    }
    emit_locked(app, &q.jobs);
}

pub fn resume_all(app: &AppHandle) {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    for job in q.jobs.iter_mut().filter(|j| j.status == JobStatus::Paused) {
        job.status = JobStatus::Queued;
    }
    emit_locked(app, &q.jobs);
}

/// Drops finished jobs from the list. Files and library entries are untouched.
pub fn remove_jobs(app: &AppHandle, ids: &[String]) {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    q.jobs.retain(|j| {
        let finished = matches!(
            j.status,
            JobStatus::Completed | JobStatus::Failed | JobStatus::Cancelled
        );
        !(finished && ids.contains(&j.id))
    });
    emit_locked(app, &q.jobs);
}

/// Stops every download before the app exits; they resume from disk next time.
pub fn shutdown(app: &AppHandle) {
    let state = app.state::<crate::AppState>();
    let q = state.queue.lock();
    for (id, slot) in &q.children {
        if let Some(flags) = q.flags.get(id) {
            flags.pause.store(true, Ordering::SeqCst);
        }
        if let Some(child) = slot.lock().take() {
            kill_tree(child);
        }
    }
    // Progress is not saved while downloading, so record where each job got to.
    let _ = db::save_queue(&state.db.lock(), &q.jobs);
}

pub fn resume_job(app: &AppHandle, id: &str) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    let Some(job) = q.jobs.iter_mut().find(|j| j.id == id) else {
        return Err("Job not found".into());
    };
    if job.status != JobStatus::Paused && job.status != JobStatus::Failed {
        return Err("Job cannot be resumed".into());
    }
    job.status = JobStatus::Queued;
    job.error = None;
    emit_locked(app, &q.jobs);
    Ok(())
}

pub fn cancel_job(app: &AppHandle, id: &str) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    let Some(job) = q.jobs.iter_mut().find(|j| j.id == id) else {
        return Err("Job not found".into());
    };
    match job.status {
        JobStatus::Queued => {
            job.status = JobStatus::Cancelled;
        }
        JobStatus::Running => {
            stop(&q, id, |flags| &flags.cancel);
        }
        JobStatus::Paused => {
            job.status = JobStatus::Cancelled;
        }
        _ => return Err("Job cannot be cancelled".into()),
    }
    emit_locked(app, &q.jobs);
    Ok(())
}

pub fn retry_job(app: &AppHandle, id: &str) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    let Some(job) = q.jobs.iter_mut().find(|j| j.id == id) else {
        return Err("Job not found".into());
    };
    if job.status != JobStatus::Failed && job.status != JobStatus::Cancelled {
        return Err("Only failed or cancelled jobs can be retried".into());
    }
    job.status = JobStatus::Queued;
    job.progress = 0.0;
    job.error = None;
    emit_locked(app, &q.jobs);
    Ok(())
}

/// Moves a waiting job past its waiting neighbours; other jobs keep their place.
pub fn move_job(app: &AppHandle, id: &str, to: &str) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let mut q = state.queue.lock();
    let waiting: Vec<usize> = q
        .jobs
        .iter()
        .enumerate()
        .filter(|(_, j)| j.status == JobStatus::Queued)
        .map(|(i, _)| i)
        .collect();
    let Some(pos) = waiting.iter().position(|i| q.jobs[*i].id == id) else {
        return Err("Only waiting jobs can be moved".into());
    };
    let target = match to {
        "top" => 0,
        "up" => pos.saturating_sub(1),
        "down" => (pos + 1).min(waiting.len() - 1),
        _ => return Err("Unknown direction".into()),
    };
    let job = q.jobs.remove(waiting[pos]);
    q.jobs.insert(waiting[target], job);
    emit_locked(app, &q.jobs);
    Ok(())
}

pub fn apply_settings(app: &AppHandle, settings: &Settings) {
    let state = app.state::<crate::AppState>();
    state.queue.lock().concurrency = settings.concurrency.max(1).min(4);
}

fn stop(q: &QueueState, id: &str, flag: fn(&JobFlags) -> &AtomicBool) {
    if let Some(flags) = q.flags.get(id) {
        flag(flags).store(true, Ordering::SeqCst);
    }
    if let Some(slot) = q.children.get(id) {
        kill_slot(slot);
    }
}

fn kill_slot(slot: &Mutex<Option<CommandChild>>) {
    if let Some(child) = slot.lock().take() {
        std::thread::spawn(move || kill_tree(child));
    }
}

/// yt-dlp.exe is a launcher that runs the real downloader (and ffmpeg) as child
/// processes. Killing only the launcher would leave the download running.
fn kill_tree(child: CommandChild) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &child.pid().to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    let _ = child.kill();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(video: &str, status: &str) -> Job {
        serde_json::from_value(serde_json::json!({
            "id": "x", "url": format!("https://youtu.be/{video}"), "title": "", "videoId": video,
            "format": { "id": "720", "label": "720p", "kind": "video", "selector": "" },
            "status": status, "progress": 0.0, "options": {}, "addedAt": ""
        }))
        .unwrap()
    }

    #[test]
    fn same_video_never_runs_twice_at_once() {
        let jobs = [job("a", "running"), job("a", "queued"), job("b", "queued")];
        assert_eq!(next_startable(&jobs), Some(2));
        assert_eq!(next_startable(&jobs[..2]), None);
        assert_eq!(next_startable(&[job("a", "completed"), job("a", "queued")]), Some(1));
    }
}
