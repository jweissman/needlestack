use crate::{checks::Pin, providers::Manifests, register::Item};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashSet, fs, path::Path};

pub struct Atlas {
    pub source: Option<String>,
    pub nodes: Vec<Node>,
    pub faults: Vec<String>,
}

pub struct Node {
    label: String,
    pub path: String,
    pub title: String,
    depth: usize,
    description: Option<String>,
    emoji: Option<String>,
    pub key: Option<String>,
    line: Option<usize>,
    pub children: Vec<Node>,
    pub capabilities: Vec<Capability>,
}

#[derive(Serialize)]
pub struct Capability {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retired: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pins: Vec<Pin>,
    #[serde(flatten)]
    provider_fields: serde_json::Map<String, Value>,
    #[serde(skip)]
    provider_provided: Option<Value>,
}

impl Capability {
    fn new(id: &str, title: &str) -> Self {
        Self {
            id: id.to_owned(),
            title: title.to_owned(),
            line: None,
            description: None,
            status: None,
            retired: None,
            pins: Vec::new(),
            provider_fields: Default::default(),
            provider_provided: None,
        }
    }

    pub fn provider_pins(&self) -> Option<&[Value]> {
        self.provider_fields
            .get("pins")?
            .as_array()
            .map(Vec::as_slice)
    }

    pub fn pin_count(&self) -> usize {
        self.pins.len() + self.provider_pins().map_or(0, <[Value]>::len)
    }
}

fn label(depth: usize, index: usize) -> String {
    const ROMAN: [&str; 15] = [
        "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV",
        "XV",
    ];
    fn letters(index: usize, base: u8) -> String {
        let mut result = if index >= 26 {
            letters(index / 26 - 1, base)
        } else {
            String::new()
        };
        result.push(char::from(base + (index % 26) as u8));
        result
    }
    match depth {
        0 if index < ROMAN.len() => ROMAN[index].to_owned(),
        0 | 2 => (index + 1).to_string(),
        1 => letters(index, b'A'),
        _ => letters(index, b'a'),
    }
}

fn level<'a>(mut nodes: &'a mut Vec<Node>, trail: &[usize]) -> &'a mut Vec<Node> {
    for &index in trail {
        nodes = &mut nodes[index].children;
    }
    nodes
}

fn node(nodes: &[Node], depth: usize, parent: &str, written: Option<&str>, title: &str) -> Node {
    let label = written
        .map(str::to_owned)
        .unwrap_or_else(|| label(depth, nodes.len()));
    let path = node_path(parent, &label);
    Node {
        label,
        path,
        title: title.to_owned(),
        depth,
        description: None,
        emoji: None,
        key: None,
        line: None,
        children: Vec::new(),
        capabilities: Vec::new(),
    }
}

fn node_path(parent: &str, label: &str) -> String {
    if parent.is_empty() {
        label.to_owned()
    } else {
        format!("{parent}.{label}")
    }
}

