use crate::{Result, checks::verdict, paths, snapshot::strings};
use glob::Pattern;
use regex::Regex;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet, VecDeque},
    fs,
    path::{Component, Path, PathBuf},
    sync::LazyLock,
};

type Graph = BTreeMap<String, BTreeSet<String>>;

pub fn check(root: &Path, name: &str, config: &Value) -> Result<Value> {
    let language = config["language"].as_str().unwrap_or("typescript");
    let python = match language {
        "typescript" | "javascript" => false,
        "python" => true,
        _ => return Err(format!("no boundaries adapter for language {language:?}").into()),
    };
    if config["complete"] == true && !config["files"].is_array() {
        return Err(format!("boundary {name}: complete needs files, which says what must be in a module").into());
    }
    let modules = config["modules"]
        .as_object()
        .ok_or("boundary needs modules")?;
    let mut matchers = Vec::new();
    let mut default_files = Vec::new();
    for (module, globs) in modules {
        for glob in globs.as_str().into_iter().chain(strings(globs)) {
            for pattern in paths::brace_alternatives(glob) {
                matchers.push((module, Pattern::new(&pattern)?));
            }
            default_files.push(if glob.ends_with("**") {
                format!(
                    "{glob}/{}",
                    if python { "*.py" } else { "*.{ts,tsx,js,mjs}" }
                )
            } else {
                glob.to_owned()
            });
        }
    }
    let ignores = strings(&config["ignore"])
        .flat_map(paths::brace_alternatives)
        .map(|glob| Pattern::new(&glob))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let patterns = if config["files"].is_array() {
        strings(&config["files"]).collect::<Vec<_>>()
    } else {
        default_files.iter().map(String::as_str).collect()
    };
    let mut files = BTreeSet::new();
    for pattern in patterns {
        files.extend(paths::expand(root, pattern)?.into_iter().filter(|file| {
            !file.split('/').any(|part| part == "node_modules")
                && root.join(file).is_file()
                && !ignores
                    .iter()
                    .any(|glob| glob.matches_with(file, paths::OPTIONS))
        }));
    }
    let module_of = |file: &str| {
        matchers
            .iter()
            .find(|(_, pattern)| pattern.matches_with(file, paths::OPTIONS))
            .map(|(module, _)| module.as_str())
    };
    let mut file_graph = Graph::new();
    let mut module_graph = Graph::new();
    let mut edges_by_module = BTreeMap::<_, Vec<_>>::new();
    let mut violations = BTreeSet::new();
    // Those an allow list refuses; the rest are allowed imports that a cycle of modules has caught (NS-793).
    let mut forbidden = BTreeSet::new();
    // Where every file must be in a module, those that are in none (NS-866).
    let mut strays = BTreeSet::new();
    for from in files {
        if config["complete"] == true && module_of(&from).is_none() {
            strays.insert(format!("{from} is in no module"));
        }
        let text = fs::read_to_string(root.join(&from))?;
        let imports = if python {
            python_imports(root, &from, &text, config)
        } else {
            js_imports(root, &from, &text, config["types"] != false)
        };
        for to in imports {
            file_graph
                .entry(from.clone())
                .or_default()
                .insert(to.clone());
            let (Some(a), Some(b)) = (module_of(&from), module_of(&to)) else {
                continue;
            };
            if a == b {
                continue;
            }
            module_graph
                .entry(a.to_owned())
                .or_default()
                .insert(b.to_owned());
            let edge = format!("{from} -> {to}");
            if config["allow"][a]
                .as_array()
                .is_some_and(|allowed| !allowed.iter().any(|rule| rule == b))
            {
                violations.insert(edge.clone());
                forbidden.insert(edge.clone());
            }
            edges_by_module.entry((a, b)).or_default().push(edge);
        }
    }
    for knot in knots(&module_graph) {
        for (a, b) in cycle(&module_graph, &knot) {
            if let Some(edges) = edges_by_module.get(&(a, b)) {
                violations.extend(edges.iter().cloned());
            }
        }
    }
    violations.extend(strays.iter().cloned());
    let size = knots(&file_graph).iter().map(Vec::len).max().unwrap_or(0);
    let baseline = match config["baseline"].as_str() {
        Some(path) => match fs::read_to_string(root.join(path)) {
            Ok(text) => serde_json::from_str::<Value>(&text)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Value::Null,
            Err(error) => return Err(error.into()),
        },
        None => Value::Null,
    };
    if !baseline.is_null()
        && (!baseline["violations"]
            .as_array()
            .is_some_and(|list| list.iter().all(Value::is_string))
            || !baseline["knot"].is_u64())
    {
        return Err("boundary baseline needs violations and a knot size".into());
    }
    let known: BTreeSet<_> = strings(&baseline["violations"]).collect();
    let fresh: Vec<_> = violations
        .iter()
        .filter(|edge| !known.contains(edge.as_str()))
        .collect();
    let mut explanations: Vec<_> = fresh
        .iter()
        .filter(|edge| forbidden.contains(edge.as_str()))
        .map(|edge| format!("{name}: {edge} crosses a line (hs boundaries {name})"))
        .collect();
    let lost: Vec<_> = fresh
        .iter()
        .filter_map(|edge| strays.get(edge.as_str()))
        .filter_map(|stray| stray.strip_suffix(" is in no module"))
        .collect();
    let caught = fresh.len() - explanations.len() - lost.len();
    if let [one] = lost[..] {
        explanations.push(format!("{name}: {one} is in no module (hs boundaries {name})"));
    } else if !lost.is_empty() {
        let few = lost[..lost.len().min(3)].join(", ");
        let more = if lost.len() > 3 { ", …" } else { "" };
        let n = lost.len();
        explanations.push(format!("{name}: {n} files are in no module: {few}{more} (hs boundaries {name})"));
    }
    if caught > 0 {
        let are = if caught == 1 { " is" } else { "s are" };
        explanations.push(format!(
            "{name}: {caught} allowed import{are} now part of a cycle of modules (hs boundaries {name})"
        ));
    }
    if let Some(old) = baseline["knot"].as_u64().filter(|&old| (size as u64) > old) {
        explanations.push(format!(
            "{name}: a knot of {size} files import each other (baseline {old})"
        ));
    }
    let mut result = verdict(
        &format!("boundary:{name}"),
        if explanations.is_empty() {
            "holds"
        } else {
            "fails"
        },
        explanations.join("\n"),
    );
    result["reading"] = json!({"fresh":fresh.len(),"knot":size});
    result["sources"] = json!(
        config["modules"]
            .as_object()
            .into_iter()
            .flatten()
            .flat_map(|(_, glob)| glob.as_str().into_iter().chain(strings(glob)))
            .chain(config["baseline"].as_str())
            .collect::<Vec<_>>()
    );
    Ok(result)
}

