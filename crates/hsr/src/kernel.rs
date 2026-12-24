use crate::{
    Result, checks,
    snapshot::{self, Inputs, Marks, Snapshot, strings},
};
use crate::{
    atlas::{self, Node, NodeView},
    register::Item,
};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
};

const OPS: [&str; 13] = [
    "hello",
    "summary",
    "items",
    "item",
    "atlas",
    "pins",
    "providers",
    "verify",
    "config",
    "sprint",
    "notes",
    "readings",
    "mission",
];
const MAX: usize = 500;

struct Kernel<'a> {
    root: &'a Path,
    warm: Option<Warm>,
}

struct Warm {
    revision: String,
    stamp: String,
    snapshot: Snapshot,
    git_dirs: Vec<PathBuf>,
    marks: Marks,
}

impl Warm {
    fn new(root: &Path, inputs: Inputs, snapshot: Snapshot) -> Result<Self> {
        let git_dirs = inputs.git_dirs;
        let marks = snapshot::marks(root, &inputs.config, &git_dirs)?;
        let stamp = if crate::providers::declared(&snapshot.config)
            .next()
            .is_none()
        {
            inputs.stamp
        } else {
            use sha2::{Digest, Sha256};
            let mut digest = Sha256::new();
            digest.update(inputs.digest.as_bytes());
            digest.update(serde_json::to_vec(&snapshot.manifests)?);
            digest.update(serde_json::to_vec(&snapshot.provider_checks)?);
            format!(
                "{}:{}",
                inputs.revision,
                snapshot::hex(&digest.finalize()[..6])
            )
        };
        Ok(Self {
            revision: inputs.revision,
            stamp,
            snapshot,
            git_dirs,
            marks,
        })
    }

    fn state_dir(&self) -> Option<PathBuf> {
        self.git_dirs.first().map(|dir| dir.join("haystack"))
    }

    fn unchanged(&self, root: &Path) -> bool {
        snapshot::marks(root, &self.snapshot.config, &self.git_dirs)
            .is_ok_and(|marks| marks == self.marks)
    }
}

/// The code of a refusal that is no refusal: the request is the TypeScript hs's to answer (NS-621).
const HANDOVER: &str = "handover";

struct Refused {
    code: &'static str,
    message: String,
}

impl Refused {
    fn bad(message: impl Into<String>) -> Self {
        Self {
            code: "bad_request",
            message: message.into(),
        }
    }

    fn missing(message: String) -> Self {
        Self {
            code: "not_found",
            message,
        }
    }

    fn failed(error: impl std::fmt::Display) -> Self {
        Self {
            code: "failed",
            message: error.to_string(),
        }
    }
}

type Answer<T> = std::result::Result<T, Refused>;

