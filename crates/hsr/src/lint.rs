use crate::register::Item;
use crate::{
    atlas::Atlas,
    register::{Facts, field},
    snapshot::strings,
};
use regex::Regex;
use serde_json::{Value, json};
use std::{path::Path, sync::LazyLock};

const COLUMNS: &[&str] = &[
    "id",
    "what",
    "title",
    "summary",
    "kind",
    "type",
    "state",
    "status",
    "pri",
    "priority",
    "capability",
    "area",
    "initiative",
    "needs",
    "after",
    "owner",
    "severity",
    "sev",
    "impact",
    "tags",
    "labels",
    "proof",
    "test",
    "spec",
];

#[derive(Default)]
struct Report {
    errors: Vec<Value>,
    warnings: Vec<Value>,
}

impl Report {
    fn add(&mut self, level: &str, where_: &str, rule: &str, message: impl Into<String>) {
        let issues = if level == "warning" {
            &mut self.warnings
        } else {
            &mut self.errors
        };
        issues.push(json!({"level":level,"where":where_,"rule":rule,"message":message.into()}));
    }
}

static LOCATION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(\S+:\d+): (.*)$").unwrap());
static PREFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([A-Za-z]+)[-_]?\d").unwrap());

fn prefix(id: &str) -> &str {
    PREFIX
        .captures(id)
        .and_then(|capture| capture.get(1))
        .map_or(id, |prefix| prefix.as_str())
}

