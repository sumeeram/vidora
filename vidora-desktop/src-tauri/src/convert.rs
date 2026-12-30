use crate::types::{FormatSpec, Job, JobOptions, JobStatus};
use crate::{queue, ytdlp};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use tauri::AppHandle;
use tempfile::TempPath;
use uuid::Uuid;

// Restrict both probing and encoding to local media containers, excluding
// playlists and other formats that could follow references to more files.
const INPUT_FLAGS: [&str; 4] = [
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,asf,flv,ogg,mp3,aac,wav,flac,aiff",
];

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMedia {
    path: String,
    size: u64,
    duration: Option<f64>,
    video: Option<String>,
    audio: Option<String>,
}

fn check_file(path: &str) -> Result<u64, String> {
    let file = Path::new(path);
    if !file.is_absolute() || !file.is_file() {
        return Err("Select an existing media file on this computer.".into());
    }
    file.metadata().map(|m| m.len()).map_err(|e| e.to_string())
}

fn read_probe(path: String, size: u64, bytes: &[u8]) -> Result<LocalMedia, String> {
    let data: Value = serde_json::from_slice(bytes).map_err(|_| "Invalid media information.")?;
    let mut video = None;
    let mut audio = None;
    for stream in data["streams"].as_array().into_iter().flatten() {
        let codec = stream["codec_name"]
            .as_str()
            .unwrap_or("unknown")
            .to_uppercase();
        match stream["codec_type"].as_str() {
            Some("video") if video.is_none() && stream["disposition"]["attached_pic"] != 1 => {
                video = Some(format!("{}×{} {codec}", stream["width"], stream["height"]));
            }
            Some("audio") if audio.is_none() => audio = Some(codec),
            _ => {}
        }
    }
    if video.is_none() && audio.is_none() {
        return Err("No video or audio track found.".into());
    }
    let duration = data["format"]["duration"]
        .as_str()
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|s| s.is_finite() && *s > 0.0);
    Ok(LocalMedia {
        path,
        size,
        duration,
        video,
        audio,
    })
}

fn probe_args(path: &str) -> Vec<&str> {
    let mut args = INPUT_FLAGS.to_vec();
    args.extend([
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,codec_name,width,height:stream_disposition=attached_pic",
        "-of",
        "json",
        "-i",
        path,
    ]);
    args
}

