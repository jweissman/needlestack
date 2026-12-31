// The specification both implementations pass (NS-384): what is asked of a small repository, and the exact answer. scripts/parity.ts asks whether
// hs and hsr agree on many repositories; this asks whether either is right, so the two cannot drift together unseen.
//   bun scripts/conformance.ts                     hs against conformance/cases.json
//   bun scripts/conformance.ts --bin PATH/TO/hsr   another implementation (its front door and its kernel) against the same
//   bun scripts/conformance.ts --update            writes hs's answers as the expected ones: read the diff, it is a change to the contract
// The repository asked is conformance/repo, committed at a fixed date by a fixed author, so its revision is the same everywhere. What is each
// implementation's own (its name and version, the snapshot's stamp) is written <tool> and <stamp>.

import { mkdirSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import native from "../crates/hsr/native.json";
import { OPS } from "../apps/haystack/src/kernel.ts";
import { REQUESTS } from "./parity.ts";

const HOME = join(import.meta.dir, "..");
const FILE = join(HOME, "conformance/cases.json");
const HS = [process.execPath, join(HOME, "apps/haystack/src/cli.ts")];

/** One question: the words after hs, or a kernel request; and its answer. */
export type Case = { argv: string[]; exit: number; stdout: string[] } | { request: { op: string; args?: Record<string, unknown> }; response: unknown } | Judgement;

/** Texts put in a file of conformance/repo: `add` at its end (a new file where there is none), or `put` where `take` was; null takes the file away. */
export type Given = Record<string, { add: string } | { take: string; put: string } | null>;
/** NS-398: the repository changed so, and how verify then judges it. Nothing here is measured: a reading is a file, or `cat` of one. */
export interface Judgement { judge: string; given: Given; outcome: string; verdicts: unknown[] }

const NATIVE: string[][] = native.commands;
/** What is asked of the command line: every native command, each filter with a value it takes and one it does not, and items by id. */
export const ARGV: string[][] = [
  ...NATIVE,
  ["register", "--state", "open"],
  ["register", "--state", "held"],
  ["register", "--state", "open", "--kind", "defect", "--pri", "P1"],
  ["register", "--capability", "basket"],
  ["register", "--capability", "none-such"],
  ["register", "--state", "opne"],
  ["register", "--state", "done"],
  ["register", "--state", "held", "--kind", "direction"],
  ["register", "--where", "kind = defect and pri <= P1"],
  ["register", "--where", "id = NONE-1"],
  ["register", "--where", "colour = red"],
  ["register", "show", "C-1"],
  ["register", "show", "C-1", "NONE-1"],
];
/** What is asked of the kernel: parity's requests, with this repository's ids. */
export const ASKED: { op: string; args?: Record<string, unknown> }[] = [
  ...REQUESTS.map((r) => JSON.parse(JSON.stringify(r).replaceAll("S-28", "C-1").replaceAll('"S-7"', '"C-2"').replaceAll('"c3"', '"basket"'))),
  { op: "items", args: { where: "kind = defect and state = open" } },
  { op: "items", args: { state: "held" } },
];

const gate = (requires: string, more = "") => ({ add: `\n[gate.verify]\nrequires = [${requires}]\n${more}` });
const held = (compare: string, baseline: string | null, now: string | null) => ({ ".haystack": { add: `\n[ratchet.crates]\ncommand = ["cat", "crates.txt"]\nbaseline = "crates.json"\ncompare = "${compare}"\n` }, ...(baseline ? { "crates.json": { add: `{ "value": ${baseline} }\n` } } : {}), ...(now ? { "crates.txt": { add: `${now}\n` } } : {}) });
const twoLaws = { "src/core/basket.ts": { add: 'import { receipt } from "../ui/receipt";\nexport const r = receipt;\n' }, "test/basket.test.ts": { take: "a total is a sum", put: "a sum" } };
/** NS-866: a folder that no module names, where every file must be in one. */
const folder = (...names: string[]) => ({ ".haystack": { take: "allow = { core = [], ui", put: 'files = ["src/**/*.ts"]\ncomplete = true\nallow = { core = [], ui' }, ...Object.fromEntries(names.map((n) => [`src/map/${n}.ts`, { add: "export {};\n" }])) });
/** What verify is asked to judge: each way a rule holds, fails or cannot tell, and what a gate makes of several. */
export const JUDGED: Pick<Judgement, "judge" | "given">[] = [
  { judge: "nothing is wrong", given: {} },
  { judge: "two items share an id", given: { "docs/register.md": { add: "| C-1 | Said twice | defect | open | P2 | basket |  |  |  |\n" } } },
  { judge: "the register's file is gone", given: { "docs/register.md": null } },
  { judge: "a register file holds no register", given: { ".haystack": { take: '["docs/register.md"]', put: '["docs/register.md", "docs/more.md"]' }, "docs/more.md": { add: "# More\n\nNothing yet.\n" } } },
  { judge: "a register table has no rows", given: { ".haystack": { take: '["docs/register.md"]', put: '["docs/register.md", "docs/more.md"]' }, "docs/more.md": { add: "| id | what | state |\n| --- | --- | --- |\n" } } },
  { judge: "a source that is not there stands beside one that is", given: { ".haystack": { take: '["docs/register.md"]', put: '["docs/register.md", "docs/nope.md"]' } } },
  { judge: "a boundary's module matches no file", given: { ".haystack": { add: '\n[boundary.gone]\nmodules = { gone = "src/gone/**" }\n' } } },
  { judge: "a pin's test is renamed", given: { "test/basket.test.ts": { take: "a total is a sum", put: "a sum" } } },
  { judge: "a pin's spec is gone", given: { "test/basket.test.ts": null } },
  { judge: "a pin's test is skipped", given: { "test/basket.test.ts": { take: 'test("a total is a sum"', put: 'test.skip("a total is a sum"' } } },
  { judge: "the core imports the ui", given: { "src/core/basket.ts": twoLaws["src/core/basket.ts"] } },
  // NS-813: a folder leads to its index, and a JavaScript name to the TypeScript it is made from.
  { judge: "the core imports the ui's folder", given: { "src/ui/index.ts": { add: 'export { receipt } from "./receipt.js";\n' }, "src/core/basket.ts": { add: 'import { receipt } from "../ui";\nexport const r = receipt;\n' } } },
  { judge: "the core imports the ui by the name it compiles to", given: { "src/core/basket.ts": { add: 'import { receipt } from "../ui/receipt.js";\nexport const r = receipt;\n' } } },
  { judge: "every file is in a module", given: folder() },
  { judge: "a file is in no module, where each must be", given: folder("a") },
  { judge: "a folder is in no module, where each file must be", given: folder("a", "b", "c", "d") },
  { judge: "a number is at its baseline", given: held("nonincreasing", "3", "3") },
  { judge: "a number is better than its baseline", given: held("nonincreasing", "3", "2") },
  { judge: "a number that may only fall rose", given: held("nonincreasing", "3", "4") },
  { judge: "a number that may only rise fell", given: held("nondecreasing", "3", "2") },
  { judge: "a number has no baseline yet", given: held("nonincreasing", null, "3") },
  { judge: "a number keeps no baseline anywhere", given: { ".haystack": { add: '\n[ratchet.crates]\ncommand = ["cat", "crates.txt"]\n' }, "crates.txt": { add: "3\n" } } },
  { judge: "what counts a number says none", given: held("nonincreasing", "3", "many") },
  { judge: "what counts a number fails", given: held("nonincreasing", "3", null) },
  { judge: "a number's baseline is written where its file is named", given: { ".haystack": { add: '\n[ratchet.crates]\nsource = "crates.json"\nbaseline = 3\n' }, "crates.json": { add: '{ "n": 4 }\n' } } },
  { judge: "a check has a key nobody reads", given: { ".haystack": { add: '\n[ratchet.crates]\nsource = "crates.json"\nmax = 3\n' }, "crates.json": { add: '{ "n": 4 }\n' } } },
  { judge: "two rules fail at once", given: twoLaws },
  { judge: "a gate stops at its first failure", given: { ...twoLaws, ".haystack": gate('"lint", "pins", "boundaries", "register: no open P0"', 'mode = "fail-fast"\n') } },
  { judge: "a gate collects every failure", given: { ...twoLaws, ".haystack": gate('"lint", "pins", "boundaries", "register: no open P0"', 'mode = "collect"\n') } },
  { judge: "a gate wants no open P1, and one is", given: { ".haystack": gate('"register: no open P1"') } },
  { judge: "a gate names a rule there is not", given: { ".haystack": gate('"register"') } },
  { judge: "a gate's rule names a capability that is not there", given: { ".haystack": gate('"register: no open P1 in baskte"') } },
  { judge: "a pin has no command", given: { ".haystack": { add: '\n[pin.p]\ncomand = "false"\n' } } },
  { judge: "a gate requires nothing", given: { ".haystack": { add: '\n[gate.g]\nrequire = ["lint"]\n' } } },
  { judge: "a gate asks only what holds", given: { ...twoLaws, ".haystack": gate('"lint", "register: no open P0"') } },
];

/** What the contract has to ask, and `cases` does not: each native command, each filter, each kernel operation. */
export function missing(cases: Case[]): string[] {
  const argv = cases.flatMap((c) => ("argv" in c ? [c.argv] : []));
  const ops = new Set(cases.flatMap((c) => ("request" in c ? [c.request.op] : [])));
  return [
    ...NATIVE.filter((n) => !argv.some((a) => a.join(" ") === n.join(" "))).map((n) => `hs ${n.join(" ")}`),
    ...native.filters.filter((f) => !argv.some((a) => a.includes(f))).map((f) => `hs register ${f}`),
    ...OPS.filter((op) => !ops.has(op)).map((op) => `kernel ${op}`),
    ...["holds", "fails", "unknown"].filter((o) => !cases.some((c) => "judge" in c && c.outcome === o)).map((o) => `verify to judge that it ${o}`),
  ];
}

/** conformance/repo as a repository whose one commit has the same id on every machine. */
export function fixture(): { root: string; done: () => void } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "hs-conformance-")));
  const root = join(base, "stand");
  cpSync(join(HOME, "conformance/repo"), root, { recursive: true });
  const at = "2026-01-05T12:00:00Z";
  const env = { ...process.env, GIT_AUTHOR_NAME: "c", GIT_AUTHOR_EMAIL: "c@example.invalid", GIT_COMMITTER_NAME: "c", GIT_COMMITTER_EMAIL: "c@example.invalid", GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  for (const a of [["init", "-q", "-b", "main", "--object-format=sha1"], ["config", "core.abbrev", "8"], ["add", "-A"], ["commit", "-qm", "the stand"]]) {
    const r = Bun.spawnSync(["git", ...a], { cwd: root, env });
    if (r.exitCode !== 0) throw new Error(`conformance: git ${a[0]}: ${r.stderr.toString().trim()}`);
  }
  return { root, done: () => rmSync(base, { recursive: true, force: true }) };
}

