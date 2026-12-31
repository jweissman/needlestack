// `hs register show ID...` as the TypeScript hs prints it (apps/haystack/src/explain.ts, commands/kit.ts, NS-613): the
// item's line, its source, the short explanation (state as read, where it lands in each view) and the proof on record.
// Everything is derived from the files; a repository or an item this reads differently from the TypeScript (a provider's
// item whose state is read from another word, a row that is not a table row, a pin that does not hold, a selector it cannot evaluate) is `None`, and the front door
// hands the command over. `--why`, `--verbose` and `--json` are the TypeScript's.

use crate::{
    atlas::{Atlas, Capability, Node as AtlasNode},
    checks::Pin,
    plan,
    providers::Manifests,
    register::{self, Facts, Item},
    select::{self, Field},
    sprint,
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

pub struct Shown {
    pub out: String,
    pub err: String,
    pub code: u8,
}

const BUILT_IN: [(&str, &[&str]); 4] = [
    ("open", &["open", "new", "todo", "to do", "triage", "backlog", "reopened", "ready", "wanted", "proposed"]),
    ("active", &["active", "in progress", "in-progress", "doing", "wip", "started", "review", "in review"]),
    ("held", &["held", "blocked", "on hold", "parked", "deferred", "later", "waiting", "paused", "someday"]),
    (
        "closed",
        &[
            "closed", "fixed", "done", "resolved", "shipped", "merged", "wontfix", "won't fix", "wont fix", "won't do", "wont do",
            "not planned", "rejected", "declined", "duplicate", "invalid", "obsolete",
            "cancelled", "canceled", "met", "released", "migrated", "moved", "superseded",
        ],
    ),
];

/// register.ts stateWords: the built-in words, then the repository's own.
fn state_words(register: &Value) -> Option<Vec<(String, Vec<String>)>> {
    let mut words: Vec<(String, Vec<String>)> = BUILT_IN.iter().map(|(k, v)| ((*k).to_owned(), v.iter().map(|w| (*w).to_owned()).collect())).collect();
    let state_of = |word: &str, words: &[(String, Vec<String>)]| -> Option<String> {
        let w = word.trim().to_lowercase();
        words.iter().find(|(state, list)| *state == w || list.contains(&w)).map(|(state, _)| state.clone())
    };
    match register.get("states") {
        None | Some(Value::Null) => {}
        Some(Value::Array(declared)) => {
            for s in declared {
                let s = s.as_str()?;
                if state_of(s, &words).is_none() {
                    match words.iter_mut().find(|(state, _)| state == s) {
                        Some((_, list)) => list.push(s.to_owned()),
                        None => words.push((s.to_owned(), vec![s.to_owned()])),
                    }
                }
            }
        }
        Some(Value::Object(declared)) => {
            for (state, list) in declared {
                let list: Vec<String> = list.as_array()?.iter().map(|w| w.as_str().map(str::to_owned)).collect::<Option<_>>()?;
                let old: Vec<String> = words.iter().find(|(s, _)| s == state).map(|(_, l)| l.clone()).unwrap_or_default();
                let mut mine: Vec<String> = list.iter().map(|w| w.to_lowercase()).collect();
                mine.extend(old.into_iter().filter(|w| !list.contains(w)));
                match words.iter_mut().find(|(s, _)| s == state) {
                    Some((_, l)) => *l = mine,
                    None => words.push((state.clone(), mine)),
                }
            }
        }
        Some(_) => return None,
    }
    Some(words)
}

/// UTF-16 length, as JavaScript counts a string.
fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

fn cut(text: &str, n: usize) -> String {
    if units(text) <= n {
        return text.to_owned();
    }
    let mut out = String::new();
    let mut used = 0;
    for c in text.chars() {
        if used + c.len_utf16() > n - 1 {
            break;
        }
        used += c.len_utf16();
        out.push(c);
    }
    out.push('…');
    out
}

fn pad(text: &str, width: usize) -> String {
    format!("{text}{}", " ".repeat(width.saturating_sub(units(text))))
}

fn item_line(i: &Item) -> String {
    [pad(&i.id, 8), pad(&i.pri, 3), pad(&i.kind, 11), pad(i.said.as_deref().unwrap_or(&i.state), 7), pad(i.capability.as_deref().unwrap_or(""), 14), i.what.clone()]
        .join(" ")
        .trim_end()
        .to_owned()
}

/// The git directory of this checkout, read from the files as gitmemo.ts does; None where it would ask git.
fn git_dir(root: &Path) -> Option<PathBuf> {
    let dot = root.join(".git");
    if dot.is_dir() {
        return Some(dot);
    }
    let text = fs::read_to_string(&dot).ok()?;
    let line = text.lines().find_map(|l| l.strip_prefix("gitdir:"))?;
    Some(root.join(line.trim()))
}

/// The last recorded run of each pinned test, whatever its revision: name → (holds, revision).
fn recorded_runs(root: &Path) -> Option<HashMap<String, (bool, String)>> {
    let mut out = HashMap::new();
    let path = git_dir(root)?.join("haystack").join("readings.ndjson");
    let Ok(text) = fs::read_to_string(path) else { return Some(out) };
    for line in text.lines().filter(|l| !l.is_empty()) {
        let Ok(r) = serde_json::from_str::<Value>(line) else { continue };
        if r["kind"] == "pin"
            && let (Some(name), Some(holds)) = (r["name"].as_str(), r["holds"].as_bool())
        {
            out.insert(name.to_owned(), (holds, r["revision"].as_str().unwrap_or_default().to_owned()));
        }
    }
    Some(out)
}

struct Proofs {
    lines: Vec<(String, String, String, Option<bool>, String)>, // kind, label, via, passes, says
    proven: bool,
    remainder: bool,
}

fn capabilities<'a>(nodes: &'a [AtlasNode], out: &mut Vec<&'a Capability>) {
    for node in nodes {
        out.extend(node.capabilities.iter());
        capabilities(&node.children, out);
    }
}

