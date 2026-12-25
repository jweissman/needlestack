import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { land } from "./land.ts";
import { renderLanding } from "./landing-record.ts";
import { listLanes, newLane } from "./lanes.ts";
import { mergeRegister } from "./register-merge.ts";

// A landing is some 50 git commands, and a test here may make several: 20 s was too few on a loaded machine, with nothing hung.
setDefaultTimeout(60_000);

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString() + r.stdout.toString());
  return r.stdout.toString().trim();
};

const REGISTER = `# Register

Prose that is not a row.

## Work

| id | what | kind | state | pri |
| --- | --- | --- | --- | --- |
| T-1 | first | defect | open | P1 |
| T-2 | second | defect | open | P2 |
| T-3 | third | defect | open | P2 |

## Later

| id | what | kind | state | pri |
| --- | --- | --- | --- | --- |
| T-9 | ninth | debt | open | P3 |
`;

const edit = (text: string, from: string, to: string) => text.replace(from, to);

describe("hs register merge (NS-95)", () => {
  test("a state change on one side and a new row on the other merge by row id, in place", () => {
    const ours = edit(REGISTER, "| T-1 | first | defect | open |", "| T-1 | first | defect | closed |");
    const theirs = edit(REGISTER, "| T-3 | third | defect | open | P2 |\n", "| T-3 | third | defect | open | P2 |\n| T-4 | fourth | defect | open | P2 |\n");
    const m = mergeRegister(REGISTER, ours, theirs);
    expect(m.conflicts).toEqual([]);
    expect(m.how).toBe("rows");
    expect(m.text).toBe(edit(theirs, "| T-1 | first | defect | open |", "| T-1 | first | defect | closed |"));
  });

  test("both sides adding different new rows keep both, and a theirs-only change is taken", () => {
    const ours = edit(REGISTER, "| T-3 | third | defect | open | P2 |\n", "| T-3 | third | defect | open | P2 |\n| T-4 | ours | defect | open | P2 |\n");
    const theirs = edit(edit(REGISTER, "| T-3 | third | defect | open | P2 |\n", "| T-3 | third | defect | open | P2 |\n| T-5 | theirs | defect | open | P2 |\n"), "| T-2 | second | defect | open |", "| T-2 | second | defect | closed |");
    const m = mergeRegister(REGISTER, ours, theirs);
    expect(m.conflicts).toEqual([]);
    expect(m.text).toContain("| T-4 | ours |");
    expect(m.text).toContain("| T-5 | theirs |");
    expect(m.text).toContain("| T-2 | second | defect | closed |");
    expect(m.text.indexOf("T-4")).toBeLessThan(m.text.indexOf("T-5"));
    expect(m.text.indexOf("T-5")).toBeLessThan(m.text.indexOf("## Later"));
  });

  test("both sides changing the same row differently conflict on that row only", () => {
    const ours = edit(edit(REGISTER, "| T-1 | first | defect | open |", "| T-1 | first | defect | closed |"), "| T-2 | second | defect | open |", "| T-2 | second | defect | held |");
    const theirs = edit(REGISTER, "| T-1 | first | defect | open |", "| T-1 | first | defect | active |");
    const m = mergeRegister(REGISTER, ours, theirs);
    expect(m.conflicts).toEqual(["T-1"]);
    expect(m.text).toContain("<<<<<<< ours\n| T-1 | first | defect | closed | P1 |\n=======\n| T-1 | first | defect | active | P1 |\n>>>>>>> theirs");
    expect(m.text.match(/<<<<<<</g)).toHaveLength(1);
    expect(m.text).toContain("| T-2 | second | defect | held |");
  });

  test("a row one side deleted and the other changed is a marked conflict, whichever side deleted it", () => {
    const deleted = edit(REGISTER, "| T-2 | second | defect | open | P2 |\n", "");
    const changed = edit(REGISTER, "| T-2 | second |", "| T-2 | reworded |");
    for (const [ours, theirs, sides] of [[deleted, changed, "<<<<<<< ours\n=======\n| T-2 | reworded | defect | open | P2 |\n>>>>>>> theirs"], [changed, deleted, "<<<<<<< ours\n| T-2 | reworded | defect | open | P2 |\n=======\n>>>>>>> theirs"]] as const) {
      const m = mergeRegister(REGISTER, ours, theirs);
      expect(m.conflicts).toEqual(["T-2"]);
      expect(m.text).toContain(`| T-1 | first | defect | open | P1 |\n${sides}\n| T-3 |`);
    }
  });

  test("the same change on both sides is no conflict, and a deletion beside an untouched row is taken", () => {
    const same = edit(REGISTER, "| T-1 | first | defect | open |", "| T-1 | first | defect | closed |");
    expect(mergeRegister(REGISTER, same, same).conflicts).toEqual([]);
    const theirs = edit(REGISTER, "| T-2 | second | defect | open | P2 |\n", "");
    const m = mergeRegister(REGISTER, same, theirs);
    expect(m.text).not.toContain("T-2");
    expect(m.text).toContain("| T-1 | first | defect | closed |");
  });

  test("when THEIRS equals BASE the result is OURS, byte for byte, whatever OURS holds", () => {
    const ours = `${edit(REGISTER, "Prose", "Edited prose")}\n\ntrailing   `;
    expect(mergeRegister(REGISTER, ours, REGISTER).text).toBe(ours);
  });

  test("prose edited by THEIRS falls back to git merge-file over the whole text; OURS prose is kept by the row merge", () => {
    const ours = edit(REGISTER, "Prose that", "Our prose that");
    const row = edit(REGISTER, "| T-1 | first | defect | open |", "| T-1 | first | defect | closed |");
    expect(mergeRegister(REGISTER, ours, row).text).toContain("Our prose that");
    const prose = edit(REGISTER, "# Register", "# The register");
    const m = mergeRegister(REGISTER, row, prose);
    expect(m.how).toBe("text");
    expect(m.conflicts).toEqual([]);
    expect(m.text).toContain("# The register");
    expect(m.text).toContain("| T-1 | first | defect | closed |");
    const clash = mergeRegister(REGISTER, edit(REGISTER, "# Register", "# Ours"), prose);
    expect(clash.how).toBe("text");
    expect(clash.conflicts.length).toBeGreaterThan(0);
    expect(clash.text).toContain("<<<<<<< ours");
  });
});