function own(response: unknown): unknown {
  const r = structuredClone(response) as { snapshot?: string; result?: { tool?: unknown } };
  if (typeof r?.snapshot === "string") r.snapshot = r.snapshot.replace(/:.*$/, ":<stamp>");
  if (r?.result && typeof r.result === "object" && "tool" in r.result) r.result.tool = "<tool>";
  return r;
}

function change(root: string, given: Given) {
  for (const [path, how] of Object.entries(given)) {
    const file = join(root, path);
    const was = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (how === null) rmSync(file);
    else if ("add" in how) mkdirSync(join(file, ".."), { recursive: true }), writeFileSync(file, was + how.add);
    else if (was.split(how.take).length !== 2) throw new Error(`conformance: ${path} does not hold ${JSON.stringify(how.take)} once`);
    else writeFileSync(file, was.replace(how.take, () => how.put));
  }
}

/** Asks an implementation how it judges each changed repository. */
export async function judgements(bin: string[], asked: Pick<Judgement, "judge" | "given">[]): Promise<Judgement[]> {
  return Promise.all(asked.map(async ({ judge, given }) => {
    const { root, done } = fixture();
    try {
      change(root, given);
      const p = Bun.spawn([...bin, "--root", root, "kernel"], { cwd: root, env: envOf(), stdin: new Blob([`${JSON.stringify({ id: 0, op: "verify", args: { tasks: false } })}\n`]), stdout: "pipe", stderr: "ignore" });
      const said = JSON.parse((await new Response(p.stdout).text()).trim().replaceAll(root, "<root>") || "null");
      return { judge, given, outcome: said?.result?.outcome ?? `error: ${said?.error?.message ?? "no answer"}`, verdicts: said?.result?.verdicts ?? [] };
    } finally {
      done();
    }
  }));
}

