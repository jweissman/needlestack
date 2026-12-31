// The native front door (NS-346). Installed as `hs`, this binary answers the commands whose output is proven equal to
// the TypeScript hs's (scripts/parity.ts --porcelain) and hands every other command to the TypeScript hs, unchanged:
// the same arguments, environment, working directory and exit code. A user never chooses an implementation.

use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
};

/// What the front door answers, from one file that scripts/parity.ts reads too (crates/hsr/native.json): the exact
/// commands (`commands`) and the register list's filters (`filters`: each at most once; any other word, `--where`,
/// `--grep`, `--by`, `--fields` or an `=` form, is handed over). `register show ID...` (ids only) is answered by show.rs.
#[derive(serde::Deserialize)]
struct Spec<'a> {
    #[serde(borrow)]
    commands: Vec<Vec<&'a str>>,
    #[serde(borrow)]
    filters: Vec<&'a str>,
}

static SPEC: std::sync::LazyLock<Spec<'static>> =
    std::sync::LazyLock::new(|| serde_json::from_str(include_str!("../native.json")).expect("native.json"));

/// The filters of `register [FLAG VALUE]...`, or None when the words are anything else.
pub fn list_filters(words: &[String]) -> Option<Vec<(&'static str, String)>> {
    let mut out: Vec<(&'static str, String)> = Vec::new();
    let mut at = 0;
    while at < words.len() {
        let flag = *SPEC.filters.iter().find(|f| **f == words[at])?;
        let value = words.get(at + 1)?;
        if value.is_empty() || value.starts_with('-') || out.iter().any(|(f, _)| *f == flag) {
            return None;
        }
        out.push((flag, value.clone()));
        at += 2;
    }
    Some(out)
}

/// The accepted provider results a native answer is made from (set by `native` when the repository has providers).
static ACCEPTED: std::sync::OnceLock<crate::providers::Manifests> = std::sync::OnceLock::new();

pub fn accepted() -> Option<&'static crate::providers::Manifests> {
    ACCEPTED.get()
}

fn census_readable(root: &Path, census: &serde_json::Value) -> Option<()> {
    let file = root.join(census.as_str()?);
    if !file.exists() {
        return Some(());
    }
    let held: serde_json::Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    let lists = ["items", "capabilities", "pins", "ratchets"]
        .iter()
        .all(|key| match held.get(key) {
            None => true,
            Some(list) => list
                .as_array()
                .is_some_and(|ids| ids.iter().all(serde_json::Value::is_string)),
        });
    (held.is_object() && lists).then_some(())
}

/// The TypeScript hs to hand a command to: $HS_FALLBACK, else `hs-ts` beside this binary (a release archive).
pub fn fallback() -> Option<PathBuf> {
    if let Some(path) = env::var_os("HS_FALLBACK").filter(|p| !p.is_empty()) {
        return Some(PathBuf::from(path));
    }
    let exe = env::current_exe().ok()?;
    let sibling = exe.with_file_name(if cfg!(windows) { "hs-ts.exe" } else { "hs-ts" });
    sibling.is_file().then_some(sibling)
}

/// What only the reference implementation answers (a configured verify gate, a mission) is asked of it.
pub fn reference(root: &Path) -> crate::Result<Command> {
    crate::invocations::handed_over();
    let mut command = if let Some(target) = fallback() {
        Command::new(target)
    } else {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../bin/hs");
        if !source.is_file() {
            return Err("this question needs hs-ts beside hsr or HS_FALLBACK".into());
        }
        Command::new(source)
    };
    command.arg("--root").arg(root);
    Ok(command)
}

/// Whether this process is the front door: run as `hs`, or given a fallback.
pub fn active() -> bool {
    env::var_os("HS_FALLBACK").is_some()
        || env::current_exe()
            .ok()
            .and_then(|exe| exe.file_stem().map(|s| s == "hs"))
            .unwrap_or(false)
}

/// hs's own root rule (apps/haystack/src/cli.ts): the nearest directory with a .haystack, else the nearest with .git.
fn discover(start: &Path) -> PathBuf {
    let nearest = |marker: &str| {
        start
            .ancestors()
            .find(|d| d.join(marker).exists())
            .map(Path::to_path_buf)
    };
    start
        .ancestors()
        .find(|d| d.join(".haystack").is_file())
        .map(Path::to_path_buf)
        .or_else(|| nearest(".git"))
        .unwrap_or_else(|| start.to_path_buf())
}

/// `hs show ID...` is `hs register show ID...` (NS-1069): where every word is written as an id. S-49 is how a sprint is written too, and which of the
/// two it is, or what any other word names, is the TypeScript's to find out (commands/core/show.ts, otherThing).
pub fn item_show(rest: &[String]) -> bool {
    let id = |word: &String| {
        !word.starts_with("S-")
            && word.split_once('-').is_some_and(|(prefix, number)| {
                prefix.starts_with(|c: char| c.is_ascii_uppercase())
                    && prefix.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
                    && !number.is_empty()
                    && number.chars().all(|c| c.is_ascii_digit())
            })
    };
    matches!(rest, [show, ids @ ..] if show == "show" && !ids.is_empty() && ids.iter().all(id))
}

