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
    ("register", Keys(&["sources", "prefixes", "states", "kinds", "intake", "census"])),
    ("atlas", Keys(&["source", "aliases", "kinds"])),
    ("sprint", Keys(&["dir", "retro"])),
    ("stream", Entries(&["where"])),
    ("epic", Entries(&["where"])),
    ("missions", Keys(&["register", "dir"])),
    ("punchlist", Keys(&["kinds"])),
    ("health", Whole),
    ("provider", Entries(&["command", "patch", "inputs", "census"])),
    ("gate", Keys(&["verify"])),
    ("pin", Entries(&["command", "inputs"])),
    ("ratchet", Entries(&["command", "from", "pattern", "baseline", "source", "compare", "directions", "slack", "inputs", "plus"])),
    ("measure", Whole),
    ("metric", Whole),
    ("support", Whole),
    // Tables lint.rs `needs_typescript` judges (a table or key that could fire a TypeScript-only rule hands lint over):
    ("alias", Whole),
    ("assess", Whole),
    ("initiative", Whole),
    ("land", Keys(&["publish", "queue_support", "ci_poll", "ci_timeout", "reverts_days"])),
    ("landing", Keys(&["external"])),
    // [adopt] link and setup are judged the same way; provider, oracle and mutations only the `adopt` commands read.
    ("adopt", Keys(&["link", "setup", "provider", "oracle", "mutations"])),
    ("supportDir", Whole),
    // Tables no native answer consults: only commands that run or write read them (machine: support slots;
    // repository: profile; cold: cold trials), or the frozen needle and pals (agent, work, pals). Lint judges none
    // of them, and hsr answered repositories that have them before this list existed, with parity holding.
    ("machine", Whole),
    ("repository", Whole),
    ("cold", Whole),
    ("agent", Whole),
    ("work", Whole),
    ("pals", Whole),
    (
        "boundary",
        Entries(&["language", "modules", "ignore", "files", "types", "allow", "baseline", "roots", "inputs"]),
    ),
];

/// Whether every table and key of the parsed .haystack is one hsr reads.
pub fn all_read(config: &Value) -> bool {
    let Some(tables) = config.as_object() else { return false };
    tables.iter().all(|(name, value)| {
        let Some((_, shape)) = READ.iter().find(|(read, _)| read == name) else { return false };
        let within = |keys: &[&str], table: &Value| {
            table.as_object().is_some_and(|table| table.keys().all(|key| keys.contains(&key.as_str())))
        };
        match shape {
            Whole => true,
            Keys(keys) => within(keys, value),
            Entries(keys) => value
                .as_object()
                .is_some_and(|entries| entries.values().all(|entry| within(keys, entry))),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::{all_read, Shape, READ};
    use serde_json::json;

    fn parsed(text: &str) -> serde_json::Value {
        serde_json::to_value(toml::from_str::<toml::Table>(text).unwrap()).unwrap()
    }

    #[test]
    fn what_hsr_reads_passes_and_anything_else_does_not() {
        assert!(all_read(&parsed("[register]\nsources = [\"B.md\"]\n[stream.s]\nwhere = \"pri = P1\"\n")));
        assert!(!all_read(&parsed("[register]\nsources = [\"B.md\"]\n[brand_new]\nx = 1\n")), "unknown table");
        assert!(!all_read(&parsed("[register]\nsources = [\"B.md\"]\nfuture = 1\n")), "unknown key");
        assert!(!all_read(&parsed("[stream.s]\nwhere = \"pri = P1\"\ncolour = \"red\"\n")), "unknown entry key");
        assert!(!all_read(&parsed("[stream]\nwhere = \"pri = P1\"\n")), "entries expected");
        assert!(!all_read(&json!(3)));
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
