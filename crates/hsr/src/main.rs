mod accepted;
mod atlas;
mod boundaries;
mod checks;
mod emoji;
mod front;
mod intake;
mod invocations;
mod javascript;
mod kernel;
mod lint;
mod paths;
mod process;
mod plan;
mod providers;
mod reads;
mod register;
mod rust_tests;
mod select;
mod show;
mod snapshot;
mod sprint;
mod state;
mod stay;

use serde_json::json;
use std::{
    env,
    path::{Path, PathBuf},
    process::{Command, ExitCode},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn git(root: &Path, args: &[&str]) -> Result<String> {
    let result = Command::new("git").current_dir(root).args(args).output()?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr)
            .trim()
            .to_owned()
            .into());
    }
    Ok(String::from_utf8(result.stdout)?.trim().to_owned())
}

fn run() -> Result<u8> {
    let args: Vec<_> = env::args().skip(1).collect();
    let original = args.clone();
    if front::active() {
        // A process that stays may have the answer (NS-1095): it is asked before anything of the repository is read.
        if let Some(code) = stay::answered(&args) {
            return Ok(code);
        }
        match front::native(&args) {
            Some(explicit) => {
                let began = std::time::Instant::now();
                // The log says what was typed: `show`, and not the `register show` it is answered as (NS-1069).
                let typed = original.get(if original.first().is_some_and(|word| word == "--root") { 2 } else { 0 }).is_some_and(|word| word == "show");
                let mut said = explicit.clone();
                let code = answer(explicit, original)?;
                if typed {
                    said.remove(2);
                }
                invocations::note(&said, began.elapsed(), code);
                return Ok(code);
            }
            None => return front::hand_over(&args),
        }
    }
    answer(args, original)
}

