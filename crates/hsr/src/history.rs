use crate::register::Item;
use crate::{Result, paths, register, snapshot::strings};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Command, Stdio},
    thread,
};

struct Commit {
    sha: String,
    at: String,
    subject: String,
    touched: Vec<usize>,
}

pub struct Timeline {
    pub events: Vec<Value>,
    pub series: Vec<Value>,
    pub ages: HashMap<String, Age>,
}

pub struct Age {
    pub first: DateTime<Utc>,
    pub changed: DateTime<Utc>,
}

pub fn read(root: &Path, config: &Value, working: &[Item], now: DateTime<Utc>) -> Result<Timeline> {
    let mut sources = Vec::new();
    for source in strings(&config["sources"]).filter(|source| !source.starts_with("provider:")) {
        if source.contains(['*', '?', '[', '{']) {
            sources.extend(
                paths::expand(root, source)?
                    .into_iter()
                    .filter(|name| root.join(name).is_file()),
            );
        } else {
            sources.push(source.to_owned());
        }
    }
    let mut timeline = Timeline {
        events: Vec::new(),
        series: Vec::new(),
        ages: HashMap::new(),
    };
    if sources.is_empty() || crate::git(root, &["rev-parse", "--verify", "HEAD"]).is_err() {
        return Ok(timeline);
    }
    let commits = commits(root, &sources)?;
    let mut states = HashMap::new();
    let mut files: Vec<Vec<register::HistoryItem>> = vec![Vec::new(); sources.len()];
    let parser = register::HistoryReader::new(config);
    if !commits.is_empty() {
        let requests = commits
            .iter()
            .flat_map(|commit| {
                commit
                    .touched
                    .iter()
                    .map(|&index| format!("{}:{}", commit.sha, sources[index]))
            })
            .collect();
        batch(root, requests, |read| {
            for commit in commits {
                for index in commit.touched {
                    read(&mut |text| {
                        files[index] = parser.rows(text);
                        Ok(())
                    })?;
                }
                let items = files.iter().flatten().map(|item| {
                    (
                        item.id.as_str(),
                        item.what.as_str(),
                        item.kind.as_str(),
                        item.state.as_str(),
                    )
                });
                let short = commit.sha.get(..7).unwrap_or(&commit.sha);
                timeline.apply(items, short, &commit.at, &commit.subject, &mut states)?;
            }
            Ok(())
        })?;
    }
    let working = working
        .iter()
        .filter(|item| !item.source.as_str().starts_with("provider:"))
        .map(|item| {
            (
                item.id.as_str(),
                item.what.as_str(),
                item.kind.as_str(),
                item.state.as_str(),
            )
        })
        .collect::<Vec<_>>();
    let pinned = files
        .iter()
        .flatten()
        .map(|item| (item.id.as_str(), item.state.as_str()));
    if timeline.series.is_empty()
        || !pinned.eq(working.iter().map(|&(id, _, _, state)| (id, state)))
    {
        timeline.apply(
            working.into_iter(),
            "working",
            &iso(now),
            "uncommitted changes",
            &mut states,
        )?;
    }
    Ok(timeline)
}

fn commits(root: &Path, sources: &[String]) -> Result<Vec<Commit>> {
    let output = crate::git(
        root,
        &[
            "log",
            "-n200",
            "--format=%x1e%H%x09%cI%x09%s",
            "--name-only",
            "--",
        ]
        .into_iter()
        .chain(sources.iter().map(String::as_str))
        .collect::<Vec<_>>(),
    )?;
    let mut commits = Vec::new();
    for block in output
        .split('\x1e')
        .filter(|block| !block.trim().is_empty())
    {
        let mut lines = block.lines();
        let mut header = lines.next().unwrap().splitn(3, '\t');
        let sha = header.next().ok_or("git log is missing a commit hash")?;
        let at = header.next().ok_or("git log is missing a timestamp")?;
        let subject = header.next().unwrap_or_default();
        let paths: std::collections::HashSet<_> = lines.filter(|line| !line.is_empty()).collect();
        let touched = sources
            .iter()
            .enumerate()
            .filter(|(_, source)| paths.contains(source.as_str()))
            .map(|(index, _)| index)
            .collect();
        commits.push(Commit {
            sha: sha.to_owned(),
            at: at.to_owned(),
            subject: subject.to_owned(),
            touched,
        });
    }
    commits.reverse();
    if let Some(first) = commits.first_mut() {
        first.touched = (0..sources.len()).collect();
    }
    Ok(commits)
}

