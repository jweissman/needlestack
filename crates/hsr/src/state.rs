use crate::{Result, git, providers::Manifests};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub fn directory(root: &Path) -> Result<PathBuf> {
    let git_dir = git(root, &["rev-parse", "--git-dir"])?;
    Ok(root.join(git_dir).join("haystack"))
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
