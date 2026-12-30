use crate::{Result, atlas, checks, git, providers, register};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

pub struct Snapshot {
    pub config: Value,
    pub register: register::Facts,
    pub atlas: atlas::Atlas,
    pub manifests: providers::Manifests,
    pub provider_checks: Vec<Value>,
    atlas_view: std::cell::OnceCell<atlas::View>,
    item_index: std::cell::OnceCell<ItemIndex>,
}

#[derive(Default)]
struct ItemIndex {
    items: std::collections::HashMap<String, usize>,
    blocks: std::collections::HashMap<String, Vec<usize>>,
}

impl Snapshot {
    pub fn read(root: &Path, config: Value, revision: &str) -> Self {
        let (manifests, provider_checks) = providers::load(root, &config, revision);
        Self::assemble(root, config, manifests, provider_checks)
    }

    fn assemble(
        root: &Path,
        config: Value,
        manifests: providers::Manifests,
        provider_checks: Vec<Value>,
    ) -> Self {
        let (register, atlas) = if config["atlas"]["source"].is_string() {
            std::thread::scope(|scope| {
                let atlas = scope.spawn(|| atlas::load(root, &config["atlas"], &manifests, &[]));
                let register = register::load(root, &config["register"], &manifests);
                (register, atlas.join().unwrap())
            })
        } else {
            let register = register::load(root, &config["register"], &manifests);
            let atlas = atlas::load(root, &config["atlas"], &manifests, &register.items);
            (register, atlas)
        };
        Self {
            config,
            register,
            atlas,
            manifests,
            provider_checks,
            atlas_view: std::cell::OnceCell::new(),
            item_index: std::cell::OnceCell::new(),
        }
    }

    pub(crate) fn load_accepted(root: &Path) -> Result<(Inputs, Self)> {
        let config = config(root)?;
        if providers::declared(&config).next().is_some() {
            let inputs = Inputs::with_config(root, config)?;
            let snapshot = Self::accepted(root, &inputs);
            return Ok((inputs, snapshot));
        }
        // The manifest-free parsing and Git inspection are independent. Check their
        // shared inputs around both reads so a concurrent edit cannot split the snapshot.
        let before = marks(root, &config, &[])?;
        std::thread::scope(|scope| {
            let snapshot = scope.spawn(|| {
                Self::assemble(
                    root,
                    config.clone(),
                    providers::Manifests::new(),
                    Vec::new(),
                )
            });
            let inputs = Inputs::with_config(root, config.clone())?;
            let snapshot = snapshot.join().unwrap();
            if marks(root, &config, &[])? != before {
                return Err("snapshot inputs changed during loading; retry".into());
            }
            Ok((inputs, snapshot))
        })
    }

    pub fn item(&self, id: &str) -> Option<(&register::Item, Vec<&str>)> {
        let items = &self.register.items;
        let index = self.item_index.get_or_init(|| {
            let mut index = ItemIndex::default();
            for (position, item) in items.iter().enumerate() {
                index.items.entry(item.id.clone()).or_insert(position);
                for need in &item.needs {
                    let entries = index.blocks.entry(need.clone()).or_default();
                    if entries.last() != Some(&position) {
                        entries.push(position);
                    }
                }
            }
            index
        });
        let item = &items[*index.items.get(id)?];
        let blocks = index
            .blocks
            .get(id)
            .into_iter()
            .flatten()
            .map(|&position| items[position].id.as_str())
            .collect();
        Some((item, blocks))
    }

    pub fn atlas_view(&self) -> &atlas::View {
        self.atlas_view.get_or_init(|| {
            atlas::project_view(
                &self.atlas,
                &self.register.items,
                &self.config["atlas"]["aliases"],
                &self.manifests,
            )
        })
    }

    pub fn accepted(root: &Path, inputs: &Inputs) -> Self {
        let cached = if inputs.reusable && providers::declared(&inputs.config).next().is_some() {
            crate::state::load(root, &inputs.digest)
        } else {
            Value::Null
        };
        let mut manifests = providers::Manifests::new();
        let mut checks = Vec::new();
        for (name, provider) in providers::declared(&inputs.config) {
            let label = format!("provider:{name}");
            let loaded = cached.get(name).and_then(|manifest| {
                providers::manifest(root, provider, &inputs.head, &manifest.to_string()).ok()
            });
            if let Some(manifest) = loaded {
                manifests.insert(name.clone(), manifest);
                checks.push(crate::checks::verdict(&label, "holds", String::new()));
            } else {
                checks.push(crate::checks::verdict(
                    &label,
                    "unknown",
                    format!("provider {name}: no accepted result for current inputs"),
                ));
            }
        }
        Self::assemble(root, inputs.config.clone(), manifests, checks)
    }

