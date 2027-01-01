// NS-837: what a command says it does besides showing (`acts`) is what it is seen to do. Each command is run on its own copy of a small repository
// and watched: a command `.haystack` declares leaves a mark, a file of the checkout changes, git adds a worktree or a ref that was there moves, `gh` is run.
// A command may do nothing it does not declare, and each act it declares is seen or is listed in UNSEEN with why.
//
// What this cannot see: a way of running a command that RUNS does not hold (each usage line with --apply, --run or --update must be in it, or in
// UNTRIED); a branch this repository does not lead to (a [provider], a real GitHub, an installed hs); network use other than `gh`; a process stopped;
// and what is written to hs's own state under .git, which is not one of the repository's files.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { COMMANDS } from "./index.ts";
import { ACTS, typedAs, type Command } from "./registry.ts";

type Act = (typeof ACTS)[number];
const CLI = join(import.meta.dir, "..", "cli.ts");
const top = realpathSync(mkdtempSync(join(tmpdir(), "hs-acts-")));
afterAll(() => rmSync(top, { recursive: true, force: true }));

interface Run {
  words: string[];
  /** Done in the copy before it is watched. */
  before?: (repo: string) => void;
  stdin?: string;
}
const r = (line: string, more: Omit<Run, "words"> = {}): Run => ({ words: line.split(" "), ...more });

const put = (root: string, path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const git = (cwd: string, ...a: string[]) => {
  const p = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString();
};
/** A declared command: it leaves a mark outside the checkout, then answers. */
const marks = (what: string, answer = "") => `'echo ${what} >> "$HS_ACTS_MARKS"${answer ? `; ${answer}` : ""}'`.replaceAll("'", "'''");

const CONFIG = `[repository]
[register]
sources = ["docs/register.md"]
[atlas]
source = "docs/atlas.md"
[missions]
register = "docs/missions.md"
dir = "docs/missions"
[sprint]
days = 14
[land]
trunk = "main"
clone_under_mb = 0
[support.test]
command = ${marks("task", "echo 1 pass")}
shell = true
permissions = ["repository:read"]
[pin.claim]
command = ${marks("pin")}
shell = true
[ratchet.count]
command = ${marks("ratchet", "echo 1")}
shell = true
baseline = "ratchets/count.json"
[measure.size]
command = ${marks("measure", "echo 1")}
shell = true
[plan]
command = ${marks("plan", "echo {}")}
advisor = "provider-fixture"
shell = true
[stream.house]
where = "capability = lamp"
[boundary.parts]
modules = { src = "src/**" }
allow = { src = [] }
baseline = "ratchets/parts.json"
[gate.verify]
requires = ["ratchets", "pins", "repo:test"]
[gate.land]
requires = ["repo:test"]
[gate.release]
requires = ["repo:test"]
`;

const template = join(top, "template");
function repository() {
  const repo = join(template, "repo");
  put(repo, ".haystack", CONFIG);
  put(repo, "docs/register.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| A-1 | the lamp flickers | defect | open | P1 | lamp |\n| A-2 | a lamp that dims | feature | open | P2 | lamp |\n");
  put(repo, "docs/atlas.md", "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → src/lamp.test.ts › `lights`\n");
  put(repo, "docs/design/2026-12-01-lamps.md", "# Lamps\n\n## Open\n\n- Which lamp?\n");
  put(repo, "docs/missions.md", "| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active | 2026-12-01 | | docs/missions/1/alpha/r1/brief.md |\n");
  put(repo, "docs/missions/1/alpha/r1/brief.md", '---\ngoal: "G"\ntargets:\n  - "repo:test"\nepics: []\ninitiatives: []\nscope: "capability = lamp"\n---\n\nProse.\n');
  put(repo, ".github/workflows/haystack.yml", "on: push\n");
  put(repo, "ratchets/count.json", '{ "value": 2 }\n');
  put(repo, "src/lamp.ts", "export const on = true;\n");
  put(repo, "src/lamp.test.ts", 'import { appendFileSync } from "node:fs";\nimport { test } from "bun:test";\nimport "./lamp.ts";\ntest("lights", () => appendFileSync(process.env.HS_ACTS_MARKS ?? "/dev/null", "spec\\n"));\n');
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "t");
  git(repo, "config", "user.email", "t@example.invalid");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "A-1: the lamp");
  git(template, "init", "-q", "--bare", "-b", "main", "remote.git");
  // A github.com remote for hs to read the name of; a push goes to the one beside the checkout, and git may use no network.
  git(repo, "remote", "add", "origin", "https://github.com/t/t.git");
  git(repo, "config", "remote.origin.pushurl", "../remote.git");
  git(repo, "push", "-qu", "origin", "main");
  // git and gh, each saying what it was asked for. No gh is reached: this one answers nothing.
  put(template, "bin/git", `#!/bin/sh\necho "$@" >> "$HS_ACTS_GIT"\nexec "${Bun.which("git")}" "$@"\n`);
  put(template, "bin/gh", `#!/bin/sh\necho "$@" >> "$HS_ACTS_GH"\nexit 1\n`);
  // GitHub over fetch: noted where gh's calls are, and answered here, so nothing is sent.
  put(template, "github.ts", `import { appendFileSync } from "node:fs";\nconst real = globalThis.fetch;\nglobalThis.fetch = (async (input: any, init?: any) => {\n  const url = String(input?.url ?? input);\n  if (!/github\\.com/.test(url)) return real(input, init);\n  appendFileSync(process.env.HS_ACTS_GH!, url + "\\n");\n  return url.endsWith("/latest") ? new Response(null, { status: 302, headers: { location: "/releases/tag/v99.0.0" } }) : Response.json([]);\n}) as typeof fetch;\n`);
  // A provider that says one item, and leaves its mark.
  const sdk = join(import.meta.dir, "../../../../packages/provider/src/index.ts");
  put(template, "bin/provider-fixture", `#!${process.execPath}\nimport { appendFileSync } from "node:fs";\nimport { emit, manifest, revision } from ${JSON.stringify(sdk)};\nappendFileSync(process.env.HS_ACTS_MARKS!, "provider\\n");\nemit(manifest({ revision: revision(), capabilities: [{ id: "lamp", title: "Lamp" }], items: [{ id: "P-1", what: "it lights", state: "open", capability: "lamp" }], pins: [] }));\n`);
  for (const f of ["bin/git", "bin/gh", "bin/provider-fixture"]) chmodSync(join(template, f), 0o755);
}