type BlobReader<'a> = dyn FnMut(&mut dyn FnMut(&str) -> Result<()>) -> Result<()> + 'a;

fn batch(
    root: &Path,
    requests: Vec<String>,
    consume: impl FnOnce(&mut BlobReader<'_>) -> Result<()>,
) -> Result<()> {
    let mut child = Command::new("git")
        .args(["cat-file", "--batch", "-Z"])
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    let writer = thread::spawn(move || -> std::io::Result<()> {
        for request in requests {
            stdin.write_all(request.as_bytes())?;
            stdin.write_all(&[0])?;
        }
        Ok(())
    });
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut header = Vec::new();
    let mut blob = Vec::new();
    let result = consume(&mut |receive| {
        header.clear();
        if stdout.read_until(0, &mut header)? == 0 {
            return Err("missing git cat-file response".into());
        }
        let header = std::str::from_utf8(&header[..header.len() - 1])?;
        if header.ends_with(" missing") {
            return receive("");
        }
        let (_, size) = header
            .rsplit_once(" blob ")
            .ok_or("expected a register blob")?;
        blob.resize(size.parse()?, 0);
        stdout.read_exact(&mut blob)?;
        let mut separator = [0];
        stdout.read_exact(&mut separator)?;
        if separator != [0] {
            return Err("invalid git cat-file separator".into());
        }
        receive(&String::from_utf8_lossy(&blob))
    });
    if result.is_err() {
        let _ = child.kill();
    }
    drop(stdout);
    let status = child.wait()?;
    result?;
    writer.join().map_err(|_| "git cat-file writer failed")??;
    if !status.success() {
        return Err(format!("git cat-file exited with {status}").into());
    }
    Ok(())
}

impl Timeline {
    fn apply<'a>(
        &mut self,
        items: impl Iterator<Item = (&'a str, &'a str, &'a str, &'a str)>,
        sha: &str,
        at: &str,
        subject: &str,
        states: &mut HashMap<String, (String, usize)>,
    ) -> Result<()> {
        let time = DateTime::parse_from_rfc3339(at)?.with_timezone(&Utc);
        let version = self.series.len() + 1;
        let mut open = 0;
        for (id, what, kind, state) in items {
            open += usize::from(kind != "initiative" && state != "closed");
            if let Some((previous, seen)) = states.get_mut(id) {
                let carried = *seen + 1 == version;
                *seen = version;
                if carried && previous == state {
                    continue;
                }
                let from = carried.then_some(previous.as_str());
                self.events.push(json!({"at":at,"sha":sha,"subject":subject,"id":id,"what":what,"kind":kind,"from":from,"to":state}));
                previous.clear();
                previous.push_str(state);
                self.ages.get_mut(id).unwrap().changed = time;
            } else {
                self.events.push(json!({"at":at,"sha":sha,"subject":subject,"id":id,"what":what,"kind":kind,"from":null,"to":state}));
                states.insert(id.to_owned(), (state.to_owned(), version));
                self.ages.insert(
                    id.to_owned(),
                    Age {
                        first: time,
                        changed: time,
                    },
                );
            }
        }
        self.series.push(json!({"at":at,"value":open}));
        Ok(())
    }
}

pub fn iso(now: DateTime<Utc>) -> String {
    now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
