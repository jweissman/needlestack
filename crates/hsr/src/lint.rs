use crate::register::Item;
use crate::{
    atlas::Atlas,
    providers::Manifests,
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

pub fn report(root: &Path, config: &Value, facts: &Facts, atlas: &Atlas, manifests: &Manifests) -> Value {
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
    selector_errors(config, &mut report);
    // Index each source's rows once, then visit just the lines in each table.
    let mut by_source = std::collections::HashMap::<&str, Vec<&Item>>::new();
    for item in &facts.items {
        by_source
            .entry(item.source.as_str())
            .or_default()
            .push(item);
    }
    // Warnings tied to a table precede row-level warnings. As the TypeScript hs orders them: source by source, what every
    // table's header lacks, then every table's stray id prefixes.
    for tables in facts.tables.chunk_by(|a, b| a.source == b.source) {
        for table in tables {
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
                    .any(|column| field(column) == Some(needed) || (needed == "pri" && field(column) == Some("severity")))
                {
                    report.add(
                        "warning",
                        &where_,
                        "missing-column",
                        format!("table has no {needed} column"),
                    );
                }
            }
        }
        for table in tables {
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
            if error == crate::register::NO_REGISTER {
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
    if let Ok(Some(text)) = epic_uncovered(config, facts) {
        report.add("warning", ".haystack [epic.*]", "epic-uncovered", text);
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
    if let Some(source) = source {
        pin_test_names(root, source, atlas, &mut report);
        vouched_names(root, source, atlas, manifests, &mut report);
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

/// The pins of an authored atlas, as the TypeScript hs's atlasPins lists them: capabilities by ID (a repeated one keeps its
/// first position and its last value), each one's pins in order.
fn authored_pins(atlas: &Atlas) -> Vec<&crate::checks::Pin> {
    let mut all: Vec<(&str, &crate::atlas::Capability)> = Vec::new();
    crate::atlas::walk_capabilities(&atlas.nodes, &mut |cap| match all
        .iter_mut()
        .find(|(id, _)| *id == cap.id)
    {
        Some(slot) => slot.1 = cap,
        None => all.push((cap.id.as_str(), cap)),
    });
    all.into_iter().flat_map(|(_, cap)| cap.pins.iter()).collect()
}

static JS_FILE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\.(m?[jt]sx?|cjs|mts|cts)$").unwrap());

/// What each example fills in a test's name, in one of test.each or describe.each (test-ends.ts `FILLED`; `${x}` is handed over).
static FILLED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"%[sdifjop#]").unwrap());

/// Whether the TypeScript hs could word something about this proof file that lint cannot: its tests are read in a language
/// this does not scan (pytest, Go, RSpec), or the file is held out of the suite (test/quarantine.json).
/// The proofs a provider gives for its pins: the pin, its capability, the spec and the test.
fn vouched(manifests: &Manifests) -> impl Iterator<Item = (&str, &str, &str, &str)> {
    manifests
        .values()
        .flat_map(|manifest| manifest["pins"].as_array().into_iter().flatten())
        .flat_map(|pin| {
            let (id, capability) = (pin["id"].as_str(), pin["capability"].as_str());
            let proofs = pin["proofs"].as_array().into_iter().flatten();
            proofs.filter_map(move |proof| Some((id?, capability?, proof["file"].as_str()?, proof["test"].as_str()?)))
        })
}

/// NS-1030: whether one of those is in a language, or named by a template, that only the TypeScript hs reads.
pub fn vouched_need_typescript(root: &Path, manifests: &Manifests) -> bool {
    vouched(manifests).any(|(_, _, file, test)| {
        (test.contains("${") || file.ends_with(".py") || file.ends_with(".rs") || file.ends_with("_test.go") || file.ends_with("_spec.rb"))
            && root.join(file).is_file()
    })
}

/// A nested test's name with one separator (test-ends.ts `plainName`).
fn plain(name: &str) -> String {
    static MODULES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\w)::(\w)").unwrap());
    let name = name.replace(" > ", " ").replace(" › ", " ");
    // Twice: a module of one letter stands at the end of one match and at the start of the next.
    let once = MODULES.replace_all(&name, "$1 $2");
    MODULES.replace_all(&once, "$1 $2").into_owned()
}

/// Whether one of these names is the test a pin names: whole, or its end from a group's start, as test-ends.ts `namesOf` (NS-1033, NS-1115).
fn answered<'a>(mut names: impl Iterator<Item = &'a String>, test: &str) -> bool {
    let wanted = plain(test);
    let made = FILLED.is_match(&wanted).then(|| {
        let parts: Vec<_> = FILLED.split(&wanted).map(regex::escape).collect();
        Regex::new(&format!("(?s)^{}$", parts.join(".+"))).unwrap()
    });
    let is = |name: &str| made.as_ref().map_or(name == wanted, |m| m.is_match(name));
    names.any(|name| {
        let parts: Vec<_> = name.split(" > ").collect();
        is(&plain(name)) || (1..parts.len()).any(|from| is(&plain(&parts[from..].join(" "))))
    })
}

/// NS-1030: a provider vouches for a pin by a test its spec does not have, and has under another group (pins.ts `misnamed`).
fn vouched_names(root: &Path, source: &str, atlas: &Atlas, manifests: &Manifests, report: &mut Report) {
    let mut by = std::collections::HashMap::<&str, Vec<(&str, &str, &str)>>::new();
    for (id, capability, file, test) in vouched(manifests).filter(|(_, _, file, _)| JS_FILE.is_match(file)) {
        by.entry(capability).or_default().push((id, file, test));
    }
    if by.is_empty() {
        return;
    }
    let mut files = std::collections::HashMap::<&str, Vec<String>>::new();
    let mut capabilities = Vec::new();
    crate::atlas::walk_capabilities(&atlas.nodes, &mut |cap| {
        if !capabilities.contains(&cap.id.as_str()) {
            capabilities.push(cap.id.as_str());
        }
    });
    for (id, file, test) in capabilities.iter().filter_map(|cap| by.get(cap)).flatten() {
        let names = files.entry(file).or_insert_with(|| {
            std::fs::read(root.join(file)).map_or_else(
                |_| Vec::new(),
                |bytes| crate::javascript::declared(&String::from_utf8_lossy(&bytes)).into_keys().collect(),
            )
        });
        let wanted = plain(test);
        if answered(names.iter(), test) {
            continue;
        }
        let own = |name: &str| name.rsplit(" > ").next().unwrap_or_default().to_owned();
        let long = |text: &str| text.encode_utf16().count();
        let named = names
            .iter()
            .filter(|name| wanted == own(name) || wanted.ends_with(&format!(" {}", own(name))))
            .min_by_key(|name| (std::cmp::Reverse(long(&own(name))), long(name), (*name).clone()));
        if let Some(named) = named {
            report.add("warning", source, "pin-test-name", format!(
                "pin {id}: {file} has no test \"{test}\"; it has \"{}\"", plain(named)));
        }
    }
}

fn pin_proofs_need_typescript(root: &Path, source: &str, atlas: &Atlas) -> bool {
    if source.starts_with("provider:") || !root.join(source).is_file() {
        return false;
    }
    let pins = authored_pins(atlas);
    if pins.is_empty() {
        return false;
    }
    if root.join("test/quarantine.json").exists() {
        return true;
    }
    pins.iter().flat_map(|pin| &pin.proofs).any(|proof| {
        let file = proof.file.as_str();
        !JS_FILE.is_match(file)
            && (file.ends_with(".py") || file.ends_with(".rs") || file.ends_with("_test.go") || file.ends_with("_spec.rb"))
            && root.join(file).is_file()
    })
}

/// The keys hs reads, written from the TypeScript types (NS-708; scripts/gen-config-keys.ts).
static KNOWN: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../packages/protocol/src/config-keys.json"))
        .expect("config-keys.json is JSON")
});