#[tauri::command]
pub async fn inspect_media(app: AppHandle, path: String) -> Result<LocalMedia, String> {
    let size = check_file(&path)?;
    let output = ytdlp::sidecar_command(&app, "ffprobe")?
        .args(probe_args(&path))
        .output()
        .await
        .map_err(|e| format!("Could not start FFprobe: {e}"))?;
    if !output.status.success() {
        return Err("Unsupported, unreadable or damaged media file.".into());
    }
    read_probe(path, size, &output.stdout)
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Target {
    Mp4,
    Mkv,
    Mov,
    Webm,
    Mp3,
    M4a,
    Opus,
    Wav,
    Flac,
}

impl Target {
    fn video(self) -> bool {
        matches!(self, Self::Mp4 | Self::Mkv | Self::Mov | Self::Webm)
    }

    fn extension(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mkv => "mkv",
            Self::Mov => "mov",
            Self::Webm => "webm",
            Self::Mp3 => "mp3",
            Self::M4a => "m4a",
            Self::Opus => "opus",
            Self::Wav => "wav",
            Self::Flac => "flac",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Quality {
    Compact,
    Balanced,
    High,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    target: Target,
    quality: Quality,
    max_height: Option<u32>,
    bitrate: u32,
    mute: bool,
    normalize: bool,
    start: f64,
    end: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Conversion {
    source: String,
    duration: Option<f64>,
    profile: Profile,
}

impl Profile {
    fn plan(&self, file: LocalMedia) -> Result<Conversion, String> {
        if self.target.video() && file.video.is_none() {
            return Err("Choose an audio output for audio-only files.".into());
        }
        if !self.target.video() && (file.audio.is_none() || self.mute) {
            return Err("Audio output requires an audio track.".into());
        }
        if !matches!(self.bitrate, 96 | 128 | 192 | 256 | 320)
            || !matches!(self.max_height, None | Some(480 | 720 | 1080 | 1440 | 2160))
        {
            return Err("Unsupported bitrate or resolution.".into());
        }
        if self.start < 0.0
            || !self.start.is_finite()
            || self
                .end
                .is_some_and(|end| !end.is_finite() || end <= self.start)
            || file.duration.is_some_and(|d| d <= self.start)
        {
            return Err("Choose a valid clip within the source duration.".into());
        }
        let duration = match (file.duration, self.end) {
            (Some(d), Some(end)) => Some(d.min(end)),
            (d, end) => d.or(end),
        }
        .map(|end| end - self.start);
        Ok(Conversion {
            source: file.path,
            duration,
            profile: self.clone(),
        })
    }
}

#[tauri::command]
pub async fn enqueue_conversions(
    app: AppHandle,
    files: Vec<LocalMedia>,
    profile: Profile,
    output_dir: String,
) -> Result<(), String> {
    if files.is_empty() || !Path::new(&output_dir).is_absolute() {
        return Err("Select media and a destination folder.".into());
    }
    let mut jobs = Vec::with_capacity(files.len());
    for file in files {
        let title = Path::new(&file.path)
            .file_name()
            .ok_or("Missing file name.")?
            .to_string_lossy()
            .into_owned();
        if check_file(&file.path)? != file.size {
            return Err(format!("{title} has changed. Add it again."));
        }
        let conversion = profile.plan(file).map_err(|e| format!("{title} — {e}"))?;
        let ext = profile.target.extension();
        jobs.push(Job {
            id: Uuid::new_v4().to_string(),
            conversion: Some(conversion),
            // Empty URL distinguishes local outputs in the existing library.
            url: String::new(),
            title,
            thumbnail: None,
            channel: None,
            video_id: None,
            format: FormatSpec {
                id: ext.into(),
                label: ext.to_uppercase(),
                kind: if profile.target.video() {
                    "video"
                } else {
                    "audio"
                }
                .into(),
                selector: String::new(),
                audio_ext: None,
                ext: Some(ext.into()),
            },
            status: JobStatus::Queued,
            progress: 0.0,
            stage: None,
            speed: None,
            eta: None,
            error: None,
            output_path: None,
            options: JobOptions {
                output_dir: output_dir.clone(),
                ..Default::default()
            },
            added_at: Utc::now().to_rfc3339(),
        });
    }
    queue::enqueue(&app, jobs);
    Ok(())
}

impl Conversion {
    pub fn temporary_output(&self, folder: &str) -> Result<TempPath, String> {
        check_file(&self.source)?;
        tempfile::Builder::new()
            .prefix(".vidora-")
            .suffix(&format!(".part.{}", self.profile.target.extension()))
            .tempfile_in(folder)
            .map(|f| f.into_temp_path())
            .map_err(|e| format!("Cannot write to the output folder: {e}"))
    }

    pub fn publish(&self, mut temp: TempPath) -> Result<String, String> {
        if !temp.metadata().is_ok_and(|m| m.len() > 0) {
            return Err("No media was encoded. Check the clip times.".into());
        }
        let stem = Path::new(&self.source)
            .file_stem()
            .ok_or("Missing file name.")?
            .to_string_lossy();
        let ext = self.profile.target.extension();
        for n in 1..=10000 {
            let suffix = if n == 1 {
                String::new()
            } else {
                format!(" ({n})")
            };
            let path = temp.with_file_name(format!("{stem} - converted{suffix}.{ext}"));
            match temp.persist_noclobber(&path) {
                Ok(()) => return Ok(path.to_string_lossy().into_owned()),
                Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => temp = e.path,
                Err(e) => return Err(format!("Could not save converted file: {}", e.error)),
            }
        }
        Err("Too many files with the same name.".into())
    }

    pub fn args(&self, temp: &Path) -> Vec<String> {
        let p = &self.profile;
        let target = p.target;
        let mut args = [
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostats",
            "-abort_on",
            "empty_output",
            "-progress",
            "pipe:1",
            "-y",
        ]
        .map(String::from)
        .to_vec();
        args.extend(INPUT_FLAGS.map(String::from));
        if p.start > 0.0 {
            args.extend(["-ss".into(), p.start.to_string()]);
        }
        args.extend(["-i".into(), self.source.clone()]);
        if let Some(end) = p.end {
            args.extend(["-t".into(), (end - p.start).to_string()]);
        }
        if target.video() {
            // Uppercase V excludes embedded cover art. Keep dimensions even for 4:2:0.
            let height = p.max_height.map_or("ih".into(), |h| format!("min(ih,{h})"));
            args.extend([
                "-map".into(),
                "0:V:0".into(),
                "-vf".into(),
                format!("scale=-2:'max(2,trunc({height}/2)*2)'"),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
            let vp9 = target == Target::Webm;
            let crf = match p.quality {
                Quality::High => 18,
                Quality::Balanced => 23,
                Quality::Compact => 28,
            };
            if vp9 {
                args.extend(
                    [
                        "-c:v",
                        "libvpx-vp9",
                        "-b:v",
                        "0",
                        "-row-mt",
                        "1",
                        "-cpu-used",
                        "4",
                    ]
                    .map(String::from),
                );
            } else {
                args.extend(["-c:v", "libx264", "-preset", "fast"].map(String::from));
            }
            args.extend(["-crf".into(), (if vp9 { crf + 9 } else { crf }).to_string()]);
            if matches!(target, Target::Mp4 | Target::Mov) {
                args.extend(["-movflags".into(), "+faststart".into()]);
            }
        }
        if p.mute {
            args.push("-an".into());
        } else {
            let codec = match target {
                Target::Mp3 => "libmp3lame",
                Target::Webm | Target::Opus => "libopus",
                Target::Flac => "flac",
                Target::Wav => "pcm_s16le",
                _ => "aac",
            };
            args.extend(
                [
                    "-map",
                    if target.video() { "0:a:0?" } else { "0:a:0" },
                    "-c:a",
                    codec,
                ]
                .map(String::from),
            );
            if !matches!(target, Target::Flac | Target::Wav) {
                args.extend([
                    "-ac".into(),
                    "2".into(),
                    "-b:a".into(),
                    format!("{}k", p.bitrate),
                ]);
            }
            if p.normalize {
                args.extend(["-af".into(), "dynaudnorm=f=150:g=11:p=0.95:m=10".into()]);
            }
        }
        args.push(temp.to_string_lossy().into_owned());
        args
    }

    pub fn progress(&self, tracker: &mut ytdlp::OutputTracker, line: &str) -> bool {
        let Some((key, value)) = line.trim().split_once('=') else {
            return false;
        };
        match key {
            "out_time_us" => {
                if let (Some(duration), Ok(us)) = (self.duration, value.parse::<i64>()) {
                    tracker.percent = (us as f64 / 10_000.0 / duration).clamp(0.0, 99.0);
                }
            }
            "speed" if value != "N/A" => tracker.speed = Some(value.trim().into()),
            "progress" => {
                let first = tracker.stage.is_none();
                tracker.stage = Some("Converting".into());
                return first;
            }
            _ => {}
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(target: Target) -> Profile {
        Profile {
            target,
            quality: Quality::Balanced,
            max_height: Some(720),
            bitrate: 192,
            mute: false,
            normalize: false,
            start: 0.25,
            end: Some(1.25),
        }
    }

    #[test]
    fn album_art_is_not_video_and_invalid_edits_are_rejected() {
        let media = || {
            read_probe(
                "song.mp3".into(),
                100,
                br#"{
            "streams":[{"codec_type":"video","disposition":{"attached_pic":1}},
                       {"codec_type":"audio","codec_name":"mp3"}],
            "format":{"duration":"2.5"}}"#,
            )
            .unwrap()
        };
        assert!(profile(Target::Mp4).plan(media()).is_err());
        let mut p = profile(Target::Mp3);
        p.end = Some(3.0);
        let conversion = p.plan(media()).unwrap();
        assert_eq!(conversion.duration, Some(2.25));
        let mut tracker = ytdlp::OutputTracker::default();
        conversion.progress(&mut tracker, "out_time_us=1125000");
        assert_eq!(tracker.percent, 50.);
        p.end = Some(0.2);
        assert!(p.plan(media()).is_err());
        p.start = 3.;
        p.end = None;
        assert!(p.plan(media()).is_err());
        assert!(check_file("https://example.com/clip.mp4").is_err());
    }

    #[test]
    fn conversion_never_replaces_existing_files() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("demo.wav");
        let old = dir.path().join("demo - converted.wav");
        std::fs::write(&source, "original").unwrap();
        std::fs::write(&old, "previous").unwrap();
        let conversion = Conversion {
            source: source.to_string_lossy().into_owned(),
            duration: None,
            profile: profile(Target::Wav),
        };
        let temp = || {
            conversion
                .temporary_output(dir.path().to_str().unwrap())
                .unwrap()
        };
        let partial = temp();
        let path = partial.to_path_buf();
        drop(partial);
        assert!(!path.exists());
        let output = temp();
        std::fs::write(&output, "new").unwrap();
        let result = conversion.publish(output).unwrap();
        assert!(result.ends_with("demo - converted (2).wav"));
        assert_eq!(std::fs::read_to_string(source).unwrap(), "original");
        assert_eq!(std::fs::read_to_string(old).unwrap(), "previous");
        assert_eq!(std::fs::read_to_string(result).unwrap(), "new");
    }

    #[test]
    #[ignore = "requires bundled FFmpeg and FFprobe from npm run setup"]
    fn convert_with_bundled_tools() {
        use std::process::Command;
        let run = |name: &str, args: Vec<&str>| {
            let bin = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("binaries")
                .join(format!(
                    "{name}-{}{}",
                    crate::paths::target_triple(),
                    std::env::consts::EXE_SUFFIX
                ));
            let output = Command::new(bin).args(args).output().unwrap();
            assert!(
                output.status.success(),
                "{name}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            output.stdout
        };
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("clip with spaces.mp4");
        let path = source.to_str().unwrap();
        run(
            "ffmpeg",
            vec![
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=128x96:rate=20:duration=2",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=44100:cl=stereo",
                "-t",
                "2",
                "-c:v",
                "libx264",
                "-c:a",
                "aac",
                path,
            ],
        );
        let probe = |path: &str| {
            read_probe(
                path.into(),
                check_file(path).unwrap(),
                &run("ffprobe", probe_args(path)),
            )
            .unwrap()
        };
        let wav = dir.path().join("audio only.wav");
        run("ffmpeg", vec!["-i", path, "-vn", wav.to_str().unwrap()]);
        let audio = probe(wav.to_str().unwrap());
        assert!(audio.video.is_none());
        assert!(profile(Target::Webm).plan(audio).is_err());
        for target in [
            Target::Mp4,
            Target::Mkv,
            Target::Mov,
            Target::Webm,
            Target::Mp3,
            Target::M4a,
            Target::Opus,
            Target::Wav,
            Target::Flac,
        ] {
            let mut p = profile(target);
            p.mute = target == Target::Mov;
            p.normalize = target == Target::Mp3;
            let input = if target == Target::Flac {
                wav.to_str().unwrap()
            } else {
                path
            };
            let conversion = p.plan(probe(input)).unwrap();
            let temp = conversion
                .temporary_output(dir.path().to_str().unwrap())
                .unwrap();
            let args = conversion.args(&temp);
            let progress = run("ffmpeg", args.iter().map(String::as_str).collect());
            assert!(String::from_utf8_lossy(&progress).contains("out_time_us="));
            let result = probe(&conversion.publish(temp).unwrap());
            assert_eq!(result.video.is_some(), target.video());
            if target.video() {
                assert!(result.video.as_ref().unwrap().starts_with("128×96"));
            }
            assert_eq!(result.audio.is_some(), target != Target::Mov);
            assert!((result.duration.unwrap() - 1.0).abs() < 0.1, "{target:?}");
        }
    }
}
