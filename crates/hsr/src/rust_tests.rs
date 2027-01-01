//! The tests a Rust file declares, by its modules and the function (NS-1161); apps/haystack/src/rust-tests.ts reads a file the same way.
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;

/// The code alone: each comment (they nest), string, raw string and character is a space. A lifetime is code.
fn code(source: &str) -> String {
    let s: Vec<char> = source.chars().collect();
    let at = |i: usize| s.get(i).copied().unwrap_or('\0');
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let mut text = String::with_capacity(source.len());
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        let from = i;
        if c == '/' && at(i + 1) == '/' {
            while i < s.len() && s[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && at(i + 1) == '*' {
            let mut open = 1;
            i += 2;
            while open > 0 && i < s.len() {
                match (s[i], at(i + 1)) {
                    ('/', '*') => (open, i) = (open + 1, i + 2),
                    ('*', '/') => (open, i) = (open - 1, i + 2),
                    _ => i += 1,
                }
            }
        } else if c == '"' {
            i += 1;
            while i < s.len() && s[i] != '"' {
                i += if s[i] == '\\' { 2 } else { 1 };
            }
            i += 1;
        } else if c == '\'' && (at(i + 1) == '\\' || (at(i + 1) != '\'' && at(i + 2) == '\'')) {
            i += if at(i + 1) == '\\' { 3 } else { 2 };
            while i < s.len() && s[i] != '\'' && s[i] != '\n' {
                i += 1;
            }
            i += 1;
        } else if c == 'r' && (i == 0 || !word(s[i - 1]) || matches!(s[i - 1], 'b' | 'c')) {
            let hashes = s[i + 1..].iter().take_while(|c| **c == '#').count();
            if at(i + 1 + hashes) == '"' {
                i += hashes + 2;
                while i < s.len() && !(s[i] == '"' && (1..=hashes).all(|k| at(i + k) == '#')) {
                    i += 1;
                }
                i += hashes + 1;
            }
        }
        if i == from {
            text.push(c);
            i += 1;
        } else {
            text.push(' ');
        }
    }
    text
}

static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"#!?\s*\[[^\]]*\]|\bmod\s+(?:r#)?(\w+)\s*\{|\bfn\s+(?:r#)?(\w+)|[{};]").unwrap()
});
static TEST: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^#\s*\[\s*(?:(?:\w+\s*::\s*)*test\b|(?:\w+\s*::\s*)*(?:rstest|test_case)\b)").unwrap()
});
static IGNORED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^#\s*\[\s*ignore\b").unwrap());

/// Those that are switched on.
pub fn tests(source: &str) -> HashSet<String> {
    let code = code(source);
    let mut out = HashSet::new();
    let mut mods: Vec<(&str, i32)> = Vec::new();
    let mut depth = 0;
    let mut marks: Vec<&str> = Vec::new();
    for m in TOKEN.captures_iter(&code) {
        let token = &m[0];
        if token.starts_with('#') {
            marks.push(m.get(0).unwrap().as_str());
            continue;
        }
        if let Some(name) = m.get(1) {
            mods.push((name.as_str(), depth));
            depth += 1;
        } else if let Some(name) = m.get(2) {
            if marks.iter().any(|m| TEST.is_match(m)) && !marks.iter().any(|m| IGNORED.is_match(m)) {
                let path: Vec<_> = mods.iter().map(|(name, _)| *name).chain([name.as_str()]).collect();
                out.insert(path.join(" > "));
            }
        } else if token == "{" {
            depth += 1;
        } else if token == "}" {
            depth -= 1;
            if mods.last().is_some_and(|(_, at)| *at == depth) {
                mods.pop();
            }
        }
        marks.clear();
    }
    out
}

/// Whether these have the test a promise names: whole, or by the end of it, as cargo says it (`tests::adds_two`) or by its function.
pub fn has(tests: &HashSet<String>, named: &str) -> bool {
    let named = named.replace("::", " > ");
    tests.iter().any(|t| *t == named || t.ends_with(&format!(" > {named}")))
}

#[cfg(test)]
mod reads {
    use super::*;

    #[test]
    fn a_file_as_the_typescript_hs_reads_it() {
        let found = tests(include_str!("../../../test/rust-tests.txt"));
        let mut found: Vec<_> = found.iter().map(String::as_str).collect();
        found.sort_unstable();
        assert_eq!(found, ["in_a_file_of_tests", "tests > adds_two", "tests > deep > r_is_a_name", "tests > in_time", "tests > of_cases"]);
        assert!(has(&tests("mod tests { #[test] fn a() {} }"), "tests::a"));
        assert!(!has(&tests("mod tests { #[test] fn ba() {} }"), "a"));
    }
}
