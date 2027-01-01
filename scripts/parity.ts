// Kernel parity (NS-339): send the same requests to two kernels over stdio and name every difference by its JSON path.
//   bun scripts/parity.ts --b "hsr kernel"                      hs's kernel against hsr's, on a synthetic 1k register
//   bun scripts/parity.ts --a "hs kernel" --b "hsr kernel" --root PATH [--requests FILE.ndjson] [--json]
//   bun scripts/parity.ts --b "hsr kernel" --suite            the bar: synthetic 1k, every example, this repository
//   bun scripts/parity.ts --porcelain PATH/TO/hsr             the native commands' --json, on the same repositories
// A kernel command is run with `--root PATH` after its own words. Only the snapshot stamp and hello's tool may differ.
// Exit 0 when every answer matches, 1 when any differs.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import spec from "../crates/hsr/native.json";
import { compiledHs } from "../test/compiled-hs.ts";
import { synthetic } from "./scale.ts";

/** Requests covering every op, paging, bounds, errors and depths. */
export const REQUESTS: { op: string; args?: Record<string, unknown> }[] = [
  { op: "hello" },
  { op: "summary" },
  { op: "items", args: { limit: 25 } },
  { op: "items", args: { state: "open", limit: 25, offset: 25 } },
  { op: "items", args: { kind: "defect", pri: "P1", limit: 500 } },
  { op: "items", args: { ids: ["S-7", "S-28", "I-1", "missing"] } },
  { op: "item", args: { id: "S-28" } },
  { op: "item", args: { id: "S-99999" } },
  { op: "item", args: {} },
  { op: "atlas", args: { depth: 0 } },
  { op: "atlas", args: { depth: 2 } },
  { op: "atlas", args: { path: "I.A", depth: 1 } },
  { op: "atlas", args: { path: "IX.Z" } },
  { op: "pins", args: { limit: 50 } },
  { op: "pins", args: { capability: "c3" } },
  { op: "providers" },
  // NS-463: a ratchet that reads a support task (from) is not judged here; judging it would run the task once per kernel.
  { op: "verify", args: { tasks: false } },
  { op: "config" },
  { op: "config", args: { section: "register" } },
  { op: "config", args: { section: "nope" } },
  { op: "sprint" },
  { op: "notes", args: { all: true, limit: 10 } },
  { op: "readings", args: { kind: "measure" } },
  { op: "readings", args: { kind: "gauge" } }, // no kind of reading: refused in the same words
  { op: "mission" },
  { op: "nope" },
];

async function run(command: string, root: string, requests: typeof REQUESTS, extra: Record<string, string | undefined> = {}): Promise<unknown[]> {
  const argv = [...command.split(/\s+/).filter(Boolean)];
  // "hs" means this repository's hs, so the harness needs nothing installed.
  if (argv[0] === "hs") argv.splice(0, 1, process.execPath, join(import.meta.dir, "../apps/haystack/src/cli.ts"));
  const [bin, ...rest] = argv;
  const kernelAt = rest.indexOf("kernel");
  const args = kernelAt >= 0 ? [...rest.slice(0, kernelAt), "--root", root, ...rest.slice(kernelAt)] : [...rest, "--root", root];
  const p = Bun.spawn([bin!, ...args], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off", ...extra } });
  p.stdin.write(requests.map((r, k) => JSON.stringify({ id: k + 1, ...r })).join("\n") + "\n");
  p.stdin.end();
  const out = await new Response(p.stdout).text();
  await p.exited;
  return out.trim().split("\n").filter(Boolean).map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return { unparsable: l.slice(0, 200) };
    }
  });
}

/** Every path where two values differ. */
export function differences(a: unknown, b: unknown, path = "$"): string[] {
  if (Object.is(a, b)) return [];
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return [`${path}: ${JSON.stringify(a)?.slice(0, 80)} ≠ ${JSON.stringify(b)?.slice(0, 80)}`];
  if (Array.isArray(a) !== Array.isArray(b)) return [`${path}: array ≠ object`];
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    const out = a.length !== bb.length ? [`${path}: ${a.length} entries ≠ ${bb.length}`] : [];
    for (let k = 0; k < Math.min(a.length, bb.length); k++) out.push(...differences(a[k], bb[k], `${path}[${k}]`));
    return out;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  return [...new Set([...Object.keys(ao), ...Object.keys(bo)])].sort().flatMap((k) => differences(ao[k], bo[k], `${path}.${k}`));
}

/** The parts allowed to differ between implementations. */
const comparable = (r: unknown) => {
  const x = structuredClone(r) as { snapshot?: string; result?: { tool?: unknown } };
  if (x && typeof x === "object") {
    if (x.snapshot) x.snapshot = x.snapshot.split(":")[0]; // the revision must agree; the stamp is each kernel's own
    if (x.result && typeof x.result === "object" && "tool" in x.result) delete x.result.tool;
  }
  return x;
};

/**
 * The ratchets parity leaves out (NS-463): each reads a support task's output (`from`), so judging it means running the task,
 * and a landing's other gates have run it already. Their readings are the task's, not a kernel's; they are named so nobody
 * takes them for compared.
 */
export function notCompared(root: string): string[] {
  const path = join(root, ".haystack");
  if (!existsSync(path)) return [];
  const config = Bun.TOML.parse(readFileSync(path, "utf8")) as { ratchet?: Record<string, { from?: string }> };
  return Object.entries(config.ratchet ?? {}).filter(([, r]) => typeof r.from === "string").map(([name, r]) => `ratchet:${name} (reads ${r.from}, a support task: not run, not compared)`);
}

export async function parity(a: string, b: string, root: string, requests = REQUESTS) {
  const [ra, rb] = await Promise.all([run(a, root, requests), run(b, root, requests)]);
  return requests.map((req, k) => ({ req, diffs: differences(comparable(ra[k]), comparable(rb[k])) }));
}

