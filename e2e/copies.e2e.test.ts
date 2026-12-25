// NS-741: hs keeps copies of facts so that it need not read them again: caches, and the warehouse. Each must say what reading again would say. So one
// repository goes through every kind of change with its copies kept, and after each it is asked beside a twin that has none.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { STORES } from "../apps/haystack/src/state.ts";
import { fixture, HS, run, type Fixture } from "./harness.ts";

/** What hs may make again from something else: a store added to state.ts as one of these is held to this too. */
const COPIES = STORES.filter((s) => s.class === "cache" || s.class === "projection").map((s) => s.path);
const ASKED = [
  "register --json", "register history WG-1 --json", "atlas --json", "pins", "punchlist --json", "next --json", "lint --json", "ratchets", "stats --json", "stats all", "recon --json",
  "facts item_event --json", "facts item_commit --json", "facts file_change --json", "facts file --json", "facts changed --json", "facts number_event --json",
];

let f: Fixture;
let twins: string;
beforeAll(async () => {
  f = fixture();
  twins = realpathSync(mkdtempSync(join(tmpdir(), "needlestack-twin-")));
});
afterAll(() => {
  f?.cleanup();
  rmSync(twins, { recursive: true, force: true });
});

/** Every answer at `root`, three asked at a time, without what differs from one asking to the next: where it is, how long it took, and what a slow read says of itself (phase.ts). */
async function answers(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const left = ASKED.filter((q) => q !== "pins" && q !== "ratchets");
  const one = async (q: string) => {
    const r = await run([process.execPath, HS, "--root", root, ...q.split(" ")], root, { HAYSTACK_OFFLINE: "1" });
    out[q] = `exit ${r.code}\n${r.stdout}${r.stderr.replace(/^(hs: reading |  › ).*\n/gm, "")}`.replaceAll(realpathSync(root), "ROOT").replaceAll(root, "ROOT").replace(/its command failed: .*/g, "its command failed").replace(/"(ms|duration_ms|at|observed_at|generated_at)": ?("[^"]*"|[\d.]+)/g, '"$1":0').replace(/\b(\d+m[\d.]+s|[\d.]+ ?m?s|\d+[mhd](?= +ago))\b( ago +)?/g, "TIME ").replace(/run-[a-z0-9]+-[a-z0-9]+/g, "RUN");
    // Rows come in the order they were kept, which a question without --order does not promise.
    if (/^facts /.test(q)) out[q] = out[q]!.split(/(?<=\}),?\n/).map((r) => r.trim()).sort().join("\n");
  };
  const asker = async () => {
    for (let q = left.shift(); q; q = left.shift()) await one(q);
  };
  // These two measure, and leave what they found for the others to show: they are asked first, so that both repositories have it.
  await one("pins");
  await one("ratchets");
  await Promise.all([asker(), asker(), asker()]);
  return Object.fromEntries(ASKED.map((q) => [q, out[q]!]));
}

test("every copy of facts hs keeps says what reading them again says, after each kind of change (NS-741)", async () => {
  const commit = (m: string) => (f.git("add", "-A"), f.git("commit", "-qm", m));
  const at = (p: string) => join(f.root, p);
  const register = "docs/register.md";
  const edit = async (from: RegExp | string, to: string) => {
    const was = await f.read(register);
    const now = was.replace(from, to);
    expect(now).not.toBe(was);
    await f.write(register, now);
  };
  const steps: [string, () => unknown][] = [
    ["as it came", () => {}],
    ["an item edited, not committed", () => edit("| open |", "| held |")],
    ["committed", () => commit("WG-1: hold it")],
    ["one word changed for another as long, its time put back to the millisecond", async () => {
      const { atime, mtime } = statSync(at(register));
      await edit("| held |", "| open |");
      utimesSync(at(register), atime, mtime);
    }],
    ["the commit amended", () => (f.git("add", "-A"), f.git("commit", "-q", "--allow-empty", "--amend", "-m", "WG-1: another word"))],
    ["a branch with its own history", async () => (f.git("switch", "-qc", "other"), await edit("| open |", "| closed |"), commit("WG-1: closed on a branch"))],
    ["and back", () => f.git("switch", "-q", "main")],
    ["a merge", () => f.git("merge", "-q", "--no-ff", "-m", "merge other", "other")],
    ["a file moved and another made", () => (renameSync(at("src/widget.ts"), at("src/gadget.ts")), writeFileSync(at("new.test.ts"), "// nothing yet\n"))],
    ["committed whole", () => commit("move a file")],
    ["put back to an older commit", () => f.git("reset", "-q", "--hard", "HEAD~2")],
    ["a file deleted", () => rmSync(at("src/widget.test.ts"))],
  ];
  const wrong: string[] = [];
  let n = 0;
  for (const [what, change] of steps) {
    await change();
    const twin = join(twins, `${n++}`, basename(f.root)); // the same name: some answers begin with it
    cpSync(f.root, twin, { recursive: true, preserveTimestamps: true });
    for (const c of COPIES) rmSync(join(twin, ".git/haystack", c), { recursive: true, force: true });
    const [kept, again] = [await answers(f.root), await answers(twin)];
    for (const q of ASKED) if (kept[q] !== again[q]) {
      const [a, b] = [kept[q]!.split("\n"), again[q]!.split("\n")];
      const same = a.findIndex((l, k) => l !== b[k]);
      const i = same < 0 ? a.length : same;
      wrong.push(`${what}: hs ${q}\n    kept:  ${a.slice(Math.max(0, i - 3), i + 3).join("\n           ").slice(0, 600)}\n    again: ${b.slice(Math.max(0, i - 3), i + 3).join("\n           ").slice(0, 600)}`);
    }
    rmSync(twin, { recursive: true, force: true });
  }
  expect(wrong.join("\n")).toBe("");
}, 180_000);
