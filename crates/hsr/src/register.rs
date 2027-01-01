use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::borrow::Cow;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

#[derive(Clone, Serialize)]
pub struct Item {
    pub id: String,
    pub what: String,
    pub kind: String,
    pub state: String,
    pub pri: String,
    pub section: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capability: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub initiative: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub severity: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub impact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proof: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub said: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disposition: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
    pub needs: Vec<String>,
    pub tags: Vec<String>,
    pub line: usize,
    /// The capability an atlas derives for an item (the TypeScript sets it after the item's own keys, so it prints last).
    #[serde(rename = "capability", skip_serializing_if = "Option::is_none")]
    pub inferred: Option<String>,
}

pub struct Facts {
    pub items: Vec<Item>,
    pub faults: Vec<String>,
    pub tables: Vec<Table>,
    pub rows: usize,
}

pub struct Table {
    pub source: String,
    pub line: usize,
    pub header: Vec<String>,
    pub end: usize,
}

pub(crate) fn split_row(line: &str) -> Vec<&str> {
    let line = line.trim().strip_prefix('|').unwrap_or(line.trim());
    let line = line
        .strip_suffix('|')
        .filter(|line| !line.ends_with('\\'))
        .unwrap_or(line);
    let mut start = 0;
    let mut cells = Vec::new();
    let bytes = line.as_bytes();
    for (index, byte) in bytes.iter().enumerate() {
        if *byte == b'|' && (index == 0 || bytes[index - 1] != b'\\') {
            cells.push(line[start..index].trim());
            start = index + 1;
        }
    }
    cells.push(line[start..].trim());
    cells
}

/// The priority a word of a Priority or a Severity column means (register-words.ts `priorityOf`).
fn priority(word: &str) -> Option<&'static str> {
    Some(match word.trim().to_lowercase().as_str() {
        "critical" | "blocker" | "urgent" | "highest" | "s0" => "P0",
        "high" | "major" | "s1" => "P1",
        "medium" | "moderate" | "normal" | "minor" | "s2" => "P2",
        "low" | "trivial" | "lowest" | "s3" => "P3",
        _ => return None,
    })
}

pub(crate) fn decode_cell(cell: &str) -> Cow<'_, str> {
    if cell.contains(r"\|") {
        Cow::Owned(cell.replace(r"\|", "|"))
    } else {
        Cow::Borrowed(cell)
    }
}

pub fn field(name: &str) -> Option<&str> {
    Some(match name {
        "title" | "summary" => "what",
        "type" => "kind",
        "status" => "state",
        "priority" => "pri",
        "area" => "capability",
        "after" => "needs",
        "sev" => "severity",
        "labels" => "tags",
        "test" | "spec" => "proof",
        "resolution" => "disposition",
        "id" | "what" | "kind" | "state" | "pri" | "capability" | "initiative" | "needs"
        | "owner" | "severity" | "impact" | "tags" | "proof" | "disposition" => name,
        _ => return None,
    })
}

/// A closure disposition a word names ("won't fix" is wontfix), mirroring register.ts `dispositionWord`.
fn disposition_word(word: &str) -> Option<&'static str> {
    Some(match word.trim().to_lowercase().as_str() {
        "delivered" => "delivered",
        "duplicate" => "duplicate",
        "wontfix" | "won't fix" | "wont fix" | "won't do" | "wont do" | "not planned" | "rejected"
        | "declined" | "invalid" | "obsolete" | "cancelled" | "canceled" => "wontfix",
        "superseded" => "superseded",
        _ => return None,
    })
}

/// What a narrative says about how an item closed, only when it opens with it (register.ts `dispositionOfReason`).
fn disposition_of_reason(text: &str) -> Option<&'static str> {
    let t = text.trim().to_lowercase();
    for (lead, name) in [
        ("duplicate of", "duplicate"),
        ("superseded by", "superseded"),
    ] {
        if let Some(rest) = t.strip_prefix(lead)
            && rest.starts_with(char::is_whitespace)
            && rest
                .trim_start()
                .chars()
                .next()
                .is_some_and(|c| !c.is_whitespace() && !",;:".contains(c))
        {
            return Some(name);
        }
    }
    for lead in ["wontfix", "won't fix", "wont fix"] {
        if let Some(rest) = t.strip_prefix(lead)
            && !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_' || c == '\'')
        {
            return Some("wontfix");
        }
    }
    None
}

