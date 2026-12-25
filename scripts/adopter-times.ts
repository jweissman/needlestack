#!/usr/bin/env bun
// NS-729, NS-809: what every report of hs says on an adopter's clone, and how long it takes. Our own register is small and our main is always up to
// date, so what is slow or wrong at their size does not show here.
// bun scripts/adopter-times.ts CLONE [SLOW_MS]                 what is slow there, and what fails
// bun scripts/adopter-times.ts CLONE [SLOW_MS] --since TAG     and what each report says there that hs at TAG did not (v0.4.5, sprint/S-35)
// It runs this checkout's bin/hs there, two runs of each command, the second counted (a word of a report is run once, after its command), and changes no
// tracked file. The two versions take turns, command by command, so that a busy moment falls on both.

import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import type { Command } from "../apps/haystack/src/commands/registry.ts";

/** Reports that want a word the registry does not give. ITEM, FILE and WORDS are filled in from the clone. */
const ASKED = [
  "stats all", "stats proof", "repo hotspots", "repo nightly", "repo at-stake", "repo at-stake --within 60", "register tidy", "register epics",
  "register --by capability", "register show ITEM", "register history ITEM", "register similar WORDS", "context ITEM", "context FILE", "context WORDS", "explain verify",
  "facts changed", "facts report at-stake", "facts report code-risk", "facts report begun", "facts report changes-together", "facts report stale-capabilities",
];
/** Commands with no report of their own to ask for here, and why. */
export const NOT_ASKED: Record<string, string> = {
  ...Object.fromEntries(["verify", "check", "gate", "measure", "run", "validate", "adopt", "provider", "shadow", "ratchet"].map((c) => [c, "runs what the repository declares"])),
  ...Object.fromEntries(["release", "update"].map((c) => [c, "asks the network"])),
  ...Object.fromEntries(["init", "offboard", "site", "note", "bug", "feature", "set", "land"].map((c) => [c, "is there to write"])),
  ...Object.fromEntries(["kernel", "mcp"].map((c) => [c, "serves until it is stopped"])),
  ...Object.fromEntries(["pin", "metric", "trend", "context", "explain"].map((c) => [c, "wants a name"])),
  db: "is the raw tables, of which each repository keeps its own; facts is asked",
  guru: "asks a model",
  profile: "is about the person, not the repository",
};

const ACTS = new Set(["repo push", "landing run"]);

/** Every report: each command alone, those that want a word, and each word a report offers. Pure. */
export function reads(commands: readonly Pick<Command, "name" | "aspects">[]): string[] {
  const asked = commands.filter((c) => !NOT_ASKED[c.name]);
  const words = asked.flatMap((c) => Object.entries(c.aspects ?? {}).map(([word, by]) => (by === "here" || by === "" ? `${c.name} ${word}` : by)));
  return [...new Set([...alone(asked), ...words])].filter((c) => !ACTS.has(c) && !NOT_ASKED[c]);
}
const alone = (asked: readonly { name: string }[]) => ["", ...asked.map((c) => c.name), ...ASKED];
/** One run or more of each command that reads, without every word of every report: what a test can afford. */
export const READS = alone(COMMANDS.all.filter((c) => !NOT_ASKED[c.name]));

export interface Timed { command: string; ms: number; code: number; lines: number; said: string; out: string }

/** Slowest first, then what did not exit 0. Pure. */
export function report(all: Omit<Timed, "out">[], slow: number): string {
  const line = (t: Omit<Timed, "out">) => `  ${String(Math.round(t.ms)).padStart(6)} ms  hs ${t.command}  (${t.lines} lines)`;
  const late = all.filter((t) => t.ms >= slow).toSorted((a, b) => b.ms - a.ms);
  const bad = all.filter((t) => t.code !== 0);
  const middle = all.map((t) => t.ms).toSorted((a, b) => a - b)[all.length >> 1] ?? 0;
  return [
    `${all.length} reports · half take under ${Math.round(middle)} ms · ${late.length} take ${slow} ms or more · ${bad.length} did not exit 0`,
    ...late.map(line),
    ...bad.map((t) => `  exit ${t.code}  hs ${t.command}: ${t.said}`),
  ].join("\n");
}

/** Without what differs from run to run whatever hs says: how long it took, how long ago, how much hs keeps, how wide a column is, and which hs said it. */
const steady = (text: string) =>
  text.replace(/\bhs \d+\.\d+\.\d+\S*/g, "hs VERSION").replace(/\b\d+(\.\d+)? ?(ms|s|m|min|h)\b( ago)?|\b\d+d ago/g, "TIME").replace(/\b\d+(\.\d+)? [KMG]B\b/g, "SIZE").split("\n").map((l) => l.trim().replace(/\s+/g, " ")).filter(Boolean);

