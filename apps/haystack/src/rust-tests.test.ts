// NS-1161: a promise names a Rust test. What a file declares is read and never run; cargo says how it ended.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cargoFor, cargoResults, rustDeclared } from "./rust-tests.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
function repo(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "hs-rust-"));
  made.push(root);
  const put = (f: string, text: string) => (mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), text));
  for (const [f, text] of Object.entries(files)) put(f, text);
  for (const a of [["init", "-q"], ["add", "-A"], ["-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-qm", "x"]]) Bun.spawnSync(["git", ...a], { cwd: root });
  const hs = (...a: string[]) => {
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...a], { cwd: root, env: { ...process.env, CARGO_TARGET_DIR: undefined, HAYSTACK_TELEMETRY: "off", CARGO_NET_OFFLINE: "true" } });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  return { root, put, hs };
}
const FILES = {
  ".gitignore": "target\n",
  ".haystack": '[register]\nsources = ["docs/bugs.md"]\n\n[atlas]\nsource = "docs/atlas.md"\n',
  "docs/bugs.md": "# Bugs\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n| S-1 | a sum is slow | defect | open | P2 |\n",
  "docs/atlas.md": "# Atlas\n\n## Sums\n\n- `sums` Adding up\n  - pin: one and one is two → src/sums.rs › tests::adds_one\n  - pin: the whole adds too → tests/whole.rs › adds_all\n",
  "Cargo.toml": '[package]\nname = "sums"\nversion = "0.1.0"\nedition = "2021"\n',
  "src/lib.rs": "pub mod sums;\n",
  "src/sums.rs": "pub fn add(a: i32, b: i32) -> i32 { a + b }\n\n#[cfg(test)]\nmod tests {\n    use super::*;\n\n    #[test]\n    fn adds_one() { assert_eq!(add(1, 1), 2); }\n}\n",
  "tests/whole.rs": "#[test]\nfn adds_all() { assert_eq!(sums::sums::add(2, 3), 5); }\n",
};

test("what a Rust file declares: functions marked as tests, by their modules, and not what stands in a comment or a string", async () => {
  const found = rustDeclared(await Bun.file(join(import.meta.dir, "../../../test/rust-tests.txt")).text());
  expect(Object.fromEntries([...found].map(([n, t]) => [n, !t.disabled]))).toEqual({
    in_a_file_of_tests: true, "tests > adds_two": true, "tests > in_time": true, "tests > switched_off": false, "tests > of_cases": true, "tests > deep > r_is_a_name": true,
  });
});

test("cargo is asked for the one file: a module by its path, a file of tests by its name, a program by its own", () => {
  const { root } = repo({ ...FILES, "crates/in/Cargo.toml": "", "crates/in/src/a/mod.rs": "" });
  const ask = (f: string) => cargoFor(root, f)!;
  expect(ask("src/sums.rs").argv.slice(3)).toEqual(["--manifest-path", "Cargo.toml", "--tests", "sums::"]);
  expect(ask("src/lib.rs").argv.slice(5)).toEqual(["--tests"]);
  expect(ask("tests/whole.rs").argv.slice(5)).toEqual(["--test", "whole"]);
  expect(ask("src/bin/tool.rs").argv.slice(5)).toEqual(["--bin", "tool"]);
  expect(ask("crates/in/src/a/mod.rs").argv.slice(4)).toEqual(["crates/in/Cargo.toml", "--tests", "a::"]);
  expect(cargoFor(join(root, "docs"), "x.rs")).toBeUndefined();
});

test("how each ended is cargo's own word, one of several cases is all of them, and why is what it said", () => {
  const said = "running 5 tests\ntest sums::tests::a ... ok\ntest sums::tests::b - should panic ... FAILED\ntest sums::tests::c ... ignored, slow\ntest sums::tests::d::case_1 ... ok\ntest sums::tests::d::case_2 ... FAILED\ntest other::a ... FAILED\n\nfailures:\n\n---- sums::tests::d::case_2 stdout ----\n\nthread 'sums::tests::d::case_2' (123) panicked at src/sums.rs:9:5:\nassertion `left == right` failed\n  left: 1\n right: 2\nnote: run with\n";
  const { tests, whys } = cargoResults(said, ["sums"], new Set(["tests > a", "tests > d"]));
  expect(tests).toEqual({ "tests > a": "passed", "tests > b": "failed", "tests > c": "skipped", "tests > d": "failed" });
  expect(whys).toEqual({ "tests > d": "assertion `left == right` failed · left: 1 · right: 2" });
});

test.skipIf(!Bun.which("cargo"))("a promise on a Rust test: read by hs verify, run by hs check, and failed by a rename, by #[ignore], by a wrong sum and by code that does not compile", () => {
  const { put, hs } = repo(FILES);
  const src = FILES["src/sums.rs"];
  expect(hs("verify")).toMatchObject({ code: 0 });
  const sound = hs("check");
  expect(sound.out).toContain("2 of 2");
  expect(sound.code).toBe(0);

  put("src/sums.rs", src.replace("adds_one", "adds_uno"));
  expect(hs("verify").out).toContain("its test is gone: src/sums.rs › tests::adds_one");
  put("src/sums.rs", src.replace("#[test]", "#[test]\n    #[ignore]"));
  expect(hs("verify").out).toContain("its test is switched off: tests::adds_one");
  put("src/sums.rs", src.replace("a + b", "a - b"));
  const wrong = hs("check");
  expect(wrong.code).toBe(1);
  expect(wrong.out).toContain("assertion `left == right` failed");
  put("src/sums.rs", src.replace("a + b", "a + "));
  const broken = hs("check");
  expect(broken.code).not.toBe(0);
  expect(broken.out).toContain("cargo test ran nothing of src/sums.rs");
}, 90_000);