pub fn report(root: &Path, config: &Value, facts: &Facts, atlas: &Atlas) -> Value {
    let mut report = Report::default();
    let sources: Vec<_> = strings(&config["register"]["sources"]).collect();
    let source = config["atlas"]["source"].as_str();
    let legal: Vec<_> = strings(&config["register"]["prefixes"]).collect();
    if let Some(requires) = config["gate"]["verify"]["requires"].as_array() {
        let boundary = config["boundary"]
            .as_object()
            .filter(|boundary| !boundary.is_empty());
        if let Some(boundary) = boundary.filter(|_| {
            !requires
                .iter()
                .filter_map(Value::as_str)
                .any(|s| s.trim_start().starts_with("boundar"))
        }) {
            report.add("warning",".haystack [gate.verify]","verify-drops-boundaries",
                format!("[gate.verify] replaces the default verify and does not require boundaries; add \"boundaries\" so {} stay checked",
                    boundary.keys().cloned().collect::<Vec<_>>().join(", ")));
        }
    }
    // Index each source's rows once, then visit just the lines in each table.
    let mut by_source = std::collections::HashMap::<&str, Vec<&Item>>::new();
    for item in &facts.items {
        by_source
            .entry(item.source.as_str())
            .or_default()
            .push(item);
    }
    // Warnings tied to a table precede row-level warnings.
    for table in &facts.tables {
        let where_ = format!("{}:{}", table.source, table.line);
        for column in &table.header {
            if field(column).is_none()
                && let Some(near) = COLUMNS.iter().find(|key| {
                    key.len() > 3 && distance(column, key) <= if key.len() >= 6 { 2 } else { 1 }
                })
            {
                report.add(
                    "warning",
                    &where_,
                    "unknown-column",
                    format!("column \"{column}\" is not read; did you mean \"{near}\"?"),
                );
            }
        }
        for needed in ["what", "state", "pri"] {
            if !table
                .header
                .iter()
                .any(|column| field(column) == Some(needed))
            {
                report.add(
                    "warning",
                    &where_,
                    "missing-column",
                    format!("table has no {needed} column"),
                );
            }
        }
        let rows = by_source
            .get(table.source.as_str())
            .map_or(&[][..], Vec::as_slice);
        let line_of = |item: &Item| item.line;
        let from = rows.partition_point(|item| line_of(item) <= table.line + 1);
        let through = rows.partition_point(|item| line_of(item) <= table.end);
        let items = &rows[from..through];
        let mut counts: Vec<(&str, usize)> = Vec::new();
        for item in items {
            let name = prefix(item.id.as_str());
            if let Some((_, count)) = counts.iter_mut().find(|(key, _)| *key == name) {
                *count += 1;
            } else {
                counts.push((name, 1));
            }
        }
        if counts.len() > 1 {
            counts.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
            let main = counts[0].0;
            for item in items {
                let id = item.id.as_str();
                let name = prefix(id);
                if name != main && !legal.contains(&name) && counts.contains(&(name, 1)) {
                    report.add(
                        "warning",
                        &location(item),
                        "id-prefix",
                        format!("{id} does not share this table's {main}- prefix"),
                    );
                }
            }
        }
    }
    for fault in &facts.faults {
        if let Some((path, error)) = fault.split_once(": ") {
            if error == "[register] sources is empty" {
                report.add(
                    "error",
                    path,
                    "no-sources",
                    "[register] sources is empty; nothing can read a register",
                );
                continue;
            }
            if error == "no Markdown table with an id column" {
                report.add("error",path,"no-tables","no register here: no table with an `id` column, no `- [ ] ID` checklist, no `### ID` heading with a status, no front matter with an id");
                continue;
            }
            if let Some(name) = path.strip_prefix("provider:")
                && error == "the provider gave no items"
            {
                let (rule, message) = if config["provider"][name]["command"].is_null() {
                    (
                        "unknown-provider",
                        format!("no [provider.{name}] with a command in .haystack"),
                    )
                } else {
                    ("missing-source","the provider gave no items; a configured source is required, never read as empty".to_owned())
                };
                report.add("error", path, rule, message);
                continue;
            }
            if !path.contains(':')
                && sources.contains(&path)
                && !path.contains(['*', '?', '[', '{'])
                && !root.join(path).exists()
            {
                report.add(
                    "warning",
                    path,
                    "missing-source",
                    "no register here yet; hs register add --id ID --what \"…\" --apply starts it",
                );
                continue;
            }
        }
        add_fault(&mut report, fault, "structure", "register");
    }
    let custom = &config["register"]["states"];
    let mut states = vec!["open", "active", "held", "closed"];
    for state in strings(custom).chain(
        custom
            .as_object()
            .into_iter()
            .flatten()
            .map(|(key, _)| key.as_str()),
    ) {
        if !states.contains(&state) {
            states.push(state);
        }
    }
    let states = states.join(", ");
    static SEVERITY: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?i)^(?:S[0-3]|critical|major|minor|trivial|blocker|high|medium|low|\d+(?:\.\d+)?)$",
        )
        .unwrap()
    });
    static IMPACT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^(?:high|medium|med|low|\d+(?:\.\d+)?)$").unwrap());
    for item in &facts.items {
        let where_ = location(item);
        let id = item.id.as_str();
        let state = item.state.as_str();
        let priority = item.pri.as_str();
        let initiative = item.kind == "initiative";
        if item.what.as_str().trim().is_empty() {
            report.add(
                "error",
                &where_,
                "empty-what",
                format!("{id} says nothing about what it is"),
            );
        }
        if state.is_empty() {
            report.add(
                "error",
                &where_,
                "missing-state",
                format!("{id} has no state (expected {states})"),
            );
        }
        let severity = item.severity.as_deref().unwrap_or_default();
        if !severity.is_empty() && !SEVERITY.is_match(severity) {
            report.add("error",&where_,"severity",format!("{id} severity \"{severity}\" is not S0–S3, critical/major/minor/trivial or a number"));
        }
        let impact = item.impact.as_deref().unwrap_or_default();
        if !impact.is_empty() && !IMPACT.is_match(impact) {
            report.add(
                "error",
                &where_,
                "impact",
                format!("{id} impact \"{impact}\" is not high/medium/low or a number"),
            );
        }
        if state != "closed" && !initiative && priority.is_empty() {
            report.add(
                "warning",
                &where_,
                "missing-priority",
                format!("{id} is open with no priority; punchlist and plan rank it last"),
            );
        }
        if state != "closed"
            && !priority.is_empty()
            && !matches!(priority, "P0" | "P1" | "P2" | "P3")
        {
            report.add(
                "warning",
                &where_,
                "priority-format",
                format!("{id} priority \"{priority}\" is not P0–P3; it is ranked as unknown"),
            );
        }
        if initiative {
            if let Some(parent) = item.initiative.as_deref() {
                report.add(
                    "warning",
                    &where_,
                    "nested-initiative",
                    format!("{id} is an initiative inside {parent}; initiatives do not nest"),
                );
            }
            if item.capability.is_some() {
                report.add(
                    "warning",
                    &where_,
                    "initiative-capability",
                    format!(
                        "{id} is an initiative with a capability; the atlas ignores initiatives"
                    ),
                );
            }
        }
    }
    for fault in &atlas.faults {
        if !fault.starts_with("provider ") {
            add_fault(&mut report, fault, "atlas", source.unwrap_or("atlas"));
        }
    }
    if let Some(source) = source.filter(|_| !atlas.nodes.is_empty()) {
        let aliases = &config["atlas"]["aliases"];
        crate::atlas::with_placement(&atlas.nodes, aliases, |place| {
            for (name, to) in aliases
                .as_object()
                .into_iter()
                .flatten()
                .filter_map(|(name, to)| Some((name, to.as_str()?)))
            {
                if place(to).is_none() {
                    report.add("warning",".haystack","alias",format!("[atlas] aliases: {name} points at \"{to}\", which is no capability, node key or path in the atlas"));
                }
            }
            let mut unmapped = Vec::<(&str, Vec<&str>)>::new();
            let mut without = Vec::new();
            for item in facts.items.iter().filter(|item| item.kind != "initiative") {
                match item.capability.as_deref() {
                    Some(cap) if place(cap).is_none() => {
                        if let Some((_, ids)) = unmapped.iter_mut().find(|(name, _)| *name == cap) {
                            ids.push(item.id.as_str());
                        } else {
                            unmapped.push((cap, vec![item.id.as_str()]));
                        }
                    }
                    None if item.state != "closed" => without.push(item.id.as_str()),
                    _ => {}
                }
            }
            for (cap, ids) in unmapped {
                let tail = if ids.len() > 8 {
                    format!(" and {} more", ids.len() - 8)
                } else {
                    String::new()
                };
                let ids = ids[..ids.len().min(8)].join(" ");
                report.add("warning",source,"unmapped-capability",format!(
                    "capability \"{cap}\" ({ids}{tail}) is not in the atlas; a broad family can be a heading's key (### Heading `{cap}`) or an [atlas] alias"));
            }
            if !without.is_empty() {
                report.add(
                    "warning",
                    sources.first().copied().unwrap_or("register"),
                    "no-capability",
                    format!(
                        "{} open item(s) have no capability and cannot be placed: {}",
                        without.len(),
                        without[..without.len().min(8)].join(" ")
                    ),
                );
            }
        });
    }
    let identities = config["register"]["census"]
        .as_str()
        .map(|path| census(root, path, &sources, source, facts, atlas, &mut report));
    let mut output = json!({"errors":report.errors,"warnings":report.warnings,
        "checked":{"sources":sources,"tables":facts.tables.len(),"rows":facts.rows,"atlas":source}});
    if let Some(identities) = identities {
        output["identities"] = identities;
    }
    output
}