#[derive(Serialize)]
#[serde(untagged)]
enum Payload<'a> {
    Json(Value),
    Items(ItemsPage<'a>),
    Item(ItemDetail<'a>),
    Atlas(AtlasResult<'a>),
}

#[derive(Serialize)]
struct Response<'a> {
    id: &'a Value,
    ok: bool,
    snapshot: &'a str,
    result: Payload<'a>,
}

impl Kernel<'_> {
    /// Hands a question to the TypeScript hs and relays its answer: a mission, or a verify of a configured [gate.verify] or of
    /// a repository with a table or key whose lint rules only the TypeScript hs has (NS-621).
    fn delegate(&self, request: &Value, output: &mut impl Write) -> Result<u8> {
        let id = &request["id"];
        let result = (|| -> Result<u8> {
            let args = request.get("args").cloned().unwrap_or_else(|| json!({}));
            let op = request["op"].as_str().unwrap_or_default();
            let child = crate::front::reference(self.root)?
                .args(["kernel", op, &args.to_string()])
                .output()?;
            let mut response: Value = serde_json::from_slice(&child.stdout).map_err(|error| {
                format!(
                    "asking hs: {error}: {}",
                    String::from_utf8_lossy(&child.stderr)
                )
            })?;
            response["id"] = id.clone();
            send(output, &response)?;
            Ok(child.status.code().unwrap_or(2).clamp(0, 255) as u8)
        })();
        match result {
            Ok(code) => Ok(code),
            Err(error) => {
                send(output, &rejection(id, Refused::failed(error)))?;
                Ok(2)
            }
        }
    }

    fn answer(&mut self, request: &Value, output: &mut impl Write) -> Result<u8> {
        let id = &request["id"];
        if request["op"] == "verify"
            && snapshot::config(self.root)
                .is_ok_and(|config| config["gate"].get("verify").is_some())
        {
            return self.delegate(request, output);
        }
        let answered = self.query(request);
        if matches!(&answered, Err(error) if error.code == HANDOVER) {
            return self.delegate(request, output);
        }
        match answered {
            Ok((snapshot, result)) => {
                send(
                    output,
                    &Response {
                        id,
                        ok: true,
                        snapshot,
                        result,
                    },
                )?;
                Ok(0)
            }
            Err(error) => {
                let code = if error.code == "failed" { 2 } else { 1 };
                send(output, &rejection(id, error))?;
                Ok(code)
            }
        }
    }

    fn query<'a>(&'a mut self, request: &'a Value) -> Answer<(&'a str, Payload<'a>)> {
        let op = request["op"]
            .as_str()
            .ok_or_else(|| Refused::bad("a request is {id, op, args}"))?;
        if !OPS.contains(&op) {
            return Err(Refused {
                code: "unknown_op",
                message: format!("no op {op} (ops: {})", OPS.join(", ")),
            });
        }
        static EMPTY: std::sync::LazyLock<Value> =
            std::sync::LazyLock::new(|| Value::Object(Map::new()));
        let args = request.get("args").unwrap_or(&EMPTY);
        if !args.is_object() {
            return Err(Refused::bad("args must be an object"));
        }
        validate(op, args)?;
        let verification = if op == "verify" {
            let inputs = Inputs::read(self.root).map_err(Refused::failed)?;
            let pure = args["pure"] != false;
            let cached = (!pure
                && inputs.reusable
                && crate::providers::declared(&inputs.config).next().is_some())
            .then(|| Snapshot::accepted(self.root, &inputs))
            .filter(|cached| {
                !cached.manifests.is_empty()
                    && cached
                        .provider_checks
                        .iter()
                        .all(|check| check["verdict"] == "holds")
            });
            let reused = cached.is_some();
            let snapshot = cached
                .unwrap_or_else(|| Snapshot::read(self.root, inputs.config.clone(), &inputs.head));
            let mut snapshot = snapshot;
            if args["tasks"] == false {
                // NS-463: leave out ratchets that read a support task's output, so a comparison does not rerun the task.
                if let Some(ratchets) = snapshot
                    .config
                    .get_mut("ratchet")
                    .and_then(Value::as_object_mut)
                {
                    ratchets.retain(|_, ratchet| !ratchet["from"].is_string());
                }
            }
            if crate::front::active()
                && crate::lint::needs_typescript(self.root, &snapshot.config, &snapshot.register, &snapshot.atlas)
            {
                return Err(Refused {
                    code: HANDOVER,
                    message: String::new(),
                });
            }
            let checks = snapshot.verify(self.root);
            let result = verification(&snapshot, &checks, args, reused);
            let current = Inputs::read(self.root).map_err(Refused::failed)?;
            if current.digest != inputs.digest {
                self.warm = None;
                return Err(Refused::failed(
                    "snapshot inputs changed during verification; retry",
                ));
            }
            if result["outcome"] == "holds"
                && !pure
                && !reused
                && inputs.reusable
                && !snapshot.manifests.is_empty()
            {
                crate::state::save(self.root, &inputs.digest, &snapshot.manifests)
                    .map_err(Refused::failed)?;
            }
            self.warm = Some(Warm::new(self.root, inputs, snapshot).map_err(Refused::failed)?);
            Some(result)
        } else {
            if !self
                .warm
                .as_ref()
                .is_some_and(|warm| warm.unchanged(self.root))
            {
                let (inputs, snapshot) =
                    Snapshot::load_accepted(self.root).map_err(Refused::failed)?;
                self.warm = Some(Warm::new(self.root, inputs, snapshot).map_err(Refused::failed)?);
            }
            None
        };
        let warm = self.warm.as_ref().unwrap();
        let snapshot = &warm.snapshot;
        let result = match op {
            "hello" => Payload::Json(
                json!({"protocol":1,"tool":{"name":"hsr","version":env!("CARGO_PKG_VERSION"),"revision":"unknown"},"revision":warm.revision,"ops":OPS}),
            ),
            "summary" => Payload::Json(summary(snapshot)),
            "items" => Payload::Items(items(snapshot, args)),
            "item" => Payload::Item(item(snapshot, args)?),
            "atlas" => Payload::Atlas(atlas(snapshot, args)?),
            "pins" => Payload::Json(pins(snapshot, args)),
            "providers" => Payload::Json(json!(providers(snapshot, &warm.revision))),
            "config" => Payload::Json(config(&snapshot.config, args)?),
            "sprint" => Payload::Json(crate::sprint::progress(
                self.root,
                &snapshot.config,
                now().date_naive(),
                &snapshot.register.items,
            )),
            "notes" => {
                Payload::Json(notes(self.root, &snapshot.config, args).map_err(Refused::failed)?)
            }
            "readings" => Payload::Json(readings(warm, args).map_err(Refused::failed)?),
            "verify" => Payload::Json(verification.unwrap()),
            // Missions (NS-433) are the TypeScript hs's: the same not_found without [missions], and its answer with them (NS-384).
            "mission" => {
                if snapshot.config.get("missions").is_none() {
                    return Err(Refused::missing("no [missions] in .haystack".into()));
                }
                return Err(Refused {
                    code: HANDOVER,
                    message: String::new(),
                });
            }
            _ => unreachable!(),
        };
        Ok((&warm.stamp, result))
    }
}

