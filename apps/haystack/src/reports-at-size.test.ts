// NS-713: every named question is asked of a repository the size of a real adopter's, and answers in a moment. The slow
// changes-together (NS-712) and the crash of at-stake (NS-709) were both invisible in fixtures with a handful of rows.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { COMMANDS } from "./commands/index.ts";
import { typedAs } from "./commands/registry.ts";
import { context, options } from "./commands/kit.ts";
import { booleanFlags, unknownFlag } from "./commands/registry.ts";
import { topicOf } from "./commands/texts.ts";
import { unknownWord } from "./commands/words.ts";
import { REPORTS } from "./fact-reports.ts";
import { FILE as PROOFS, VERSION } from "./proofs.ts";
import { warehouse } from "./warehouse.ts";

/** What Kyrie's clone held on 2026-12-22, rounded: commits, files, items, pinned specs, CI runs and the tests in each. */
const SIZE = { commits: 9000, files: 4000, items: 1200, specs: 1100, runs: 14, cases: 8 };
/** Seconds. All of them take under two here; the faults this is for took over a minute, or never answered. */
const LIMIT = 15;
let root: string;

const day = (n: number) => new Date(Date.now() - n * 86_400_000);
/** What the list reports need besides (NS-766): rulings, streams, epics, and initiatives over readings of a sprint. */
const NAMED = { decisions: 70, streams: 9, epics: 12, initiatives: 11 };
const each = (n: number, of: (k: number) => string) => Array.from({ length: n }, (_, k) => of(k)).join("");
const LISTS = [
  each(NAMED.streams, (k) => `\n[stream.area-${k}]\nabout = "the work on part ${k} and what stands next to it"\nwhere = "capability = c${k + 180}"\n`),
  each(NAMED.epics, (k) => `\n[epic.theme-${k}]\nabout = "what part ${k} should become"\nwhere = "capability = c${k + 170}"\n`),
  each(NAMED.initiatives, (k) => `\n[measure.size-${k}]\ncommand = "echo 1"\n\n[initiative.lean-${k}]\nmeasure = "size-${k}"\nper_sprint = "-2%"\n`),
].join("");
const code = (n: number) => `src/part${n % 40}/file${n % SIZE.files}.ts`;
const spec = (n: number) => `test/part${n % 40}/file${n % SIZE.specs}.test.ts`;