/// NS-391: the census of identities, judged as the TypeScript hs's judgeIdentities does (apps/haystack/src/identities.ts).
/// Returns the IDs written now, which lint reports beside its findings.
fn census(
    root: &Path,
    path: &str,
    sources: &[&str],
    source: Option<&str>,
    facts: &Facts,
    atlas: &Atlas,
    report: &mut Report,
) -> Value {
    let atlas_file = source.filter(|source| !source.starts_with("provider:"));
    let (mut capabilities, mut pins) = (Vec::<&str>::new(), Vec::<&str>::new());
    if atlas_file.is_some() {
        // JavaScript's Map: a repeated key keeps its first position and its last value.
        let mut all: Vec<(&str, &crate::atlas::Capability)> = Vec::new();
        crate::atlas::walk_capabilities(&atlas.nodes, &mut |cap| match all
            .iter_mut()
            .find(|(id, _)| *id == cap.id)
        {
            Some(slot) => slot.1 = cap,
            None => all.push((cap.id.as_str(), cap)),
        });
        capabilities = all.iter().map(|(id, _)| *id).collect();
        pins = all
            .iter()
            .flat_map(|(_, cap)| cap.pins.iter().map(|pin| pin.id.as_str()))
            .collect();
    }
    let items: Vec<&str> = facts.items.iter().map(|item| item.id.as_str()).collect();
    let unread = report.errors.iter().any(|issue| {
        matches!(
            issue["rule"].as_str(),
            Some("missing-source" | "missing-atlas" | "no-tables")
        )
    }) || atlas_file.is_some_and(|file| !root.join(file).exists());
    let (errors, warnings) = judge_identities(
        root,
        path,
        [&items, &capabilities, &pins],
        [
            Some(sources.join(", ")),
            atlas_file.map(str::to_owned),
            atlas_file.map(str::to_owned),
        ],
    );
    if !unread {
        for message in &errors {
            report.add("error", path, "census", message.as_str());
        }
    } else if !errors.is_empty() {
        report.add(
            "error",
            path,
            "census",
            "not judged: a source could not be read (see above)",
        );
    }
    for message in warnings {
        report.add("warning", path, "census-new", message);
    }
    json!({"items":items,"capabilities":capabilities,"pins":pins})
}

