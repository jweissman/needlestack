use crate::register::Item;
use crate::{Result, git, history, register::Facts, snapshot::strings};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::Path,
    time::SystemTime,
};

pub fn read(root: &Path, config: &Value, facts: &Facts, window: i64) -> Result<Value> {
    let now = DateTime::<Utc>::from(SystemTime::now());
    let since = now
        .checked_sub_signed(Duration::try_days(window).ok_or("invalid stats window")?)
        .ok_or("invalid stats window")?;
    let (timeline, head, recent_commits, dirty, count_since, branch, readings) =
        std::thread::scope(|scope| {
            let timeline = scope.spawn(|| {
                history::read(root, &config["register"], &facts.items, now)
                    .map_err(|error| error.to_string())
            });
            let head = scope.spawn(|| git(root, &["rev-parse", "--short", "HEAD"]).ok());
            let recent = scope.spawn(|| {
                git(root, &["log", "-n8", "--format=%h%x09%cI%x09%s"]).unwrap_or_default()
            });
            let dirty = scope.spawn(|| {
                git(root, &["--no-optional-locks", "status", "--porcelain"])
                    .unwrap_or_default()
                    .lines()
                    .count()
            });
            let count = scope.spawn(|| {
                git(
                    root,
                    &[
                        "rev-list",
                        "--count",
                        &format!("--since={}", history::iso(since)),
                        "HEAD",
                    ],
                )
                .ok()
                .and_then(|n| n.parse::<usize>().ok())
                .unwrap_or_default()
            });
            let branch = scope.spawn(|| git(root, &["branch", "--show-current"]).ok());
            let readings = scope.spawn(|| {
                crate::state::directory(root)
                    .ok()
                    .map(|dir| crate::readings::History::read(&dir))
                    .unwrap_or_default()
            });
            (
                timeline.join().unwrap(),
                head.join().unwrap(),
                recent.join().unwrap(),
                dirty.join().unwrap(),
                count.join().unwrap(),
                branch.join().unwrap(),
                readings.join().unwrap(),
            )
        });
    let timeline = timeline?;
    let sprint = crate::sprint::current(root, config, now.date_naive());
    let plan = crate::plan::summarize(
        &facts.items,
        sprint.as_ref().map(|(id, ids)| (id.as_str(), ids)),
    );
    let notes = notes(root, &config["register"]);
    let work: Vec<_> = facts
        .items
        .iter()
        .filter(|item| item.kind != "initiative")
        .collect();
    let open: Vec<_> = work
        .iter()
        .copied()
        .filter(|item| item.state != "closed")
        .collect();
    let active_initiatives: HashSet<_> = facts
        .items
        .iter()
        .filter(|item| item.kind == "initiative" && item.state == "active")
        .map(|item| item.id.as_str())
        .collect();
    let aged: Vec<_> = open
        .iter()
        .filter_map(|item| {
            let said =
                NaiveDate::parse_from_str(item.since.as_deref().unwrap_or_default(), "%Y-%m-%d")
                    .ok()
                    .map(|date| date.and_hms_opt(0, 0, 0).unwrap().and_utc());
            let first = timeline.ages.get(item.id.as_str()).map(|age| age.first);
            let started = said.into_iter().chain(first).min()?;
            Some((*item, age_days(started, now)))
        })
        .collect();
    let mut ages: Vec<_> = aged.iter().map(|(_, age)| *age).collect();
    ages.sort_unstable();
    let mut oldest = aged;
    oldest.sort_by_key(|(_, age)| std::cmp::Reverse(*age));
    let mut stale: Vec<_> = open
        .iter()
        .filter_map(|item| {
            let age = age_days(timeline.ages.get(item.id.as_str())?.changed, now);
            (age >= 14).then_some((*item, age))
        })
        .collect();
    stale.sort_by_key(|(_, age)| std::cmp::Reverse(*age));
    let in_window: Vec<_> = timeline
        .events
        .iter()
        .filter(|event| {
            event["kind"] != "initiative"
                && DateTime::parse_from_rfc3339(text(event, "at")).is_ok_and(|at| at >= since)
        })
        .collect();
    let recent_commits: Vec<_> = recent_commits.lines().filter_map(|line| {
        let mut fields = line.splitn(3,'\t');
        Some(json!({"sha":fields.next()?,"at":fields.next()?,"subject":fields.next().unwrap_or_default()}))
    }).collect();
    let gates = readings.gates(head.as_deref());
    let ratchets = readings.ratchets(root, &config["ratchet"]);
    let measures = readings.measures(&config["measure"]);
    let snapshot = if config["provider"].is_object() {
        readings.accepted(head.as_deref())
    } else {
        None
    };
    let project_name = root
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let mut result = json!({
        "generated_at":history::iso(now),"window_days":window,
        "project":{"name":project_name,"branch":branch,"head":head,"dirty":dirty,"commits_in_window":count_since},
        "register":{"sources":strings(&config["register"]["sources"]).collect::<Vec<_>>(),"total":work.len(),
            "by_state": count(&work,|item|nonempty(item.state.as_str(),"unset")),
            "by_kind": count(&work,|item|item.kind.as_str()),
            "open_by_priority":count(&open,|item|nonempty(item.pri.as_str(),"none")),
            "open_by_role":count(&open,|item| {
                if item.state=="active" || active_initiatives.contains(item.initiative.as_deref().unwrap_or_default())
                    || sprint.as_ref().is_some_and(|(_,ids)|ids.contains(item.id.as_str()))
                    || item.tags.iter().map(String::as_str).any(|tag|tag=="committed") { "commitment" }
                else if matches!(item.kind.as_str(),"friction"|"note") { "observation" }
                else { "candidate" }
            }),
            "faults":facts.faults},
        "flow":{"opened":in_window.iter().filter(|event|event["from"].is_null()).collect::<Vec<_>>(),
            "closed":in_window.iter().filter(|event|event["to"]=="closed").collect::<Vec<_>>(),
            "reopened":in_window.iter().filter(|event|event["from"]=="closed"&&event["to"]!="closed").collect::<Vec<_>>(),
            "median_open_age_days":ages.get(ages.len()/2),
            "oldest_open":oldest.iter().take(3).map(|(item,age)|json!({"id":item.id,"what":item.what,"age_days":age})).collect::<Vec<_>>(),
            "stale_open":stale.iter().take(5).map(|(item,age)|json!({"id":item.id,"what":item.what,"days_since_change":age})).collect::<Vec<_>>(),
            "unknown_age":open.len()-ages.len(),
            "unseen_sources":strings(&config["register"]["sources"]).filter(|source|source.starts_with("provider:")).collect::<Vec<_>>()},
        "open_series":timeline.series,
        "recent":{"commits":recent_commits,"register":timeline.events.iter().rev().filter(|event|event["kind"]!="initiative").take(8).collect::<Vec<_>>()},
        "initiatives":plan.initiatives,"blockers":plan.blockers,"decisions":plan.decisions,"next":plan.next,
        "notes":notes,"needle":null,"gates":gates,"ratchets":ratchets,"measures":measures
    });
    if let Some(snapshot) = snapshot {
        result["snapshot"] = snapshot;
    }
    Ok(result)
}

