// bun run ready (NS-1101): is this lane fit to land? In about a minute, what a landing would refuse. 29 gates failed in two weeks of December at some seven minutes each, most of
// them for what one of these says in a second. All the quick questions are asked at once and every answer is given, not the first; then the specs that go through every command, and the
// cheapest of those the change can reach. The landing still runs everything: this only asks first.
//   bun run ready [--quick]     --quick: the first part alone, some five seconds

export type Check = { name: string; argv: string[] };
const hs = (...argv: string[]) => ["bin/hs", ...argv];
const bun = (...argv: string[]) => [process.execPath, ...argv];

/** What takes seconds. land-lanes.ts asks the same before its gate. */
export const QUICK: Check[] = [
  { name: "what a landing refuses before its gate", argv: hs("land", "--dry-run", "--no-gate") },
  { name: "the command index", argv: bun("scripts/gen-commands.ts", "--check") },
  { name: "types", argv: bun("check") },
  { name: "the register and the map", argv: hs("lint") },
  { name: "boundaries", argv: hs("boundaries") },
  { name: "pins", argv: hs("pins") },
  ...["printing", "long_functions", "porcelain_gaps", "type_errors_haystack"].map((r) => ({ name: `ratchet ${r}`, argv: hs("ratchets", r, "--run") })),
];
/** What takes the rest of the minute, side by side: the rules on half the cores, for hs check takes four. */
export const TESTS: Check[] = [
  { name: "the rules every command keeps", argv: bun("scripts/rules.ts") },
  { name: "the cheapest specs this change reaches", argv: hs("check", "--changed", "--within", "30") },
];

export interface Answer {
  name: string;
  ok: boolean;
  seconds: number;
  said: string;
}
export async function ask({ name, argv }: Check, cwd: string): Promise<Answer> {
  const began = performance.now();
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", RULES_WORKERS: String(Math.max(2, navigator.hardwareConcurrency >> 1)) } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { name, ok: code === 0, seconds: (performance.now() - began) / 1000, said: `${out}\n${err}` };
}

/** Of what a failed check printed, the lines that say what is wrong; its last lines where none does. */
export function wrong(said: string, most = 8): string[] {
  // A type error's place is on one line and what it is on the next.
  const lines = said.replace(/^<error file="([^"]+)" line="(\d+)".*>\n/gm, "✗ $1:$2 ").split("\n").map((l) => l.trimEnd()).filter(Boolean);
  const telling = [...new Set(lines.filter((l) => /^\s*(✗|\(fail\)|error:|\d+\. )/.test(l)))];
  const from = telling.length ? telling : lines.slice(-most);
  return [...from.slice(0, most), ...(from.length > most ? [`… ${from.length - most} more`] : [])];
}

/** The specs that hs check says it reached and had no time for (NS-1168): the landing runs them, and may be refused by one. */
export function leftOut(said: string): string[] {
  const lines = said.split("\n");
  const at = lines.findIndex((l) => /^ +left +\? /.test(l));
  if (at < 0) return [];
  const under = lines.slice(at + 1);
  const end = under.findIndex((l) => !/^ {6,}\S/.test(l));
  return [lines[at]!.replace(/^ +left +\? /, "not run here: ").replace(/,? so \d+ promises.*$/, ""), ...under.slice(0, end < 0 ? undefined : end).map((l) => l.trim())];
}

const line = (a: Answer) => [`${a.ok ? "✓" : "✗"} ${a.name}  ${a.seconds.toFixed(1)} s`, ...(a.ok ? [] : wrong(a.said).map((l) => `    ${l.trim()}`)), ...leftOut(a.said).map((l, i) => `${i ? "      " : "    ? "}${l}`)].join("\n");

if (import.meta.main) {
  const root = process.cwd();
  const began = performance.now();
  const answers: Answer[] = [];
  const say = (a: Answer) => (answers.push(a), console.log(line(a)));
  if (Bun.spawnSync(["git", "status", "--porcelain"], { cwd: root }).stdout.toString().trim()) console.log("· not all of this is committed: a landing takes only what is");
  await Promise.all(QUICK.map(async (c) => say(await ask(c, root))));
  // The tests are run also where a quick answer is no: one round tells it all.
  if (!process.argv.includes("--quick")) await Promise.all(TESTS.map(async (c) => say(await ask(c, root))));
  const bad = answers.filter((a) => !a.ok);
  console.log(`\n${bad.length ? `✗ not ready: ${bad.map((a) => a.name).join(", ")}` : "✓ ready, as far as a minute can tell"}  ${((performance.now() - began) / 1000).toFixed(0)} s`);
  process.exit(bad.length ? 1 : 0);
}