pub fn load(root: &Path, config: &Value, manifests: &Manifests, items: &[Item]) -> Atlas {
    let source = config["source"].as_str().map(str::to_owned);
    let mut atlas = Atlas {
        source,
        nodes: Vec::new(),
        faults: Vec::new(),
    };
    if let Some(source) = atlas.source.clone() {
        if let Some(name) = source.strip_prefix("provider:") {
            match manifests
                .get(name)
                .and_then(|value| value["capabilities"].as_array())
            {
                Some(caps) => {
                    for cap in caps {
                        let headings: Vec<_> = cap["path"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(Value::as_str)
                            .collect();
                        let headings = if headings.is_empty() {
                            vec!["Capabilities"]
                        } else {
                            headings
                        };
                        let id = cap["id"].as_str().unwrap();
                        let mut entry = Capability::new(id, cap["title"].as_str().unwrap_or(id));
                        entry.provider_fields = cap.as_object().unwrap().clone();
                        for key in ["path", "id", "title", "items", "rollup"] {
                            entry.provider_fields.remove(key);
                        }
                        entry.provider_provided = entry.provider_fields.shift_remove("provided");
                        insert_cap(&mut atlas.nodes, &headings, entry, |_, _| {});
                    }
                }
                None => atlas
                    .faults
                    .push(format!("{source}: the provider gave no capabilities")),
            }
        } else {
            match fs::read_to_string(root.join(&source)) {
                Ok(text) => parse(&mut atlas, &source, text.trim_start_matches('\u{feff}')),
                Err(error) => atlas.faults.push(format!("{source}: {error}")),
            }
        }
    }
    if atlas.source.is_none() && !project(&mut atlas, config, items) {
        derive(&mut atlas.nodes, items);
    }
    if !manifests.is_empty() {
        let mut places = HashMap::new();
        index(&atlas.nodes, &mut places);
        for (name, manifest) in manifests {
            for pin in manifest["pins"].as_array().into_iter().flatten() {
                let cap = pin["capability"].as_str().unwrap();
                if !matches!(places.get(cap), Some(Place::Cap(_))) {
                    atlas.faults.push(format!(
                        "provider {name}: pin {} has unknown capability {cap}",
                        pin["id"]
                    ));
                }
            }
        }
    }
    atlas
}

fn insert_cap(
    mut nodes: &mut Vec<Node>,
    headings: &[&str],
    entry: Capability,
    decorate: impl Fn(usize, &mut Node),
) {
    let mut parent = String::new();
    let mut headings = headings.iter().enumerate().peekable();
    while let Some((depth, heading)) = headings.next() {
        let index = nodes
            .iter()
            .position(|n| n.title == *heading)
            .unwrap_or_else(|| {
                let mut next = node(nodes, depth, &parent, None, heading);
                decorate(depth, &mut next);
                nodes.push(next);
                nodes.len() - 1
            });
        let current = &mut nodes[index];
        if headings.peek().is_none() {
            current.capabilities.push(entry);
            return;
        }
        parent = current.path.clone();
        nodes = &mut current.children;
    }
}

fn project(atlas: &mut Atlas, config: &Value, items: &[Item]) -> bool {
    use std::sync::LazyLock;
    static HASHTAG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?:^|\s)#[A-Za-z][A-Za-z0-9_-]*").unwrap());
    let kinds: Vec<_> = if config["kinds"].is_array() {
        crate::snapshot::strings(&config["kinds"]).collect()
    } else {
        vec!["feature"]
    };
    let mut any = false;
    for item in items
        .iter()
        .filter(|item| kinds.contains(&item.kind.as_str()))
    {
        any = true;
        let tags: Vec<_> = item.tags.iter().map(String::as_str).collect();
        let tags = if tags.is_empty() {
            vec!["ungrouped"]
        } else {
            tags
        };
        let title = HASHTAG.replace_all(item.what.as_str(), "");
        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        let id = item.id.as_str();
        let mut entry = Capability::new(id, &title);
        if !item.state.is_empty() {
            entry.status = Some(if item.state == "closed" {
                "met"
            } else {
                "wanted"
            });
        }
        if let Some(proof) = item.proof.as_deref() {
            match crate::checks::parse_pin(&format!("{title} → {proof}"), None, id, 0) {
                Ok(mut pin) => {
                    pin.line = None;
                    entry.pins.push(pin);
                }
                Err(error) => atlas.faults.push(format!("{id}: {error}")),
            }
        }
        let titles: Vec<_> = tags
            .iter()
            .map(|tag| {
                let title = tag.replace('-', " ");
                let mut chars = title.chars();
                match chars.next() {
                    Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                    None => title,
                }
            })
            .collect();
        let headings: Vec<_> = titles.iter().map(String::as_str).collect();
        insert_cap(&mut atlas.nodes, &headings, entry, |depth, node| {
            let tag = tags[depth];
            node.key = Some(tag.to_owned());
            if let Some(emoji) = crate::emoji::suggest(tag) {
                node.emoji = Some(emoji.to_owned());
            }
        });
    }
    if any {
        atlas.source = Some("the register's feature items, by hashtag".to_owned());
    }
    any
}