/** The whole history in one stream: git reads nine thousand commits in about a second this way. */
function history(): string {
  const out: string[] = [];
  const file = (path: string, text: string) => out.push(`M 100644 inline ${path}`, `data ${Buffer.byteLength(text)}`, text);
  const rows = (k: number) => Array.from({ length: SIZE.items }, (_, i) => `| K-${i + 1} | the part ${i % 40} should keep word${i % 300} | ${i % 3 ? "defect" : "requirement"} | ${i < k * 12 ? "closed" : "open"} | P${1 + (i % 3)} | c${i % 300} |`).concat("| K-9001 | two parsers read one table | debt | open | P2 | c7 |", "| K-9002 | asked of no part | requirement | open | P2 | gone |");
  const caps = Array.from({ length: 300 }, (_, c) => [`- \`c${c}\` capability ${c}`, ...Array.from({ length: SIZE.specs }, (_, s) => s).filter((s) => s % 300 === c).map((s) => `  - pin: part ${s} holds (K-${s + 1}) → ${spec(s)} › \`holds ${s}\``)].join("\n"));
  for (let n = 0; n < SIZE.commits; n++) {
    const subject = n % 2 ? `K-${1 + (n % SIZE.items)}: change ${n}` : `change ${n}`;
    const at = Math.round(day(((SIZE.commits - n) * 60) / SIZE.commits).getTime() / 1000);
    out.push("commit refs/heads/main", `committer t <t@t> ${at} +0000`, `data ${subject.length}`, subject);
    if (!n) {
      file(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n\n[ratchet.debt]\ncommand = "exit 9"\nbaseline = "debt.json"\n\n[boundary.components]\nfiles = []\nmodules = { low = ["src/part1*/**"], rest = ["src/**"] }\n' + LISTS);
      file("atlas.md", `# Atlas\n\n## Parts\n\n${caps.join("\n")}\n`);
      for (let f = 0; f < SIZE.files; f++) file(code(f), `export const at = ${f};\n`);
      for (let s = 0; s < SIZE.specs; s++) file(spec(s), `test("holds ${s}", () => {});\n`);
      for (let d = 0; d < NAMED.decisions; d++) file(`docs/decisions/${day(d).toISOString().slice(0, 10)}-ruling-${d}.md`, `# The way part ${d} is kept, decided after the trial of it\n\nIt supersedes the ruling before it.\n`);
      file("docs/sprints/S-1.md", `# Sprint S-1: ${day(2).toISOString().slice(0, 10)} → ${day(-12).toISOString().slice(0, 10)}\n`);
    }
    if (n % 100 === 0) file("r.md", `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${rows(n / 100).join("\n")}\n`);
    if (n % 101 === 0) file("debt.json", `{"value": ${SIZE.commits - n}}\n`);
    // Neighbours change together, as they do in life: eight files of a run that moves slowly through the tree.
    for (let f = 0; f < 8; f++) file(code(Math.floor(n / 9) * 5 + ((n * 7 + f * 3) % 24)), `export const at = ${n};\n`);
    file(spec(n), `test("holds ${n % SIZE.specs}", () => {}); // ${n}\n`);
  }
  return `${out.join("\n")}\n`;
}

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-size-")));
  const git = (args: string[], stdin?: string) => {
    const r = Bun.spawnSync(["git", ...args], { cwd: root, stdin: stdin === undefined ? "ignore" : Buffer.from(stdin), stdout: "pipe", stderr: "pipe" });
    if (r.exitCode) throw new Error(r.stderr.toString().slice(0, 500));
  };
  git(["init", "-q", "-b", "main"]);
  git(["fast-import", "--quiet"], history());
  git(["reset", "-q", "--hard"]);
  const store = join(root, ".git/haystack");
  mkdirSync(join(store, "mirror/github/tests"), { recursive: true });
  const runs = Array.from({ length: SIZE.runs }, (_, n) => {
    const files = Array.from({ length: SIZE.specs * 2 }, (_, s) => ({ report: `j${s % 2}`, file: spec(s), ms: (n > 10 ? 9000 : 1000) + s, cases: Array.from({ length: SIZE.cases }, (_, c) => ({ name: c ? `also ${c}` : `holds ${s % SIZE.specs}`, status: s % 97 || n % 2 === 0 ? "passed" : "failed", ms: 1 })) }));
    writeFileSync(join(store, `mirror/github/tests/${n + 1}-1.json.gz`), gzipSync(JSON.stringify(files), { level: 1 }));
    const at = day(SIZE.runs - n).toISOString();
    return JSON.stringify({ id: n + 1, attempt: 1, workflow: "ci", path: ".github/workflows/ci.yml", event: "push", branch: "main", sha: `${n % 7}`, conclusion: "failure", created_at: at, started_at: at, completed_at: at, observed_at: at, reports: "kept", jobs: Array.from({ length: 30 }, (_, j) => ({ id: j, name: `job ${j}`, conclusion: (j + n) % 5 ? "success" : "failure", started_at: at, completed_at: at, failed_steps: [] })) });
  });
  writeFileSync(join(store, "readings.ndjson"), each(NAMED.initiatives, (k) => [3, 0].map((ago) => `${JSON.stringify({ kind: "measure", name: `size-${k}`, at: day(ago).toISOString(), revision: "a", value: 100 + ago, cached: false })}\n`).join("")));
  writeFileSync(join(store, "mirror/github/runs.ndjson"), `${runs.join("\n")}\n`);
  const inputs = Array.from({ length: SIZE.files }, (_, f) => ["f", code(f)]);
  const specs = Object.fromEntries(Array.from({ length: SIZE.specs }, (_, s) => [spec(s), { inputs: inputs.map((_, f) => f).filter((f) => (f + s) % 4), tests: {} }]));
  writeFileSync(join(store, PROOFS), Bun.zstdCompressSync(JSON.stringify({ version: VERSION, inputs, specs })));
  for (let f = 0; f < 5; f++) writeFileSync(join(root, code(f)), "export const at = -1;\n");
  (await warehouse(root, (await context(root)).config))!.close();
}, 120_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const NEEDS: Record<string, Record<string, string>> = { item: { id: "K-7" }, capability: { id: "c7" }, "context-item": { id: "K-7" }, "context-path": { path: code(3) }, "context-words": { words: '["part","keep"]' }, "slow-reds": { workflow: "ci.yml", event: "push" }, "proves-now": { files: JSON.stringify([spec(1)]) }, "behind-failures": { tests: JSON.stringify([1, 2, 3].map((s) => ({ spec: spec(s), test: `holds ${s}` }))) }, "test-runs": { tests: JSON.stringify([1, 2, 3].map((s) => ({ spec: spec(s), test: `holds ${s}` }))) }, "readiness-items": { id: "c7" }, "readiness-pins": { id: "c7" } };

