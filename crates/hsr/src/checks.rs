use crate::{Result, providers::Manifests};
use regex::Regex;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

pub fn verdict(name: &str, state: &str, detail: String) -> Value {
    json!({"name":name,"verdict":state,"detail":detail})
}

fn split_quoted<'a>(text: &'a str, separators: &[char]) -> Vec<&'a str> {
    let mut parts = Vec::new();
    let mut quoted = false;
    let mut start = 0;
    for (index, c) in text.char_indices() {
        if c == '`' {
            quoted = !quoted;
        } else if !quoted && separators.contains(&c) {
            parts.push(&text[start..index]);
            start = index + c.len_utf8();
        }
    }
    parts.push(&text[start..]);
    parts
}

#[derive(serde::Serialize)]
pub struct Pin {
    pub id: String,
    pub claim: String,
    pub proofs: Vec<Proof>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
}

#[derive(serde::Serialize)]
pub struct Proof {
    pub file: String,
    pub test: String,
}

pub fn parse_pin(text: &str, named: Option<&str>, capability: &str, line: usize) -> Result<Pin> {
    let arrow = text
        .find("→")
        .map(|index| (index, "→".len()))
        .into_iter()
        .chain(text.find("->").map(|index| (index, 2)))
        .min();
    let (index, width) = arrow.ok_or("pin has no → between its claim and its proof")?;
    let claim = text[..index].trim();
    if claim.is_empty() {
        return Err("pin has no claim".into());
    }
    static ITEM_PATTERN: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"\s*\(([A-Z][A-Z0-9]*-\d+)\)$").unwrap());
    let proof_start = text[index + width..].trim();
    let item = ITEM_PATTERN.captures(proof_start);
    let proof_text = item
        .as_ref()
        .map_or(proof_start, |m| &proof_start[..m.get(0).unwrap().start()]);
    if !proof_text.matches('`').count().is_multiple_of(2) {
        return Err("pin has an unclosed backtick".into());
    }
    static PROOF_START: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"^\s*[^\s›>`;]+\.[A-Za-z0-9]+\s*[›>]").unwrap());
    let mut parts: Vec<String> = Vec::new();
    for part in split_quoted(proof_text, &[';']) {
        if parts.is_empty() || PROOF_START.is_match(part) {
            parts.push(part.to_owned());
        } else {
            let last = parts.last_mut().unwrap();
            last.push(';');
            last.push_str(part);
        }
    }
    let mut proofs = Vec::new();
    for part in parts
        .iter()
        .map(|part| part.trim())
        .filter(|part| !part.is_empty())
    {
        let fields = split_quoted(part, &['›', '>']);
        if fields.len() < 2 || fields.iter().any(|field| field.trim().is_empty()) {
            return Err(format!("invalid proof {part:?}").into());
        }
        let test = fields[1..]
            .iter()
            .map(|name| {
                let name = name.trim();
                name.strip_prefix('`')
                    .and_then(|name| name.strip_suffix('`'))
                    .unwrap_or(name)
            })
            .collect::<Vec<_>>()
            .join(" > ");
        proofs.push(Proof {
            file: fields[0].trim().to_owned(),
            test,
        });
    }
    if proofs.is_empty() {
        return Err("pin has no proof".into());
    }
    let name = named.unwrap_or(claim).to_lowercase();
    let slug = name
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() {
        return Err("pin id has no letters or digits".into());
    }
    Ok(Pin {
        id: format!("{capability}/{slug}"),
        claim: claim.to_owned(),
        proofs,
        line: Some(line),
        item: item.map(|item| item[1].to_owned()),
    })
}

enum Suite {
    Js,
    Python,
    Go,
    Ruby,
    Rust,
}

fn language(file: &str) -> Option<Suite> {
    match Path::new(file).extension()?.to_str()? {
        "ts" | "tsx" | "js" | "jsx" | "mts" | "mjs" | "cts" | "cjs" => Some(Suite::Js),
        "py" => Some(Suite::Python),
        "go" if file.ends_with("_test.go") => Some(Suite::Go),
        "rs" => Some(Suite::Rust),
        "rb" if file.ends_with("_spec.rb") => Some(Suite::Ruby),
        _ => None,
    }
}

struct Scanner {
    py: Regex,
    go: Regex,
    ruby: Regex,
}

