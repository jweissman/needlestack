use crate::Result;
use chrono::{DateTime, Duration, Utc};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::{collections::BTreeMap, fs, io, path::Path, sync::LazyLock};

pub fn notes_path(config: &Value) -> &str {
    config["register"]["intake"]
        .as_str()
        .unwrap_or("docs/notes.md")
}

#[derive(Serialize)]
pub struct Note<'a> {
    line: usize,
    at: &'a str,
    author: &'a str,
    text: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub triaged: Option<&'a str>,
}

pub fn notes(text: &str) -> impl Iterator<Item = Note<'_>> {
    static LINE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^- (\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?) ([^:]+): (.*?)(?: → ([A-Za-z][A-Za-z0-9_-]*-\d+|none(?::\S*)?))?$").unwrap()
    });
    text.lines().enumerate().filter_map(|(index, line)| {
        let note = LINE.captures(line)?;
        Some(Note {
            line: index + 1,
            at: note.get(1)?.as_str(),
            author: note.get(2)?.as_str().trim(),
            text: note.get(3)?.as_str().trim(),
            triaged: note.get(4).map(|value| value.as_str()),
        })
    })
}

pub fn read_optional(path: &Path) -> Result<String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(error.into()),
    }
}

pub fn nominations(path: &Path, now: DateTime<Utc>) -> Result<Value> {
    #[derive(serde::Deserialize)]
    struct Entry {
        id: String,
        by: String,
        why: Option<String>,
        at: String,
    }

    #[derive(Serialize)]
    struct Nomination {
        by: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        why: Option<String>,
        at: String,
    }

    let text = read_optional(path)?;
    let since = now - Duration::days(7);
    let mut nominations = BTreeMap::<String, Vec<Nomination>>::new();
    for line in text.trim().lines().rev().filter(|line| !line.is_empty()) {
        let entry: Entry = serde_json::from_str(line)?;
        if DateTime::parse_from_rfc3339(&entry.at).is_ok_and(|at| at >= since) {
            let group = nominations.entry(entry.id).or_default();
            if !group.iter().any(|prior| prior.by == entry.by) {
                group.push(Nomination {
                    by: entry.by,
                    why: entry.why.filter(|why| !why.is_empty()),
                    at: entry.at,
                });
            }
        }
    }
    Ok(serde_json::json!({"nominations":nominations}))
}