const REPO = join(import.meta.dir, "..");
let HS = [process.execPath, join(REPO, "apps/haystack/src/cli.ts")];

/**
 * An example as an adopter has it: a copy in its own git repository, with the .haystack that hs init proposes
 * when it has none, and magpie with its provider (Kyrie's shape: claims read from its own spec files).
 */
export function adopted(example: string): string {
  const root = mkdtempSync(join(tmpdir(), `parity-${example}-`));
  cpSync(join(REPO, "examples", example), root, { recursive: true });
  const sh = (argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: "ignore", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  const commit = () => (sh(["git", "add", "-A"]), sh(["git", "-c", "user.name=parity", "-c", "user.email=parity@example.invalid", "commit", "-qm", "parity"]));
  sh(["git", "init", "-q"]);
  commit();
  if (!existsSync(join(root, ".haystack"))) (sh([...HS, "--root", root, "init", "--apply"]), commit());
  if (example === "magpie") {
    const config = readFileSync(join(root, ".haystack"), "utf8");
    writeFileSync(join(root, ".haystack"), `${config}\n[provider.specs]\ndescription = "magpie .mag specs"\ncommand = "bun script/spec-pins.ts"\ninputs = ["spec/**", "src/**", "script/spec-pins.ts"]\n`);
    commit();
  }
  return root;
}

/** The bar for replacing hs's kernel: every repository shape we have, the same answers. */
export async function suite(a: string, b: string): Promise<{ name: string; matched: number; total: number; notCompared: string[]; diffs: { req: string; diffs: string[] }[] }[]> {
  const made: string[] = [];
  const roots: [string, string][] = [["synthetic 1k", synthetic(1000, 10)], ...["magpie", "kestrel", "orchard", "widget-repo"].map((e) => [e, adopted(e)] as [string, string]), ...sprintShapes().slice(0, 1), ["needlestack", REPO]];
  made.push(...roots.filter(([n]) => n !== "needlestack").map(([, r]) => r));
  try {
    const out = [];
    for (const [name, root] of roots) {
      const results = await parity(a, b, root);
      const bad = results.filter((r) => r.diffs.length);
      out.push({ name, matched: results.length - bad.length, total: results.length, notCompared: notCompared(root), diffs: bad.map((r) => ({ req: `${r.req.op} ${r.req.args ? JSON.stringify(r.req.args) : ""}`.trim(), diffs: r.diffs })) });
    }
    return out;
  } finally {
    for (const r of made) rmSync(r, { recursive: true, force: true });
  }
}

/**
 * Commands a native hs may answer itself (NS-345, NS-346): their --json output and exit code must equal the TypeScript
 * hs's on every repository shape. The native front door reads this list; nothing else is answered natively.
 */
export const NATIVE: string[][] = spec.commands;

/**
 * `register show ID...` (NS-613): the front door answers ids only, as the TypeScript prints them (a missing id on stderr and exit 1).
 * Cases per repository shape: every id in one call, one id, several with a missing one among them, and the flags it hands over.
 */
export function shows(ids: string[]): string[][] {
  const some = ids.slice(0, 3);
  return [
    ["register", "show", ...ids],
    ["register", "show", ids[0] ?? "NS-1"],
    ["register", "show", "NO-SUCH-1", ...some, "NO-SUCH-2"],
    ["register", "show", "NO-SUCH-1"],
    ["register", "show", ids[0] ?? "NS-1", "--why"],
    ["register", "show", ids[0] ?? "NS-1", "--json"],
    // The same by its short name (NS-1069).
    ["show", ...some],
    ["show", "NO-SUCH-1", ids[0] ?? "NS-1"],
  ];
}

/**
 * The register list's filters (NS-350): `register [--state V] [--kind V] [--pri V] [--capability V]`, human text, each flag at
 * most once. The front door answers these natively (front.rs LIST_FLAGS); every other flag is handed over, and the last
 * cases here are such hand-overs, so a flag it should not take shows as a difference. Each runs on every repository shape.
 */
export const LISTS: string[][] = [
  ["register", "--state", "open"],
  ["register", "--state", "closed"],
  ["register", "--kind", "defect"],
  ["register", "--pri", "P1"],
  ["register", "--pri", "p0"],
  ["register", "--state", "open", "--kind", "defect", "--pri", "P1"],
  ["register", "--capability", "c3"],
  ["register", "--capability", "no-such-capability"],
  ["register", "--state", "open", "--state", "closed"],
  ["register", "--state=open"],
  ["register", "--state"],
  // What a selector picks (NS-1072): each kind of field, streams and epics, and one that cannot be read.
  ["register", "--where", "state = open"],
  ["register", "--where", "pri <= P1 and not state = closed or what ~ 'the'"],
  ["register", "--where", "kind in (defect, debt)", "--state", "open"],
  ["register", "--where", "stream != unsorted"],
  ["register", "--where", "stream = work or epic in (ux, price, rest)"],
  ["register", "--where", "tag = ux or needs ~ -1 or facet = defects or since > 2026-12-01"],
  ["register", "--where", "owner = nobody-here"],
  ["register", "--where", "colour = red"],
  ["register", "--where", "state = ("],
  ["register", "--where", "state = open", "--where", "pri = P1"],
  ["register", "--grep", "the"],
  ["register", "--by", "state"],
  ["register", "--fields", "id,pri"],
  ["register", "show", "NS-1"],
  ["sprint", "--json"],
  ["sprint", "plan"],
  ["sprints"],
];

/**
 * Porcelain parity: each native command run by the TypeScript hs and by the native front door (HS_FALLBACK set, so it
 * hands over what it does not answer, as an install does), on every repository shape. Bytes and exit codes must agree.
 */
/**
 * The repository shapes the native front door must answer or hand over without a different word (NS-595): a provider with
 * an accepted snapshot (fresh), with a snapshot its inputs have outgrown (stale: handed over), and identity censuses
 * (NS-391): a held census, one that lost an ID, one not yet written, and one that was committed and is gone.
 */
export function censusShapes(): [string, string][] {
  const env = { ...process.env, HAYSTACK_TELEMETRY: "off" };
  const sh = (root: string, argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: "ignore", stderr: "ignore", stdin: "ignore", env });
  const commit = (root: string) => (sh(root, ["git", "add", "-A"]), sh(root, ["git", "-c", "user.name=parity", "-c", "user.email=parity@example.invalid", "commit", "-qm", "parity"]));
  const hs = (root: string, ...args: string[]) => sh(root, [...HS, "--root", root, ...args]);
  const out: [string, string][] = [];
  const verified = adopted("magpie");
  hs(verified, "verify");
  out.push(["magpie verified", verified]);
  const stale = adopted("magpie");
  hs(stale, "verify");
  writeFileSync(join(stale, "spec/travel.mag"), `${readFileSync(join(stale, "spec/travel.mag"), "utf8")}\n`);
  out.push(["magpie stale", stale]);
  const withCensus = () => {
    const root = adopted("orchard");
    const config = readFileSync(join(root, ".haystack"), "utf8");
    writeFileSync(join(root, ".haystack"), config.replace("[register]\n", '[register]\ncensus = "ratchets/identities.json"\n'));
    return root;
  };
  const register = (root: string) => join(root, "docs/register.md");
  const held = withCensus();
  hs(held, "ratchets", "--update", "--apply");
  commit(held);
  out.push(["census held", held]);
  const gone = withCensus();
  hs(gone, "ratchets", "--update", "--apply");
  commit(gone);
  const rows = readFileSync(register(gone), "utf8").split("\n");
  const at = rows.findIndex((l) => /^\|\s*[A-Z]+-\d+/.test(l));
  writeFileSync(register(gone), rows.filter((_, k) => k !== at).join("\n"));
  commit(gone);
  out.push(["census lost an id", gone]);
  const grew = withCensus();
  hs(grew, "ratchets", "--update", "--apply");
  commit(grew);
  hs(grew, "register", "add", "--id", "OR-900", "--what", "a new item the census has not met", "--apply");
  out.push(["census grew", grew]);
  const unwritten = withCensus();
  out.push(["census unwritten", unwritten]);
  const missing = withCensus();
  hs(missing, "ratchets", "--update", "--apply");
  commit(missing);
  sh(missing, ["git", "rm", "-q", "ratchets/identities.json"]);
  commit(missing);
  out.push(["census deleted", missing]);
  return out;
}

