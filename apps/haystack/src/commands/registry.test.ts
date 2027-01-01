import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS_DIR, commandFiles, render } from "../../../../scripts/gen-commands.ts";
import { OPS } from "../kernel.ts";
import { COMMANDS } from "./index.ts";
import { reference } from "../../../../scripts/reference.ts";
import { options } from "./kit.ts";
import { IDEAS, START, TOPICS, topicOf } from "./texts.ts";
import { ACTS, FAMILIES, pairFaults, acceptedFlags, applySynonyms, booleanFlags, EVERYDAY, SYNONYMS, takesWord, GROUPS, helpAll, helpScreen, manFaults, manPage, nearestCommands, MODES, ordered, registry, unknownFlag, WANTS, type Command } from "./registry.ts";
import { unknownWord } from "./words.ts";
import { CURRENT, FACT_TABLES } from "../fact-tables.ts";

// Every word hs answered to before the registry (cli.ts's switch, NS-295).
const OLD = "profile support capabilities explain run ratchets land lane register note notes handoffs lint atlas tidy punchlist recon stats boundaries boundary sprint sprints streams kanban board doctor tutor guru ideas concepts health measure attention assess state upkeep offboard shadow ci trend pins pin ratchet metric baselines validate gate mcp kernel init verify".split(" ");

test("one registry: every command has a group, a mode, a summary and help lines, and a word routes to one command (NS-295)", () => {
  for (const c of COMMANDS.all) {
    expect(Object.keys(GROUPS)).toContain(c.group);
    expect(Object.keys(MODES)).toContain(c.mode);
    expect(c.summary.length).toBeGreaterThan(10);
    expect(c.usage.length).toBeGreaterThan(0);
    expect(c.usage[0]!.split(/\s/)[0]).toBe(c.name);
    for (const op of c.reads ?? []) expect(OPS as readonly string[]).toContain(op);
  }
  for (const w of OLD) expect(COMMANDS.find(w)).toBeDefined();
  const twice = { name: "x", group: "core", family: "proof", mode: "show", summary: "s", usage: ["x"], run: async () => 0 } as Command;
  expect(() => registry([twice, { ...twice, name: "y", aliases: ["x"] }])).toThrow("command word x is taken by x");
});

test("help is generated from the registry: hs help all lists every listed command by group, and each has a page (NS-295)", async () => {
  const all = helpAll(COMMANDS);
  // One line for each, and every line within a screen's width (NS-1099).
  const listed = COMMANDS.all.filter((x) => !x.hidden).map((c) => c.name);
  const named = all.split("\n").flatMap((l) => /^  (\S+) {2,}\S/.exec(l)?.[1] ?? []);
  expect(named.toSorted()).toEqual(listed.toSorted());
  expect(named).not.toContain("metric");
  expect(all.split("\n").length).toBeLessThan(listed.length + 25);
  expect(Math.max(...all.split("\n").filter((l) => l.startsWith("  ")).map((l) => l.length))).toBeLessThanOrEqual(115);
  const page = manPage(COMMANDS.find("board")!, COMMANDS);
  expect(page).toStartWith("hs kanban — ");
  expect(page).toContain("mode      show: reads only");
  expect(page).toContain("aliases   board");
  const cli = (...args: string[]) => Bun.spawnSync([process.execPath, "apps/haystack/src/cli.ts", ...args], { stdout: "pipe", stderr: "pipe" });
  const r = cli("help", "register");
  expect(r.exitCode).toBe(0);
  expect(r.stdout.toString()).toContain("needs     kernel items, item");
  const bad = cli("lane", "frob");
  expect(bad.exitCode).toBe(2);
  expect(bad.stderr.toString()).toContain('hs lane does not take "frob"\n  it takes: list · add · ids · onto · adopt · prune · remove');
  expect((await Bun.file("apps/haystack/src/cli.ts").text()).split("\n").length).toBeLessThan(300);
});