// A front door hands over what it does not answer, as it does when installed.
const envOf = () => ({ ...process.env, TZ: "UTC", NO_COLOR: "1", HAYSTACK_TELEMETRY: "off", HAYSTACK_OFFLINE: "1", HS_FALLBACK: join(HOME, "bin/hs") });

/** Asks an implementation every question. `bin` is its command line; `bin kernel` answers requests on stdin. */
export async function answers(bin: string[], asked: { argv: string[][]; requests: { op: string; args?: Record<string, unknown> }[] }): Promise<Case[]> {
  const { root, done } = fixture();
  const env = envOf();
  const ask = async (argv: string[], stdin?: string) => {
    const p = Bun.spawn([...bin, "--root", root, ...argv], { cwd: root, env, stdin: stdin === undefined ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "ignore" });
    return { stdout: await new Response(p.stdout).text(), exit: await p.exited };
  };
  try {
    const said = await Promise.all(asked.argv.map(async (argv): Promise<Case> => {
      const { stdout, exit } = await ask(argv);
      return { argv, exit, stdout: stdout.replaceAll(root, "<root>").split("\n") };
    }));
    const { stdout } = await ask(["kernel"], `${asked.requests.map((r, id) => JSON.stringify({ id, ...r })).join("\n")}\n`);
    const lines = stdout.trim().split("\n");
    return [...said, ...asked.requests.map((request, k): Case => ({ request, response: own(JSON.parse((lines[k] ?? "null").replaceAll(root, "<root>"))) }))];
  } finally {
    done();
  }
}