fn text<'a>(item: &'a Value, key: &str) -> &'a str {
    item[key].as_str().unwrap_or_default()
}

fn count<'a>(items: &[&'a Item], key: impl Fn(&'a Item) -> &'a str) -> BTreeMap<&'a str, usize> {
    let mut result = BTreeMap::new();
    for item in items {
        *result.entry(key(item)).or_insert(0) += 1;
    }
    result
}

fn nonempty<'a>(value: &'a str, fallback: &'a str) -> &'a str {
    if value.is_empty() { fallback } else { value }
}

fn age_days(from: DateTime<Utc>, to: DateTime<Utc>) -> i64 {
    (to - from).num_days().max(0)
}

fn notes(root: &Path, config: &Value) -> Value {
    use std::sync::LazyLock;
    static NOTE: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"^- (\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?) ([^:]+): (.*?)(?: → (\S+))?$")
            .unwrap()
    });
    let text = fs::read_to_string(root.join(config["intake"].as_str().unwrap_or("docs/notes.md")))
        .unwrap_or_default();
    let mut notes = text
        .lines()
        .filter_map(|line| NOTE.captures(line))
        .filter(|note| note.get(4).is_none());
    let first = notes.next();
    json!({"untriaged":usize::from(first.is_some())+notes.count(),"oldest":first.as_ref().map(|note|&note[1])})
}