/// allCapabilities: a Map keyed by id, so a repeated id keeps its first place and its last value.
fn leaf_capabilities(atlas: &Atlas) -> Vec<&Capability> {
    let mut all = Vec::new();
    capabilities(&atlas.nodes, &mut all);
    let mut order: Vec<&str> = Vec::new();
    let mut last: HashMap<&str, &Capability> = HashMap::new();
    for cap in all {
        if last.insert(&cap.id, cap).is_none() {
            order.push(&cap.id);
        }
    }
    order.into_iter().map(|id| last[id]).collect()
}

/// What the providers vouch for: each pin with its capability, those of one capability together, as the atlas has them.
struct Vouched<'a> {
    by: HashMap<&'a str, Vec<&'a Value>>,
    /// The ids of items: a pin with one is about that item, and not about the rest under its capability (NS-819).
    items: HashSet<&'a str>,
}

impl<'a> Vouched<'a> {
    fn of(manifests: &'a Manifests, facts: &'a Facts) -> Self {
        let mut by: HashMap<&str, Vec<&Value>> = HashMap::new();
        for pin in manifests.values().flat_map(|m| m["pins"].as_array().into_iter().flatten()) {
            by.entry(pin["capability"].as_str().unwrap_or_default()).or_default().push(pin);
        }
        Self { by, items: facts.items.iter().map(|i| i.id.as_str()).collect() }
    }

    fn under(&self, capability: &str) -> &[&'a Value] {
        self.by.get(capability).map_or(&[], Vec::as_slice)
    }
}