fn unknown_key(config: &Value, keys: &Value) -> bool {
    let (Some(config), Some(keys)) = (config.as_object(), keys.as_object()) else {
        return false;
    };
    config.iter().any(|(key, under)| {
        keys.get(key)
            .or_else(|| keys.get("*"))
            .is_none_or(|next| unknown_key(under, next))
    })
}

/// NS-927: whether a setting names nothing: a source or a module that matches no file, a ratchet with a word that is no direction or nothing to be
/// held against. The TypeScript hs judges and words each (lint.ts, boundaries.ts), so lint and verify are asked of it. Asking it when nothing is
/// wrong costs only time, so this may say yes too often and never too seldom.
pub fn names_nothing(root: &Path, config: &Value) -> bool {
    let matches = |pattern: &str| {
        let pattern = match pattern.strip_suffix("**") {
            Some(_) => format!("{pattern}/*"),
            None => pattern.to_owned(),
        };
        crate::paths::expand(root, &pattern).is_ok_and(|files| {
            files
                .iter()
                .any(|file| !file.split('/').any(|part| part == "node_modules") && root.join(file).is_file())
        })
    };
    let source = strings(&config["register"]["sources"]).any(|source| {
        !source.starts_with("provider:")
            && if source.contains(['*', '?', '[', '{']) {
                !matches(source)
            } else {
                !root.join(source).exists()
            }
    });
    let ratchet = config["ratchet"].as_object().into_iter().flatten().any(|(_, r)| {
        let direction = |word: &Value| word.as_str().is_some_and(|w| w.contains("nonincreasing") || w.contains("nondecreasing"));
        let wrong = r.get("compare").is_some_and(|word| !direction(word))
            || r["directions"].as_object().into_iter().flatten().any(|(_, word)| !direction(word));
        // A first baseline not yet written is judged by the TypeScript too: it looks at what the command exited with.
        let unheld = r.get("source").is_none() && r["baseline"].as_str().is_none_or(|path| !root.join(path).exists());
        wrong || unheld
    });
    let boundary = config["boundary"].as_object().into_iter().flatten().any(|(_, b)| {
        if b["files"].as_array().is_some_and(Vec::is_empty) {
            return false;
        }
        let none = |globs: &Value| !globs.as_str().into_iter().chain(strings(globs)).any(&matches);
        b["modules"].as_object().into_iter().flatten().any(|(_, globs)| none(globs)) || (b["files"].is_array() && none(&b["files"]))
    });
    source || ratchet || boundary || misshapen(config)
}