test("hs help is one screen, and each line of it is a use its command takes (NS-1079)", () => {
  const lines = helpScreen().split("\n");
  expect(lines.length).toBeLessThanOrEqual(32);
  expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(110);
  for (const [want, type] of Object.values(WANTS).flat()) {
    const argv = [...type.matchAll(/'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2]!).slice(1);
    if (!argv.length) continue; // bare hs
    const o = options(argv);
    const c = COMMANDS.find(o.words[0]!)!;
    expect({ want, listed: !!c && !c.hidden && !c.gone }).toEqual({ want, listed: true });
    expect({ want, flag: unknownFlag(c, o), word: unknownWord(c, o.words.slice(1)) }).toEqual({ want, flag: undefined, word: undefined });
  }
});

test("each command says what it is made of: kernel operations, tables of facts and acts by their real names, and what no plumbing gives (NS-295, NS-687)", () => {
  const tables = [...Object.keys(CURRENT), ...FACT_TABLES] as string[];
  const bare: string[] = [];
  for (const c of COMMANDS.all) {
    for (const f of [...(c.asks ?? []), ...(c.facts ?? [])]) expect({ command: c.name, table: tables.includes(f) ? f : `no table ${f}` }).toEqual({ command: c.name, table: f });
    for (const a of c.acts ?? []) expect(ACTS).toContain(a);
    if (!c.reads?.length && !c.asks?.length && !c.facts?.length && !c.acts?.length && !c.beyond?.length) bare.push(c.name);
    // Only a command that shows and does nothing else may leave its acts out.
    if (["write", "run", "land"].includes(c.mode)) expect({ command: c.name, acts: (c.acts ?? []).length > 0 }).toEqual({ command: c.name, acts: true });
  }
  expect(bare).toEqual(["ideas"]); // the built-in ideas: nothing of the repository
  expect(manPage(COMMANDS.find("next")!, COMMANDS)).toContain("needs     kernel summary, items\n  tables    receipt, lane, queue_event, note, question: hs facts TABLE gives the same; this command reads them itself");
  expect(manPage(COMMANDS.find("lane")!, COMMANDS)).toContain("does      make worktrees");
});

test("the registry is the directory: every file under commands/<group>/ is registered, and nothing else is (NS-382)", async () => {
  const files = commandFiles(COMMANDS_DIR);
  expect(files.length).toBeGreaterThan(50);
  // index.gen.ts is what the directory says; if this fails, run `bun scripts/gen-commands.ts`.
  expect(await Bun.file(join(COMMANDS_DIR, "index.gen.ts")).text(), "stale: run `bun run gen:commands`").toBe(await render(files, COMMANDS_DIR));
  for (const f of files) {
    const { command } = await import(join(COMMANDS_DIR, f));
    expect(f).toBe(`${command.group}/${command.name}.ts`);
    const { run, ...says } = command;
    expect(COMMANDS.find(command.name)).toMatchObject(says);
    expect(run).toBeFunction();
  }
  expect(COMMANDS.all.length).toBe(files.length);
});

test("one new file is all a command takes: it is generated into the index, and appears in the registry and in help (NS-382)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-gen-"));
  try {
    for (const g of ["core", "workflow"]) mkdirSync(join(dir, g));
    writeFileSync(join(dir, "core", "hello.ts"), `export const command = { name: "hello", group: "core", family: "proof", mode: "show", summary: "says hello, as a fixture", usage: ["hello [--json]   says hello"], run: async () => 0 };\n`);
    writeFileSync(join(dir, "core", "_shared.ts"), "export const x = 1;\n");
    writeFileSync(join(dir, "core", "hello.test.ts"), "");
    const files = commandFiles(dir);
    expect(files).toEqual(["core/hello.ts"]);
    const gen = await render(files, dir);
    expect(gen).toContain('run: async (call) => (await import("./core/hello.ts")).command.run(call)');
    // What is said of a command is data: code in it would be lost, so it is refused by name.
    writeFileSync(join(dir, "core", "odd.ts"), `export const command = { name: "odd", usage: [() => "odd"], run: async () => 0 };\n`);
    expect(render(["core/odd.ts"], dir)).rejects.toThrow("core/odd.ts: 0 is not plain data");
    writeFileSync(join(dir, "index.gen.ts"), gen.replace(/^import type .*\n/m, ""));
    const { ALL } = await import(join(dir, "index.gen.ts"));
    const both = registry(ordered([...COMMANDS.all, ...ALL]));
    expect(both.find("hello")).toBeDefined();
    expect(helpAll(both)).toMatch(/^  hello +\S/m);
    expect(manPage(both.find("hello")!, both)).toStartWith("hs hello — ");
    expect(await both.find("hello")!.run({} as never)).toBe(0);
    // Unordered commands follow their group's ordered ones, by name.
    const core = both.all.filter((c) => c.group === "core");
    expect(core.at(-1)!.name).toBe("hello");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a flag a command file declares in `booleans` is parsed without a value; an undeclared one takes the next word (NS-407)", () => {
  const c = { name: "x", group: "core", family: "proof", mode: "show", summary: "s", usage: ["x"], booleans: ["keep-oracle"], run: async () => 0 } as Command;
  const flags = booleanFlags(registry([c]));
  expect(options(["x", "--keep-oracle", "word"], flags).flags.has("keep-oracle")).toBe(true);
  expect(options(["x", "--keep-oracle", "word"], flags).words).toEqual(["x", "word"]);
  expect(options(["x", "--keep-oracle", "word"]).values.get("keep-oracle")).toEqual(["word"]);
  expect(options(["x", "--json", "word"]).words).toEqual(["x", "word"]);
  // The real registry: declared flags reach the parser.
  const real = booleanFlags(COMMANDS);
  for (const f of ["keep-oracle", "dry-run", "accept-config", "gate-readiness"]) expect(real.has(f)).toBe(true);
});

