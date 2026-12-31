// Selectors (packages/lang/src/select.ts), as `where` of a stream, an epic or a mission's scope read them. Any word this
// does not read exactly as the TypeScript does (an ordered comparison of words, a number only JavaScript reads) is an
// Unsupported, and the caller hands the command over.

use crate::register::Item;
use serde_json::Value;

/// A selector this cannot read exactly as the TypeScript does. When `said`, it is a fault the TypeScript words (a selector
/// that does not parse, a field items lack) and `why` is its exact message, which lint prints (NS-621); otherwise the
/// caller hands the command over.
#[derive(Debug)]
pub struct Unsupported {
    pub why: String,
    pub said: bool,
}

type Parsed<T> = Result<T, Unsupported>;

fn unsupported<T>(why: impl Into<String>) -> Parsed<T> {
    Err(Unsupported { why: why.into(), said: false })
}

fn said<T>(message: String) -> Parsed<T> {
    Err(Unsupported { why: message, said: true })
}

/// JavaScript's `text.trim().slice(0, 20)`; None where this cannot be exact (a character Rust and JavaScript trim differently,
/// or a cut inside a surrogate pair).
fn js_head(text: &str) -> Option<String> {
    if text.contains(['\u{85}', '\u{feff}']) {
        return None;
    }
    let units: Vec<u16> = text.trim().encode_utf16().take(20).collect();
    String::from_utf16(&units).ok()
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

fn cannot_read<T>(rest: &[char]) -> Parsed<T> {
    match js_head(&rest.iter().collect::<String>()) {
        Some(head) => said(format!("selector: cannot read \"{head}\"")),
        None => unsupported("unreadable selector"),
    }
}

fn tokens(src: &str) -> Parsed<Vec<String>> {
    if src.contains(['\u{85}', '\u{feff}']) {
        return unsupported("a space only one of the two reads");
    }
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
        } else if matches!(c, '"' | '\'') {
            let Some(end) = chars[at + 1..].iter().position(|x| *x == c) else {
                return cannot_read(&chars[at..]);
            };
            out.push(format!("{MARK}{}", chars[at + 1..at + 1 + end].iter().collect::<String>()));
            at += end + 2;
        } else {
            let start = at;
            while at < chars.len() && !chars[at].is_whitespace() && !matches!(chars[at], '(' | ')' | ',' | '=' | '<' | '>' | '!' | '~' | '"') {
                at += 1;
            }
            if at == start {
                return cannot_read(&chars[at..]);
            }
            out.push(chars[start..at].iter().collect());
        }
    }
    Ok(out)
}

struct Parser<'a> {
    src: &'a str,
    t: Vec<String>,
    k: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&str> {
        self.t.get(self.k).map(String::as_str)
    }
    fn word(&self) -> Option<String> {
        self.peek().map(str::to_lowercase)
    }
    fn next(&mut self) -> Parsed<String> {
        let token = self.t.get(self.k).cloned();
        self.k += 1;
        token.map_or_else(|| said(format!("selector: \"{}\" ends too soon", self.src)), Ok)
    }
    fn value(&mut self) -> Parsed<String> {
        let v = self.next()?;
        if matches!(v.as_str(), "(" | ")" | ",") {
            return said(format!("selector: expected a value, found \"{v}\""));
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
                return said(format!("selector: a \"(\" is not closed in \"{}\"", self.src));
            }
            return Ok(e);
        }
        let field = self.value()?.to_lowercase();
        let op = self.next()?;
        if op.to_lowercase() == "in" {
            if self.next()? != "(" {
                return said(format!("selector: \"{field} in\" needs a list: {field} in (a, b)"));
            }
            let mut values = vec![self.value()?];
            while self.peek() == Some(",") {
                self.next()?;
                values.push(self.value()?);
            }
            if self.next()? != ")" {
                return said(format!("selector: the list after \"{field} in\" is not closed"));
            }
            return Ok(Node::In { field, values });
        }
        if !["=", "!=", "<", "<=", ">", ">=", "~"].contains(&op.as_str()) {
            return said(format!("selector: \"{op}\" is not a comparison (= != < <= > >= ~ in)"));
        }
        Ok(Node::Cmp { field, cmp: op, value: self.value()? })
    }
}

pub fn parse(src: &str) -> Parsed<Node> {
    let mut p = Parser { src, t: tokens(src)?, k: 0 };
    let tree = p.or()?;
    if p.k < p.t.len() {
        let token = &p.t[p.k];
        return said(format!("selector: unexpected \"{}\" in \"{src}\"", token.strip_prefix(MARK).unwrap_or(token)));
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
        "said", "disposition", "since", "needs", "tags", "line", "facet", "tag", "issue", "stream", "epic",
    ]
    .into_iter()
    .filter(|f| !inside || !matches!(*f, "stream" | "epic"))
    .collect()
}

/// A selector over items, parsed once; a field outside the known ones is an error the TypeScript words (register.ts itemSelector).
/// `inside`: a stream's or an epic's own `where`, which may not read `stream` or `epic`.
pub fn selector(src: &str, inside: bool) -> Parsed<Node> {
    selector_in(src, inside.then_some("stream"))
}

