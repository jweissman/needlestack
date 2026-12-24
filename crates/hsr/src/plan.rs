// What `hs register show` says about where an item lands in the plan and the punchlist (apps/haystack/src/effective.ts,
// plan.ts, punchlist.ts): the same order, so the same "next best, 3 of 9" and "punchlist #2". Without
// a running sprint's lift, as explain.ts reads them (`plan(items)`).

use crate::register::Item;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

pub struct Effective {
    /// "held" when held by its own state or by its initiative.
    pub state: String,
    /// Unfinished prerequisites, in order: own needs, then the initiative's.
    pub blockers: Vec<String>,
}

/// Whether each item is held, by its own state or by its initiative's, in the order of `items`.
pub fn held(items: &[Item]) -> Vec<bool> {
    let parents: HashSet<&str> = items.iter().filter(|i| i.state == "held").map(|i| i.id.as_str()).collect();
    let inherited = |i: &Item| i.state != "closed" && i.kind != "initiative" && i.initiative.as_deref().is_some_and(|p| parents.contains(p));
    items.iter().map(|i| i.state == "held" || inherited(i)).collect()
}

/// The items as a listing reads them (NS-867, effective.ts asReported): one its initiative holds is `held`, and its row's own
/// word for the state is left out.
pub fn as_reported(items: &[Item]) -> Vec<Item> {
    let mut out = items.to_vec();
    for (item, held) in out.iter_mut().zip(held(items)) {
        if held && item.state != "held" {
            item.state = "held".to_owned();
            item.said = None;
        }
    }
    out
}

pub fn effective(items: &[Item]) -> HashMap<&str, Effective> {
    let mut by_id: HashMap<&str, &Item> = HashMap::new();
    for item in items {
        by_id.insert(&item.id, item);
    }
    let unfinished = |id: &str| by_id.get(id).is_none_or(|i| i.state != "closed");
    let mut out = HashMap::new();
    for (i, held) in items.iter().zip(held(items)) {
        let parent = i.initiative.as_deref().and_then(|p| by_id.get(p));
        let mut blockers: Vec<String> = i.needs.iter().filter(|id| unfinished(id)).cloned().collect();
        for id in parent.iter().flat_map(|p| p.needs.iter()) {
            if unfinished(id) && !blockers.contains(id) {
                blockers.push(id.clone());
            }
        }
        out.insert(
            i.id.as_str(),
            Effective { state: if held { "held".to_owned() } else { i.state.clone() }, blockers },
        );
    }
    out
}

/// `a.localeCompare(b, undefined, { numeric: true })` for register ids: letters and punctuation as written (case last), digit runs by value.
pub fn id_cmp(a: &str, b: &str) -> Ordering {
    fn chunks(s: &str) -> Vec<(bool, String)> {
        let mut out: Vec<(bool, String)> = Vec::new();
        for c in s.chars() {
            let digit = c.is_ascii_digit();
            match out.last_mut() {
                Some((d, text)) if *d == digit => text.push(c),
                _ => out.push((digit, c.to_string())),
            }
        }
        out
    }
    let (x, y) = (chunks(a), chunks(b));
    for (p, q) in x.iter().zip(&y) {
        let order = match (p.0, q.0) {
            (true, true) => {
                let (m, n) = (p.1.trim_start_matches('0'), q.1.trim_start_matches('0'));
                m.len().cmp(&n.len()).then_with(|| m.cmp(n))
            }
            (false, false) => p.1.to_lowercase().cmp(&q.1.to_lowercase()),
            (true, false) => Ordering::Greater,
            (false, true) => Ordering::Less,
        };
        if order != Ordering::Equal {
            return order;
        }
    }
    x.len().cmp(&y.len()).then_with(|| {
        // Tertiary: lowercase before uppercase.
        b.cmp(a)
    })
}

fn pri_weight(pri: &str) -> f64 {
    match pri.to_uppercase().as_str() {
        "P0" => 100.0,
        "P1" => 60.0,
        "P2" => 30.0,
        "P3" => 10.0,
        _ => 20.0,
    }
}

