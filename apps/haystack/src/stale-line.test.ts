// NS-997: what an answer is as of stands under it, in one line, and is not said once verify has passed on the files as they are.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string;
const write = (p: string, t: string) => writeFileSync(join(root, p), t);
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stdin: "ignore" });
/** Both streams as a terminal shows them, by line. */
const hs = (words: string) =>
  Bun.spawnSync(["sh", "-c", `"$0" "$1" ${words} 2>&1`, process.execPath, join(import.meta.dir, "cli.ts")], { cwd: root, stdin: "ignore", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1" } })
    .stdout.toString().trimEnd().split("\n");

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-stale-line-")));
  write(".haystack", '[provider.own]\ncommand = "sh own.sh"\ninputs = ["items.json", "notes.txt"]\n\n[register]\nsources = ["provider:own"]\n\n[gate.verify]\nrequires = ["lint"]\n');
  write("items.json", JSON.stringify([{ id: "OW-1", what: "the bell is not heard", kind: "defect", state: "open" }]));
  write("own.sh", `printf '{"schema":1,"revision":"%s","items":%s}' "$(git rev-parse HEAD)" "$(cat items.json)"\n`);
  write("notes.txt", "one\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "start");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("what an answer is as of is one line under it, and none after a verify of the files as they are", () => {
  expect(hs("verify --foreground").join("\n")).toContain("verify passed");
  expect(hs("register").join("\n")).not.toContain("as of");
  write("notes.txt", "two\n");
  const said = hs("register");
  expect(said[0]).toContain("OW-1");
  expect(said.at(-1)).toMatch(/^ {2}\(own: as of [0-9a-f]{7,}, when hs verify last passed; its files have changed since\)$/);
  expect(said.filter((l) => l.includes("as of"))).toHaveLength(1);
  // The verify that passes on them again does not end by saying they changed.
  const again = hs("verify --foreground").join("\n");
  expect([again.includes("verify passed"), again.includes("as of")]).toEqual([true, false]);
}, 60_000);
