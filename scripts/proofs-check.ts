// bun scripts/proofs-check.ts CLONE [--seed N] [--count N] [--in FOLDER]: is "proved" true? (docs/decisions/2026-12-22-due-by-function.md)
//
// Breaks values, functions and static methods of CLONE's code at random, all at once, and runs every spec hs still calls proved: none may fail. Then those it calls
// due, some of which must, or nothing was broken. CLONE is a scratch copy, never a checkout anybody works in: each file is put
// back at the end, but code that is broken can write anywhere in it, and what it left is named. Its specs must be on record (hs proofs run).
// Run it before a release that touched proofs: it found two wrong answers that 1,600 tests had not (NS-776, NS-777).

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string, or: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : or);
const [clone, seed, count] = [args[0] && resolve(args[0]), flag("--seed", 1), flag("--count", 14)];
if (!clone || !Number.isInteger(seed) || !Number.isInteger(count)) throw new Error("bun scripts/proofs-check.ts CLONE [--seed N] [--count N] [--in FOLDER]");
const hs = join(import.meta.dir, "../bin/hs");
const env = { ...process.env, GIT_NO_LAZY_FETCH: "1" };
const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: clone, env }).stdout.toString();

// A list in the same order for the same seed.
let state = seed;
const random = () => ((state = (state * 48271) % 2147483647), state / 2147483647);
const shuffled = <T>(list: T[]): T[] => list.map((x) => [random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

const VALUE = /^((?: +(?:(?:private|public|protected) )?static (?:readonly )?|(?:export )?const ))(\w+)(: [^=\n]+)? = (-?\d[\d_.]*|"[^"\n]*"|'[^'\n]*'|new Set\(\[[^\]()]*\]\)|\[[^\]()]*\]|\{[^{}()]*\})( as const)?;$/gm;
const METHOD = /^( +(?:(?:private|public|protected) )?static (?:async )?)(\w+)(\()/gm;
/** A function on one opening line: it throws as it is called. */
const FUNCTION = /^((?:export )?(?:async )?function )(\w+)(\(.*\{)$/gm;
const wrong = (v: string) => (/^-?\d/.test(v) ? "987654" : /^["']/.test(v) ? '"BROKEN"' : v[0] === "n" ? "new Set()" : v[0] === "[" ? "[] as any" : "{} as any");
interface Break { file: string; at: number; end: number; name: string; text: string }
const breaks = (kind: RegExp, to: (m: RegExpMatchArray) => string): Break[] =>
  files.flatMap((file) => [...texts.get(file)!.matchAll(kind)].map((m) => ({ file, at: m.index!, end: m.index! + m[0].length, name: m[2]!, text: to(m) })));

const changed = new Set(git("status", "--porcelain", "-z").split("\0").map((l) => l.slice(3)));
const within = args.includes("--in") ? args[args.indexOf("--in") + 1]! : "";
const files = git("ls-files", "-z", "*.ts").split("\0").filter((f) => f.startsWith(within) && f && !changed.has(f) && !/(^|\/)(tests?|e2e|scripts|bench)\/|\.(test|spec|d)\.ts$/.test(f));
const texts = new Map(files.map((f) => [f, readFileSync(join(clone, f), "utf8")]));
// A repository has the one or the other, or both: 14 breaks of ours were none while only methods were looked for (NS-879).
const [values, methods] = [shuffled(breaks(VALUE, (m) => `${m[1]}${m[2]}${m[3] ?? ""} = ${wrong(m[4]!)};`)), shuffled([...breaks(METHOD, (m) => `${m[1]}${m[2]}GONE${m[3]}`), ...breaks(FUNCTION, (m) => `${m[0]} throw new Error("BROKEN");`)])];

const LONGEST = 300_000; // a whole seed took two to four minutes here
const look = () => {
  const r = Bun.spawnSync([hs, "proofs", "--json"], { cwd: clone, stderr: "pipe" });
  if (!r.stdout.length) throw new Error(`hs proofs said nothing: ${r.stderr.toString().trim().split("\n").at(-1)}`);
  const specs = (JSON.parse(r.stdout.toString()) as { specs: { spec: string; state: string }[] }).specs;
  return { due: new Set(specs.filter((s) => s.state !== "proved").map((s) => s.spec)), proved: specs.filter((s) => s.state === "proved").map((s) => s.spec) };
};
const spoiled = new Set<string>();
const back = () => { for (const f of spoiled) writeFileSync(join(clone, f), texts.get(f)!); };
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { back(); process.exit(130); });

async function test(specs: string[]): Promise<{ passed: number; failed: string[] }> {
  if (!specs.length) return { passed: 0, failed: [] };
  const p = Bun.spawn(["bun", "test", "--no-isolate", "--timeout", "30000", ...specs], { cwd: clone, stdout: "pipe", stderr: "pipe" });
  // A break can make a loop that never ends, which no test's own timeout interrupts. The run is stopped then, and that is a failure like any other.
  let stopped = false;
  const limit = setTimeout(() => ((stopped = true), p.kill("SIGKILL")), LONGEST);
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  await p.exited;
  clearTimeout(limit);
  if (stopped) return { passed: 0, failed: [`(stopped) a run of ${specs.length} specs did not end in ${LONGEST / 1000} s`] };
  const n = /^ *(\d+) pass$/m.exec(err + out);
  if (!n) throw new Error(`bun test gave no count: ${err.slice(-300)}`);
  return { passed: Number(n[1]), failed: (err + out).split("\n").filter((l) => l.startsWith("(fail)")) };
}

try {
  const first = look();
  if (first.proved.length < 20) throw new Error(`hs calls ${first.proved.length} specs proved here: run hs proofs run SPEC ... first`);
  let now = first;
  const began = performance.now();
  // One of each in turn. A break that everything runs would leave nothing to check, so it is put back. How many one break makes due is no reason: the specs
  // that start hs are due after any edit of its source, half of all that can be proved since more of them can be (NS-881), and then nothing at all was broken.
  for (let i = 0; spoiled.size < count && i < Math.min(values.length, methods.length) * 2 && performance.now() - began < 60_000; i++) {
    const b = (i % 2 ? methods : values)[i >> 1]!;
    if (spoiled.has(b.file)) continue;
    const text = texts.get(b.file)!;
    spoiled.add(b.file);
    writeFileSync(join(clone, b.file), text.slice(0, b.at) + b.text + text.slice(b.end));
    const then = look();
    if (then.proved.length < first.proved.length / 3) {
      writeFileSync(join(clone, b.file), text);
      spoiled.delete(b.file);
      continue;
    }
    console.log(`  ${b.file} ${b.name}: ${then.due.size - now.due.size} more due`);
    now = then;
  }
  const half = now.proved.length >> 1;
  const [a, b, due] = await Promise.all([test(now.proved.slice(0, half)), test(now.proved.slice(half)), test([...now.due].filter((s) => !first.due.has(s)))]);
  const failed = [...a!.failed, ...b!.failed];
  console.log(`${now.proved.length} specs called proved: ${a!.passed + b!.passed} tests passed, ${failed.length} failed. Those called due: ${due!.failed.length} failed. (seed ${seed}, ${spoiled.size} breaks)`);
  for (const f of failed) console.log(`  ${f}`);
  if (!due!.failed.length) console.log("Nothing that was broken failed a spec, so this says nothing: try another --seed");
  process.exitCode = failed.length || !due!.failed.length ? 1 : 0;
} finally {
  back();
  const left = git("status", "--porcelain", "-z").split("\0").map((l) => l.slice(3)).filter((f) => f && !changed.has(f));
  if (left.length) console.log(`The broken code left these here: ${left.join(", ")}`);
}