fn proof_of(root: &Path, item: &Item, atlas: &Atlas, vouched: &Vouched) -> Option<Proofs> {
    let caps = leaf_capabilities(atlas);
    let mut pins: Vec<(&str, &Pin)> = Vec::new();
    for cap in &caps {
        pins.extend(cap.pins.iter().map(|p| (cap.id.as_str(), p)));
    }
    let mut seen = HashSet::new();
    if pins.iter().any(|(_, p)| !seen.insert(p.id.as_str())) {
        return None;
    }
    let runs = recorded_runs(root)?;
    let run_name = |file: &str, test: &str| format!("{file} › {test}");
    let ran = |pin: &Pin| -> Option<(bool, String)> {
        let got: Vec<&(bool, String)> = pin.proofs.iter().map(|p| runs.get(&run_name(&p.file, &p.test))).collect::<Option<_>>()?;
        let first = got.first()?;
        Some((got.iter().all(|g| g.0), first.1.clone()))
    };
    let at = |revision: &str| if revision.is_empty() { String::new() } else { format!(" (at {})", revision.chars().take(7).collect::<String>()) };
    let mut lines = Vec::new();
    let mut done: HashSet<&str> = HashSet::new();
    let mut given: Vec<&str> = Vec::new();
    let files = |pin: &'_ Value| pin["proofs"].as_array().into_iter().flatten().filter_map(|p| p["file"].as_str()).map(str::to_owned).collect::<Vec<_>>();
    let provided: Vec<(&str, &Value, Vec<String>)> = caps.iter().flat_map(|cap| vouched.under(&cap.id).iter().map(|pin| (cap.id.as_str(), *pin, files(pin)))).collect();
    for (capability, pin, files) in &provided {
        given.extend(files.iter().map(String::as_str));
        let id = pin["id"].as_str()?;
        let named = id == item.id;
        if !named && (item.capability.as_deref() != Some(*capability) || vouched.items.contains(id)) {
            continue;
        }
        let holds = pin["holds"].as_bool()?;
        let via = if named { "names this item".to_owned() } else { format!("under capability {capability}") };
        let says = format!("{}, as its provider says", if holds { "holds" } else { "does not hold" });
        lines.push(("pin".to_owned(), pin["claim"].as_str()?.to_owned(), via, Some(holds), says));
        done.extend(files.iter().map(String::as_str));
    }
    for (capability, pin) in &pins {
        let named = pin.item.as_deref() == Some(item.id.as_str());
        if !named && !(item.capability.as_deref() == Some(*capability) && pin.item.is_none()) {
            continue;
        }
        // Only a pin that holds is explained here; one that does not is worded by the TypeScript.
        for proof in &pin.proofs {
            let tests = crate::checks::enabled_tests(root, &proof.file).ok()?;
            if !tests.contains(&proof.test) {
                return None;
            }
        }
        let (passes, says) = match ran(pin) {
            Some((passes, revision)) => (
                Some(passes),
                format!("{}{}", if passes { "passes on its last run" } else { "failed on its last run" }, at(&revision)),
            ),
            None => (None, "declared and present, not run".to_owned()),
        };
        let via = if named { "names this item".to_owned() } else { format!("under capability {}", item.capability.as_deref().unwrap_or("")) };
        lines.push(("pin".to_owned(), pin.claim.clone(), via, passes, says));
        for proof in &pin.proofs {
            done.insert(&proof.file);
        }
    }
    let mut known: Vec<&str> = pins.iter().flat_map(|(_, p)| p.proofs.iter().map(|x| x.file.as_str())).chain(given).collect::<HashSet<_>>().into_iter().collect();
    known.sort_unstable();
    for file in known {
        if done.contains(file) {
            continue;
        }
        let Ok(text) = fs::read_to_string(root.join(file)) else {
            if root.join(file).exists() {
                return None;
            }
            continue;
        };
        if !cites(&text, &item.id) || lines.iter().any(|l| l.0 == "test" && l.1 == file) {
            continue;
        }
        let prefix = format!("{file} › ");
        let mine: Vec<bool> = runs.iter().filter(|(n, _)| n.starts_with(&prefix)).map(|(_, v)| v.0).collect();
        let passes = (!mine.is_empty()).then(|| mine.iter().all(|h| *h));
        let says = match passes {
            None => "not run",
            Some(true) => "passes on its last run",
            Some(false) => "failed on its last run",
        };
        lines.push(("test".to_owned(), file.to_owned(), "cites this item's id".to_owned(), passes, says.to_owned()));
    }
    let proven = lines.iter().any(|l| l.3 == Some(true));
    let named = lines.iter().any(|l| l.2 == "names this item" || l.0 == "test");
    let remainder = !lines.is_empty() && !named;
    Some(Proofs { lines, proven, remainder })
}

/// A whole-word match of the id: not inside a longer word or id (`(?<![\w-])ID(?![\w-])`).
fn cites(text: &str, id: &str) -> bool {
    let word = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'-';
    let bytes = text.as_bytes();
    text.match_indices(id).any(|(at, _)| {
        (at == 0 || !word(bytes[at - 1])) && bytes.get(at + id.len()).is_none_or(|b| !word(*b))
    })
}