/// The arguments to answer natively, with the root made explicit by hs's rule; None to hand the command over.
/// Answered only where the answer is proven equal: a repository with providers when each one's accepted result is fresh
/// (accepted.rs; stale, missing or failed is handed over), and with a census it reads exactly as hs does.
pub fn native(args: &[String]) -> Option<Vec<String>> {
    let (root, rest) = match args {
        [flag, path, rest @ ..] if flag == "--root" => (PathBuf::from(path), rest),
        rest => match env::current_dir() {
            Ok(cwd) => (discover(&cwd), rest),
            Err(_) => return None,
        },
    };
    let meant = item_show(rest).then(|| [&["register".to_owned()], rest].concat());
    let rest = meant.as_deref().unwrap_or(rest);
    let listing = rest.first().is_some_and(|word| word == "register")
        && rest.len() > 1
        && !rest.iter().any(|word| word == "--json")
        // A selector that cannot be read is the TypeScript's to word, before anything is read for it.
        && list_filters(&rest[1..]).is_some_and(|filters| {
            filters.iter().all(|(flag, value)| *flag != "--where" || crate::select::selector(value, false).is_ok())
        });
    // `register show ID...` (NS-613): ids only; a flag (--why, --verbose, --json) is the TypeScript's.
    let showing = rest.len() >= 3
        && rest[0] == "register"
        && rest[1] == "show"
        && rest[2..].iter().all(|id| !id.is_empty() && !id.starts_with('-'));
    if !listing
        && !showing
        && !SPEC.commands.iter().any(|command| {
            command.len() == rest.len() && command.iter().zip(rest).all(|(a, b)| a == b)
        })
    {
        return None;
    }
    let config = crate::snapshot::config(&root).ok()?;
    // NS-624: only the tables and keys hsr reads (reads.rs); a configuration surface it does not know is the TypeScript's.
    if !crate::reads::all_read(&config) {
        return None;
    }
    // Human porcelain (NS-350): a terminal's width cuts lines. A provider's stale or unaccepted result, which the text says, is handed over below (accepted.rs).
    if rest.first().is_some_and(|word| word == "register" || word == "sprint")
        && !rest.iter().any(|word| word == "--json")
    {
        use std::io::IsTerminal;
        if std::io::stdout().is_terminal() && !showing {
            return None;
        }
    }
    // NS-620: register, sprint and atlas decorate items with their streams and epics, and the TypeScript hs stops with an
    // error on a selector it rejects; hsr never guesses what it says (lint reports a bad selector itself and is judged apart).
    if rest.first().is_some_and(|word| word != "lint") && !selectors_readable(&config) {
        return None;
    }
    // A repository with providers is answered from their accepted results (NS-595), only while those are fresh; the
    // TypeScript hs judges a stale, missing or failed one.
    if config["provider"]
        .as_object()
        .is_some_and(|table| !table.is_empty())
    {
        if rest[0] == "lint" && crate::lint::settings_need_typescript(&root, &config) {
            return None;
        }
        let manifests = crate::accepted::read(&root, &config)?;
        ACCEPTED.set(manifests).ok()?;
    }
    // The identity census ([register] census, NS-391) is judged by lint (hsr computes it, NS-595); hand over a census
    // this does not read exactly as the TypeScript hs does: not a path, unreadable, or not lists of IDs.
    if let Some(census) = config["register"].get("census") {
        census_readable(&root, census)?;
    }
    Some(
        [
            vec!["--root".to_owned(), root.to_string_lossy().into_owned()],
            rest.to_vec(),
        ]
        .concat(),
    )
}

/// Whether every stream's and epic's `where` is a selector hsr reads (as one rejected here is the TypeScript's to word).
fn selectors_readable(config: &serde_json::Value) -> bool {
    ["stream", "epic"].iter().all(|table| {
        config[*table].as_object().is_none_or(|entries| {
            entries.values().all(|entry| match entry.get("where") {
                None => *table == "epic",
                Some(src) => src.as_str().is_some_and(|src| crate::select::selector(src, true).is_ok()),
            })
        })
    })
}

/// Hands the command to the TypeScript hs; returns its exit code (on Unix this process becomes it).
pub fn hand_over(args: &[String]) -> crate::Result<u8> {
    crate::invocations::handed_over();
    let Some(target) = fallback() else {
        return Err("no TypeScript hs to hand this command to: set HS_FALLBACK, or install hs-ts beside this binary".into());
    };
    let mut command = Command::new(&target);
    command.args(args);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let error = command.exec();
        Err(format!("{}: {error}", target.display()).into())
    }
    #[cfg(not(unix))]
    {
        let status = command.status()?;
        Ok(status.code().unwrap_or(1).clamp(0, 255) as u8)
    }
}