const CLI = new URL("./cli.ts", import.meta.url).pathname;
/** What only this machine's own runs and landings, or this branch, would say. Any other answer with nothing in it was not a trial. */
const MAY_BE_EMPTY = ["landing-flakes", "failing-gates", "commands", "unfinished", "gate-cost", "ratchets-moved"];

test("every named question answers at an adopter's size (NS-713)", async () => {
  const wrong: string[] = [];
  const left = Object.keys(REPORTS);
  // Each is its own process: a query cannot be interrupted from inside, and one that never ends must fail here, not hang.
  const asker = async () => {
    for (let name = left.shift(); name; name = left.shift()) {
      const given = Object.entries(NEEDS[name] ?? {}).map(([k, v]) => `${k}=${v}`);
      const began = performance.now();
      const p = Bun.spawn([process.execPath, CLI, "--root", root, "facts", "report", name, ...given, "--json"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: LIMIT * 1000, killSignal: "SIGKILL" });
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      if (process.env.SHOW) console.log(name, Math.round(performance.now() - began));
      if (p.signalCode) wrong.push(`${name}: no answer in ${LIMIT} s`);
      else if (code) wrong.push(`${name}: exit ${code}: ${err.slice(0, 200)}`);
      else if (!JSON.parse(out).rows.length && !MAY_BE_EMPTY.includes(name)) wrong.push(`${name}: nothing in the answer`);
    }
  };
  await Promise.all([asker(), asker(), asker()]);
  expect(wrong).toEqual([]);
}, 120_000);

