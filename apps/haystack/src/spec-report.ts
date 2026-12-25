// The report a suite writes of its own run (NS-841). A support task with report = "junit" is given a file to write, in $HAYSTACK_REPORT, new for
// each run, so what is in it is of this run. hs check takes a promised test the report names as passed, and runs every spec it cannot take so.
// Where the task's pass is kept (cache_inputs), its report is too, and is taken when the pass is (NS-883).

import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRaw } from "./git.ts";
import { writeAtomic } from "./lock.ts";
import { fileHashes, KEPT_PASSES, type PassRecord, sharedDir } from "./measure.ts";
import { declaredTestsIn, namesOf, specResults, type TestEnd } from "./pins.ts";

export interface SuiteReport {
  task: string;
  /** Why nothing is taken from it. */
  unread?: string;
  specs: Map<string, { tests: Record<string, TestEnd> }>;
  /** The names two tests of one spec share, each as "spec\0name". */
  twice: Set<string>;
  /** The files as the run began; for a kept report, as they were when it was taken. */
  files: Map<string, string>;
  /** When the run was, where it is not of this command. */
  at?: string;
}

/** Every file git does not ignore, with what tells that it was written again. */
function filesAt(root: string): Map<string, string> {
  return new Map((gitRaw(root, "ls-files", "-coz", "--exclude-standard") ?? "").split("\0").filter(Boolean).map((f) => {
    const at = lstatSync(join(root, f), { bigint: true, throwIfNoEntry: false });
    return [f, at ? `${at.size} ${at.mtimeNs} ${at.ino}` : "gone"];
  }));
}

const movedIn = (was: Map<string, string>, now: Map<string, string>) => [...new Set([...was.keys(), ...now.keys()])].find((f) => was.get(f) !== now.get(f));

/** What the file says, or why it says nothing. A report that was cut off, or one that hides why its run failed, is taken for none. */
function read(path: string, failed: boolean): Pick<SuiteReport, "specs" | "twice" | "unread"> {
  const none = (unread: string) => ({ unread, specs: new Map(), twice: new Set<string>() });
  let xml: string;
  try {
    xml = readFileSync(path, "utf8");
  } catch {
    return none("wrote no report");
  }
  const twice = new Set<string>();
  const specs = specResults(xml, twice);
  if (!xml.trimEnd().endsWith("</testsuites>") || !specs.size) return none("wrote a report that is not a whole junit report of tests");
  if (failed && ![...specs.values()].some((s) => Object.values(s.tests).includes("failed"))) return none("failed, and its report names no failed test");
  return { specs, twice };
}

