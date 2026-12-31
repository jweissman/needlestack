// NS-595: the accepted provider results the TypeScript hs keeps (<git-dir>/haystack/providers/accepted.json naming one
// generation: gen-ID/NAME.json, NS-608; the manifest is opened once and only the files it names are read), read the way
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

static HEAD: std::sync::Mutex<Vec<(std::path::PathBuf, String, String)>> =
    std::sync::Mutex::new(Vec::new());

/// The HEAD `read` already learned for this root, if it ran: the front door asks git once.
pub fn known_head(root: &Path) -> Option<String> {
    HEAD.lock()
        .ok()?
        .iter()
        .find(|(at, _, _)| at == root)
        .map(|(_, head, _)| head.clone())
}

/// Its short name, learned by the same call.
pub fn known_short(root: &Path) -> Option<String> {
    HEAD.lock()
        .ok()?
        .iter()
        .find(|(at, _, _)| at == root)
        .map(|(_, _, short)| short.clone())
}

/// NS-608: the accepted manifest, opened once: { schema: 2, generation, providers: { NAME: "gen-ID/NAME.json" } }. A
/// missing, malformed or other-schema manifest (the old layout kept providers/NAME.json) is no accepted result.
fn accepted_files(directory: &Path) -> Option<Map<String, Value>> {
    let manifest: Value =
        serde_json::from_slice(&fs::read(directory.join("accepted.json")).ok()?).ok()?;
    if manifest["schema"].as_u64()? != 2 || !manifest["generation"].is_string() {
        return None;
    }
    let files = manifest["providers"].as_object()?.clone();
    for file in files.values() {
        let parts: Vec<&str> = file.as_str()?.split('/').collect();
        let word = |part: &str| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
        };
        if parts.len() != 2
            || !parts[0].starts_with("gen-")
            || !parts[1].ends_with(".json")
            || !parts.iter().all(|part| word(part))
            || parts.iter().any(|part| part.starts_with(".."))
        {
            return None;
        }
    }
    Some(files)
}

/// When a run was made, without the rest of it: most attempts are older than the result that stands.
#[derive(serde::Deserialize)]
struct Dated {
    #[serde(default)]
    at: String,
}

/// Whether two runs were made from different inputs; where none are declared, whether they say different things.
fn differs(run: &Value, accepted: &Value) -> bool {
    if run["input"].is_string() || accepted["input"].is_string() {
        return run["input"] != accepted["input"];
    }
    let said = |v: &Value| {
        let mut v = v.clone();
        v["at"] = Value::Null;
        v
    };
    said(run) != said(accepted)
}

/// The accepted manifests of every provider, or None when any one is missing, faulty or stale.
pub fn read(root: &Path, config: &Value) -> Option<Manifests> {
    let providers = commands(config)?;
    let mut manifests = Manifests::new();
    if providers.is_empty() {
        return Some(manifests);
    }
    // One git call for the git dir, HEAD and its short name; the same answer serves the rest of this process.
    let both = git(root, &["rev-parse", "--git-dir", "HEAD", "--short", "HEAD"]).ok()?;
    let mut lines = both.lines();
    let state = crate::state::records_in(&root.join(lines.next()?), root);
    let head = lines.next()?.to_owned();
    let short = lines.next()?.to_owned();
    crate::state::remember(root, &state);
    HEAD.lock().ok()?.push((root.to_path_buf(), head.clone(), short.clone()));
    let directory = state.join("providers");
    // Everything that needs no git and no walk decides first: each saved result, then the file memo's version.
    let mut all = Vec::new();
    let files = accepted_files(&directory)?;
    for (name, provider) in providers {
        let file = files.get(name.as_str())?.as_str()?;
        let saved: Value = serde_json::from_slice(&fs::read(directory.join(file)).ok()?).ok()?;
        if saved["provider"] != *name || !saved["faults"].as_array().is_some_and(Vec::is_empty) {
            return None;
        }
        // The views say so when the last attempt failed after this result was accepted (readAtlas's words), and may show a
        // newer run made from something else in its place (providers.ts standsBefore, NS-1004): not native.
        if let Ok(bytes) = fs::read(directory.join(format!("{name}.attempt.json")))
            && serde_json::from_slice::<Dated>(&bytes)
                .is_ok_and(|attempt| attempt.at.as_str() > saved["at"].as_str().unwrap_or_default())
            && let Ok(attempt) = serde_json::from_slice::<Value>(&bytes)
            && (attempt["faults"]
                .as_array()
                .is_some_and(|faults| !faults.is_empty())
                || differs(&attempt, &saved))
        {
            return None;
        }
        all.push((name, provider, saved));
    }
    for (name, provider, saved) in all {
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
            let files = inputs_key(root, &command, &inputs)?;
            // Globs that match no file say nothing of what the result depends on: measure.ts keeps none under them (NS-926).
            if files.starts_with("0:")
                || saved["input"].as_str() != Some(&format!("provider:{name}@{files}"))
            {
                return None;
            }
        }
        let checked = crate::providers::checked(root, provider, &head, manifest_of(saved, &head));
        manifests.insert(name.clone(), checked.ok()?);
    }
    Some(manifests)
}