fn proof_lines(p: &Proofs) -> Vec<String> {
    if p.lines.is_empty() {
        return vec!["proof: no pin or test proves this yet".to_owned()];
    }
    let broken = p.lines.iter().filter(|l| l.3 == Some(false)).count();
    let mut out = vec![match (broken, p.proven) {
        (0, true) => "proof: passed when last run".to_owned(),
        (0, false) => "proof: nothing passing on record".to_owned(),
        _ => format!("proof: {broken} of {} does not hold", p.lines.len()),
    }];
    // What fails comes first: only three are shown.
    let (failing, rest): (Vec<_>, Vec<_>) = p.lines.iter().partition(|l| l.3 == Some(false));
    let all: Vec<String> = failing.into_iter().chain(rest).map(|(kind, label, via, _, says)| format!("  {kind} {} ({via}): {says}", cut(label, 60))).collect();
    out.extend(all.iter().take(3).cloned());
    if all.len() > 3 {
        out.push(format!("  … {} more", all.len() - 3));
    }
    if p.remainder {
        out.push("  note: these pins sit under the capability and do not name this item; if they cover only part of it, the rest needs its own row".to_owned());
    }
    out
}

/// The row's cells as the register reads them, when the item came from a table row.
fn row_cells(root: &Path, facts: &Facts, item: &Item) -> Option<Vec<(String, String)>> {
    let table = facts.tables.iter().find(|t| t.source == item.source && t.line < item.line && item.line <= t.end)?;
    let text = fs::read_to_string(root.join(&item.source)).ok()?;
    let line = text.lines().nth(item.line - 1)?;
    let cells = register::split_row(line);
    if cells.len() != table.header.len() {
        return None;
    }
    Some(table.header.iter().cloned().zip(cells.iter().map(|c| register::decode_cell(c).into_owned())).collect())
}

/// `read:` line of the short explanation.
fn read_line(root: &Path, config: &Value, facts: &Facts, item: &Item) -> Option<String> {
    if item.state.is_empty() {
        return None;
    }
    if item.source.starts_with("provider:") {
        return (item.said.is_none() && item.since.is_none() && item.disposition.is_none()).then(|| format!("read: state {}", item.state));
    }
    let cells = row_cells(root, facts, item)?;
    let from = cells
        .iter()
        .find(|(name, _)| register::field(name) == Some("state"))
        .map(|(name, value)| format!("column \"{name}\": \"{value}\""));
    let mapped = match &item.said {
        Some(said) => {
            let words = state_words(&config["register"])?;
            let word = said.to_lowercase();
            let held = |state: &str, list: &[(String, Vec<String>)]| list.iter().find(|(s, _)| s == state).is_some_and(|(_, l)| l.contains(&word));
            let builtin = BUILT_IN.iter().any(|(s, l)| *s == item.state && l.contains(&word.as_str()));
            let own = held(&item.state, &words) && !builtin;
            format!(
                "{} is a {} word for {}",
                from.clone().unwrap_or_else(|| format!("said \"{said}\"")),
                if own { "[register] states" } else { "built-in" },
                item.state
            )
        }
        None => match &from {
            Some(from) => format!("{from}, as is"),
            None => "no state column: read from the row's shape".to_owned(),
        },
    };
    let how = format!(
        "{mapped}{}{}",
        item.since.as_deref().filter(|s| !s.is_empty()).map(|s| format!("; dated {s}")).unwrap_or_default(),
        item.disposition.as_deref().filter(|s| !s.is_empty()).map(|d| format!("; closed as {d}")).unwrap_or_default()
    );
    Some(if how.ends_with("as is") { format!("read: state {}", item.state) } else { format!("read: state {} ({how})", item.state) })
}

/// `{` selector where of each stream and epic, parsed as the TypeScript does before it judges any item.
struct Views {
    streams: Vec<(String, select::Node)>,
    epics: Vec<(String, Option<select::Node>)>,
}

fn views(config: &Value) -> Option<Views> {
    let mut streams = Vec::new();
    for (name, stream) in config.get("stream").and_then(Value::as_object).into_iter().flatten() {
        streams.push((name.clone(), select::selector(stream.get("where")?.as_str()?, true).ok()?));
    }
    let mut epics = Vec::new();
    for (name, epic) in config.get("epic").and_then(Value::as_object).into_iter().flatten() {
        let pick = match epic.get("where") {
            Some(w) => Some(select::selector(w.as_str()?, true).ok()?),
            None => None,
        };
        epics.push((name.clone(), pick));
    }
    Some(Views { streams, epics })
}

