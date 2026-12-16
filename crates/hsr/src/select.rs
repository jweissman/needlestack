// Selectors (packages/lang/src/select.ts), as `where` of a stream, an epic or a mission's scope read them. Any word this
// does not read exactly as the TypeScript does (an ordered comparison of words, a number only JavaScript reads) is an
// Unsupported, and the caller hands the command over.

use crate::register::Item;
use serde_json::Value;

#[derive(Debug)]
pub struct Unsupported(#[allow(dead_code)] pub String);

type Parsed<T> = Result<T, Unsupported>;

fn unsupported<T>(why: impl Into<String>) -> Parsed<T> {
    Err(Unsupported(why.into()))
}

pub enum Node {
    Or(Box<Node>, Box<Node>),
    And(Box<Node>, Box<Node>),
    Not(Box<Node>),
    Cmp { field: String, cmp: String, value: String },
    In { field: String, values: Vec<String> },
}

/// A field's value as a selector reads it: unset, one word, or several.
pub enum Field {
    Unset,
    One(String),
    Many(Vec<String>),
}

const MARK: char = '\u{0}';

fn tokens(src: &str) -> Parsed<Vec<String>> {
    let chars: Vec<char> = src.chars().collect();
    let mut out = Vec::new();
    let mut at = 0;
    while at < chars.len() {
        while at < chars.len() && chars[at].is_whitespace() {
            at += 1;
        }
        if at >= chars.len() {
            break;
        }
        let c = chars[at];
        if matches!(c, '(' | ')' | ',') {
            out.push(c.to_string());
            at += 1;
        } else if matches!(c, '<' | '>' | '!') && chars.get(at + 1) == Some(&'=') {
            out.push(format!("{c}="));
            at += 2;
        } else if matches!(c, '=' | '<' | '>' | '~') {
            out.push(c.to_string());
            at += 1;
        } else if c == '"' {
            let Some(end) = chars[at + 1..].iter().position(|x| *x == '"') else {
                return unsupported("unclosed quote");
            };
            out.push(format!("{MARK}{}", chars[at + 1..at + 1 + end].iter().collect::<String>()));
            at += end + 2;
        } else {
            let start = at;
            while at < chars.len() && !chars[at].is_whitespace() && !matches!(chars[at], '(' | ')' | ',' | '=' | '<' | '>' | '!' | '~' | '"') {
                at += 1;
            }
            if at == start {
                return unsupported("unreadable selector");
            }
            out.push(chars[start..at].iter().collect());
        }
    }
    Ok(out)
}

struct Parser {
    t: Vec<String>,
    k: usize,
}

impl Parser {
    fn peek(&self) -> Option<&str> {
        self.t.get(self.k).map(String::as_str)
    }
    fn word(&self) -> Option<String> {
        self.peek().map(str::to_lowercase)
    }
    fn next(&mut self) -> Parsed<String> {
        let token = self.t.get(self.k).cloned();
        self.k += 1;
        token.map_or_else(|| unsupported("ends too soon"), Ok)
    }
    fn value(&mut self) -> Parsed<String> {
        let v = self.next()?;
        if matches!(v.as_str(), "(" | ")" | ",") {
            return unsupported("expected a value");
        }
        Ok(v.strip_prefix(MARK).map(str::to_owned).unwrap_or(v))
    }
    fn or(&mut self) -> Parsed<Node> {
        let mut left = self.and()?;
        while self.word().as_deref() == Some("or") {
            self.next()?;
            left = Node::Or(Box::new(left), Box::new(self.and()?));
        }
        Ok(left)
    }
    fn and(&mut self) -> Parsed<Node> {
        let mut left = self.unary()?;
        while self.word().as_deref() == Some("and") {
            self.next()?;
            left = Node::And(Box::new(left), Box::new(self.unary()?));
        }
        Ok(left)
    }
    fn unary(&mut self) -> Parsed<Node> {
        if self.word().as_deref() == Some("not") {
            self.next()?;
            return Ok(Node::Not(Box::new(self.unary()?)));
        }
        if self.peek() == Some("(") {
            self.next()?;
            let e = self.or()?;
            if self.next()? != ")" {
                return unsupported("a ( is not closed");
            }
            return Ok(e);
        }
        let field = self.value()?.to_lowercase();
        let op = self.next()?;
        if op.to_lowercase() == "in" {
            if self.next()? != "(" {
                return unsupported("in needs a list");
            }
            let mut values = vec![self.value()?];
            while self.peek() == Some(",") {
                self.next()?;
                values.push(self.value()?);
            }
            if self.next()? != ")" {
                return unsupported("the list is not closed");
            }
            return Ok(Node::In { field, values });
        }
        if !["=", "!=", "<", "<=", ">", ">=", "~"].contains(&op.as_str()) {
            return unsupported("not a comparison");
        }
        Ok(Node::Cmp { field, cmp: op, value: self.value()? })
    }
}

pub fn parse(src: &str) -> Parsed<Node> {
    let mut p = Parser { t: tokens(src)?, k: 0 };
    let tree = p.or()?;
    if p.k < p.t.len() {
        return unsupported("unexpected token");
    }
    Ok(tree)
}

fn fields_of(node: &Node, out: &mut Vec<String>) {
    match node {
        Node::Or(a, b) | Node::And(a, b) => {
            fields_of(a, out);
            fields_of(b, out);
        }
        Node::Not(a) => fields_of(a, out),
        Node::Cmp { field, .. } | Node::In { field, .. } => out.push(field.clone()),
    }
}

/// Every field an item can have, as a selector reads it (ITEM_FIELDS); `inside` leaves out stream and epic.
fn known(inside: bool) -> Vec<&'static str> {
    [
        "id", "what", "kind", "state", "pri", "section", "source", "capability", "initiative", "owner", "severity", "impact", "proof",
        "said", "disposition", "since", "needs", "tags", "line", "facet", "tag", "stream", "epic",
    ]
    .into_iter()
    .filter(|f| !inside || !matches!(*f, "stream" | "epic"))
    .collect()
}