fn tokens(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| c.is_whitespace() || c == ',')
        .filter(|word| !word.is_empty())
}

struct Reader {
    words: Vec<(String, String)>,
    kinds: HashSet<String>,
    /// What a checklist line is when no tag says (NS-1105).
    checklist_kind: String,
    date: Regex,
    tags: Regex,
    facts: Facts,
}

impl Reader {
    fn new(config: &Value) -> Self {
        let mut words = Vec::new();
        for (state, synonyms) in [
            (
                "open",
                "open|new|todo|to do|triage|backlog|reopened|ready|wanted|proposed",
            ),
            (
                "active",
                "active|in progress|in-progress|doing|wip|started|review|in review",
            ),
            (
                "held",
                "held|blocked|on hold|parked|deferred|later|waiting|paused|someday",
            ),
            (
                "closed",
                "closed|fixed|done|resolved|shipped|merged|wontfix|won't fix|wont fix|won't do|wont do|not planned|rejected|declined|duplicate|invalid|obsolete|cancelled|canceled|met|released|migrated|moved|superseded",
            ),
        ] {
            words.extend(
                synonyms
                    .split('|')
                    .map(|word| (word.to_owned(), state.to_owned())),
            );
        }
        if let Some(custom) = config["states"].as_object() {
            for (state, aliases) in custom {
                words.push((state.clone(), state.clone()));
                if let Some(aliases) = aliases.as_array() {
                    words.extend(
                        aliases
                            .iter()
                            .filter_map(Value::as_str)
                            .map(|alias| (alias.to_lowercase(), state.clone())),
                    );
                }
            }
        }
        if let Some(custom) = config["states"].as_array() {
            for state in custom.iter().filter_map(Value::as_str) {
                if !words.iter().any(|(word, _)| word == state) {
                    words.push((state.to_owned(), state.to_owned()));
                }
            }
        }
        words.sort_by_key(|(word, _)| std::cmp::Reverse(word.len()));
        let kinds: Vec<String> = match config["kinds"].as_array() {
            Some(kinds) => kinds
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect(),
            None => "initiative defect requirement direction support feature debt"
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
        };
        // Something wanted, or the nearest of the repository's own kinds.
        let checklist_kind = ["feature", "requirement", "defect"]
            .into_iter()
            .find(|want| kinds.iter().any(|kind| kind == want))
            .or_else(|| {
                kinds
                    .iter()
                    .map(String::as_str)
                    .find(|kind| *kind != "initiative")
            })
            .unwrap_or("feature")
            .to_owned();
        Self {
            words,
            kinds: kinds.into_iter().collect(),
            checklist_kind,
            date: Regex::new(r"\((\d{4}-\d{2}-\d{2})\)").unwrap(),
            tags: Regex::new(r"(?:^|[\s(])#([A-Za-z][A-Za-z0-9_-]*)").unwrap(),
            facts: Facts {
                items: Vec::new(),
                faults: Vec::new(),
                tables: Vec::new(),
                rows: 0,
            },
        }
    }

