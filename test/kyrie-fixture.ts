// Shared by the NS-580 and NS-581 acceptance tests (second agent): a repository shaped like Kyrie's, where parity was
// defeated. Not a test file. Identities are DECLARED in one place and only CITED as proof in another, and the
// provider gives no `declared`, `file` or `line`, so hs has to find the declaration itself:
//   items         a markdown table                  doc/register.md        `| OR-1 | what | open |`
//   pins          @PIN-ID tags in a feature file    doc/features/travel.feature (the declaration)
//                 cited by a test file              test/travel.test.ts    (the proof; in the provider's inputs)
//   capabilities  a JSON map, one per line          doc/feature-map.json
// The provider reads all three; it never reads the proof file, so deleting a proof line leaves every identity in place.
// The native oracle (scripts/native.ts) fails, naming the id, when an identity is missing from its declaring source.
import { appendFileSync, constants, cpSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const HS = join(import.meta.dir, "..", "bin", "hs");
const PROVIDER_LIB = join(import.meta.dir, "../packages/provider/src/index.ts");

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
/** git's own upkeep runs on after a commit has ended, and its lock went away under a copy of the folder (`copyOf`): main was red for it on 31 December. */
const NO_UPKEEP = ["-c", "maintenance.auto=false", "-c", "gc.auto=0"];
export const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...NO_UPKEEP, ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
export const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", HS, "--root", cwd, ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 100_000, env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), all: r.stdout.toString() + r.stderr.toString() };
};
export const json = (text: string) => JSON.parse(text.slice(text.indexOf("{")));

export const IDS = { items: ["OR-1", "OR-2", "OR-3"], pins: ["PIN-1", "PIN-2", "PIN-3"], capabilities: ["travel", "trade", "ledger"] };

const PROVIDER = `import { readFileSync } from "node:fs";
import { emit, manifest, revision } from ${JSON.stringify(PROVIDER_LIB)};
const lines = (f: string) => readFileSync(f, "utf8").split("\\n");
const capabilities = JSON.parse(readFileSync("doc/feature-map.json", "utf8").replace(/,(\\s*[\\]}])/g, "$1")).capabilities.map((c: any) => ({ id: c.id, title: c.title, path: [c.title] }));
const known = new Set(capabilities.map((c: any) => c.id));
const items = lines("doc/register.md").flatMap((l) => { const m = /^\\| (OR-\\d+) \\| (.*?) \\| (\\w+) \\|/.exec(l); return m ? [{ id: m[1], what: m[2], state: m[3], capability: known.has("travel") ? "travel" : undefined }] : []; });
const feature = lines("doc/features/travel.feature");
const pins = feature.flatMap((l, i) => { const m = /^\\s*@(PIN-\\d+)\\s*$/.exec(l); if (!m) return []; const title = (feature[i + 1] ?? "").replace(/^\\s*Scenario:\\s*/, "").trim(); return [{ id: m[1], capability: known.has("travel") ? "travel" : capabilities[0]?.id ?? "travel", claim: title, holds: true, proofs: [{ file: "test/travel.test.ts", test: m[1] + " " + title }] }]; });
emit(manifest({ revision: revision(), capabilities, items, pins }));
`;

const ORACLE = `// The repository's native gate: fails, naming the id, when an identity is missing from the source that declares it.
import { readFileSync } from "node:fs";
const read = (f: string) => readFileSync(f, "utf8");
const bad: string[] = [];
for (const id of ${JSON.stringify(IDS.items)}) if (!new RegExp("^\\\\| " + id + " \\\\|", "m").test(read("doc/register.md"))) bad.push("item " + id + " is missing from doc/register.md");
for (const id of ${JSON.stringify(IDS.pins)}) if (!new RegExp("^\\\\s*@" + id + "\\\\s*$", "m").test(read("doc/features/travel.feature"))) bad.push("pin " + id + " is not declared in doc/features/travel.feature");
for (const id of ${JSON.stringify(IDS.capabilities)}) if (!read("doc/feature-map.json").includes('"id": "' + id + '"')) bad.push("capability " + id + " is not in doc/feature-map.json");
if (bad.length) { console.error(bad.join("\\n")); process.exit(1); }
console.log("native gate: ok");
`;

export const CONFIG = `[register]
sources = ["provider:native"]

[atlas]
source = "provider:native"

[provider.native]
command = "bun scripts/provide.ts"
inputs = ["doc/**", "test/**", "scripts/provide.ts"]
census = "ratchets/haystack-census.json"

[adopt]
provider = "native"
oracle = "bun scripts/native.ts"
`;

