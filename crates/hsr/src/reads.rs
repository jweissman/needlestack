//! The .haystack tables and keys hsr reads (NS-624). The front door answers a command natively only when every table
//! and key in the repository's .haystack is on this list; any other is a configuration surface the TypeScript hs may
//! act on, so the command is handed over. A table or key hsr starts to read is added here, with its parity shape.

use serde_json::Value;

/// How the keys of a table are read.
enum Shape {
    /// A table of named entries, each with only these keys: [stream.NAME] where = "...".
    Entries(&'static [&'static str]),
    /// A table with only these keys.
    Keys(&'static [&'static str]),
    /// Named entries whose keys are judged apart (a check's own validation), or a value read whole.
    Whole,
}
use Shape::{Entries, Keys, Whole};

/// Every top-level table or key hsr reads, and what it reads inside it.
const READ: &[(&str, Shape)] = &[
    ("register", Keys(&["sources", "prefixes", "states", "kinds", "intake", "census", "homes", "closes_say", "adapter"])),
    ("atlas", Keys(&["source", "aliases", "kinds"])),
    // days and scope: read only when a sprint file is written (plan --apply) or a landing is judged against it (funnel).
    ("sprint", Keys(&["dir", "retro", "days", "scope"])),
    // about is prose that hs sprint plan copies into the sprint file it writes; the board reads the file.
    ("stream", Entries(&["where", "about"])),
    ("epic", Entries(&["where", "about"])),
    ("missions", Keys(&["register", "dir", "brief", "asks"])),
    ("punchlist", Keys(&["kinds"])),
    ("health", Whole),
    // description is prose for whoever reads the file.
    ("provider", Entries(&["command", "patch", "inputs", "census", "description", "timeout", "tighten"])),
    // Named gates ([gate.land], [gate.release]...) are run by verify, land and release; lint hands over on any [gate].
    ("gate", Whole),
    // description is prose, shell is how a run command executes: no native answer runs one.
    ("pin", Entries(&["command", "inputs", "description", "shell", "cache_env", "cache_ttl", "timeout"])),
    ("ratchet", Entries(&["command", "from", "pattern", "baseline", "source", "compare", "directions", "slack", "inputs", "plus", "description", "shell", "cache_env", "cache_ttl", "timeout"])),
    ("measure", Whole),
    ("metric", Whole),
    ("support", Whole),
    // Tables lint.rs `needs_typescript` judges (a table or key that could fire a TypeScript-only rule hands lint over):
    ("alias", Whole),
    ("assess", Whole),
    ("initiative", Whole),
    ("land", Keys(&["publish", "queue_support", "trunk_status", "ci_poll", "ci_timeout", "reverts_days", "tidy", "trunk", "ci_status",
        "support", "clone_under_mb", "strategy", "gate", "batch", "link", "setup", "merge", "offload"])),
    ("landing", Keys(&["external", "trunk_status"])),
    // [adopt] link and setup are judged the same way; provider, oracle and mutations only the `adopt` commands read.
    ("adopt", Keys(&["link", "setup", "provider", "oracle", "mutations", "revisions", "explained"])),
    ("supportDir", Whole),
    // plan: only next, attention and the advisor read it (lint judges `urgent`). report: questions of hs facts.
    ("plan", Whole),
    ("report", Whole),
    // doctor: the limits hs doctor judges by. facts: where hs decide looks. cold_dir: where cold trials are written.
    ("doctor", Whole),
    ("facts", Whole),
    ("cold_dir", Whole),
    // Tables no native answer consults: only commands that run or write read them (machine: support slots;
    // repository: profile; cold: cold trials). Lint judges none
    // of them, and hsr answered repositories that have them before this list existed, with parity holding.
    ("machine", Whole),
    // neighbour: where hs note --to leaves a note; only that command reads it.
    ("neighbour", Whole),
    // lanes: where a lane is made and what it leaves out; only `hs lane add` reads it.
    ("lanes", Whole),
    ("repository", Whole),
    ("cold", Whole),
    (
        "boundary",
        Entries(&["language", "modules", "ignore", "files", "types", "complete", "allow", "baseline", "roots", "inputs", "capabilities"]),
    ),
];

/// The settings hs knows that are handed over on purpose, each since it can change a native answer (or is gone). With READ this is
/// every setting there is: a test holds the two to config-keys.json, for one in neither turned the native answers off unseen (NS-1073).
#[cfg(test)]
const HANDED: &[&str] = &[
    "burnzone",               // gone since 0.7.0
    "missions.phases",        // what names a mission, whose scope show reads
    "pins",                   // where the quarantine is
    "provider.*.cache_env",   // part of what an accepted result was made under
    "provider.*.cache_ttl",   // an accepted result grows old
    "provider.*.run",         // its tests are read and run by the TypeScript hs alone (NS-1154)
];

/// Whether every table and key of the parsed .haystack is one hsr reads.
pub fn all_read(config: &Value) -> bool {
    unread(config).is_empty()
}