// NS-467: a command refuses a flag it does not declare.
const CLI = join(import.meta.dir, "..", "cli.ts");
const hs = (cwd: string, ...args: string[]) => Bun.spawnSync([process.execPath, CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "" } });

test("every flag in every command's usage lines is accepted, and a flag nobody declares is refused with the nearest one named (NS-467)", () => {
  for (const c of COMMANDS.all) {
    const shown = c.usage.flatMap((l) => [...l.matchAll(/--([a-z][a-z0-9-]*)/g)].map((m) => m[1]!));
    const o = options(shown.map((f) => `--${f}`), booleanFlags(COMMANDS));
    expect(unknownFlag(c, o)).toBeUndefined();
    expect(unknownFlag(c, options(["--root", "x", "--json", "--help", "--input", "a=b"], booleanFlags(COMMANDS)))).toBeUndefined();
  }
  const verify = COMMANDS.find("verify")!;
  expect(unknownFlag(verify, options(["--bogus"]))).toBe("hs: verify does not take --bogus");
  expect(unknownFlag(verify, options(["--jsno"]))).toBe("hs: verify does not take --jsno (did you mean --json?)");
  expect(unknownFlag(verify, options(["--purr", "x"]))).toBe("hs: verify does not take --purr (did you mean --pure?)");
});