    fn item<'a>(
        &mut self,
        source: &str,
        line: usize,
        section: &str,
        decode_pipes: bool,
        cells: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) {
        self.facts.rows += 1;
        let mut item = Item {
            id: String::new(),
            what: String::new(),
            kind: "defect".to_owned(),
            state: String::new(),
            pri: String::new(),
            section: section.to_owned(),
            source: source.to_owned(),
            capability: None,
            initiative: None,
            owner: None,
            severity: None,
            impact: None,
            proof: None,
            said: None,
            disposition: None,
            since: None,
            needs: Vec::new(),
            tags: Vec::new(),
            line,
            inferred: None,
        };
        let mut raw_state = "";
        let mut kind = "";
        let mut column = String::new();
        for (name, value) in cells {
            if value.is_empty() {
                continue;
            }
            let field = field(name);
            match field {
                Some("state") => {
                    raw_state = value;
                    continue;
                }
                Some("kind") => {
                    kind = value;
                    continue;
                }
                _ => {}
            }
            let value = if decode_pipes {
                decode_cell(value)
            } else {
                Cow::Borrowed(value)
            };
            match field {
                Some("tags") => item
                    .tags
                    .extend(tokens(&value).map(|tag| tag.trim_start_matches('#').to_lowercase())),
                Some("needs") => item.needs = tokens(&value).map(str::to_owned).collect(),
                Some("id") => item.id = value.into_owned(),
                Some("what") => item.what = value.into_owned(),
                Some("pri") => item.pri = value.into_owned(),
                Some("capability") => item.capability = Some(value.into_owned()),
                Some("initiative") => item.initiative = Some(value.into_owned()),
                Some("owner") => item.owner = Some(value.into_owned()),
                Some("severity") => item.severity = Some(value.into_owned()),
                Some("impact") => item.impact = Some(value.into_owned()),
                Some("proof") => item.proof = Some(value.into_owned()),
                Some("disposition") => column = value.into_owned(),
                _ => {}
            }
        }
        // A priority in words is read as P0 to P3, and a severity is one where no priority is given (NS-1162).
        let said = if item.pri.is_empty() {
            item.severity.as_deref().unwrap_or_default()
        } else {
            item.pri.as_str()
        };
        if let Some(pri) = priority(said) {
            item.pri = pri.to_owned();
        }
        let raw_state = if decode_pipes {
            decode_cell(raw_state)
        } else {
            Cow::Borrowed(raw_state)
        };
        let kind = if decode_pipes {
            decode_cell(kind)
        } else {
            Cow::Borrowed(kind)
        };
        let raw_state = raw_state.trim();
        let raw = if raw_state
            .bytes()
            .all(|byte| !byte.is_ascii_uppercase() && byte.is_ascii())
        {
            Cow::Borrowed(raw_state)
        } else {
            Cow::Owned(raw_state.to_lowercase())
        };
        let (state, said) = self.state(&raw);
        if state == "closed" {
            let after = match said {
                Some(word) => raw
                    .trim_start_matches(['*', '_'])
                    .strip_prefix(word)
                    .map(|rest| {
                        let rest = rest.trim_start_matches(['*', '_']).trim_start();
                        let rest = match rest.strip_prefix('(') {
                            Some(tail) if self.date.is_match(rest) => {
                                tail.split_once(')').map_or("", |(_, t)| t)
                            }
                            _ => rest,
                        };
                        rest.trim_start()
                            .trim_start_matches([':', '·', '—', '–'])
                            .trim_start()
                    })
                    .unwrap_or(""),
                None => "",
            };
            item.disposition = disposition_word(&column)
                .or_else(|| said.and_then(disposition_word))
                .or_else(|| disposition_of_reason(after))
                .map(str::to_owned);
        }
        item.state = state.to_owned();
        if let Some(word) = said {
            if word != state {
                item.said = Some(word.to_owned());
            }
        } else if !state.is_empty() && !self.words.iter().any(|(word, _)| word == state) {
            self.facts.faults.push(format!(
                "{source}:{line}: {} has unknown state \"{state}\"",
                item.id
            ));
        }
        if raw.contains('(')
            && let Some(date) = self.date.captures(&raw)
        {
            item.since = Some(date[1].to_owned());
        }
        item.kind = kind.to_lowercase();
        let id = &item.id;
        if id.is_empty() {
            self.facts
                .faults
                .push(format!("{source}:{line}: row has no id"));
            return;
        }
        if !item.tags.is_empty() || item.what.contains('#') {
            let written = std::mem::take(&mut item.tags);
            let mut seen = HashSet::new();
            item.tags = self
                .tags
                .captures_iter(&item.what)
                .map(|capture| capture[1].to_lowercase())
                .chain(written)
                .filter(|tag| !tag.is_empty() && seen.insert(tag.clone()))
                .collect();
        }
        // A table without the column says a kind by a tag (NS-1131).
        if item.kind.is_empty() {
            item.kind = item
                .tags
                .iter()
                .find_map(|tag| self.kind_of_tag(tag))
                .unwrap_or_else(|| "defect".to_owned());
        }
        if !self.kinds.contains(&item.kind) {
            self.facts.faults.push(format!(
                "{source}:{line}: {} has unknown kind \"{}\"",
                item.id, item.kind
            ));
        }
        self.facts.items.push(item);
    }

    fn kind_of_tag(&self, tag: &str) -> Option<String> {
        if self.kinds.contains(tag) {
            Some(tag.to_owned())
        } else if tag == "bug" && self.kinds.contains("defect") {
            Some("defect".to_owned())
        } else {
            None
        }
    }

    fn state<'a>(&'a self, raw: &'a str) -> (&'a str, Option<&'a str>) {
        let normalized = raw.trim_start_matches(['*', '_']);
        if let Some((word, state)) = self.words.iter().find(|(word, _)| {
            normalized.strip_prefix(word).is_some_and(|rest| {
                rest.is_empty()
                    || rest
                        .trim_start_matches(['*', '_'])
                        .trim_start()
                        .starts_with(['(', ':', '·', '—', '–'])
            })
        }) {
            return (state, Some(word));
        }
        let word = if raw.ends_with(')') {
            raw.split('(').next().unwrap_or(raw).trim_end()
        } else {
            raw
        };
        self.words
            .iter()
            .find(|(alias, _)| alias == word)
            .map_or((word, None), |(alias, state)| {
                (state.as_str(), Some(alias.as_str()))
            })
    }

    fn file(&mut self, text: &str, source: &str) {
        let extra = if may_have_forms(text) {
            forms(text)
        } else {
            Vec::new()
        };
        let front = extra
            .first()
            .is_some_and(|row| row.line == 1 && text.starts_with("---"));
        let mut table: Option<Table> = None;
        let first = self.facts.items.len();
        if !front {
            self.facts.faults.extend(cut_off(text, source));
            let decode_pipes = text.contains(r"\|");
            scan_tables(text, |event| match event {
                TableEvent::Header { line, header } => {
                    self.facts.tables.extend(table.take());
                    table = Some(Table {
                        source: source.to_owned(),
                        line,
                        header: header.to_vec(),
                        end: line + 1,
                    });
                }
                TableEvent::Row {
                    line,
                    section,
                    header,
                    cells,
                } => {
                    if cells.len() != header.len() {
                        self.facts.faults.push(format!(
                            "{source}:{line}: row has {} cells, header has fewer or more",
                            cells.len()
                        ));
                    }
                    self.item(
                        source,
                        line,
                        section,
                        decode_pipes,
                        header.iter().map(String::as_str).zip(cells),
                    );
                    table.as_mut().unwrap().end = line;
                }
            });
        }
        let found = table.is_some() || !extra.is_empty();
        self.facts.tables.extend(table);
        if !extra.is_empty() {
            for mut row in extra {
                // A checklist line's kind is said by its first tag that names one (NS-1105).
                let mut words = None;
                if let Some(tagged) = row.tagged.take() {
                    let said = tagged
                        .into_iter()
                        .find_map(|(tag, what)| Some((self.kind_of_tag(&tag)?, what)));
                    let kind = match said {
                        Some((kind, what)) => {
                            words = Some(what);
                            kind
                        }
                        None => self.checklist_kind.clone(),
                    };
                    row.cells.push(("kind", kind));
                }
                let cells: Vec<_> = row
                    .cells
                    .iter()
                    .map(|(key, value)| (key.to_ascii_lowercase(), value.as_str()))
                    .collect();
                self.item(
                    source,
                    row.line,
                    row.section,
                    false,
                    cells.iter().map(|(key, value)| (key.as_str(), *value)),
                );
                // After the tags were read from the whole line: the kind's stays one of them.
                if let (Some(what), Some(item)) = (words, self.facts.items.last_mut()) {
                    item.what = what;
                }
            }
            self.facts.items[first..].sort_by_key(|item| item.line);
        }
        if !found {
            self.facts
                .faults
                .push(format!("{source}: {NO_REGISTER}"));
        }
    }

    fn provided(&mut self, source: &str, items: &[Value]) {
        for (index, item) in items.iter().enumerate() {
            let cell = |key: &str| item[key].as_str().unwrap_or_default();
            let section = item["section"]
                .as_str()
                .or(item["file"].as_str())
                .unwrap_or_default();
            let state = match item["date"].as_str() {
                Some(date) => format!("{} ({date})", cell("state")),
                None => cell("state").to_owned(),
            };
            let needs = item["needs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(" ");
            self.item(
                source,
                index + 1,
                section,
                false,
                [
                    ("id", cell("id")),
                    ("what", cell("what")),
                    ("state", &state),
                    ("kind", item["kind"].as_str().unwrap_or("requirement")),
                    ("pri", cell("pri")),
                    ("capability", cell("capability")),
                    ("owner", cell("owner")),
                    ("needs", &needs),
                ],
            );
        }
    }

    fn finish(mut self) -> Facts {
        let mut seen = HashMap::new();
        for item in &self.facts.items {
            let id = item.id.as_str();
            if let Some(prior) = seen.insert(id, item) {
                self.facts.faults.push(format!(
                    "{}: duplicate id {id} (first at {})",
                    location(item),
                    location(prior)
                ));
            }
        }
        let mut pending = HashMap::new();
        let mut dependents: HashMap<&str, Vec<&str>> = HashMap::new();
        for item in &self.facts.items {
            let id = item.id.as_str();
            if !std::ptr::eq(seen[id], item) {
                continue;
            }
            let mut count = 0;
            for need in item.needs.iter().map(String::as_str) {
                if seen.contains_key(need) {
                    dependents.entry(need).or_default().push(id);
                    count += 1;
                } else {
                    self.facts
                        .faults
                        .push(format!("{}: {id} needs unknown {need}", location(item)));
                }
            }
            pending.insert(id, count);
            if let Some(initiative) = item.initiative.as_deref()
                && !seen
                    .get(initiative)
                    .is_some_and(|parent| parent.kind == "initiative")
            {
                self.facts.faults.push(format!(
                    "{}: {id} belongs to {initiative}, which is not an initiative",
                    location(item)
                ));
            }
        }
        let mut ready: Vec<_> = pending
            .iter()
            .filter_map(|(&id, &count)| (count == 0).then_some(id))
            .collect();
        let mut completed = 0;
        while let Some(id) = ready.pop() {
            completed += 1;
            for dependent in dependents.get(id).into_iter().flatten() {
                let count = pending.get_mut(dependent).unwrap();
                *count -= 1;
                if *count == 0 {
                    ready.push(dependent);
                }
            }
        }
        if completed < seen.len() {
            let mut blocked: Vec<_> = pending
                .into_iter()
                .filter_map(|(id, count)| (count > 0).then_some(id))
                .collect();
            blocked.sort_unstable();
            self.facts
                .faults
                .push(format!("dependency cycle blocks {}", blocked.join(", ")));
        }
        self.facts
    }
}