pub struct Plan {
    /// The ids offered next, best first.
    pub next: Vec<String>,
    /// Each blocked task and what it waits on.
    pub blocked: Vec<(String, Vec<String>)>,
    pub held: HashSet<String>,
}

pub fn plan(items: &[Item]) -> Plan {
    let by_id: HashMap<&str, &Item> = items.iter().map(|i| (i.id.as_str(), i)).collect();
    let tasks: Vec<&Item> = items.iter().filter(|i| i.kind != "initiative").collect();
    let eff = effective(items);
    let unmet = |i: &Item| eff[i.id.as_str()].blockers.clone();
    // Who waits on whom, among open tasks.
    let mut dependents: HashMap<String, Vec<String>> = HashMap::new();
    for t in &tasks {
        if t.state == "closed" {
            continue;
        }
        for n in unmet(t) {
            let list = dependents.entry(n).or_default();
            if !list.contains(&t.id) {
                list.push(t.id.clone());
            }
        }
    }
    let unblocks = |id: &str| -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut stack: Vec<(Vec<String>, usize)> = vec![(dependents.get(id).cloned().unwrap_or_default(), 0)];
        while let Some((list, at)) = stack.last_mut() {
            if *at >= list.len() {
                stack.pop();
                continue;
            }
            let n = list[*at].clone();
            *at += 1;
            if seen.insert(n.clone()) {
                out.push(n.clone());
                if let Some(more) = dependents.get(&n) {
                    stack.push((more.clone(), 0));
                }
            }
        }
        out
    };
    let mut next: Vec<(f64, &Item)> = Vec::new();
    let mut blocked = Vec::new();
    let mut held = HashSet::new();
    for t in &tasks {
        if t.state == "closed" {
            continue;
        }
        let parent = t.initiative.as_deref().and_then(|p| by_id.get(p));
        if parent.is_some_and(|p| p.state == "closed") {
            continue;
        }
        if eff[t.id.as_str()].state == "held" {
            held.insert(t.id.clone());
            continue;
        }
        let waiting = unmet(t);
        if !waiting.is_empty() {
            blocked.push((t.id.clone(), waiting));
            continue;
        }
        let mut score = pri_weight(&t.pri);
        if let Some(p) = parent {
            score += pri_weight(&p.pri) / 2.0;
            if p.state == "active" {
                score += 15.0;
            }
        }
        let opens = unblocks(&t.id);
        score += opens.len() as f64 * 8.0;
        if t.kind == "friction" || t.kind == "defect" {
            score += 5.0;
        }
        if t.state == "active" {
            score += 10.0;
        }
        if t.owner.as_deref() == Some("human") && opens.iter().any(|o| by_id.get(o.as_str()).is_some_and(|i| i.owner.as_deref() == Some("agent"))) {
            score += 10.0;
        }
        next.push((score, t));
    }
    next.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(Ordering::Equal).then_with(|| id_cmp(&a.1.id, &b.1.id)));
    Plan { next: next.into_iter().map(|(_, i)| i.id.clone()).collect(), blocked, held }
}

/// A number the way JavaScript's Number() reads the words a register column holds; None when it is NaN or a form hsr will not guess.
fn number(text: &str) -> Result<Option<f64>, ()> {
    let t = text.trim();
    if t.is_empty() {
        return Ok(Some(0.0));
    }
    if t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'+')) {
        return Ok(t.parse::<f64>().ok());
    }
    if t.bytes().any(|b| b.is_ascii_digit()) {
        return Err(());
    }
    Ok(None)
}

