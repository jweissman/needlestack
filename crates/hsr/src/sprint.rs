use crate::register::Item;
use chrono::NaiveDate;
use regex::Regex;
use serde_json::{Value, json};
use std::{collections::{HashMap, HashSet}, fs, path::Path, sync::LazyLock};

pub fn directory(config: &Value) -> &str {
    config["sprint"]["dir"].as_str().unwrap_or("docs/sprints")
}

pub struct Sprint {
    pub id: String,
    path: String,
    start: String,
    end: String,
    goal: Option<String>,
    pub streams: Vec<(String, Vec<String>)>,
}

/// The day it is where the person is, as calendar.ts has it (NS-933): this machine's zone, and UTC where that is not known.
pub fn today() -> NaiveDate {
    let now = chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now());
    local_day(now.timestamp()).unwrap_or_else(|| now.date_naive())
}

#[cfg(unix)]
#[allow(clippy::unnecessary_cast)]
fn local_day(seconds: i64) -> Option<NaiveDate> {
    let at = seconds as libc::time_t;
    let mut parts = std::mem::MaybeUninit::<libc::tm>::uninit();
    // SAFETY: both pointers are to values that live through the call; localtime_r fills `parts` or gives null.
    let parts = unsafe {
        if libc::localtime_r(&raw const at, parts.as_mut_ptr()).is_null() {
            return None;
        }
        parts.assume_init()
    };
    NaiveDate::from_ymd_opt(parts.tm_year + 1900, u32::try_from(parts.tm_mon).ok()? + 1, u32::try_from(parts.tm_mday).ok()?)
}

#[cfg(not(unix))]
fn local_day(_seconds: i64) -> Option<NaiveDate> {
    None
}

pub fn running(root: &Path, config: &Value, today: NaiveDate) -> Option<Sprint> {
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^S-\d+\.md$").unwrap());
    static HEAD: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?m)^# Sprint (S-\d+)\b.*?(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})").unwrap()
    });
    static CLOSED: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?m)^_Closed on \d{4}-\d{2}-\d{2}").unwrap());
    static STREAM: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^## (\S.*?)(?:\s+[—-]\s+(.*))?\s*$").unwrap());
    static GOAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\*\*Goal[^:*\n]*:\s*(.*?)\*\*").unwrap());
    static ITEM: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\s*- \[[ xX]\] \*{0,2}([A-Z][A-Z0-9]*-\d+)").unwrap());
    let dir = directory(config);
    let today = today.format("%Y-%m-%d").to_string();
    fs::read_dir(root.join(dir))
        .ok()?
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let name = entry.file_name();
            let name = name.to_str()?;
            if !NAME.is_match(name) {
                return None;
            }
            let text = fs::read_to_string(entry.path()).ok()?;
            let head = HEAD.captures(&text)?;
            if today.as_str() < &head[2] || today.as_str() > &head[3] || CLOSED.is_match(&text) {
                return None;
            }
            let preface = text.split("\n## ").next().unwrap_or_default();
            let goal = GOAL.captures(preface).map(|found| found[1].trim().to_owned()).filter(|goal| !goal.is_empty());
            let mut streams = Vec::<(String, Vec<String>)>::new();
            for line in text.lines() {
                if let Some(heading) = STREAM.captures(line) {
                    if &heading[1] == "Review" || &heading[1] == "Retro" {
                        break;
                    }
                    streams.push((heading[1].to_owned(), Vec::new()));
                }
                if let Some((_, ids)) = streams.last_mut()
                    && let Some(item) = ITEM.captures(line)
                {
                    ids.push(item[1].to_owned());
                }
            }
            // A heading of several words is a stream when items are under it, and prose when none are.
            streams.retain(|(name, ids)| !ids.is_empty() || !name.contains(char::is_whitespace));
            Some(Sprint {
                id: head[1].to_owned(),
                path: Path::new(dir).join(name).to_string_lossy().into_owned(),
                start: head[2].to_owned(),
                end: head[3].to_owned(),
                goal,
                streams,
            })
        })
        .max_by_key(|sprint| sprint.id[2..].parse::<u64>().unwrap_or_default())
}

/// isDelivered (register.ts): closed with no disposition, or a delivered one. A wontfix or duplicate is closed and not delivered.
fn delivered(item: &Item) -> bool {
    item.state == "closed" && item.disposition.as_deref().is_none_or(|d| d.is_empty() || d == "delivered")
}

/// The held items by id: the plan's one rule (plan::held).
fn held_ids(items: &[Item]) -> HashSet<&str> {
    items.iter().zip(crate::plan::held(items)).filter(|(_, held)| *held).map(|(item, _)| item.id.as_str()).collect()
}