/// The schema-1 manifest an accepted result was made from, as far as hsr reads one.
fn manifest_of(mut saved: Value, head: &str) -> Value {
    let mut manifest = Map::new();
    manifest.insert("schema".into(), json!(1));
    manifest.insert("revision".into(), json!(head));
    let mut proofs = saved["proofs"].take();
    let given = saved["pins"].take();
    let pins: Vec<Value> = given
        .as_array()
        .into_iter()
        .flatten()
        .map(|pin| {
            let proofs = proofs.get_mut(pin["name"].as_str().unwrap_or_default()).map(Value::take);
            json!({"id":pin["name"],"capability":pin["capability"],"claim":pin["claim"],
                "proofs":proofs,"holds":pin["holds"],"detail":pin["detail"]})
        })
        .collect();
    manifest.insert("pins".into(), Value::Array(pins));
    for key in ["items", "capabilities", "ratchets"] {
        if let Some(list) = saved.get_mut(key) {
            manifest.insert(key.into(), list.take());
        }
    }
    Value::Object(manifest)
}

/// The per-set memos the TypeScript hs keeps (inputs-sets.json, inputs-lists.json): {"version":2,"sets":{setKey:{..}}}.
fn set_memo(root: &Path, name: &str) -> Option<Map<String, Value>> {
    let memo: Value =
        serde_json::from_slice(&fs::read(crate::state::directory(root).ok()?.join(name)).ok()?)
            .ok()?;
    if memo["version"].as_u64()? != MEMO_VERSION {
        return None;
    }
    match memo {
        Value::Object(mut object) => match object.remove("sets")? {
            Value::Object(sets) => Some(sets),
            _ => None,
        },
        _ => None,
    }
}

/// The key of a set of inputs without walking its tree or reading a file's memo: measure.ts keeps the sorted list of
/// files with each directory's mtime (nanoseconds), and a fingerprint of the files' integer identities. Directories as
/// they were, and a fingerprint as it was, give the key it gave. None says only "not decided here".
fn remembered_key(root: &Path, command: &str, inputs: &[&str]) -> Option<String> {
    let mut hasher = Sha256::new();
    hasher.update(command.as_bytes());
    hasher.update(b"\0");
    hasher.update(inputs.join("\0").as_bytes());
    let set = crate::snapshot::hex(&hasher.finalize())[..24].to_owned();
    let sets = set_memo(root, "inputs-sets.json")?;
    let kept = sets.get(&set)?;
    let lists = set_memo(root, "inputs-lists.json")?;
    let listed = lists.get(&set)?;
    for entry in listed["dirs"].as_array()? {
        let entry = entry.as_array()?;
        if directory_mtime(&root.join(entry.first()?.as_str()?)) != entry.get(1)?.as_str()? {
            return None;
        }
    }
    let mut fingerprint = Sha256::new();
    fingerprint.update(listed["hash"].as_str()?.as_bytes());
    let files: Vec<&str> = listed["files"].as_array()?.iter().map(Value::as_str).collect::<Option<_>>()?;
    for (size, nanos, inode) in stats(root, &files) {
        for number in [size, nanos, inode] {
            fingerprint.update(number.to_le_bytes());
        }
    }
    let digest = crate::snapshot::hex(&fingerprint.finalize());
    if kept["stat"].as_str()? != &digest[..32] {
        return None;
    }
    Some(kept["key"].as_str()?.to_owned())
}