/** The joins of `reads` in a question that leave SQLite to choose their order: all but `cross join reads`, and a look by path from inside a row of something smaller. */
const loose = (sql: string): string[] =>
  [...sql.replace(/\s+/g, " ").matchAll(/(\w+ )?(join|from|,) reads\b[^()]*/g)].filter(([said, before]) => before !== "cross " && !/^\(?from reads (\w+) where [^()]*\b\1\.path = \w+\.path/.test(said.trim())).map(([said]) => said.trim());

test("what specs read is joined after the files asked about, in that order: the other way round is two million pairs (NS-790)", () => {
  // hs context PATH took 2.6 s for 0.06 when SQLite chose, and hs repo at-stake 0.28 (NS-774). It chooses by the data, so no fixture's times are a guard.
  expect(Object.entries(REPORTS).flatMap(([name, r]) => loose(r.sql).map((j) => `${name}: ${j}`))).toEqual([]);
  expect(Object.values(REPORTS).filter((r) => /\breads\b/.test(r.sql.replace(/'[^']*'/g, ""))).length).toBeGreaterThan(2);
  expect(loose("select 1 from reads r join here on here.path = r.path")).toHaveLength(1);
  expect(loose("select 1 from here join reads r on r.path = here.path")).toHaveLength(1);
  expect(loose("select 1 from here, reads r where r.path = here.path")).toHaveLength(1);
  expect(loose("select 1 from here cross join reads r on r.path = here.path")).toEqual([]);
});

/** A front page (docs/design/2026-12-23-a-report-is-brief.md): one screen, whatever the size of the repository. */
const SCREEN = { lines: 16, words: 160 };
/** Reports over that, until they are cut. The list only gets shorter. */
const TOO_LONG: string[] = [];
/** Not reports: a text a person asked for by name (ideas), and servers and streams for programs. */
const NOT_A_PAGE = ["ideas", "facts", "db", "kernel", "mcp", "site"];

/** Every command that only reads and answers with a page; hs repo, which also runs the repository's tasks, reads when asked bare. */
const READING = [...COMMANDS.all.filter((c) => c.mode === "show" && !NOT_A_PAGE.includes(c.name)).map((c) => typedAs(c)), "repo"];
/** After "hs", words that are about the program and name no command: "parts of hs in use", "that hs can run here". */
const PROSE = ["in", "can"];

/** Words of a report that another command answers with a verdict, and why each may exit 1. */
const CHECKS = ["stats doctor"]; // hs doctor is a check: an empty .haystack fails it, rightly

/** What is wrong with the `hs …` commands in a text (NS-768): one that is cut, or that hs would refuse. */
function broken(text: string): string[] {
  const faults: string[] = [];
  for (const line of text.split("\n"))
    for (const m of line.matchAll(/(?<![\w./-])hs(?=[ …]|$)/g)) {
      // A command ends at punctuation or a column's gap; prose may follow it before that, so only its name and flags are always judged.
      const said = line.slice(m.index).split(/ {2}|[;,()·"`→]|[.:](?: |$)/)[0]!.trim();
      const [name = "", ...rest] = said.split(" ").slice(1);
      if (said.includes("…")) faults.push(`cut: ${said}`);
      else if (!PROSE.includes(name)) {
        const c = COMMANDS.find(name);
        // A task is known where the same page says how to declare it.
        const known = c || topicOf(name) || /^(help|[A-Z]+)$/.test(name) || text.includes(`[support.${name}]`);
        // Where an arrow or "more:" leads to it and nothing follows, every word is the command's.
        const whole = /(→|more:) +$/.test(line.slice(0, m.index)) && line.slice(m.index).trim() === said;
        const o = c && options(rest, booleanFlags(COMMANDS));
        const no = !known ? `no command: ${said}` : c && (unknownFlag(c, o!) ?? (whole ? unknownWord(c, o!.words) : undefined));
        if (no) faults.push(no.split("\n")[0]!);
      }
    }
  return faults;
}

/** Run each of `runs` in `dir`, three at a time, as a pipe would read it. */
async function pages(dir: string, runs: string[], see: (run: string, out: string, code: number, killed: boolean) => void) {
  const left = [...runs];
  const read = async () => {
    for (let run = left.shift(); run; run = left.shift()) {
      const p = Bun.spawn([process.execPath, CLI, "--root", dir, ...run.split(" ")], { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: LIMIT * 1000, killSignal: "SIGKILL", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
      const out = (await new Response(p.stdout).text()).trimEnd();
      const code = await p.exited;
      see(run, out, code, !!p.signalCode);
    }
  };
  await Promise.all([read(), read(), read()]);
}

/** A repository with these files and one commit. */
function small(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-small-")));
  for (const [path, text] of Object.entries(files)) (mkdirSync(join(dir, path, ".."), { recursive: true }), writeFileSync(join(dir, path), text));
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "K-1: the lamp"]]) Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  return dir;
}

test("every reading command says its answer in one screen at an adopter's size (NS-766)", async () => {
  const over: string[] = [];
  const faults: string[] = [];
  await pages(root, READING, (name, out, _, killed) => {
    const [lines, words] = [out.split("\n").length, out.split(/\s+/).length];
    if (process.env.SHOW) console.log(name, lines, words);
    if (killed || lines > SCREEN.lines || words > SCREEN.words) over.push(name);
    faults.push(...broken(out).map((f) => `${name}: ${f}`));
  });
  expect(over.sort()).toEqual(TOO_LONG);
  expect(faults).toEqual([]);
}, 120_000);

test("a changed file that a recorded proof reads is not said to be read by none (NS-1014)", async () => {
  await pages(root, ["assess --base HEAD --json"], (_, out) => {
    const a = JSON.parse(out) as { unclaimed: string[]; only_read: { file: string; by: string }[] };
    expect(a.unclaimed).toEqual([]);
    expect(a.only_read.map((r) => r.file).sort()).toEqual([0, 1, 2, 3, 4].map(code).sort());
  });
  expect.assertions(2);
}, 60_000);

test("a command a small repository's report prints is whole, however long the title around it (NS-768)", async () => {
  // Titles that put a long command where a line is cut, at each of the widths reports cut at.
  const rows = [0, 20, 36, 50, 66].map((pad, i) => `| K-${i + 1} | ${"so ".repeat(pad / 3)}run hs register list --state open --kind defect --pri P1 --fresh --verbose after a landing | defect | open | P${i ? 1 : 0} | lamp |`);
  const dir = small({ ".haystack": '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n\n[stream.house]\nwhere = "capability = lamp"\n', "r.md": `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n`, "atlas.md": "# Atlas\n\n## Parts\n\n- `lamp` The lamp\n" });
  try {
    const faults: string[] = [];
    await pages(dir, READING, (name, out) => faults.push(...broken(out).map((f) => `${name}: ${f}`)));
    expect(faults).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

test("with nothing declared every reading command answers and exits 0, and unknown input is still refused (NS-769)", async () => {
  const dir = small({ ".haystack": "" });
  try {
    // Bare, and every word of its report: hs repo domains is as much a reading as hs domains. push is the one that writes.
    const runs = READING.flatMap((n) => [n, ...Object.keys(COMMANDS.find(n)?.aspects ?? {}).filter((w) => w !== "push").map((w) => `${n} ${w}`)]);
    const wrong: string[] = [];
    await pages(dir, runs, (run, out, code) => {
      if (code && !CHECKS.includes(run)) wrong.push(`${run}: exit ${code}`);
      if (!run.includes(" ")) wrong.push(...broken(out).map((f) => `${run}: ${f}`));
    });
    expect(wrong.sort()).toEqual([]);
    const refused: Record<string, number> = {};
    await pages(dir, ["domains lamp", "domains --boundary lamp", "repo lamp", "streams lamp"], (run, _, code) => void (refused[run] = code));
    expect(refused).toEqual({ "domains lamp": 2, "domains --boundary lamp": 2, "repo lamp": 2, "streams lamp": 2 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

test("--short is one line of at most 80 columns at an adopter's size (NS-766)", async () => {
  const wide = COMMANDS.all.filter((c) => c.booleans?.includes("short")).map((c) => c.name);
  expect(wide).toEqual(expect.arrayContaining(["readiness", "stats", "sprint", "mission", "next"]));
  const said = await Promise.all(wide.map(async (name) => {
    const p = Bun.spawn([process.execPath, CLI, "--root", root, name, "--short"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: LIMIT * 1000, killSignal: "SIGKILL", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
    const out = (await new Response(p.stdout).text()).trimEnd();
    return { name, lines: out.split("\n").length, fits: out.length > 0 && out.length <= 80 && !p.signalCode };
  }));
  // Where no sprint runs and no mission is configured, the sentence that says so is the answer, and is no count.
  expect(said.filter((x) => x.lines !== 1 || (!x.fits && !["sprint", "mission"].includes(x.name)))).toEqual([]);
}, 120_000);

test("the everyday pages have one form: the title first and nothing before it, one screen, nothing said twice, and how to go on under the word more (NS-944)", async () => {
  const wrong: string[] = [];
  const left = ["stats", "punchlist", "atlas", "defects", "features", "readiness", "landing", "context K-7", `context ${code(3)}`, "news", "assess"];
  const NO_MORE = ["news", "assess"]; // news offers no page of its own; assess ends with the command to run
  const asker = async () => {
    for (let page = left.shift(); page; page = left.shift()) {
      const p = Bun.spawn([process.execPath, CLI, "--root", root, ...page.split(" ")], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: LIMIT * 1000, killSignal: "SIGKILL" });
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      const lines = out.trimEnd().split("\n");
      const said = lines.map((l) => l.trim()).filter((l) => l.length > 25);
      if (!/^[A-Z]{4,}  \S/.test(lines[0]!)) wrong.push(`${page}: opens with "${lines[0]}"`);
      if (lines.length > 24) wrong.push(`${page}: ${lines.length} lines`);
      if (new Set(said).size < said.length) wrong.push(`${page}: a line twice`);
      if (err) wrong.push(`${page}: stderr ${err.slice(0, 100)}`);
      const more = lines.filter((l) => /^ +more /.test(l)).length;
      if (more !== (NO_MORE.includes(page) ? 0 : 1)) wrong.push(`${page}: ${more} lines of more`);
    }
  };
  await Promise.all([asker(), asker(), asker(), asker()]);
  expect(wrong).toEqual([]);
}, 120_000);