test("no command reads a flag it does not declare: each command file's literal reads are in its usage, booleans or flags (NS-467)", async () => {
  const read = (src: string) => [...src.matchAll(/(?:flags\.has|values\.get|values\.has|\bone|\bneed|\bnum)\((?:[\w.]+,\s*)?"([a-z][a-z0-9-]*)"/g)].map((m) => m[1]!);
  const kit = await Bun.file(join(COMMANDS_DIR, "kit.ts")).text();
  // The register verbs live in kit.ts; the pin-like and sprint helpers are shared by the commands that import them.
  const registerReads = read(kit.slice(kit.indexOf("export async function register("), kit.indexOf("export async function warnNearby(")));
  const checked: string[] = [];
  const undeclared: string[] = [];
  for (const f of commandFiles(COMMANDS_DIR)) {
    const { command } = await import(join(COMMANDS_DIR, f));
    const src = await Bun.file(join(COMMANDS_DIR, f)).text();
    const reads = new Set(read(src));
    // streams only shows the streams; the rest of sprintRun is sprint's.
    if (command.name !== "streams") for (const h of src.matchAll(/from "\.\/(_[a-z]+)\.ts"/g)) for (const r of read(await Bun.file(join(COMMANDS_DIR, f.split("/")[0]!, `${h[1]}.ts`)).text())) reads.add(r);
    if (command.name === "register") for (const r of registerReads) reads.add(r);
    const known = acceptedFlags(command);
    for (const r of reads) if (!known.has(r)) undeclared.push(`${command.name} reads --${r}`);
    checked.push(command.name);
  }
  // Add what is listed to the command's usage, booleans or flags.
  expect(undeclared).toEqual([]);
  expect(checked.length).toBe(COMMANDS.all.length);
});

test("hs refuses an unknown flag with exit 2 before the command runs; a support task's words pass through (NS-467)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-flags-"));
  try {
    writeFileSync(join(dir, ".haystack"), `[register]\nsources = ["docs/register.md"]\n\n[support.echoer]\ndescription = "echo its words"\ncommand = "echo got:$@"\npermissions = ["repository:read"]\n`);
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "register.md"), "| ID | What |\n| --- | --- |\n");
    const bad = hs(dir, "verify", "--bogus", "--json");
    expect(bad.exitCode).toBe(2);
    expect(bad.stderr.toString()).toContain("hs: verify does not take --bogus");
    expect(bad.stdout.toString()).toBe("");
    const near = hs(dir, "verify", "--pur");
    expect(near.exitCode).toBe(2);
    expect(near.stderr.toString()).toContain("(did you mean --pure?)");
    // A support task takes its words as they come, and flags after --: without it one was dropped, and nothing said so (NS-1167).
    expect(hs(dir, "echoer", "--whatever", "hello").exitCode).toBe(2);
    expect(hs(dir, "echoer", "--", "--whatever", "hello").stdout.toString()).toContain("got:--whatever hello");
    expect(hs(dir, "echoer", "hello").stdout.toString()).toContain("got:hello");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the porcelain is obvious: bare hs is the summary and a line naming the porcelain; hs help all has each of it; frozen commands are hidden and still run (NS-487)", async () => {
  const { cpSync } = await import("node:fs");
  const cli = (cwd: string, ...args: string[]) => Bun.spawnSync([process.execPath, join(process.cwd(), "apps/haystack/src/cli.ts"), ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_RUNNER: "local:scene", NO_COLOR: "1" } });
  const repo = mkdtempSync(join(tmpdir(), "hs-bare-"));
  const bare = mkdtempSync(join(tmpdir(), "hs-nowhere-"));
  try {
    cpSync("examples/orchard", repo, { recursive: true });
    Bun.spawnSync(["git", "init", "-q"], { cwd: repo });
    const r = cli(repo);
    const out = r.stdout.toString();
    expect(r.exitCode).toBe(0);
    expect(out).toContain("work");
    expect(out).not.toMatch(/^  more /m); // where to ask is the last line, and one is enough (NS-1100)
    const last = out.trimEnd().split("\n").pop()!;
    expect(last).toStartWith("  hs help · ");
    const outside = cli(bare);
    expect(outside.exitCode).toBe(0);
    expect(outside.stdout.toString()).toStartWith("hs — the evidence for what your repository claims");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(bare, { recursive: true, force: true });
  }
  const help = cli(process.cwd(), "help", "all").stdout.toString();
  expect(Object.values(EVERYDAY).flat().filter((n) => !COMMANDS.find(n) || !new RegExp(`^  ${n} `, "m").test(help))).toEqual([]);
  // hs help says to type `hs status`, so its page opens too.
  expect(cli(process.cwd(), "help", "status").stdout.toString()).toStartWith("hs stats — ");
  expect(help).toContain("hs help frozen");
  for (const n of ["intake", "publish", "nominations"]) expect(cli(process.cwd(), n).exitCode).toBe(2);
});

// NS-327: the synonyms live in one table, applied once at dispatch; help teaches only the long forms.
describe("synonyms (NS-327)", () => {
  const o = (...words: string[]) => ({ words, flags: new Set<string>(), values: new Map<string, string[]>() });
  const short = (long: string) => Object.entries(SYNONYMS.words).find(([, l]) => l === long)![0];

  for (const long of ["remove", "list", "add"])
    test(`every command whose usage teaches ${long} also takes ${short(long)}`, () => {
      const taught = COMMANDS.all.filter((c) => takesWord(c, long));
      expect(taught.length).toBeGreaterThan(0);
      for (const c of taught) expect(applySynonyms(c, o(c.name, short(long), "X")).words).toEqual([c.name, long, "X"]);
    });

  test("every command that takes --grep also takes --match", () => {
    const taking = COMMANDS.all.filter((c) => acceptedFlags(c).has("grep"));
    expect(taking.map((c) => c.name)).toEqual(expect.arrayContaining(["register", "notes", "decide", "decisions", "pin", "ratchet", "lane", "landing"]));
    for (const c of taking) {
      const got = applySynonyms(c, { words: [c.name], flags: new Set(), values: new Map([["match", ["x"]]]) });
      expect(got.values.get("grep")).toEqual(["x"]);
      expect(got.values.has("match")).toBe(false);
    }
  });

  test("a command that does not teach the long form keeps the word (mission new)", () => {
    const mission = COMMANDS.find("mission")!;
    expect(applySynonyms(mission, o("mission", "new")).words).toEqual(["mission", "new"]);
  });

  test("no help text or example teaches a short form", () => {
    const pages = [helpAll(COMMANDS), ...COMMANDS.all.filter((c) => !c.hidden).map((c) => manPage(c, COMMANDS))];
    for (const text of pages) {
      expect(text).not.toMatch(/--match\b/);
      for (const c of COMMANDS.all.filter((c) => !c.hidden))
        for (const [s, long] of Object.entries(SYNONYMS.words)) if (takesWord(c, long)) expect(text).not.toMatch(new RegExp(`\\bhs ${c.name} ${s}\\b`));
    }
    for (const c of COMMANDS.all) for (const e of c.examples ?? []) expect(e).not.toMatch(/--match\b| (rm|ls)\b/);
  });
});

