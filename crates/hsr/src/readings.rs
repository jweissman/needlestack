use crate::snapshot::strings;
use serde_json::{Value, json};
use std::{collections::HashMap, fs, path::Path};

#[derive(Default)]
pub struct History {
    receipts: Vec<Value>,
    readings: Vec<Value>,
    accepted: Option<Value>,
}

impl History {
    pub fn read(dir: &Path) -> Self {
        Self {
            receipts: ndjson(&dir.join("receipts.ndjson")),
            readings: ndjson(&dir.join("readings.ndjson")),
            accepted: fs::read(dir.join("snapshot.json"))
                .ok()
                .and_then(|data| serde_json::from_slice(&data).ok()),
        }
    }

    pub fn gates(&self, head: Option<&str>) -> Vec<Value> {
        let mut latest = Vec::<&Value>::new();
        let mut names = HashMap::new();
        for receipt in &self.receipts {
            let Some(name) = receipt["capability"].as_str() else {
                continue;
            };
            let slot = names.entry(name).or_insert_with(|| {
                latest.push(receipt);
                latest.len() - 1
            });
            if text(latest[*slot], "finished_at") <= text(receipt, "finished_at") {
                latest[*slot] = receipt;
            }
        }
        latest.retain(|receipt| {
            !text(receipt, "capability").starts_with("register")
                && receipt["origin"] != "observation"
        });
        latest.sort_by(|left, right| text(right, "finished_at").cmp(text(left, "finished_at")));
        latest.into_iter().map(|receipt|{
            let digest = &receipt["digest"];
            let detail: Vec<_> = strings(&digest["failures"]).chain(strings(&digest["result"])).chain(digest["reason"].as_str()).take(3).collect();
            let mut gate = json!({"capability":receipt["capability"],"status":receipt["status"],"at":receipt["finished_at"],
                "revision":receipt["revision"],"behind_head":behind(receipt,head),"detail":detail});
            if let Some(outcome) = digest["evidence"]["outcome"].as_str() {
                gate["outcome"]=json!(outcome);
                gate["reused"]=json!(digest["evidence"]["reused"].as_u64().unwrap_or_default());
            }
            gate
        }).collect()
    }

    pub fn accepted(&self, head: Option<&str>) -> Option<Value> {
        let accepted = self.accepted.as_ref()?;
        let providers = accepted["providers"].as_array()?;
        let total = |key| {
            providers
                .iter()
                .filter_map(|provider| provider[key].as_u64())
                .sum::<u64>()
        };
        Some(
            json!({"revision":accepted["revision"],"tool":accepted["tool"],"by":accepted["by"],"accepted":accepted["accepted"],
            "behind_head":behind(accepted,head),"items":total("items"),"pins":total("pins"),"capabilities":total("capabilities")}),
        )
    }

    pub fn ratchets(&self, root: &Path, config: &Value) -> Vec<Value> {
        let receipt = self
            .receipts
            .iter()
            .rev()
            .find(|entry| entry["digest"]["ratchets"].is_array());
        config.as_object().into_iter().flatten().map(|(name,check)| {
            let mut row=json!({"name":name,"compare":check["compare"].as_str().unwrap_or("nonincreasing")});
            if let Some(receipt)=receipt {
                row["at"]=receipt["finished_at"].clone();
                if let Some(last)=receipt["digest"]["ratchets"].as_array().into_iter().flatten().find(|r|r["name"]==*name) {
                    for field in ["reading","baseline","status"] {
                        if let Some(value)=last.get(field) {row[field]=value.clone();}
                    }
                }
            }
            if row.get("baseline").is_none()
                && let Some(path)=check["baseline"].as_str()
                && let Ok(data)=fs::read(root.join(path))
                && let Ok(baseline)=serde_json::from_slice::<Value>(&data)
                && let Some(value)=baseline.get("value") {
                row["baseline"]=value.clone();
            }
            let series=self.series("ratchet",name);
            if let Some(latest)=series.last().filter(|latest|text(latest,"at")>text(&row,"at")) {
                row["reading"]=latest["value"].clone();
                row["at"]=latest["at"].clone();
                row.as_object_mut().unwrap().shift_remove("status");
            }
            row["values"]=json!(series.iter().map(|reading|&reading["value"]).collect::<Vec<_>>());
            row
        }).collect()
    }

    pub fn measures(&self, config: &Value) -> Vec<Value> {
        config.as_object().into_iter().flatten().map(|(name,measure)|{
            let series=self.series("measure",name);
            let values: Vec<_> = series.iter().map(|reading|&reading["value"]).collect();
            let mut row=json!({"name":name,"trend":sparkline(&values),"revisions":values.len(),"values":values});
            if let Some(unit)=measure.get("unit") {row["unit"]=unit.clone();}
            if let Some(first)=values.first() {row["first"]=(**first).clone();}
            if let Some(last)=values.last() {row["value"]=(**last).clone();}
            row
        }).collect()
    }

    fn series(&self, kind: &str, name: &str) -> Vec<&Value> {
        let mut by_revision = HashMap::new();
        for reading in self.readings.iter().filter(|reading| {
            reading["name"] == name
                && reading["value"].is_number()
                && (reading["kind"] == kind || (kind == "measure" && reading["kind"] == "metric"))
        }) {
            by_revision.insert(text(reading, "revision"), reading);
        }
        let mut entries: Vec<_> = by_revision.into_values().collect();
        entries.sort_by_key(|reading| text(reading, "at"));
        entries.drain(..entries.len().saturating_sub(12));
        entries
    }
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn behind(value: &Value, head: Option<&str>) -> bool {
    head.is_some_and(|head| !text(value, "revision").starts_with(head))
}

fn ndjson(path: &Path) -> Vec<Value> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

fn sparkline(values: &[&Value]) -> String {
    const BARS: [char; 8] = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
    let numbers: Vec<_> = values.iter().filter_map(|value| value.as_f64()).collect();
    let lo = numbers.iter().copied().fold(f64::INFINITY, f64::min);
    let hi = numbers.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    numbers
        .into_iter()
        .map(|value| {
            BARS[if lo == hi {
                3
            } else {
                (((value - lo) / (hi - lo)) * 7.0).round() as usize
            }]
        })
        .collect()
}