    pub fn verify(&self, root: &Path) -> Vec<Value> {
        let lint = crate::lint::report(root, &self.config, &self.register, &self.atlas, &self.manifests);
        let errors = lint["errors"].as_array().unwrap();
        let warnings = lint["warnings"].as_array().unwrap();
        let mut verdicts = self.provider_checks.clone();
        let reasons = errors
            .iter()
            .map(|issue| {
                format!(
                    "{}: {}",
                    issue["where"].as_str().unwrap(),
                    issue["message"].as_str().unwrap()
                )
            })
            .collect::<Vec<_>>();
        let mut check = checks::verdict(
            "lint",
            if errors.is_empty() { "holds" } else { "fails" },
            reasons.join("\n"),
        );
        check["reading"] = json!({"errors":errors.len(),"warnings":warnings.len()});
        check["sources"] = json!(
            strings(&self.config["register"]["sources"])
                .chain(self.config["atlas"]["source"].as_str())
                .collect::<Vec<_>>()
        );
        verdicts.insert(0, check);
        checks::verify(
            root,
            &self.config,
            &self.manifests,
            &self.atlas.nodes,
            &mut verdicts,
        );
        verdicts
    }
}

pub fn config(root: &Path) -> Result<Value> {
    let text = fs::read_to_string(root.join(".haystack")).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            std::io::Error::new(
                error.kind(),
                format!("no .haystack in {}; hs init proposes one", root.display()),
            )
        } else {
            error
        }
    })?;
    let config: toml::Table = toml::from_str(&text)?;
    let mut config = serde_json::to_value(config)?;
    if let Some(metric) = config.as_object_mut().unwrap().shift_remove("metric")
        && let Some(mut measures) = metric.as_object().cloned()
    {
        measures.extend(
            config["measure"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(name, definition)| (name.clone(), definition.clone())),
        );
        config["measure"] = Value::Object(measures);
    }
    Ok(config)
}

pub struct Inputs {
    pub config: Value,
    pub head: String,
    pub revision: String,
    pub stamp: String,
    pub digest: String,
    pub reusable: bool,
    pub git_dirs: Vec<PathBuf>,
}

impl Inputs {
    pub fn read(root: &Path) -> Result<Self> {
        Self::with_config(root, config(root)?)
    }

    pub(crate) fn with_config(root: &Path, config: Value) -> Result<Self> {
        let (head, revision, git_dirs) = std::thread::scope(|scope| -> Result<_> {
            let status = scope.spawn(|| {
                git(root, &["--no-optional-locks", "status", "--porcelain"])
                    .map_err(|error| error.to_string())
            });
            let refs = git(
                root,
                &[
                    "rev-parse",
                    "--git-dir",
                    "--git-common-dir",
                    "HEAD",
                    "--short",
                    "HEAD",
                ],
            );
            let status = status.join().unwrap();
            match refs {
                Ok(refs) => {
                    let mut lines = refs.lines();
                    let git_dirs = directories(root, lines.by_ref().take(2));
                    let head = lines.next().ok_or("missing Git HEAD")?.to_owned();
                    let mut revision = lines.next().ok_or("missing Git short HEAD")?.to_owned();
                    if !status?.is_empty() {
                        revision.push_str("+dirty");
                    }
                    Ok((head, revision, git_dirs))
                }
                Err(_) => Ok((String::new(), "worktree".to_owned(), git_paths(root))),
            }
        })?;

        let files = input_paths(root, &config)?;
        let reusable = providers::declared(&config)
            .all(|(_, provider)| strings(&provider["inputs"]).next().is_some());
        let mut digest = Sha256::new();
        hash_field(&mut digest, revision.as_bytes());
        hash_field(&mut digest, head.as_bytes());
        for path in files {
            hash_field(&mut digest, path.as_os_str().as_encoded_bytes());
            match fs::read(path) {
                Ok(bytes) => {
                    digest.update([1]);
                    hash_field(&mut digest, &bytes);
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => digest.update([0]),
                Err(error) => return Err(error.into()),
            }
        }
        let digest = hex(&digest.finalize());
        let stamp = format!("{revision}:{}", &digest[..12]);
        Ok(Self {
            config,
            head,
            revision,
            stamp,
            digest,
            reusable,
            git_dirs,
        })
    }
}

pub(crate) type Marks = Vec<(PathBuf, Option<(u64, std::time::SystemTime)>)>;

fn directories<'a>(root: &Path, paths: impl Iterator<Item = &'a str>) -> Vec<PathBuf> {
    let mut directories = Vec::new();
    for path in paths {
        let path = root.join(path);
        if !directories.contains(&path) {
            directories.push(path);
        }
    }
    directories
}