impl Scanner {
    fn new() -> Self {
        Self {
            py: Regex::new(r"^(?:async\s+)?(?:(def)\s+(test\w*)\s*\(|(class)\s+(Test\w*))").unwrap(),
            go: Regex::new(r"(?m)^func\s+(Test\w*)\s*\(\s*\w+\s+\*testing\.T\s*\)").unwrap(),
            ruby: Regex::new(r#"^(describe|context|it|specify|xit|xdescribe|xcontext|xspecify|pending|skip)\s+["']([^"']+)["']"#).unwrap(),
        }
    }

    fn scan(&self, root: &Path, file: &str) -> std::result::Result<HashSet<String>, String> {
        let suite = language(file).ok_or_else(|| format!("{file}: unsupported test language"))?;
        let text =
            fs::read_to_string(root.join(file)).map_err(|error| format!("{file}: {error}"))?;
        if matches!(suite, Suite::Js) {
            return Ok(crate::javascript::tests(&text));
        }
        if matches!(suite, Suite::Rust) {
            return Ok(crate::rust_tests::tests(&text));
        }
        if matches!(suite, Suite::Go) {
            return Ok(self
                .go
                .captures_iter(&text)
                .map(|m| m[1].to_owned())
                .collect());
        }
        let mut tests = HashSet::new();
        let mut parents: Vec<(usize, String, bool)> = Vec::new();
        let mut skip = false;

        for line in text.lines() {
            let raw = line.trim_start();
            let indent = line.len() - raw.len();
            let parsed = match suite {
                Suite::Js | Suite::Go | Suite::Rust => unreachable!(),
                Suite::Python => {
                    if raw.is_empty() || raw.starts_with('#') {
                        continue;
                    }
                    if let Some(mark) = raw.strip_prefix('@') {
                        skip |= mark
                            .split(|ch: char| !ch.is_ascii_alphanumeric() && ch != '_')
                            .any(|mark| matches!(mark, "skip" | "skipif" | "xfail"));
                        continue;
                    }
                    parents.retain(|(level, _, _)| *level < indent);
                    let mark = std::mem::take(&mut skip);
                    self.py.captures(raw).and_then(|m| {
                        if let Some(class) = m.get(4) {
                            Some((true, class.as_str().to_owned(), mark))
                        } else if indent == 0 || !parents.is_empty() {
                            Some((false, m[2].to_owned(), mark))
                        } else {
                            None
                        }
                    })
                }
                Suite::Ruby => {
                    if raw == "end" {
                        parents.retain(|(level, _, _)| *level < indent);
                    }
                    self.ruby.captures(raw).map(|m| {
                        (
                            matches!(&m[1], "describe" | "context" | "xdescribe" | "xcontext"),
                            m[2].to_owned(),
                            m[1].starts_with('x')
                                || matches!(&m[1], "pending" | "skip")
                                || raw.contains("skip:")
                                || raw.contains("pending:"),
                        )
                    })
                }
            };
            if let Some((group, name, disabled)) = parsed {
                if group {
                    parents.retain(|(level, _, _)| *level < indent);
                    parents.push((indent, name, disabled));
                } else if !disabled && !parents.iter().any(|(_, _, disabled)| *disabled) {
                    let mut path: Vec<_> =
                        parents.iter().map(|(_, name, _)| name.as_str()).collect();
                    path.push(&name);
                    tests.insert(path.join(" > "));
                }
            }
        }
        Ok(tests)
    }
}

/// The enabled tests a proof file declares, read as `hs verify` reads them (hs register show's proof lines use it).
pub fn enabled_tests(root: &Path, file: &str) -> std::result::Result<HashSet<String>, String> {
    static SCANNER: std::sync::LazyLock<Scanner> = std::sync::LazyLock::new(Scanner::new);
    SCANNER.scan(root, file)
}

fn check_pin<'a>(
    root: &Path,
    scanner: &Scanner,
    id: &str,
    proofs: impl Iterator<Item = (&'a str, &'a str)>,
    provided: Option<bool>,
    cache: &mut HashMap<String, std::result::Result<HashSet<String>, String>>,
) -> Value {
    let mut status = "holds";
    let mut detail = Vec::new();
    let mut sources = Vec::new();
    if provided == Some(false) {
        status = "fails";
        detail.push("provider reports that the pin fails".to_owned());
    }
    for (file, test) in proofs {
        if !sources.contains(&file) {
            sources.push(file);
        }
        if provided.is_some() && language(file).is_none() {
            if !root.join(file).is_file() && status == "holds" {
                status = "unknown";
                detail.push(format!("{file}: proof file is unavailable"));
            }
            continue;
        }
        match cache
            .entry(file.to_owned())
            .or_insert_with(|| scanner.scan(root, file))
        {
            Ok(tests) if !tests.contains(test) && !(file.ends_with(".rs") && crate::rust_tests::has(tests, test)) => {
                status = "fails";
                detail.push(format!("{file}: {test} is absent or disabled"));
            }
            Err(error) => {
                // A spec that is not there, or in a language nothing reads, proves no claim of the repository's own: the
                // pin fails, as the TypeScript hs says. A provider's pin only could not be checked.
                if provided.is_none() && (language(file).is_none() || !root.join(file).is_file()) {
                    status = "fails";
                } else if status == "holds" {
                    status = "unknown";
                }
                detail.push(error.clone());
            }
            _ => {}
        }
    }
    let mut result = verdict(id, status, detail.join("\n"));
    result["sources"] = json!(sources);
    result
}