fn location(item: &Item) -> String {
    format!("{}:{}", item.source, item.line)
}

pub fn load(root: &Path, config: &Value, manifests: &super::providers::Manifests) -> Facts {
    let mut reader = Reader::new(config);
    if !config["sources"]
        .as_array()
        .is_some_and(|sources| !sources.is_empty())
    {
        reader
            .facts
            .faults
            .push(".haystack: [register] sources is empty".to_owned());
    }
    for source in config["sources"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if let Some(name) = source.strip_prefix("provider:") {
            match manifests.get(name).and_then(|m| m["items"].as_array()) {
                Some(items) => reader.provided(source, items),
                None => reader
                    .facts
                    .faults
                    .push(format!("{source}: the provider gave no items")),
            }
        } else if source.contains(['*', '?', '[', '{']) {
            match crate::paths::expand(root, source) {
                Ok(paths) => {
                    let mut any = false;
                    for path in paths {
                        let absolute = root.join(&path);
                        if absolute.is_file() {
                            any = true;
                            read_source(&mut reader, &absolute, &path);
                        }
                    }
                    if !any {
                        reader
                            .facts
                            .faults
                            .push(format!("{source}: pattern matched no register files"));
                    }
                }
                Err(error) => reader.facts.faults.push(format!("{source}: {error}")),
            }
        } else {
            read_source(&mut reader, &root.join(source), source);
        }
    }
    reader.finish()
}