fn validate(op: &str, args: &Value) -> Answer<()> {
    let (texts, numbers): (&[&str], &[&str]) = match op {
        "items" => (
            &["state", "kind", "capability", "initiative", "pri"],
            &["limit", "offset"],
        ),
        "item" => (&["id"], &[]),
        "atlas" => (&["path"], &["depth"]),
        "pins" => (&["capability"], &["limit", "offset"]),
        "config" => (&["section"], &[]),
        "notes" => (&[], &["limit", "offset"]),
        "readings" => (&["name", "kind"], &["limit"]),
        _ => (&[], &[]),
    };
    for name in texts {
        if args.get(name).is_some_and(|value| !value.is_string()) {
            return Err(Refused::bad(format!("{name} must be a string")));
        }
    }
    if op == "items"
        && args.get("ids").is_some_and(|value| {
            !value
                .as_array()
                .is_some_and(|ids| ids.iter().all(Value::is_string))
        })
    {
        return Err(Refused::bad("ids must be a list of strings"));
    }
    if op == "readings" && !matches!(text(args, "kind"), "" | "pin" | "ratchet" | "measure") {
        return Err(Refused::bad("kind is pin, ratchet or measure"));
    }
    for name in numbers {
        if args.get(name).is_some_and(|value| {
            value.as_u64().is_none()
                && !value.as_f64().is_some_and(|n| n >= 0.0 && n.fract() == 0.0)
        }) {
            return Err(Refused::bad(format!("{name} must be a whole number")));
        }
    }
    if op == "item" && args["id"].as_str().is_none_or(str::is_empty) {
        return Err(Refused::bad("id is required"));
    }
    if op == "verify" && args.get("pure").is_some_and(|value| !value.is_boolean()) {
        return Err(Refused::bad("pure must be true or false"));
    }
    if op == "verify" && args.get("tasks").is_some_and(|value| !value.is_boolean()) {
        return Err(Refused::bad("tasks must be true or false"));
    }
    Ok(())
}