pub fn progress(root: &Path, config: &Value, today: NaiveDate, items: &[Item]) -> Value {
    let sprint = running(root, config, today).map(|sprint| {
        let states: HashMap<_, _> = items.iter().map(|item| (item.id.as_str(), item.state.as_str())).collect();
        let by_id: HashMap<_, _> = items.iter().map(|item| (item.id.as_str(), item)).collect();
        // Held (iced) items are not planned work (NS-513): held by their own state, or an open item under a held initiative.
        let on_hold = held_ids(items);
        let is_held = |id: &str| on_hold.contains(id);
        let streams: Vec<_> = sprint.streams.into_iter().map(|(stream, ids)| {
            let planned: Vec<_> = ids.into_iter().filter(|id| !is_held(id)).collect();
            let total = planned.len();
            let done = planned.iter().filter(|id| by_id.get(id.as_str()).is_some_and(|item| delivered(item))).count();
            let open: Vec<_> = planned.into_iter().filter(|id| states.get(id.as_str()) != Some(&"closed")).collect();
            json!({"stream":stream,"done":done,"total":total,"open":open})
        }).collect();
        json!({"id":sprint.id,"path":sprint.path,"start":sprint.start,"end":sprint.end,"streams":streams})
    });
    json!({"sprint":sprint})
}

/// How much of a whole is done, as frame.ts `share` says it: full only when all is, empty only when nothing is.
fn share(done: usize, total: usize) -> String {
    const CELLS: usize = 10;
    let full = match done {
        0 => 0,
        _ if done >= total => CELLS,
        _ => ((done as f64 / total as f64) * CELLS as f64).round().clamp(1.0, (CELLS - 1) as f64) as usize,
    };
    format!("{}{} {done} of {total} done", "█".repeat(full), "░".repeat(CELLS - full))
}

/// `hs sprint` as the TypeScript hs prints it (commands/workflow/_sprint.ts, NS-350): the board of the running sprint,
/// or the sentence that says there is none, or that no [stream.*] is declared. None when a word here would not be
/// printed exactly as hs prints it (a sprint directory spelled in a way `join` would normalise).
/// A sprint directory spelled so that the TypeScript hs's `join` would not read it as written.
pub fn plain_directory(config: &Value) -> bool {
    let dir = directory(config);
    !(dir.starts_with("./") || dir.contains("//") || dir.contains("..") || dir.contains('\\'))
}

pub fn board(root: &Path, config: &Value, today: NaiveDate, items: &[Item]) -> Option<String> {
    let dir = directory(config);
    if dir.starts_with("./") || dir.contains("//") || dir.contains("..") || dir.contains('\\') {
        return None;
    }
    if !config["stream"]
        .as_object()
        .is_some_and(|streams| !streams.is_empty())
    {
        return Some("no sprints yet: add [stream.NAME] where = \"capability in (…)\" to .haystack\n".to_owned());
    }
    let Some(sprint) = running(root, config, today) else {
        return Some("no sprint running: hs sprint plan shows one, --apply starts it\n".to_owned());
    };
    let by_id: HashMap<_, _> = items.iter().map(|item| (item.id.as_str(), item)).collect();
    let on_hold = held_ids(items);
    let held = |id: &str| on_hold.contains(id);
    let mut out = format!(
        "SPRINT  {} · {} · {} → {} · {}\n",
        root.file_name().map(|name| name.to_string_lossy()).unwrap_or_default(),
        sprint.id,
        sprint.start,
        sprint.end,
        sprint.path
    );
    if let Some(goal) = &sprint.goal {
        out.push_str(&format!("  {goal}\n"));
    }
    // The frame (frame.ts): aspects in one column, at least eight wide, and no line ends in a space.
    let wide = |name: &str| name.encode_utf16().count();
    let pad = sprint.streams.iter().map(|(name, _)| wide(name)).max().unwrap_or(0).max(8) + 1;
    let mut held_ids = Vec::new();
    let mut rows = Vec::new();
    for (stream, ids) in &sprint.streams {
        let (held_here, planned): (Vec<_>, Vec<_>) = ids.iter().partition(|id| held(id));
        held_ids.extend(held_here);
        let done = planned
            .iter()
            .filter(|id| by_id.get(id.as_str()).is_some_and(|item| delivered(item)))
            .count();
        let open: Vec<_> = planned
            .iter()
            .filter(|id| {
                by_id
                    .get(id.as_str())
                    .is_none_or(|item| !delivered(item) && item.state != "closed")
            })
            .map(|id| id.as_str())
            .collect();
        rows.push((stream, share(done, planned.len()), open.join(" ")));
    }
    let widest = rows.iter().map(|(_, said, _)| said.chars().count()).max().unwrap_or(0);
    for (stream, said, open) in &rows {
        let gap = " ".repeat(widest - said.chars().count());
        let line = format!("  {stream}{}{said}{gap}  {open}", " ".repeat(pad - wide(stream)));
        out.push_str(line.trim_end());
        out.push('\n');
    }
    let more: Vec<_> = ["plan", "retro", "add", "streams", "initiatives", "cycle"]
        .into_iter()
        .filter(|word| !sprint.streams.iter().any(|(name, _)| name == word))
        .collect();
    if !more.is_empty() {
        let hint = if sprint.streams.is_empty() { "" } else { "   (or any word above)" };
        out.push_str(&format!("  more{}hs sprint {}{hint}\n", " ".repeat(pad - 4), more.join(" · ")));
    }
    if !held_ids.is_empty() {
        let held_ids: Vec<_> = held_ids.iter().map(|id| id.as_str()).collect();
        out.push_str(&format!("  held: {} (held on purpose; not counted)\n", held_ids.join(" ")));
    }
    Some(out)
}