/// What each file is on disk, in the order given; many are asked by a few threads, since it is the disk that is waited for.
fn stats(root: &Path, files: &[&str]) -> Vec<(i64, i64, i64)> {
    let of = |part: &[&str]| -> Vec<_> { part.iter().map(|path| file_stat(&root.join(path)).unwrap_or((-1, 0, 0))).collect() };
    if files.len() < 512 {
        return of(files);
    }
    std::thread::scope(|scope| {
        let parts: Vec<_> = files.chunks(files.len().div_ceil(6)).map(|part| scope.spawn(move || of(part))).collect();
        parts.into_iter().flat_map(|part| part.join().unwrap_or_default()).collect()
    })
}

#[cfg(unix)]
fn directory_mtime(path: &Path) -> String {
    file_stat(path).map_or("-1".into(), |(_, nanos, _)| nanos.to_string())
}

#[cfg(not(unix))]
fn directory_mtime(_: &Path) -> String {
    "-1".into()
}

/// size, mtime in integer nanoseconds, inode: what measure.ts reads with stat's bigint.
#[cfg(unix)]
fn file_stat(path: &Path) -> Option<(i64, i64, i64)> {
    use std::os::unix::fs::MetadataExt;
    let stat = fs::metadata(path).ok()?;
    let nanos = i128::from(stat.mtime()) * 1_000_000_000 + i128::from(stat.mtime_nsec());
    Some((
        stat.size() as i64,
        i64::try_from(nanos).ok()?,
        stat.ino() as i64,
    ))
}

#[cfg(not(unix))]
fn file_stat(_: &Path) -> Option<(i64, i64, i64)> {
    None
}

/// The per-file memo the TypeScript hs keeps (inputs-files.json): {"version":2,"files":{path:[identity,hash]}}. A memo
/// of another version, or none, is no memo: every file would be unknown, so the command is handed over.
const MEMO_VERSION: u64 = 2;

fn file_memo(root: &Path) -> Option<Map<String, Value>> {
    let memo: Value = serde_json::from_slice(
        &fs::read(
            crate::state::directory(root)
                .ok()?
                .join("inputs-files.json"),
        )
        .ok()?,
    )
    .ok()?;
    if memo["version"].as_u64()? != MEMO_VERSION {
        return None;
    }
    match memo {
        Value::Object(mut object) => match object.remove("files")? {
            Value::Object(files) => Some(files),
            _ => None,
        },
        _ => None,
    }
}

/// measure.ts inputsKey: "COUNT:" and 24 hex of sha256 over the command and each input file's path and content hash.
/// The content hash is the one the TypeScript hs memoized for a file whose identity is as it was then; a file with no
/// matching entry gives None, so the command is handed over (hs refreshes the memo) and no content is read.
fn inputs_key(root: &Path, command: &str, inputs: &[&str]) -> Option<String> {
    if let Some(key) = remembered_key(root, command, inputs) {
        return Some(key);
    }
    let memo = file_memo(root)?;
    let files = input_files(root, inputs)?;
    let mut hasher = Sha256::new();
    hasher.update(command.as_bytes());
    for path in &files {
        let known = memo.get(path)?.as_array()?;
        if known.first()?.as_str()? != identity(&root.join(path))? {
            return None;
        }
        hasher.update(format!("\0{path}\0{}", known.get(1)?.as_str()?).as_bytes());
    }
    let digest = crate::snapshot::hex(&hasher.finalize());
    Some(format!("{}:{}", files.len(), &digest[..24]))
}

/// A file's identity, as measure.ts writes it: size, mtime in whole nanoseconds since the epoch, inode, joined by NUL.
/// All integers, so the two languages print the same text; no float is ever compared.
#[cfg(unix)]
fn identity(path: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let stat = fs::metadata(path).ok()?;
    Some(identity_of(
        stat.size(),
        stat.mtime(),
        stat.mtime_nsec(),
        stat.ino(),
    ))
}