/// NS-928: whether a table is not of the shape hs reads (requirements.ts, shapeProblems), over-approximated as above.
fn misshapen(config: &Value) -> bool {
    let entries = |name: &str| config[name].as_object().into_iter().flatten().map(|(_, entry)| entry);
    let list = |v: &Value| v.as_array().is_some_and(|a| a.iter().all(Value::is_string));
    let command = |v: &Value| v.is_string() || (list(v) && v.as_array().is_some_and(|a| !a.is_empty()));
    let absent = |v: &Value| v.is_null();
    config["register"].get("sources").is_some_and(|v| !list(v))
        || ["support", "pin", "measure", "ratchet"].iter().any(|name| {
            entries(name).any(|entry| match entry.get("command") {
                Some(given) => !command(given),
                None => !(*name == "ratchet" || (*name == "support" && entry["script"].is_string())),
            })
        })
        || entries("boundary").any(|b| {
            let parts = |key: &str, one: bool| b[key].as_object().is_some_and(|t| t.values().all(|v| list(v) || (one && v.is_string())));
            !parts("modules", true)
                || (!absent(&b["allow"]) && !parts("allow", false))
                || ["files", "ignore", "roots"].iter().any(|key| !absent(&b[*key]) && !list(&b[*key]))
        })
        || entries("gate").any(|g| !list(&g["requires"]) || g["requires"].as_array().is_some_and(Vec::is_empty))
}

