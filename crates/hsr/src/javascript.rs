use regex::Regex;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

pub fn tests(source: &str) -> HashSet<String> {
    declared(source)
        .into_iter()
        .filter_map(|(name, disabled)| (!disabled).then_some(name))
        .collect()
}

/// Every test a file declares, with whether it is skipped, todo or otherwise disabled (the TypeScript hs's declaredTests).
pub fn declared(source: &str) -> HashMap<String, bool> {
    static CALL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\b(test|it|describe)((?:\.[A-Za-z][A-Za-z0-9_]*)*)\s*\(\s*").unwrap()
    });
    // What stands after the name and switches the test off, as node's runner has it: { skip: true }, { todo: "later" }. One that is reckoned is the run's to say.
    static OFF: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"^\s*,\s*\{[^{}]*?\b(?:skip|todo)["']?\s*:\s*(?:true\b|["'`][^"'`])"#).unwrap());
    let braces = brace_depth(source.as_bytes());
    let mut parents: Vec<(usize, String, bool)> = Vec::new();
    let mut tests = HashMap::new();
    for capture in CALL.captures_iter(source) {
        let whole = capture.get(0).unwrap();
        let Some(depth) = braces[whole.start()] else {
            continue;
        };
        // Receiver methods and identifier suffixes are not test declarations.
        if whole.start() > 0 && matches!(source.as_bytes()[whole.start() - 1], b'.' | b'$') {
            continue;
        }
        let modifiers = &capture[2];
        if modifiers.split('.').skip(1).any(|modifier| {
            !matches!(
                modifier,
                "skip" | "todo" | "fixme" | "failing" | "only" | "concurrent" | "serial" | "each" | "if" | "skipIf" | "todoIf" | "runIf"
            )
        }) {
            continue;
        }
        let mut offset = whole.end();
        // A condition comes before the name: test.skipIf(!built)("reads it", …). Whether it ran is the run's to say.
        if [".if", ".skipIf", ".todoIf", ".runIf"].iter().any(|form| modifiers.ends_with(form)) {
            let Some(end) = past_condition(source.as_bytes(), &braces, offset) else {
                continue;
            };
            offset = end;
        }
        let rows = if modifiers.ends_with(".each") {
            let Some((rows, end)) = literal_rows(source, offset) else {
                continue;
            };
            offset = end;
            Some(rows)
        } else {
            None
        };
        let Some((name, end)) = string_at(source, offset) else {
            continue;
        };
        parents.retain(|(parent, _, _)| *parent < depth);
        let disabled = parents.iter().any(|(_, _, disabled)| *disabled)
            || OFF.is_match(&source[end..])
            || modifiers
                .split('.')
                .any(|modifier| matches!(modifier, "skip" | "todo" | "fixme" | "failing"));
        if &capture[1] == "describe" {
            parents.push((depth, name, disabled));
            continue;
        }
        let prefix = parents
            .iter()
            .map(|(_, name, _)| name.as_str())
            .collect::<Vec<_>>();
        if let Some(rows) = rows {
            for row in rows {
                let title = interpolate(&name, &row);
                let full = prefix
                    .iter()
                    .copied()
                    .chain([title.as_str()])
                    .collect::<Vec<_>>()
                    .join(" > ");
                tests.insert(full, disabled);
            }
        } else {
            let full = prefix
                .iter()
                .copied()
                .chain([name.as_str()])
                .collect::<Vec<_>>()
                .join(" > ");
            tests.insert(full, disabled);
        }
    }
    tests
}

/// From inside a condition's parentheses to the first character of the name after them.
fn past_condition(source: &[u8], braces: &[Option<usize>], mut index: usize) -> Option<usize> {
    let mut open = 1;
    while open > 0 {
        let byte = *source.get(index)?;
        if braces[index].is_some() {
            open += match byte {
                b'(' => 1,
                b')' => -1,
                _ => 0,
            };
        }
        index += 1;
    }
    let blank = |from: usize| source[from..].iter().position(|byte| !byte.is_ascii_whitespace()).map(|n| from + n);
    let call = blank(index)?;
    (source[call] == b'(').then(|| blank(call + 1))?
}

