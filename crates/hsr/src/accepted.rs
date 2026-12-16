// NS-595: the accepted provider results the TypeScript hs keeps (<git-dir>/haystack/providers/NAME.json), read the way
// its views that run nothing read them (apps/haystack/src/facts.ts, reuseOnly): a result is believed when it has no
// fault and, for a provider that declares inputs, was made under the same key (command, short HEAD, the digest of its
// input files: measure.ts inputsKey), else when it was made at this revision. Anything else is None, and the front door
// hands the command to the TypeScript hs, which says why (stale, missing, failed).

use crate::{git, providers::Manifests};
use glob::{MatchOptions, Pattern};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

const OPTIONS: MatchOptions = MatchOptions {
    case_sensitive: true,
    require_literal_separator: true,
    require_literal_leading_dot: false,
};

/// Every provider with a command, as the TypeScript hs's providersOf names them; None when a table is neither a command
/// nor a patch (which the TypeScript hs judges).
fn commands(config: &Value) -> Option<Vec<(&String, &Value)>> {
    let mut found = Vec::new();
    for (name, provider) in config["provider"].as_object().into_iter().flatten() {
        match provider["command"].as_str() {
            Some(command) if !command.is_empty() => found.push((name, provider)),
            _ if provider["patch"].is_string() && provider["command"].is_null() => {}
            _ => return None,
        }
    }
    Some(found)
}

/// The accepted manifests of every provider, or None when any one is missing, faulty or stale.
pub fn read(root: &Path, config: &Value) -> Option<Manifests> {
    let providers = commands(config)?;
    let mut manifests = Manifests::new();
    if providers.is_empty() {
        return Some(manifests);
    }
    let head = git(root, &["rev-parse", "HEAD"]).ok()?;
    let short = git(root, &["rev-parse", "--short", "HEAD"]).ok()?;
    let directory = crate::state::directory(root).ok()?.join("providers");
    for (name, provider) in providers {
        let saved: Value =
            serde_json::from_slice(&fs::read(directory.join(format!("{name}.json"))).ok()?).ok()?;
        if saved["provider"] != *name || !saved["faults"].as_array().is_some_and(Vec::is_empty) {
            return None;
        }
        // The views say so when the last attempt failed after this result was accepted (readAtlas's words): not native.
        if let Ok(bytes) = fs::read(directory.join(format!("{name}.attempt.json")))
            && let Ok(attempt) = serde_json::from_slice::<Value>(&bytes)
            && attempt["faults"]
                .as_array()
                .is_some_and(|faults| !faults.is_empty())
            && attempt["at"].as_str().unwrap_or_default() > saved["at"].as_str().unwrap_or_default()
        {
            return None;
        }
        let inputs: Vec<&str> = crate::snapshot::strings(&provider["inputs"]).collect();
        if inputs.is_empty() {
            let dirty = !git(root, &["--no-optional-locks", "status", "--porcelain"])
                .ok()?
                .is_empty();
            let revision = if dirty {
                format!("{short}+dirty")
            } else {
                short.clone()
            };
            if saved["revision"].as_str() != Some(&revision) {
                return None;
            }
        } else {
            let command = format!("{}#{short}", provider["command"].as_str()?);
            let key = format!("provider:{name}@{}", inputs_key(root, &command, &inputs)?);
            if saved["input"].as_str() != Some(&key) {
                return None;
            }
        }
        let manifest = manifest_of(&saved, &head);
        let checked = crate::providers::manifest(root, provider, &head, &manifest.to_string());
        manifests.insert(name.clone(), checked.ok()?);
    }
    Some(manifests)
}

/// The schema-1 manifest an accepted result was made from, as far as hsr reads one.
fn manifest_of(saved: &Value, head: &str) -> Value {
    let mut manifest = Map::new();
    manifest.insert("schema".into(), json!(1));
    manifest.insert("revision".into(), json!(head));
    let pins: Vec<Value> = saved["pins"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|pin| {
            json!({"id":pin["name"],"capability":pin["capability"],"claim":pin["claim"],
                "proofs":saved["proofs"][pin["name"].as_str().unwrap_or_default()],
                "holds":pin["holds"],"detail":pin["detail"]})
        })
        .collect();
    manifest.insert("pins".into(), Value::Array(pins));
    for key in ["items", "capabilities", "ratchets"] {
        if saved.get(key).is_some() {
            manifest.insert(key.into(), saved[key].clone());
        }
    }
    Value::Object(manifest)
}