/// The tables and keys of the parsed .haystack that are not on the list, named as `table`, `table.key` or `table.*.key`.
pub fn unread(config: &Value) -> Vec<String> {
    let Some(tables) = config.as_object() else { return vec!["(not a table)".to_owned()] };
    let mut out = Vec::new();
    let strays = |name: &str, keys: &[&str], table: &Value, out: &mut Vec<String>| match table.as_object() {
        Some(table) => out.extend(table.keys().filter(|k| !keys.contains(&k.as_str())).map(|k| format!("{name}.{k}"))),
        None => out.push(name.to_owned()),
    };
    for (name, value) in tables {
        match READ.iter().find(|(read, _)| read == name).map(|(_, shape)| shape) {
            None => out.push(name.clone()),
            Some(Whole) => {}
            Some(Keys(keys)) => strays(name, keys, value, &mut out),
            Some(Entries(keys)) => match value.as_object() {
                Some(entries) => entries.values().for_each(|entry| strays(&format!("{name}.*"), keys, entry, &mut out)),
                None => out.push(name.clone()),
            },
        }
    }
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::{all_read, Shape, READ};
    use serde_json::json;

    fn parsed(text: &str) -> serde_json::Value {
        serde_json::to_value(toml::from_str::<toml::Table>(text).unwrap()).unwrap()
    }

    /// A setting of each kind hs knows (config-keys.json), as a .haystack that has them all.
    fn every_setting(keys: &serde_json::Value) -> serde_json::Value {
        match keys.as_object() {
            Some(under) => under.iter().map(|(key, next)| (key.clone(), every_setting(next))).collect(),
            None => json!("x"),
        }
    }

    #[test]
    fn every_setting_hs_knows_is_read_or_handed_over_on_purpose() {
        let known = serde_json::from_str(include_str!("../../../packages/protocol/src/config-keys.json")).unwrap();
        assert_eq!(super::unread(&every_setting(&known)), super::HANDED, "a setting in neither READ nor HANDED turns every native answer off");
    }

    // This repository's own .haystack stays native (S-12's speed work): a new key here fails this test, naming it, until it
    // is added to READ (read by hsr, or listed as one no native answer consults) rather than silently handing over.
    #[test]
    fn this_repositorys_own_haystack_is_all_read() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let config = crate::snapshot::config(&root).unwrap();
        assert_eq!(super::unread(&config), Vec::<String>::new(), "keys in .haystack hsr would hand over");
    }

    #[test]
    fn what_hsr_reads_passes_and_anything_else_does_not() {
        assert!(all_read(&parsed("[register]\nsources = [\"B.md\"]\n[stream.s]\nwhere = \"pri = P1\"\n")));
        assert!(!all_read(&parsed("[register]\nsources = [\"B.md\"]\n[brand_new]\nx = 1\n")), "unknown table");
        assert!(!all_read(&parsed("[register]\nsources = [\"B.md\"]\nfuture = 1\n")), "unknown key");
        assert!(!all_read(&parsed("[stream.s]\nwhere = \"pri = P1\"\ncolour = \"red\"\n")), "unknown entry key");
        assert!(!all_read(&parsed("[stream]\nwhere = \"pri = P1\"\n")), "entries expected");
        assert!(!all_read(&json!(3)));
        // What an adopter with a provider sets, each of which handed every command over (NS-1071).
        let adopted = "[provider.native]\ndescription = \"d\"\ncommand = \"x\"\n[land]\ntrunk = \"main\"\nci_status = \"ci\"\n[plan]\ncommand = \"x\"\n[report.r]\nsql = \"select 1\"\n";
        assert_eq!(super::unread(&parsed(adopted)), Vec::<String>::new());
    }

    // The list stays honest: every table and key the source names through the parsed config is on it.
    #[test]
    fn every_config_access_in_the_source_is_on_the_list() {
        let top = regex::Regex::new(r#"config\["(\w+)"\]"#).unwrap();
        let get = regex::Regex::new(r#"config\.get\("(\w+)"\)"#).unwrap();
        let pair = regex::Regex::new(r#"config\["(\w+)"\](?:\["(\w+)"\]|\.get\("(\w+)"\))"#).unwrap();
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        // Files where `config` is the whole .haystack (elsewhere it is one table, or one check's entry).
        let files = ["main.rs", "lint.rs", "snapshot.rs", "show.rs", "sprint.rs", "intake.rs", "kernel.rs", "checks.rs"];
        let mut seen = 0;
        for file in files {
            let text = std::fs::read_to_string(dir.join(file)).unwrap();
            let text = text.split("#[cfg(test)]").next().unwrap();
            for line in text.lines().filter(|line| !line.trim_start().starts_with("//")) {
                for found in top.captures_iter(line).chain(get.captures_iter(line)) {
                    let name = &found[1];
                    if file == "checks.rs" && !["pin", "ratchet", "boundary", "support"].contains(&name) {
                        continue; // checks.rs reuses `config` for one check's entry
                    }
                    seen += 1;
                    assert!(READ.iter().any(|(read, _)| read == &name), "{file}: [{name}] is read but not on the list");
                }
                if file == "checks.rs" {
                    continue;
                }
                for found in pair.captures_iter(line) {
                    let key = found.get(2).or(found.get(3)).unwrap().as_str();
                    let Some((_, Shape::Keys(keys))) = READ.iter().find(|(read, _)| read == &&found[1]) else { continue };
                    seen += 1;
                    assert!(keys.contains(&key), "{file}: [{}] {key} is read but not on the list", &found[1]);
                }
            }
        }
        assert!(seen > 20, "the scan found too little ({seen}): its patterns no longer match the source");
    }
}
