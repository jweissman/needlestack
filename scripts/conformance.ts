// The specification both implementations pass (NS-384): what is asked of a small repository, and the exact answer. scripts/parity.ts asks whether
// hs and hsr agree on many repositories; this asks whether either is right, so the two cannot drift together unseen.
//   bun scripts/conformance.ts                     hs against conformance/cases.json
//   bun scripts/conformance.ts --bin PATH/TO/hsr   another implementation (its front door and its kernel) against the same
//   bun scripts/conformance.ts --update            writes hs's answers as the expected ones: read the diff, it is a change to the contract
// The repository asked is conformance/repo, committed at a fixed date by a fixed author, so its revision is the same everywhere. What is each
// implementation's own (its name and version, the snapshot's stamp) is written <tool> and <stamp>.

import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import native from "../crates/hsr/native.json";
import { OPS } from "../apps/haystack/src/kernel.ts";
import { REQUESTS } from "./parity.ts";

const HOME = join(import.meta.dir, "..");
const FILE = join(HOME, "conformance/cases.json");
const HS = [process.execPath, join(HOME, "apps/haystack/src/cli.ts")];

/** One question: the words after hs, or a kernel request; and its answer. */
export type Case = { argv: string[]; exit: number; stdout: string[] } | { request: { op: string; args?: Record<string, unknown> }; response: unknown };

const NATIVE: string[][] = native.commands;
/** What is asked of the command line: every native command, each filter with a value it takes and one it does not, and items by id. */
export const ARGV: string[][] = [
  ...NATIVE,
  ["register", "--state", "open"],
  ["register", "--state", "open", "--kind", "defect", "--pri", "P1"],
  ["register", "--capability", "basket"],
  ["register", "--capability", "none-such"],
  ["register", "show", "C-1"],
  ["register", "show", "C-1", "NONE-1"],
];
/** What is asked of the kernel: parity's requests, with this repository's ids. */
export const ASKED: { op: string; args?: Record<string, unknown> }[] = [
  ...REQUESTS.map((r) => JSON.parse(JSON.stringify(r).replaceAll("S-28", "C-1").replaceAll('"S-7"', '"C-2"').replaceAll('"c3"', '"basket"'))),
  { op: "items", args: { where: "kind = defect and state = open" } },
];

/** What the contract has to ask, and `cases` does not: each native command, each filter, each kernel operation. */
export function missing(cases: Case[]): string[] {
  const argv = cases.flatMap((c) => ("argv" in c ? [c.argv] : []));
  const ops = new Set(cases.flatMap((c) => ("request" in c ? [c.request.op] : [])));
  return [
    ...NATIVE.filter((n) => !argv.some((a) => a.join(" ") === n.join(" "))).map((n) => `hs ${n.join(" ")}`),
    ...native.filters.filter((f) => !argv.some((a) => a.includes(f))).map((f) => `hs register ${f}`),
    ...OPS.filter((op) => !ops.has(op)).map((op) => `kernel ${op}`),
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

/** Asks an implementation every question. `bin` is its command line; `bin kernel` answers requests on stdin. */
export async function answers(bin: string[], asked: { argv: string[][]; requests: { op: string; args?: Record<string, unknown> }[] }): Promise<Case[]> {
  const { root, done } = fixture();
  // A front door hands over what it does not answer, as it does when installed.
  const env = { ...process.env, TZ: "UTC", NO_COLOR: "1", HAYSTACK_TELEMETRY: "off", HAYSTACK_OFFLINE: "1", HS_FALLBACK: join(HOME, "bin/hs") };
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

export const nameOf = (c: Case) => ("argv" in c ? `hs ${c.argv.join(" ")}` : `kernel ${c.request.op}${c.request.args ? ` ${JSON.stringify(c.request.args)}` : ""}`);
export const readCases = (): Case[] => (existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")).cases as Case[]) : []);

/** The cases an implementation answers otherwise, each with the first place it differs. */
export async function differs(bin: string[], cases: Case[]): Promise<{ name: string; at: string }[]> {
  const { differences } = await import("./parity.ts");
  const got = await answers(bin, { argv: cases.flatMap((c) => ("argv" in c ? [c.argv] : [])), requests: cases.flatMap((c) => ("request" in c ? [c.request] : [])) });
  const by = new Map(got.map((c) => [nameOf(c), c]));
  return cases.flatMap((c) => {
    const d = differences(c, by.get(nameOf(c)));
    return d.length ? [{ name: nameOf(c), at: d[0]! }] : [];
  });
}

if (import.meta.main) {
  const at = process.argv.indexOf("--bin");
  if (process.argv.includes("--update")) {
    const cases = await answers(HS, { argv: ARGV, requests: ASKED });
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