fn now() -> chrono::DateTime<chrono::Utc> {
    std::time::SystemTime::now().into()
}

fn config(config: &Value, args: &Value) -> Answer<Value> {
    let section = text(args, "section");
    if section.is_empty() {
        let mut sections: Vec<_> = config
            .as_object()
            .into_iter()
            .flat_map(|table| table.keys())
            .collect();
        sections.sort_unstable();
        Ok(json!({"sections":sections}))
    } else {
        let value = config
            .get(section)
            .ok_or_else(|| Refused::missing(format!("no section {section} in .haystack")))?;
        Ok(json!({"section":section,"value":value}))
    }
}

fn notes(root: &Path, config: &Value, args: &Value) -> Result<Value> {
    let text = crate::intake::read_optional(&root.join(crate::intake::notes_path(config)))?;
    let all = args["all"] == true;
    let offset = number(args, "offset", 0);
    let limit = number(args, "limit", 50).min(MAX);
    let mut untriaged = 0;
    let mut total = 0;
    let mut notes = Vec::new();
    for note in crate::intake::notes(&text) {
        untriaged += usize::from(note.triaged.is_none());
        if all || note.triaged.is_none() {
            if total >= offset && notes.len() < limit {
                notes.push(note);
            }
            total += 1;
        }
    }
    Ok(
        json!({"total":total,"untriaged":untriaged,"offset":args.get("offset").cloned().unwrap_or_else(||json!(0)),"notes":notes}),
    )
}

fn readings(warm: &Warm, args: &Value) -> Result<Value> {
    let name = text(args, "name");
    let kind = text(args, "kind");
    let limit = number(args, "limit", 30).min(MAX);
    let data = warm
        .state_dir()
        .map(|dir| crate::intake::read_optional(&dir.join("readings.ndjson")))
        .transpose()?
        .unwrap_or_default();
    let all = data
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(Value::is_object)
        .map(|mut reading| {
            if reading["kind"] == "metric" {
                reading["kind"] = json!("measure");
            }
            reading
        })
        .filter(|reading| {
            (kind.is_empty() || reading["kind"] == kind)
                && (name.is_empty() || reading["name"] == name)
        });
    if name.is_empty() {
        let latest: BTreeMap<_, _> = all
            .map(|reading| {
                let key = format!("{}:{}", text(&reading, "kind"), text(&reading, "name"));
                (key, reading)
            })
            .collect();
        Ok(json!({"latest":latest.into_values().collect::<Vec<_>>()}))
    } else {
        let all: Vec<_> = all.collect();
        let start = if limit == 0 {
            0
        } else {
            all.len().saturating_sub(limit)
        };
        Ok(json!({"name":name,"total":all.len(),"readings":&all[start..]}))
    }
}

fn rejection(id: &Value, error: Refused) -> Value {
    json!({"id":id,"ok":false,"error":{"code":error.code,"message":error.message}})
}

fn number(args: &Value, name: &str, default: usize) -> usize {
    args[name].as_u64().map_or_else(
        || args[name].as_f64().map_or(default, |n| n as usize),
        |n| usize::try_from(n).unwrap_or(usize::MAX),
    )
}

#[derive(Serialize)]
struct ItemView<'a> {
    id: &'a str,
    what: &'a str,
    kind: &'a str,
    state: &'a str,
    pri: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    capability: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    initiative: Option<&'a str>,
    needs: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    owner: Option<&'a str>,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    tags: &'a [String],
    source: &'a str,
    line: usize,
}

impl<'a> From<&'a Item> for ItemView<'a> {
    fn from(item: &'a Item) -> Self {
        Self {
            id: &item.id,
            what: &item.what,
            kind: &item.kind,
            state: &item.state,
            pri: &item.pri,
            capability: item.capability.as_deref(),
            initiative: item.initiative.as_deref(),
            needs: &item.needs,
            owner: item.owner.as_deref(),
            tags: &item.tags,
            source: &item.source,
            line: item.line,
        }
    }
}

