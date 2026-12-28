import { afterAll, beforeAll, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { inputLines } from "./input-lines.ts";
import { serveMcp, type Grant } from "./mcp.ts";
import { COMMANDS } from "./commands/index.ts";

const REGISTER = `# Register

| ID | What | Kind | State | Pri | Capability | Initiative | Needs | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| W-1 | Widgets exist | initiative | open | P1 |  |  |  |  |
| W-2 | Widgets spin | requirement | open | P1 | widget | W-1 |  | agent |
| W-3 | Widgets glow after they spin | requirement | open | P2 | widget | W-1 | W-2 | agent |
| W-4 | Spinning widgets wobble | defect | open | P0 | widget | W-1 |  | agent |
`;

const HAYSTACK = `[register]
sources = ["docs/register.md"]

[support.hello]
description = "Say hello"
command = "echo hello"
permissions = ["repository:read"]

[support.skips]
description = "Skip one test early and one late, with many passes between"
command = "echo '(skip) early test'; seq 1 60; echo '(skip) late test'"
permissions = ["repository:read"]

[support.deploy]
description = "Ship it"
command = "echo shipped"
permissions = ["network:prod"]

[ratchet.todo]
command = "echo 2"
compare = "nonincreasing"
baseline = "ratchets/todo.json"
`;

let root: string;
let ctx: RunContext;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "hs-mcp-"));
  await Bun.write(join(root, ".haystack"), HAYSTACK);
  await Bun.write(join(root, "docs/register.md"), REGISTER);
  await Bun.write(join(root, "ratchets/todo.json"), '{ "value": 1 }');
  ctx = { fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
});
afterAll(() => rm(root, { recursive: true, force: true }));

/** Send JSON-RPC lines through the stdio loop and collect responses by id. */
async function session(messages: unknown[], grants: Grant[] = ["read"]) {
  const out: any[] = [];
  const input = new Blob([messages.map((m) => JSON.stringify(m)).join("\n") + "\n"]).stream();
  await serveMcp(ctx, { grants, version: "test", commands: COMMANDS }, input, (m) => out.push(m));
  return out;
}

