// The native front door (NS-346). Installed as `hs`, this binary answers the commands whose output is proven equal to
// the TypeScript hs's (scripts/parity.ts --porcelain) and hands every other command to the TypeScript hs, unchanged:
// the same arguments, environment, working directory and exit code. A user never chooses an implementation.

use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
};

/// Commands answered natively: keep equal to NATIVE in scripts/parity.ts (a test holds them together).
pub const NATIVE: &[&[&str]] = &[
    &["register", "--json"],
    &["atlas", "--json"],
    &["lint", "--json"],
];

/// The TypeScript hs to hand a command to: $HS_FALLBACK, else `hs-ts` beside this binary (a release archive).
pub fn fallback() -> Option<PathBuf> {
    if let Some(path) = env::var_os("HS_FALLBACK").filter(|p| !p.is_empty()) {
        return Some(PathBuf::from(path));
    }
    let exe = env::current_exe().ok()?;
    let sibling = exe.with_file_name(if cfg!(windows) { "hs-ts.exe" } else { "hs-ts" });
    sibling.is_file().then_some(sibling)
}

/// Whether this process is the front door: run as `hs`, or given a fallback.
pub fn active() -> bool {
    env::var_os("HS_FALLBACK").is_some()
        || env::current_exe()
            .ok()
            .and_then(|exe| exe.file_stem().map(|s| s == "hs"))
            .unwrap_or(false)
}

/// hs's own root rule (apps/haystack/src/cli.ts): the nearest directory with a .haystack, else the nearest with .git.
fn discover(start: &Path) -> PathBuf {
    let nearest = |marker: &str| {
        start
            .ancestors()
            .find(|d| d.join(marker).exists())
            .map(Path::to_path_buf)
    };
    start
        .ancestors()
        .find(|d| d.join(".haystack").is_file())
        .map(Path::to_path_buf)
        .or_else(|| nearest(".git"))
        .unwrap_or_else(|| start.to_path_buf())
}

/// The arguments to answer natively, with the root made explicit by hs's rule; None to hand the command over.
/// Answered only in a repository where the answer is proven: a .haystack that declares no provider. hs's views read
/// accepted provider results, which hsr does not share yet, so a repository with providers is always handed over.
pub fn native(args: &[String]) -> Option<Vec<String>> {
    let (root, rest) = match args {
        [flag, path, rest @ ..] if flag == "--root" => (PathBuf::from(path), rest),
        rest => match env::current_dir() {
            Ok(cwd) => (discover(&cwd), rest),
            Err(_) => return None,
        },
    };
    if !NATIVE
        .iter()
        .any(|command| command.len() == rest.len() && command.iter().zip(rest).all(|(a, b)| a == b))
    {
        return None;
    }
    let config = crate::snapshot::config(&root).ok()?;
    if !config
        .get("provider")
        .and_then(|p| p.as_object())
        .is_none_or(|table| table.is_empty())
    {
        return None;
    }
    // The identity census ([register] census, NS-391) is judged by hs's lint and hsr does not compute it yet: hand over.
    if config
        .get("register")
        .and_then(|r| r.get("census"))
        .is_some()
    {
        return None;
    }
    Some(
        [
            vec!["--root".to_owned(), root.to_string_lossy().into_owned()],
            rest.to_vec(),
        ]
        .concat(),
    )
}

/// Hands the command to the TypeScript hs; returns its exit code (on Unix this process becomes it).
pub fn hand_over(args: &[String]) -> crate::Result<u8> {
    let Some(target) = fallback() else {
        return Err("no TypeScript hs to hand this command to: set HS_FALLBACK, or install hs-ts beside this binary".into());
    };
    let mut command = Command::new(&target);
    command.args(args);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let error = command.exec();
        Err(format!("{}: {error}", target.display()).into())
    }
    #[cfg(not(unix))]
    {
        let status = command.status()?;
        Ok(status.code().unwrap_or(1).clamp(0, 255) as u8)
    }
}