fn read_source(reader: &mut Reader, path: &Path, source: &str) {
    match fs::read_to_string(path) {
        // A byte order mark is not part of the first line, as the TypeScript hs reads it.
        Ok(text) => reader.file(text.trim_start_matches('\u{feff}'), source),
        Err(error) => reader.facts.faults.push(format!("{source}: {error}")),
    }
}

/// The fault for a register file with nothing a register is read from; the TypeScript reader says the same words (NS-760).
pub(crate) const NO_REGISTER: &str =
    "no table with an id column, and no checklist, heading or front matter item";

fn is_divider(line: &str) -> bool {
    let divider = line
        .trim()
        .trim_start_matches('|')
        .trim_start()
        .trim_start_matches(':');
    divider.starts_with("--") && line.chars().all(|c| c.is_whitespace() || "|:-".contains(c))
}

/// Rows that no table holds, and conflicts left standing (NS-1123): the TypeScript reader's cutOff, in the same words.
fn cut_off(text: &str, source: &str) -> Vec<String> {
    let conflicts: Vec<_> = text
        .lines()
        .enumerate()
        .filter(|(_, line)| {
            line.strip_prefix("<<<<<<<")
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
        })
        .map(|(at, _)| {
            format!(
                "{source}:{}: a merge conflict stands here unresolved",
                at + 1
            )
        })
        .collect();
    if !conflicts.is_empty() {
        return conflicts;
    }
    let mut out = Vec::new();
    let mut id_column = None;
    let mut in_table = false;
    let mut ended = 0;
    let mut lost: Option<(usize, &str, usize)> = None;
    let say = |lost: Option<(usize, &str, usize)>, ended: usize, out: &mut Vec<String>| {
        if let Some((line, id, rows)) = lost {
            let more = if rows > 1 {
                format!(" and {} more stand", rows - 1)
            } else {
                " stands".to_owned()
            };
            out.push(format!("{source}:{line}: {id}{more} in no table: line {ended} ends the one above, and what follows is not read"));
        }
    };
    let mut lines = text.lines().enumerate().peekable();
    while let Some((at, line)) = lines.next() {
        if !line.trim_start().starts_with('|') {
            if in_table {
                ended = at + 1;
            }
            in_table = false;
            continue;
        }
        if in_table {
            continue;
        }
        let cells = split_row(line);
        if lines.peek().is_some_and(|(_, next)| is_divider(next)) {
            say(lost.take(), ended, &mut out);
            id_column = cells.iter().position(|cell| cell.to_lowercase() == "id");
            in_table = true;
            lines.next();
            continue;
        }
        let Some(id) = id_column.and_then(|column: usize| cells.get(column).copied()) else {
            continue;
        };
        let is_id = id.starts_with(|c: char| c.is_ascii_alphabetic())
            && id.rsplit_once('-').is_some_and(|(name, number)| {
                !number.is_empty()
                    && number.chars().all(|c| c.is_ascii_digit())
                    && name
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
            });
        if is_id {
            lost = Some(lost.map_or((at + 1, id, 1), |(line, id, rows)| (line, id, rows + 1)));
        }
    }
    say(lost, ended, &mut out);
    out
}