/// A selector over items, parsed once; a field outside the known ones is Unsupported (the TypeScript says so in words).
/// `inside`: a stream's or an epic's own `where`, which may not read `stream` or `epic`.
pub fn selector(src: &str, inside: bool) -> Parsed<Node> {
    let tree = parse(src)?;
    let mut used = Vec::new();
    fields_of(&tree, &mut used);
    let known = known(inside);
    if used.iter().any(|f| !known.contains(&f.as_str())) {
        return unsupported("unknown field");
    }
    Ok(tree)
}

fn norm(s: &str) -> String {
    let lower = s.to_lowercase();
    lower.strip_prefix('#').map(str::to_owned).unwrap_or(lower)
}

/// JavaScript's Number(text) for the words a selector meets; None when it is NaN, Unsupported for a form only JavaScript reads.
fn number(text: &str) -> Parsed<Option<f64>> {
    let t = text.trim();
    if t.is_empty() {
        return Ok(Some(0.0));
    }
    if t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'+')) {
        return Ok(t.parse::<f64>().ok());
    }
    if t.bytes().any(|b| b.is_ascii_digit()) {
        return unsupported("a number written in a form only JavaScript reads");
    }
    Ok(None)
}

fn priority(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    (b.len() == 2 && (b[0] == b'p' || b[0] == b'P') && b[1].is_ascii_digit()).then(|| f64::from(b[1] - b'0'))
}

fn compare(have: &str, cmp: &str, want: &str) -> Parsed<bool> {
    let (h, w) = (norm(have), norm(want));
    let equal = || h == w || (h.contains('/') && h.rsplit('/').next() == Some(w.as_str()));
    Ok(match cmp {
        "~" => h.contains(&w),
        "=" => equal(),
        "!=" => !equal(),
        _ => {
            let num = |s: &str| -> Parsed<Option<f64>> { priority(s).map_or_else(|| number(s), |p| Ok(Some(p))) };
            let (Some(a), Some(b)) = (num(&h)?, num(&w)?) else {
                return unsupported("an ordered comparison of words");
            };
            let d = a - b;
            match cmp {
                "<" => d < 0.0,
                "<=" => d <= 0.0,
                ">" => d > 0.0,
                _ => d >= 0.0,
            }
        }
    })
}