/** Each repository built here once, by what it was built from: what a test is given is a copy, its own to change (NS-1047). */
const built = new Map<string, string>();
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "hs-ns58x-")));
/** A copy of the repository that `make` gives for `key`, made the first time it is asked for. What git and hs keep of it goes along. */
export function copyOf(key: string, make: () => string): string {
  if (!built.has(key)) built.set(key, make());
  const root = temp();
  cpSync(built.get(key)!, root, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
  return root;
}

/** A committed repository; `config` is appended to .haystack (e.g. an [adopt.mutations] or declared table). */
export const kyrie = (config = ""): string => copyOf(`kyrie ${config}`, () => made(config));

function made(config: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-ns58x-")));
  for (const d of ["doc/features", "test", "scripts", "ratchets"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, "doc/register.md"), "# Register\n\n| id | what | state |\n| --- | --- | --- |\n| OR-1 | roads are continuous | open |\n| OR-2 | bridges hold | open |\n| OR-3 | tolls are fair | open |\n");
  writeFileSync(join(root, "doc/CHANGELOG.md"), "# Changes\n\n- OR-1 was found while walking the north road (no declaration here)\n");
  writeFileSync(join(root, "doc/features/travel.feature"), `Feature: Travel\n  # PIN-1 is the first claim (a comment, not its declaration)\n  @PIN-1\n  Scenario: route is continuous\n    Given a road\n\n  @PIN-2\n  Scenario: bridges bear load\n    Given a bridge\n\n  @PIN-3\n  Scenario: tolls are posted\n    Given a toll\n`);
  writeFileSync(join(root, "doc/feature-map.json"), `{\n  "capabilities": [\n    { "id": "travel", "title": "Travel" },\n    { "id": "trade", "title": "Trade" },\n    { "id": "ledger", "title": "Ledger" }\n  ]\n}\n`);
  writeFileSync(join(root, "test/travel.test.ts"), `import { test } from "bun:test";\n// proves @PIN-1 route is continuous\ntest("PIN-1 route is continuous", () => {});\ntest("PIN-2 bridges bear load", () => {});\ntest("PIN-3 tolls are posted", () => {});\n`);
  writeFileSync(join(root, "scripts/provide.ts"), PROVIDER);
  writeFileSync(join(root, "scripts/native.ts"), ORACLE);
  writeFileSync(join(root, ".haystack"), CONFIG + config);
  writeFileSync(join(root, ".gitignore"), ".DS_Store\n");
  sh(root, "init", "--quiet", "-b", "main");
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "base");
  // The census is the repository's own, written by the ratchet as an adopter's would be.
  hs(root, "verify");
  hs(root, "ratchets", "--update");
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "census");
  return root;
}

/**
 * The largest adopter's shape (NS-606): Kyrie's repository grown to `items` register rows and `inputs` provider input files,
 * committed and verified, so a native front door has an accepted snapshot to answer from.
 */
export function grownKyrie(items = 3000, inputs = 7000): string {
  const root = kyrie();
  for (let i = 0; i < inputs; i++) {
    const d = join(root, "doc", "fixtures", `bucket${Math.floor(i / 20)}`);
    if (i % 20 === 0) mkdirSync(d, { recursive: true });
    writeFileSync(join(d, `input${i}.txt`), `fixture ${i}\n`);
  }
  appendFileSync(join(root, "doc/register.md"), Array.from({ length: items - 3 }, (_, i) => `| OR-${i + 4} | item number ${i} | open |\n`).join(""));
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "grown");
  const v = Bun.spawnSync([process.execPath, HS, "--root", root, "verify"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  if (v.exitCode !== 0) throw new Error(`verify failed: ${v.stdout}${v.stderr}`);
  return root;
}

export const read = (root: string, f: string) => readFileSync(join(root, f), "utf8");
/** Everything that identifies the checkout's state: HEAD, porcelain status, and the bytes of every tracked file. */
export function snapshot(root: string) {
  return { head: sh(root, "rev-parse", "HEAD"), status: sh(root, "status", "--porcelain"), worktrees: sh(root, "worktree", "list"), tree: sh(root, "ls-files", "-s") };
}

/** [adopt.mutations] as commands: works today, and shows the fixture's own mutations are sound. Each deletes the declaring line. */
export const COMMAND_MUTATIONS = `
[adopt.mutations]
missing_item = '''grep -v '^| OR-2 |' doc/register.md > r.tmp && mv r.tmp doc/register.md'''
missing_pin = '''grep -v '^ *@PIN-2 *$' doc/features/travel.feature > f.tmp && mv f.tmp doc/features/travel.feature'''
missing_capability = '''grep -v '"id": "trade"' doc/feature-map.json > m.tmp && mv m.tmp doc/feature-map.json'''
`;

/**
 * The contract for the declared form (NS-580): a table per kind under [adopt.mutations], `declared` naming the file and
 * either a 1-based `line` or a `locator` (the first line of that file containing the text).
 */
export const DECLARED_MUTATIONS = `
[adopt.mutations.missing_item]
declared = { file = "doc/register.md", line = 6 }

[adopt.mutations.missing_pin]
declared = { file = "doc/features/travel.feature", locator = "@PIN-2" }

[adopt.mutations.missing_capability]
declared = { file = "doc/feature-map.json", locator = '"id": "trade"' }
`;

/** Only the proof goes: the pin stays declared in the feature file, so the provider still emits it. */
export const PROOF_ONLY_PIN_MUTATION = `
[adopt.mutations]
missing_pin = '''grep -v 'PIN-1 route is continuous' test/travel.test.ts > p.tmp && mv p.tmp test/travel.test.ts'''
`;