fn derive(nodes: &mut Vec<Node>, items: &[Item]) {
    use std::collections::BTreeMap;
    let generic = Regex::new(r"(?i)^(?:defects?|bugs?|issues?|wanted|requirements?|directions?|initiatives?|support|open|closed|done|active|held|backlog|archive|todo|tasks?|items?|register|notes?)$").unwrap();
    let prefix = Regex::new(r"^\s*(?:[0-9]+|[IVX]+|[A-Z])[.)]\s+").unwrap();
    let mut caps = BTreeMap::<&str, Vec<(String, usize)>>::new();
    for item in items {
        let Some(cap) = item.capability.as_deref() else {
            continue;
        };
        let sections = caps.entry(cap).or_default();
        let section = prefix.replace(item.section.as_str(), "");
        let section = section.trim();
        if !section.is_empty() && !generic.is_match(section) {
            if let Some((_, count)) = sections
                .iter_mut()
                .find(|(existing, _)| existing == section)
            {
                *count += 1;
            } else {
                sections.push((section.to_owned(), 1));
            }
        }
    }
    for (id, mut sections) in caps {
        let mut path: Vec<_> = id
            .split(['/', '.'])
            .filter(|part| !part.is_empty())
            .collect();
        let title = path.pop().unwrap_or(id);
        if path.is_empty() {
            sections.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
            path.push(
                sections
                    .first()
                    .map_or("ungrouped capabilities", |(section, _)| section),
            );
        }
        insert_cap(nodes, &path, Capability::new(id, title), |depth, node| {
            if let Some(emoji) = crate::emoji::suggest(path[depth]) {
                node.emoji = Some(emoji.to_owned());
            }
        });
    }
}