pub fn matches(node: &Node, get: &dyn Fn(&str) -> Field) -> Parsed<bool> {
    let have = |field: &str| -> Vec<String> {
        match get(field) {
            Field::Unset => vec![],
            Field::One(v) => vec![v],
            Field::Many(vs) => vs,
        }
    };
    Ok(match node {
        Node::Or(a, b) => matches(a, get)? || matches(b, get)?,
        Node::And(a, b) => matches(a, get)? && matches(b, get)?,
        Node::Not(a) => !matches(a, get)?,
        Node::In { field, values } => {
            let held: Vec<String> = have(field).iter().map(|h| norm(h)).collect();
            for x in values {
                for h in &held {
                    if compare(h, "=", x)? {
                        return Ok(true);
                    }
                }
            }
            false
        }
        Node::Cmp { field, cmp, value } => {
            let held = have(field);
            if cmp == "!=" {
                for h in &held {
                    if !compare(h, "!=", value)? {
                        return Ok(false);
                    }
                }
                true
            } else {
                for h in &held {
                    if compare(h, cmp, value)? {
                        return Ok(true);
                    }
                }
                false
            }
        }
    })
}

const KINDS: [(&str, &[&str]); 3] = [("defects", &["defect", "friction", "bug"]), ("features", &["feature", "requirement"]), ("debt", &["debt"])];
const TAGS: [(&str, &[&str]); 3] = [
    ("defects", &["bug", "defect", "friction"]),
    ("features", &["feature"]),
    ("debt", &["debt", "techdebt", "tech-debt", "refactor", "cleanup"]),
];

/// facets.ts facetOf: by kind first ([health] may redeclare the kinds), then by hashtag.
fn facet(item: &Item, health: &Value) -> Option<&'static str> {
    for (name, kinds) in KINDS {
        let held = match health.get(name).and_then(Value::as_array) {
            Some(list) => list.iter().any(|k| k.as_str() == Some(item.kind.as_str())),
            None => kinds.contains(&item.kind.as_str()),
        };
        if held {
            return Some(name);
        }
    }
    let tags: Vec<String> = item
        .tags
        .iter()
        .map(|t| t.to_lowercase().trim_start_matches('#').rsplit('/').next().unwrap_or("").to_owned())
        .collect();
    TAGS.iter().find(|(_, words)| tags.iter().any(|t| words.contains(&t.as_str()))).map(|(name, _)| *name)
}

/// An item's fields as a selector reads them, apart from `stream` and `epic` (epics.ts baseFields).
pub fn base_field(item: &Item, health: &Value, field: &str) -> Field {
    let one = |v: &str| Field::One(v.to_owned());
    let opt = |v: &Option<String>| v.as_deref().map_or(Field::Unset, |v| Field::One(v.to_owned()));
    match field {
        "facet" => facet(item, health).map_or(Field::Unset, |f| Field::One(f.to_owned())),
        "tag" | "tags" => Field::Many(item.tags.clone()),
        "needs" => Field::Many(item.needs.clone()),
        "id" => one(&item.id),
        "what" => one(&item.what),
        "kind" => one(&item.kind),
        "state" => one(&item.state),
        "pri" => one(&item.pri),
        "section" => one(&item.section),
        "source" => one(&item.source),
        "capability" => opt(&item.capability),
        "initiative" => opt(&item.initiative),
        "owner" => opt(&item.owner),
        "severity" => opt(&item.severity),
        "impact" => opt(&item.impact),
        "proof" => opt(&item.proof),
        "said" => opt(&item.said),
        "disposition" => opt(&item.disposition),
        "since" => opt(&item.since),
        _ => Field::Unset,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picks(src: &str, fields: &[(&str, &str)]) -> bool {
        let tree = selector(src, false).unwrap();
        matches(&tree, &|f| fields.iter().find(|(k, _)| *k == f).map_or(Field::Unset, |(_, v)| Field::One((*v).to_owned()))).unwrap()
    }

    // NS-613: the selector reads as packages/lang/src/select.ts does.
    #[test]
    fn a_selector_reads_like_the_typescript_one() {
        let f = [("capability", "pals"), ("pri", "P1"), ("what", "Input handling")];
        assert!(picks("capability in (pals, page) or tag = ux", &f));
        assert!(picks("pri <= P1 and not state = held", &f));
        assert!(picks("what ~ \"input\"", &f));
        assert!(!picks("pri < P1", &f));
        assert!(picks("owner != agent", &f));
        assert!(selector("nope = 1", false).is_err());
        assert!(selector("stream = a", true).is_err());
        assert!(selector("pri =", false).is_err());
    }

    #[test]
    fn an_ordered_comparison_of_words_is_not_guessed() {
        let tree = selector("what > apple", false).unwrap();
        assert!(matches(&tree, &|_| Field::One("zebra".to_owned())).is_err());
    }
}
