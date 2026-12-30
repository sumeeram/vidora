use crate::paths::resolve_sidecar;
use crate::types::{FormatInfo, Job, MediaInfo, PlaylistEntry, DEFAULT_SUB_LANGS, DEFAULT_TEMPLATE};
use regex::Regex;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::OnceLock;
use tauri::AppHandle;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// Splits a link into lowercase host and case-preserved path (query removed).
fn split_url(url: &str) -> Option<(String, String)> {
    let rest = url
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = rest[..end].to_lowercase();
    if host.is_empty() || host.contains('@') {
        return None;
    }
    let path = rest[end..].split(['?', '#']).next().unwrap_or("");
    Some((host, path.trim_end_matches('/').to_string()))
}

pub fn is_youtube(url: &str) -> bool {
    let Some((host, _)) = split_url(url) else {
        return false;
    };
    ["youtube.com", "youtu.be", "youtube-nocookie.com"]
        .iter()
        .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

fn is_channel(path: &str) -> bool {
    path.starts_with("/@")
        || path.starts_with("/channel/")
        || path.starts_with("/c/")
        || path.starts_with("/user/")
}

pub fn looks_like_playlist(url: &str) -> bool {
    split_url(url).is_some_and(|(_, path)| path == "/playlist" || is_channel(&path))
}

/// A bare channel link lists its tabs rather than its videos, so point it at Videos.
fn normalize_url(url: &str) -> String {
    if let Some((host, path)) = split_url(url) {
        let depth = path.split('/').filter(|s| !s.is_empty()).count();
        let bare = if path.starts_with("/@") { 1 } else { 2 };
        if is_channel(&path) && depth == bare {
            return format!("https://{host}{path}/videos");
        }
    }
    url.to_string()
}

fn common_args(app: &AppHandle) -> Vec<String> {
    // YouTube extraction needs a JS runtime. Prefer the bundled Deno, then whatever is installed.
    let deno = match resolve_sidecar(app, "deno") {
        Ok(path) => format!("deno:{}", path.to_string_lossy()),
        Err(_) => "deno".into(),
    };
    let mut args = [
        "--ignore-config",
        "--no-warnings",
        "--no-color",
        // Without this, non-Latin file names are garbled when output is piped.
        "--encoding",
        "utf-8",
        "--js-runtimes",
        "node",
        "--js-runtimes",
    ]
    .map(String::from)
    .to_vec();
    args.push(deno);
    args
}

pub fn sidecar_command(
    app: &AppHandle,
    name: &str,
) -> Result<tauri_plugin_shell::process::Command, String> {
    app.shell()
        .sidecar(name)
        .or_else(|_| app.shell().sidecar(format!("binaries/{name}")))
        .map_err(|e| format!("sidecar {name}: {e}"))
}

pub async fn run_ytdlp_collect(app: &AppHandle, args: Vec<String>) -> Result<(String, String, i32), String> {
    let cmd = sidecar_command(app, "yt-dlp")?;
    let (mut rx, _child) = cmd.args(args).spawn().map_err(|e| e.to_string())?;
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut code = 1;
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => stdout.extend_from_slice(&bytes),
            CommandEvent::Stderr(bytes) => stderr.extend_from_slice(&bytes),
            CommandEvent::Terminated(payload) => {
                code = payload.code.unwrap_or(1);
            }
            CommandEvent::Error(err) => return Err(err),
            _ => {}
        }
    }
    Ok((
        String::from_utf8_lossy(&stdout).to_string(),
        String::from_utf8_lossy(&stderr).to_string(),
        code,
    ))
}

pub fn spawn_ytdlp(
    app: &AppHandle,
    args: Vec<String>,
) -> Result<(tauri::async_runtime::Receiver<CommandEvent>, CommandChild), String> {
    let cmd = sidecar_command(app, "yt-dlp")?;
    cmd.args(args).spawn().map_err(|e| e.to_string())
}

pub fn ffmpeg_location(app: &AppHandle) -> Result<PathBuf, String> {
    let ffmpeg = resolve_sidecar(app, "ffmpeg")?;
    Ok(ffmpeg
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or(ffmpeg))
}