fn normalize(path: &Path) -> String {
    let mut result = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir if result.file_name().is_some_and(|name| name != "..") => {
                result.pop();
            }
            Component::CurDir => {}
            _ => result.push(part),
        }
    }
    result.to_string_lossy().into_owned()
}

/// The file an import of `base` leads to, as bun and tsc find it: the file itself, the TypeScript it
/// was compiled from, the name with an ending, or a folder's index (NS-813).
fn leads_to(root: &Path, base: &str) -> Option<String> {
    const ENDS: [&str; 8] = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
    const WRITTEN: [(&str, &[&str]); 4] = [
        (".js", &[".ts", ".tsx"]),
        (".jsx", &[".tsx"]),
        (".mjs", &[".mts"]),
        (".cjs", &[".cts"]),
    ];
    let written = WRITTEN
        .iter()
        .filter_map(|(end, sources)| base.strip_suffix(end).map(|stem| (stem, sources)))
        .flat_map(|(stem, sources)| sources.iter().map(move |end| format!("{stem}{end}")));
    std::iter::once(base.to_owned())
        .chain(written)
        .chain(ENDS.iter().map(|end| format!("{base}{end}")))
        .chain(ENDS.iter().map(|end| format!("{base}/index{end}")))
        .find(|path| root.join(path).is_file())
}

fn js_imports(root: &Path, from: &str, source: &str, types: bool) -> Vec<String> {
    // What comes first decides: a string keeps the comment marks in it (NS-996). As boundaries.ts reads it.
    static MARKED: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#""(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\(?s:.)|[^`\\])*`|//.*|/\*(?s:.*?)\*/"#).unwrap()
    });
    static IMPORT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?:^|[\s;])(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)"#).unwrap()
    });
    let code = MARKED.replace_all(source, |found: &regex::Captures<'_>| {
        if found[0].starts_with('/') { String::new() } else { found[0].to_string() }
    });
    let parent = Path::new(from).parent().unwrap_or(Path::new(""));
    IMPORT
        .captures_iter(&code)
        .filter(|capture| types || capture.get(1).is_none())
        .filter_map(|capture| {
            let spec = [2, 3, 4]
                .into_iter()
                .find_map(|index| capture.get(index))?
                .as_str();
            if !spec.starts_with('.') {
                return None;
            }
            let base = normalize(&parent.join(spec));
            Some(leads_to(root, &base).unwrap_or(base))
        })
        .collect()
}