/**
 * Lint rules the native front door does not carry (NS-619): each shape triggers one rule that only the TypeScript hs
 * judges (or, for pin-test-name, one hsr judges itself), so a front door that answers it differently, instead of
 * handing it over, fails here. A new TypeScript lint rule needs a shape here before hsr may answer a repository that can trigger it.
 */
export function lintShapes(): [string, string][] {
  const REGISTER = "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a defect | defect | open | P1 |\n| X-2 | a feature | feature | open | P2 |\n";
  const BASE = '[register]\nsources = ["register.md"]\n';
  const ATLAS = '[atlas]\nsource = "atlas.md"\n';
  const atlas = (...pins: string[]) => `# Atlas\n\n## Core\n- \`core\` Core\n${pins.map((p) => `  - pin: ${p}\n`).join("")}`;
  const ADDS = 'import { test } from "bun:test";\ntest("adds", () => {});\n';
  const shapes: Record<string, Record<string, string>> = {
    "lint epic-uncovered": { ".haystack": `${BASE}[epic.defects]\nwhere = "kind = defect"\n` },
    "lint epic-where": { ".haystack": `${BASE}[epic.bad]\nwhere = "nonsense = ("\n` },
    "lint pin-test-name": { ".haystack": BASE + ATLAS, "atlas.md": atlas("adds → src/add.test.ts › adds two numbers"), "src/add.test.ts": ADDS },
    "lint pin-test-name odd": { ".haystack": BASE + ATLAS, "atlas.md": atlas("adds → src/add.test.ts › `adds (two); numbers`"), "src/add.test.ts": ADDS },
    "lint retired": { ".haystack": BASE + ATLAS, "atlas.md": "# Atlas\n\n## Core\n- retired: under nothing\n- `core` Core\n  - retired: with the app\n- `bare` Bare\n  - retired:\n" },
    "lint pin holds": { ".haystack": BASE + ATLAS, "atlas.md": atlas("adds → src/add.test.ts › adds", "skipped → src/add.test.ts › g > later", "gone → src/none.test.ts › nothing"), "src/add.test.ts": 'import { test, describe } from "bun:test";\ntest("adds", () => {});\ndescribe("g", () => { test.skip("later", () => {}); });\n' },
    "lint pin rust proof": { ".haystack": BASE + ATLAS, "atlas.md": atlas("adds → src/add.rs › tests::gone; src/add.rs › tests::adds; src/add.rs › adds"), "src/add.rs": "#[cfg(test)]\nmod tests {\n    #[test]\n    fn adds() {}\n}\n" },
    "lint pin with a module's name": { ".haystack": BASE + ATLAS, "atlas.md": atlas("adds → a.test.ts › Foo::bar works"), "a.test.ts": 'test("Foo::bar works", () => {});\n' },
    "priorities in words": { ".haystack": BASE, "register.md": "# R\n\n| ID | Title | Status | Severity |\n|---|---|---|---|\n| X-1 | a | open | Critical |\n| X-2 | b | open | S2 |\n| X-3 | c | open | odd |\n\n## More\n\n| ID | Title | Status | Priority | Severity |\n|---|---|---|---|---|\n| X-4 | d | open | High | low |\n| X-5 | e | open |  | trivial |\n| X-6 | f | open | soon | blocker |\n" },
    "lint pin python proof": { ".haystack": BASE + ATLAS, "atlas.md": atlas("adds → tests/test_add.py › test_missing"), "tests/test_add.py": "def test_add():\n    pass\n" },
    "lint pin quarantined": { ".haystack": BASE + ATLAS, "atlas.md": atlas("adds → src/add.test.ts › nothing"), "src/add.test.ts": ADDS, "test/quarantine.json": '{"src/add.test.ts": "flaky"}' },
    "lint mission": { ".haystack": `${BASE}[missions]\nregister = "docs/missions.md"\ndir = "docs"\n`, "docs/missions.md": "| id | name | state | started | target | brief |\n| --- | --- | --- | --- | --- | --- |\n| bogus | Not An Animal | someday | 2026-12-10 | 2026-12-24 | docs/brief.md |\n", "docs/brief.md": '---\ngoal: "fixture"\n---\n' },
    "lint support-permissions": { ".haystack": `${BASE}[support.t]\ndescription = "t"\ncommand = "true"\n` },
    "lint command-shell-undeclared": { ".haystack": `${BASE}[measure.m]\ncommand = "echo 1 | cat"\n` },
    "lint ratchet-from": { ".haystack": `${BASE}[ratchet.r]\npattern = "(\\\\d+)"\n` },
    "lint land-publish": { ".haystack": `${BASE}[land]\npublish = "make it so"\n` },
    "lint adopt-link": { ".haystack": `${BASE}[adopt]\nlink = ["/abs"]\n` },
    "lint sprint-retro-release": { ".haystack": `${BASE}[sprint.retro]\nrelease = "maybe"\n` },
    "lint alias": { ".haystack": `${BASE}[alias]\nzz = "no-such-command"\n` },
    "lint assess-key": { ".haystack": `${BASE}[assess]\nbogus = 1\n` },
    "lint gate-requirement": { ".haystack": `${BASE}[gate.ship]\nrequires = ["pin:nothing"]\n` },
    "lint stream-where": { ".haystack": `${BASE}[stream.s]\nwhere = "nonsense = ("\n` },
    // NS-621: the selector language, judged natively: every way a selector fails to read, and epic coverage.
    "lint selector unclosed quote": { ".haystack": `${BASE}[stream.s]\nwhere = 'what ~ "open'\n` },
    "lint selector lone bang": { ".haystack": `${BASE}[stream.s]\nwhere = "kind ! defect"\n` },
    "lint selector in without list": { ".haystack": `${BASE}[epic.e]\nwhere = "kind in defect"\n` },
    "lint selector list not closed": { ".haystack": `${BASE}[epic.e]\nwhere = "kind in (defect, feature"\n` },
    "lint selector paren not closed": { ".haystack": `${BASE}[stream.s]\nwhere = "(kind = defect"\n` },
    "lint selector not a comparison": { ".haystack": `${BASE}[stream.s]\nwhere = "kind is defect"\n` },
    "lint selector trailing": { ".haystack": `${BASE}[stream.s]\nwhere = "kind = defect pri"\n` },
    "lint selector value expected": { ".haystack": `${BASE}[stream.s]\nwhere = "kind = ,"\n` },
    "lint selector unknown field": { ".haystack": `${BASE}[epic.e]\nwhere = "colour = red or kind = defect"\n` },
    "lint selector stream in epic": { ".haystack": `${BASE}[stream.a]\nwhere = "kind = defect"\n[epic.e]\nwhere = "stream = a"\n` },
    "lint selector epic in stream": { ".haystack": `${BASE}[stream.s]\nwhere = "epic = e"\n` },
    "lint selector no where": { ".haystack": `${BASE}[stream.s]\nabout = "none"\n[epic.e]\nabout = "none"\n` },
    "lint selector empty where": { ".haystack": `${BASE}[stream.s]\nwhere = ""\n` },
    "lint selector where not text": { ".haystack": `${BASE}[stream.s]\nwhere = 3\n` },
    "lint selector unicode quote": { ".haystack": `${BASE}[stream.s]\nwhere = "what ~ \\"é🍎🍎🍎🍎🍎🍎🍎🍎🍎🍎🍎"\n` },
    "lint epic covers all": { ".haystack": `${BASE}[epic.d]\nwhere = "kind = defect"\n[epic.f]\nwhere = "kind = feature"\n` },
    "lint epic covers pri": { ".haystack": `${BASE}[epic.urgent]\nwhere = "pri <= P1 and not state = held"\n` },
    "lint epic words compared": { ".haystack": `${BASE}[epic.e]\nwhere = "what > apple"\n` },
    "lint epic uncovered many": { ".haystack": `${BASE}[epic.e]\nwhere = "id = Y-1"\n`, "register.md": "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n" + [1, 2, 3, 4, 5, 6, 7].map((n) => `| Y-${n} | item ${n} | defect | open | P${n % 4} |\n`).join("") + "| I-1 | the frame | initiative | open | P1 |\n" },
    "lint epic initiative covers": { ".haystack": `${BASE}[epic.e]\nwhere = "id = X-1"\n`, "register.md": "| id | what | kind | state | pri | initiative |\n| --- | --- | --- | --- | --- | --- |\n| X-1 | a defect | defect | open | P1 | |\n| X-2 | a feature | feature | open | P2 | I-1 |\n| X-3 | another | feature | open | P2 | |\n| I-1 | frame | initiative | open | P1 | |\n" },
    "lint epic uncovered one": { ".haystack": `${BASE}[epic.e]\nwhere = "kind = defect"\n[stream.s]\nwhere = "state = open"\n` },
    "lint initiative": { ".haystack": `${BASE}[initiative.i]\nper_sprint = "bad"\n` },
    "lint support-script-undescribed": { ".haystack": BASE, "script/run": "#!/bin/sh\ntrue\n" },
  };
  return Object.entries(shapes).map(([name, files]) => [name, shapeRepo({ "register.md": REGISTER, ...files })]);
}

