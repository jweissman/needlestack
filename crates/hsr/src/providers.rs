use crate::{Result, checks::verdict};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, path::Path};

pub type Manifests = Map<String, Value>;

pub fn declared(config: &Value) -> impl Iterator<Item = (&String, &Value)> {
    config["provider"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, provider)| !(provider["command"].is_null() && provider["patch"].is_string()))
}

pub fn load(root: &Path, config: &Value, revision: &str) -> (Manifests, Vec<Value>) {
    let mut manifests = Manifests::new();
    let mut verdicts = Vec::new();
    for (name, provider) in declared(config) {
        let label = format!("provider:{name}");
        match crate::process::provider(root, provider) {
            Ok(output) => match manifest(root, provider, revision, &output) {
                Ok(value) => {
                    manifests.insert(name.clone(), value);
                    verdicts.push(verdict(&label, "holds", String::new()));
                }
                Err(error) => verdicts.push(verdict(&label, "fails", format!("{label}: {error}"))),
            },
            Err(error) => verdicts.push(verdict(&label, "unknown", format!("{label}: {error}"))),
        }
    }
    (manifests, verdicts)
}

pub(crate) fn manifest(root: &Path, config: &Value, revision: &str, output: &str) -> Result<Value> {
    checked(root, config, revision, serde_json::from_str(output)?)
}

/// The same of a manifest already read: 3 MB written out and read again was a third of an answer (NS-1071).
pub(crate) fn checked(root: &Path, config: &Value, revision: &str, value: Value) -> Result<Value> {
    if value["schema"] != 1 {
        return Err("manifest schema must be 1".into());
    }
    let head = value["revision"].as_str().unwrap_or_default();
    if head.len() < 7 || head.len() > revision.len() || !revision.starts_with(head) {
        return Err(format!("manifest is for revision {head}, expected {revision}").into());
    }
    let census = if let Some(path) = config["census"].as_str() {
        let census: Value = serde_json::from_str(&fs::read_to_string(root.join(path))?)?;
        if !census.is_object() {
            return Err(format!("{path}: census must be an object").into());
        }
        census
    } else {
        Value::Null
    };
    if !value.is_object()
        || !["items", "pins", "capabilities", "ratchets"]
            .iter()
            .any(|key| value[key].is_array())
    {
        return Err("manifest has no pins, items, capabilities or ratchets list".into());
    }
    if value
        .get("summary")
        .is_some_and(|summary| !summary.is_object())
    {
        return Err("summary must be an object".into());
    }
    for (key, digest_key) in [
        ("items", "item_set"),
        ("pins", "pin_set"),
        ("capabilities", "capability_set"),
    ] {
        let list = match value.get(key) {
            Some(list) => list
                .as_array()
                .ok_or_else(|| format!("{key} must be a list"))?
                .as_slice(),
            None => &[],
        };
        let mut ids = BTreeSet::new();
        for entry in list {
            let id = entry["id"]
                .as_str()
                .filter(|id| !id.trim().is_empty())
                .ok_or_else(|| format!("{key}: missing id"))?;
            if !ids.insert(id) {
                return Err(format!("{key}: duplicate id {id}").into());
            }
            match key {
                "items" if !entry["what"].is_string() || !entry["state"].is_string() => {
                    return Err(format!("item {id}: expected what and state").into());
                }
                "pins"
                    if !entry["capability"].is_string()
                        || !entry["claim"].is_string()
                        || !entry["holds"].is_boolean()
                        || !entry["proofs"].as_array().is_some_and(|proofs| {
                            !proofs.is_empty()
                                && proofs.iter().all(|proof| {
                                    proof["file"].is_string() && proof["test"].is_string()
                                })
                        }) =>
                {
                    return Err(
                        format!("pin {id}: invalid capability, claim, holds or proofs").into(),
                    );
                }
                _ => {}
            }
            for field in [
                "kind",
                "pri",
                "capability",
                "date",
                "file",
                "section",
                "owner",
                "title",
                "description",
            ] {
                if entry.get(field).is_some_and(|field| !field.is_string()) {
                    return Err(format!("{key}: {id}: invalid {field}").into());
                }
            }
            for field in ["needs", "path"] {
                if entry.get(field).is_some_and(|field| {
                    !field
                        .as_array()
                        .is_some_and(|parts| parts.iter().all(Value::is_string))
                }) {
                    return Err(format!("{key}: {id}: invalid {field}").into());
                }
            }
        }
        if value["summary"]
            .get(key)
            .is_some_and(|count| count.as_u64() != Some(list.len() as u64))
        {
            return Err(format!("summary count for {key} does not match the manifest").into());
        }
        if let Some(expected) = value["summary"].get(digest_key) {
            let joined = ids.iter().copied().collect::<Vec<_>>().join("\n");
            let mut digest = String::from("sha256:");
            use std::fmt::Write;
            for byte in Sha256::digest(joined.as_bytes()) {
                write!(digest, "{byte:02x}").unwrap();
            }
            if expected.as_str() != Some(&digest) {
                return Err(format!("summary digest for {key} does not match the manifest").into());
            }
        }
        if let Some(held) = census.get(key) {
            let held = held
                .as_array()
                .ok_or_else(|| format!("census {key} must be a list"))?;
            let mut missing = Vec::new();
            for id in held {
                let id = id
                    .as_str()
                    .ok_or_else(|| format!("invalid id in census {key}"))?;
                if !ids.contains(id) {
                    missing.push(id);
                }
            }
            if !missing.is_empty() {
                return Err(format!("census {key} missing {}", missing.join(", ")).into());
            }
        }
    }
    Ok(value)
}
