// Ledger's planning appliance: the authority over the buglist, the feature files and the feature map.
//   bun scripts/haystack.ts verify [--json]   the project's gate: every reference resolves, every scenario holds,
//                                              and nothing in ratchets/census.json has disappeared
//   bun scripts/haystack.ts provide           the same facts as an hs provider manifest (schema 1)
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { accounts, balance, post, type Entry } from "../src/ledger.ts";

type Bug = { id: string; what: string; said: string; feature: string; line: number };
type Scenario = { id: string; feature: string; claim: string; file: string; line: number; holds: boolean; detail?: string };

const STATE: Record<string, string> = { open: "open", fixed: "closed", wontfix: "closed" };
const text = (f: string) => readFileSync(f, "utf8");

function bugs(): Bug[] {
  return text("doc/bugs.md").split("\n").flatMap((l, i) => {
    const m = /^\|\s*(LG-\d+)\s*\|\s*(.+?)\s*\|\s*(\w+)\s*\|\s*(\w+)\s*\|$/.exec(l);
    return m ? [{ id: m[1]!, what: m[2]!, said: m[3]!, feature: m[4]!, line: i + 1 }] : [];
  });
}

const capabilities = (): { id: string; title: string; path: string[] }[] => JSON.parse(text("doc/feature-map.json")).capabilities;

function evaluate(step: string): { holds: boolean; detail?: string } {
  const m = /Then (\w+) of (.+) is (.+)$/.exec(step.trim());
  if (!m) return { holds: false, detail: `cannot read step "${step.trim()}"` };
  const [, fn, arg, want] = m;
  const p = /post\((\w+), (\w+), (\d+)\)/.exec(arg!);
  const entries: Entry[] = p ? post(p[1]!, p[2]!, Number(p[3])) : [];
  const got = String(fn === "balance" ? balance(entries) : fn === "length" ? entries.length : fn === "accounts" ? accounts(entries).join(",") : "?");
  return got === want ? { holds: true } : { holds: false, detail: `expected ${want}, got ${got}` };
}

function scenarios(): Scenario[] {
  const out: Scenario[] = [];
  for (const file of [...new Glob("features/*.feature").scanSync(".")].sort()) {
    const lines = text(file).split("\n");
    lines.forEach((l, i) => {
      const m = /^\s*Scenario: \[([\w-]+)\/([\w-]+)\] (.+)$/.exec(l);
      if (!m) return;
      const step = lines.slice(i + 1).find((s) => s.trim().startsWith("Then")) ?? "";
      out.push({ id: `${m[1]}/${m[2]}`, feature: m[1]!, claim: m[3]!, file, line: i + 1, ...evaluate(step) });
    });
  }
  return out;
}

// Installed beside the project, as an adopter would after `bun add`; a variable, so the fixture type-checks alone.
const HELPERS: string = "needlestack/packages/provider/src/index.ts";
const mode = process.argv[2];
if (mode === "provide") {
  const { emit, manifest, revision, note } = await import(HELPERS);
  const b = bugs();
  const s = scenarios();
  note(`ledger: ${b.length} bugs, ${s.length} scenarios`);
  emit(
    manifest({
      revision: revision(),
      capabilities: capabilities().map((c) => ({ id: c.id, title: c.title, path: c.path })),
      items: b.map((x) => ({ id: x.id, what: x.what, state: STATE[x.said] ?? x.said, said: x.said, kind: "defect", capability: x.feature, file: "doc/bugs.md", line: x.line })),
      pins: s.map((x) => ({ id: x.id, capability: x.feature, claim: x.claim, holds: x.holds, proofs: [{ file: x.file, test: `[${x.id}]` }], ...(x.detail ? { detail: [x.detail] } : {}) })),
    }),
  );
} else if (mode === "verify") {
  const caps = new Set(capabilities().map((c) => c.id));
  const b = bugs();
  const s = scenarios();
  const failures: { family: string; id: string; message: string }[] = [];
  for (const x of b) if (!caps.has(x.feature)) failures.push({ family: "unknown-feature", id: x.id, message: `${x.id} names feature ${x.feature}, which is not in the map` });
  for (const x of s) {
    if (!caps.has(x.feature)) failures.push({ family: "unknown-feature", id: x.id, message: `scenario ${x.id} is under ${x.feature}, which is not in the map` });
    if (!x.holds) failures.push({ family: "scenario-fails", id: x.id, message: `${x.id}: ${x.detail}` });
  }
  const census: string[] = JSON.parse(text("ratchets/census.json")).ids;
  const now = new Set([...b.map((x) => x.id), ...s.map((x) => x.id), ...caps]);
  for (const id of census) if (!now.has(id)) failures.push({ family: "census-missing", id, message: `${id} is in the census but is gone` });
  const report = { ok: failures.length === 0, bugs: b.length, scenarios: s.length, features: caps.size, failures };
  if (process.argv.includes("--json")) console.log(JSON.stringify(report));
  else console.log(failures.length ? failures.map((f) => `✗ ${f.message}`).join("\n") : `✓ ${b.length} bugs, ${s.length} scenarios, ${caps.size} features`);
  process.exit(failures.length ? 1 : 0);
} else {
  console.error("usage: bun scripts/haystack.ts provide | verify [--json]");
  process.exit(2);
}