/// Answers a command natively; `original` is what to hand over when its facts turn out to need the TypeScript hs.
fn answer(mut args: Vec<String>, original: Vec<String>) -> Result<u8> {
    if args.is_empty() || args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!(
            "Usage: hsr [--root PATH] register [show ID] | atlas | lint | verify --pure | kernel [OP [JSON]]\n       Add --json for JSON output."
        );
        return Ok(0);
    }
    let explicit_root = args.first().is_some_and(|arg| arg == "--root") && args.len() > 2;
    let start = if explicit_root {
        let path = PathBuf::from(&args[1]).canonicalize()?;
        args.drain(..2);
        path
    } else {
        env::current_dir()?
    };
    let json_output = args.iter().any(|arg| arg == "--json");
    args.retain(|arg| arg != "--json");
    let words: Vec<_> = args.iter().map(String::as_str).collect();
    let showing = front::active() && matches!(words.as_slice(), ["register", "show", _, ..]);
    let valid = showing
        || matches!(
        words.as_slice(),
        ["register"]
            | ["sprint"]
            | ["register", "show", _]
            | ["atlas"]
            | ["lint"]
            | ["verify", "--pure"]
            | ["kernel"]
            | ["kernel", _]
            | ["kernel", _, _]
    );
    if words.first() == Some(&"stats") {
        return Err("stats is not native: it reads register history, which only hs (the TypeScript hs, with its history cache) answers; run `hs stats`".into());
    }
    let filters = if words.first() == Some(&"register") {
        front::list_filters(&args[1..])
    } else {
        None
    };
    if !valid && filters.is_none() {
        return Err("invalid arguments; see hsr --help".into());
    }
    let mut root = start.as_path();
    if !explicit_root {
        for path in start.ancestors() {
            root = path;
            if path.join(".haystack").is_file() || path.join(".git").exists() {
                break;
            }
        }
        if !root.join(".haystack").is_file() && !root.join(".git").exists() {
            root = &start;
        }
    }
    if args[0] == "kernel" {
        return kernel::serve(root, &args[1..]);
    }
    // What the TypeScript hs puts first in every --json answer (NS-845, envelope.ts).
    let mut envelope = json_output.then(|| Envelope::of(root, &original));
    let config = snapshot::config(root)?;
    if words[0] == "verify" && (config["gate"].get("verify").is_some() || lint::names_nothing(root, &config)) {
        let mut command = front::reference(root)?;
        command.args(&args);
        if json_output {
            command.arg("--json");
        }
        return Ok(command.status()?.code().unwrap_or(2).clamp(0, 255) as u8);
    }
    let revision = if config["provider"]
        .as_object()
        .is_some_and(|table| !table.is_empty())
    {
        accepted::known_head(root)
            .unwrap_or_else(|| git(root, &["rev-parse", "HEAD"]).unwrap_or_default())
    } else {
        String::new()
    };
    if words[0] == "verify" {
        let snapshot = snapshot::Snapshot::read(root, config, &revision);
        let verdicts = snapshot.verify(root);
        let ok = verdicts.iter().all(|v| v["verdict"] == "holds");
        write_json(&json!({"verdicts":verdicts}))?;
        return Ok(u8::from(!ok));
    }
    // The front door answers from the accepted results (NS-595); hsr itself runs the providers.
    let loaded;
    let (manifests, verdicts) = match front::accepted() {
        Some(manifests) => {
            let verdicts = manifests
                .keys()
                .map(|name| checks::verdict(&format!("provider:{name}"), "holds", String::new()))
                .collect();
            (manifests, verdicts)
        }
        None => {
            let (manifests, verdicts) = providers::load(root, &config, &revision);
            loaded = manifests;
            (&loaded, verdicts)
        }
    };
    let mut facts = register::load(root, &config["register"], manifests);
    let provider_faults: Vec<_> = verdicts
        .iter()
        .filter(|v| v["verdict"] != "holds")
        .map(|v| v["detail"].as_str().unwrap_or_default().to_owned())
        .collect();
    facts.faults.extend(provider_faults);
    // The one rule for a fault (README.md): the TypeScript hs words what is wrong with a register or a map, so a question
    // whose answer would meet one is handed over whole. Run by itself, hsr reports faults in its own words.
    let atlas = (showing || matches!(words[0], "atlas" | "lint"))
        .then(|| atlas::load(root, &config["atlas"], manifests, &facts.items));
    if front::active() && (!facts.faults.is_empty() || atlas.as_ref().is_some_and(|atlas| !atlas.faults.is_empty())) {
        return front::hand_over(&original);
    }
    let mut ok = facts.faults.is_empty();
    let output = match words.as_slice() {
        ["register", "show", ids @ ..] if showing => {
            // `hs register show ID...` as the TypeScript hs prints it (show.rs); what it cannot say exactly is handed over.
            let atlas = atlas.expect("show reads the atlas");
            let today = sprint::today();
            let ids: Vec<String> = ids.iter().map(|id| (*id).to_owned()).collect();
            let Some(shown) = show::run(root, &config, &facts, &atlas, manifests, &ids, today) else {
                return front::hand_over(&original);
            };
            use std::io::Write;
            let (mut stdout, mut stderr) = (std::io::stdout().lock(), std::io::stderr().lock());
            for (stream, text) in [(&mut stdout as &mut dyn Write, &shown.out), (&mut stderr as &mut dyn Write, &shown.err)] {
                if let Err(error) = stream.write_all(text.as_bytes()).and_then(|()| stream.flush())
                    && error.kind() != std::io::ErrorKind::BrokenPipe
                {
                    return Err(error.into());
                }
            }
            return Ok(shown.code);
        }
        ["register", "show", id] => {
            let item = facts
                .items
                .iter()
                .find(|item| item.id == *id)
                .ok_or_else(|| format!("no item {id}"))?;
            write_json(&Shown { hs: envelope, item })?;
            return Ok(read_exit(ok));
        }
        ["register", ..] => {
            let filters = filters.unwrap_or_default();
            let wanted = |flag: &str| {
                filters
                    .iter()
                    .find(|(f, _)| *f == flag)
                    .map(|(_, value)| value.as_str())
            };
            let (state, kind, pri, capability) = (
                wanted("--state"),
                wanted("--kind"),
                wanted("--pri"),
                wanted("--capability"),
            );
            let reported = plan::as_reported(&facts.items);
            let mut picked: Vec<&register::Item> = reported
                .iter()
                .filter(|i| {
                    state.is_none_or(|s| i.state == s)
                        && kind.is_none_or(|k| i.kind == k)
                        && pri.is_none_or(|p| i.pri.to_lowercase() == p.to_lowercase())
                        && capability.is_none_or(|c| i.capability.as_deref() == Some(c))
                })
                .collect();
            // Only a value given to one of the others can be a word for something else: a selector that picks nothing is a true none.
            let none = picked.is_empty();
            let chosen = wanted("--where").map(|src| show::picked(&config, &picked, src));
            let unread = matches!(chosen, Some(None));
            if let Some(Some(keep)) = chosen {
                let mut keep = keep.into_iter();
                picked.retain(|_| keep.next() == Some(true));
            }
            // NS-930: none found may be a value nothing has, or a state said by another word: the TypeScript hs says which.
            if unread || (none && !filters.is_empty() && facts.faults.is_empty()) {
                let mut command = front::reference(root)?;
                command.args(&args);
                if json_output {
                    command.arg("--json");
                }
                return Ok(command.status()?.code().unwrap_or(2).clamp(0, 255) as u8);
            }
            if !json_output {
                // `hs register` as the TypeScript hs prints it (itemLine, kit.ts): columns padded in UTF-16 units.
                let pad = |text: &str, width: usize| {
                    let units = text.encode_utf16().count();
                    format!("{text}{}", " ".repeat(width.saturating_sub(units)))
                };
                let mut out = String::new();
                for item in &picked {
                    let line = [
                        pad(&item.id, 8),
                        pad(&item.pri, 3),
                        pad(&item.kind, 11),
                        pad(item.said.as_deref().unwrap_or(&item.state), 7),
                        pad(item.capability.as_deref().unwrap_or(""), 14),
                        item.what.clone(),
                    ]
                    .join(" ");
                    out.push_str(line.trim_end());
                    out.push('\n');
                }
                let faults = if facts.faults.is_empty() {
                    String::new()
                } else {
                    format!(" · {} faults (hs verify)", facts.faults.len())
                };
                // NS-1121: what `--state open` leaves out that somebody has begun, as the TypeScript hs says it.
                let begun = if state == Some("open") && wanted("--where").is_none() {
                    reported
                        .iter()
                        .filter(|i| {
                            i.state == "active"
                                && kind.is_none_or(|k| i.kind == k)
                                && pri.is_none_or(|p| i.pri.to_lowercase() == p.to_lowercase())
                                && capability.is_none_or(|c| i.capability.as_deref() == Some(c))
                        })
                        .count()
                } else {
                    0
                };
                let also = if begun == 0 { String::new() } else { format!(" · {begun} more begun: --state active") };
                out.push_str(&format!("{} item{}{also}{faults}\n", picked.len(), if picked.len() == 1 { "" } else { "s" }));
                use std::io::Write;
                let mut stdout = std::io::stdout().lock();
                if let Err(error) = stdout.write_all(out.as_bytes()).and_then(|()| stdout.flush())
                    && error.kind() != std::io::ErrorKind::BrokenPipe
                {
                    return Err(error.into());
                }
                return Ok(read_exit(ok));
            }
            #[derive(serde::Serialize)]
            struct RegisterOutput<'a> {
                #[serde(skip_serializing_if = "Option::is_none")]
                hs: Option<Envelope>,
                schema: u8,
                items: &'a [&'a register::Item],
                faults: &'a [String],
            }
            write_json(&RegisterOutput {
                hs: envelope,
                schema: JSON_SCHEMA,
                items: &picked,
                faults: &facts.faults,
            })?;
            return Ok(read_exit(ok));
        }
        ["sprint"] => {
            let today = sprint::today();
            let board = sprint::board(root, &config, today, &facts.items)
                .ok_or("sprint: this repository's sprint directory is not read natively")?;
            use std::io::Write;
            let mut stdout = std::io::stdout().lock();
            if let Err(error) = stdout.write_all(board.as_bytes()).and_then(|()| stdout.flush())
                && error.kind() != std::io::ErrorKind::BrokenPipe
            {
                return Err(error.into());
            }
            return Ok(0);
        }
        _ => {
            let atlas = atlas.expect("atlas and lint read the atlas");
            ok = facts.faults.is_empty() && atlas.faults.is_empty();
            match words[0] {
                "atlas" => {
                    atlas::write_view(
                        &atlas,
                        &mut facts.items,
                        &config["atlas"]["aliases"],
                        manifests,
                        |view| write_json(&Numbered { hs: envelope, schema: JSON_SCHEMA, view }),
                    )?;
                    return Ok(read_exit(ok));
                }
                "lint" => {
                    // NS-619: rules only the TypeScript hs has: hand over where one could fire.
                    if front::active()
                        && (lint::vouched_need_typescript(root, manifests)
                            || lint::needs_typescript(root, &config, &facts, &atlas))
                    {
                        return front::hand_over(&original);
                    }
                    let output = lint::report(root, &config, &facts, &atlas, manifests);
                    ok = output["errors"].as_array().is_some_and(Vec::is_empty)
                        && verdicts.iter().all(|v| v["verdict"] == "holds");
                    if let Some(envelope) = &mut envelope {
                        envelope.verdict = Some(if ok { "holds" } else { "fails" });
                    }
                    output
                }
                _ => unreachable!(),
            }
        }
    };
    write_json(&Numbered { hs: envelope, schema: JSON_SCHEMA, view: &output })?;
    Ok(u8::from(!ok))
}

