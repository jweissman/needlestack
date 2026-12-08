use crate::register::Item;
use serde_json::{Value, json};
use std::{
    cmp::{Ordering, Reverse},
    collections::{HashMap, HashSet},
};

pub struct Summary {
    pub initiatives: Vec<Value>,
    pub blockers: Vec<Value>,
    pub decisions: Value,
    pub next: Vec<Value>,
}

struct Candidate<'a> {
    item: &'a Item,
    score: usize,
    reasons: Vec<String>,
    unblocks: Vec<&'a str>,
    who: &'static str,
}

fn weight(pri: &str) -> usize {
    match pri.to_ascii_uppercase().as_str() {
        "P0" => 100,
        "P1" => 60,
        "P2" => 30,
        "P3" => 10,
        _ => 20,
    }
}

fn natural(mut left: &str, mut right: &str) -> Ordering {
    loop {
        let (Some(a), Some(b)) = (left.chars().next(), right.chars().next()) else {
            return left.len().cmp(&right.len());
        };
        if a.is_ascii_digit() && b.is_ascii_digit() {
            let a_len = left.bytes().take_while(u8::is_ascii_digit).count();
            let b_len = right.bytes().take_while(u8::is_ascii_digit).count();
            let a = left[..a_len].trim_start_matches('0');
            let b = right[..b_len].trim_start_matches('0');
            let cmp = a.len().cmp(&b.len()).then_with(|| a.cmp(b));
            if cmp != Ordering::Equal {
                return cmp;
            }
            left = &left[a_len..];
            right = &right[b_len..];
        } else {
            let cmp = a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase());
            if cmp != Ordering::Equal {
                return cmp;
            }
            left = &left[a.len_utf8()..];
            right = &right[b.len_utf8()..];
        }
    }
}