fn stream_of(views: &Views, health: &Value, item: &Item) -> Option<String> {
    let get = |f: &str| select::base_field(item, health, f);
    for (name, pick) in &views.streams {
        if select::matches(pick, &get).ok()? {
            return Some(name.clone());
        }
    }
    Some("unsorted".to_owned())
}

/// The epics an item is in: the ones whose selector picks it, and the initiative it names. An initiative row is in none.
fn epics_of(views: &Views, health: &Value, item: &Item) -> Option<Vec<String>> {
    if item.kind == "initiative" {
        return Some(vec![]);
    }
    let get = |f: &str| select::base_field(item, health, f);
    let mut names = Vec::new();
    for (name, pick) in &views.epics {
        if let Some(pick) = pick
            && select::matches(pick, &get).ok()?
        {
            names.push(name.clone());
        }
    }
    if let Some(i) = &item.initiative
        && !names.contains(i)
    {
        names.push(i.clone());
    }
    Some(names)
}

/// Which of `items` a selector picks, as `hs register --where` does; None where it cannot be read or judged here, which the TypeScript words.
pub fn picked(config: &Value, items: &[&Item], src: &str) -> Option<Vec<bool>> {
    let pick = select::selector(src, false).ok()?;
    let health = config.get("health").cloned().unwrap_or(Value::Null);
    let views = views(config)?;
    items
        .iter()
        .map(|item| {
            // What a stream or an epic picks is worked out only where the selector asks; a lookup that fails is no answer.
            let unread = std::cell::Cell::new(false);
            let get = |f: &str| {
                let found = match f {
                    "stream" => stream_of(&views, &health, item).map(Field::One),
                    "epic" => epics_of(&views, &health, item).map(Field::Many),
                    f => Some(select::base_field(item, &health, f)),
                };
                found.unwrap_or_else(|| {
                    unread.set(true);
                    Field::Unset
                })
            };
            select::matches(&pick, &get).ok().filter(|_| !unread.get())
        })
        .collect()
}

/// The active mission's scope selector, when there is one (explain.ts reads any failure as "no mission scope").
fn mission_scope(root: &Path, config: &Value) -> Option<Option<String>> {
    let Some(missions) = config.get("missions") else { return Some(None) };
    let register = missions.get("register").and_then(Value::as_str).unwrap_or("docs/missions.md");
    let dir = missions.get("dir").and_then(Value::as_str).unwrap_or("docs/missions");
    let Ok(text) = fs::read_to_string(root.join(register)) else { return Some(None) };
    if text.starts_with("---") {
        return None;
    }
    let blank = |s: &str| if s.is_empty() || s.chars().all(|c| matches!(c, '-' | '—' | '–')) { String::new() } else { s.trim().to_owned() };
    let mut rows: Vec<(String, String)> = Vec::new();
    register::scan_tables(&text, |event| {
        if let register::TableEvent::Row { header, cells, .. } = event {
            let get = |name: &str| header.iter().position(|h| h == name).and_then(|k| cells.get(k)).map(|c| register::decode_cell(c).into_owned());
            if let Some(id) = get("id").filter(|id| !id.trim().is_empty()) {
                let state = get("state").unwrap_or_default().trim().to_lowercase();
                rows.push((format!("{}\u{0}{}", id.trim(), state), blank(&get("brief").unwrap_or_default())));
            }
        }
    });
    let active: Vec<&(String, String)> = rows.iter().filter(|(key, _)| key.ends_with("\u{0}active")).collect();
    let [(key, brief)] = active.as_slice() else { return Some(None) };
    let id = key.split('\u{0}').next().unwrap_or_default();
    let path = if !brief.is_empty() {
        let b = brief.strip_prefix('`').unwrap_or(brief);
        b.strip_suffix('`').unwrap_or(b).to_owned()
    } else {
        let m = regex::Regex::new(r"^m(\d+)-([a-z][a-z0-9]*)-r(\d+)$").unwrap().captures(id);
        match m {
            Some(m) => format!("{dir}/{}/{}/r{}/brief.md", &m[1], &m[2], &m[3]),
            None => return Some(None),
        }
    };
    let Ok(text) = fs::read_to_string(root.join(&path)) else { return Some(None) };
    let lines: Vec<&str> = text.split('\n').collect();
    if lines.first().map(|l| l.trim()) != Some("---") {
        return Some(None);
    }
    let Some(close) = lines.iter().enumerate().skip(1).find(|(_, l)| l.trim() == "---").map(|(k, _)| k) else { return Some(None) };
    let mut scope = None;
    for line in &lines[1..close] {
        let plain = line.is_empty() || line.trim().is_empty() || line.starts_with(' ') || line.starts_with('#') || line.starts_with("- ");
        if let Some(rest) = line.strip_prefix("scope:") {
            if scope.is_some() {
                return None;
            }
            let rest = rest.trim();
            if rest.starts_with('"') && !rest.contains('\\') {
                scope = Some(serde_json::from_str::<String>(rest).ok()?);
            } else {
                return None;
            }
        } else if !plain && !line.contains(':') {
            return None;
        }
    }
    Some(scope.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()))
}