pub(crate) enum TableEvent<'a> {
    Header {
        line: usize,
        header: &'a [String],
    },
    Row {
        line: usize,
        section: &'a str,
        header: &'a [String],
        cells: Vec<&'a str>,
    },
}

pub(crate) fn scan_tables(text: &str, mut read: impl FnMut(TableEvent<'_>)) {
    let mut lines = text.lines().enumerate().peekable();
    let mut section = "";
    let mut header = Vec::new();
    while let Some((index, line)) = lines.next() {
        let stripped = line.trim_start_matches('#');
        if (1..=6).contains(&(line.len() - stripped.len()))
            && stripped.starts_with(char::is_whitespace)
        {
            section = stripped.trim();
            header.clear();
        } else if !line.trim_start().starts_with('|') {
            header.clear();
        } else if header.is_empty() {
            let names: Vec<_> = split_row(line).into_iter().map(str::to_lowercase).collect();
            if names.iter().any(|name| name == "id")
                && lines.peek().is_some_and(|(_, next)| is_divider(next))
            {
                header = names;
                read(TableEvent::Header {
                    line: index + 1,
                    header: &header,
                });
                lines.next();
            }
        } else {
            read(TableEvent::Row {
                line: index + 1,
                section,
                header: &header,
                cells: split_row(line),
            });
        }
    }
}

struct Form<'a> {
    line: usize,
    section: &'a str,
    cells: Vec<(&'a str, String)>,
    /// A checklist line's tags, each with the line's words should it say the kind; None for any other shape.
    tagged: Option<Vec<(String, String)>>,
}

/// A checklist line's words: a backslash before a P-token, @name or #kind kept them words, and is not one of them.
fn plain_words(text: &str) -> String {
    use std::sync::LazyLock;
    static META: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:\(?P[0-3]\)?(?:\s|$)|@[A-Za-z0-9_.-]+)").unwrap()
    });
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^#[A-Za-z]").unwrap());
    let mut out = String::with_capacity(text.len());
    let mut before = None;
    for (at, ch) in text.char_indices() {
        let rest = &text[at + ch.len_utf8()..];
        let space = before.is_none_or(char::is_whitespace);
        let escape = ch == '\\'
            && ((space && META.is_match(rest))
                || ((space || before == Some('(')) && TAG.is_match(rest)));
        if !escape {
            out.push(ch);
        }
        before = Some(ch);
    }
    out.trim().to_owned()
}

