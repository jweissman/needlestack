import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const HS = resolve(import.meta.dir, "../../../bin/hs");
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** A repo with main = `base` and the driver set for f.json; each side commits its text; merge theirs into ours. */
function merge(driver: string, base: unknown, ours: unknown, theirs: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "hs-jmerge-"));
  const run = (...a: string[]) => git(dir, ...a);
  run("init", "-q", "-b", "main");
  run("config", "merge.hsj.driver", `bun ${HS} register merge ${driver} %O %A %B`);
  writeFileSync(join(dir, ".gitattributes"), "f.json merge=hsj\n");
  writeFileSync(join(dir, "f.json"), json(base));
  run("add", "-A");
  run("commit", "-qm", "base");
  run("checkout", "-qb", "theirs");
  writeFileSync(join(dir, "f.json"), json(theirs));
  run("commit", "-qam", "theirs");
  run("checkout", "-q", "main");
  writeFileSync(join(dir, "f.json"), json(ours));
  run("commit", "-qam", "ours");
  const r = run("merge", "--no-edit", "theirs");
  return { ok: r.exitCode === 0, out: r.stdout.toString() + r.stderr.toString(), text: readFileSync(join(dir, "f.json"), "utf8") };
}

describe("hs register merge --json (NS-560)", () => {
  const base = [{ id: "a", v: 1 }, { id: "b", v: 1 }];
  test("both sides adding different ids merge clean, and a one-sided edit is taken", () => {
    const m = merge("--json", base, [{ id: "a", v: 2 }, { id: "b", v: 1 }, { id: "c", v: 1 }], [{ id: "a", v: 1 }, { id: "b", v: 1 }, { id: "d", v: 1 }]);
    expect(m.ok).toBe(true);
    expect(m.text).toBe(json([{ id: "a", v: 2 }, { id: "b", v: 1 }, { id: "c", v: 1 }, { id: "d", v: 1 }]));
  });

  test("an object keyed by id merges the same way", () => {
    const m = merge("--json", { a: { s: 1 } }, { a: { s: 1 }, b: { s: 1 } }, { a: { s: 2 } });
    expect(m.ok).toBe(true);
    expect(m.text).toBe(json({ a: { s: 2 }, b: { s: 1 } }));
  });

  test("both sides editing one id differently is a conflict that names the record", () => {
    const m = merge("--json", base, [{ id: "a", v: 2 }, { id: "b", v: 1 }], [{ id: "a", v: 3 }, { id: "b", v: 1 }]);
    expect(m.ok).toBe(false);
    expect(m.out).toContain("[a].v");
  });

  describe("--ratchet lower", () => {
    test("both sides tighten: the stricter wins", () => {
      const m = merge("--ratchet lower", { x: 10, y: 5 }, { x: 8, y: 5 }, { x: 6, y: 4 });
      expect(m.ok).toBe(true);
      expect(m.text).toBe(json({ x: 6, y: 4 }));
    });
    test("a weakened value is refused with a message", () => {
      const m = merge("--ratchet lower", { x: 10 }, { x: 12 }, { x: 8 });
      expect(m.ok).toBe(false);
      expect(m.out).toContain("a weakened value is refused");
    });
    test("a weakening by one side alone is refused, naming the side", () => {
      const m = merge("--ratchet lower", { x: 10, y: 5 }, { x: 10, y: 4 }, { x: 11, y: 5 });
      expect(m.ok).toBe(false);
      expect(m.out).toContain("theirs weakened it from 10 to 11");
    });
    // NS-828: the flag is for bare numbers. A ledger that says each number's direction is judged by it.
    test("a record that says its own direction is judged by it", () => {
      const max = (value: number) => ({ direction: "max", value });
      // git asks the driver only where both sides changed the file.
      const fell = merge("--ratchet lower", { cover: max(80), n: 5 }, { cover: max(80), n: 4 }, { cover: max(70), n: 5 });
      expect(fell.ok).toBe(false);
      expect(fell.out).toContain("cover.value: theirs weakened it from 80 to 70 (higher is stricter)");
      expect(merge("--ratchet lower", { cover: max(80), errors: { direction: "min", value: 9 } }, { cover: max(85), errors: { direction: "min", value: 7 } }, { cover: max(90), errors: { direction: "min", value: 8 } }).text)
        .toBe(json({ cover: max(90), errors: { direction: "min", value: 7 } }));
      expect(merge("--ratchet lower", { cover: max(80) }, { cover: { direction: "min", value: 80 } }, { cover: max(81) }).out).toContain("its direction differs between the sides");
    });
    // NS-826: nine of the forty-four rebases a large repository saw stop in a month stopped on one of these.
    test("no weaker than the trunk's own is no weakening: the trunk ruled it, or the branch gives back what it had tightened", () => {
      const bar = join(mkdtempSync(join(tmpdir(), "hs-bar-")), "trunk.json");
      writeFileSync(bar, json({ x: 12, y: 20 }));
      const flags = `--ratchet lower --bar ${bar}`;
      expect(merge(flags, { x: 10, y: 5 }, { x: 12, y: 5 }, { x: 10, y: 4 }).text).toBe(json({ x: 12, y: 4 }));
      expect(merge(flags, { x: 10, y: 5 }, { x: 12, y: 5 }, { x: 10, y: 6 }).text).toBe(json({ x: 12, y: 6 }));
      expect(merge(flags, { x: 10 }, { x: 12 }, { x: 9 }).text).toBe(json({ x: 9 }));
      const weaker = merge(flags, { x: 10, y: 5 }, { x: 12, y: 5 }, { x: 13, y: 21 });
      expect(weaker.ok).toBe(false);
      expect(weaker.out).toContain("x: theirs weakened it from 10 to 13 (lower is stricter; the bar is 12)");
      expect(weaker.out).toContain("y: theirs weakened it from 5 to 21");
      expect(merge("--json --bar nowhere.json", { x: 1 }, { x: 2 }, { x: 3 }).out).toContain("goes with --ratchet");
      expect(merge("--ratchet lower --bar nowhere.json", { x: 1 }, { x: 2 }, { x: 3 }).out).toContain("--bar nowhere.json: no such file");
    });
    test("higher is stricter with --ratchet higher", () => {
      const m = merge("--ratchet higher", { x: 10 }, { x: 12 }, { x: 15 });
      expect(m.text).toBe(json({ x: 15 }));
    });
  });
});