pub fn build_info_args(app: &AppHandle, url: &str) -> Vec<String> {
    let mut args = common_args(app);
    args.extend(["-J".into(), "--socket-timeout".into(), "30".into()]);
    if looks_like_playlist(url) {
        args.push("--yes-playlist".into());
        args.push("--flat-playlist".into());
        args.push("--playlist-end".into());
        args.push("400".into());
    } else {
        args.push("--no-playlist".into());
    }
    args.push("--".into());
    args.push(normalize_url(url));
    args
}

pub fn build_download_args(app: &AppHandle, job: &Job) -> Result<Vec<String>, String> {
    let ffmpeg = ffmpeg_location(app)?;
    let output_dir = job.options.output_dir.replace('\\', "/").trim_end_matches('/').to_string();
    let template = if job.options.filename_template.trim().is_empty() {
        DEFAULT_TEMPLATE.to_string()
    } else {
        job.options.filename_template.clone()
    };
    let output = format!("{output_dir}/{template}");

    let mut args = common_args(app);
    args.extend([
        "--newline".into(),
        "--no-quiet".into(),
        "--print".into(),
        format!("after_move:{FILE_TAG}%(filepath)s"),
        "--progress-template".into(),
        format!("download:{PROGRESS_TAG}%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s"),
        "--windows-filenames".into(),
        "--no-mtime".into(),
        "--progress".into(),
        "--retries".into(),
        "3".into(),
        "--ffmpeg-location".into(),
        ffmpeg.to_string_lossy().to_string(),
        "-o".into(),
        output,
    ]);

    match job.format.kind.as_str() {
        "audio" => {
            let ext = job
                .format
                .audio_ext
                .clone()
                .unwrap_or_else(|| "mp3".into());
            args.extend([
                "-x".into(),
                "--audio-format".into(),
                ext,
                "--audio-quality".into(),
                "0".into(),
            ]);
        }
        "custom" => {
            args.extend([
                "-f".into(),
                job.format.selector.clone(),
                "--merge-output-format".into(),
                "mp4/mkv".into(),
            ]);
        }
        _ => {
            let selector = if job.format.selector.trim().is_empty() {
                "bv*+ba/b".to_string()
            } else {
                job.format.selector.clone()
            };
            args.extend([
                "-f".into(),
                selector,
                "--merge-output-format".into(),
                "mp4".into(),
            ]);
        }
    }

    if !job.options.rate_limit.trim().is_empty() {
        args.extend(["--limit-rate".into(), job.options.rate_limit.trim().to_string()]);
    }

    if job.options.subtitles || job.options.auto_subs {
        let langs = job.options.sub_langs.trim();
        let langs = if langs.is_empty() { DEFAULT_SUB_LANGS } else { langs };
        args.extend(["--sub-langs".into(), langs.to_string()]);
        if job.options.subtitles {
            args.push("--write-subs".into());
        }
        if job.options.auto_subs {
            args.push("--write-auto-subs".into());
        }
        // Audio files have nowhere to put subtitles; they stay as separate files.
        if job.format.kind != "audio" {
            args.push("--embed-subs".into());
        }
    }
    if job.options.embed_chapters {
        args.push("--embed-chapters".into());
    }
    // WebM cannot hold cover art; asking for it would fail the whole job.
    let plain_webm = job.format.kind == "custom"
        && job.format.ext.as_deref() == Some("webm")
        && !job.format.selector.contains('+');
    if job.options.embed_thumbnail && !plain_webm {
        args.extend([
            "--embed-thumbnail".into(),
            "--convert-thumbnails".into(),
            "jpg".into(),
        ]);
    }

    let start = job.options.trim_start.trim();
    let end = job.options.trim_end.trim();
    if !start.is_empty() || !end.is_empty() {
        let section = format!("*{start}-{end}");
        args.extend([
            "--download-sections".into(),
            section,
            "--force-keyframes-at-cuts".into(),
        ]);
    }

    if job.options.no_playlist {
        args.push("--no-playlist".into());
    }

    args.push("--".into());
    args.push(job.url.clone());
    Ok(args)
}