test("a man page has examples, see also and an undo where one exists; every listed command is whole (NS-326)", () => {
  expect(manFaults(COMMANDS)).toEqual([]);
  const page = manPage(COMMANDS.find("verify")!, COMMANDS);
  expect(page).toContain("examples  hs verify");
  expect(page).toContain("see also  hs gate");
  expect(manPage(COMMANDS.find("lane")!, COMMANDS)).toContain("undo      add ↔ hs lane remove: ");
  expect(manPage(COMMANDS.find("register")!, COMMANDS)).toContain("undo      add ↔ none: ");
  // An example is a real line: it names its own command and every flag it uses is one the command takes.
  for (const c of COMMANDS.all.filter((x) => !x.hidden))
    for (const e of c.examples ?? []) {
      const words = e.match(/"[^"]*"|'[^']*'|\S+/g)!.map((w) => w.replace(/^["']|["']$/g, ""));
      const bad = unknownFlag(c, options(words, booleanFlags(COMMANDS)));
      expect(bad, `${c.name}: ${e}`).toBeUndefined();
    }
});

test("every command that makes something names what undoes it, and nothing undoes what no command makes (NS-662)", () => {
  expect(pairFaults(COMMANDS)).toEqual([]);
  const x = { name: "x", group: "core", family: "proof", mode: "plan", summary: "s", usage: ["x add ID", "x remove ID"], run: async () => 0 } as Command;
  expect(pairFaults(registry([x]))).toEqual(['x add: names no undo (what takes it back, or "none: why")', "x remove: undoes something no command says it makes"]);
  expect(pairFaults(registry([{ ...x, undo: { add: "x remove: takes it out" } }]))).toEqual([]);
  expect(pairFaults(registry([{ ...x, usage: ["x add ID"], undo: { add: "x remove: takes it out" } }]))).toEqual(["x add: its undo, hs x remove, is not a command"]);
  expect(pairFaults(registry([{ ...x, usage: ["x add ID"], undo: { add: "none: it is a log" } }]))).toEqual([]);
  expect(pairFaults(registry([{ ...x, usage: ["x add ID"], undo: { add: "none" } }]))[0]).toContain("does not say");
});

test("help is by family, and a page names the rest of its family (NS-662)", () => {
  const help = helpAll(COMMANDS);
  const at = Object.entries(FAMILIES).map(([f, about]) => help.indexOf(`${f} — ${about}`));
  expect(at.every((n, i) => n > (at[i - 1] ?? 0))).toBe(true);
  const near = manPage(COMMANDS.find("pins")!, COMMANDS).split("\n").find((l) => l.startsWith("  near "))!;
  expect(near).toContain("hs ratchets,");
  expect(near).not.toMatch(/hs (lane|validate)\b/); // another family; already under see also
});

test("lint fails a listed command without a summary, usage, group or examples; hidden ones are exempt (NS-326)", () => {
  const ok = { name: "x", group: "core", family: "proof", mode: "show", summary: "something it does", usage: ["x"], examples: ["x"], see: ["x"], run: async () => 0 } as Command;
  expect(manFaults(registry([ok]))).toEqual([]);
  expect(manFaults(registry([{ ...ok, summary: "" }]))[0]).toContain("no summary");
  expect(manFaults(registry([{ ...ok, usage: [] }]))[0]).toContain("no usage");
  expect(manFaults(registry([{ ...ok, group: "nope" as never }]))[0]).toContain("no group");
  expect(manFaults(registry([{ ...ok, examples: undefined }]))[0]).toContain("needs one to three examples");
  expect(manFaults(registry([{ ...ok, examples: ["y"] }]))[0]).toContain('does not start with "x"');
  expect(manFaults(registry([{ ...ok, see: ["ghost"] }]))[0]).toContain("ghost, which is not a command");
  expect(manFaults(registry([{ ...ok, hidden: true, examples: undefined, summary: "" }]))).toEqual([]);
});