pub fn run(root: &Path, config: &Value, facts: &Facts, atlas: &Atlas, manifests: &Manifests, ids: &[String], today: chrono::NaiveDate) -> Option<Shown> {
    let health = config.get("health").cloned().unwrap_or(Value::Null);
    // A quarantine changes only how a pin written in the atlas is judged.
    if (root.join("test/quarantine.json").exists() && leaf_capabilities(atlas).iter().any(|cap| !cap.pins.is_empty()))
        || !sprint::plain_directory(config)
    {
        return None;
    }
    let views = views(config)?;
    let vouched = Vouched::of(manifests, facts);
    let kinds: Vec<String> = match config.get("punchlist").and_then(|p| p.get("kinds")) {
        Some(list) => list.as_array()?.iter().map(|k| k.as_str().map(str::to_owned)).collect::<Option<_>>()?,
        None => vec!["defect".to_owned(), "friction".to_owned()],
    };
    let aliases = config["atlas"].get("aliases").and_then(Value::as_object);
    let running = sprint::running(root, config, today);
    let eff = plan::effective(&facts.items);
    let reported = plan::as_reported(&facts.items);
    let plan = plan::plan(&facts.items);
    let leaves = leaf_capabilities(atlas);
    let leaf = |id: &str| leaves.iter().find(|c| c.id == id).copied();
    let mut node_names: HashSet<String> = HashSet::new();
    fn walk(nodes: &[AtlasNode], out: &mut HashSet<String>) {
        for n in nodes {
            out.insert(n.path.clone());
            if let Some(k) = &n.key {
                out.insert(k.clone());
            }
            walk(&n.children, out);
        }
    }
    walk(&atlas.nodes, &mut node_names);
    let scope = mission_scope(root, config)?;
    let scope = match scope {
        Some(src) => select::selector(&src, false).ok(),
        None => None,
    };

    let mut out = String::new();
    let mut missing = Vec::new();
    let mut shown = 0;
    for want in ids {
        let Some(item) = facts.items.iter().find(|i| i.id == *want) else {
            missing.push(want.clone());
            continue;
        };
        let kind_is_initiative = item.kind == "initiative";
        let e = &eff[item.id.as_str()];
        // Streams and epics pick by the effective state (NS-867); the mission's scope below reads the row's own.
        let read = reported.iter().find(|i| i.id == *want)?;
        let stream = stream_of(&views, &health, read)?;
        let mut lands = vec![format!("stream {stream}")];
        lands.push(match &running {
            Some(s) => {
                if s.streams.iter().any(|(_, ids)| ids.contains(&item.id)) {
                    format!("in {}", s.id)
                } else {
                    format!("not in {}", s.id)
                }
            }
            None => "no sprint running".to_owned(),
        });
        lands.push(format!("board {}", if kind_is_initiative { "none (initiatives are not cards)" } else { e.state.as_str() }));
        let ranked = if !kinds.contains(&item.kind) || item.state == "closed" || e.state == "held" {
            None
        } else {
            plan::punch_rank(&facts.items, &kinds, &item.id).ok()?
        };
        lands.push(ranked.map_or_else(|| "not on the punchlist".to_owned(), |rank| format!("punchlist #{rank}")));
        lands.push(if item.state == "closed" {
            "closed".to_owned()
        } else if let Some(k) = plan.next.iter().position(|id| *id == item.id) {
            format!("next best, {} of {}", k + 1, plan.next.len())
        } else if let Some((_, on)) = plan.blocked.iter().find(|(id, _)| *id == item.id) {
            format!("blocked on {}", on.join(", "))
        } else if plan.held.contains(&item.id) {
            "held".to_owned()
        } else if kind_is_initiative {
            "an initiative (the frame, not work)".to_owned()
        } else {
            "not offered".to_owned()
        });
        if let Some(name) = &item.capability {
            // placer: a leaf capability by id, else a node by path or key (not a roman numeral), else an alias to either.
            let roman = regex::Regex::new(r"^[IVXLC]+(\.|$)").unwrap();
            let target = |n: &str| if leaf(n).is_some() { Some(Some(n.to_owned())) } else if node_names.contains(n) { Some(None) } else { None };
            let place = if leaf(name).is_some() {
                Some(Some(name.clone()))
            } else if node_names.contains(name) && !roman.is_match(name) {
                Some(None)
            } else {
                aliases.and_then(|a| a.get(name)).and_then(Value::as_str).filter(|t| !t.is_empty()).and_then(target)
            };
            let entry = place.flatten().and_then(|cap| leaf(&cap));
            lands.push(match entry {
                Some(cap) => format!("atlas {name} ({} pins)", cap.pins.len() + vouched.under(&cap.id).len()),
                None => format!("atlas: {name} is unmapped"),
            });
        }
        let get = |f: &str| select::base_field(item, &health, f);
        for (name, pick) in &views.epics {
            if pick.is_some() && epics_of(&views, &health, read)?.contains(name) {
                lands.push(format!("epic {name}"));
            }
        }
        if let Some(i) = &item.initiative {
            lands.push(format!("initiative {i}"));
        }
        if let Some(pick) = &scope {
            let (stream, epics) = (stream_of(&views, &health, item)?, epics_of(&views, &health, item)?);
            let full = |f: &str| match f {
                "stream" => Field::One(stream.clone()),
                "epic" => Field::Many(epics.clone()),
                f => get(f),
            };
            if select::matches(pick, &full).ok()? {
                let active = mission_active_id(root, config).unwrap_or_default();
                lands.push(format!("mission {active}"));
            }
        }
        let proof = proof_of(root, item, atlas, &vouched)?;
        let read = read_line(root, config, facts, item)?;
        if shown > 0 {
            out.push('\n');
        }
        shown += 1;
        out.push_str(&item_line(item));
        out.push('\n');
        let source = match item.source.strip_prefix("provider:") {
            Some(name) => {
                // A place only where the provider names one: the line here is a count of its list.
                let given = &manifests.get(name)?["items"][item.line.checked_sub(1)?];
                match (given["file"].as_str().filter(|file| !file.is_empty()), given["line"].as_u64().filter(|line| *line > 0)) {
                    (Some(file), Some(line)) => format!("{file}:{line}"),
                    (Some(file), None) => file.to_owned(),
                    _ => format!("provider {name}"),
                }
            }
            None => format!("{}:{}", item.source, item.line),
        };
        out.push_str(&format!("source: {source}{}\n", if item.section.is_empty() { String::new() } else { format!(" ({})", item.section) }));
        out.push_str(&format!("{read}\nlands: {}\n", lands.join(" · ")));
        for line in proof_lines(&proof) {
            out.push_str(&line);
            out.push('\n');
        }
        out.push_str("(--why for the whole explanation)\n");
    }
    let err: String = missing.iter().map(|m| format!("hs: no item {m}\n")).collect();
    Some(Shown { out, err, code: u8::from(!missing.is_empty()) })
}

/// The id of the one active mission (its row is already known to exist when a scope was read).
fn mission_active_id(root: &Path, config: &Value) -> Option<String> {
    let register = config["missions"].get("register").and_then(Value::as_str).unwrap_or("docs/missions.md");
    let text = fs::read_to_string(root.join(register)).ok()?;
    let mut found = None;
    register::scan_tables(&text, |event| {
        if let register::TableEvent::Row { header, cells, .. } = event {
            let get = |name: &str| header.iter().position(|h| h == name).and_then(|k| cells.get(k)).map(|c| c.trim().to_owned());
            if get("state").is_some_and(|s| s.to_lowercase() == "active") {
                found = get("id");
            }
        }
    });
    found
}