fn git_paths(root: &Path) -> Vec<PathBuf> {
    let paths = git(root, &["rev-parse", "--git-dir", "--git-common-dir"]).unwrap_or_default();
    directories(root, paths.lines())
}

pub(crate) fn marks(root: &Path, config: &Value, git_dirs: &[PathBuf]) -> Result<Marks> {
    let mut files = input_paths(root, config)?;
    files.insert(root.join(crate::sprint::directory(config)));
    let git_link = root.join(".git");
    if git_link.is_file() {
        files.insert(git_link);
    }
    let refs: BTreeSet<_> = git_dirs
        .iter()
        .filter_map(|dir| fs::read_to_string(dir.join("HEAD")).ok())
        .filter_map(|head| head.trim().strip_prefix("ref: ").map(str::to_owned))
        .collect();
    for dir in git_dirs {
        for file in ["HEAD", "index", "packed-refs"] {
            files.insert(dir.join(file));
        }
        files.extend(refs.iter().map(|reference| dir.join(reference)));
    }
    Ok(files
        .into_iter()
        .map(|path| {
            let observed = fs::metadata(&path)
                .ok()
                .and_then(|metadata| metadata.modified().ok().map(|time| (metadata.len(), time)));
            (path, observed)
        })
        .collect())
}

fn input_paths(root: &Path, config: &Value) -> Result<BTreeSet<PathBuf>> {
    let mut files = BTreeSet::from([root.join(".haystack")]);
    for source in strings(&config["register"]["sources"]).chain(config["atlas"]["source"].as_str())
    {
        add_paths(root, source, &mut files)?;
    }
    files.insert(crate::intake::notes_path(root, config));
    let sprint_dir = root.join(crate::sprint::directory(config));
    if let Ok(entries) = fs::read_dir(sprint_dir) {
        files.extend(entries.filter_map(|entry| {
            let entry = entry.ok()?;
            let path = entry.path();
            (path.extension().is_some_and(|ext| ext == "md") && path.is_file()).then_some(path)
        }));
    }
    for (_, provider) in providers::declared(config) {
        for source in strings(&provider["inputs"]).chain(provider["census"].as_str()) {
            add_paths(root, source, &mut files)?;
        }
    }
    Ok(files)
}

pub fn strings(value: &Value) -> impl Iterator<Item = &str> + Clone {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut result = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(result, "{byte:02x}").unwrap();
    }
    result
}

fn hash_field(digest: &mut Sha256, bytes: &[u8]) {
    digest.update(bytes.len().to_le_bytes());
    digest.update(bytes);
}

fn add_paths(root: &Path, source: &str, files: &mut BTreeSet<PathBuf>) -> Result<()> {
    if source.starts_with("provider:") {
        return Ok(());
    }
    if source.contains(['*', '?', '[', '{']) {
        for name in crate::paths::expand(root, source)? {
            let path = root.join(name);
            if path.is_file() {
                files.insert(path);
            }
        }
    } else {
        let path = root.join(source);
        add_file_or_tree(&path, files)?;
    }
    Ok(())
}

fn add_file_or_tree(path: &Path, files: &mut BTreeSet<PathBuf>) -> Result<()> {
    if path.is_dir() {
        for entry in fs::read_dir(path)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() {
                add_file_or_tree(&entry.path(), files)?;
            } else if kind.is_file() || (kind.is_symlink() && entry.path().is_file()) {
                files.insert(entry.path());
            }
        }
    } else {
        files.insert(path.to_owned());
    }
    Ok(())
}
