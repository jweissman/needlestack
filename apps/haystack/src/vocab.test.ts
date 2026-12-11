// NS-327: the vocabulary (docs/design/2026-12-11-vocabulary.md): removes, lane add/remove, bare status, repository aliases, decisions, synonyms, --grep.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");

function repo(haystack = "", files: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-vocab-")));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n${haystack}`);
  writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| T-1 | one apple | defect | open | P1 |\n| T-2 | two pears | defect | open | P2 |\n");
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  git("add", ".");
  git("commit", "-qm", "base");
  return root;
}
const hs = (root: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env: { ...process.env, NO_COLOR: "1", HAYSTACK_RUNNER: "local:test" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const haystack = (root: string) => readFileSync(join(root, ".haystack"), "utf8");

const CHECKS = `
[pin.p1]
command = "true"

[ratchet.r1]
command = "echo 1"
compare = "nonincreasing"
baseline = "ratchets/r1.json"

[measure.m1]
command = "echo 2"

[pin.keep]
command = "true"
`;

test("pin, ratchet and measure remove: a dry run unless --apply, the reverse of add", () => {
  const root = repo(CHECKS);
  for (const [kind, name] of [["pin", "p1"], ["ratchet", "r1"], ["measure", "m1"]] as const) {
    const dry = hs(root, kind, "remove", name);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain(`dry run: remove ${kind} ${name}`);
    expect(haystack(root)).toContain(`[${kind}.${name}]`);
    const done = hs(root, kind, "remove", name, "--apply");
    expect(done.code).toBe(0);
    expect(haystack(root)).not.toContain(`[${kind}.${name}]`);
  }
  expect(haystack(root)).toContain("[pin.keep]");
  expect(haystack(root)).not.toContain("baseline");
});

test("a ratchet's baseline file is left and named", () => {
  const root = repo(CHECKS, { "ratchets/r1.json": "{}" });
  expect(hs(root, "ratchet", "remove", "r1").out).toContain("ratchets/r1.json is left in place");
  hs(root, "ratchet", "remove", "r1", "--apply");
  expect(readFileSync(join(root, "ratchets/r1.json"), "utf8")).toBe("{}");
});

test("remove refuses what a gate requires by name, and names the gate", () => {
  const root = repo(`${CHECKS}\n[gate.ship]\nrequires = ["pin:p1", "ratchet:r1", "measure:m1 < 5"]\n`);
  for (const [kind, name] of [["pin", "p1"], ["ratchet", "r1"], ["measure", "m1"]] as const) {
    const r = hs(root, kind, "remove", name, "--apply");
    expect(r.code).toBe(2);
    expect(r.err).toContain("gate ship requires");
    expect(haystack(root)).toContain(`[${kind}.${name}]`);
  }
  expect(hs(root, "pin", "remove", "nope").err).toContain("no pin nope");
});