fn severity(i: &Item) -> Result<f64, ()> {
    if let Some(s) = i.severity.as_deref().filter(|s| !s.is_empty()) {
        let known = match s.to_uppercase().as_str() {
            "S0" | "CRITICAL" | "BLOCKER" => Some(4.0),
            "S1" | "MAJOR" | "HIGH" => Some(3.0),
            "S2" | "MINOR" | "MEDIUM" => Some(2.0),
            "S3" | "TRIVIAL" | "LOW" => Some(1.0),
            _ => None,
        };
        let v = match known {
            Some(v) => Some(v),
            None => number(s)?,
        };
        if let Some(v) = v.filter(|v| v.is_finite() && *v > 0.0) {
            return Ok(v);
        }
    }
    Ok(match i.pri.to_uppercase().as_str() {
        "P0" => 4.0,
        "P1" => 3.0,
        "P2" => 2.0,
        "P3" => 1.0,
        _ => 1.5,
    })
}

/// `+x.toFixed(2)`; Err at an exact tie, where JavaScript and Rust round differently.
fn round2(x: f64) -> Result<f64, ()> {
    let y = x * 100.0;
    if (y - y.floor() - 0.5).abs() < 1e-9 {
        return Err(());
    }
    Ok(y.round() / 100.0)
}

/// The item's place on the punchlist (1-based), when it is ranked; Err when a value is one hsr does not read as JavaScript does.
pub fn punch_rank(items: &[Item], kinds: &[String], id: &str) -> Result<Option<usize>, ()> {
    let eff = effective(items);
    let open = |i: &Item| i.state != "closed" && eff[i.id.as_str()].state != "held";
    let defects: Vec<&Item> = items.iter().filter(|i| kinds.contains(&i.kind) && open(i)).collect();
    let mut dependents: HashMap<&str, Vec<&str>> = HashMap::new();
    for i in items {
        if open(i) && i.kind != "initiative" {
            for b in &eff[i.id.as_str()].blockers {
                dependents.entry(b.as_str()).or_default().push(i.id.as_str());
            }
        }
    }
    let blocks = |id: &str| -> usize {
        let mut seen: HashSet<&str> = HashSet::new();
        let mut stack = vec![id];
        while let Some(x) = stack.pop() {
            for d in dependents.get(x).into_iter().flatten() {
                if seen.insert(d) {
                    stack.push(d);
                }
            }
        }
        seen.len()
    };
    let mut scored: Vec<(f64, bool, &Item)> = Vec::new();
    for i in &defects {
        let sev = severity(i)?;
        let explicit = match i.impact.as_deref().filter(|s| !s.is_empty()) {
            None => None,
            Some(text) => match text.to_uppercase().as_str() {
                "HIGH" => Some(3.0),
                "MEDIUM" | "MED" => Some(2.0),
                "LOW" => Some(1.0),
                _ => number(text)?,
            },
        };
        let impact = match explicit.filter(|v| v.is_finite() && *v > 0.0) {
            Some(v) => v,
            None => {
                let mut impact = 1.0 + blocks(&i.id) as f64 * 0.5;
                if let Some(c) = i.capability.as_deref() {
                    impact += defects.iter().filter(|d| !std::ptr::eq(**d, *i) && d.capability.as_deref() == Some(c)).count() as f64 * 0.5;
                }
                impact
            }
        };
        round2(impact)?;
        scored.push((round2(sev * impact)?, i.pri.eq_ignore_ascii_case("P0"), i));
    }
    scored.sort_by(|a, b| {
        (!a.1)
            .cmp(&!b.1)
            .then_with(|| b.0.partial_cmp(&a.0).unwrap_or(Ordering::Equal))
            .then_with(|| id_cmp(&a.2.id, &b.2.id))
    });
    Ok(scored.iter().position(|(_, _, i)| i.id == id).map(|k| k + 1))
}

#[cfg(test)]
mod tests {
    use super::id_cmp;
    use std::cmp::Ordering::{Greater, Less};

    #[test]
    fn ids_order_by_their_numbers() {
        assert_eq!(id_cmp("NS-9", "NS-10"), Less);
        assert_eq!(id_cmp("NS-613", "NS-61"), Greater);
        assert_eq!(id_cmp("I-1", "NS-1"), Less);
    }
}