fn tagged_words(rest: &str) -> Vec<(String, String)> {
    use std::sync::LazyLock;
    static TAGS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(^|[\s(])#([A-Za-z][A-Za-z0-9_-]*)").unwrap());
    static AFTER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(\s+#[A-Za-z][A-Za-z0-9_-]*)*\s*$").unwrap());
    TAGS.captures_iter(rest)
        .map(|found| {
            let all = found.get(0).unwrap();
            // One with only tags after it is a mark, not one of the words.
            let mark = &found[1] != "(" && AFTER.is_match(&rest[all.end()..]);
            let words = if mark {
                plain_words(&format!("{}{}", &rest[..all.start()], &rest[all.end()..]))
            } else {
                plain_words(rest)
            };
            (found[2].to_lowercase(), words)
        })
        .collect()
}

fn forms(text: &str) -> Vec<Form<'_>> {
    use std::sync::LazyLock;
    static CHECK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\s*[-*]\s+\[([ xX])\]\s+([A-Z][A-Z0-9]*-\d+)\b[:.\s—–-]*(.*)$").unwrap()
    });
    static ISSUE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(#{2,6})\s+([A-Z][A-Z0-9]*-\d+)\b[:.\s—–-]*(.*)$").unwrap());
    static FIELD: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\s*(?:[-*]\s+)?(?:\*\*)?([A-Za-z][A-Za-z _-]{0,24}?)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*?)\s*$").unwrap()
    });
    static FRONT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*?)\s*$").unwrap());
    static PRIORITY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?:^|\s)\(?(P[0-3])\)?(?:\s|$)").unwrap());
    static OWNER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?:^|\s)@([A-Za-z0-9_.-]+)").unwrap());

    if text.lines().next().is_some_and(|line| line.trim() == "---") {
        let mut lines = text.lines().skip(1);
        let mut form = Form {
            line: 1,
            section: "",
            cells: Vec::new(),
            tagged: None,
        };
        let mut closed = false;
        for line in lines.by_ref() {
            if line.trim() == "---" {
                closed = true;
                break;
            }
            if let Some(field) = FRONT.captures(line) {
                set_form_cell(
                    &mut form,
                    field.get(1).unwrap().as_str(),
                    field[2].trim_matches(['\'', '"']).to_owned(),
                );
            }
        }
        if closed
            && form
                .cells
                .iter()
                .any(|(field, value)| field.eq_ignore_ascii_case("id") && !value.is_empty())
        {
            if !form.cells.iter().any(|(field, value)| {
                matches!(field.to_ascii_lowercase().as_str(), "what" | "title") && !value.is_empty()
            }) && let Some(title) = lines.find_map(|line| line.strip_prefix("# "))
            {
                set_form_cell(&mut form, "title", title.trim().to_owned());
            }
            return vec![form];
        }
    }
    let mut forms = Vec::new();
    let mut issue: Option<(usize, Form<'_>)> = None;
    let mut section = "";
    for (offset, line) in text.lines().enumerate() {
        let line_number = offset + 1;
        let heading = line.trim_start_matches('#');
        let depth = line.len() - heading.len();
        if (1..=6).contains(&depth) && heading.starts_with(char::is_whitespace) {
            if issue
                .as_ref()
                .is_some_and(|(previous, _)| depth <= *previous)
            {
                finish_form(&mut forms, issue.take());
            }
            if issue.is_none() {
                if let Some(m) = ISSUE.captures(line) {
                    issue = Some((
                        depth,
                        Form {
                            line: line_number,
                            section,
                            cells: vec![("id", m[2].to_owned()), ("what", m[3].trim().to_owned())],
                            tagged: None,
                        },
                    ));
                } else {
                    section = heading.trim();
                }
            }
            continue;
        }
        if let Some((_, item)) = &mut issue {
            if let Some(m) = FIELD.captures(line) {
                let name = m.get(1).unwrap().as_str().trim();
                if name.eq_ignore_ascii_case("what")
                    || !item
                        .cells
                        .iter()
                        .any(|(key, _)| key.eq_ignore_ascii_case(name))
                {
                    set_form_cell(item, name, m[2].to_owned());
                }
            }
            continue;
        }
        if let Some(m) = CHECK.captures(line) {
            let original = m.get(3).unwrap().as_str();
            let mut rest = original.to_owned();
            let state = if &m[1] == " " { "open" } else { "closed" };
            let mut cells = vec![("id", m[2].to_owned()), ("state", state.to_owned())];
            if let Some(pri) = PRIORITY.captures(&rest) {
                let matched = pri.get(0).unwrap();
                let span = matched.start()..matched.end();
                cells.push(("pri", pri[1].to_owned()));
                rest.replace_range(span, " ");
            }
            if let Some(owner) = OWNER.captures(&rest) {
                let matched = owner.get(0).unwrap();
                let span = matched.start()..matched.end();
                cells.push(("owner", owner[1].to_owned()));
                rest.replace_range(span, "");
            }
            let rest = rest.trim();
            cells.push(("what", plain_words(rest)));
            forms.push(Form {
                line: line_number,
                section,
                cells,
                tagged: Some(tagged_words(rest)),
            });
        }
    }
    finish_form(&mut forms, issue);
    forms
}

fn set_form_cell<'a>(form: &mut Form<'a>, name: &'a str, value: String) {
    if let Some((_, cell)) = form
        .cells
        .iter_mut()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
    {
        *cell = value;
    } else {
        form.cells.push((name, value));
    }
}

fn finish_form<'a>(forms: &mut Vec<Form<'a>>, issue: Option<(usize, Form<'a>)>) {
    if let Some((_, item)) = issue
        && item
            .cells
            .iter()
            .any(|(key, _)| matches!(key.to_ascii_lowercase().as_str(), "state" | "status"))
    {
        forms.push(item);
    }
}

fn may_have_forms(text: &str) -> bool {
    text.starts_with("---")
        || text.contains("[ ]")
        || text.contains("[x]")
        || text.contains("[X]")
        || text.lines().any(|line| {
            let heading = line.trim_start_matches('#');
            line.len() - heading.len() >= 2
                && heading.split_whitespace().next().is_some_and(|word| {
                    word.contains('-')
                        && word.starts_with(|ch: char| ch.is_ascii_uppercase())
                        && word.chars().any(|ch| ch.is_ascii_digit())
                })
        })
}