#[derive(Serialize)]
struct ItemsPage<'a> {
    total: usize,
    offset: &'a Value,
    items: Vec<ItemView<'a>>,
}

fn items<'a>(snapshot: &'a Snapshot, args: &'a Value) -> ItemsPage<'a> {
    let filters = ["state", "kind", "capability", "initiative", "pri"]
        .map(|key| args[key].as_str().filter(|s| !s.is_empty()));
    let ids = args["ids"]
        .as_array()
        .map(|ids| ids.iter().filter_map(Value::as_str).collect::<HashSet<_>>());
    let offset = number(args, "offset", 0);
    let limit = number(args, "limit", 50).min(MAX);
    let all = &snapshot.register.items;
    let (total, results) = if filters.iter().all(Option::is_none) && ids.is_none() {
        (
            all.len(),
            all.iter()
                .zip(crate::plan::held(all))
                .skip(offset)
                .take(limit)
                .map(|(item, held)| ItemView { state: if held { "held" } else { &item.state }, ..ItemView::from(item) })
                .collect(),
        )
    } else {
        let mut total = 0;
        let mut results = Vec::new();
        for (item, held) in all.iter().zip(crate::plan::held(all)) {
            // The effective state, as a listing reads it (NS-867).
            let state = if held { "held" } else { item.state.as_str() };
            let fields = [
                Some(state),
                Some(item.kind.as_str()),
                item.capability.as_deref(),
                item.initiative.as_deref(),
                Some(item.pri.as_str()),
            ];
            if filters
                .iter()
                .zip(fields)
                .all(|(filter, field)| filter.is_none() || *filter == field)
                && ids
                    .as_ref()
                    .is_none_or(|ids| ids.contains(item.id.as_str()))
            {
                if total >= offset && results.len() < limit {
                    results.push(ItemView { state, ..ItemView::from(item) });
                }
                total += 1;
            }
        }
        (total, results)
    };
    static ZERO: std::sync::LazyLock<Value> = std::sync::LazyLock::new(|| json!(0));
    ItemsPage {
        total,
        offset: args.get("offset").unwrap_or(&ZERO),
        items: results,
    }
}

#[derive(Serialize)]
struct ItemDetail<'a> {
    #[serde(flatten)]
    item: ItemView<'a>,
    blocks: Vec<&'a str>,
}

fn item<'a>(snapshot: &'a Snapshot, args: &Value) -> Answer<ItemDetail<'a>> {
    let id = text(args, "id");
    let (item, blocks) = snapshot
        .item(id)
        .ok_or_else(|| Refused::missing(format!("no item {id}")))?;
    Ok(ItemDetail {
        item: item.into(),
        blocks,
    })
}

fn summary(snapshot: &Snapshot) -> Value {
    let mut states = BTreeMap::new();
    let mut kinds = BTreeMap::new();
    // Held is held, by an item's own state or by its initiative's, as every report counts it (NS-816).
    let held = crate::plan::held(&snapshot.register.items);
    for (item, held) in snapshot
        .register
        .items
        .iter()
        .zip(held)
        .filter(|(item, _)| item.kind != "initiative")
    {
        *states.entry(if held { "held" } else { item.state.as_str() }).or_insert(0usize) += 1;
        *kinds.entry(item.kind.as_str()).or_insert(0usize) += 1;
    }
    let count: usize = states.values().sum();
    let caps = checks::capabilities(&snapshot.atlas.nodes).collect::<Vec<_>>();
    let pins: usize = caps.iter().map(|cap| cap.pin_count() + given_pins(snapshot, &cap.id).count()).sum();
    let providers: Vec<_> = snapshot.provider_checks.iter().map(|check| json!({"name":provider_name(check),"faults":usize::from(check["verdict"]!="holds")})).collect();
    json!({"items":count,"initiatives":snapshot.register.items.len()-count,"by_state":states,"by_kind":kinds,
        "capabilities":caps.len(),"pins":pins,"providers":providers})
}

