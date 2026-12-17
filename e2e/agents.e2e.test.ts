// The agent loop and the MCP surface, end to end, with a fake agent profile
// (a Bun one-liner) so no model or network is involved.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cleanEnv, fixture, startServe, type Fixture } from "./harness.ts";

const REPO = new URL("..", import.meta.url).pathname;
const NEEDLE = join(REPO, "apps/needle/src/cli.ts");
const FROM_HS = join(REPO, "apps/needle/src/from-hs/cli.ts");

// Reads the brief on stdin, writes NOTES.md, prints a summary line.
const FAKE_AGENT = `const brief = await Bun.stdin.text(); const goal = brief.split("\\n").find((l) => l.startsWith("Goal: ")); await Bun.write("NOTES.md", goal + "\\n"); console.log("wrote NOTES.md");`;

test("the claude profile runs in Claude Code's OS sandbox, resumed or not (NS-129)", async () => {
  const config = Bun.TOML.parse(await Bun.file(join(REPO, ".haystack")).text()) as { agent: { claude: { command: string[]; resume: string[] } } };
  for (const argv of [config.agent.claude.command, config.agent.claude.resume]) {
    const at = argv.indexOf("--settings");
    expect(at).toBeGreaterThan(0);
    const { sandbox } = JSON.parse(argv[at + 1]!);
    expect(sandbox).toMatchObject({ enabled: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: false });
  }
});

// Apple diff cannot read stdin in Claude Code's sandbox ("diff: -: Operation not
// permitted"), so a `… | diff -` check fails in every agent's lane (NS-143).
test("repository checks never pipe into diff, so they hold inside an agent's sandbox (NS-143)", async () => {
  for (const file of [".haystack", "examples/widget-repo/.haystack"]) {
    const config = Bun.TOML.parse(await Bun.file(join(REPO, file)).text()) as Record<string, Record<string, { command?: string }>>;
    for (const kind of ["pin", "ratchet", "measure"])
      for (const [name, entry] of Object.entries(config[kind] ?? {}))
        expect(`${file} ${kind}.${name}: ${entry.command}`).not.toMatch(/\bdiff\s+(-|\/dev\/(stdin|fd\/0))(\s|$)/);
  }
});