const SHOWN = 6;
/** The reports that say something else than they did, with the lines that went and came; then those that take half as long again, or were not there. Pure. */
export function changed(before: Timed[], after: Timed[]): string {
  const was = new Map(before.map((t) => [t.command, t]));
  const out: string[] = [];
  for (const now of after) {
    const then = was.get(now.command);
    if (!then || (then.code === 2 && now.code !== 2)) {
      out.push(`  hs ${now.command}: a new report, ${now.lines} lines`);
      continue;
    }
    const [a, b] = [steady(then.out), steady(now.out)];
    const [had, has] = [new Set(a), new Set(b)];
    const lines = [...a.filter((l) => !has.has(l)).map((l) => `    - ${l}`), ...b.filter((l) => !had.has(l)).map((l) => `    + ${l}`)];
    const slower = now.ms > then.ms * 1.5 && now.ms - then.ms > 50 ? `  ${Math.round(then.ms)} → ${Math.round(now.ms)} ms` : "";
    const code = then.code === now.code ? "" : `  exit ${then.code} → ${now.code}`;
    if (!lines.length && !slower && !code) continue;
    out.push(`  hs ${now.command}${code}${slower}`, ...lines.slice(0, SHOWN).map((l) => l.slice(0, 180)), ...(lines.length > SHOWN ? [`    … ${lines.length - SHOWN} more lines`] : []));
  }
  return out.join("\n") || "  every report says what it said";
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--since");
  const since = at < 0 ? undefined : args.splice(at, 2)[1];
  const [clone, slow = "400", ...rest] = args;
  if (!clone || rest.length || (at >= 0 && !since) || !(Number(slow) > 0)) {
    console.error("bun scripts/adopter-times.ts CLONE [SLOW_MS] [--since TAG]");
    process.exit(2);
  }
  const here = join(import.meta.dir, "..");
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: here, stdout: "pipe", stderr: "pipe" });
  // Run as a program: `bun bin/hs` would load the clone's own bunfig preload into hs.
  const hs = async (home: string, words: string[]) => {
    const began = performance.now();
    const p = Bun.spawn([join(home, "bin/hs"), ...words], { cwd: clone, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 60_000, env: { ...process.env, NO_COLOR: "1", GIT_NO_LAZY_FETCH: "1" } });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, ms: performance.now() - began, out, said: err.trim().split("\n")[0]!.slice(0, 160) };
  };
  const item = (await hs(here, ["register", "--state", "open", "--ids"])).out.split("\n")[0]!.trim();
  const file = Bun.spawnSync(["git", "ls-files", "*.ts", "*.py", "*.go", "*.rs", "*.js"], { cwd: clone }).stdout.toString().split("\n")[0]!;
  const words = (await hs(here, ["register", "show", item, "--json"])).out.match(/[a-z]{5,}/g)?.slice(-40, -37) ?? ["test"];
  const list = reads(COMMANDS.all).map((c) => ({
    warm: READS.includes(c),
    words: c.split(" ").filter(Boolean).flatMap((w) => (w === "ITEM" ? [item] : w === "FILE" ? [file] : w === "WORDS" ? words : [w])),
  }));
  const ask = async (home: string, { warm, words }: (typeof list)[number], into: Timed[]) => {
    if (warm) await hs(home, words);
    const r = await hs(home, words);
    into.push({ command: words.join(" "), ...r, lines: r.out.split("\n").length - 1 });
  };
  const after: Timed[] = [];
  let before: Timed[] | undefined;
  if (since) {
    const temp = mkdtempSync(join(tmpdir(), "hs-since-"));
    const old = join(temp, "hs");
    try {
      const made = git("worktree", "add", "-q", "--detach", old, `${since}^{commit}`);
      if (made.exitCode) throw new Error(`no hs at ${since}: ${made.stderr.toString().trim()}`);
      symlinkSync(join(here, "node_modules"), join(old, "node_modules"));
      before = [];
      for (const c of list) {
        await ask(old, c, before);
        await ask(here, c, after);
      }
    } finally {
      git("worktree", "remove", "--force", old);
      rmSync(temp, { recursive: true, force: true });
    }
  } else for (const c of list) await ask(here, c, after);
  console.log(report(after, Number(slow)));
  if (before) console.log(`\nsince ${since}:\n${changed(before, after)}`);
}