pub fn summarize(items: &[Item], sprint: Option<(&str, &HashSet<String>)>) -> Summary {
    let by_id: HashMap<_, _> = items.iter().map(|item| (item.id.as_str(), item)).collect();
    let tasks: Vec<_> = items
        .iter()
        .filter(|item| item.kind != "initiative")
        .collect();
    let closed = |id: &str| by_id.get(id).is_some_and(|item| item.state == "closed");
    let mut dependents = HashMap::<&str, Vec<&str>>::new();
    let mut members = HashMap::<&str, Vec<&Item>>::new();
    for item in &tasks {
        if let Some(parent) = item.initiative.as_deref() {
            members.entry(parent).or_default().push(item);
        }
        if item.state != "closed" {
            for need in item.needs.iter().map(String::as_str) {
                dependents.entry(need).or_default().push(item.id.as_str());
            }
        }
    }
    let mut ready = Vec::new();
    let mut blocked = Vec::new();
    let mut counts = HashMap::<&str, usize>::new();
    let mut blocker_order = Vec::new();
    for item in tasks {
        let id = item.id.as_str();
        let parent = item
            .initiative
            .as_deref()
            .and_then(|id| by_id.get(id).copied());
        if matches!(item.state.as_str(), "closed" | "held")
            || parent.is_some_and(|p| matches!(p.state.as_str(), "closed" | "held"))
        {
            continue;
        }
        let mut seen = HashSet::new();
        let waiting: Vec<_> = item
            .needs
            .iter()
            .map(String::as_str)
            .chain(
                parent
                    .into_iter()
                    .flat_map(|parent| parent.needs.iter().map(String::as_str)),
            )
            .filter(|need| !closed(need) && seen.insert(*need))
            .collect();
        if !waiting.is_empty() {
            for &id in &waiting {
                let count = counts.entry(id).or_default();
                if *count == 0 {
                    blocker_order.push(id);
                }
                *count += 1;
            }
            blocked.push((item, waiting));
            continue;
        }
        let pri = item.pri.as_str();
        let mut reasons = vec![if pri.is_empty() { "no priority" } else { pri }.to_owned()];
        let mut score = weight(pri);
        if let Some(parent) = parent {
            let parent_pri = parent.pri.as_str();
            let active = parent.state == "active";
            score += weight(parent_pri) / 2 + if active { 15 } else { 0 };
            reasons.push(format!(
                "{} {parent_pri}{}",
                parent.id.as_str(),
                if active { ", active" } else { "" }
            ));
        }
        let mut unblocks = Vec::new();
        if let Some(first) = dependents.get(id) {
            let mut seen = HashSet::new();
            let mut pending: Vec<_> = first.iter().rev().copied().collect();
            while let Some(dependent) = pending.pop() {
                if seen.insert(dependent) {
                    unblocks.push(dependent);
                    pending.extend(
                        dependents
                            .get(dependent)
                            .into_iter()
                            .flatten()
                            .rev()
                            .copied(),
                    );
                }
            }
        }
        if !unblocks.is_empty() {
            score += unblocks.len() * 8;
            reasons.push(format!(
                "unblocks {}: {}{}",
                unblocks.len(),
                unblocks[..unblocks.len().min(4)].join(" "),
                if unblocks.len() > 4 { " …" } else { "" }
            ));
        }
        if matches!(item.kind.as_str(), "defect" | "friction") {
            score += 5;
            reasons.push(item.kind.as_str().to_owned());
        }
        if item.state == "active" {
            score += 10;
            reasons.push("already active".to_owned());
        }
        if item.owner.as_deref().unwrap_or_default() == "human"
            && unblocks.iter().any(|id| {
                by_id
                    .get(id)
                    .is_some_and(|item| item.owner.as_deref().unwrap_or_default() == "agent")
            })
        {
            score += 10;
            reasons.push("decision unblocks agent work".to_owned());
        }
        if let Some((sprint, ids)) = sprint
            && ids.contains(id)
        {
            score += 15;
            reasons.push(format!("in sprint {sprint}"));
        }
        ready.push(Candidate {
            item,
            score,
            reasons,
            unblocks,
            who: if item.owner.as_deref().unwrap_or_default() == "agent" {
                "agent"
            } else {
                "human"
            },
        });
    }
    ready.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| natural(a.item.id.as_str(), b.item.id.as_str()))
    });
    let mut initiatives: Vec<_> = items
        .iter()
        .filter(|item| item.kind == "initiative")
        .collect();
    initiatives.sort_by(|a, b| {
        weight(b.pri.as_str())
            .cmp(&weight(a.pri.as_str()))
            .then_with(|| natural(a.id.as_str(), b.id.as_str()))
    });
    let mut ready_by_parent = HashMap::<&str, Vec<&str>>::new();
    let mut blocked_by_parent = HashMap::<&str, Vec<Value>>::new();
    for c in &ready {
        if let Some(parent) = c.item.initiative.as_deref() {
            ready_by_parent
                .entry(parent)
                .or_default()
                .push(c.item.id.as_str());
        }
    }
    for (item, waiting) in &blocked {
        if let Some(parent) = item.initiative.as_deref() {
            blocked_by_parent
                .entry(parent)
                .or_default()
                .push(json!({"id":item.id,"on":waiting}));
        }
    }
    let initiatives = initiatives.into_iter().map(|item| {
        let id = item.id.as_str();
        let members = members.remove(id).unwrap_or_default();
        json!({"id":id,"what":item.what,"state":item.state,"pri":item.pri,
            "closed":members.iter().filter(|member|member.state=="closed").count(),"total":members.len(),
            "inProgress":[],"ready":ready_by_parent.remove(id).unwrap_or_default(),
            "blocked":blocked_by_parent.remove(id).unwrap_or_default(),"waitingOn":item.needs.iter().map(String::as_str).filter(|id|!closed(id)).collect::<Vec<_>>()})
    }).collect();
    let mut seen = HashSet::new();
    let activity = ready
        .iter()
        .map(|c| (c.item.id.as_str(), c.unblocks.len()))
        .chain(blocker_order.into_iter().map(|id| (id, counts[id])));
    let mut blockers: Vec<_> = activity
        .filter(|(id, _)| seen.insert(*id))
        .filter_map(|(id, n)| {
            let item = by_id.get(id)?;
            (n > 0 && item.state != "closed").then(|| {
                json!({"id":id,"what":item.what,"owner":item.owner.as_deref().unwrap_or("—"),
            "pri":item.pri,"blocks":n,"state":item.state})
            })
        })
        .collect();
    blockers.sort_by_key(|item| Reverse(item["blocks"].as_u64().unwrap_or_default()));
    blockers.truncate(6);
    let decisions: Vec<_> = ready
        .iter()
        .filter(|c| {
            c.who == "human"
                && c.reasons
                    .iter()
                    .any(|why| why == "decision unblocks agent work")
        })
        .collect();
    let decisions = json!({"waiting":decisions.len(),"unblock":decisions.iter().flat_map(|c| c.unblocks.iter()).collect::<HashSet<_>>().len(),
        "ids":decisions.iter().map(|c|&c.item.id).collect::<Vec<_>>()});
    let next = ready
        .iter()
        .take(5)
        .map(|c| {
            let mut row =
                json!({"id":c.item.id,"what":c.item.what,"for":c.who,"reasons":c.reasons});
            if let Some(owner) = c.item.owner.as_ref() {
                row["owner"] = json!(owner);
            }
            row
        })
        .collect();
    Summary {
        initiatives,
        blockers,
        decisions,
        next,
    }
}