/// How many braces enclose each place in the code; None in a comment, a string, a regular expression and a template's text.
/// What a template computes is code, and may hold templates of its own (NS-870). A quote with no end on its line is a
/// character: the apostrophe of a text in JSX.
fn brace_depth(source: &[u8]) -> Vec<Option<usize>> {
    let mut marks = vec![None; source.len()];
    let mut templates: Vec<usize> = Vec::new();
    let mut depth = 0usize;
    let mut index = 0;
    while index < source.len() {
        let next = source.get(index + 1).copied();
        match (source[index], next) {
            (b'/', Some(b'/')) => {
                index = source[index + 2..]
                    .iter()
                    .position(|&byte| byte == b'\n')
                    .map_or(source.len(), |found| index + 2 + found);
                continue;
            }
            (b'/', Some(b'*')) => {
                index = source[index + 2..]
                    .windows(2)
                    .position(|part| part == b"*/")
                    .map_or(source.len(), |found| index + 4 + found);
                continue;
            }
            (b'/', _) if regex_context(&source[..index]) => {
                if let Some(end) = regex_end(source, index) {
                    index = end;
                    continue;
                }
                marks[index] = Some(depth);
            }
            (b'`', _) => {
                index = template_text(source, index + 1, &mut templates, &mut depth);
                continue;
            }
            (b'\'' | b'"', _) => {
                index = end_quote(source, index)
                    .filter(|&end| !source[index..end].contains(&b'\n'))
                    .unwrap_or(index + 1);
                continue;
            }
            (b'{', _) => {
                marks[index] = Some(depth);
                depth += 1;
            }
            (b'}', _) => {
                depth = depth.saturating_sub(1);
                if templates.last() == Some(&depth) {
                    templates.pop();
                    index = template_text(source, index + 1, &mut templates, &mut depth);
                    continue;
                }
                marks[index] = Some(depth);
            }
            _ => marks[index] = Some(depth),
        }
        index += 1;
    }
    marks
}

/// The end of a template's text from here: past its closing quote, or past the `${` that opens code again.
fn template_text(source: &[u8], mut index: usize, templates: &mut Vec<usize>, depth: &mut usize) -> usize {
    while let Some(&byte) = source.get(index) {
        match byte {
            b'\\' => index += 1,
            b'`' => return index + 1,
            b'$' if source.get(index + 1) == Some(&b'{') => {
                templates.push(*depth);
                *depth += 1;
                return index + 2;
            }
            _ => {}
        }
        index += 1;
    }
    source.len()
}

// A slash in an expression-start position can open a regular expression.
fn regex_context(before: &[u8]) -> bool {
    let before = before.trim_ascii_end();
    let Some(&last) = before.last() else {
        return true;
    };
    if b"([{,;=!:?&|+-*%^~<>".contains(&last) {
        return true;
    }
    let word_start = before
        .iter()
        .rposition(|byte| !byte.is_ascii_alphanumeric() && !matches!(byte, b'_' | b'$'))
        .map_or(0, |index| index + 1);
    matches!(
        &before[word_start..],
        b"return" | b"throw" | b"case" | b"yield" | b"typeof" | b"void" | b"delete"
    )
}

fn regex_end(source: &[u8], start: usize) -> Option<usize> {
    let mut in_class = false;
    let mut index = start + 1;
    while let Some(&byte) = source.get(index) {
        match byte {
            b'\n' | b'\r' => return None,
            b'\\' => index += 1,
            b'[' => in_class = true,
            b']' => in_class = false,
            b'/' if !in_class => return Some(index + 1),
            _ => {}
        }
        index += 1;
    }
    None
}

fn end_quote(bytes: &[u8], start: usize) -> Option<usize> {
    let quote = bytes[start];
    let mut index = start + 1;
    while let Some(&byte) = bytes.get(index) {
        if byte == quote {
            return Some(index + 1);
        }
        index += if byte == b'\\' { 2 } else { 1 };
    }
    None
}

fn string_at(source: &str, offset: usize) -> Option<(String, usize)> {
    let bytes = source.as_bytes();
    if !matches!(*bytes.get(offset)?, b'\'' | b'"' | b'`') {
        return None;
    }
    let end = end_quote(bytes, offset)?;
    let mut chars = source[offset + 1..end - 1].chars();
    let mut name = String::new();
    while let Some(ch) = chars.next() {
        name.push(if ch == '\\' { chars.next()? } else { ch });
    }
    Some((name, end))
}