pub(crate) fn capabilities(
    nodes: &[crate::atlas::Node],
) -> impl Iterator<Item = &crate::atlas::Capability> {
    let mut pending: Vec<_> = nodes.iter().rev().collect();
    std::iter::from_fn(move || {
        let node = pending.pop()?;
        pending.extend(node.children.iter().rev());
        Some(node.capabilities.iter())
    })
    .flatten()
}

fn json_proofs(pin: &Value) -> impl Iterator<Item = (&str, &str)> {
    pin["proofs"].as_array().into_iter().flatten().map(|proof| {
        (
            proof["file"].as_str().unwrap_or_default(),
            proof["test"].as_str().unwrap_or_default(),
        )
    })
}

pub fn verify(
    root: &Path,
    config: &Value,
    manifests: &Manifests,
    nodes: &[crate::atlas::Node],
    result: &mut Vec<Value>,
) {
    for (name, pin) in config["pin"].as_object().into_iter().flatten() {
        let check = match crate::process::check(root, pin) {
            Ok((detail, code)) => verdict(
                &format!("pin:{name}"),
                if code == 0 { "holds" } else { "fails" },
                detail,
            ),
            Err(error) => verdict(&format!("pin:{name}"), "unknown", error.to_string()),
        };
        result.push(with_sources(check, pin, &["command"]));
    }
    let mut ids = HashSet::new();
    let mut cap_ids = HashSet::new();
    let mut cache = HashMap::new();
    let caps: Vec<_> = capabilities(nodes).collect();
    let has_pins = caps
        .iter()
        .any(|cap| !cap.pins.is_empty() || cap.provider_pins().is_some())
        || manifests.values().any(|manifest| {
            manifest["pins"]
                .as_array()
                .is_some_and(|pins| !pins.is_empty())
        });
    if has_pins {
        let scanner = Scanner::new();
        for cap in caps {
            cap_ids.insert(cap.id.as_str());
            for pin in &cap.pins {
                ids.insert(pin.id.as_str());
                let proofs = pin
                    .proofs
                    .iter()
                    .map(|proof| (proof.file.as_str(), proof.test.as_str()));
                result.push(check_pin(root, &scanner, &pin.id, proofs, None, &mut cache));
            }
            for pin in cap.provider_pins().into_iter().flatten() {
                let id = pin["id"].as_str().unwrap_or_default();
                ids.insert(id);
                result.push(check_pin(
                    root,
                    &scanner,
                    id,
                    json_proofs(pin),
                    None,
                    &mut cache,
                ));
            }
        }
        for (name, manifest) in manifests {
            for pin in manifest["pins"].as_array().into_iter().flatten() {
                let id = pin["id"].as_str().unwrap_or_default();
                let capability = pin["capability"].as_str().unwrap_or_default();
                if !ids.insert(id) || !cap_ids.contains(capability) {
                    result.push(verdict(
                        id,
                        "fails",
                        format!(
                            "provider {name}: duplicate pin id or unknown capability {capability}"
                        ),
                    ));
                } else {
                    result.push(check_pin(
                        root,
                        &scanner,
                        id,
                        json_proofs(pin),
                        pin["holds"].as_bool(),
                        &mut cache,
                    ));
                }
            }
        }
    }
    for (name, check) in config["ratchet"].as_object().into_iter().flatten() {
        let Some(source) = check["source"].as_str() else {
            result.push(match compare(root, name, check, &config["support"]) {
                Ok(check) => check,
                Err(error) => ratchet_error(name, check, error.to_string()),
            });
            continue;
        };
        match held(root, name, check, source) {
            Ok(checks) => result.extend(checks),
            Err(error) => result.push(ratchet_error(name, check, error.to_string())),
        }
    }
    for (name, config) in config["boundary"].as_object().into_iter().flatten() {
        result.push(
            crate::boundaries::check(root, name, config).unwrap_or_else(|error| {
                verdict(&format!("boundary:{name}"), "unknown", error.to_string())
            }),
        );
    }
}

