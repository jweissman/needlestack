use crate::Result;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::LazyLock,
};

/// Where a repository's notes are: the file it names, its docs/notes.md, or the log under git's common directory (apps/haystack/src/notes.ts).
pub fn notes_path(root: &Path, config: &Value) -> PathBuf {
    let named = config["register"]["intake"].as_str();
    let kept = root.join(named.unwrap_or("docs/notes.md"));
    if named.is_some() || kept.exists() {
        return kept;
    }
    crate::invocations::common_directory(root).map_or(kept, |common| common.join("haystack/notes.md"))
}

#[derive(Serialize)]
pub struct Note<'a> {
    line: usize,
    at: &'a str,
    author: &'a str,
    text: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub triaged: Option<&'a str>,
}

pub fn notes(text: &str) -> impl Iterator<Item = Note<'_>> {
    static LINE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^- (\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?) ([^:]+): (.*?)(?: → ([A-Za-z][A-Za-z0-9_-]*-\d+|none(?::\S*)?))?$").unwrap()
    });
    text.lines().enumerate().filter_map(|(index, line)| {
        let note = LINE.captures(line)?;
        Some(Note {
            line: index + 1,
            at: note.get(1)?.as_str(),
            author: note.get(2)?.as_str().trim(),
            text: note.get(3)?.as_str().trim(),
            triaged: note.get(4).map(|value| value.as_str()),
        })
    })
}

pub fn read_optional(path: &Path) -> Result<String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::notes_path;
    use serde_json::json;
    use std::fs;

    #[test]
    fn notes_are_in_the_file_the_repository_keeps_or_in_one_log_for_every_worktree() {
        let top = std::env::temp_dir().join(format!("hsr-intake-{}", std::process::id()));
        let (main, lane) = (top.join("main"), top.join("lane"));
        fs::create_dir_all(main.join(".git/worktrees/lane")).unwrap();
        fs::write(main.join(".git/worktrees/lane/commondir"), "../..\n").unwrap();
        fs::create_dir(&lane).unwrap();
        fs::write(lane.join(".git"), format!("gitdir: {}\n", main.join(".git/worktrees/lane").display())).unwrap();
        fs::create_dir(main.join(".git/haystack")).unwrap();
        let log = main.join(".git/haystack/notes.md");
        fs::write(&log, "").unwrap();
        let none = json!({});
        assert_eq!(notes_path(&main, &none), log);
        assert_eq!(fs::canonicalize(notes_path(&lane, &none)).unwrap(), fs::canonicalize(&log).unwrap());
        assert_eq!(notes_path(&main, &json!({"register":{"intake":"said.md"}})), main.join("said.md"));
        fs::create_dir(main.join("docs")).unwrap();
        fs::write(main.join("docs/notes.md"), "").unwrap();
        assert_eq!(notes_path(&main, &none), main.join("docs/notes.md"));
        fs::remove_dir_all(&top).unwrap();
    }
}