test("docs/haystack/commands.md is the registry, by group, one page per listed command (NS-326)", async () => {
  const doc = (await Bun.file("docs/haystack/commands.md").text()).trimEnd();
  expect(doc).toBe(reference(COMMANDS).trimEnd());
  for (const c of COMMANDS.all.filter((x) => !x.hidden)) expect(doc).toContain(`### hs ${c.name}\n`);
});

test("an unknown command is one line: the nearest command if any, and where the list is, exit 2; the root help has no stale lines (NS-326)", () => {
  const cli = (...args: string[]) => Bun.spawnSync([process.execPath, "apps/haystack/src/cli.ts", ...args], { stdout: "pipe", stderr: "pipe" });
  expect(nearestCommands(COMMANDS, "verfy")).toEqual(["verify"]);
  expect(nearestCommands(COMMANDS, "qqqqqqqq")).toEqual([]);
  for (const args of [["verfy"], ["help", "verfy"]]) {
    const r = cli(...args);
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString().trim().split("\n")).toEqual(['hs: no command' + (args[0] === "verfy" ? " or support task" : "") + ' "verfy" (did you mean hs verify?); hs help all lists every command']);
    expect(r.stdout.toString()).toBe("");
  }
  const far = cli("qqqqqqqq");
  expect(far.stderr.toString().trim()).toBe('hs: no command or support task "qqqqqqqq"; hs help all lists every command');
  expect(START).not.toContain("hs health ");
  expect(START).toContain("hs readiness");
  expect(START).not.toContain("docs/haystack.md");
});

