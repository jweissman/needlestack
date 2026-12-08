use crate::Result;
use glob::{MatchOptions, Pattern};
use std::path::Path;

pub const OPTIONS: MatchOptions = MatchOptions {
    case_sensitive: true,
    require_literal_separator: true,
    require_literal_leading_dot: true,
};

pub fn expand(root: &Path, source: &str) -> Result<Vec<String>> {
    let mut paths = Vec::new();
    for source in brace_alternatives(source) {
        let pattern = if Path::new(&source).is_absolute() {
            source
        } else {
            format!("{}/{}", Pattern::escape(&root.to_string_lossy()), source)
        };
        for path in glob::glob_with(&pattern, OPTIONS)? {
            let path = path?;
            paths.push(
                path.strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .into_owned(),
            );
        }
    }
    paths.sort_unstable();
    paths.dedup();
    Ok(paths)
}

pub fn brace_alternatives(pattern: &str) -> Vec<String> {
    let group = pattern.find('{').and_then(|start| {
        pattern[start + 1..]
            .find('}')
            .map(|end| (start, start + 1 + end))
    });
    if let Some((start, end)) = group {
        let alternatives = &pattern[start + 1..end];
        if alternatives.contains(',') && !alternatives.contains('{') {
            return alternatives
                .split(',')
                .flat_map(|part| {
                    brace_alternatives(&format!(
                        "{}{part}{}",
                        &pattern[..start],
                        &pattern[end + 1..]
                    ))
                })
                .collect();
        }
    }
    vec![pattern.to_owned()]
}