fn parse(atlas: &mut Atlas, source: &str, text: &str) {
    let heading = Regex::new(r"^(#{2,6})\s+(.*)$").unwrap();
    let explicit = Regex::new(r"^([IVXLC]+|[A-Z]+|\d+|[a-z]+)[.)]\s+(.*)$").unwrap();
    let key = Regex::new(r"\s+`([^`]+)`\s*$").unwrap();
    let cap = Regex::new(r"^\s*[-*]\s+`([^`]+)`\s*(.*)$").unwrap();
    let pin = Regex::new(r"^(\s*)[-*]\s+pin(?:\s+`([^`]*)`)?:\s*(.*)$").unwrap();
    let retired = Regex::new(r"^(\s*)[-*]\s+retired:\s*(.*)$").unwrap();
    let description = Regex::new(r"\s+(?:—|–|--)\s+").unwrap();
    let mut trail = Vec::new();
    let mut paths = Vec::new();
    let mut used_paths = HashSet::new();
    let mut ids = HashSet::new();
    let mut pin_ids = HashSet::new();
    let mut last_cap: Option<usize> = None;
    let mut last_depth: isize = -1;
    for (offset, raw) in text.lines().enumerate() {
        let line = offset + 1;
        let fault = |message: &str| format!("{source}:{line}: {message}");
        if let Some(heading) = heading.captures(raw) {
            let depth = heading[1].len() - 2;
            if depth as isize > last_depth + 1 {
                atlas.faults.push(fault(&format!(
                    "heading jumps from level {} to {}",
                    last_depth + 2,
                    depth + 2
                )));
            }
            last_depth = depth as isize;
            trail.truncate(depth);
            paths.truncate(depth);
            let siblings = level(&mut atlas.nodes, &trail);
            let text = heading.get(2).unwrap().as_str();
            let keyed = key.captures(text);
            let title = keyed
                .as_ref()
                .map_or(text, |key| &text[..key.get(0).unwrap().start()]);
            let labeled = explicit.captures(title.trim());
            let written = labeled.as_ref().map(|m| m.get(1).unwrap().as_str());
            let text = labeled
                .as_ref()
                .map_or(title, |m| m.get(2).unwrap().as_str());
            let mut parts = description.splitn(text.trim(), 2);
            let parent = paths.last().map_or("", String::as_str);
            let generated;
            let written = match written {
                Some(written) => written,
                None => {
                    generated = (siblings.len()..)
                        .map(|index| label(depth, index))
                        .find(|label| !used_paths.contains(&node_path(parent, label)))
                        .unwrap();
                    &generated
                }
            };
            let (title, written_emoji) = crate::emoji::written(parts.next().unwrap());
            let mut next = node(siblings, depth, parent, Some(written), title);
            let description = parts.next();
            if let Some(description) = description {
                next.description = Some(description.to_owned());
            }
            if let Some(emoji) = written_emoji.or_else(|| {
                crate::emoji::suggest(&format!("{title} {}", description.unwrap_or_default()))
            }) {
                next.emoji = Some(emoji.to_owned());
            }
            let path = next.path.as_str();
            if !used_paths.insert(path.to_owned()) {
                atlas
                    .faults
                    .push(fault(&format!("label {path} is used twice")));
            }
            if let Some(key) = keyed {
                let key = key[1].trim();
                next.key = Some(key.to_owned());
                if !ids.insert(key.to_owned()) {
                    atlas
                        .faults
                        .push(fault(&format!("duplicate atlas id {key}")));
                }
            }
            next.line = Some(line);
            paths.push(next.path.as_str().to_owned());
            trail.push(siblings.len());
            siblings.push(next);
            last_cap = None;
        } else if let Some(pin) = pin.captures(raw) {
            match (trail.split_last(), last_cap, !pin[1].is_empty()) {
                (Some((&index, parent)), Some(cap_index), true) => {
                    let capability =
                        &mut level(&mut atlas.nodes, parent)[index].capabilities[cap_index];
                    match crate::checks::parse_pin(
                        &pin[3],
                        pin.get(2).map(|m| m.as_str()),
                        &capability.id,
                        line,
                    ) {
                        Ok(pin) => {
                            let id = pin.id.as_str();
                            if !pin_ids.insert(id.to_owned()) {
                                atlas.faults.push(fault(&format!("duplicate pin {id}")));
                            }
                            capability.pins.push(pin);
                        }
                        Err(error) => atlas.faults.push(fault(&error.to_string())),
                    }
                }
                _ => atlas
                    .faults
                    .push(fault("pin is not nested under a capability")),
            }
        } else if let Some(retired) = retired.captures(raw) {
            // NS-796: gone, and kept so that the items that cite it stay mapped.
            match (trail.split_last(), last_cap, !retired[1].is_empty()) {
                (Some((&index, parent)), Some(cap_index), true) => {
                    let capability =
                        &mut level(&mut atlas.nodes, parent)[index].capabilities[cap_index];
                    let why = retired[2].trim();
                    if why.is_empty() {
                        atlas.faults.push(fault(&format!(
                            "capability {} is retired without saying why",
                            capability.id
                        )));
                    } else {
                        capability.status = Some("retired");
                        capability.retired = Some(why.to_owned());
                    }
                }
                _ => atlas
                    .faults
                    .push(fault("retired is not nested under a capability")),
            }
        } else if let Some(cap) = cap.captures(raw) {
            let id = cap[1].trim();
            if !ids.insert(id.to_owned()) {
                atlas
                    .faults
                    .push(fault(&format!("duplicate capability {id}")));
            }
            if let Some((&index, parent)) = trail.split_last() {
                let caps = &mut level(&mut atlas.nodes, parent)[index].capabilities;
                let mut parts = description.splitn(cap[2].trim(), 2);
                let title = parts.next().filter(|s| !s.is_empty()).unwrap_or(id);
                let mut entry = Capability::new(id, title);
                entry.line = Some(line);
                if let Some(description) = parts.next() {
                    entry.description = Some(description.to_owned());
                }
                last_cap = Some(caps.len());
                caps.push(entry);
            } else {
                atlas
                    .faults
                    .push(fault(&format!("capability {id} is outside any section")));
            }
        }
    }
    if atlas.nodes.is_empty() {
        atlas.faults.push(format!("{source}:1: no ## headings"));
    }
}