/** What a way of running needs done first, with hs itself. */
const first = (...words: string[]) => (repo: string) => {
  const p = Bun.spawnSync([process.execPath, CLI, ...words], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`hs ${words.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString().trim();
};
const commit = (repo: string) => (put(repo, "src/more.ts", "export const n = 1;\n"), git(repo, "add", "-A"), git(repo, "commit", "-qm", "A-2: more"));
const change = (repo: string) => put(repo, "src/lamp.ts", "export const on = false;\n");
/** A lane with a commit of its own. */
const lane = (repo: string) => commit(first("lane", "add", "one", "--json")(repo).replace(/^[^{]*/, "").match(/"path": "([^"]+)"/)![1]!);
const queued = (repo: string) => (lane(repo), first("landing", "enqueue", "lane/one", "--apply")(repo));
const planned = first("sprint", "plan", "--apply");
/** A running sprint with a landing in it, and a release that holds the landing: how that release's run ended is asked of GitHub. */
const released = (repo: string) => (planned(repo), git(repo, "commit", "-q", "--allow-empty", "-m", "Land A-1: close its register item"), git(repo, "tag", "v0.1.0"));
const provided = (repo: string) => {
  put(repo, ".haystack", `${CONFIG}[provider.p]\ncommand = "provider-fixture"\n[adopt]\noracle = "true"\n`);
  git(repo, "commit", "-qam", "A-1: a provider");
};
const noted = (repo: string) => put(repo, "docs/notes.md", "# Notes\n\n- 2026-12-01 t: the lamp hums\n");
const call = (name: string, args: object) => `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })}\n`;

/** Every command is run bare; these are the ways it is run besides. */
const RUNS: Record<string, Run[]> = {
  adopt: [r("adopt offboard --apply"), r("adopt parity", { before: provided }), r("adopt provider --command true --apply"), r("adopt promote --apply")],
  assess: [r("assess --run", { before: change })],
  boundaries: [r("boundaries --update"), r("boundaries --adopt")],
  check: [r("check --changed", { before: change }), r("check lamp")],
  ci: [r("ci --run", { before: change }), r("ci --workflow --apply"), r("ci --pulls --refresh")],
  decide: [r("decide D1 --ruling brass --apply"), r("decide A-1 --ruling brass --apply", { before: (repo) => (put(repo, "docs/register.md", "| id | what | kind | state | pri | owner |\n|---|---|---|---|---|---|\n| A-1 | which lamp | direction | open | P1 | human |\n"), git(repo, "commit", "-qam", "A-1: a ruling to make")) })],
  doctor: [r("doctor all")],
  facts: [r("facts refresh github"), r("facts refresh register")],
  gate: [r("gate release")],
  init: [r("init --apply", { before: (repo) => rmSync(join(repo, ".haystack")) })],
  kernel: [r('kernel verify {"run":true}')],
  land: [r("land one", { before: lane }), r("land one --dry-run", { before: lane })],
  landing: [r("landing enqueue lane/one --apply", { before: lane }), r("landing run --apply", { before: queued })],
  lane: [r("lane add two"), r("lane ids --lane one --apply"), r("lane onto main one --apply", { before: lane }), r("lane remove one", { before: lane })],
  lease: [r("lane ids --lane one --apply")],
  mcp: [r("mcp setup --apply"), { words: ["mcp"], stdin: call("run_capability", { name: "verify" }) }, { words: ["mcp", "--grant", "read,note"], stdin: call("note", { text: "it hums" }), before: noted }],
  measure: [r("measure size"), r("measure --run"), r("measure add other --command true --apply"), r("measure remove size --apply")],
  mission: [r("mission new 2 --apply"), r("mission advance --apply"), r("mission advance --force --reason now --apply")],
  // Without a notes file it writes hs's own state and no file of the checkout.
  note: [r("note -m hums", { before: noted })],
  bug: [r("bug it hums at night")],
  feature: [r("feature let it hum")],
  notes: [r("notes triage --grep hums --new --apply", { before: noted })],
  offboard: [r("offboard --apply")],
  pin: [r("pins claim --run"), r("pins add other --command true --apply"), r("pins remove claim --apply")],
  pins: [r("pins --run"), r("pins claim --run"), r("pins add other --command true --apply"), r("pins remove claim --apply")],
  plan: [r("plan lamp")],
  proofs: [r("proofs run all"), r("proofs blame src/lamp.test.ts --base HEAD~1", { before: commit })],
  provider: [r("provider check --command provider-fixture")],
  ratchet: [r("ratchets count --run"), r("ratchets count --update"), r("ratchets count --adopt"), r("ratchets add other --command true --apply"), r("ratchets remove count --apply")],
  ratchets: [r("ratchets --run"), r("ratchets --update"), r("ratchets count --run"), r("ratchets count --update"), r("ratchets add other --command true --apply"), r("ratchets remove count --apply")],
  register: [r("register add --what hums --capability lamp"), r("register set A-1 --state closed --reason done --apply"), r("register issues --refresh")],
  release: [r("release status"), r("release --apply"), r("release --gate")],
  repo: [r("repo test"), r("repo push --apply", { before: commit })],
  run: [r("run repo:test")],
  set: [r("set A-1 --state closed --reason done --apply")],
  shadow: [r("shadow --run"), r("shadow report --apply")],
  site: [r("site --out out")],
  sprint: [r("sprint plan --apply"), r("sprint add A-2 --reason now --apply", { before: planned }), r("sprint retro --apply", { before: released }), r("sprint cycle --apply --no-retro --no-release --reason now", { before: planned })],
  support: [r("support test")],
  update: [r("update --check")],
  validate: [r("validate all")],
};

/** Ways to write or run that are not tried, by the start of their usage line, with why. */
const UNTRIED: Record<string, string> = {
  "landing hold": "writes only the queue, which is hs's own state",
  "landing resume": "writes only the queue, which is hs's own state",
  "landing retire": "writes only the queue, which is hs's own state",
};

/** Acts a command declares that this repository cannot lead it to, with why. */
const UNSEEN: Record<string, Partial<Record<Act, string>>> = {
  stay: { "stop processes": "it would end those of whoever runs the suite; stays.test.ts ends one of its own" },
  update: { "stop processes": "it ends hs servers under way when it installs a release, and a test installs none" },
};

const files = (dir: string, under = ""): string[] =>
  readdirSync(join(dir, under), { withFileTypes: true }).flatMap((e) => {
    const path = join(under, e.name);
    if (e.name === ".git" || existsSync(join(dir, path, ".git"))) return [];
    return e.isDirectory() ? files(dir, path) : [`${path}\0${readFileSync(join(dir, path), "utf8")}`];
  });
const refs = (run: string) => ["repo", "remote.git"].flatMap((d) => git(join(run, d), "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean).map((l) => `${d} ${l}`));
let untouched: string[] | undefined; // a copy nothing has been done to has the template's refs, asked once (NS-1055)
const said = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

const seen = new Map<string, Map<Act, string>>();
const misused: string[] = [];

async function watch(c: Command, { words, before, stdin }: Run, k: number) {
  const run = join(top, `run-${k}`);
  cpSync(template, run, { recursive: true });
  const repo = join(run, "repo");
  const path = process.env.PATH;
  process.env.PATH = `${join(run, "bin")}:${path}`;
  try {
    before?.(repo);
  } finally {
    process.env.PATH = path;
  }
  const [was, had] = [files(repo), before ? refs(run) : (untouched ??= refs(template))];
  const [marked, asked, gitted] = ["marks", "gh", "git"].map((f) => join(run, f)) as [string, string, string];
  // gh and fetch are the ones above.
  const env = { ...process.env, HAYSTACK_OFFLINE: undefined, GITHUB_TOKEN: "none", GIT_ALLOW_PROTOCOL: "file", HS_RELEASES: undefined, PATH: `${join(run, "bin")}:${process.env.PATH}`, HS_ACTS_MARKS: marked, HS_ACTS_GH: asked, HS_ACTS_GIT: gitted, HAYSTACK_TELEMETRY: undefined };
  const p = Bun.spawn([process.execPath, "--preload", join(run, "github.ts"), CLI, ...words], { cwd: repo, env, stdin: stdin ? new TextEncoder().encode(stdin) : "ignore", stdout: "ignore", stderr: "pipe", timeout: 30_000 });
  const err = await new Response(p.stderr).text();
  // 2 is "not a use of the command": a run that was refused shows nothing, so the list above is wrong.
  if ((await p.exited) === 2 && words.length > 1) misused.push(`${words.join(" ")}: ${err.trim().split("\n")[0]}`);
  const now = new Set(refs(run));
  const did: [Act, boolean][] = [
    ["run what .haystack declares", !!said(marked)],
    ["write files", files(repo).join("\0") !== was.join("\0")],
    ["make worktrees", /(^| )worktree add /m.test(said(gitted))],
    ["move branches", had.some((h) => !now.has(h))],
    ["ask GitHub", !!said(asked)],
  ];
  const all = seen.get(c.name) ?? new Map<Act, string>();
  seen.set(c.name, all);
  for (const [act, yes] of did) if (yes && !all.has(act)) all.set(act, words.join(" "));
  rmSync(run, { recursive: true, force: true });
}

beforeAll(async () => {
  repository();
  // Two dropped names have no code of their own (NS-1016).
  const waiting = COMMANDS.all.filter((c) => !["ideas", "metric"].includes(c.name)).flatMap((c) => [{ c, run: { words: typedAs(c).split(" ") } as Run }, ...(RUNS[c.name] ?? []).map((run) => ({ c, run }))]);
  let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) await watch(next.c, next.run, k++);
  }));
}, 180_000);

test("a command does nothing besides showing that it does not declare (NS-837)", () => {
  expect(misused).toEqual([]);
  expect(COMMANDS.all.flatMap((c) => [...(seen.get(c.name) ?? [])].filter(([act]) => !c.acts?.includes(act)).map(([act, by]) => `${c.name}: ${act} (hs ${by})`))).toEqual([]);
});

test("each act a command declares is seen, or listed with why it cannot be (NS-837)", () => {
  const unproved = COMMANDS.all.flatMap((c) => (c.acts ?? []).filter((a) => !seen.get(c.name)?.has(a) && !UNSEEN[c.name]?.[a]).map((a) => `${c.name}: ${a}`));
  expect(unproved).toEqual([]);
  // A reason for what is seen after all, or is no longer declared, is out of date.
  expect(Object.entries(UNSEEN).flatMap(([name, acts]) => (Object.keys(acts) as Act[]).filter((a) => seen.get(name)?.has(a) || !COMMANDS.find(name)?.acts?.includes(a)).map((a) => `${name}: ${a}`))).toEqual([]);
});

test("every usage line that writes or runs is one of the ways tried (NS-837)", () => {
  const missing = COMMANDS.all.flatMap((c) =>
    c.usage.filter((u) => !u.startsWith(" ")).flatMap((u) => {
      const line = u.split(/\s{2,}/)[0]!;
      const flag = /--(apply|run|update)\b|\bproofs run\b|\brun NAME\b/.exec(line)?.[0];
      if (!flag || Object.keys(UNTRIED).some((start) => line.startsWith(start))) return [];
      const [name, ...rest] = line.split(" ");
      const sub = /^[a-z]+$/.test(rest[0] ?? "") ? rest[0] : undefined;
      const tried = (RUNS[name!] ?? []).some((x) => (!sub || x.words[1] === sub) && (!flag.startsWith("--") || x.words.includes(flag)));
      return tried ? [] : [line];
    }),
  );
  expect(missing).toEqual([]);
});
