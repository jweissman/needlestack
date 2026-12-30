//! One line for each command the front door answers itself (NS-401), as apps/haystack/src/invocations.ts writes for the rest:
//! the command's shape and never what was typed. What is handed over is counted by the TypeScript hs that answers it.

use serde_json::json;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime},
};

static HANDED: AtomicBool = AtomicBool::new(false);

/// The TypeScript hs answers, or helps answer, this command: it writes the line.
pub fn handed_over() {
    HANDED.store(true, Ordering::Relaxed);
}

/// <git common dir>, the same from every worktree and from a project in a folder of the repository, from git's own files, without starting git.
pub(crate) fn common_directory(root: &Path) -> Option<PathBuf> {
    let top = root.ancestors().find(|top| top.join(".git").exists())?;
    let dot = top.join(".git");
    Some(if dot.is_dir() {
        dot
    } else {
        let text = fs::read_to_string(&dot).ok()?;
        let git = top.join(text.strip_prefix("gitdir:")?.trim());
        match fs::read_to_string(git.join("commondir")) {
            Ok(pointer) => git.join(pointer.trim()),
            Err(_) => git,
        }
    })
}

/// Where this project's records are in the common directory; None when hs keeps no state there yet.
fn directory(root: &Path) -> Option<PathBuf> {
    let found = crate::state::records_in(&common_directory(root)?, root);
    found.is_dir().then_some(found)
}

/// `args` as front::native gives them: --root PATH, then the command. Keeping the line never fails the command.
pub fn note(args: &[String], took: Duration, code: u8) {
    if HANDED.load(Ordering::Relaxed) || std::env::var("HAYSTACK_TELEMETRY").is_ok_and(|v| v == "off") {
        return;
    }
    let [flag, root, rest @ ..] = args else { return };
    if flag != "--root" || rest.iter().any(|a| a == "--pure") {
        return;
    }
    let Some(directory) = directory(Path::new(root)) else { return };
    // What a repository's own tasks and tests run in it is not use of it (NS-838; invocations.ts says who sets this).
    let task_of = std::env::var_os("HAYSTACK_TASK_OF").and_then(|of| fs::canonicalize(of).ok());
    if task_of.is_some() && task_of == directory.parent().and_then(|common| fs::canonicalize(common).ok()) {
        return;
    }
    let mut flags: Vec<&str> = rest.iter().filter_map(|a| a.strip_prefix("--")).collect();
    flags.sort_unstable();
    let command = match rest {
        [register, show, ..] if register == "register" && show == "show" => "register show",
        [command, ..] => command.as_str(),
        [] => return,
    };
    let at = chrono::DateTime::<chrono::Utc>::from(SystemTime::now()).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let ms = u64::try_from(took.as_millis()).unwrap_or(u64::MAX);
    let line = json!({"at": at, "command": command, "flags": flags.join(" "), "answered": "native", "ms": ms, "code": code});
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(directory.join("invocations.ndjson")) {
        // One write, so lines from commands that end together never mix.
        let _ = file.write_all(format!("{line}\n").as_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::note;
    use std::{fs, time::Duration};

    #[test]
    fn a_line_has_the_shape_and_not_the_words_and_needs_hs_to_keep_state_there() {
        let root = std::env::temp_dir().join(format!("hsr-invocations-{}", std::process::id()));
        fs::create_dir_all(root.join(".git")).unwrap();
        let args = |words: &[&str]| {
            let mut all = vec!["--root".to_owned(), root.display().to_string()];
            all.extend(words.iter().map(|w| (*w).to_owned()));
            all
        };
        let log = root.join(".git/haystack/invocations.ndjson");
        note(&args(&["sprint"]), Duration::from_millis(3), 0);
        assert!(!log.exists());
        fs::create_dir(root.join(".git/haystack")).unwrap();
        note(&args(&["register", "--state", "secret", "--pri", "P1"]), Duration::from_millis(3), 0);
        note(&args(&["register", "show", "T-1"]), Duration::from_millis(3), 1);
        note(&args(&["verify", "--pure"]), Duration::from_millis(3), 0);
        let text = fs::read_to_string(&log).unwrap();
        fs::remove_dir_all(&root).unwrap();
        let lines: Vec<serde_json::Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines.len(), 2);
        assert_eq!((&lines[0]["command"], &lines[0]["flags"], &lines[0]["answered"]), (&"register".into(), &"pri state".into(), &"native".into()));
        assert_eq!((&lines[1]["command"], &lines[1]["code"]), (&"register show".into(), &1.into()));
        assert!(!text.contains("secret") && !text.contains("T-1"));
    }
}
