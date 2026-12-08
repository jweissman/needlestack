#![cfg(unix)]

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::PathBuf,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

struct Repo(PathBuf);

impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

impl Repo {
    fn git(&self, args: &[&str]) -> String {
        let result = Command::new("git")
            .current_dir(&self.0)
            .args([
                "-c",
                "user.name=hsr",
                "-c",
                "user.email=hsr@example.invalid",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(result.status.success(), "{args:?}: {:?}", result.stderr);
        String::from_utf8(result.stdout).unwrap().trim().to_owned()
    }

    fn write(&self, path: &str, text: &str) {
        fs::write(self.0.join(path), text).unwrap();
    }

    fn verdict(&self, fixture: &Value, expected: &str, detail: &str) {
        self.write("manifest.json", &fixture.to_string());
        let output = Command::new(env!("CARGO_BIN_EXE_hsr"))
            .current_dir(&self.0)
            .args(["verify", "--pure", "--json"])
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(i32::from(expected != "holds")));
        let value: Value = serde_json::from_slice(&output.stdout).unwrap();
        let provider = value["verdicts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["name"] == "provider:example")
            .unwrap();
        assert_eq!(provider["verdict"], expected);
        assert!(
            provider["detail"].as_str().unwrap().contains(detail),
            "{provider}"
        );
        assert!(!self.0.join(".git/haystack").exists());
    }
}

#[test]
fn provider_manifest_fails_closed_on_stale_or_missing_ids() {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let repo =
        Repo(std::env::temp_dir().join(format!("hsr-provider-{}-{now}", std::process::id())));
    fs::create_dir(&repo.0).unwrap();
    repo.git(&["init", "-q"]);
    repo.write(
        ".haystack",
        r#"
[register]
sources = ["provider:example"]

[provider.example]
command = ["cat", "manifest.json"]
census = "census.json"
"#,
    );
    repo.write("census.json", r#"{"items":["A-1"]}"#);
    repo.git(&["add", "."]);
    repo.git(&["commit", "-qm", "fixture"]);
    let digest = |id: &str| {
        let hex = Sha256::digest(id)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        format!("sha256:{hex}")
    };
    let mut fixture = json!({
        "schema": 1, "revision": repo.git(&["rev-parse", "HEAD"]),
        "items":[{"id":"A-1","what":"from a provider","state":"open"}],
        "summary":{"items":1,"item_set":digest("A-1")}
    });
    repo.verdict(&fixture, "holds", "");
    let mut stale = fixture.clone();
    stale["revision"] = json!(format!("{}0", fixture["revision"].as_str().unwrap()));
    repo.verdict(&stale, "fails", "expected");
    let mut truncated = fixture.clone();
    truncated["items"] = json!([]);
    repo.verdict(&truncated, "fails", "summary count");
    fixture["items"][0]["id"] = json!("A-2");
    repo.verdict(&fixture, "fails", "summary digest");
    fixture["summary"]["item_set"] = json!(digest("A-2"));
    repo.verdict(&fixture, "fails", "missing A-1");
}

#[test]
fn kernel_queries_use_accepted_provider_data_and_warm_queries_do_not_spawn_git() {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::process::Stdio;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let repo = Repo(std::env::temp_dir().join(format!("hsr-kernel-{}-{now}", std::process::id())));
    fs::create_dir(&repo.0).unwrap();
    repo.git(&["init", "-q"]);
    repo.write(".gitignore", "manifest.json\n");
    repo.write(
        ".haystack",
        r#"
[register]
sources = ["provider:example"]

[provider.example]
command = ["./provider"]
inputs = ["manifest.json", "provider"]
"#,
    );
    repo.write(
        "provider",
        "#!/bin/sh\nprintf 'run\\n' >> .git/provider-calls\ncat manifest.json\n",
    );
    fs::set_permissions(repo.0.join("provider"), fs::Permissions::from_mode(0o755)).unwrap();
    repo.git(&["add", "."]);
    repo.git(&["commit", "-qm", "fixture"]);
    let revision = repo.git(&["rev-parse", "HEAD"]);
    let manifest = |what: &str| {
        json!({"schema":1,"revision":revision,
        "items":[{"id":"A-1","what":what,"state":"open"}]})
    };
    repo.write("manifest.json", &manifest("provider item").to_string());

    let real_git = Command::new("sh")
        .args(["-c", "command -v git"])
        .output()
        .unwrap()
        .stdout;
    let real_git = std::str::from_utf8(&real_git).unwrap().trim();
    let bin = repo.0.join(".git/bin");
    fs::create_dir(&bin).unwrap();
    repo.write(
        ".git/bin/git",
        &format!("#!/bin/sh\nprintf 'git\\n' >> .git/git-calls\nexec \"{real_git}\" \"$@\"\n"),
    );
    fs::set_permissions(bin.join("git"), fs::Permissions::from_mode(0o755)).unwrap();
    let path = std::env::join_paths(
        std::iter::once(bin).chain(std::env::split_paths(&std::env::var_os("PATH").unwrap())),
    )
    .unwrap();
    let mut kernel = Command::new(env!("CARGO_BIN_EXE_hsr"))
        .current_dir(&repo.0)
        .arg("kernel")
        .env("PATH", path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = kernel.stdin.take().unwrap();
    let mut output = BufReader::new(kernel.stdout.take().unwrap());
    let mut ask = |request: Value| {
        writeln!(input, "{request}").unwrap();
        input.flush().unwrap();
        let mut line = String::new();
        output.read_line(&mut line).unwrap();
        serde_json::from_str::<Value>(&line).unwrap()
    };
    let summary = ask(json!({"id":"summary","op":"summary"}));
    assert_eq!(summary["result"]["items"], 0);
    assert!(!repo.0.join(".git/provider-calls").exists());
    let calls = fs::read(repo.0.join(".git/git-calls")).unwrap();
    let page = ask(json!({"id":8,"op":"items","args":{"limit":5000}}));
    assert_eq!(page["snapshot"], summary["snapshot"]);
    assert_eq!(fs::read(repo.0.join(".git/git-calls")).unwrap(), calls);
    let verify = ask(json!({"id":9,"op":"verify"}));
    assert_eq!(verify["result"]["outcome"], "holds");
    assert!(!repo.0.join(".git/haystack").exists());
    assert_eq!(
        fs::read_to_string(repo.0.join(".git/provider-calls")).unwrap(),
        "run\n"
    );
    let item = ask(json!({"op":"item","args":{"id":"A-1"}}));
    assert_eq!(item["result"]["what"], "provider item");
    assert_eq!(item["snapshot"], verify["snapshot"]);
    let verify = ask(json!({"id":10,"op":"verify","args":{"pure":false}}));
    assert_eq!(verify["result"]["outcome"], "holds");
    assert!(repo.0.join(".git/haystack/hsr-providers-v1.json").exists());
    let calls = fs::read(repo.0.join(".git/provider-calls")).unwrap();
    let reused = ask(json!({"op":"verify","args":{"pure":false,"observations":true}}));
    let provider = reused["result"]["observations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|check| check["id"] == "provider:example")
        .unwrap();
    assert_eq!(provider["execution"], "reused");
    assert_eq!(fs::read(repo.0.join(".git/provider-calls")).unwrap(), calls);
    let query = Command::new(env!("CARGO_BIN_EXE_hsr"))
        .current_dir(&repo.0)
        .args(["kernel", "summary"])
        .output()
        .unwrap();
    assert!(query.status.success());
    let query: Value = serde_json::from_slice(&query.stdout).unwrap();
    assert_eq!(query["result"]["items"], 1);
    assert_eq!(fs::read(repo.0.join(".git/provider-calls")).unwrap(), calls);
    repo.write(
        "manifest.json",
        &manifest("changed provider item").to_string(),
    );
    let summary = ask(json!({"op":"summary"}));
    assert_eq!(summary["result"]["items"], 0);
    assert_ne!(summary["snapshot"], verify["snapshot"]);
    assert_eq!(fs::read(repo.0.join(".git/provider-calls")).unwrap(), calls);
    drop(input);
    assert!(kernel.wait().unwrap().success());
}