fn list<'a>(entry: &'a Value, key: &str) -> &'a [Value] {
    entry[key].as_array().map_or(&[], Vec::as_slice)
}

fn text<'a>(item: &'a Value, key: &str) -> &'a str {
    item[key].as_str().unwrap_or_default()
}

fn provider_name(check: &Value) -> &str {
    text(check, "name")
        .strip_prefix("provider:")
        .unwrap_or_default()
}

fn providers(snapshot: &Snapshot, revision: &str) -> Vec<Value> {
    snapshot
        .provider_checks
        .iter()
        .map(|check| {
            let name = provider_name(check);
            let pins = snapshot
                .manifests
                .get(name)
                .map_or(0, |manifest| list(manifest, "pins").len());
            let faults: Vec<_> = text(check, "detail")
                .lines()
                .filter(|_| check["verdict"] != "holds")
                .collect();
            json!({"name":name,"revision":revision,"pins":pins,"faults":faults})
        })
        .collect()
}

/// The pins its providers give under a capability: they judge them (NS-819).
fn given_pins<'a>(snapshot: &'a Snapshot, capability: &'a str) -> impl Iterator<Item = &'a Value> {
    snapshot
        .manifests
        .values()
        .flat_map(|manifest| manifest["pins"].as_array().into_iter().flatten())
        .filter(move |pin| pin["capability"] == capability)
}

fn pins(snapshot: &Snapshot, args: &Value) -> Value {
    let capability = text(args, "capability");
    let offset = number(args, "offset", 0);
    let limit = number(args, "limit", 100).min(MAX);
    let mut total = 0;
    let mut result = Vec::new();
    for cap in checks::capabilities(&snapshot.atlas.nodes)
        .filter(|cap| capability.is_empty() || cap.id == capability)
    {
        for pin in &cap.pins {
            if total >= offset && result.len() < limit {
                let mut view =
                    json!({"id":pin.id,"capability":cap.id,"claim":pin.claim,"proofs":pin.proofs});
                if let Some(item) = &pin.item {
                    view["item"] = json!(item);
                }
                result.push(view);
            }
            total += 1;
        }
        for pin in cap.provider_pins().into_iter().flatten() {
            if total >= offset && result.len() < limit {
                let mut view = json!({"id":pin["id"],"capability":cap.id,"claim":pin["claim"],"proofs":pin["proofs"]});
                if let Some(item) = pin.get("item") {
                    view["item"] = item.clone();
                }
                result.push(view);
            }
            total += 1;
        }
        for pin in given_pins(snapshot, &cap.id) {
            if total >= offset && result.len() < limit {
                result.push(json!({"id":pin["id"],"capability":cap.id,"claim":pin["claim"],"proofs":pin["proofs"],"provided":true,"holds":pin["holds"]}));
            }
            total += 1;
        }
    }
    json!({"total":total,"offset":args.get("offset").cloned().unwrap_or_else(||json!(0)),"pins":result})
}

#[derive(Serialize)]
struct AtlasResult<'a> {
    source: Option<&'a str>,
    nodes: Vec<AtlasNode<'a>>,
    totals: &'a atlas::Totals,
    unmapped: Vec<&'a str>,
}

#[derive(Serialize)]
struct AtlasNode<'a> {
    path: &'a str,
    title: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    key: Option<&'a str>,
    rollup: &'a atlas::Rollup,
    #[serde(skip_serializing_if = "Option::is_none")]
    direct: Option<Vec<&'a str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    capabilities: Option<Vec<AtlasCap<'a>>>,
    children: AtlasChildren<'a>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum AtlasChildren<'a> {
    Count(usize),
    Nodes(Vec<AtlasNode<'a>>),
}

#[derive(Serialize)]
struct AtlasCap<'a> {
    id: &'a str,
    title: &'a str,
    pins: usize,
    rollup: &'a atlas::Rollup,
    items: Vec<&'a str>,
}