fn with_sources(mut reading: Value, config: &Value, fields: &[&str]) -> Value {
    let sources: Vec<_> = fields
        .iter()
        .filter_map(|field| config[*field].as_str())
        .chain(crate::snapshot::strings(&config["inputs"]))
        .collect();
    reading["sources"] = json!(sources);
    reading
}

fn ratchet_error(name: &str, config: &Value, detail: String) -> Value {
    let mut result = with_sources(
        verdict(&format!("ratchet:{name}"), "unknown", detail),
        config,
        &["command", "baseline", "source"],
    );
    result["reading"] = json!({"status":"error"});
    result
}

fn ratchet(
    name: &str,
    config: &Value,
    old: f64,
    new: Option<f64>,
    direction: &str,
    slack: f64,
) -> Result<Value> {
    let status = match (new, direction) {
        (_, "nonincreasing" | "nondecreasing") if new.is_none() => "observed",
        (Some(new), _) if new == old => "held",
        (Some(new), "nonincreasing") if new < old => "improved",
        (Some(new), "nondecreasing") if new > old => "improved",
        (Some(new), "nonincreasing" | "nondecreasing")
            if (new - old).abs() <= old.abs() * slack =>
        {
            "held"
        }
        (Some(_), "nonincreasing" | "nondecreasing") => "regressed",
        _ => return Err("unknown ratchet comparison".into()),
    };
    let detail = if status == "regressed" {
        let new = new.unwrap();
        if old == 0.0 && direction == "nonincreasing" {
            format!("{name} must stay at zero; found {new}")
        } else {
            format!("{name} regressed {old} → {new} ({direction})")
        }
    } else {
        String::new()
    };
    let mut result = with_sources(
        verdict(
            &format!("ratchet:{name}"),
            if status == "regressed" {
                "fails"
            } else {
                "holds"
            },
            detail,
        ),
        config,
        &["command", "baseline", "source"],
    );
    result["reading"] = json!({"baseline":old,"status":status});
    if let Some(new) = new {
        result["reading"]["reading"] = json!(new);
    }
    Ok(result)
}

/// NS-450: a ratchet that reads a support task's output (stdout and stderr together): the pattern's last match is the reading.
fn from_task(root: &Path, check: &Value, support: &Value) -> Result<f64> {
    let from = check["from"]
        .as_str()
        .ok_or("from must be a support task")?;
    let task = from.strip_prefix("repo:").unwrap_or(from);
    let command = support[task]["command"]
        .as_str()
        .ok_or_else(|| format!("from = \"{from}\": no support task named {task}"))?;
    let pattern = check["pattern"].as_str().ok_or("from needs a pattern")?;
    let pattern = Regex::new(&format!("(?m){pattern}"))?;
    let mut task_check = json!({"command": format!("( {command}\n) 2>&1")});
    if let Some(timeout) = support[task].get("timeout").filter(|t| !t.is_null()) {
        task_check["timeout"] = timeout.clone();
    }
    let (output, _) = crate::process::check(root, &task_check)?;
    pattern
        .captures_iter(&output)
        .filter_map(|m| m.get(1)?.as_str().parse::<f64>().ok())
        .last()
        .ok_or_else(|| {
            format!(
                "repo:{task} output has no match for /{}/ with a number in its capture group",
                check["pattern"].as_str().unwrap_or("")
            )
            .into()
        })
}