/// The number `register`, `atlas` and `lint --json` carry first (NS-469): kit.ts READS_SCHEMA.
const JSON_SCHEMA: u8 = 1;

/// The `hs` key of an answer: what every one says in the same place (NS-845).
#[derive(serde::Serialize)]
struct Envelope {
    report: String,
    about: Vec<String>,
    at: At,
    #[serde(skip_serializing_if = "Option::is_none")]
    verdict: Option<&'static str>,
}

#[derive(serde::Serialize)]
struct At {
    revision: Option<String>,
}

impl Envelope {
    fn of(root: &Path, typed: &[String]) -> Self {
        let words = if typed.first().is_some_and(|word| word == "--root") { typed.get(2..).unwrap_or_default() } else { typed };
        let report: Vec<&str> = words.iter().map(String::as_str).filter(|word| *word != "--json").collect();
        let revision = accepted::known_short(root).or_else(|| git(root, &["rev-parse", "--short", "HEAD"]).ok());
        Self {
            report: report.join(" "),
            about: root.file_name().map(|name| name.to_string_lossy().into_owned()).into_iter().collect(),
            at: At { revision },
            verdict: None,
        }
    }
}

/// `register show ID`: the item with the envelope in front.
#[derive(serde::Serialize)]
struct Shown<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    hs: Option<Envelope>,
    #[serde(flatten)]
    item: &'a register::Item,
}

