// NS-532: examples/issues as a team would use it, with a `gh` that answers from a file: no network, no account.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const REPO = join(import.meta.dir, "../../..");
let root: string;
let bin: string;
const hs = (...a: string[]) => {
  const env = { ...process.env, PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH}`, HAYSTACK_EMBED_ENDPOINT: "" };
  const r = Bun.spawnSync([process.execPath, join(REPO, "apps/haystack/src/cli.ts"), "--root", root, ...a], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), all: r.stdout.toString() + r.stderr.toString() };
};
const issue = (number: number, title: string, labels: string[], over: object = {}) => ({ number, title, state: "OPEN", stateReason: "", createdAt: "2026-11-02T09:00:00Z", labels: labels.map((name) => ({ name })), ...over });
const github = (issues: object[]) => writeFileSync(join(bin, "issues.json"), JSON.stringify(issues));
const asked = () => (existsSync(join(bin, "asked")) ? readFileSync(join(bin, "asked"), "utf8").trim().split("\n") : []);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-issues-")));
  bin = realpathSync(mkdtempSync(join(tmpdir(), "hs-gh-")));
  cpSync(join(REPO, "examples/issues"), root, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${bin}/asked"\n[ -f "${bin}/down" ] && { echo "error connecting to api.github.com" >&2; exit 1; }\ncat "${bin}/issues.json"\n`);
  chmodSync(join(bin, "gh"), 0o755);
  for (const a of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "start"]]) Bun.spawnSync(["git", ...a], { cwd: root });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(bin, { recursive: true, force: true });
});

test("a team's GitHub issues are its register: accepted once, read without asking, never lost to an outage, and written by gh alone (NS-532)", () => {
  github([
    issue(7, "The lamp flickers", ["bug", "P1", "area: lamps"]),
    issue(3, "A bell for the door", ["blocked"]),
    issue(4, "Paint it green", [], { state: "CLOSED", stateReason: "NOT_PLANNED" }),
  ]);
  const v = hs("verify");
  expect({ code: v.code, all: v.all }).toMatchObject({ code: 0 });
  const read = () => (JSON.parse(hs("register", "--json").out).items as Record<string, string>[]).map((i) => [i.id, i.kind, i.state, i.pri || null, i.capability ?? null, i.disposition ?? null]);
  const all = [["GH-3", "requirement", "held", null, null, null], ["GH-4", "requirement", "closed", null, null, "wontfix"], ["GH-7", "defect", "open", "P1", "lamps", null]];
  expect(read()).toEqual(all);
  expect(asked()).toEqual(["issue list --state all --limit 1000 --json number,title,state,stateReason,createdAt,labels"]); // one question, however many reads
  // Inside ten minutes even verify answers from the kept result.
  expect(hs("verify").code).toBe(0);
  expect(asked()).toHaveLength(1);
  // GitHub is down: verify says so, and the register is what it was.
  writeFileSync(join(bin, "down"), "");
  const down = hs("verify", "--fresh");
  expect(down.code).not.toBe(0);
  expect(down.all).toContain("error connecting to api.github.com");
  expect(read()).toEqual(all);
  rmSync(join(bin, "down"));
  // A P0 filed there stops the gate here.
  github([issue(9, "The house is on fire", ["bug", "P0"])]);
  const fire = hs("verify", "--fresh");
  expect(fire.code).not.toBe(0);
  expect(fire.all).toContain("GH-9");
}, 60_000);

test("a change is refused with the gh command that makes it, quoted, and nothing is asked of GitHub (NS-532)", () => {
  github([issue(7, "The lamp flickers", ["bug"])]);
  expect(hs("verify").code).toBe(0);
  const before = asked().length;
  const said = (...a: string[]) => {
    const r = hs("register", ...a, "--apply");
    expect(r.code).not.toBe(0);
    return r.all;
  };
  expect(said("add", "--what", "the door's bell; rm -rf /", "--kind", "defect", "--pri", "P2")).toContain(`gh issue create --title 'the door'\\''s bell; rm -rf /' --body '' --label 'bug' --label 'P2'`);
  expect(said("set", "GH-7", "--state", "wontfix", "--reason", "it is a candle")).toContain("gh issue close 7 --reason 'not planned' --comment 'it is a candle'");
  expect(said("set", "GH-7", "--pri", "P1")).toContain("gh issue edit 7 --add-label 'P1'");
  expect(asked()).toHaveLength(before);
}, 60_000);