describe("agent jobs", () => {
  let f: Fixture;
  let serve: Awaited<ReturnType<typeof startServe>>;

  beforeAll(async () => {
    f = fixture();
    const haystack = await f.read(".haystack");
    await f.write(".haystack", `${haystack}\n[agent.fake]\ncommand = ["${process.execPath}", "-e", ${JSON.stringify(FAKE_AGENT)}]\nformat = "text"\ngates = ["verify", "repo:test"]\n`);
    f.git("add", "-A");
    f.git("commit", "-qm", "fake agent");
    serve = await startServe(f);
  });
  afterAll(() => {
    serve.proc.kill();
    f.cleanup();
  });

  test("dispatch queues; an unknown profile is refused", async () => {
    const bad = await f.needle("dispatch", "--agent", "nope", "do things");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('no agent profile "nope"');
    const r = await f.needle("dispatch", "--agent", "fake", "--json", "write the notes");
    expect(r.json()).toMatchObject({ id: 1, kind: "agent", status: "queued", pilot: "fake" });
    expect((await f.needle("--json")).json().in_flight[0]).toMatchObject({ id: 1, doing: "waiting for a listening runner" });
  });

  test("a listening actor runs it in a copy, gates it, and returns a patch; the repository is untouched", async () => {
    const listen = Bun.spawn([process.execPath, FROM_HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], {
      env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox },
      stderr: "pipe",
    });
    expect(await listen.exited).toBe(0);
    const { job, trace } = (await f.needle("job", "1", "--json")).json();
    expect(job.status).toBe("done");
    expect(trace.map((t: { kind: string }) => t.kind)).toEqual(["dispatch", "claim", "receipt"]);
    expect(await Bun.file(join(f.root, "NOTES.md")).exists()).toBe(false);

    const patch = (await f.needle("patch", "1", "--json")).json();
    expect(patch.files).toBe(1);
    expect(patch.gates).toEqual([
      expect.objectContaining({ name: "verify", status: "passed" }),
      expect.objectContaining({ name: "repo:test", status: "passed" }),
    ]);
    expect(patch.patch).toContain("+Goal: write the notes");
  });

  test("a person applies the patch", async () => {
    const r = await f.needle("apply", "1");
    expect(r.code).toBe(0);
    expect(await f.read("NOTES.md")).toBe("Goal: write the notes\n");
    expect((await f.needle("apply", "1")).stderr).toContain("does not apply cleanly");
  });

  test("a queued job can be cancelled before any runner claims it", async () => {
    await f.needle("dispatch", "--agent", "fake", "never mind");
    expect((await f.needle("cancel", "2")).code).toBe(0);
    const listen = Bun.spawn([process.execPath, FROM_HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe", env: { ...cleanEnv(), POSTBOX_HOME: f.postbox } });
    await listen.exited;
    expect((await f.needle("job", "2", "--json")).json().job.status).toBe("cancelled");
  });

  test("the server refuses runners without the token and browsers from elsewhere", async () => {
    const claim = await fetch(`${serve.url}/api/runner/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(claim.status).toBe(401);
    const csrf = await fetch(`${serve.url}/api/jobs`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://elsewhere.example" },
      body: JSON.stringify({ goal: "x", kind: "agent", agent: "fake" }),
    });
    expect(csrf.status).toBe(403);
    const plain = await fetch(`${serve.url}/api/jobs`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ goal: "x" }) });
    expect(plain.status).toBe(415);
  });
});

describe("needle mcp", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  async function session(grant: string | null, calls: { name: string; arguments?: Record<string, unknown> }[]) {
    const proc = Bun.spawn([process.execPath, NEEDLE, "--root", f.root, "mcp", ...(grant ? ["--grant", grant] : []), "--as", "agent:e2e"], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
      env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e" },
    });
    const send = (m: unknown) => proc.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    calls.forEach((c, i) => send({ jsonrpc: "2.0", id: i + 2, method: "tools/call", params: c }));
    proc.stdin.end();
    const lines = (await new Response(proc.stdout).text()).trim().split("\n").map((l) => JSON.parse(l));
    const byId = new Map(lines.map((m) => [m.id, m]));
    return {
      tools: (byId.get(1).result.tools as { name: string }[]).map((t) => t.name),
      results: calls.map((_, i) => byId.get(i + 2).result as { content: { text: string }[]; isError?: boolean }),
    };
  }

  test("the default grant reads and talks, nothing more", async () => {
    const { tools, results } = await session(null, [
      { name: "register_list", arguments: { state: "open", pri: "P1" } },
      { name: "message_post", arguments: { body: "hello from mcp", to: "job:1" } },
      { name: "register_add", arguments: { id: "WG-99", what: "x" } },
    ]);
    expect(tools).toEqual(["orient", "plan", "stats", "report", "sessions", "health", "fleet", "register_list", "run_capability", "ask", "jobs", "job", "messages", "message_post"]);
    expect(JSON.parse(results[0]!.content[0]!.text).outputs.items.map((i: { id: string }) => i.id)).toEqual(["WG-1"]);
    expect(JSON.parse(results[1]!.content[0]!.text)).toMatchObject({ author: "agent:e2e", subject: "job:1" });
    expect(results[2]!.isError).toBe(true);
  });

  test("read authority holds inside run_capability", async () => {
    const { results } = await session("read", [{ name: "run_capability", arguments: { name: "land" } }]);
    expect(JSON.parse(results[0]!.content[0]!.text).status).toBe("needs-decision");
  });

  test("a register grant edits the Markdown register through Haystack", async () => {
    const { tools, results } = await session("read,register", [
      { name: "register_add", arguments: { id: "WG-20", what: "found while testing", kind: "defect", pri: "P2", section: "Defects" } },
      { name: "register_add", arguments: { id: "WG-20", what: "again" } },
    ]);
    expect(tools).toContain("register_add");
    expect(tools).not.toContain("dispatch_agent");
    expect(JSON.parse(results[0]!.content[0]!.text).status).toBe("done");
    expect(await f.read("docs/register.md")).toContain("| WG-20 | found while testing | defect | open | P2 |  |");
    expect(JSON.parse(results[1]!.content[0]!.text).outputs.reason).toBe("WG-20 already exists");
  });
});

describe("steering toward the plan", () => {
  let f: Fixture;
  let serve: Awaited<ReturnType<typeof startServe>>;
  const listenOnce = async () => {
    const p = Bun.spawn([process.execPath, FROM_HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe", env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox } });
    expect(await p.exited).toBe(0);
  };

  beforeAll(async () => {
    f = fixture();
    const haystack = await f.read(".haystack");
    await f.write(".haystack", `${haystack}\n[agent.fake]\ncommand = ["${process.execPath}", "-e", ${JSON.stringify(FAKE_AGENT)}]\nformat = "text"\ngates = ["verify"]\n`);
    const register = await f.read("docs/register.md");
    await f.write(
      "docs/register.md",
      `${register}\n## Agent work\n\n| id | what | kind | state | pri | owner | needs |\n|---|---|---|---|---|---|---|\n| WG-30 | write the notes | requirement | open | P1 | agent | |\n| WG-31 | follow up on the notes | requirement | open | P2 | agent | WG-30 |\n`,
    );
    f.git("add", "-A");
    f.git("commit", "-qm", "agent work");
    serve = await startServe(f);
  });
  afterAll(() => {
    serve.proc.kill();
    f.cleanup();
  });

  test("the plan ranks ready work and only offers agent-owned items to agents", async () => {
    const next = (await f.needle("next", "--json")).json() as { item: { id: string }; for: string }[];
    expect(next.map((n) => `${n.item.id}:${n.for}`)).toEqual(["WG-30:agent", "WG-1:human", "WG-10:human", "WG-11:human"]);
    expect((await f.needle("steer", "--agent", "fake", "--dry-run")).stdout).toContain("would dispatch WG-30");
  });

  test("steer dispatches one item, then holds while it works and while its patch awaits review", async () => {
    const first = (await f.needle("steer", "--agent", "fake", "--json")).json();
    expect(first).toMatchObject({ candidate: "WG-30", dispatched: { id: 1, subject: "WG-30", status: "queued" } });
    expect((await f.needle("steer", "--agent", "fake")).stdout).toContain("held: 1 agent job(s) already working");

    await listenOnce();
    const held = await f.needle("steer", "--agent", "fake", "--max-review", "1");
    expect(held.stdout).toContain("held: 1 patch(es) awaiting review (limit 1): job 1");
    expect((await f.needle("--json")).json().review).toEqual([{ job: 1, subject: "WG-30", stat: "1 file changed, 1 insertion(+)" }]);
  });

  test("applying closes the item, commits, and unblocks what needed it", async () => {
    const r = await f.needle("apply", "1", "--close", "--commit");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("WG-30 closed");
    expect(f.git("log", "-1", "--format=%s")).toStartWith("WG-30: ");
    expect(f.git("status", "--porcelain")).toBe("");
    expect(await f.read("docs/register.md")).toContain("| WG-30 | write the notes | requirement | closed |");
    expect((await f.needle("steer", "--agent", "fake", "--dry-run")).stdout).toContain("would dispatch WG-31");
  });

  test("a rejected patch holds its item for a person, and the next brief carries the reason verbatim (NS-203)", async () => {
    const id = ((await f.needle("steer", "--agent", "fake", "--json")).json() as { dispatched: { id: number } }).dispatched.id;
    await listenOnce();
    expect((await f.needle("reject", String(id), "--reason", "added no test; see NS-202")).code).toBe(0);
    const next = (await f.needle("next", "--json")).json() as { item: { id: string }; for: string; reasons: string[] }[];
    expect(next.find((n) => n.item.id === "WG-31")).toMatchObject({ for: "human", reasons: expect.arrayContaining([`last agent attempt rejected (job ${id}): review before retrying`]) });
    expect((await f.needle("steer", "--agent", "fake", "--dry-run")).stdout).not.toContain("would dispatch WG-31");

    expect((await f.needle("clear", "WG-31")).stdout).toContain(`cleared WG-31 (job ${id})`);
    const again = (await f.needle("steer", "--agent", "fake", "--json")).json() as { dispatched: { subject: string; goal: string } };
    expect(again.dispatched.subject).toBe("WG-31");
    expect(again.dispatched.goal).toContain(`rejected the patch from job ${id}: added no test; see NS-202`);
  });
});

test("agents never inherit the runner token", async () => {
  const { agentEnv } = await import("../apps/needle/src/from-hs/actor.ts");
  process.env.NEEDLE_TOKEN = "secret";
  try {
    expect(agentEnv(1).NEEDLE_TOKEN).toBeUndefined();
    expect(agentEnv(1).NEEDLE_JOB).toBe("1");
  } finally {
    delete process.env.NEEDLE_TOKEN;
  }
});

describe("agents have names", () => {
  let f: Fixture;
  let serve: Awaited<ReturnType<typeof startServe>>;
  beforeAll(async () => {
    f = fixture();
    await f.write(".haystack", `${await f.read(".haystack")}\n[agent.fake]\ncommand = ["${process.execPath}", "-e", ${JSON.stringify(FAKE_AGENT)}]\nformat = "text"\ngates = ["verify"]\n`);
    f.git("add", "-A");
    f.git("commit", "-qm", "fake agent");
    serve = await startServe(f);
  });
  afterAll(() => {
    serve.proc.kill();
    f.cleanup();
  });

  test("every job is done by a named agent, shown with its face", async () => {
    const quiet = (await f.needle()).stdout;
    expect(quiet).toContain("☀️  All quiet");
    const run = await f.needle("run", "verify");
    expect(run.stdout).toMatch(/^job 1 · run · \S+ [a-z]+-[a-z]+ · "run verify"/);
    const job = (await f.needle("job", "1", "--json")).json();
    expect(job.agent).toMatchObject({ profile: "runner:local", role: "worker", status: "idle" });
    // The same runner agent does the next run: names build a record.
    await f.needle("run", "pins");
    expect((await f.needle("job", "2", "--json")).json().agent.name).toBe(job.agent.name);
  });

  test("follow an agent across its work, by any part of its name", async () => {
    const dispatched = (await f.needle("dispatch", "--agent", "fake", "--json", "write the notes")).json();
    const agent = (await f.needle("job", String(dispatched.id), "--json")).json().agent;
    expect((await f.needle()).stdout).toContain(`${agent.emoji} ${agent.name} is waiting for a runner`);

    const tail = Bun.spawn([process.execPath, new URL("../apps/needle/src/cli.ts", import.meta.url).pathname, "--root", f.root, "agent", agent.name.split("-")[1], "--follow", "--until-idle"], {
      stdout: "pipe",
      env: { ...cleanEnv(), NO_COLOR: "1" },
    });
    const listen = Bun.spawn([process.execPath, FROM_HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe", env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox } });
    expect(await listen.exited).toBe(0);
    const followed = await new Response(tail.stdout).text();
    expect(followed).toContain(`following ${agent.emoji} ${agent.name}`);
    expect(followed).toContain(`claimed by local:e2e for ${agent.emoji} ${agent.name}`);
    expect(followed).toContain("gate verify passed");

    const roster = (await f.needle("agents", "--json")).json() as { name: string; jobs: number; done: number }[];
    expect(roster.find((a) => a.name === agent.name)).toMatchObject({ role: "agent", jobs: 1, done: 1 });
    const text = (await f.needle("agents")).stdout;
    expect(text.indexOf(agent.name)).toBeLessThan(text.indexOf("WORKERS")); // the runner identity is listed as a worker
    expect((await f.needle()).stdout).toContain(`🧐 ${agent.emoji} ${agent.name} finished job ${dispatched.id} and is waiting for your review`);
  });
});

test("needle drydock launches a disposable, configured git copy", async () => {
  const r = Bun.spawnSync([process.execPath, new URL("../apps/needle/src/cli.ts", import.meta.url).pathname, "drydock", "--json"], { cwd: "/tmp" });
  const { dock, configured } = JSON.parse(r.stdout.toString());
  try {
    expect(configured).toBe(true);
    expect(Bun.spawnSync(["git", "log", "--format=%s"], { cwd: dock }).stdout.toString().trim()).toBe("drydock: widget-repo");
    const orient = Bun.spawnSync([process.execPath, new URL("../apps/needle/src/cli.ts", import.meta.url).pathname], { cwd: dock });
    expect(orient.stdout.toString()).toContain("example/widget-repo");
  } finally {
    Bun.spawnSync(["rm", "-r", "-f", dock]);
  }
});

// The lobby: what is running on this machine, and why. The fake agent looks into the lobby from inside its
// own job, so the patch records who was there while it worked.
const LOBBY_AGENT = `const { readdirSync, readFileSync } = await import("node:fs"); const dir = process.env.POSTBOX_HOME + "/lobby"; const ps = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(dir + "/" + f, "utf8"))); await Bun.write("LOBBY.md", ps.map((p) => p.kind + " " + p.name + " | " + p.intent + " | pid " + p.pid + " | parent " + (p.parent ?? "-")).sort().join("\\n") + "\\n"); console.log("looked around");`;

test("while an agent works, the lobby says who is running what, for what, and it leaves when done", async () => {
  const f = fixture();
  try {
    await f.write(".haystack", `${await f.read(".haystack")}\n[agent.fake]\ncommand = ["${process.execPath}", "-e", ${JSON.stringify(LOBBY_AGENT)}]\nformat = "text"\ngates = ["verify"]\n`);
    f.git("add", "-A");
    f.git("commit", "-qm", "lobby agent");
    const serve = await startServe(f);
    try {
      await f.needle("dispatch", "--agent", "fake", "NS-1: look around the lobby");
      const listen = Bun.spawn([process.execPath, FROM_HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe", env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox } });
      expect(await listen.exited).toBe(0);
      const patch = (await f.needle("patch", "1", "--json")).json().patch as string;
      const seen = patch.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
      expect(seen.find((l) => l.startsWith("agent "))).toMatch(/^agent \S+-\S+ \| NS-1: look around the lobby \| pid \d+ \| parent worker-\d+$/);
      expect(seen.find((l) => l.startsWith("worker "))).toContain("hs listen | running job 1 with");
      expect(seen.find((l) => l.startsWith("service "))).toContain("needle serve | orchestrating");
      // Afterwards only needle serve is still here.
      const script = `import { lobby } from ${JSON.stringify(join(REPO, "apps/needle/src/lobby.ts"))}; import { Postbox } from ${JSON.stringify(join(REPO, "apps/needle/src/postbox.ts"))}; console.log(JSON.stringify(lobby(new Postbox())));`;
      const left = await Bun.$`${process.execPath} -e ${script}`.env({ ...cleanEnv(), POSTBOX_HOME: f.postbox } as Record<string, string>).json();
      expect(left.map((p: { name: string }) => p.name)).toEqual(["needle serve"]);
    } finally {
      serve.proc.kill();
    }
  } finally {
    f.cleanup();
  }
});

// Friction: an agent writes what got in its way into the notes in its copy; it is filed at once, signed, and never rides in the patch.
const GRUMPY_AGENT = `const { appendFileSync, mkdirSync } = await import("node:fs"); mkdirSync("docs", { recursive: true }); appendFileSync("docs/notes.md", "- could not run hs verify from my sandbox\\n"); await Bun.write("WORK.md", "done\\n"); console.log("did the work, grumbled");`;

test("an agent's friction notes are filed straight away under its name, and kept out of its patch", async () => {
  const f = fixture();
  try {
    await f.write(".haystack", `${await f.read(".haystack")}\n[agent.fake]\ncommand = ["${process.execPath}", "-e", ${JSON.stringify(GRUMPY_AGENT)}]\nformat = "text"\ngates = ["verify"]\n`);
    f.git("add", "-A");
    f.git("commit", "-qm", "grumpy agent");
    const serve = await startServe(f);
    try {
      await f.needle("dispatch", "--agent", "fake", "do the work");
      const listen = Bun.spawn([process.execPath, FROM_HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe", env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox } });
      expect(await listen.exited).toBe(0);
      const { patch, files } = (await f.needle("patch", "1", "--json")).json();
      expect(files).toBe(1);
      expect(patch).toContain("WORK.md");
      expect(patch).not.toContain("notes.md");
      const agent = (await f.needle("job", "1", "--json")).json().agent.name as string;
      const notes = await f.read("docs/notes.md");
      expect(notes).toMatch(new RegExp(`^- \\S+ ${agent}: could not run hs verify from my sandbox \\(job 1\\)$`, "m"));
      expect((await f.hs("notes")).stdout).toContain("could not run hs verify from my sandbox");
    } finally {
      serve.proc.kill();
    }
  } finally {
    f.cleanup();
  }
});