/** Runs a task that declares a report, telling it where to write, and keeps what it wrote in `into`. */
export async function withReport<R extends { exitCode: number; timedOut?: string }>(root: string, task: string, form: string, into: SuiteReport[], run: (env: Record<string, string>) => Promise<R>): Promise<R> {
  if (form !== "junit") {
    into.push({ task, unread: `declares report = ${JSON.stringify(form)}, and hs reads "junit" only`, specs: new Map(), twice: new Set(), files: new Map() });
    return run({ HAYSTACK_REPORT: "" });
  }
  const dir = mkdtempSync(join(tmpdir(), "haystack-report-"));
  try {
    const path = join(dir, "junit.xml");
    const files = filesAt(root);
    const r = await run({ HAYSTACK_REPORT: path });
    into.push({ task, files, ...read(path, r.exitCode !== 0 || !!r.timedOut) });
    return r;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A report as it is kept: each spec with its content's hash, since a task may not declare its specs among its inputs. */
interface Kept { version: 1; specs: [spec: string, hash: string, tests: Record<string, TestEnd>][]; twice: string[] }
const keptAt = (root: string): string | undefined => { const d = sharedDir(root); return d && join(d, "reports"); };
const fileOf = (task: string, digest: string) => `${task}@${digest.replace(/\W/g, "-")}.json.zst`;

/** Keeps the report of a run that passed beside its pass, which is found by the same digest. Not one whose files changed under it. */
export async function keepReport(root: string, digest: string, r: SuiteReport): Promise<void> {
  const dir = keptAt(root);
  if (!dir || r.unread || movedIn(r.files, filesAt(root))) return;
  try {
    const hashes = fileHashes(root);
    // A suite run from a folder names its files from there: those are not at the root.
    const specs = [...r.specs].flatMap(([spec, { tests }]): Kept["specs"] => (r.files.has(spec) ? [[spec, hashes.of(spec, statSync(join(root, spec), { bigint: true })), tests]] : []));
    mkdirSync(dir, { recursive: true });
    await writeAtomic(join(dir, fileOf(r.task, digest)), Bun.zstdCompressSync(JSON.stringify({ version: 1, specs, twice: [...r.twice] } satisfies Kept)));
    const mine = readdirSync(dir).filter((f) => f.startsWith(`${r.task}@`)).map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at);
    for (const { f } of mine.slice(KEPT_PASSES)) rmSync(join(dir, f), { force: true });
  } catch {
    // what is not kept is run again
  }
}

/** The report kept with a pass, for the specs that are as they were; undefined where none was. */
export function keptReport(root: string, task: string, pass: PassRecord): SuiteReport | undefined {
  const dir = keptAt(root);
  try {
    const k = JSON.parse(Bun.zstdDecompressSync(readFileSync(join(dir!, fileOf(task, pass.digest)))).toString("utf8")) as Kept;
    if (k.version !== 1) return undefined;
    const files = filesAt(root);
    const hashes = fileHashes(root);
    const same = k.specs.filter(([spec, hash]) => files.has(spec) && hashes.of(spec, statSync(join(root, spec), { bigint: true })) === hash);
    return { task, at: pass.at, files, twice: new Set(k.twice), specs: new Map(same.map(([spec, , tests]) => [spec, { tests }])) };
  } catch {
    return undefined;
  }
}

/** Whether a report names each of these tests of a spec once, as passed, and no test of the spec as failed. */
function proves({ specs, twice }: SuiteReport, spec: string, tests: string[]): boolean {
  const had = specs.get(spec)?.tests;
  if (!had || Object.values(had).includes("failed")) return false;
  return tests.every((t) => {
    const names = namesOf(had, t);
    // One pin by a template is every test made from it; one plain name is one test.
    return names.length > 0 && (names.length === 1 || t.includes("${")) && names.every((n) => had[n] === "passed" && !twice.has(`${spec}\0${n}`));
  });
}

export interface Told {
  /** The specs that need no run of their own, each with its tests as the report has them. */
  passed: Map<string, Record<string, TestEnd>>;
  /** The tasks whose reports say so. */
  by: string[];
  /** When the earliest of those ran, where one is kept from an earlier run. */
  at?: string;
  unread: string[];
  /** Tests hs reads in a spec that its whole run did not have, each as "spec › name" (NS-874): the spec is read wrongly, or the test is never declared. */
  misread: string[];
}

/** The names hs reads in the specs of a report that the report has not. A spec with a failed test may have stopped before it declared them all. */
function misreadIn(root: string, { specs }: SuiteReport): string[] {
  return [...specs].flatMap(([spec, { tests }]) => {
    if (Object.values(tests).includes("failed")) return [];
    let source: string;
    try {
      source = readFileSync(join(root, spec), "utf8");
    } catch {
      return []; // the suite ran from a folder, and names its files from there
    }
    return [...(declaredTestsIn(spec, source)?.keys() ?? [])].filter((name) => !namesOf(tests, name).length).map((name) => `${spec} › ${name}`);
  });
}

/**
 * Which of the specs due the reports of this run prove. `claimed` is each spec with the tests promises name in it. A report counts only while the
 * files are as its run found them, and never for a spec whose path also ends another file's: a suite run from a folder names its files from there.
 */
export function settle(root: string, reports: readonly SuiteReport[], claimed: ReadonlyMap<string, string[]>): Told {
  const out: Told = { passed: new Map(), by: [], unread: [], misread: [] };
  const now = filesAt(root);
  const good = reports.filter((r) => {
    if (r.unread) return out.unread.push(`repo:${r.task} ${r.unread}`), false;
    const changed = movedIn(r.files, now);
    if (changed) out.unread.push(`${changed} changed since repo:${r.task} began, so its report is not of these files`);
    return !changed;
  });
  out.misread = [...new Set(good.flatMap((r) => misreadIn(root, r)))];
  for (const [spec, tests] of claimed) {
    if ([...now.keys()].some((f) => f.endsWith(`/${spec}`))) continue;
    if (good.some((r) => Object.values(r.specs.get(spec)?.tests ?? {}).includes("failed"))) continue;
    const by = good.find((r) => proves(r, spec, tests));
    if (!by) continue;
    out.passed.set(spec, by.specs.get(spec)!.tests);
    if (!out.by.includes(by.task)) out.by.push(by.task);
    if (by.at && !(out.at && out.at < by.at)) out.at = by.at;
  }
  return out;
}