/// Whether the TypeScript hs has lint rules this front door does not carry (NS-619): [missions] (lintMissions), and the config tables whose rules are TypeScript-only. The front door
/// hands lint over whenever one could fire, so it never answers differently. The parity shapes (scripts/parity.ts) hold this.
pub fn needs_typescript(root: &Path, config: &Value, facts: &Facts, atlas: &Atlas) -> bool {
    // A selector hsr reads exactly is judged here (selector_errors, epic_uncovered); any other shape is the TypeScript's.
    settings_need_typescript(root, config)
        || !selectors_readable(config)
        || epic_uncovered(config, facts).is_err()
        || config["atlas"]["source"].as_str().is_some_and(|source| pin_proofs_need_typescript(root, source, atlas))
}

/// The part of it that the settings alone decide, asked before a provider's result is read, which would be for nothing (NS-1071).
pub fn settings_need_typescript(root: &Path, config: &Value) -> bool {
    let table = |name: &str| config[name].as_object().filter(|table| !table.is_empty());
    let any_with = |name: &str, keys: &[&str]| {
        table(name).is_some_and(|table| keys.iter().any(|key| table.contains_key(*key)))
    };
    let entries_with = |name: &str, keys: &[&str]| {
        table(name).is_some_and(|table| {
            table.values().any(|entry| {
                keys.iter()
                    .any(|key| entry.get(*key).is_some())
            })
        })
    };
    // A map that nobody declared is said by the TypeScript (NS-1098).
    if config["atlas"].is_null()
        && ["docs/atlas.md", "doc/atlas.md", "atlas.md"]
            .iter()
            .any(|path| root.join(path).exists())
    {
        return true;
    }
    if ["missions", "support", "alias", "assess", "initiative", "gate"]
        .iter()
        .any(|name| table(name).is_some())
        || any_with("land", &["publish", "queue_support", "trunk_status", "ci_status", "ci_poll", "ci_timeout", "support", "offload", "merge"])
        || any_with("register", &["closes_say"])
        || any_with("adopt", &["link", "setup", "mutations"])
        || any_with("plan", &["urgent"])
        || any_with("sprint", &["retro"])
        || any_with("landing", &["external"])
        || entries_with("pin", &["command", "cache_env", "cache_ttl"])
        || entries_with("measure", &["command"])
        || entries_with("ratchet", &["command", "from", "pattern", "plus", "cache_env", "cache_ttl"])
        || unknown_key(config, &KNOWN)
        || names_nothing(root, config)
        || table("ratchet").is_some_and(|table| {
            table.values().any(|r| r.get("baseline").is_some_and(|b| !b.is_string()))
        })
    {
        return true;
    }
    // support-script-undescribed and support-name-collision read the support directory's tracked executables.
    let dir = config["supportDir"].as_str().unwrap_or("script");
    let dir = dir.trim_start_matches("./").trim_end_matches('/');
    let dir = if dir.is_empty() { "script" } else { dir };
    if let Ok(entries) = std::fs::read_dir(root.join(dir)) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if entries
                .flatten()
                .any(|entry| entry.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0))
            {
                return true;
            }
        }
        #[cfg(not(unix))]
        if entries.flatten().next().is_some() {
            return true;
        }
    }
    false
}

/// The `where` of each entry of [stream] or [epic], when every entry is a table and every `where` is a string or absent.
fn selectors<'a>(config: &'a Value, table: &str) -> Option<Vec<(&'a str, &'a str)>> {
    let Some(entries) = config.get(table) else { return Some(Vec::new()) };
    let mut out = Vec::new();
    for (name, entry) in entries.as_object()? {
        let entry = entry.as_object()?;
        let src = match entry.get("where") {
            None => "",
            Some(src) => src.as_str()?,
        };
        out.push((name.as_str(), src));
    }
    Some(out)
}

