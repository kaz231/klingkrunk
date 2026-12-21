#[cfg(unix)]
use std::sync::OnceLock;

#[cfg(unix)]
const UID_PROBE_PREFIX: &str = "klingkrunk";

/// Returns the current process effective UID on Unix using safe std filesystem metadata.
#[cfg(unix)]
pub fn current_uid() -> u32 {
    use std::os::unix::fs::MetadataExt;

    static CACHED_UID: OnceLock<u32> = OnceLock::new();
    *CACHED_UID.get_or_init(|| {
        let probe = std::env::temp_dir().join(format!(
            ".{UID_PROBE_PREFIX}-uid-probe-{}",
            std::process::id()
        ));
        if let Ok(file) = std::fs::File::create(&probe) {
            let uid = file.metadata().map(|m| m.uid()).ok();
            let _ = std::fs::remove_file(&probe);
            if let Some(uid) = uid {
                return uid;
            }
        }
        std::process::Command::new("id")
            .arg("-u")
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.trim().parse::<u32>().ok())
            .unwrap_or(0)
    })
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    #[test]
    fn current_uid_is_deterministic_across_calls() {
        assert_eq!(super::current_uid(), super::current_uid());
    }
}