/** A git repository of these files, committed once. */
function shapeRepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "hs-lintshape-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text, { mode: path === "script/run" ? 0o755 : 0o644 });
  }
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=parity", "-c", "user.email=parity@example.invalid", ...a], { cwd: root, stdout: "ignore", stderr: "ignore", stdin: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "parity");
  return root;
}

/**
 * Registers and maps with something wrong or unusual in them, where the two were once seen to answer differently. A fault is
 * handed over (the TypeScript hs words it); Windows line endings, a byte order mark and reordered columns are no fault and
 * both read them alike. Each shape asks only the commands that could differ on it.
 */
export function faultShapes(): [string, string, string[][]][] {
  const REG = `# Register

| id | what | kind | state | pri | capability | initiative | needs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| I-1 | An aim | initiative | open | P1 | | | |
| T-1 | A thing | defect | open | P1 | cap-one | I-1 | |
| T-2 | Other thing | requirement | closed (2026-12-01): done | P2 | cap-two | I-1 | T-1 |
| T-3 | Third thing | defect | held (2026-12-02): waits | P0 | cap-one | | T-1 T-2 |
`;
  const MAP = `# Atlas

## Part one

- \`cap-one\` Cap one
  - pin: it is plain → src/a.test.ts › \`plain\`
- \`cap-two\` Cap two
`;
  const CONFIG = '[register]\nsources = ["register.md"]\n[atlas]\nsource = "atlas.md"\n';
  const files = (over: Record<string, string | undefined>) =>
    Object.fromEntries(Object.entries({ ".haystack": CONFIG, "register.md": REG, "atlas.md": MAP, "src/a.test.ts": 'import { test } from "bun:test";\ntest("plain", () => {});\n', ...over }).filter((e): e is [string, string] => e[1] !== undefined));
  const row = (...cells: string[]) => `${REG}| ${cells.join(" | ")} |\n`;
  const odd = (state: string, needs = "") => row("T-9", "Odd", "defect", state, "P2", "cap-one", "", needs);
  const crlf = (text: string) => text.replace(/\n/g, "\r\n");
  const lint = ["lint", "--json"], atlas = ["atlas", "--json"], items = ["register", "--json"], show = ["register", "show", "T-1", "T-3"];
  // Columns named in one order and filled in another: every state then reads as unknown.
  const misnamed = REG.replace("| id | what | kind | state | pri |", "| id | what | state | kind | pri |");
  const moved = REG.split("\n").map((line) => (line.startsWith("|") ? line.replace(/^\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|/, "|$1|$2|$4|$3|") : line)).join("\n");
  const shapes: [string, Record<string, string | undefined>, string[][]][] = [
    ["fault map no part", { "atlas.md": "# Atlas\n\n- `cap-one` Cap one\n" }, [lint]],
    ["fault map empty", { "atlas.md": "" }, [lint]],
    ["fault map only a title", { "atlas.md": "# Atlas\n" }, [lint]],
    ["fault capability twice", { "atlas.md": `${MAP}- \`cap-one\` Again\n` }, [lint, atlas]],
    ["fault pin no test", { "atlas.md": MAP.replace(" › `plain`", "") }, [lint]],
    ["fault map missing", { "atlas.md": undefined }, [lint, atlas]],
    ["fault pipe in code", { "register.md": row("T-9", "`a|b`", "defect", "open", "P2", "cap-one", "", "") }, [lint, items]],
    ["fault unknown state", { "register.md": odd("dunno") }, [lint, items]],
    ["fault needs loop", { "register.md": `${odd("open", "T-10")}| T-10 | Odd | defect | open | P2 | cap-one | | T-9 |\n` }, [lint, items]],
    ["fault state dated bare", { "register.md": odd("closed 2026-12-01") }, [lint, items]],
    ["fault columns misnamed", { "register.md": misnamed }, [lint, items, ["register"], ["register", "--state", "open"]]],
    ["fault register gone", { "register.md": undefined }, [items]],
    ["fault config empty", { ".haystack": "" }, [items]],
    ["read second table", { "register.md": `${REG}\n## More\n\n| id | what | state |\n| --- | --- | --- |\n| U-1 | Thing | open |\n` }, [lint]],
    ["read map windows", { "atlas.md": crlf(MAP) }, [lint, atlas, show]],
    ["read map marked", { "atlas.md": `\ufeff${MAP.replace("# Atlas\n\n", "")}` }, [lint, atlas]],
    ["read register windows", { "register.md": crlf(REG) }, [atlas, items, show]],
    ["read register marked", { "register.md": `\ufeff${REG}` }, [atlas, items, show]],
    ["read checklist windows", { "register.md": crlf("# Todo\n\n## Parser\n\n- [ ] T-1 A thing P1\n- [x] T-3 Another @me\n") }, [lint, items]],
    ["read checklist kinds", { "register.md": "# Todo\n\n- [ ] T-1 A wish\n- [ ] T-3 A fault #defect P1\n- [ ] T-4 The #bug among words #money\n- [ ] T-5 Sweep #debt #parser @me\n- [ ] T-6 Keep \\#debt and \\@scope and \\P0 as words\n- [ ] T-7 in brackets (#defect)\n- [ ] T-8 #Feature #defect\n" }, [lint, items, show, ["register", "show", "T-4", "T-6"]]],
    ["read checklist kinds without feature", { ".haystack": `${CONFIG.replace("[register]", '[register]\nkinds = ["initiative", "defect", "requirement"]')}`, "register.md": "- [ ] T-1 A wish\n- [ ] T-3 A fault #bug\n" }, [lint, items]],
    ["read columns moved", { "register.md": moved }, [lint, items, show]],
    // A stream picks alike in both: the last word of a path, never of a sentence, and a letter outside A to Z (NS-1018).
    ["read stream picks", { ".haystack": `${CONFIG}[stream.sentence]\nwhere = "what = b"\n[stream.letters]\nwhere = "what ~ éclair"\n[stream.path]\nwhere = "capability = b"\n`, "register.md": `${row("P-1", "a/b", "defect", "open", "P1", "cap-one", "", "")}| P-2 | b | defect | open | P1 | cap-one | | |\n| P-3 | Éclair | defect | open | P1 | cap-one | | |\n| P-4 | A thing | defect | open | P1 | lamp/b | | |\n` }, [["register", "show", "P-1", "P-2", "P-3", "P-4"]]],
    // What lint says of items and tables is no fault of the reader's, and hsr words it itself.
    ["read lint findings", { "register.md": `${REG}| T-4 | | defect | open | high | nowhere | | |\n| T-5 | No state | defect | | | | | |\n| I-2 | Inner aim | initiative | open | P1 | cap-one | I-1 | |\n\n| id | what | stat | severity | impact |\n| --- | --- | --- | --- | --- |\n| V-1 | Thing | open | awful | vast |\n` }, [lint]],
  ];
  return shapes.map(([name, over, commands]) => [name, shapeRepo(files(over)), commands]);
}