fn literal_rows(source: &str, offset: usize) -> Option<(Vec<Vec<Value>>, usize)> {
    let bytes = source.as_bytes();
    if bytes.get(offset) != Some(&b'[') {
        return None;
    }
    let mut depth = 0usize;
    let mut index = offset;
    let mut normalized = String::new();
    let mut begin = index;
    loop {
        match *bytes.get(index)? {
            b'\'' => {
                normalized.push_str(&source[begin..index]);
                let (text, end) = string_at(source, index)?;
                normalized.push_str(&serde_json::to_string(&text).ok()?);
                begin = end;
                index = end;
                continue;
            }
            b'"' => {
                index = end_quote(bytes, index)?;
                continue;
            }
            b'[' => depth += 1,
            b']' => {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            _ => {}
        }
        index += 1;
    }
    normalized.push_str(&source[begin..=index]);
    let rest = source[index + 1..].trim_start();
    let rest = rest
        .strip_prefix("as const")
        .unwrap_or(rest)
        .trim_start()
        .strip_prefix(')')?
        .trim_start();
    let name = rest.strip_prefix('(')?.trim_start();
    let offset = source.len() - name.len();
    let rows: Vec<Value> = serde_json::from_str(&normalized).ok()?;
    Some((
        rows.into_iter()
            .map(|row| match row {
                Value::Array(values) => values,
                other => vec![other],
            })
            .collect(),
        offset,
    ))
}

fn interpolate(name: &str, values: &[Value]) -> String {
    static SLOT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"%[idsfpj#]").unwrap());
    let mut values = values.iter();
    SLOT.replace_all(name, |_: &regex::Captures<'_>| match values.next() {
        Some(Value::String(text)) => text.clone(),
        Some(value) => value.to_string(),
        None => "undefined".to_owned(),
    })
    .into_owned()
}

#[cfg(test)]
mod tests {

    #[test]
    fn regex_literals_do_not_break_describe_scope() {
        let names = super::tests(
            r#"
            describe("journeys", () => {
              test("first", () => {
                expect(text).toMatch(/OR-1 .* 3 steps, 1 a person's decision/);
                expect(text).toMatch(/[/{}]describe("fake", () => {})/);
                expect(6 / 2).toBe(3);
              });
              test("next journey", () => {});
            });
            test("outside", () => {});
        "#,
        );
        assert_eq!(
            names,
            ["journeys > first", "journeys > next journey", "outside"]
                .into_iter()
                .map(str::to_owned)
                .collect()
        );
    }

    #[test]
    fn a_template_in_a_template_hides_no_test() {
        let names = super::declared(
            r#"
            describe("a map", () => {
              const map = `# Map\n${ROWS.map((r) => `- \`${r}\` it's {${r}\n`).join("")} test("text", () => {})`;
              test("is read", () => {});
            });
            const page = <p>it's here</p>;
            test("outside", () => {});
        "#,
        );
        let mut names: Vec<_> = names.into_keys().collect();
        names.sort();
        assert_eq!(names, ["a map > is read", "outside"]);
    }

    #[test]
    fn an_option_that_switches_a_test_off_is_read() {
        let names = super::declared(
            r#"
            test("a", { skip: true }, () => {});
            test("b", { timeout: 5, todo: "later" }, () => {});
            describe("c", { skip: 'no lamp' }, () => { it("in it", () => {}); });
            test("on", { skip: false }, () => {});
            test("when", { skip: !built }, () => {});
            test("body", () => { const o = { skip: true }; });
        "#,
        );
        let mut off: Vec<_> = names.into_iter().filter(|(_, disabled)| *disabled).map(|(name, _)| name).collect();
        off.sort();
        assert_eq!(off, ["a", "b", "c > in it"]);
    }

    #[test]
    fn a_condition_before_the_name_hides_no_test() {
        let names = super::declared(
            r#"
            describe.skipIf(!built("x)"))("group", () => { test("in it", () => {}); });
            test.skipIf(process.platform === "win32")("alone", () => {});
            test.if(ok(1, (2)))("when", () => {});
            it.todoIf(a)(`later`, () => {});
            test.skipIf(a)(named, () => {});
        "#,
        );
        assert!(names.values().all(|disabled| !disabled));
        let mut names: Vec<_> = names.into_keys().collect();
        names.sort();
        assert_eq!(names, ["alone", "group > in it", "later", "when"]);
    }

    #[test]
    fn literal_parameter_rows_keep_nested_names_and_skip_state() {
        let source = r#"
            describe("outer", () => {
                it.each([
                    [1280, 'wide'],
                    [390, "small"]
                ] as const)("at %i: %s loads", () => {});
                describe.skip("disabled", () => {
                    it("does not run", () => {});
                });
                // it("comment", () => {});
                const text = 'test("string", () => {})';
            });
            it("outside", () => {});
        "#;
        let names = super::tests(source);
        assert_eq!(
            names,
            [
                "outer > at 1280: wide loads",
                "outer > at 390: small loads",
                "outside"
            ]
            .into_iter()
            .map(str::to_owned)
            .collect()
        );
    }
}