/// As `selector`, naming what the selector sits in ("stream" or "epic") for the words of an error.
pub fn selector_in(src: &str, inside: Option<&str>) -> Parsed<Node> {
    let tree = parse(src)?;
    let mut used = Vec::new();
    fields_of(&tree, &mut used);
    let known = known(inside.is_some());
    if let Some(bad) = used.iter().find(|f| !known.contains(&f.as_str())) {
        return match inside {
            Some(inside) if matches!(bad.as_str(), "stream" | "epic") => said(format!(
                "selector: a {inside}'s where cannot use \"{bad}\" (streams and epics are what selectors pick, not what they read): \"{src}\""
            )),
            _ => said(format!("no field \"{bad}\"; the fields are {}", known.join(", "))),
        };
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
    if t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'-')) {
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

/// select.ts PROSE: fields that hold sentences, where the last word of "a/b" does not stand for it.
const PROSE: [&str; 10] = ["what", "said", "claim", "title", "subject", "text", "says", "why", "fault", "description"];

fn compare(field: &str, have: &str, cmp: &str, want: &str) -> Parsed<bool> {
    let (h, w) = (norm(have), norm(want));
    let equal = || h == w || (!PROSE.contains(&field) && h.contains('/') && h.rsplit('/').next() == Some(w.as_str()));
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
                    if compare(field, h, "=", x)? {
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
                    if !compare(field, h, "!=", value)? {
                        return Ok(false);
                    }
                }
                true
            } else {
                for h in &held {
                    if compare(field, h, cmp, value)? {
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

/// register.ts issuesIn: the number of each `issue #14` the words name, in order, once. An ASCII word character before it is not a boundary.
fn issues_in(what: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    let lower = what.to_ascii_lowercase();
    for (at, word) in lower.match_indices("issue #") {
        let inside = lower[..at].bytes().next_back().is_some_and(|b| b.is_ascii_alphanumeric() || b == b'_');
        let rest = &lower[at + word.len()..];
        let number = &rest[..rest.bytes().take_while(u8::is_ascii_digit).count()];
        if !inside && !number.is_empty() && !found.iter().any(|n| n == number) {
            found.push(number.to_owned());
        }
    }
    found
}

/// An item's fields as a selector reads them, apart from `stream` and `epic` (epics.ts baseFields).
pub fn base_field(item: &Item, health: &Value, field: &str) -> Field {
    let one = |v: &str| Field::One(v.to_owned());
    let opt = |v: &Option<String>| v.as_deref().map_or(Field::Unset, |v| Field::One(v.to_owned()));
    match field {
        "facet" => facet(item, health).map_or(Field::Unset, |f| Field::One(f.to_owned())),
        "tag" | "tags" => Field::Many(item.tags.clone()),
        "issue" => Field::Many(issues_in(&item.what)),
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

    #[test]
    fn an_item_names_the_issues_it_came_from() {
        assert_eq!(issues_in("One (issue #14), Issue #3 and issue #14; subissue #9, issue #x"), ["14", "3"]);
    }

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

    // NS-1065: SQL's quotes are quotes; read as part of the value they matched nothing, and nothing said so.
    #[test]
    fn single_quotes_hold_a_value_and_an_apostrophe_is_part_of_a_word() {
        let holds = |src: &str, value: &str| {
            let tree = selector(src, false).unwrap_or_else(|_| panic!("{src}: not read"));
            matches(&tree, &|_| Field::One(value.to_owned())).unwrap_or(false)
        };
        for src in ["state = 'open'", "state = \"open\"", "state = open", "state in ('open', 'held')"] {
            assert!(holds(src, "open"), "{src}");
            assert!(!holds(src, "closed"), "{src}");
        }
        assert!(holds("what ~ 'this and that'", "of this and that"));
        assert!(holds("what ~ don't", "why don't we"));
        assert!(holds("what ~ \"a 'b' c\"", "a 'b' c"));
    }

    fn said(src: &str, inside: Option<&str>) -> String {
        let error = selector_in(src, inside).err().unwrap();
        assert!(error.said, "{src}: not worded");
        error.why
    }

    // NS-621: a selector that fails is worded as packages/lang/src/select.ts and register.ts itemSelector word it.
    #[test]
    fn a_failing_selector_is_worded_as_the_typescript_words_it() {
        assert_eq!(said("", None), "selector: \"\" ends too soon");
        assert_eq!(said("kind =", None), "selector: \"kind =\" ends too soon");
        assert_eq!(said("kind = ,", None), "selector: expected a value, found \",\"");
        assert_eq!(said("(kind = x y", None), "selector: a \"(\" is not closed in \"(kind = x y\"");
        assert_eq!(said("(kind = x", None), "selector: \"(kind = x\" ends too soon");
        assert_eq!(said("kind in x", None), "selector: \"kind in\" needs a list: kind in (a, b)");
        assert_eq!(said("kind in (a, b c", None), "selector: the list after \"kind in\" is not closed");
        assert_eq!(said("kind is x", None), "selector: \"is\" is not a comparison (= != < <= > >= ~ in)");
        assert_eq!(said("kind = x y", None), "selector: unexpected \"y\" in \"kind = x y\"");
        assert_eq!(said("what ~ \"open", None), "selector: cannot read \"\"open\"");
        assert_eq!(said("what ~ 'open", None), "selector: cannot read \"'open\"");
        assert_eq!(said("kind ! x", None), "selector: cannot read \"! x\"");
        assert!(said("colour = red", None).starts_with("no field \"colour\"; the fields are id, what, kind"));
        assert_eq!(
            said("stream = a", Some("epic")),
            "selector: a epic's where cannot use \"stream\" (streams and epics are what selectors pick, not what they read): \"stream = a\""
        );
        assert!(selector_in("stream = a", None).is_ok());
    }
}
