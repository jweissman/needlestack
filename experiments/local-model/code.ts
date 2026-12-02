// L5: can the local model write code? Small functions from this repository with their own tests: blank the body,
// give the model the file and (in most variants) the test file, splice its function back into a scratch clone
// and run the real tests. A task counts only if the original passes and the blanked version fails.
//
//   bun experiments/local-model/code.ts [--variants function,best-of-3]

import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chat, MODEL, type ChatResult } from "./lm.ts";

const ROOT = join(import.meta.dir, "../..");
const RESULTS = join(import.meta.dir, "results", `${MODEL.replace(/\W+/g, "-")}.ndjson`);
mkdirSync(join(import.meta.dir, "results"), { recursive: true });

const CANDIDATES: { file: string; fn: string; test: string }[] = [
  { file: "packages/pals/src/cron.ts", fn: "parseCron", test: "packages/pals/src/cron.test.ts" },
  { file: "packages/pals/src/cron.ts", fn: "matches", test: "packages/pals/src/cron.test.ts" },
  { file: "packages/pals/src/cron.ts", fn: "nextAfter", test: "packages/pals/src/cron.test.ts" },
  { file: "packages/pals/src/cron.ts", fn: "isDue", test: "packages/pals/src/cron.test.ts" },
  { file: "packages/pals/src/tui.ts", fn: "mentions", test: "packages/pals/src/tui.test.ts" },
  { file: "packages/haystack/src/pointers.ts", fn: "keywords", test: "packages/haystack/src/pointers.test.ts" },
  { file: "packages/haystack/src/register.ts", fn: "tables", test: "packages/haystack/src/register.test.ts" },
  { file: "packages/haystack/src/register.ts", fn: "setCell", test: "packages/haystack/src/register.test.ts" },
  { file: "packages/haystack/src/register.ts", fn: "insertRow", test: "packages/haystack/src/register.test.ts" },
  { file: "packages/haystack/src/execute.ts", fn: "judge", test: "packages/haystack/src/checks.test.ts" },
  { file: "packages/haystack/src/execute.ts", fn: "whyFailed", test: "packages/haystack/src/work.test.ts" },
  { file: "packages/haystack/src/plan.ts", fn: "plan", test: "packages/haystack/src/plan.test.ts" },
];