export const nameOf = (c: Case) => ("judge" in c ? `judge: ${c.judge}` : "argv" in c ? `hs ${c.argv.join(" ")}` : `kernel ${c.request.op}${c.request.args ? ` ${JSON.stringify(c.request.args)}` : ""}`);
export const readCases = (): Case[] => (existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")).cases as Case[]) : []);

/** The cases an implementation answers otherwise, each with the first place it differs. */
export async function differs(bin: string[], cases: Case[]): Promise<{ name: string; at: string }[]> {
  const { differences } = await import("./parity.ts");
  const got = await answers(bin, { argv: cases.flatMap((c) => ("argv" in c ? [c.argv] : [])), requests: cases.flatMap((c) => ("request" in c ? [c.request] : [])) });
  got.push(...(await judgements(bin, cases.flatMap((c) => ("judge" in c ? [c] : [])))));
  const by = new Map<string, Case>(got.map((c) => [nameOf(c), c]));
  return cases.flatMap((c) => {
    const d = differences(c, by.get(nameOf(c)));
    return d.length ? [{ name: nameOf(c), at: d[0]! }] : [];
  });
}

if (import.meta.main) {
  const at = process.argv.indexOf("--bin");
  if (process.argv.includes("--update")) {
    const cases = [...(await answers(HS, { argv: ARGV, requests: ASKED })), ...(await judgements(HS, JUDGED))];
    writeFileSync(FILE, `${JSON.stringify({ about: "The contract of hs and hsr over conformance/repo; written by bun scripts/conformance.ts --update (docs/haystack/kernel.md)", cases }, null, 1)}\n`);
    console.log(`conformance: wrote ${cases.length} cases`);
  } else {
    const cases = readCases();
    const bad = await differs(at > 0 ? [resolve(process.argv[at + 1]!)] : HS, cases);
    const gone = missing(cases);
    for (const b of bad) console.log(`(fail) conformance: ${b.name}: expected ≠ answered at ${b.at}`);
    for (const g of gone) console.log(`(fail) conformance: no case asks ${g}`);
    console.log(`conformance: ${cases.length - bad.length} of ${cases.length} answered as written`);
    process.exitCode = bad.length || gone.length ? 1 : 0;
  }
}