fn compare(root: &Path, name: &str, check: &Value, support: &Value) -> Result<Value> {
    let baseline = check["baseline"].as_str().ok_or("missing baseline path")?;
    let baseline: Value = serde_json::from_str(&fs::read_to_string(root.join(baseline))?)?;
    if check["from"].is_string() {
        let old = baseline["value"]
            .as_f64()
            .ok_or("baseline has no numeric value")?;
        let new = from_task(root, check, support)?;
        let direction = check["compare"].as_str().unwrap_or("nonincreasing");
        return ratchet(name, check, old, Some(new), direction, 0.0);
    }
    let (output, code) = crate::process::check(root, check)?;
    if code != 0 {
        return Err(format!("command exited {code}").into());
    }
    let current = serde_json::from_str::<Value>(output.trim()).unwrap_or(Value::Null);
    if let Some(old) = baseline.as_array().or_else(|| baseline["value"].as_array()) {
        let new = current
            .as_array()
            .or_else(|| current["value"].as_array())
            .ok_or("command must print a JSON list")?;
        let old: HashSet<_> = old.iter().collect();
        let added: Vec<_> = new
            .iter()
            .filter(|value| !old.contains(value))
            .map(Value::to_string)
            .collect();
        return Ok(with_sources(
            verdict(
                &format!("ratchet:{name}"),
                if added.is_empty() { "holds" } else { "fails" },
                format!("added entries: {}", added.join(", ")),
            ),
            check,
            &["command", "baseline"],
        ));
    }
    static NUMBER: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"-?\d+(?:\.\d+)?").unwrap());
    let old = baseline["value"]
        .as_f64()
        .ok_or("baseline has no numeric value")?;
    let new = current
        .as_f64()
        .or_else(|| current["value"].as_f64())
        .or_else(|| NUMBER.find_iter(&output).last()?.as_str().parse().ok())
        .filter(|number| number.is_finite())
        .ok_or("command printed no number")?;
    let direction = check["compare"].as_str().unwrap_or("nonincreasing");
    ratchet(name, check, old, Some(new), direction, 0.0)
}

fn leaves(value: &Value, path: &str, numbers: &mut Vec<(String, f64)>) {
    match value {
        Value::Number(number) => {
            if let Some(number) = number.as_f64() {
                numbers.push((
                    if path.is_empty() {
                        "value".to_owned()
                    } else {
                        path.to_owned()
                    },
                    number,
                ));
            }
        }
        Value::Array(values) => {
            for (index, value) in values.iter().enumerate() {
                leaves(value, &leaf_path(path, &index.to_string()), numbers);
            }
        }
        Value::Object(values) => {
            for (key, value) in values {
                leaves(value, &leaf_path(path, key), numbers);
            }
        }
        _ => {}
    }
}

fn leaf_path(path: &str, key: &str) -> String {
    if path.is_empty() {
        key.to_owned()
    } else {
        format!("{path}.{key}")
    }
}

fn held(root: &Path, name: &str, check: &Value, source: &str) -> Result<Vec<Value>> {
    let baseline: Value = serde_json::from_str(&fs::read_to_string(root.join(source))?)?;
    let mut baseline_numbers = Vec::new();
    leaves(&baseline, "", &mut baseline_numbers);
    if baseline_numbers.is_empty() {
        return Err(format!("{source} holds no numbers").into());
    }
    let reading = if check["command"].is_null() {
        None
    } else {
        let (text, code) = crate::process::check(root, check)?;
        if code != 0 {
            return Err(format!("command exited {code}").into());
        }
        let reading: Value = serde_json::from_str(text.trim())?;
        let mut all = Vec::new();
        leaves(&reading, "", &mut all);
        Some(all.into_iter().collect::<HashMap<_, _>>())
    };
    let mut results = Vec::new();
    for (path, old) in baseline_numbers {
        let label = format!("{name}/{path}");
        let direction = check["directions"][&path]
            .as_str()
            .or(check["compare"].as_str())
            .unwrap_or("nonincreasing");
        let slack = check["slack"].as_f64().unwrap_or_default();
        let new = reading
            .as_ref()
            .and_then(|numbers| numbers.get(&path))
            .copied();
        if reading.is_some() && new.is_none() {
            let mut reading =
                ratchet_error(&label, check, format!("today's reading has no {path}"));
            reading["sources"] = json!([]);
            results.push(reading);
        } else {
            let mut reading = ratchet(&label, check, old, new, direction, slack)?;
            reading["sources"] = json!([]);
            results.push(reading);
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_pin_whose_spec_is_not_there_fails_and_a_providers_is_unknown() {
        let root = std::env::temp_dir();
        let verdict = |provided| {
            super::check_pin(
                &root,
                &super::Scanner::new(),
                "pin:x",
                [("no-such-dir/none.test.ts", "adds")].into_iter(),
                provided,
                &mut Default::default(),
            )["verdict"]
                .clone()
        };
        assert_eq!(verdict(None), "fails");
        assert_eq!(verdict(Some(true)), "unknown");
    }

    use super::parse_pin;

    #[test]
    fn semicolons_split_only_when_another_file_and_proof_follow() {
        let pin = parse_pin(
            "a claim → a.test.ts › first; details.md are in the name; b.test.ts > suite > `second; ›`",
            None,
            "proof",
            1,
        )
        .unwrap();
        assert_eq!(pin.proofs.len(), 2);
        assert_eq!(pin.proofs[0].test, "first; details.md are in the name");
        assert_eq!(pin.proofs[1].test, "suite > second; ›");
    }
}