describe("the driver under git", () => {
  const config: HaystackConfig = { register: { sources: ["docs/register.md"] } };
  const cli = join(import.meta.dir, "cli.ts");

  function repo() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-merge-")));
    sh(root, "init", "--quiet", "-b", "main");
    sh(root, "-c", "core.hooksPath=/dev/null", "config", "commit.gpgsign", "false");
    Bun.spawnSync(["mkdir", "-p", join(root, "docs")]);
    writeFileSync(join(root, "docs/register.md"), REGISTER);
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", "register");
    return root;
  }
  const commitRegister = (cwd: string, text: string, msg: string) => {
    writeFileSync(join(cwd, "docs/register.md"), text);
    sh(cwd, "commit", "--quiet", "-am", msg);
  };

  test("git merge with the driver configured and .gitattributes: clean for different rows, conflict markers on the one row both changed", () => {
    const root = repo();
    writeFileSync(join(root, ".gitattributes"), "docs/register.md merge=hs-register\n");
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", "attributes");
    sh(root, "config", "merge.hs-register.driver", `'${process.execPath}' '${cli}' register merge %O %A %B`);
    sh(root, "branch", "other");
    commitRegister(root, edit(REGISTER, "| T-3 | third | defect | open |", "| T-3 | third | defect | closed |"), "close T-3");
    sh(root, "checkout", "--quiet", "other");
    commitRegister(root, edit(REGISTER, "| T-3 | third | defect | open | P2 |\n", "| T-3 | third | defect | open | P2 |\n| T-4 | fourth | defect | open | P2 |\n"), "add T-4");
    sh(root, "checkout", "--quiet", "main");
    sh(root, "merge", "--quiet", "--no-edit", "other");
    const merged = readFileSync(join(root, "docs/register.md"), "utf8");
    expect(merged).toContain("| T-3 | third | defect | closed |");
    expect(merged).toContain("| T-4 | fourth |");

    sh(root, "branch", "c1");
    commitRegister(root, edit(merged, "| T-4 | fourth | defect | open |", "| T-4 | fourth | defect | closed |"), "main T-4");
    sh(root, "checkout", "--quiet", "c1");
    commitRegister(root, edit(merged, "| T-4 | fourth | defect | open |", "| T-4 | fourth | defect | held |"), "c1 T-4");
    sh(root, "checkout", "--quiet", "main");
    const r = Bun.spawnSync(["git", "merge", "--no-edit", "c1"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(1);
    const text = readFileSync(join(root, "docs/register.md"), "utf8");
    expect(text.match(/<<<<<<</g)).toHaveLength(1);
    expect(text).toContain("| T-4 | fourth | defect | closed | P2 |\n=======\n| T-4 | fourth | defect | held | P2 |");
  });

  test("a team's two branches, as docs/haystack/register.md's table says (NS-587)", () => {
    const table = (...rows: string[]) => `| id | what | kind | state | pri |\n|---|---|---|---|---|\n${rows.join("\n")}\n`;
    const one = (state = "open", pri = "P2") => `| TR-1 | the lamp | defect | ${state} | ${pri} |`;
    const two = (pri = "P2") => `| TR-2 | the clock | defect | open | ${pri} |`;
    const three = (what: string) => `| TR-3 | ${what} | defect | open | P2 |`;
    const merge = (ours: string, theirs: string) => {
      const m = mergeRegister(table(one(), two()), ours, theirs);
      return m.conflicts.length ? "conflict" : m.text;
    };
    expect(merge(table(one("closed"), two()), table(one(), two(), three("the bell")))).toBe(table(one("closed"), two(), three("the bell")));
    expect(merge(table(one("closed"), two()), table(one(), two("P1")))).toBe(table(one("closed"), two("P1")));
    expect(merge(table(one("closed"), two()), table(one("closed"), two()))).toBe(table(one("closed"), two()));
    expect(merge(table(one("closed"), two()), table(one("open", "P1"), two()))).toBe("conflict");
    expect(merge(table(one(), two(), three("the bell")), table(one(), two(), three("the door")))).toBe("conflict");
  });

  test("the control: without the driver, git conflicts on those same adjacent edits", () => {
    const root = repo();
    sh(root, "branch", "other");
    commitRegister(root, edit(REGISTER, "| T-3 | third | defect | open |", "| T-3 | third | defect | closed |"), "close T-3");
    sh(root, "checkout", "--quiet", "other");
    commitRegister(root, edit(REGISTER, "| T-3 | third | defect | open | P2 |\n", "| T-3 | third | defect | open | P2 |\n| T-4 | fourth | defect | open | P2 |\n"), "add T-4");
    sh(root, "checkout", "--quiet", "main");
    expect(Bun.spawnSync(["git", "merge", "--no-edit", "other"], { cwd: root, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(1);
  });

  test("hs land stacks two lanes that each touch a different register row without conflict", async () => {
    const root = repo();
    const ctx = { root, config: { ...config, support: { test: { command: "true", permissions: ["repository:read" as const] } }, gate: { land: { requires: ["repo:test"] } } } as HaystackConfig, runner: "test", revision: "test" };
    const a = await newLane(root, "NS-1");
    const b = await newLane(root, "NS-2", { cloneUnderMb: 0 });
    commitRegister(a.path, edit(REGISTER, "| T-3 | third | defect | open |", "| T-3 | third | defect | closed |"), "state change");
    commitRegister(b.path, edit(REGISTER, "| T-3 | third | defect | open | P2 |\n", "| T-3 | third | defect | open | P2 |\n| T-4 | fourth | defect | open | P2 |\n"), "new row");
    const l = await land(ctx, ["NS-1", "NS-2"]);
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "stacked"]);
    expect(l.status).toBe("landed");
    const landed = sh(root, "show", "main:docs/register.md");
    expect(landed).toContain("| T-3 | third | defect | closed |");
    expect(landed).toContain("| T-4 | fourth |");
    expect(Bun.spawnSync(["git", "config", "--get", "merge.hs-register.driver"], { cwd: root }).exitCode).toBe(1); // nothing written to the repository
  });

  test("hs land leaves out the second of two lanes that changed one row differently, and names the register (NS-100)", async () => {
    const root = repo();
    const ctx = { root, config: { ...config, support: { test: { command: "true", permissions: ["repository:read" as const] } }, gate: { land: { requires: ["repo:test"] } } } as HaystackConfig, runner: "test", revision: "test" };
    const a = await newLane(root, "NS-1");
    const b = await newLane(root, "NS-2", { cloneUnderMb: 0 });
    commitRegister(a.path, edit(REGISTER, "| T-3 | third | defect | open |", "| T-3 | third | defect | closed |"), "closed by one");
    commitRegister(b.path, edit(REGISTER, "| T-3 | third | defect | open |", "| T-3 | third | defect | held |"), "held by the other");
    const tip = sh(b.path, "rev-parse", "HEAD");
    const l = await land(ctx, ["NS-1", "NS-2"]);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "conflict"]);
    expect(renderLanding(l)).toContain("LEFT OUT: NS-2");
    expect(renderLanding(l)).toContain("does not apply on the batch with rebase-ff: docs/register.md");
    const landed = sh(root, "show", "main:docs/register.md");
    expect(landed).toContain("| T-3 | third | defect | closed |");
    expect(landed).not.toContain("<<<<<<<");
    expect(sh(b.path, "rev-parse", "HEAD")).toBe(tip);
    expect((await listLanes(root)).find((x) => x.id === "NS-2")!.ahead).toBe(1);
  });
});
