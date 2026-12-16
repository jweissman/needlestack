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

/// <git-dir>/haystack. One git call per root and process: whoever learns the git dir first (see `remember`) saves the rest.
pub fn directory(root: &Path) -> Result<PathBuf> {
    if let Ok(known) = DIRECTORIES.lock()
        && let Some((_, found)) = known.iter().find(|(at, _)| at == root)
    {
        return Ok(found.clone());
    }
    let git_dir = git(root, &["rev-parse", "--git-dir"])?;
    let found = root.join(git_dir).join("haystack");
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