/// A command's answer with the envelope and its schema number in front.
#[derive(serde::Serialize)]
struct Numbered<'a, T: serde::Serialize + ?Sized> {
    #[serde(skip_serializing_if = "Option::is_none")]
    hs: Option<Envelope>,
    schema: u8,
    #[serde(flatten)]
    view: &'a T,
}

/// The exit code of a register or atlas read. The TypeScript hs exits 0 whatever faults it prints (verify and lint judge
/// them), so the front door does too; hsr itself exits 1 on a fault.
fn read_exit(ok: bool) -> u8 {
    u8::from(!ok && !front::active())
}

/// A command's JSON, byte for byte as the TypeScript hs prints it: JSON.stringify(value, null, 2) and a newline. A reader
/// that stops early (head) is not an error.
fn write_json(output: &impl serde::Serialize) -> Result<()> {
    use std::io::Write;
    let mut stdout = std::io::BufWriter::new(std::io::stdout().lock());
    let written = serde_json::to_writer_pretty(&mut stdout, output)
        .map_err(std::io::Error::from)
        .and_then(|()| writeln!(stdout))
        .and_then(|()| stdout.flush());
    match written {
        Err(error) if error.kind() == std::io::ErrorKind::BrokenPipe => Ok(()),
        other => Ok(other?),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!("hsr: {error}");
            ExitCode::from(1)
        }
    }
}