pub fn parse_media_info(raw: &str, fallback_url: &str) -> Result<MediaInfo, String> {
    let value: Value = serde_json::from_str(raw).map_err(|e| {
        format!("Could not parse video info ({e}). The extractor may need an update.")
    })?;
    let kind = value
        .get("_type")
        .and_then(|v| v.as_str())
        .unwrap_or("video")
        .to_string();

    if kind == "playlist" {
        let entries = value
            .get("entries")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|entry| {
                        let id = entry.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        // Channel tabs and nested playlists are not downloadable videos.
                        if id.len() != 11 {
                            return None;
                        }
                        let title = entry
                            .get("title")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Untitled")
                            .to_string();
                        Some(PlaylistEntry {
                            url: format!("https://www.youtube.com/watch?v={id}"),
                            thumbnail: thumb(entry),
                            duration: number(entry.get("duration")),
                            channel: text(entry, &["channel", "uploader", "playlist_uploader"]),
                            id,
                            title,
                        })
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        return Ok(MediaInfo {
            kind: "playlist".into(),
            id: text(&value, &["id"]).unwrap_or_else(|| "playlist".into()),
            title: text(&value, &["title"]).unwrap_or_else(|| "Playlist".into()),
            url: text(&value, &["webpage_url", "original_url"])
                .unwrap_or_else(|| fallback_url.to_string()),
            thumbnail: thumb(&value),
            duration: None,
            channel: text(&value, &["channel", "uploader"]),
            formats: vec![],
            entries,
        });
    }

    Ok(MediaInfo {
        kind: "video".into(),
        id: text(&value, &["id"]).unwrap_or_default(),
        title: text(&value, &["title"]).unwrap_or_else(|| "Untitled".into()),
        url: text(&value, &["webpage_url", "original_url"])
            .unwrap_or_else(|| fallback_url.to_string()),
        thumbnail: thumb(&value),
        duration: number(value.get("duration")),
        channel: text(&value, &["channel", "uploader"]),
        formats: slim_formats(&value),
        entries: vec![],
    })
}

fn text(value: &Value, keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Some(s) = value.get(*key).and_then(|v| v.as_str()) {
            if !s.is_empty() {
                return Some(s.to_string());
            }
        }
    }
    None
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(|v| v.as_f64().or_else(|| v.as_u64().map(|n| n as f64)))
}

fn thumb(value: &Value) -> Option<String> {
    if let Some(s) = value.get("thumbnail").and_then(|v| v.as_str()) {
        return Some(s.to_string());
    }
    value
        .get("thumbnails")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.last())
        .and_then(|t| t.get("url"))
        .and_then(|u| u.as_str())
        .map(|s| s.to_string())
}

fn slim_formats(value: &Value) -> Vec<FormatInfo> {
    let Some(arr) = value.get("formats").and_then(|v| v.as_array()) else {
        return vec![];
    };
    let mut out = Vec::new();
    for item in arr {
        let protocol = item
            .get("protocol")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if protocol.contains("mhtml") {
            continue;
        }
        let vcodec = item.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
        let acodec = item.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
        let has_video = vcodec != "none" && !vcodec.is_empty();
        let has_audio = acodec != "none" && !acodec.is_empty();
        if !has_video && !has_audio {
            continue;
        }
        let id = match item.get("format_id").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => continue,
        };
        let ext = item
            .get("ext")
            .and_then(|v| v.as_str())
            .unwrap_or("mp4")
            .to_string();
        let height = item.get("height").and_then(|v| v.as_u64());
        let fps = number(item.get("fps"));
        let note = item
            .get("format_note")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let label = if has_video {
            format!(
                "{} {}{}{}",
                ext.to_uppercase(),
                height.map(|h| format!("{h}p")).unwrap_or_else(|| "video".into()),
                fps.map(|f| format!(" {f:.0}fps")).unwrap_or_default(),
                if has_audio { "" } else { " video-only" }
            )
        } else {
            format!(
                "{} audio{}",
                ext.to_uppercase(),
                if note.is_empty() {
                    String::new()
                } else {
                    format!(" {note}")
                }
            )
        };
        out.push(FormatInfo {
            id,
            label: label.trim().to_string(),
            ext,
            height,
            fps,
            has_video,
            has_audio,
            filesize: item
                .get("filesize")
                .or_else(|| item.get("filesize_approx"))
                .and_then(|v| v.as_u64()),
        });
    }
    out.sort_by(|a, b| {
        b.height
            .unwrap_or(0)
            .cmp(&a.height.unwrap_or(0))
            .then(b.has_audio.cmp(&a.has_audio))
    });
    out
}