/// measure.ts inputsKey: "COUNT:" and 24 hex of sha256 over the command and each input file's path and content hash.
/// The content hash is the one the TypeScript hs memoized (inputs-files.json) for a file whose stat is as it was then;
/// a file with no matching entry gives None, so the command is handed over (hs refreshes the memo) and no content is read.
fn inputs_key(root: &Path, command: &str, inputs: &[&str]) -> Option<String> {
    let files = input_files(root, inputs)?;
    let memo: Value = serde_json::from_slice(
        &fs::read(
            crate::state::directory(root)
                .ok()?
                .join("inputs-files.json"),
        )
        .ok()?,
    )
    .ok()?;
    let mut hasher = Sha256::new();
    hasher.update(command.as_bytes());
    for path in &files {
        let known = memo.get(path)?.as_array()?;
        if known.first()?.as_str()? != stat_string(&root.join(path))? {
            return None;
        }
        hasher.update(format!("\0{path}\0{}", known.get(1)?.as_str()?).as_bytes());
    }
    let digest = crate::snapshot::hex(&hasher.finalize());
    Some(format!("{}:{}", files.len(), &digest[..24]))
}

/// measure.ts's per-file stat key: size, mtime in milliseconds as JavaScript prints it, inode.
#[cfg(unix)]
fn stat_string(path: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let stat = fs::metadata(path).ok()?;
    let mtime = stat.mtime() as f64 * 1e3 + stat.mtime_nsec() as f64 / 1e6;
    Some(format!("{}\0{}\0{}", stat.size(), mtime, stat.ino()))
}

#[cfg(not(unix))]
fn stat_string(_: &Path) -> Option<String> {
    None
}

/// The files a set of input globs matches, sorted as JavaScript sorts strings (measure.ts inputFiles): Bun.Glob with dot
/// files, no node_modules or .git, a pattern led by "!" taking its matches out again.
fn input_files(root: &Path, inputs: &[&str]) -> Option<Vec<String>> {
    let kept = |path: &str| {
        !path.contains("node_modules/")
            && !path.starts_with(".git/")
            && !path.starts_with("node_modules")
    };
    let patterns = |texts: Vec<&str>| -> Option<Vec<(Vec<String>, Pattern)>> {
        texts
            .into_iter()
            .flat_map(crate::paths::brace_alternatives)
            .map(|alternative| {
                let pattern = Pattern::new(&alternative).ok()?;
                Some((alternative.split('/').map(str::to_owned).collect(), pattern))
            })
            .collect()
    };
    let skip = patterns(inputs.iter().filter_map(|p| p.strip_prefix('!')).collect())?;
    let mut files = std::collections::BTreeSet::new();
    for (segments, pattern) in patterns(
        inputs
            .iter()
            .copied()
            .filter(|p| !p.starts_with('!'))
            .collect(),
    )? {
        let wild = segments
            .iter()
            .position(|s| s.contains(['*', '?', '[', '{']));
        let Some(wild) = wild else {
            let path = segments.join("/");
            if root.join(&path).is_file() && kept(&path) {
                files.insert(path);
            }
            continue;
        };
        let base = segments[..wild].join("/");
        let mut found = Vec::new();
        walk(root, &base, &kept, &mut found).ok()?;
        files.extend(
            found
                .into_iter()
                .filter(|path| pattern.matches_with(path, OPTIONS)),
        );
    }
    let mut files: Vec<String> = files
        .into_iter()
        .filter(|path| {
            !skip
                .iter()
                .any(|(_, pattern)| pattern.matches_with(path, OPTIONS))
        })
        .collect();
    files.sort_by_key(|path| path.encode_utf16().collect::<Vec<_>>());
    Some(files)
}