#[derive(Default)]
struct Tally {
    items: usize,
    held: usize,
    closed: usize,
    refused: usize,
    defects: usize,
    wanted: usize,
    urgent: usize,
    unfiled: usize,
    capabilities: usize,
    pinned: usize,
    pins: usize,
    sections: usize,
}

impl Tally {
    fn count(&mut self, item: &Item, held: bool) {
        self.items += 1;
        if held {
            self.held += 1;
            return;
        }
        if item.state == "closed" {
            self.closed += 1;
            self.refused += usize::from(item.disposition.as_deref().is_some_and(|d| d != "delivered"));
            return;
        }
        self.defects += usize::from(matches!(item.kind.as_str(), "defect" | "friction"));
        self.wanted += usize::from(matches!(item.kind.as_str(), "requirement" | "direction"));
        self.urgent +=
            usize::from(item.pri.eq_ignore_ascii_case("P0") || item.pri.eq_ignore_ascii_case("P1"));
    }

    fn add(&mut self, other: &Self) {
        self.items += other.items;
        self.held += other.held;
        self.closed += other.closed;
        self.refused += other.refused;
        self.defects += other.defects;
        self.wanted += other.wanted;
        self.urgent += other.urgent;
        self.unfiled += other.unfiled;
        self.capabilities += other.capabilities;
        self.pinned += other.pinned;
        self.pins += other.pins;
        self.sections += other.sections;
    }

    fn output(&self) -> Rollup {
        Rollup {
            items: self.items,
            open: self.items - self.closed - self.held,
            held: self.held,
            closed: self.closed,
            refused: self.refused,
            defects: self.defects,
            wanted: self.wanted,
            urgent: self.urgent,
            unfiled: self.unfiled,
            capabilities: self.capabilities,
        }
    }
}

use std::collections::HashMap;

#[derive(Clone, Copy)]
pub(crate) enum Place<'a> {
    Node(&'a str),
    Cap(&'a str),
}

fn index<'a>(nodes: &'a [Node], places: &mut HashMap<&'a str, Place<'a>>) {
    for node in nodes {
        let path = node.path.as_str();
        places.insert(path, Place::Node(path));
        if let Some(key) = &node.key {
            places.insert(key, Place::Node(path));
        }
        for cap in &node.capabilities {
            places.insert(&cap.id, Place::Cap(&cap.id));
        }
        index(&node.children, places);
    }
}

pub(crate) fn with_placement<'a, T>(
    nodes: &'a [Node],
    aliases: &Value,
    collect: impl FnOnce(&dyn Fn(&str) -> Option<Place<'a>>) -> T,
) -> T {
    let mut places = HashMap::new();
    index(nodes, &mut places);
    static ROMAN: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"^[IVXLC]+(?:\.|$)").unwrap());
    let place = |name: &str| {
        places
            .get(name)
            .copied()
            .filter(|place| matches!(place, Place::Cap(_)) || !ROMAN.is_match(name))
            .or_else(|| {
                aliases[name]
                    .as_str()
                    .and_then(|target| places.get(target).copied())
            })
    };
    collect(&place)
}

#[derive(Serialize)]
pub struct Rollup {
    items: usize,
    open: usize,
    held: usize,
    closed: usize,
    refused: usize,
    defects: usize,
    wanted: usize,
    urgent: usize,
    unfiled: usize,
    capabilities: usize,
}

#[derive(Serialize)]
pub struct Totals {
    #[serde(flatten)]
    rollup: Rollup,
    aspects: usize,
    sections: usize,
    pinned: usize,
    pins: usize,
}

#[derive(Serialize)]
struct ProviderPin<'a> {
    id: &'a Value,
    claim: &'a Value,
    proofs: &'a Value,
    holds: &'a Value,
}

pub struct CapView {
    pub items: Vec<usize>,
    pub rollup: Rollup,
    provider_group: Option<usize>,
}

pub struct NodeView {
    pub direct: Vec<usize>,
    pub capabilities: Vec<CapView>,
    pub children: Vec<NodeView>,
    pub rollup: Rollup,
}