/** [start, end) of `export function NAME(...) {...}`: a brace scanner that skips strings, templates, comments and regex literals. */
export function functionSpan(src: string, name: string): [number, number, number] | null {
  const start = src.search(new RegExp(`export (async )?function ${name}\\b`));
  if (start < 0) return null;
  // The body starts at the first "{" after the parameter list closes.
  let i = src.indexOf("(", start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "(") depth++;
    else if (src[i] === ")" && --depth === 0) break;
  }
  i = src.indexOf("{", i);
  // Return-type annotations like ): { a: string } { … } — skip a type literal when "{" is followed later by "} {".
  const typeLit = /^\{[^{}]*\}\s*\{/.exec(src.slice(i));
  if (typeLit && src.slice(src.lastIndexOf(")", i), i).includes(":")) i += typeLit[0].length - 1;
  const body = i;
  depth = 0;
  let prev = "";
  for (; i < src.length; i++) {
    const c = src[i]!;
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i) + 1; continue; }
    if (c === '"' || c === "'") { for (i++; src[i] !== c; i++) if (src[i] === "\\") i++; prev = c; continue; }
    if (c === "`") { i = skipTemplate(src, i); prev = c; continue; }
    if (c === "/" && /[(,=:[!&|?{};]|^$/.test(prev)) { for (i++; src[i] !== "/"; i++) { if (src[i] === "\\") i++; else if (src[i] === "[") while (src[++i] !== "]") if (src[i] === "\\") i++; } prev = "/"; continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return [start, i + 1, body];
    if (!/\s/.test(c)) prev = c;
  }
  return null;
}

function skipTemplate(src: string, i: number): number {
  for (i++; i < src.length; i++) {
    if (src[i] === "\\") { i++; continue; }
    if (src[i] === "`") return i;
    if (src[i] === "$" && src[i + 1] === "{") {
      let d = 0;
      for (i++; i < src.length; i++) {
        if (src[i] === "`") i = skipTemplate(src, i);
        else if (src[i] === "{") d++;
        else if (src[i] === "}" && --d === 0) break;
      }
    }
  }
  return i;
}


// A scratch clone at HEAD, with the repository's dependencies.
const clone = join(process.env.CODE_SCRATCH ?? tmpdir(), "local-model-code");
if (!existsSync(clone)) {
  Bun.spawnSync(["git", "clone", "--quiet", "--local", ROOT, clone]);
  symlinkSync(join(ROOT, "node_modules"), join(clone, "node_modules"));
}
Bun.spawnSync(["git", "checkout", "--quiet", "--force", "HEAD"], { cwd: clone });
Bun.spawnSync(["git", "pull", "--quiet", "--ff-only", ROOT, "HEAD"], { cwd: clone });

function runTests(file: string, content: string, test: string): { pass: boolean; tail: string } {
  writeFileSync(join(clone, file), content);
  const r = Bun.spawnSync(["bun", "test", test], { cwd: clone, stdout: "pipe", stderr: "pipe", timeout: 120_000 });
  Bun.spawnSync(["git", "checkout", "--quiet", "--", file], { cwd: clone });
  const out = (r.stdout.toString() + r.stderr.toString()).trim().split("\n");
  return { pass: r.exitCode === 0, tail: out.filter((l) => /fail|error|expect/i.test(l)).slice(0, 4).join(" | ").slice(0, 300) };
}

/** The model's function, from a ```ts block or the raw text. */
function extract(content: string, name: string): string | null {
  const blocks = [...content.matchAll(/```(?:ts|typescript|js)?\n([\s\S]*?)```/g)].map((m) => m[1]!);
  for (const b of [...blocks, content]) {
    const src = b.includes(`function ${name}`) && !b.includes(`export function ${name}`) ? b.replace(`function ${name}`, `export function ${name}`).replace("export async export", "export async") : b;
    const span = functionSpan(src, name);
    if (span) return src.slice(span[0], span[1]);
  }
  return null;
}

interface Task { id: string; file: string; fn: string; test: string; original: string; blanked: string; testSrc: string; span: [number, number, number] }
const tasks: Task[] = [];
for (const c of CANDIDATES) {
  const original = readFileSync(join(clone, c.file), "utf8");
  const span = functionSpan(original, c.fn);
  if (!span) { console.log(`skip ${c.fn}: not found`); continue; }
  const sig = original.slice(span[0], span[2]).trimEnd();
  const blanked = `${original.slice(0, span[0])}${sig} {\n  throw new Error("not implemented");\n}${original.slice(span[1])}`;
  if (!runTests(c.file, original, c.test).pass) { console.log(`skip ${c.fn}: original fails its tests`); continue; }
  if (runTests(c.file, blanked, c.test).pass) { console.log(`skip ${c.fn}: tests pass without it`); continue; }
  tasks.push({ id: c.fn, ...c, original, blanked, testSrc: readFileSync(join(clone, c.test), "utf8"), span });
}
console.log(`code tasks: ${tasks.map((t) => t.id).join(", ")}`);

const ASK = (t: Task, withTests: boolean) =>
  `This TypeScript file (Bun) has one function left unimplemented: ${t.fn}, whose body throws "not implemented".\n\n--- ${t.file}\n${t.blanked}\n` +
  (withTests ? `\n--- ${t.test} (the tests it must pass)\n${t.testSrc}\n` : "") +
  `\nWrite the complete function ${t.fn}, keeping its signature and doc comment, using only what the file already has. Reply with one \`\`\`ts block containing just that function.`;

type V = { name: string; samples: number; build: (t: Task) => { user: string; effort?: "low" | "medium" | "high"; temperature?: number; system?: string } };
const variants: V[] = [
  { name: "function", samples: 1, build: (t) => ({ user: ASK(t, true) }) },
  { name: "no-tests", samples: 1, build: (t) => ({ user: ASK(t, false) }) },
  { name: "think-high", samples: 1, build: (t) => ({ user: ASK(t, true), effort: "high" }) },
  { name: "senior", samples: 1, build: (t) => ({ system: "You are a careful senior TypeScript engineer. Read the tests first, list the behaviours they require, then write the smallest function that satisfies all of them. Match the file's style.", user: ASK(t, true) }) },
  { name: "best-of-3", samples: 3, build: (t) => ({ user: ASK(t, true), temperature: 0.7 }) },
  { name: "best-of-3-high", samples: 3, build: (t) => ({ user: ASK(t, true), temperature: 0.7, effort: "high" }) },
];

const flag = process.argv.indexOf("--variants");
const only = flag >= 0 ? process.argv[flag + 1]!.split(",") : undefined;
const done = new Set(existsSync(RESULTS) ? readFileSync(RESULTS, "utf8").trim().split("\n").filter(Boolean).map((l) => { const t = JSON.parse(l); return `${t.task}|${t.variant}|${t.case}`; }) : []);

for (const v of variants) {
  if (only && !only.includes(v.name)) continue;
  let ok = 0, n = 0;
  for (const t of tasks) {
    if (done.has(`code|${v.name}|${t.id}`)) continue;
    let pass = false, note = "", ms = 0, reasoning = 0, answer = "";
    for (let s = 0; s < v.samples && !pass; s++) {
      const r: ChatResult = await chat({ maxTokens: 8000, ...v.build(t) });
      ms += r.ms;
      reasoning += r.reasoningTokens;
      if (r.error) { note = `error ${r.error}`; continue; }
      const fn = extract(r.content, t.fn);
      if (!fn) { note = "no function in the reply"; answer = r.content.slice(0, 300); continue; }
      answer = fn.slice(0, 600);
      const res = runTests(t.file, `${t.original.slice(0, t.span[0])}${fn}${t.original.slice(t.span[1])}`, t.test);
      pass = res.pass;
      note = pass ? `passed on sample ${s + 1}` : `tests failed: ${res.tail}`;
    }
    appendFileSync(RESULTS, `${JSON.stringify({ task: "code", variant: v.name, case: t.id, rep: 0, ok: pass, answer, expected: "tests pass", ms, reasoningTokens: reasoning, promptTokens: 0, note })}\n`);
    ok += pass ? 1 : 0;
    n++;
  }
  if (n) console.log(`code      ${v.name.padEnd(17)} ${ok}/${n}`);
}