fn judge_identities(
    root: &Path,
    path: &str,
    now: [&[&str]; 3],
    where_: [Option<String>; 3],
) -> (Vec<String>, Vec<String>) {
    const MOST: usize = 12;
    const KINDS: [&str; 3] = ["items", "capabilities", "pins"];
    let (mut errors, mut warnings) = (Vec::new(), Vec::new());
    let file = root.join(path);
    let held: Value = if file.exists() {
        match std::fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
        {
            Some(value) => value,
            // Front::native hands such a repository over before it gets here.
            None => return (vec![format!("census {path} cannot be read")], warnings),
        }
    } else {
        let lost = (|| {
            let sha = crate::git(
                root,
                &["log", "-1", "--diff-filter=AM", "--format=%h", "--", path],
            )
            .ok()?;
            (!sha.is_empty()).then_some(sha)
        })();
        match lost {
            Some(sha) => errors.push(format!("census {path} was committed (last at {sha}) and is gone; restore it (git checkout {sha} -- {path}); a census is never read as empty")),
            None => warnings.push(format!("no census here yet; hs ratchets --update writes {path}: commit it")),
        }
        return (errors, warnings);
    };
    let mut added = 0;
    let mut counts = [0; 3];
    for (k, kind) in KINDS.iter().enumerate() {
        let have: std::collections::HashSet<&str> = now[k].iter().copied().collect();
        let held: Vec<&str> = strings(&held[*kind]).collect();
        let gone: Vec<&str> = held
            .iter()
            .copied()
            .filter(|id| !have.contains(id))
            .collect();
        if !gone.is_empty() {
            let shown: Vec<String> = gone
                .iter()
                .take(MOST)
                .map(|id| {
                    let seen = match (&where_[k], *kind) {
                        (Some(file), "items" | "capabilities") => last_seen(root, file, id),
                        _ => String::new(),
                    };
                    format!("{id}{seen}")
                })
                .collect();
            let more = if gone.len() > MOST {
                format!(" and {} more", gone.len() - MOST)
            } else {
                String::new()
            };
            let it = if gone.len() == 1 { "it" } else { "them" };
            errors.push(format!(
                "{} {kind} in {path} are missing from {}: {}{more}; restore {it}, or retire {it} by removing {it} from {path} in the same change",
                gone.len(),
                where_[k].as_deref().unwrap_or("the sources"),
                shown.join(", ")
            ));
        }
        let held_set: std::collections::HashSet<&str> = held.iter().copied().collect();
        counts[k] = now[k].iter().filter(|id| !held_set.contains(*id)).count();
        added += counts[k];
    }
    if added > 0 {
        warnings.push(format!(
            "{added} new ID{} not in {path} yet ({} items, {} capabilities, {} pins); hs ratchets --update records them",
            if added == 1 { " is" } else { "s are" },
            counts[0], counts[1], counts[2]
        ));
    }
    (errors, warnings)
}

/// The last commit that touched `text` in `file`, for a fault that must say where an ID was last seen.
fn last_seen(root: &Path, file: &str, text: &str) -> String {
    match crate::git(root, &["log", "-1", "--format=%h", "-S", text, "--", file]) {
        Ok(sha) if !sha.is_empty() => format!(" (last touched at {sha})"),
        _ => String::new(),
    }
}

fn add_fault(report: &mut Report, fault: &str, rule: &str, fallback: &str) {
    let level = if rule == "atlas" && fault.contains("jumps") {
        "warning"
    } else {
        "error"
    };
    match LOCATION.captures(fault) {
        Some(location) => report.add(level, &location[1], rule, &location[2]),
        None => report.add(level, fallback, rule, fault),
    }
}

fn location(value: &Item) -> String {
    format!("{}:{}", value.source, value.line)
}

fn distance(a: &str, b: &str) -> usize {
    let mut row: Vec<_> = (0..=b.chars().count()).collect();
    for (i, x) in a.chars().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in b.chars().enumerate() {
            let old = row[j + 1];
            row[j + 1] = (old + 1)
                .min(row[j] + 1)
                .min(diagonal + usize::from(x != y));
            diagonal = old;
        }
    }
    row.last().copied().unwrap_or_default()
}
