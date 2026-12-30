// NS-749, NS-766: the reports that say where one thing stands give the answer first, in the frame, and keep the rest behind a word.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doctorFrame, type Finding } from "./doctor.ts";
import { draw } from "./frame.ts";

const BIN = join(import.meta.dir, "../../../bin/hs");
const root = mkdtempSync(join(tmpdir(), "hs-brief-"));
const hs = (...words: string[]) => {
  const r = Bun.spawnSync([process.execPath, BIN, ...words], { cwd: root, stdin: "ignore", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
  return { out: r.stdout.toString().trimEnd(), err: r.stderr.toString(), code: r.exitCode };
};

beforeAll(() => {
  const write = (p: string, t: string) => (mkdirSync(join(root, p, ".."), { recursive: true }), writeFileSync(join(root, p), t));
  write(".haystack", '[register]\nsources = ["docs/register.md"]\n\n[boundary.parts]\nfiles = []\nmodules = { shop = ["src/**"], till = ["till/**"] }\nallow = { shop = ["till"] }\n');
  // No date is written on N-1: only git knows how old it is.
  write("docs/register.md", "| id | what | kind | state | pri | owner | needs |\n|---|---|---|---|---|---|---|\n| N-1 | choose a name for the till in src/price.ts | direction | open | P2 | human | |\n| N-2 | the sign waits for the name | requirement | open | P2 | | N-1 |\n");
  write("src/price.ts", "export const price = 1;\n");
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "start");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("hs decide dates an item with no written date from git, as hs stats does, and says which to record (NS-749)", () => {
  const r = hs("decide");
  expect(r.out).toMatch(/^DECIDE {2}\S+ · 1 question waits for a ruling\n {2}D1 {3}choose a name/);
  expect(r.out).toMatch(/N-1 {2}≥?3d {2}holds N-2/);
  expect(r.out).toContain("hs decide D1 --ruling TEXT");
  // What a program reads is as it was: the age the register writes, or none.
  expect(JSON.parse(hs("decide", "--json").out).questions[0].age_days).toBeNull();
});

test("hs capabilities and hs explain say the names in a few lines, and a word lists each in full (NS-749)", () => {
  expect(hs("capabilities").out).toMatch(/^CAPABILITIES {2}\S+ · \d+ tasks that hs can run here by name\n {2}built-in +verify · .*more: hs capabilities built-in/);
  expect(hs("capabilities", "all").out).toMatch(/^ {2}verify +repository:read +Check the register/m);
  expect(hs("explain").out).toContain("more: hs explain all");
  expect(hs("explain", "all").out).toMatch(/^register-set +\S/m);
});

test("hs tutor says the one to take up next and how many are in use; the others' lessons are behind a word (NS-749)", () => {
  const front = hs("tutor").out;
  expect(front).toMatch(/TUTOR {2}\S+ · \d of 10 parts of hs in use/);
  expect(front).toMatch(/\n {2}next +support: /);
  expect(front).not.toContain("[ratchet.todos]");
  expect(hs("tutor", "all").out).toContain("[ratchet.todos]");
});

test("hs state says how much of each kind is kept; the files are behind the kind's word (NS-749)", () => {
  hs("verify");
  const front = hs("state").out;
  expect(front).toMatch(/\n {2}history +\S+ \S+ · what happened here/);
  expect(front).not.toContain("receipts.ndjson");
  expect(hs("state", "history").out).toMatch(/receipts\.ndjson {2}\S+ \S+ {2}v1 {2}a digest/);
});

test("hs domains opens with the parts and their open work; how they rank is behind a word, and a part's name opens it (NS-749)", () => {
  const front = hs("domains").out;
  expect(front).toMatch(/\n {2}shop +1 open/);
  expect(front).not.toContain("pressure =");
  expect(hs("domains", "all").out).toContain("pressure =");
  expect(hs("domains", "shop").out).toContain("N-1  P2  choose a name");
  expect(hs("domains", "nope")).toMatchObject({ code: 2 });
});

test("hs doctor shows only what is not well, counts the rest, and lists every check or one by name (NS-749)", () => {
  const findings: Finding[] = [
    { check: "setup", verdict: "ok", says: ".haystack is here" },
    { check: "gates", verdict: "fail", says: "verify failed", next: "hs verify" },
    { check: "readiness", verdict: "info", says: "1 of 2 capabilities are ready" },
  ];
  expect(draw(doctorFrame(findings, "shop")).split("\n")).toEqual([
    "✗ DOCTOR  shop · 1 to fix now",
    "  gates    ✗ verify failed  → hs verify",
    "  2 other checks are fine: hs doctor all",
    '  Ask it: hs doctor "what should we do first?"',
  ]);
  expect(hs("doctor", "all").out).toMatch(/✓ setup +\.haystack is here/);
  expect(hs("doctor", "setup").out).toMatch(/^ {2}✓ setup +\.haystack is here$/m);
});

test("an empty report is one line that says how to start (NS-749)", () => {
  for (const [name, start] of [["notes handoffs", "hs note -m"], ["support", "[support.NAME]"], ["plan", 'hs plan "what you mean to do"']] as const) {
    const out = hs(...name.split(" ")).out;
    expect({ name, lines: out.split("\n").length }).toEqual({ name, lines: 1 });
    expect(out).toContain(start);
  }
});

test("a tick, an exit code and a heading say the same thing (NS-850)", () => {
  const other = mkdtempSync(join(tmpdir(), "hs-same-"));
  try {
    const put = (p: string, text: string) => writeFileSync(join(other, p), text);
    const run = (...words: string[]) => {
      const r = Bun.spawnSync([process.execPath, BIN, ...words], { cwd: other, stdin: "ignore", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
      return { out: r.stdout.toString().trimEnd(), err: r.stderr.toString(), code: r.exitCode };
    };
    put(".haystack", '[register]\nsources = ["r.md"]\n');
    put("r.md", "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| N-1 | paint the door | direction | open | P3 |\n");
    put("door.txt", "red\n");
    for (const a of [["init", "-qb", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...a], { cwd: other });
    // Nobody waits for it, so it is not counted among what does.
    expect(run("decide").out).toMatch(/nothing needs a ruling\n.*1 more that nobody waits for/);
    expect(run("decide", "--all").out).toMatch(/^✓ DECIDE {2}\S+ · nothing needs a ruling · 1 question that nobody waits for\n/);
    // A receipt is of the files it judged.
    expect(run("verify").code).toBe(0);
    expect(run("doctor", "gates")).toMatchObject({ out: expect.stringContaining("✓ gates"), code: 0 });
    put("r.md", "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| N-1 | paint the door | direction | open | P3 |\n| N-2 | it sticks | defect | open | P0 |\n");
    expect(run("doctor", "gates").out).toContain("and the files have changed since");
    // The exit code is of the check that was asked for.
    expect(run("doctor").code).toBe(1);
    expect(run("doctor", "setup").code).toBe(0);
    // A word that is no check is refused by name, and starts no model; --json answers for the check that was named (NS-858).
    expect(run("doctor", "gatse")).toMatchObject({ out: "", code: 2, err: expect.stringContaining('no check "gatse" here (did you mean gates?)') });
    expect(run("doctor", "gatse", "--json")).toMatchObject({ out: "", code: 2 });
    expect(JSON.parse(run("doctor", "gates", "--json").out).findings.map((f: { check: string }) => f.check)).toEqual(["gates"]);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
}, 30_000);