/**
 * A provider's repository with the settings its adopter has (NS-1071): one setting the front door did not list handed every command
 * over, so what was compared here was the TypeScript hs with itself. These are asked of hsr with nothing to hand over to as well.
 */
export function providerShapes(): [string, string][] {
  const item = (id: string, over: object = {}) => ({ id, what: `what ${id} is`, state: "open", kind: "defect", pri: "P1", capability: "fights", ...over });
  const pin = (id: string, capability: string, file = "test/a.txt") => ({ id, capability, claim: `it is so of ${id}, which is said at some length to be cut`, holds: true, proofs: [{ file, test: "t" }] });
  const manifest = {
    schema: 1,
    items: [item("K-1"), item("K-2", { file: "doc/b.md", line: 7, section: "Two" }), item("K-3", { file: "doc/b.md", needs: ["K-1"] }), item("K-4", { state: "held", capability: "" }), item("K-5", { state: "closed", kind: "requirement", pri: "" }), item("K-6", { date: "2026-12-01" }), item("K-7", { state: "wanted", owner: "a" })],
    pins: [pin("K-5", "fights"), ...["p1", "p2", "p3", "p4"].map((id) => pin(id, "fights")), pin("p5", "roads", "test/b.txt")],
    capabilities: [{ id: "fights", title: "Fights", path: ["Play"] }, { id: "roads", title: "Roads", path: ["World", "Land"] }],
  };
  const config = `[register]
sources = ["provider:native"]
[atlas]
source = "provider:native"
[provider.native]
description = "its own control plane"
command = "bun provide.ts"
inputs = ["*.json", "test/**"]
[land]
trunk = "main"
ci_status = "ci"
[support.ci]
description = "what CI says"
command = "true"
permissions = ["repository:read"]
[report.cost]
description = "one"
sql = "select 1 one"
[plan]
command = "true"
inputs = ["given.json"]
`;
  const root = shapeRepo({
    ".haystack": config,
    "given.json": JSON.stringify(manifest),
    "provide.ts": 'const m = await Bun.file("given.json").json();\nconst revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();\nconsole.log(JSON.stringify({ ...m, revision }));\n',
    "test/a.txt": "K-3 is cited here\n",
    "test/b.txt": "K-1 is cited here, and K-2\n",
    "test/quarantine.json": '{"test/a.txt": "flaky"}',
  });
  Bun.spawnSync([...HS, "--root", root, "verify"], { cwd: root, stdout: "ignore", stderr: "ignore", stdin: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  return [["provider adopted", root]];
}

/** The shapes whose settings and register are sound, so that hsr answers for them itself. */
const NOT_HANDED = ["needlestack", "kestrel", "orchard", "widget-repo", "magpie verified", "census held", "sprint running", "show pins run"];

/** What hsr must answer by itself on a provider's verified repository. A dated item, a flag and lint with [support] are the TypeScript's. */
export const ALONE: string[][] = [["register"], ["register", "--json"], ["atlas", "--json"], ["register", "--state", "open"], ["register", "--where", "id = K-1 or needs = K-1"], ["register", "show", "K-1", "K-2", "K-3", "K-4", "K-5"], ["show", "K-1"]];

/**
 * Sprint boards (NS-350): orchard with streams declared and a running sprint that has every kind of line a board counts
 * (open, delivered, held, held under a held initiative, closed as won't-fix, an id the register lacks, a wide stream name),
 * one whose dates are past, one closed, and one with no streams declared. The kernel suite runs on the first of them too.
 */
export function sprintShapes(): [string, string][] {
  const env = { ...process.env, HAYSTACK_TELEMETRY: "off" };
  const sh = (root: string, argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: "ignore", stderr: "ignore", stdin: "ignore", env });
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const make = (start: string, end: string, closed = false, streams = true) => {
    const root = adopted("orchard");
    const register = join(root, "docs/register.md");
    writeFileSync(register, readFileSync(register, "utf8").replace("| OR-10 | Adding zero fruit was silently allowed | defect | closed |", "| OR-10 | Adding zero fruit was silently allowed | defect | wontfix |"));
    if (streams) writeFileSync(join(root, ".haystack"), `${readFileSync(join(root, ".haystack"), "utf8")}\n[stream.work]\nabout = "the work"\nwhere = "state = open"\n`);
    mkdirSync(join(root, "docs/sprints"), { recursive: true });
    const file = [`# Sprint S-1: ${start} → ${end}`, "", "## work — the work", "", "- [ ] **OR-2** P1 requirement: one", "- [x] **OR-9** P1 requirement: two", "- [ ] **OR-8** held", "- [ ] **OR-10** wontfix", "- [ ] **OR-99** not in the register", "", "## 🍎stand", "", "- [ ] **OR-5** a defect", "- [ ] **OR-6** another", "", "## How we work", "", "prose", "", "## honest gates — said plainly", "", "- [ ] **OR-4** two words", "", "## Review", "", "- [ ] **OR-3** not a stream", ""].join("\n");
    writeFileSync(join(root, "docs/sprints/S-1.md"), closed ? `${file}\n_Closed on ${end}_\n` : file);
    sh(root, ["git", "add", "-A"]);
    sh(root, ["git", "-c", "user.name=parity", "-c", "user.email=parity@example.invalid", "commit", "-qm", "sprint"]);
    return root;
  };
  return [["sprint running", make(day(-3), day(3))], ["sprint past", make(day(-30), day(-16))], ["sprint closed", make(day(-3), day(3), true)], ["sprint no streams", make(day(-3), day(3), false, false)]];
}

/**
 * `register show` (NS-613): orchard with what its explanation reads: states in the repository's own words and dated, an
 * epic, a mission with a scope, a pin that names an item, a test that cites one, recorded pin runs (passing), and a broken
 * pin (the front door hands that one over). Each shape is a repository the front door answers or hands over without a different word.
 */
export function showShapes(): [string, string][] {
  const env = { ...process.env, HAYSTACK_TELEMETRY: "off" };
  const sh = (root: string, argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: "ignore", stderr: "ignore", stdin: "ignore", env });
  const make = (broken: boolean) => {
    const root = adopted("orchard");
    const edit = (file: string, f: (text: string) => string) => writeFileSync(join(root, file), f(readFileSync(join(root, file), "utf8")));
    edit(".haystack", (t) => t.replace('states = ["open", "active", "held", "closed"]', 'states = { open = ["open", "todo"], closed = ["closed", "landed"] }') + '\n[epic.ux]\nabout = "how it feels"\nwhere = "tag = ux"\n\n[epic.price]\nwhere = "capability = price"\n\n[epic.rest]\nwhere = "not tag = ux and not capability = price"\n\n[punchlist]\nkinds = ["defect", "debt"]\n\n[missions]\nregister = "docs/missions.md"\ndir = "docs/missions"\n');
    edit("docs/register.md", (t) =>
      t
        .replace("| OR-9 | Count apples and pears in one basket | requirement | closed |", "| OR-9 | Count apples and pears in one basket | requirement | landed |")
        .replace("| OR-6 | Receipt columns drift when a count has four digits | defect | open |", "| OR-6 | Receipt columns drift when a count has four digits | defect | todo (2026-12-01) |")
        .replace("| OR-10 | Adding zero fruit was silently allowed | defect | closed |", "| OR-10 | Adding zero fruit was silently allowed | defect | closed: duplicate of OR-5 |"),
    );
    edit("docs/atlas.md", (t) => t.replace("→ test/basket.test.ts › adding nothing is refused", `→ ${broken ? "test/nope.test.ts › adding nothing" : "test/basket.test.ts › adding nothing is refused (OR-10)"}`));
    edit("test/basket.test.ts", (t) => `// OR-6 is covered below, and OR-60 is not OR-6\n${t}`);
    mkdirSync(join(root, "docs/missions/1/alpha/r1"), { recursive: true });
    writeFileSync(join(root, "docs/missions.md"), "# Missions\n\n| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active | 2026-12-01 | 2026-12-20 | |\n");
    writeFileSync(join(root, "docs/missions/1/alpha/r1/brief.md"), '---\ngoal: "ship it"\ntargets:\n  - "lint"\nscope: "capability in (receipt, store) or stream = quality"\n---\n\n# m1\n');
    sh(root, ["git", "add", "-A"]);
    sh(root, ["git", "-c", "user.name=parity", "-c", "user.email=parity@example.invalid", "commit", "-qm", "show"]);
    if (!broken) sh(root, [...HS, "--root", root, "pins", "--run"]);
    return root;
  };
  return [["show pins run", make(false)], ["show broken pin", make(true)]];
}

