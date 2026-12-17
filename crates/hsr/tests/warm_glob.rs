#![cfg(unix)]
// NS-643: a warm kernel sees a file created, renamed or deleted under a source glob.

use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

fn row(id: &str) -> String {
    format!(
        "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| {id} | one | feature | open | P2 |\n"
    )
}

#[test]
fn warm_kernel_follows_glob_membership() {
    let dir = std::env::temp_dir().join(format!("hsr-ns643-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("rows")).unwrap();
    let git = |args: &[&str]| {
        let status = Command::new("git")
            .current_dir(&dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@e.test"])
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    };
    git(&["init", "-q"]);
    fs::write(
        dir.join(".haystack"),
        "[register]\nsources=[\"rows/*.md\", \"later/*.md\"]\n",
    )
    .unwrap();
    fs::write(dir.join("rows/a.md"), row("X-1")).unwrap();
    git(&["add", "."]);
    git(&["commit", "-qm", "f"]);
    let mut child = Command::new(env!("CARGO_BIN_EXE_hsr"))
        .arg("kernel")
        .current_dir(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    let mut total = || {
        writeln!(input, "{{\"op\":\"items\"}}").unwrap();
        let mut line = String::new();
        output.read_line(&mut line).unwrap();
        serde_json::from_str::<serde_json::Value>(&line).unwrap()["result"]["total"]
            .as_u64()
            .unwrap()
    };
    let mut seen = vec![total()];
    fs::write(dir.join("rows/b.md"), row("X-2")).unwrap();
    seen.push(total());
    fs::rename(dir.join("rows/b.md"), dir.join("rows/c.txt")).unwrap();
    seen.push(total());
    fs::create_dir(dir.join("later")).unwrap();
    fs::write(dir.join("later/n.md"), row("X-3")).unwrap();
    seen.push(total());
    fs::remove_file(dir.join("rows/a.md")).unwrap();
    seen.push(total());
    drop(input);
    child.wait().unwrap();
    let _ = fs::remove_dir_all(&dir);
    assert_eq!(seen, [1, 2, 1, 2, 1]);
}