#[cfg(test)]
mod tests {
    use super::{item_show, native};
    use std::fs;

    // NS-520, NS-595: a provider's snapshot can be stale against its inputs; hsr answers from it only while it is fresh
    // (accepted.rs), and hands over otherwise, as it does here where no snapshot was ever accepted.
    #[test]
    fn a_repository_with_a_provider_and_no_accepted_snapshot_is_handed_over() {
        let dir = std::env::temp_dir().join(format!("hsr-ns520-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let args = |root: &std::path::Path| {
            ["--root", root.to_str().unwrap(), "register", "--json"].map(str::to_owned)
        };
        fs::write(
            dir.join(".haystack"),
            "[register]\nsources = [\"BUGS.md\"]\n",
        )
        .unwrap();
        assert!(native(&args(&dir)).is_some());
        fs::write(
            dir.join(".haystack"),
            "[register]\nsources = [\"provider:bugs\"]\n[provider.bugs]\ncommand = \"bun provide.ts\"\ninputs = [\"bugs.md\"]\n",
        )
        .unwrap();
        assert!(native(&args(&dir)).is_none());
        fs::remove_dir_all(&dir).unwrap();
    }

    // NS-1069: the short name of the same question, and no other name that `hs show` takes.
    #[test]
    fn show_of_ids_is_register_show_and_any_other_name_is_handed_over() {
        let words = |text: &str| text.split(' ').map(str::to_owned).collect::<Vec<_>>();
        for yes in ["show NS-1", "show NS-1 T2-30"] {
            assert!(item_show(&words(yes)), "{yes}");
        }
        for no in ["show", "show S-49", "show NS-1 S-49", "show ns-1", "show NS-1 --why", "show README.md", "show NS-", "show -1", "show 2A-1", "show NS-1-2", "register show NS-1"] {
            assert!(!item_show(&words(no)), "{no}");
        }
        let dir = std::env::temp_dir().join(format!("hsr-ns1069-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(".haystack"), "[register]\nsources = [\"BUGS.md\"]\n").unwrap();
        let root = dir.to_str().unwrap();
        assert_eq!(native(&words(&format!("--root {root} show NS-1"))), Some(words(&format!("--root {root} register show NS-1"))));
        fs::remove_dir_all(&dir).unwrap();
    }

    // NS-624: a table or key hsr does not read is handed over, for every command.
    #[test]
    fn a_table_or_key_hsr_does_not_read_is_handed_over() {
        let dir = std::env::temp_dir().join(format!("hsr-ns624-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let args = |root: &std::path::Path, command: &str| {
            let mut all = vec!["--root".to_owned(), root.to_str().unwrap().to_owned()];
            all.extend(command.split(' ').map(str::to_owned));
            all
        };
        let base = "[register]\nsources = [\"BUGS.md\"]\n";
        for command in ["register --json", "atlas --json", "lint --json"] {
            fs::write(dir.join(".haystack"), base).unwrap();
            assert!(native(&args(&dir, command)).is_some(), "{command}: known shape");
            fs::write(dir.join(".haystack"), format!("{base}[brand_new]\nx = 1\n")).unwrap();
            assert!(native(&args(&dir, command)).is_none(), "{command}: unknown table");
            fs::write(dir.join(".haystack"), "[register]\nsources = [\"BUGS.md\"]\nfuture = true\n").unwrap();
            assert!(native(&args(&dir, command)).is_none(), "{command}: unknown key");
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    // NS-620: a stream or an epic whose selector hsr rejects is the TypeScript's to word, for every command but lint.
    #[test]
    fn a_selector_that_does_not_parse_is_handed_over() {
        let dir = std::env::temp_dir().join(format!("hsr-ns620-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let args = |root: &std::path::Path, command: &str| {
            let mut all = vec!["--root".to_owned(), root.to_str().unwrap().to_owned()];
            all.extend(command.split(' ').map(str::to_owned));
            all
        };
        let base = "[register]\nsources = [\"BUGS.md\"]\n";
        fs::write(dir.join(".haystack"), format!("{base}[stream.s]\nwhere = \"pri <=> P1 or\"\n")).unwrap();
        assert!(native(&args(&dir, "register --json")).is_none());
        assert!(native(&args(&dir, "atlas --json")).is_none());
        fs::write(dir.join(".haystack"), format!("{base}[epic.e]\nwhere = \"kind = = defect\"\n")).unwrap();
        assert!(native(&args(&dir, "sprint")).is_none());
        fs::write(dir.join(".haystack"), format!("{base}[epic.e]\nwhere = \"kind = defect\"\n")).unwrap();
        assert!(native(&args(&dir, "register --json")).is_some());
        fs::remove_dir_all(&dir).unwrap();
    }
}