fn walk(
    root: &Path,
    directory: &str,
    kept: &impl Fn(&str) -> bool,
    found: &mut Vec<String>,
) -> std::io::Result<()> {
    let entries = match fs::read_dir(root.join(directory)) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = if directory.is_empty() {
            name
        } else {
            format!("{directory}/{name}")
        };
        let kind = entry.file_type()?;
        if kind.is_dir() {
            if kept(&format!("{path}/")) {
                walk(root, &path, kept, found)?;
            }
        } else if (kind.is_file() || (kind.is_symlink() && entry.path().is_file())) && kept(&path) {
            found.push(path);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(dir: &Path, args: &[&str]) {
        let status = std::process::Command::new("git")
            .current_dir(dir)
            .args([
                "-c",
                "user.name=hsr",
                "-c",
                "user.email=hsr@example.invalid",
            ])
            .args(args)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "{args:?}");
    }

    // NS-595: an accepted result is believed while its inputs are as they were, and only then.
    #[test]
    fn an_accepted_result_is_read_while_fresh_and_never_when_stale_or_failed() {
        let dir = std::env::temp_dir().join(format!("hsr-ns595-accepted-{}", std::process::id()));
        fs::create_dir_all(dir.join("spec")).unwrap();
        run(&dir, &["init", "-q"]);
        let config = "[register]\nsources = [\"provider:specs\"]\n[provider.specs]\ncommand = \"bun provide.ts\"\ninputs = [\"spec/**\"]\n";
        fs::write(dir.join(".haystack"), config).unwrap();
        fs::write(dir.join("spec/a.mag"), "one").unwrap();
        run(&dir, &["add", "-A"]);
        run(&dir, &["commit", "-qm", "one"]);
        let config = crate::snapshot::config(&dir).unwrap();
        assert!(
            read(&dir, &config).is_none(),
            "no accepted result yet: hand over"
        );
        let short = git(&dir, &["rev-parse", "--short", "HEAD"]).unwrap();
        // No memo of the inputs' stats: handed over, not hashed.
        assert!(inputs_key(&dir, "x", &["spec/**"]).is_none());
        let memoize = |text: &str| {
            let path = dir.join("spec/a.mag");
            let sum = crate::snapshot::hex(&Sha256::digest(text.as_bytes()));
            let memo = json!({"spec/a.mag":[stat_string(&path).unwrap(), &sum[..32]]});
            let at = crate::state::directory(&dir).unwrap();
            fs::create_dir_all(&at).unwrap();
            fs::write(at.join("inputs-files.json"), memo.to_string()).unwrap();
        };
        memoize("one");
        // Matching memos answer without reading the file's contents.
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir.join("spec/a.mag"), fs::Permissions::from_mode(0o000)).unwrap();
        let key = inputs_key(&dir, &format!("bun provide.ts#{short}"), &["spec/**"]).unwrap();
        fs::set_permissions(dir.join("spec/a.mag"), fs::Permissions::from_mode(0o644)).unwrap();
        let saved = json!({"provider":"specs","revision":short,"at":"2026-12-16T10:00:00.000Z","input":format!("provider:specs@{key}"),
            "pins":[],"faults":[],"proofs":{},"items":[{"id":"S-1","what":"one","state":"open"}]});
        let providers = crate::state::directory(&dir).unwrap().join("providers");
        fs::create_dir_all(&providers).unwrap();
        fs::write(providers.join("specs.json"), saved.to_string()).unwrap();
        let manifests = read(&dir, &config).expect("fresh: answered from the accepted result");
        assert_eq!(manifests["specs"]["items"][0]["id"], "S-1");
        fs::write(
            providers.join("specs.attempt.json"),
            json!({"at":"2026-12-16T11:00:00.000Z","faults":["provider specs exited 1"]})
                .to_string(),
        )
        .unwrap();
        assert!(
            read(&dir, &config).is_none(),
            "a later failed attempt is the TypeScript hs's to say"
        );
        fs::remove_file(providers.join("specs.attempt.json")).unwrap();
        assert!(read(&dir, &config).is_some());
        fs::write(dir.join("spec/a.mag"), "two").unwrap();
        assert!(
            read(&dir, &config).is_none(),
            "an input changed: stale, handed over"
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn input_globs_reach_what_bun_glob_reaches() {
        let dir = std::env::temp_dir().join(format!("hsr-ns595-glob-{}", std::process::id()));
        for file in [
            "spec/a.mag",
            "spec/deep/b.mag",
            ".hidden/c",
            "node_modules/x/y",
            "src/z.ts",
            "run.ts",
        ] {
            let path = dir.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, file).unwrap();
        }
        let got = |inputs: &[&str]| input_files(&dir, inputs).unwrap();
        assert_eq!(got(&["spec/**"]), ["spec/a.mag", "spec/deep/b.mag"]);
        assert_eq!(got(&["spec/*"]), ["spec/a.mag"]);
        assert_eq!(got(&["**/*.ts", "run.ts"]), ["run.ts", "src/z.ts"]);
        assert_eq!(
            got(&["**", "!spec/**"]),
            [".hidden/c", "run.ts", "src/z.ts"]
        );
        assert_eq!(
            got(&["{spec,src}/**", "missing/**"]),
            ["spec/a.mag", "spec/deep/b.mag", "src/z.ts"]
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