fn item_ids<'a>(indices: &[usize], items: &'a [Item]) -> Vec<&'a str> {
    indices
        .iter()
        .map(|&index| items[index].id.as_str())
        .collect()
}

fn project_node<'a>(
    node: &'a Node,
    view: &'a NodeView,
    depth: usize,
    items: &'a [Item],
) -> AtlasNode<'a> {
    let mut result = AtlasNode {
        path: &node.path,
        title: &node.title,
        key: node.key.as_deref(),
        rollup: &view.rollup,
        direct: None,
        capabilities: None,
        children: AtlasChildren::Count(node.children.len()),
    };
    if depth > 0 {
        result.direct = Some(item_ids(&view.direct, items));
        result.capabilities = Some(
            node.capabilities
                .iter()
                .zip(&view.capabilities)
                .map(|(cap, view)| AtlasCap {
                    id: &cap.id,
                    title: &cap.title,
                    pins: cap.pin_count(),
                    rollup: &view.rollup,
                    items: item_ids(&view.items, items),
                })
                .collect(),
        );
        result.children = AtlasChildren::Nodes(
            node.children
                .iter()
                .zip(&view.children)
                .map(|(node, view)| project_node(node, view, depth - 1, items))
                .collect(),
        );
    }
    result
}

fn find<'a>(
    nodes: &'a [Node],
    views: &'a [NodeView],
    path: &str,
) -> Option<(&'a Node, &'a NodeView)> {
    nodes.iter().zip(views).find_map(|(node, view)| {
        if node.path == path {
            Some((node, view))
        } else {
            find(&node.children, &view.children, path)
        }
    })
}

fn atlas<'a>(snapshot: &'a Snapshot, args: &Value) -> Answer<AtlasResult<'a>> {
    let view = snapshot.atlas_view();
    let path = text(args, "path");
    let depth = number(args, "depth", 1);
    let items = &snapshot.register.items;
    let nodes = if path.is_empty() {
        snapshot
            .atlas
            .nodes
            .iter()
            .zip(&view.nodes)
            .map(|(node, view)| project_node(node, view, depth, items))
            .collect()
    } else {
        let (node, view) = find(&snapshot.atlas.nodes, &view.nodes, path)
            .ok_or_else(|| Refused::missing(format!("no atlas node {path}")))?;
        vec![project_node(node, view, depth, items)]
    };
    Ok(AtlasResult {
        source: snapshot.atlas.source.as_deref(),
        nodes,
        totals: &view.totals,
        unmapped: item_ids(&view.unmapped, items),
    })
}