const PROGRESS_TAG: &str = "VIDORA_DL:";
const FILE_TAG: &str = "VIDORA_FILE:";

/// Follows yt-dlp output and turns it into one overall progress value.
/// Video and audio usually arrive as two streams that each run 0-100%.
#[derive(Default)]
pub struct OutputTracker {
    pub percent: f64,
    pub speed: Option<String>,
    pub eta: Option<String>,
    pub stage: Option<String>,
    pub output_path: Option<String>,
    pub error: Option<String>,
    streams: usize,
    current: usize,
    side_file: bool,
}

impl OutputTracker {
    /// Returns true when something other than plain progress changed.
    pub fn line(&mut self, line: &str) -> bool {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix(PROGRESS_TAG) {
            self.progress(rest);
            return false;
        }
        if let Some(path) = line.strip_prefix(FILE_TAG) {
            self.output_path = Some(path.to_string());
            return true;
        }
        if line.contains("ERROR:") {
            self.error = Some(friendly_error(line));
            return true;
        }
        if let Some((_, ids)) = line.split_once("format(s): ") {
            self.streams = ids.split('+').count();
            return false;
        }
        let already = line
            .strip_prefix("[download] ")
            .and_then(|r| r.strip_suffix(" has already been downloaded"));
        if let Some(path) = line.strip_prefix("[download] Destination: ").or(already) {
            self.side_file = [".vtt", ".srt", ".ass", ".ttml", ".json3"]
                .iter()
                .any(|ext| path.ends_with(ext));
            if !self.side_file {
                self.current += 1;
                self.output_path = Some(path.to_string());
                return self.set_stage("Downloading");
            }
            return false;
        }
        let stage = match line.split(']').next().unwrap_or("") {
            "[youtube" => "Preparing",
            "[Merger" => "Merging",
            "[ExtractAudio" => "Converting audio",
            "[Metadata" | "[EmbedThumbnail" | "[EmbedSubtitle" | "[ThumbnailsConvertor" => "Finishing",
            _ => return false,
        };
        self.set_stage(stage)
    }

    fn set_stage(&mut self, stage: &str) -> bool {
        if self.stage.as_deref() == Some(stage) {
            return false;
        }
        self.stage = Some(stage.to_string());
        self.speed = None;
        self.eta = None;
        true
    }

    fn progress(&mut self, raw: &str) {
        if self.side_file {
            return;
        }
        let mut parts = raw.split('|').map(str::trim);
        let Some(percent) = parts
            .next()
            .and_then(|p| p.trim_end_matches('%').parse::<f64>().ok())
        else {
            return;
        };
        let known = |v: Option<&str>| {
            v.filter(|v| !v.is_empty() && *v != "NA" && !v.contains("Unknown"))
                .map(String::from)
        };
        self.speed = known(parts.next());
        self.eta = known(parts.next());
        // Video is by far the larger stream, so it gets most of the bar.
        let overall = match (self.streams, self.current) {
            (2, 0 | 1) => percent * 0.85,
            (2, _) => 85.0 + percent * 0.15,
            _ => percent,
        };
        self.percent = self.percent.max(overall.min(100.0));
    }
}