pub struct View {
    pub nodes: Vec<NodeView>,
    pub totals: Totals,
    pub unmapped: Vec<usize>,
    inferred: Vec<bool>,
}

#[derive(Default)]
struct Placement<'a> {
    direct: HashMap<&'a str, Vec<usize>>,
    by_cap: HashMap<&'a str, Vec<usize>>,
    provided: HashMap<&'a str, usize>,
    provider_groups: Vec<Vec<ProviderPin<'a>>>,
}

impl Placement<'_> {
    fn roll_up(&mut self, node: &Node, items: &[Item], held: &[bool]) -> (NodeView, Tally) {
        let direct = self.direct.remove(node.path.as_str()).unwrap_or_default();
        let mut tally = Tally {
            sections: usize::from(node.depth == 1),
            ..Default::default()
        };
        for &index in &direct {
            tally.count(&items[index], held[index]);
        }
        let capabilities = node
            .capabilities
            .iter()
            .map(|cap| {
                let indices = self.by_cap.remove(cap.id.as_str()).unwrap_or_default();
                let provider_group = self.provided.remove(cap.id.as_str());
                let pins = cap.pin_count()
                    + provider_group.map_or(0, |group| self.provider_groups[group].len());
                let mut counts = Tally {
                    capabilities: 1,
                    unfiled: usize::from(indices.is_empty()),
                    pins,
                    pinned: usize::from(pins > 0),
                    ..Default::default()
                };
                for &index in &indices {
                    counts.count(&items[index], held[index]);
                }
                tally.add(&counts);
                CapView {
                    items: indices,
                    provider_group,
                    rollup: counts.output(),
                }
            })
            .collect();
        let children = node
            .children
            .iter()
            .map(|node| {
                let (view, counts) = self.roll_up(node, items, held);
                tally.add(&counts);
                view
            })
            .collect();
        (
            NodeView {
                direct,
                capabilities,
                children,
                rollup: tally.output(),
            },
            tally,
        )
    }
}

fn project_items<'a>(
    atlas: &'a Atlas,
    items: &[Item],
    aliases: &Value,
    manifests: &'a Manifests,
) -> (View, Placement<'a>) {
    let mut unmapped = Vec::new();
    let mut inferred = vec![false; items.len()];
    let mut placement = with_placement(&atlas.nodes, aliases, |place| {
        let mut placement = Placement::default();
        for (index, item) in items.iter().enumerate() {
            if item.kind == "initiative" {
                continue;
            }
            let capability = item.capability.as_deref().or_else(|| {
                (item.kind == "feature" || matches!(place(&item.id), Some(Place::Cap(_)))).then(
                    || {
                        inferred[index] = true;
                        item.id.as_str()
                    },
                )
            });
            let location = match capability {
                Some(cap) => place(cap),
                None => item
                    .tags
                    .iter()
                    .filter_map(|tag| place(tag))
                    .find(|place| matches!(place, Place::Node(_))),
            };
            match location {
                Some(Place::Cap(id)) => placement.by_cap.entry(id).or_default().push(index),
                Some(Place::Node(path)) => placement.direct.entry(path).or_default().push(index),
                None => unmapped.push(index),
            }
        }
        placement
    });
    for manifest in manifests.values() {
        for pin in manifest["pins"].as_array().into_iter().flatten() {
            let group = *placement
                .provided
                .entry(pin["capability"].as_str().unwrap())
                .or_insert_with(|| {
                    placement.provider_groups.push(Vec::new());
                    placement.provider_groups.len() - 1
                });
            placement.provider_groups[group].push(ProviderPin {
                id: &pin["id"],
                claim: &pin["claim"],
                proofs: &pin["proofs"],
                holds: &pin["holds"],
            });
        }
    }
    let held = crate::plan::held(items);
    let mut tally = Tally::default();
    let nodes = atlas
        .nodes
        .iter()
        .map(|node| {
            let (view, counts) = placement.roll_up(node, items, &held);
            tally.add(&counts);
            view
        })
        .collect();
    let totals = Totals {
        rollup: tally.output(),
        aspects: atlas.nodes.len(),
        sections: tally.sections,
        pins: tally.pins,
        pinned: tally.pinned,
    };
    (
        View {
            nodes,
            totals,
            unmapped,
            inferred,
        },
        placement,
    )
}