/// Whether [stream] and [epic] are shaped so that selector_errors and epic_uncovered say what the TypeScript hs says.
fn selectors_readable(config: &Value) -> bool {
    let sound = |table: &str, inside: &str| {
        selectors(config, table).is_some_and(|entries| {
            // An error whose words cannot be reproduced exactly (not said) is the TypeScript's to word.
            entries.iter().all(|(_, src)| crate::select::selector_in(src, Some(inside)).err().is_none_or(|error| error.said))
        })
    };
    sound("stream", "stream") && sound("epic", "epic")
}

/// NS-410, NS-436: a stream's or an epic's selector must parse, name only fields items have, and not use `stream` or `epic`.
fn selector_errors(config: &Value, report: &mut Report) {
    for (table, rule) in [("stream", "stream-where"), ("epic", "epic-where")] {
        for (name, src) in selectors(config, table).unwrap_or_default() {
            if let Err(error) = crate::select::selector_in(src, Some(table)) {
                report.add("error", &format!(".haystack [{table}.{name}]"), rule, error.why);
            }
        }
    }
}

/// NS-436: once any epic is declared, work in no epic is one warning, so coverage can be driven to zero. Err where an item
/// meets a comparison this cannot make exactly as JavaScript does; Ok(None) when no epic is declared, one selector is
/// faulty (epic-where says so instead) or every work item is covered.
fn epic_uncovered(config: &Value, facts: &Facts) -> Result<Option<String>, crate::select::Unsupported> {
    let epics = selectors(config, "epic").unwrap_or_default();
    if epics.is_empty() {
        return Ok(None);
    }
    let mut picks = Vec::new();
    for (_, src) in &epics {
        match crate::select::selector_in(src, Some("epic")) {
            Ok(node) => picks.push(node),
            Err(error) if error.said => return Ok(None),
            Err(error) => return Err(error),
        }
    }
    let mut ids = Vec::new();
    for item in facts.items.iter().filter(|item| item.kind != "initiative") {
        let get = |field: &str| crate::select::base_field(item, &config["health"], field);
        let mut member = item.initiative.as_deref().is_some_and(|name| !name.is_empty());
        for pick in &picks {
            member |= crate::select::matches(pick, &get)?;
        }
        if !member {
            ids.push(item.id.as_str());
        }
    }
    if ids.is_empty() {
        return Ok(None);
    }
    let n = ids.len();
    Ok(Some(format!(
        "{n} item{} in no epic ({}{}); hs epics uncovered lists them",
        if n == 1 { " is" } else { "s are" },
        ids[..n.min(5)].join(", "),
        if n > 5 { ", …" } else { "" }
    )))
}

/// NS-458: a pin whose proof names a test its file does not declare cannot hold; usually a name with ; ( ) written without
/// backticks. Only JS and TS proof files are read here (needs_typescript hands over the rest).
fn pin_test_names(root: &Path, source: &str, atlas: &Atlas, report: &mut Report) {
    if source.starts_with("provider:") || !root.join(source).is_file() {
        return;
    }
    let mut files = std::collections::HashMap::<&str, Option<std::collections::HashMap<String, bool>>>::new();
    for pin in authored_pins(atlas) {
        for proof in &pin.proofs {
            let file = proof.file.as_str();
            if !JS_FILE.is_match(file) {
                continue;
            }
            let tests = files.entry(file).or_insert_with(|| {
                let path = root.join(file);
                path.is_file()
                    .then(|| std::fs::read(&path).ok())
                    .flatten()
                    .map(|bytes| crate::javascript::declared(&String::from_utf8_lossy(&bytes)))
            });
            if tests.as_ref().is_some_and(|tests| !tests.contains_key(&proof.test) && !answered(tests.keys(), &proof.test)) {
                let odd = if proof.test.contains([';', '(', ')']) {
                    "; if the test name has ; or ( ) in it, wrap the name in backticks in the pin so the parser keeps it whole"
                } else {
                    ""
                };
                report.add("warning", source, "pin-test-name", format!(
                    "pin {}: {} declares no test named \"{}\"{odd}", pin.id, proof.file, proof.test));
            }
        }
    }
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
