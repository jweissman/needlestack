use crate::{Result, git, providers::Manifests};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

static DIRECTORIES: Mutex<Vec<(PathBuf, PathBuf)>> = Mutex::new(Vec::new());

/// Where a project's own records are in a git directory: `haystack`, and `haystack/within/FOLDER` for a project that is a folder of a larger
/// repository (NS-957; recordsIn in apps/haystack/src/gitmemo.ts says the same).
pub fn records_in(git_dir: &Path, root: &Path) -> PathBuf {
    let own = git_dir.join("haystack");
    match root.ancestors().find(|top| top.join(".git").exists()).and_then(|top| root.strip_prefix(top).ok()) {
        Some(below) if !below.as_os_str().is_empty() => own.join("within").join(below),
        _ => own,
    }
}

/// Where this checkout keeps hs's records. One git call per root and process: whoever learns the git dir first (see `remember`) saves the rest.
pub fn directory(root: &Path) -> Result<PathBuf> {
    if let Ok(known) = DIRECTORIES.lock()
        && let Some((_, found)) = known.iter().find(|(at, _)| at == root)
    {
        return Ok(found.clone());
    }
    let git_dir = git(root, &["rev-parse", "--git-dir"])?;
    let found = records_in(&root.join(git_dir), root);
    remember(root, &found);
    Ok(found)
}

pub fn remember(root: &Path, directory: &Path) {
    if let Ok(mut known) = DIRECTORIES.lock() {
        known.retain(|(at, _)| at != root);
        known.push((root.to_path_buf(), directory.to_path_buf()));
    }
}

pub fn load(root: &Path, digest: &str) -> Value {
    (|| -> Result<Value> {
        let value: Value = serde_json::from_reader(fs::File::open(
            directory(root)?.join("hsr-providers-v1.json"),
        )?)?;
        Ok(if value["inputs"] == digest {
            value["manifests"].clone()
        } else {
            Value::Null
        })
    })()
    .unwrap_or(Value::Null)
}

pub fn save(root: &Path, digest: &str, manifests: &Manifests) -> Result<()> {
    let path = directory(root)?.join("hsr-providers-v1.json");
    fs::create_dir_all(path.parent().unwrap())?;
    let instant = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    let temporary = path.with_extension(format!("{}-{instant}.tmp", std::process::id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)?;
    let written = (|| -> Result<()> {
        serde_json::to_writer(&mut file, &json!({"inputs":digest,"manifests":manifests}))?;
        file.flush()?;
        file.sync_all()?;
        fs::rename(&temporary, &path)?;
        Ok(())
    })();
    if written.is_err() {
        let _ = fs::remove_file(temporary);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::records_in;
    use std::fs;

    #[test]
    fn a_project_in_a_folder_of_a_larger_repository_has_records_of_its_own() {
        let top = std::env::temp_dir().join(format!("hsr-records-{}", std::process::id()));
        let inner = top.join("examples/inner");
        fs::create_dir_all(top.join(".git")).unwrap();
        fs::create_dir_all(&inner).unwrap();
        let git = top.join(".git");
        let (outer_at, inner_at) = (records_in(&git, &top), records_in(&git, &inner));
        let notes = crate::intake::notes_path(&inner, &serde_json::json!({}));
        fs::remove_dir_all(&top).unwrap();
        assert_eq!(outer_at, git.join("haystack"));
        assert_eq!(inner_at, git.join("haystack/within/examples/inner"));
        assert_eq!(notes, git.join("haystack/notes.md")); // the notes log is the whole clone's
    }
}