fn verification(snapshot: &Snapshot, checks: &[Value], args: &Value, reused: bool) -> Value {
    let rules = ["register", "pins", "ratchets", "boundaries"];
    let mut verdicts = Vec::new();
    let mut overall = "holds";
    for rule in rules {
        let mut failed = Vec::new();
        let mut unknown = Vec::new();
        for check in checks {
            let name = text(check, "name");
            let group = if name == "lint" {
                "register"
            } else if name.starts_with("ratchet:") {
                "ratchets"
            } else if name.starts_with("boundary:") {
                "boundaries"
            } else {
                "pins"
            };
            if group != rule {
                continue;
            }
            let detail = text(check, "detail");
            let explanation = match group {
                "register" => detail
                    .lines()
                    .map(|message| format!("register: {message}"))
                    .collect(),
                "pins" if !name.starts_with("provider:") => vec![format!(
                    "pin: {} does not hold",
                    name.strip_prefix("pin:").unwrap_or(name)
                )],
                "pins" => vec![format!("pin: {name} does not hold: {detail}")],
                "ratchets" if check["verdict"] == "unknown" => vec![format!(
                    "ratchet: {} could not be measured ({detail})",
                    name.trim_start_matches("ratchet:")
                )],
                "ratchets" => vec![format!("ratchet: {detail}")],
                _ => detail
                    .lines()
                    .map(|line| format!("boundary: {line}"))
                    .collect(),
            };
            match text(check, "verdict") {
                "fails" => failed.extend(explanation),
                "unknown" => unknown.extend(explanation),
                _ => {}
            }
        }
        let outcome = if !failed.is_empty() {
            "fails"
        } else if !unknown.is_empty() {
            "unknown"
        } else {
            "holds"
        };
        let mut causes = Vec::new();
        if !failed.is_empty() {
            causes.push("product");
        }
        if !unknown.is_empty() {
            causes.push("broke");
        }
        failed.append(&mut unknown);
        let mut verdict = json!({"rule":rule,"outcome":outcome,"explanation":failed});
        if !causes.is_empty() {
            verdict["causes"] = json!(causes);
        }
        if outcome == "fails" || (outcome == "unknown" && overall == "holds") {
            overall = outcome;
        }
        verdicts.push(verdict);
    }
    let mut result = json!({"outcome":overall,"verdicts":verdicts});
    if args["observations"] == true {
        let mut ordered = checks.iter().collect::<Vec<_>>();
        ordered.sort_by_key(|check| {
            let name = text(check, "name");
            if name == "lint" {
                0
            } else if name.starts_with("provider:") {
                1
            } else if name.starts_with("pin:") {
                2
            } else if name.starts_with("ratchet:") {
                4
            } else if name.starts_with("boundary:") {
                5
            } else {
                3
            }
        });
        let mut observations = Vec::new();
        for check in ordered {
            let unknown = check["verdict"] == "unknown";
            let name = text(check, "name");
            let mut value = check
                .get("reading")
                .cloned()
                .unwrap_or_else(|| json!(check["verdict"] == "holds"));
            let mut sources = check.get("sources").cloned().unwrap_or_else(|| json!([]));
            let id = if let Some(provider) = name.strip_prefix("provider:") {
                let manifest = snapshot.manifests.get(provider).unwrap_or(&Value::Null);
                value = json!({"items":list(manifest,"items").len(),"pins":list(manifest,"pins").len(),
                    "capabilities":list(manifest,"capabilities").len(),"faults":usize::from(check["verdict"]!="holds")});
                sources = json!(
                    strings(&snapshot.config["provider"][provider]["inputs"]).collect::<Vec<_>>()
                );
                name.to_owned()
            } else if name == "lint"
                || name.starts_with("pin:")
                || name.starts_with("ratchet:")
                || name.starts_with("boundary:")
            {
                name.to_owned()
            } else {
                format!("pin:{name}")
            };
            let mut observation = json!({"id":id,"value":value,"sources":sources,"execution":if unknown {"error"} else {"ran"}});
            if reused && name.starts_with("provider:") {
                observation["execution"] = json!("reused");
                observation["reused"] = json!("the revision and its declared inputs are unchanged");
            }
            if unknown {
                observation["error"] = check["detail"].clone();
                observation["cause"] = json!("broke");
            }
            observations.push(observation);
        }
        result["observations"] = Value::Array(observations);
    }
    result
}

pub fn serve(root: &Path, args: &[String]) -> Result<u8> {
    let mut kernel = Kernel { root, warm: None };
    let mut output = io::BufWriter::with_capacity(64 * 1024, io::stdout().lock());
    if let Some(op) = args.first() {
        let args = args
            .get(1)
            .map(|args| serde_json::from_str::<Value>(args))
            .transpose()?
            .unwrap_or_else(|| json!({}));
        return kernel.answer(&json!({"id":1,"op":op,"args":args}), &mut output);
    }
    for line in io::stdin().lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str(&line) {
            Ok(request) => {
                kernel.answer(&request, &mut output)?;
            }
            Err(_) => send(
                &mut output,
                &rejection(&Value::Null, Refused::bad("not JSON")),
            )?,
        }
    }
    Ok(0)
}

fn send(output: &mut impl Write, response: &impl Serialize) -> Result<()> {
    serde_json::to_writer(&mut *output, response)?;
    writeln!(output)?;
    output.flush()?;
    Ok(())
}