test("NS-744: every idea hs names is explained by hs help WORD, WORD help and WORD --help: a command's page or a topic", () => {
  const named = [...IDEAS.matchAll(/^  ([a-z]+) {2,}\S/gm)].map((m) => m[1]!);
  expect(named).toContain("boundary");
  for (const w of [...named, "defects", "features", "debt", "newcomers", "cold", ...Object.keys(TOPICS)]) expect([w, !!(COMMANDS.find(w) ?? topicOf(w))]).toEqual([w, true]);
  // A topic is never shadowed by a command, or nobody would read it.
  // defects and features are nouns as well (NS-938): the command answers the bare word, and hs help WORD keeps the definition.
  const nouns = ["defects", "features"];
  for (const w of Object.keys(TOPICS).filter((w) => !nouns.includes(w))) expect([w, COMMANDS.find(w)?.gone ? undefined : COMMANDS.find(w)?.name]).toEqual([w, undefined]); // one that is gone hides nothing: its help is the topic
  const hs = (...a: string[]) => {
    const r = Bun.spawnSync([process.execPath, join(COMMANDS_DIR, "../../../../bin/hs"), ...a], { stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  for (const a of [["cold"], ["cold", "help"], ["cold", "--help"], ["help", "cold"]]) expect(hs(...a)).toMatchObject({ code: 0, out: `${TOPICS.cold}\n` });
  expect(hs("cold", "run")).toMatchObject({ code: 2, err: expect.stringContaining("hs help cold explains it") });
  expect(hs("lane", "help").out).toBe(hs("lane", "--help").out);
});

test("NS-759: every term of the ontology and every noun a report heads a line with has a page", async () => {
  const top = join(COMMANDS_DIR, "../../../..");
  const terms = [...(await Bun.file(join(top, "docs/ontology.md")).text()).matchAll(/^\| \*\*([a-z ]+)\*\*/gm)].map((m) => m[1]!.replace("support task", "task"));
  expect(terms).toContain("ratchet");
  // Roles and people are explained where the ontology names them, and no command prints them as something to look up.
  const inPlace = new Set(["agent", "person", "observation", "candidate", "commitment", "intrinsic"]);
  const nouns = ["item", "trunk", "receipt", "initiative", "stream", "epic", "claim", "proof", "batch", "baseline", "census", "slot"];
  for (const w of [...terms.filter((x) => !inPlace.has(x)), ...nouns]) expect([w, !!(COMMANDS.find(w) ?? topicOf(w))]).toEqual([w, true]);
});

test("NS-301: a task's authority is called declared wherever hs states it, since nothing confines its command", async () => {
  const top = join(COMMANDS_DIR, "../../../..");
  const hs = (...a: string[]) => Bun.spawnSync([join(top, "bin/hs"), ...a], { cwd: top }).stdout.toString();
  expect(hs("explain", "repo:test")).toContain("enforced:    who may start it (the grant)");
  expect(hs("explain", "verify")).not.toContain("enforced:"); // an intrinsic runs no command of the repository's
  expect(await Bun.file(join(top, "apps/haystack/src/mcp.ts")).text()).toContain("declared, not enforced");
});

test("NS-746: every hs command named in hs's own text and docs exists: a command, an idea, or a task of this repository", async () => {
  const top = join(COMMANDS_DIR, "../../../..");
  // The words that follow "hs" as its verb in a sentence, not as a command. A name added here is a decision.
  const prose = new Set("and cannot catches counterpart did does failed fails has holds is it itself keeps never on passed proposes reads reuses runs servers sorts stricter tried was watches writes".split(" "));
  // Aliases and extensions that the docs make up to explain [alias] and extensions.
  const example = new Set(["morning", "open", "colours", "acme", "ruby"]);
  // A dropped name is not one to type, though an idea may have its word (NS-1016).
  const known = (w: string) => (COMMANDS.find(w)?.gone === undefined && !!COMMANDS.find(w)) || !!topicOf(w) || prose.has(w) || ["help", "version", "status", "test"].includes(w) || example.has(w);
  const ghosts: string[] = [];
  let read = 0;
  const look = async (glob: string, named: RegExp) => {
    for (const f of [...new Bun.Glob(glob).scanSync(top)].filter((f) => !f.includes(".test.") && !/\/\d{4}-|^docs\/register/.test(f)).sort()) {
      const text = await Bun.file(join(top, f)).text();
      if (/^_Status: history\./m.test(text)) continue; // it says what was
      read++;
      text.split("\n").forEach((l, i) => { for (const m of l.matchAll(named)) if (!known(m[1]!)) ghosts.push(`${f}:${i + 1} hs ${m[1]}`); });
    }
  };
  await look("apps/haystack/src/**/*.ts", /(?:[(:`"'·]|next +)\s*\\?`?hs ([a-z][a-z-]+)/g);
  for (const g of ["README.md", "CLAUDE.md", "docs/*.md", "docs/haystack/**/*.md"]) await look(g, /(?:[`"]|^\s*(?:\$ )?|&& |bin\/)(?:hs|haystack) ([a-z][a-z-]+)/g);
  expect(read).toBeGreaterThan(200); // a pattern that finds no file would hold for ever
  expect(ghosts).toEqual([]);
});

test("hs explain answers for any word hs prints: a state, a term, a command, a capability of the feature map; a word that is none is refused with where to look (NS-863)", () => {
  const explain = (...a: string[]) => {
    const r = hs(join(COMMANDS_DIR, "../../../.."), "explain", ...a);
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  for (const [word, kind, says] of [
    ["urgent", "state", "a P0 or P1 defect is open in it"],
    ["broken", "state", "hs readiness urgent, hs readiness failing"],
    ["pin", "term", "a claim bound to the test that proves it"],
    ["epic", "term", "a large piece of work"],
    ["kanban", "command", "hs help kanban"],
    ["cli", "capability", "one thing the product can do"],
  ] as const) {
    const said = explain(word);
    expect([word, said.code, said.out.startsWith(`${word} — `), said.out.includes(says)]).toEqual([word, 0, true, true]);
    expect(JSON.parse(explain(word, "--json").out)).toMatchObject({ schema: 1, name: word, kind });
  }
  // What runs is a task, and a word beside: capability is a line of the feature map and nothing else.
  expect(explain("gate").out).toMatch(/ {2}resolved: [\s\S]* {2}as a word: +a named policy/);
  expect(explain("urgnt")).toMatchObject({ code: 1, out: "", err: expect.stringContaining('knows no "urgnt" (did you mean urgent?)') });
});