#[cfg(not(unix))]
fn identity(_: &Path) -> Option<String> {
    None
}

fn identity_of(size: u64, seconds: i64, nanoseconds: i64, inode: u64) -> String {
    let nanos = i128::from(seconds) * 1_000_000_000 + i128::from(nanoseconds);
    format!("{size}\0{nanos}\0{inode}")
}

/// The files a set of input globs matches, sorted as JavaScript sorts strings (measure.ts inputFiles): Bun.Glob with dot
/// files, no .git, node_modules only for a pattern that names it (NS-1056), a pattern led by "!" taking its matches out again.
fn input_files(root: &Path, inputs: &[&str]) -> Option<Vec<String>> {
    let kept = |named: bool, path: &str| {
        path != ".git" // a linked worktree's: a file that names the worktree
            && !path.starts_with(".git/")
            && (named || (!path.contains("node_modules/") && !path.starts_with("node_modules")))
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
        let named = segments.iter().any(|segment| segment == "node_modules");
        let kept = |path: &str| kept(named, path);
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
        assert!(file_memo(&dir).is_none());
        let memoize = |text: &str| {
            let path = dir.join("spec/a.mag");
            let sum = crate::snapshot::hex(&Sha256::digest(text.as_bytes()));
            let memo =
                json!({"version":2,"files":{"spec/a.mag":[identity(&path).unwrap(), &sum[..32]]}});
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
        // The old layout (providers/NAME.json, no manifest) is no accepted result.
        fs::write(providers.join("specs.json"), saved.to_string()).unwrap();
        assert!(read(&dir, &config).is_none(), "old layout: handed over");
        let publish = |generation: &str, saved: &Value| {
            fs::create_dir_all(providers.join(generation)).unwrap();
            fs::write(providers.join(generation).join("specs.json"), saved.to_string()).unwrap();
            fs::write(
                providers.join("accepted.json"),
                json!({"schema":2,"generation":generation,"providers":{"specs":format!("{generation}/specs.json")}}).to_string(),
            )
            .unwrap();
        };
        publish("gen-a", &saved);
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
        // A newer whole run made from other inputs may be shown in its place (NS-1004); one made from the same says the same.
        for (input, native) in [("provider:specs@other", false), (saved["input"].as_str().unwrap(), true)] {
            let mut run = saved.clone();
            run["at"] = json!("2026-12-16T11:00:00.000Z");
            run["input"] = json!(input);
            fs::write(providers.join("specs.attempt.json"), run.to_string()).unwrap();
            assert_eq!(read(&dir, &config).is_some(), native, "a newer run from {input}");
        }
        fs::remove_file(providers.join("specs.attempt.json")).unwrap();
        assert!(read(&dir, &config).is_some());
        // A generation written but never named leaves the named one readable; a manifest naming a file that is not
        // there, or a path outside providers/gen-ID/, is no accepted result.
        fs::create_dir_all(providers.join("gen-b")).unwrap();
        fs::write(providers.join("gen-b/specs.json"), "{ torn").unwrap();
        assert!(read(&dir, &config).is_some(), "an unnamed generation is never read");
        for named in ["gen-c/specs.json", "../specs.json", "gen-a/../specs.json"] {
            fs::write(
                providers.join("accepted.json"),
                json!({"schema":2,"generation":"gen-c","providers":{"specs":named}}).to_string(),
            )
            .unwrap();
            assert!(read(&dir, &config).is_none(), "{named}: not a readable generation");
        }
        publish("gen-a", &saved);
        assert!(read(&dir, &config).is_some());
        fs::write(dir.join("spec/a.mag"), "two").unwrap();
        assert!(
            read(&dir, &config).is_none(),
            "an input changed: stale, handed over"
        );
        fs::write(dir.join("spec/a.mag"), "one").unwrap();
        memoize("one");
        assert!(
            read(&dir, &config).is_some(),
            "restored and re-memoized: fresh again"
        );
        let at = crate::state::directory(&dir)
            .unwrap()
            .join("inputs-files.json");
        let old = fs::read_to_string(&at)
            .unwrap()
            .replace("\"version\":2", "\"version\":1");
        fs::write(&at, old).unwrap();
        assert!(
            read(&dir, &config).is_none(),
            "a memo of another version is no memo"
        );
        // Globs that match no file (NS-926): a result kept under them, as hs 0.5.2 did, is never fresh.
        memoize("one");
        let command = format!("bun provide.ts#{short}");
        let none = inputs_key(&dir, &command, &["spce/**"]).unwrap();
        assert!(none.starts_with("0:"));
        let mut mistyped = saved.clone();
        mistyped["input"] = json!(format!("provider:specs@{none}"));
        publish("gen-a", &mistyped);
        let mut config = config.clone();
        config["provider"]["specs"]["inputs"] = json!(["spce/**"]);
        assert!(
            read(&dir, &config).is_none(),
            "inputs that match no file: handed over"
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
        // NS-1056: a pattern that names node_modules means it.
        assert_eq!(got(&["node_modules/x/y"]), ["node_modules/x/y"]);
        assert_eq!(
            got(&["node_modules/x/*", "*.ts"]),
            ["node_modules/x/y", "run.ts"]
        );
        fs::remove_dir_all(dir).unwrap();
    }

    // NS-606: the identity is integers only, nanoseconds in full, never a float's rounding.
    #[test]
    fn identity_is_integer_nanoseconds() {
        assert_eq!(
            identity_of(12, 1_765_900_000, 906_251_234, 99),
            "12\01765900000906251234\099"
        );
        assert_ne!(
            identity_of(1, 5, 906_200_000, 1),
            identity_of(1, 5, 906_300_000, 1)
        );
        assert_eq!(identity_of(0, 0, 0, 0), "0\00\00");
    }

    // NS-606: the remembered key needs the set's memos as the TypeScript hs writes them, and gives way to any change.
    #[test]
    fn a_remembered_key_is_given_only_while_directories_and_files_are_as_they_were() {
        let dir = std::env::temp_dir().join(format!("hsr-ns606-remembered-{}", std::process::id()));
        fs::create_dir_all(dir.join("spec")).unwrap();
        run(&dir, &["init", "-q"]);
        fs::write(dir.join("spec/a.mag"), "one").unwrap();
        let (command, inputs) = ("cmd#abc", ["spec/**"]);
        let mut set = Sha256::new();
        set.update(format!("{command}\0{}", inputs.join("\0")).as_bytes());
        let set = crate::snapshot::hex(&set.finalize())[..24].to_owned();
        let fingerprint = |list: &str| {
            let mut hasher = Sha256::new();
            hasher.update(list.as_bytes());
            let (size, nanos, inode) = file_stat(&dir.join("spec/a.mag")).unwrap();
            for number in [size, nanos, inode] {
                hasher.update(number.to_le_bytes());
            }
            crate::snapshot::hex(&hasher.finalize())[..32].to_owned()
        };
        let at = crate::state::directory(&dir).unwrap();
        fs::create_dir_all(&at).unwrap();
        let write = |version: u64| {
            let (_, nanos, _) = file_stat(&dir.join("spec")).unwrap();
            fs::write(at.join("inputs-lists.json"), json!({"version":version,"sets":{&set:{"dirs":[["spec", nanos.to_string()]],"files":["spec/a.mag"],"hash":"h"}}}).to_string()).unwrap();
            fs::write(
                at.join("inputs-sets.json"),
                json!({"version":version,"sets":{&set:{"stat":fingerprint("h"),"key":"1:k"}}})
                    .to_string(),
            )
            .unwrap();
        };
        write(2);
        assert_eq!(
            remembered_key(&dir, command, &inputs).as_deref(),
            Some("1:k")
        );
        write(1);
        assert!(
            remembered_key(&dir, command, &inputs).is_none(),
            "another version is no memo"
        );
        write(2);
        fs::write(dir.join("spec/a.mag"), "longer").unwrap();
        assert!(
            remembered_key(&dir, command, &inputs).is_none(),
            "a changed file gives way"
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