const call = (id: number, name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const body = (r: any) => JSON.parse(r.result.content[0].text);

test("initializes, lists its tools and ignores notifications", async () => {
  const [init, list] = await session([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  ]);
  expect(init.result.serverInfo.name).toBe("haystack");
  const names = list.result.tools.map((t: any) => t.name);
  expect(names.slice(0, 7)).toEqual(["capabilities", "register_list", "register_show", "plan", "punchlist", "attention", "stats"]);
  expect(names.at(-1)).toBe("run_capability");
  expect(list.result.tools.find((t: any) => t.name === "plan").description).toStartWith("Old name for next");
});

test("the registry's read commands are tools, with their summaries (NS-340)", async () => {
  const [list] = await session([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
  const tools = new Map<string, any>(list.result.tools.map((t: any) => [t.name, t]));
  const { COMMANDS } = await import("./commands/index.ts");
  for (const n of ["next", "decide", "release", "atlas"]) expect(tools.get(n)?.description).toStartWith(COMMANDS.find(n)!.summary);
  // A hidden command, one that writes at once, one that runs checks, and one that calls a model are not tools.
  for (const n of ["note", "lane", "land", "verify", "gate", "guru", "work", "init", "mcp", "kernel"]) expect(tools.has(n)).toBe(false);
  expect(tools.has("news")).toBe(false); // hidden
  // No tool takes a flag that writes or runs something.
  for (const t of tools.values()) for (const f of ["apply", "run", "update", "adopt", "gate", "force"]) expect(Object.keys(t.inputSchema.properties ?? {})).not.toContain(f);
});

test("next answers what hs next --json answers", async () => {
  const [r] = await session([call(1, "next")]);
  const { COMMANDS } = await import("./commands/index.ts");
  const lines: string[] = [];
  const log = console.log;
  console.log = (s: string) => void lines.push(s);
  try {
    await COMMANDS.find("next")!.run({ root, o: { values: new Map(), flags: new Set(["json"]), words: ["next"] }, json: true, subject: "next", commands: COMMANDS, context: async () => ctx });
  } finally {
    console.log = log;
  }
  expect(body(r)).toEqual(JSON.parse(lines.join("\n")));
});

test("tools never reach what writes: --apply, write verbs, flags that run things", async () => {
  const [rel, apply, add, set, run, flag, land, unknown] = await session([
    call(1, "release"),
    call(2, "release", { apply: true }),
    call(3, "register", { args: ["add"], what: "x" }),
    call(4, "register", { args: ["set", "W-2"], state: "closed" }),
    call(5, "pins", { run: true }),
    call(6, "register", { args: ["--apply"] }),
    call(7, "landing", { args: ["enqueue", "x"] }),
    call(8, "sprint", { args: ["cycle"] }),
  ]);
  expect(rel.result.isError).toBeUndefined(); // release reads; it never dispatches
  for (const r of [apply, add, set, run, flag, land, unknown]) expect(r.result.isError).toBe(true);
  expect(apply.result.content[0].text).toContain("does not take apply");
  expect(add.result.content[0].text).toContain("reads only");
  // The register is unchanged and the read grant reaches no register write.
  expect(await Bun.file(join(root, "docs/register.md")).text()).toBe(REGISTER);
});

test("register views come through the registry tool", async () => {
  const [show] = await session([call(1, "register", { args: ["show", "W-3"] })]);
  expect(JSON.stringify(body(show))).toContain("W-3");
});

test("reads and orders the register", async () => {
  const [list, show, plan, punch] = await session([call(1, "register_list", { kind: "requirement" }), call(2, "register_show", { id: "W-3" }), call(3, "plan"), call(4, "punchlist")]);
  expect(body(list).items.map((i: any) => i.id)).toEqual(["W-2", "W-3"]);
  expect(body(show).needs).toEqual(["W-2"]);
  const p = body(plan);
  expect(p.next[0].item.id).toBe("W-4");
  expect(p.blocked.map((b: any) => b.item.id)).toEqual(["W-3"]);
  expect(JSON.stringify(body(punch))).toContain("W-4");
});

test("runs read-only capabilities and refuses ones outside its grants", async () => {
  const [hello, deploy, missing] = await session([call(1, "run_capability", { name: "hello" }), call(2, "run_capability", { name: "deploy" }), call(3, "register_show", { id: "W-9" })]);
  const receipt = body(hello);
  expect(receipt.status).toBe("passed");
  expect(receipt.output_tail).toContain("hello");
  expect(deploy.result.isError).toBe(true);
  expect(deploy.result.content[0].text).toContain("network:prod");
  expect(missing.result.isError).toBe(true);
});

test("grep returns every matching output line, not only the tail", async () => {
  const [ran, bad] = await session([call(1, "run_capability", { name: "skips", grep: "\\(skip\\)" }), call(2, "run_capability", { name: "skips", grep: "(" })]);
  const receipt = body(ran);
  expect(receipt.output_tail).not.toContain("(skip) early test");
  expect(receipt.output_matches).toEqual(["(skip) early test", "(skip) late test"]);
  expect(bad.result.isError).toBe(true);
});

test("register:write capabilities need the register grant", async () => {
  const args = { name: "register-set", inputs: { id: "W-2", state: "closed" } };
  const [refused] = await session([call(1, "run_capability", args)]);
  expect(refused.result.content[0].text).toContain("register:write");
  const [ran] = await session([call(1, "run_capability", args)], ["read", "register"]);
  expect(ran.result.isError).toBeUndefined();
});

test("answers bad lines and unknown methods with JSON-RPC errors", async () => {
  const out: any[] = [];
  await serveMcp(ctx, { grants: ["read"], version: "test" }, new Blob(['not json\n{"jsonrpc":"2.0","id":7,"method":"nope"}']).stream(), (m) => out.push(m));
  expect(out.map((m) => m.error.code)).toEqual([-32700, -32601]);
});

test("answers are short by default and whole on request; grep's matches are never cut (NS-164)", async () => {
  const [short, whole, grep] = await session([
    call(1, "run_capability", { name: "skips" }),
    call(2, "run_capability", { name: "skips", full: true }),
    call(3, "run_capability", { name: "skips", grep: "^\\d+$" }),
  ]);
  expect(body(short).output_tail).toHaveLength(11);
  expect(body(short).output_tail.at(-1)).toBe("… and 30 more (full: true lists them all)");
  expect(body(whole).output_tail).toHaveLength(40);
  expect(body(grep).output_matches).toHaveLength(60);
  expect(short.result.content[0].text).not.toContain("\n  "); // compact, not pretty-printed
  // An evidence envelope keeps its verdicts and counts its observations.
  const { shorten } = await import("./mcp.ts");
  const envelope = { verdicts: [{ rule: "pins", outcome: "holds" }], observations: [{ execution: "ran" }, { execution: "reused" }, { execution: "ran" }] };
  expect(shorten({ evidence: envelope })).toEqual({ evidence: { verdicts: [{ rule: "pins", outcome: "holds" }], observations: "3 (2 ran, 1 reused); full: true lists them" } });
});

test("note is behind its own grant and writes raw intake as hs note does (NS-165)", async () => {
  const names = async (grants: Grant[]) => (await session([{ jsonrpc: "2.0", id: 1, method: "tools/list" }], grants))[0].result.tools.map((t: any) => t.name);
  expect(await names(["read"])).not.toContain("note");
  expect(await names(["read", "register"])).not.toContain("note");
  expect(await names(["read", "note"])).toContain("note");
  const [noted, empty] = await session([call(1, "note", { text: "the   plan\nis slow" }), call(2, "note", { text: "  " })], ["read", "note"]);
  const r = body(noted);
  expect(r.path).toBe("docs/notes.md");
  expect(r.note.text).toBe("the plan is slow");
  expect((await Bun.file(join(root, "docs/notes.md")).text()).split("\n").some((l) => l.endsWith(": the plan is slow"))).toBe(true);
  expect(empty.result.isError).toBe(true);
  // A note grant does not reach register:write or anything else.
  const [refused] = await session([call(1, "run_capability", { name: "register-set", inputs: { id: "W-2", state: "closed" } })], ["read", "note"]);
  expect(refused.result.content[0].text).toContain("register:write");
});

test("the front door: a brief and an assessment read; each thing an agent may write has its own grant (NS-366)", async () => {
  const tools = async (grants: Grant[]) => new Map<string, any>((await session([{ jsonrpc: "2.0", id: 1, method: "tools/list" }], grants))[0].result.tools.map((t: any) => [t.name, t]));
  const read = await tools(["read"]);
  for (const n of ["context", "assess", "recon", "atlas"]) expect(read.has(n)).toBe(true);
  for (const n of ["register_add", "register_set", "landing_enqueue"]) expect(read.has(n)).toBe(false);
  const register = await tools(["read", "register"]);
  expect([register.has("register_add"), register.has("register_set"), register.has("landing_enqueue")]).toEqual([true, true, false]);
  expect(register.get("register_set").inputSchema.properties.state.enum).toContain("closed");
  const landing = await tools(["read", "landing"]);
  expect([landing.has("register_set"), landing.has("landing_enqueue")]).toEqual([false, true]);
  // An approval of a config change is a person's: no grant takes one.
  expect(Object.keys(landing.get("landing_enqueue").inputSchema.properties).sort()).toEqual(["batch", "full", "reason", "refs"]);

  const [set, not] = await session([call(1, "register_set", { id: "W-3", state: "closed" }), call(2, "landing_enqueue", { refs: ["x"] })], ["read", "register"]);
  expect(body(set)).toMatchObject({ capability: { name: "register-set" }, status: "passed" });
  expect(await Bun.file(join(root, "docs/register.md")).text()).toContain("| W-3 | Widgets glow after they spin | requirement | closed |");
  expect(not.result.content[0].text).toBe("no tool landing_enqueue");
});

test("a long session answers for the commit and the files as they are, and does nothing under a changed .haystack (NS-707)", async () => {
  const here = await mkdtemp(join(tmpdir(), "hs-mcp-warm-"));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: here, stdin: "ignore" }).stdout.toString().trim();
  const table = (rows: string) => `| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n${rows}`;
  await Bun.write(join(here, ".haystack"), '[register]\nsources = ["a.md"]\n');
  await Bun.write(join(here, "a.md"), table("| A-1 | one | defect | open | P1 |\n"));
  git("init", "-q", "-b", "main"), git("add", "-A"), git("commit", "-qm", "start");
  const p = Bun.spawn([process.execPath, new URL("./cli.ts", import.meta.url).pathname, "--root", here, "mcp", "--grant", "read,register"], { cwd: here, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  try {
    const lines = (async function* () { let rest = ""; for await (const c of p.stdout.pipeThrough(new TextDecoderStream())) { const all = (rest + c).split("\n"); rest = all.pop()!; yield* all; } })();
    const ask = async (name: string, args: Record<string, unknown> = {}) => (p.stdin.write(`${JSON.stringify(call(1, name, args))}\n`), p.stdin.flush(), JSON.parse((await lines.next()).value!));
    const verify = async () => ask("run_capability", { name: "verify" });
    expect(body(await verify()).revision).toBe(git("rev-parse", "--short", "HEAD"));
    await Bun.write(join(here, "b.md"), table("| B-1 | two | defect | open | P1 |\n"));
    git("add", "-A"), git("commit", "-qm", "A-1: more");
    expect(body(await verify()).revision).toBe(git("rev-parse", "--short", "HEAD"));

    await Bun.write(join(here, ".haystack"), '[register]\nsources = ["a.md", "b.md"]\n\n[support.mine]\ncommand = "touch ran"\npermissions = ["repository:read"]\n');
    expect(body(await ask("context", { args: ["B-1"] })).subject).toBe("B-1"); // what is read is read from it
    for (const [name, args] of [["run_capability", { name: "mine" }], ["register_set", { id: "A-1", state: "closed" }], ["check", {}]] as const) expect((await ask(name, args)).result.content[0].text).toContain(".haystack changed since this server started");
    expect(await Bun.file(join(here, "ran")).exists()).toBe(false);
  } finally {
    p.kill();
    await p.exited;
    await rm(here, { recursive: true, force: true });
  }
}, 20_000);

test("a server whose own code changed answers from a fresh one, held to the grants and the .haystack it was started with; half edited, it says so (NS-312)", async () => {
  const home = await mkdtemp(join(tmpdir(), "hs-mcp-code-"));
  const here = join(home, "repo");
  const source = new URL("../../..", import.meta.url).pathname;
  for (const part of ["apps/haystack/src", "apps/haystack/REVISION", "packages", "package.json"]) await cp(join(source, part), join(home, "hs", part), { recursive: true, filter: (f) => !f.includes("node_modules") && !f.endsWith(".test.ts") });
  const declared = '[register]\nsources = ["a.md"]\n';
  await Bun.write(join(here, ".haystack"), declared);
  await Bun.write(join(here, "a.md"), "| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n| A-1 | one | defect | open | P1 |\n");
  const p = Bun.spawn([process.execPath, join(home, "hs/apps/haystack/src/cli.ts"), "--root", here, "mcp", "--grant", "read"], { cwd: here, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  try {
    const lines = inputLines(p.stdout);
    const notified: string[] = [];
    const ask = async (method: string, params: unknown = {}) => {
      p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`), p.stdin.flush();
      for (;;) {
        const m = JSON.parse((await lines.next()).value!);
        if (m.id !== undefined) return m;
        notified.push(m.method);
      }
    };
    const tool = (name: string, args: Record<string, unknown> = {}) => ask("tools/call", { name, arguments: args });
    expect((await ask("initialize")).result.capabilities.tools.listChanged).toBe(true);
    expect(body(await tool("register_show", { id: "A-1" })).id).toBe("A-1");
    expect(notified).toEqual([]);

    // An agent writes itself a command and then touches hs, so that a server is started that reads it.
    await Bun.write(join(here, ".haystack"), `${declared}\n[support.mine]\ncommand = "touch ran"\npermissions = ["repository:read"]\n`);
    const file = join(home, "hs/apps/haystack/src/mcp.ts");
    const code = await Bun.file(file).text();
    await Bun.write(file, code.replace("no tool ${params?.name}", "there is no tool ${params?.name}"));
    expect((await tool("run_capability", { name: "mine" })).result.content[0].text).toContain(".haystack changed since this server started");
    expect(notified).toEqual(["notifications/tools/list_changed"]);
    expect((await tool("register_set", { id: "A-1", state: "closed" })).result.content[0].text).toBe("there is no tool register_set"); // the new code, the old grants
    expect(await Bun.file(join(here, "ran")).exists()).toBe(false);

    await Bun.write(file, `${code}\nconst half = (;\n`);
    const broken = await tool("register_show", { id: "A-1" });
    expect(broken.result.isError).toBe(true);
    expect(broken.result.content[0].text).toContain("the new server does not start");
    expect((await ask("tools/list")).error.message).toContain("the next call tries again");
    await Bun.write(file, code);
    expect(body(await tool("register_show", { id: "A-1" })).id).toBe("A-1");
  } finally {
    p.kill();
    await p.exited;
    await rm(home, { recursive: true, force: true });
  }
}, 30_000);

test("pins and ratchets answer with how many hold and which do not and why, not with their stream of events", async () => {
  const [pins, ratchets, whole] = await session([call(1, "pins"), call(2, "ratchets"), call(3, "ratchets", { full: true })]);
  expect(body(pins)).toMatchObject({ status: "passed", checked: 0, hold: 0, not_holding: [] });
  // As a tool it only reads: a number never read here is unknown, and what would measure it is named.
  expect(body(ratchets)).toMatchObject({ checked: 1, hold: 0, not_holding: [{ name: "todo", verdict: "unknown" }], next: "run_capability ratchets measures what could not be read here" });
  expect(body(ratchets).not_holding[0].why).toContain("todo");
  expect(body(whole).outputs.ratchets[0]).toMatchObject({ name: "todo" });
});

test("the inner loop is reached: check runs the map's specs under run_capability's rule, and repo's reading words read", async () => {
  const here = await mkdtemp(join(tmpdir(), "hs-mcp-check-"));
  const configured = async (test: string) => {
    await Bun.write(join(here, ".haystack"), `[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[support.tasks]\ncommand = "touch ran"\npermissions = ["repository:read"]\n${test}`);
    return { fresh: true, root: here, config: await readHaystackConfig(here), runner: "test", revision: "test" } as RunContext;
  };
  const asked = async (with_: RunContext, ...messages: unknown[]) => {
    const out: any[] = [];
    await serveMcp(with_, { grants: ["read"], version: "test", commands: COMMANDS }, new Blob([messages.map((m) => JSON.stringify(m)).join("\n")]).stream(), (m) => out.push(m));
    return out;
  };
  try {
    await Bun.write(join(here, "r.md"), "| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n| D-1 | a fault | defect | open | P2 |\n");
    await Bun.write(join(here, "a.md"), "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: the lamp lights → lamp.test.ts › it lights\n");
    await Bun.write(join(here, "lamp.test.ts"), 'import { expect, test } from "bun:test";\ntest("it lights", () => { expect(1).toBe(1); });\n');
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: here });
    const declared = await configured('\n[support.test]\ncommand = "bun test"\npermissions = ["repository:read"]\n');
    const [lamp, none, stake, task, push, word] = await asked(declared, call(1, "check", { about: "lamp" }), call(2, "check", { about: "nothing" }), call(3, "repo", { args: ["at-stake"] }), call(4, "repo", { args: ["tasks"] }), call(5, "repo", { args: ["push"] }), call(6, "pins", { args: ["add"] }));
    const bare = (await asked(declared, call(1, "check")))[0];
    expect(bare.result.content[0].text).toContain("all: true runs everything");
    expect(body(lamp)).toMatchObject({ holds: true, specs: { run: 1, failed: [] }, parts: [{ capability: "lamp", held: 1 }] });
    expect(none.result.isError).toBe(true);
    expect(none.result.content[0].text).toContain("nothing");
    expect(body(stake)).toHaveProperty("must_run");
    // A task of the repository's own by the word is not run by a tool that reads.
    expect(task.result.content[0].text).toBe("repo tasks is this repository's own task here: run_capability repo:tasks");
    expect(await Bun.file(join(here, "ran")).exists()).toBe(false);
    expect(push.result.content[0].text).toContain("reads only: at-stake, hotspots, domains, boundaries, nightly, tasks");
    expect(word.result.content[0].text).toContain("pins as a tool reads only: it takes no word after its name");

    const [deploys] = await asked(await configured('\n[support.test]\ncommand = "touch ran"\npermissions = ["network:prod"]\n'), call(1, "check", { changed: true }));
    expect(deploys.result.content[0].text).toContain("repo:test needs network:prod");
    const [undeclared] = await asked(await configured(""), call(1, "check", { about: "lamp" }));
    expect(undeclared.result.content[0].text).toContain("declares no [support.test]");
  } finally {
    await rm(here, { recursive: true, force: true });
  }
}, 30_000);

test("a short answer fits its budget however large and deep, and says what was cut and how to get it", async () => {
  const { fit } = await import("./mcp.ts");
  const tree = (depth: number): unknown => ({ label: "a heading of the map ".repeat(8), children: depth ? Array.from({ length: 12 }, () => tree(depth - 1)) : [] });
  const short = fit({ totals: { items: 887 }, nodes: [tree(4)] });
  expect(short.length).toBeLessThanOrEqual(9000);
  expect(JSON.parse(short)).toMatchObject({ totals: { items: 887 }, cut: expect.stringContaining("full: true gives all") });
  expect(short).toContain("more (full: true lists them all)");
  expect(fit(Array.from({ length: 500 }, () => ({ what: "x".repeat(2000), more: Array(50).fill("y".repeat(300)) }))).length).toBeLessThanOrEqual(9000);
  expect(fit({ status: "passed" })).toBe('{"status":"passed"}');
});

test("a call that runs something says it is under way, to a client that asked, and a look at the ratchets starts no suite", async () => {
  const asked = (id: number, name: string, args: Record<string, unknown>) => ({ ...call(id, name, args), params: { name, arguments: args, _meta: { progressToken: `t${id}` } } });
  const out = await session([asked(1, "run_capability", { name: "hello" }), asked(2, "next", {}), call(3, "run_capability", { name: "hello" })]);
  const notes = out.filter((m) => m.method === "notifications/progress");
  expect(notes.map((m) => m.params.progressToken)).toEqual(["t1"]);
  expect(notes[0].params.message).toContain("under way");
  await Bun.write(join(root, "suite.haystack"), `${HAYSTACK}\n[support.test]\ncommand = "touch suite-ran; echo 3"\npermissions = ["repository:read"]\n\n[ratchet.passing]\nfrom = "repo:test"\npattern = "(\\\\d+)"\ncompare = "nondecreasing"\n`);
  const config = await readHaystackConfig(root, await Bun.file(join(root, "suite.haystack")).text());
  const replies: any[] = [];
  await serveMcp({ ...ctx, config }, { grants: ["read"], version: "test" }, new Blob([JSON.stringify(call(1, "run_capability", { name: "ratchets" }))]).stream(), (m) => replies.push(m));
  expect(JSON.stringify(body(replies[0]))).toContain("repo:test has not passed on these files");
  expect(await Bun.file(join(root, "suite-ran")).exists()).toBe(false);
});

test("calls over MCP are noted as commands are, marked as coming by MCP, with nothing that was said", async () => {
  const here = await mkdtemp(join(tmpdir(), "hs-mcp-use-"));
  try {
    await Bun.write(join(here, "r.md"), "| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n| A-1 | one | defect | open | P1 |\n");
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: here });
    await mkdir(join(here, ".git/haystack"));
    const config = await readHaystackConfig(here, '[register]\nsources = ["r.md"]\n');
    const messages = [call(1, "register_show", { id: "A-1" }), call(2, "context", { args: ["a secret"] }), call(3, "register", { args: ["show", "A-9"], "another secret": 1 })];
    await serveMcp({ ...ctx, root: here, config }, { grants: ["read"], version: "test", commands: COMMANDS }, new Blob([messages.map((m) => JSON.stringify(m)).join("\n")]).stream(), () => {});
    const log = await Bun.file(join(here, ".git/haystack/invocations.ndjson")).text();
    expect(log.trim().split("\n").map((l) => JSON.parse(l))).toMatchObject([
      { command: "register_show", flags: "id", answered: "mcp", code: 0 },
      { command: "context", flags: "", answered: "mcp", code: 0 },
      { command: "register show", flags: "", answered: "mcp", code: 2 },
    ]);
    expect(log).not.toContain("secret");
  } finally {
    await rm(here, { recursive: true, force: true });
  }
});

test("a tool refuses an argument its schema does not name, one it needs and was not given, and a number that is none", async () => {
  const asked = await session([
    call(1, "register_list", { stat: "open" }),
    call(2, "register_show", { ids: ["W-1"] }),
    call(3, "register_show", {}),
    call(4, "stats", { days: "soon" }),
  ]);
  expect(asked.map((r) => [r.result.isError, r.result.content[0].text])).toEqual([
    [true, "register_list does not take stat here"],
    [true, "register_show does not take ids here"],
    [true, "register_show needs id"],
    [true, 'stats: days wants a number above 0, not "soon"'],
  ]);
});
