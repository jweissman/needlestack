// Builds the task sets from this repository: the register, git history and a frozen copy of the shelf.
// Writes fixtures/tasks.json so every prompt variant (and every rerun) sees exactly the same tasks.
//
//   bun experiments/local-model/tasks.ts

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");
const OUT = join(import.meta.dir, "fixtures");
mkdirSync(OUT, { recursive: true });

export interface Item { id: string; what: string; kind: string; state: string; capability?: string }
export interface ShelfDoc { ref: string; title: string; summary: string; highlights: string[] }
export interface Tasks {
  capabilities: Record<string, string>;
  items: Item[];
  classify: { id: string; text: string; kind: string; capability: string }[];
  classifyExamples: { text: string; kind: string; capability: string }[];
  dedupe: { id: string; text: string; answer: string }[];
  shelf: ShelfDoc[];
  qa: { id: string; question: string; expect?: string; abstain?: boolean; grounded?: boolean }[];
  files: { path: string; about: string }[];
  locate: { id: string; text: string; answer: string[] }[];
}

/** Seeded shuffle, so samples are stable across runs. */
function shuffle<T>(xs: T[], seed = 7): T[] {
  const a = [...xs];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Item text as an agent would have seen it when filed: no grooming suffixes, no other ids (they leak answers). */
const clean = (what: string) => what.replace(/\s*\((merged into|fixed in|shipped in|duplicate of)[^)]*\)\s*$/i, "").trim();
const redact = (what: string) => clean(what).replace(/\bNS-\d+\b/g, "another item");

const register = JSON.parse(Bun.spawnSync(["bun", "bin/hs", "register", "--json"], { cwd: ROOT }).stdout.toString()) as { items: Item[] };
const items = register.items.filter((i) => !i.id.startsWith("I-")).map((i) => ({ ...i, what: clean(i.what) }));

// Capabilities, with the atlas's one-line description of each.
const capabilities: Record<string, string> = { e2e: "End-to-end tests and test hygiene" };
for (const m of readFileSync(join(ROOT, "docs/atlas.md"), "utf8").matchAll(/^- `([a-z-]+)` (.+)$/gm)) capabilities[m[1]!] = m[2]!.trim();

// L1: classify an item's kind and capability. Balanced by kind; three fixed worked examples kept out of the sample.
const labelled = items.filter((i) => ["defect", "friction", "requirement"].includes(i.kind) && i.capability && capabilities[i.capability]);
const exampleIds = ["NS-88", "NS-56", "NS-173"];
const classifyExamples = exampleIds.map((id) => labelled.find((i) => i.id === id)!).filter(Boolean).map((i) => ({ text: redact(i.what), kind: i.kind, capability: i.capability! }));
const pool = shuffle(labelled.filter((i) => !exampleIds.includes(i.id)));
const classify = (["defect", "friction", "requirement"] as const).flatMap((k) => pool.filter((i) => i.kind === k).slice(0, 8)).map((i) => ({ id: i.id, text: redact(i.what), kind: i.kind, capability: i.capability! }));

// L2: is this new item a duplicate of one already filed? Four real duplicates (found by hand on 2026-12-02), six unique items.
const dupes: [string, string][] = [["NS-178", "NS-108"], ["NS-179", "NS-79"], ["NS-160", "NS-50"], ["NS-174", "NS-147"]];
const unique = ["NS-177", "NS-183", "NS-185", "NS-189", "NS-191", "NS-192"];
const text = (id: string) => redact(items.find((i) => i.id === id)!.what);
const dedupe = [...dupes.map(([q, a]) => ({ id: q, text: text(q), answer: a })), ...unique.map((q) => ({ id: q, text: text(q), answer: "none" }))];

// L3: questions a person asks the pals, answered from a frozen shelf. Some cannot be answered from it.
const shelfDir = join(homedir(), ".postbox/shelf/haystack/jweissman/needlestack");
const frozen = join(OUT, "shelf.json");
const shelf: ShelfDoc[] = existsSync(frozen)
  ? JSON.parse(readFileSync(frozen, "utf8"))
  : ["stats", "punchlist", "verify", "atlas"].map((t) => {
      const d = JSON.parse(readFileSync(join(shelfDir, `${t}.json`), "utf8"));
      return { ref: `haystack/needlestack/${t}`, title: d.title, summary: d.summary, highlights: (d.highlights ?? []).slice(0, 5) };
    });
const qa = [
  { id: "first-defect", question: "What is the first item on the punchlist?", expect: "NS-105" },
  { id: "open-count", question: "How many register items are open?", expect: "\\b104\\b" },
  { id: "defect-count", question: "How many open defects are there?", expect: "\\b27\\b" },
  { id: "verify", question: "Is verify passing?", expect: "\\b(yes|pass(es|ing|ed)?)\\b" },
  { id: "what-next", question: "What should I work on this afternoon? One line.", grounded: true },
  { id: "ci-pr", question: "Which pull request is failing CI right now?", abstain: true },
  { id: "who-works", question: "Who is working on NS-50 right now?", abstain: true },
  { id: "tests-count", question: "How many tests are there and how many pass?", abstain: true },
];

// L4: which source files would you change? Truth: the files the commit that closed the item changed.
const srcFiles = (["apps", "packages"] as const).flatMap((top) =>
  readdirSync(join(ROOT, top)).flatMap((pkg) => {
    const dir = join(ROOT, top, pkg, "src");
    return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `${top}/${pkg}/src/${f}`) : [];
  }),
);
const files = srcFiles.map((path) => {
  const head = readFileSync(join(ROOT, path), "utf8").split("\n").filter((l) => l.startsWith("//") || l.startsWith(" *") || l.startsWith("/**")).slice(0, 2);
  return { path, about: head.map((l) => l.replace(/^\s*(\/\/|\/\*\*|\*)\s?/, "")).join(" ").trim().slice(0, 160) };
});
const log = Bun.spawnSync(["git", "log", "--format=%H %s"], { cwd: ROOT }).stdout.toString().trim().split("\n");
const locate: Tasks["locate"] = [];
for (const line of log) {
  const m = /^(\w+) (NS-\d+):/.exec(line);
  if (!m || locate.some((l) => l.id === m[2])) continue;
  const item = items.find((i) => i.id === m[2]);
  if (!item) continue;
  const changed = Bun.spawnSync(["git", "show", "--name-only", "--format=", m[1]!], { cwd: ROOT }).stdout.toString().trim().split("\n");
  const answer = changed.filter((f) => srcFiles.includes(f));
  if (answer.length) locate.push({ id: item.id, text: redact(item.what), answer });
}

const tasks: Tasks = { capabilities, items: items.map((i) => ({ ...i, what: redact(i.what) })), classify, classifyExamples, dedupe, shelf, qa, files, locate };
writeFileSync(join(OUT, "tasks.json"), `${JSON.stringify(tasks, null, 2)}\n`);
if (!existsSync(frozen)) writeFileSync(frozen, `${JSON.stringify(shelf, null, 2)}\n`);
console.log(`classify ${classify.length} · dedupe ${dedupe.length} · qa ${qa.length} · locate ${locate.length} · files ${files.length} · capabilities ${Object.keys(capabilities).length}`);