pub fn project_view(atlas: &Atlas, items: &[Item], aliases: &Value, manifests: &Manifests) -> View {
    project_items(atlas, items, aliases, manifests).0
}

#[derive(Serialize)]
struct FullNode<'a> {
    label: &'a str,
    path: &'a str,
    title: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    emoji: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    key: Option<&'a str>,
    depth: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<usize>,
    rollup: &'a Rollup,
    direct: Vec<&'a Item>,
    capabilities: Vec<FullCapability<'a>>,
    children: Vec<FullNode<'a>>,
}

#[derive(Serialize)]
struct FullCapability<'a> {
    #[serde(flatten)]
    capability: &'a Capability,
    #[serde(skip_serializing_if = "Option::is_none")]
    provided: Option<ProvidedPins<'a>>,
    rollup: &'a Rollup,
    items: Vec<&'a Item>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum ProvidedPins<'a> {
    Manifest(&'a [ProviderPin<'a>]),
    Authored(&'a Value),
}

#[derive(Serialize)]
pub struct FullView<'a> {
    source: Option<&'a str>,
    derived: bool,
    totals: &'a Totals,
    nodes: Vec<FullNode<'a>>,
    unmapped: Vec<&'a Item>,
}

fn full_node<'a>(
    node: &'a Node,
    view: &'a NodeView,
    items: &'a [Item],
    placement: &'a Placement<'a>,
) -> FullNode<'a> {
    FullNode {
        label: &node.label,
        path: &node.path,
        title: &node.title,
        depth: node.depth,
        description: node.description.as_deref(),
        emoji: node.emoji.as_deref(),
        key: node.key.as_deref(),
        line: node.line,
        direct: view.direct.iter().map(|&index| &items[index]).collect(),
        capabilities: node
            .capabilities
            .iter()
            .zip(&view.capabilities)
            .map(|(cap, view)| FullCapability {
                capability: cap,
                items: view.items.iter().map(|&index| &items[index]).collect(),
                rollup: &view.rollup,
                provided: view
                    .provider_group
                    .map(|group| ProvidedPins::Manifest(&placement.provider_groups[group]))
                    .or_else(|| cap.provider_provided.as_ref().map(ProvidedPins::Authored)),
            })
            .collect(),
        children: node
            .children
            .iter()
            .zip(&view.children)
            .map(|(node, view)| full_node(node, view, items, placement))
            .collect(),
        rollup: &view.rollup,
    }
}

pub fn write_view(
    atlas: &Atlas,
    items: &mut [Item],
    aliases: &Value,
    manifests: &Manifests,
    write: impl FnOnce(&FullView<'_>) -> crate::Result<()>,
) -> crate::Result<()> {
    let (view, placement) = project_items(atlas, items, aliases, manifests);
    for (item, inferred) in items.iter_mut().zip(view.inferred) {
        if inferred {
            item.inferred = Some(item.id.clone());
        }
    }
    write(&FullView {
        source: atlas.source.as_deref(),
        derived: atlas.source.is_none(),
        nodes: atlas
            .nodes
            .iter()
            .zip(&view.nodes)
            .map(|(node, view)| full_node(node, view, items, &placement))
            .collect(),
        totals: &view.totals,
        unmapped: view.unmapped.iter().map(|&index| &items[index]).collect(),
    })
}

/// Every capability in the order the TypeScript hs's allCapabilities visits them: a node's own, then its children's.
pub fn walk_capabilities<'a>(nodes: &'a [Node], visit: &mut impl FnMut(&'a Capability)) {
    for node in nodes {
        for cap in &node.capabilities {
            visit(cap);
        }
        walk_capabilities(&node.children, visit);
    }
}