fn python_imports(root: &Path, from: &str, source: &str, config: &Value) -> Vec<String> {
    static TRIPLE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?s)""".*?"""|'''.*?'''"#).unwrap());
    static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)#.*$").unwrap());
    static PAREN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\(([^)]*)\)").unwrap());
    static FROM: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\s*from\s+(\.*[\w.]*)\s+import\s+(.+)$").unwrap());
    static IMPORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*import\s+(.+)$").unwrap());
    let no_triple = TRIPLE.replace_all(source, "");
    let no_comment = COMMENT.replace_all(&no_triple, "");
    let code = PAREN
        .replace_all(&no_comment, |c: &regex::Captures<'_>| {
            c[1].replace('\n', " ")
        })
        .replace("\\\n", " ");
    let bases: Vec<_> = if config["roots"].is_array() {
        strings(&config["roots"]).map(PathBuf::from).collect()
    } else {
        vec![PathBuf::new(), PathBuf::from("src")]
    };
    let file_of = |dir: &Path, module: &str| {
        let base = dir.join(module.replace('.', "/"));
        [base.with_extension("py"), base.join("__init__.py")]
            .into_iter()
            .find(|path| root.join(path).is_file())
    };
    let mut result = Vec::new();
    for line in code.split(['\n', ';']) {
        let candidates = if let Some(m) = FROM.captures(line) {
            vec![(m.get(1).unwrap().as_str(), Some(m.get(2).unwrap().as_str()))]
        } else if let Some(m) = IMPORT.captures(line) {
            m.get(1)
                .unwrap()
                .as_str()
                .split(',')
                .filter_map(|module| module.split_whitespace().next())
                .map(|name| (name, None))
                .collect()
        } else {
            continue;
        };
        for (module, names) in candidates {
            let rest = module.trim_start_matches('.');
            let dots = module.len() - rest.len();
            let relative = Path::new(from)
                .parent()
                .unwrap_or(Path::new(""))
                .join((1..dots).map(|_| "..").collect::<PathBuf>());
            let dirs = if dots > 0 {
                std::slice::from_ref(&relative)
            } else {
                &bases
            };
            for dir in dirs {
                let mut hits: Vec<_> = names
                    .into_iter()
                    .flat_map(|names| names.split(','))
                    .filter_map(|name| name.split_whitespace().next())
                    .filter(|name| *name != "*")
                    .filter_map(|name| {
                        let module = if rest.is_empty() {
                            name.to_owned()
                        } else {
                            format!("{rest}.{name}")
                        };
                        file_of(dir, &module)
                    })
                    .collect();
                if hits.is_empty() {
                    let package = if rest.is_empty() {
                        Some(dir.join("__init__.py")).filter(|path| root.join(path).is_file())
                    } else {
                        file_of(dir, rest)
                    };
                    hits.extend(package);
                }
                if !hits.is_empty() {
                    result.extend(hits.iter().map(|path| normalize(path)));
                    break;
                }
            }
        }
    }
    result
}

fn knots(graph: &Graph) -> Vec<Vec<&str>> {
    let mut seen = HashSet::new();
    let mut order = Vec::new();
    let mut reversed = BTreeMap::<&str, Vec<&str>>::new();
    for (node, outgoing) in graph {
        for edge in outgoing {
            reversed.entry(edge).or_default().push(node);
        }
        let mut stack = vec![(node.as_str(), false)];
        while let Some((node, done)) = stack.pop() {
            if done {
                order.push(node);
            } else if seen.insert(node) {
                stack.push((node, true));
                stack.extend(
                    graph
                        .get(node)
                        .into_iter()
                        .flatten()
                        .map(|edge| (edge.as_str(), false)),
                );
            }
        }
    }
    seen.clear();
    let mut components = Vec::new();
    while let Some(node) = order.pop() {
        let mut component = Vec::new();
        let mut stack = vec![node];
        while let Some(node) = stack.pop() {
            if seen.insert(node) {
                component.push(node);
                stack.extend(reversed.get(node).into_iter().flatten().copied());
            }
        }
        if component.len() > 1 {
            component.sort_unstable();
            components.push(component);
        }
    }
    components
}

fn cycle<'a>(graph: &'a Graph, component: &[&'a str]) -> Vec<(&'a str, &'a str)> {
    let start = component[0];
    let mut queue = VecDeque::from([start]);
    let mut previous = BTreeMap::new();
    while let Some(node) = queue.pop_front() {
        for next in graph.get(node).into_iter().flatten().map(String::as_str) {
            if component.binary_search(&next).is_err() {
                continue;
            }
            if next == start && node != start {
                let mut path = vec![(node, start)];
                let mut head = node;
                while head != start {
                    let before = previous[head];
                    path.push((before, head));
                    head = before;
                }
                return path;
            }
            if next != start && !previous.contains_key(next) {
                previous.insert(next, node);
                queue.push_back(next);
            }
        }
    }
    Vec::new()
}

#[cfg(test)]
mod reads {
    use super::*;

    /// The same texts as boundaries.test.ts (NS-996).
    #[test]
    fn comment_marks_in_a_line_comment_or_a_string_take_no_import_away() {
        let specs = |source: &str| js_imports(Path::new("/nowhere"), "x.ts", source, true);
        assert_eq!(specs("// the receipts (landings/*.json)\nimport { a } from \"./a.ts\";\n/** what follows */\nimport { b } from \"./b.ts\";\n"), ["a.ts", "b.ts"]);
        assert_eq!(specs("const all = \"src/**/*.ts\";\nconst one = '/*';\nconst it = `/* ${all}`;\nawait import(\"./c.ts\"); /* */\n"), ["c.ts"]);
        assert_eq!(
            specs("const at = \"https://a.b/c\"; import(\"./d.ts\");\n/* import \"./e.ts\"; // */ import \"./f.ts\";\n// it's import(\"./g.ts\")\nimport \"./h.ts\";\n"),
            ["d.ts", "f.ts", "h.ts"]
        );
    }
}