/// Turns yt-dlp errors into something a person can act on.
pub fn friendly_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    let known = [
        ("getaddrinfo failed", "No internet connection. Check your network and try again."),
        ("failed to resolve", "No internet connection. Check your network and try again."),
        ("private video", "This video is private."),
        ("confirm your age", "This video is age-restricted and needs a signed-in account."),
        ("not a bot", "YouTube is asking for a sign-in check. Wait a while, then try again."),
        ("requested format is not available", "That format is not available for this video. Pick another one."),
        ("no space left", "The disk is full. Free some space and retry."),
        ("http error 403", "YouTube refused the download. Update the engine in Settings, then retry."),
    ];
    if let Some((_, message)) = known.iter().find(|(needle, _)| lower.contains(needle)) {
        return (*message).to_string();
    }
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"^.*?ERROR:\s*(?:\[[^\]]+\]\s*)?(?:[\w-]{11}:\s*)?").expect("error regex")
    });
    re.replace(raw.trim(), "").to_string()
}

pub struct LineSplitter {
    buf: Vec<u8>,
}

impl LineSplitter {
    pub fn new() -> Self {
        Self { buf: Vec::new() }
    }

    pub fn push(&mut self, data: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(data);
        let mut lines = Vec::new();
        while let Some(pos) = self.buf.iter().position(|b| *b == b'\n') {
            let mut line: Vec<u8> = self.buf.drain(..=pos).collect();
            if line.last() == Some(&b'\n') {
                line.pop();
            }
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            lines.push(String::from_utf8_lossy(&line).to_string());
        }
        lines
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_youtube_hosts() {
        assert!(is_youtube("https://www.youtube.com/watch?v=jNQXAC9IVRw"));
        assert!(is_youtube("https://music.youtube.com/watch?v=jNQXAC9IVRw"));
        assert!(is_youtube("youtu.be/jNQXAC9IVRw"));
        assert!(!is_youtube("https://evil.example/?u=youtube.com"));
        assert!(!is_youtube("https://notyoutube.com/watch"));
        assert!(!is_youtube("https://youtube.com@evil.example/"));
    }

    #[test]
    fn channel_links_open_the_videos_tab() {
        assert_eq!(normalize_url("https://www.youtube.com/@Jawed"), "https://www.youtube.com/@Jawed/videos");
        assert_eq!(normalize_url("https://www.youtube.com/channel/UCabc/"), "https://www.youtube.com/channel/UCabc/videos");
        assert_eq!(normalize_url("https://www.youtube.com/@Jawed/shorts"), "https://www.youtube.com/@Jawed/shorts");
        assert!(looks_like_playlist("https://www.youtube.com/playlist?list=PL1"));
        assert!(!looks_like_playlist("https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PL1"));
    }

    #[test]
    fn progress_never_goes_backwards_across_streams() {
        let mut t = OutputTracker::default();
        t.line("[info] jNQXAC9IVRw: Downloading 1 format(s): 395+251");
        t.line("[download] Destination: a.en.vtt");
        t.line("VIDORA_DL:100.0%|1MiB/s|NA");
        assert_eq!(t.percent, 0.0);
        t.line("[download] Destination: a.f395.mp4");
        t.line("VIDORA_DL:100.0%|   2.68MiB/s|00:00");
        assert_eq!(t.percent, 85.0);
        assert_eq!(t.speed.as_deref(), Some("2.68MiB/s"));
        t.line("[download] Destination: a.f251.webm");
        t.line("VIDORA_DL: 10.0%|Unknown B/s|Unknown");
        assert_eq!(t.percent, 86.5);
        assert_eq!(t.speed, None);
        assert!(t.line("[Merger] Merging formats into \"a.mp4\""));
        assert_eq!(t.stage.as_deref(), Some("Merging"));
        t.line("VIDORA_FILE:C:\\v\\t\u{e9}st.mp4");
        assert_eq!(t.output_path.as_deref(), Some("C:\\v\\t\u{e9}st.mp4"));
    }

    #[test]
    fn errors_are_readable() {
        assert_eq!(friendly_error("ERROR: [youtube] jNQXAC9IVRw: Video unavailable"), "Video unavailable");
        assert_eq!(friendly_error("ERROR: [youtube] jNQXAC9IVRw: Private video. Sign in"), "This video is private.");
    }
}
