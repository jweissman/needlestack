#!/usr/bin/env bun
// NS-729: how long each read command of hs takes on an adopter's clone, and which fail there. Our own register is small and our main is always up
// to date, so what is slow or wrong at their size does not show here.
// bun scripts/adopter-times.ts CLONE [SLOW_MS]   runs this checkout's bin/hs there, two runs of each, the second counted; changes no tracked file.

/** ITEM, FILE and WORDS are filled in from the clone. Nothing here writes, runs a check or asks the network. */
export const READS = [
  "", "stats", "stats all", "stats proof", "next", "decide", "notes", "atlas", "punchlist", "sprint", "lane", "landing", "register", "register --by capability",
  "register show ITEM", "register history ITEM", "register similar WORDS", "register tidy", "register epics", "context ITEM", "context FILE", "context WORDS",
  "pins", "proofs", "lint", "facts", "facts changed", "facts report at-stake", "facts report code-risk", "facts report begun", "facts report changes-together",
  "facts report stale-capabilities", "recon", "upkeep", "repo", "repo nightly", "repo at-stake", "attention",
];

export interface Timed { command: string; ms: number; code: number; lines: number; said: string }

/** Slowest first, then what did not exit 0. Pure. */
export function report(all: Timed[], slow: number): string {
  const line = (t: Timed) => `  ${String(Math.round(t.ms)).padStart(6)} ms  hs ${t.command}  (${t.lines} lines)`;
  const late = all.filter((t) => t.ms >= slow).toSorted((a, b) => b.ms - a.ms);
  const bad = all.filter((t) => t.code !== 0);
  const middle = all.map((t) => t.ms).toSorted((a, b) => a - b)[all.length >> 1] ?? 0;
  return [
    `${all.length} read commands · half take under ${Math.round(middle)} ms · ${late.length} take ${slow} ms or more · ${bad.length} failed`,
    ...late.map(line),
    ...bad.map((t) => `  exit ${t.code}  hs ${t.command}: ${t.said}`),
  ].join("\n");
}

if (import.meta.main) {
  const [clone, slow = "400"] = process.argv.slice(2);
  if (!clone) {
    console.error("bun scripts/adopter-times.ts CLONE [SLOW_MS]");
    process.exit(2);
  }
  const HS = new URL("../bin/hs", import.meta.url).pathname; // run as a program: `bun bin/hs` would load the clone's own bunfig preload into hs
  const hs = async (args: string[]) => {
    const began = performance.now();
    const p = Bun.spawn([HS, ...args], { cwd: clone, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, ms: performance.now() - began, out, said: err.trim().split("\n")[0]!.slice(0, 160) };
  };
  const first = async (...args: string[]) => (await hs(args)).out.split("\n")[0]!.trim();
  const item = await first("register", "--state", "open", "--ids");
  const file = Bun.spawnSync(["git", "ls-files", "*.ts", "*.py", "*.go", "*.rs", "*.js"], { cwd: clone }).stdout.toString().split("\n")[0]!;
  const words = (await hs(["register", "show", item, "--json"])).out.match(/[a-z]{5,}/g)?.slice(-40, -37) ?? ["test"];
  const all: Timed[] = [];
  for (const command of READS) {
    const args = command.split(" ").filter(Boolean).flatMap((w) => (w === "ITEM" ? [item] : w === "FILE" ? [file] : w === "WORDS" ? words : [w]));
    await hs(args);
    const { code, ms, out, said } = await hs(args);
    all.push({ command: args.join(" "), ms, code, lines: out.split("\n").length - 1, said });
  }
  console.log(report(all, Number(slow)));
}
