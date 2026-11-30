use std::sync::Mutex;
use std::time::{Duration, Instant};

use routevn_exporter::ZipExportProgress;
use tauri::ipc::Channel;

/// Sends progress to the frontend with the time since the export started: at
/// most every 150 ms, plus each new phase and each finished one.
pub fn throttled_progress(
    channel: Channel<ZipExportProgress>,
) -> impl Fn(ZipExportProgress) + Send + Sync {
    let started = Instant::now();
    let last = Mutex::new((String::new(), Instant::now()));
    move |mut progress: ZipExportProgress| {
        let now = Instant::now();
        progress.elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        let Ok(mut last) = last.lock() else {
            return;
        };
        let phase_changed = last.0 != progress.phase;
        let phase_complete = progress.total > 0 && progress.current == progress.total;
        let interval_elapsed = now.duration_since(last.1) >= Duration::from_millis(150);
        if !phase_changed && !phase_complete && !interval_elapsed {
            return;
        }
        last.0.clone_from(&progress.phase);
        last.1 = now;
        drop(last);
        let _ = channel.send(progress);
    }
}