/** `f` over each of `all`, at most `most` at a time, the results in `all`'s order. The first failure stops new work and is thrown once what is running has ended. */
export async function pooled<T, R>(all: readonly T[], most: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  let failed: { why: unknown } | undefined;
  const worker = async () => {
    while (!failed && next < all.length) {
      const i = next++;
      await f(all[i]!).then((v) => void (out[i] = v), (why) => void (failed ??= { why }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, most), all.length) }, worker));
  if (failed) throw failed.why;
  return out;
}

/** Repositories compared side by side: half the cores, so a landing's other work and the machine's owner keep the rest. */
export const SIDE_BY_SIDE = Math.max(1, Math.floor(cpus().length / 2));

export async function porcelain(native: string): Promise<{ name: string; command: string; ms: [number, number]; diffs: string[] }[]> {
  // The compiled hs, as the suite does (NS-675) and an adopter runs: it is started some 1,900 times (NS-995). From source where it cannot be built.
  const built = await compiledHs(tmpdir());
  if (built) HS = [built];
  // This repository first: it takes the longest, and started last it ran on alone (NS-994).
  const roots: [string, string, string[][]?][] = [["needlestack", REPO], ["synthetic 1k", synthetic(1000, 10)], ...["magpie", "kestrel", "orchard", "widget-repo"].map((e) => [e, adopted(e)] as [string, string]), ...censusShapes(), ...providerShapes(), ...sprintShapes(), ...showShapes(), ...lintShapes(), ...faultShapes()];
  const env = { ...process.env, TZ: "UTC", HAYSTACK_TELEMETRY: "off" };
  const go = async (argv: string[], root: string, extra: Record<string, string> = {}) => {
    const t = performance.now();
    const p = Bun.spawn(argv, { cwd: root, env: { ...env, ...extra }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { ms: performance.now() - t, code, out, err };
  };
  const parse = (text: string) => {
    try {
      return JSON.parse(text);
    } catch {
      return { unparsable: text.slice(0, 200) };
    }
  };
  // One repository's commands run in turn, each with its answer from hs before hsr's; the repositories are apart from each other, so they run side by side.
  const one = async ([name, root, only]: [string, string, string[][]?]) => {
    const out: { name: string; command: string; ms: [number, number]; diffs: string[] }[] = [];
    const every = async () => {
      const ids = (parse((await go([...HS, "--root", root, "register", "--json"], root)).out).items ?? []).map((i: { id: string }) => i.id);
      return [...NATIVE, ...LISTS, ...shows(ids)];
    };
    for (const command of only ?? (await every())) {
      const a = await go([...HS, "--root", root, ...command], root);
      const b = await go([native, "--root", root, ...command], root, { HS_FALLBACK: built ?? join(REPO, "bin/hs") });
      const diffs = differences(parse(a.out), parse(b.out));
      if (!diffs.length && a.out !== b.out) diffs.push(`the same values, printed differently (${a.out.length} ≠ ${b.out.length} bytes)`);
      if (a.code !== b.code) diffs.push(`exit ${a.code} ≠ ${b.code}`);
      if (command.includes("show") && a.err !== b.err) diffs.push(`stderr ${JSON.stringify(a.err.slice(0, 80))} ≠ ${JSON.stringify(b.err.slice(0, 80))}`);
      out.push({ name, command: command.join(" ").slice(0, 60), ms: [a.ms, b.ms] as [number, number], diffs });
    }
    // NS-1073: a shape that is handed over whole compares the TypeScript hs with itself, as these once did.
    for (const command of name === "provider adopted" ? ALONE : NOT_HANDED.includes(name) ? [["register"]] : []) {
      const [a, b] = [await go([...HS, "--root", root, ...command], root), await go([native, "--root", root, ...command], root, { HS_FALLBACK: "/usr/bin/false" })];
      out.push({ name, command: `${command.join(" ")}, alone`.slice(0, 60), ms: [a.ms, b.ms], diffs: b.out === "" ? ["handed over"] : a.out === b.out && a.code === b.code ? [] : ["not the same"] });
    }
    // NS-903: the kernel's verify judges lint and pins too. The front door hands every `kernel` call over, so hsr is asked by
    // itself (no HS_FALLBACK), on the shapes whose lint the front door answers: elsewhere hsr alone lacks the rules.
    const answersLint = async () => (await go([native, "--root", root, "lint", "--json"], root, { HS_FALLBACK: "/usr/bin/false" })).out !== "";
    if (name.startsWith("lint ") && (await answersLint())) {
      const t = performance.now();
      const request = [{ op: "verify", args: { tasks: false } }];
      const a = await run("hs kernel", root, request);
      const b = await run(`${native} kernel`, root, request, { HS_FALLBACK: undefined });
      out.push({ name, command: "kernel verify", ms: [0, performance.now() - t] as [number, number], diffs: differences(comparable(a[0]), comparable(b[0])) });
    }
    return out;
  };
  try {
    return (await pooled(roots, SIDE_BY_SIDE, one)).flat();
  } finally {
    for (const [n, r] of roots) if (n !== "needlestack") rmSync(r, { recursive: true, force: true });
  }
}

if (import.meta.main && process.argv.includes("--porcelain")) {
  const argv = process.argv.slice(2);
  const native = argv[argv.indexOf("--porcelain") + 1];
  if (!native || native.startsWith("--")) throw new Error("usage: bun scripts/parity.ts --porcelain PATH/TO/hsr");
  const results = await porcelain(resolve(native)); // each case runs in a fixture of its own
  for (const r of results)
    console.log(`${r.diffs.length ? "✗" : "✓"} ${r.name.padEnd(14)} ${r.command.padEnd(18)} ${r.ms[0].toFixed(0).padStart(5)} ms → ${r.ms[1].toFixed(0).padStart(4)} ms${r.diffs.length ? `\n    ${r.diffs.slice(0, 3).join("\n    ")}` : ""}`);
  const bad = results.filter((r) => r.diffs.length).length;
  console.log(`\n${results.length - bad} of ${results.length} match`);
  process.exitCode = bad ? 1 : 0;
} else if (import.meta.main && process.argv.includes("--suite")) {
  const argv = process.argv.slice(2);
  const opt = (name: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);
  const results = await suite(opt("a") ?? "hs kernel", opt("b") ?? "hs kernel");
  if (argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
  else {
    for (const r of results) {
      console.log(`${r.matched === r.total ? "✓" : "✗"} ${r.name.padEnd(14)} ${r.matched} of ${r.total}`);
      for (const n of r.notCompared) console.log(`    not compared: ${n}`);
      for (const d of r.diffs) console.log(`    ${d.req}: ${d.diffs.slice(0, 2).join(" · ").slice(0, 160)}`);
    }
  }
  process.exitCode = results.every((r) => r.matched === r.total) ? 0 : 1;
} else if (import.meta.main) {
  const argv = process.argv.slice(2);
  const opt = (name: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);
  const a = opt("a") ?? "hs kernel";
  const b = opt("b");
  if (!b) throw new Error('usage: bun scripts/parity.ts --b "hsr kernel" [--a "hs kernel"] [--root PATH] [--requests FILE.ndjson]');
  const requests = opt("requests") ? readFileSync(opt("requests")!, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : REQUESTS;
  const made = opt("root") ? undefined : synthetic(1000, 10);
  const root = opt("root") ?? made!;
  try {
    const results = await parity(a, b, root, requests);
    const bad = results.filter((r) => r.diffs.length);
    if (argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
    else {
      for (const r of results) console.log(`${r.diffs.length ? "✗" : "✓"} ${r.req.op} ${r.req.args ? JSON.stringify(r.req.args) : ""}${r.diffs.length ? `\n    ${r.diffs.slice(0, 8).join("\n    ")}${r.diffs.length > 8 ? `\n    … ${r.diffs.length - 8} more` : ""}` : ""}`);
      for (const n of notCompared(root)) console.log(`not compared: ${n}`);
      console.log(`\n${results.length - bad.length} of ${results.length} answers match`);
    }
    process.exitCode = bad.length ? 1 : 0;
  } finally {
    if (made) rmSync(made, { recursive: true, force: true });
  }
}
