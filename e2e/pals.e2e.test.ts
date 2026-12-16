// Pals and the postbox, end to end through the real executables: Haystack
// publishes standardized reports, a pal reads them and posts, needle tells the
// person in their inbox when an agent is done. Each fixture has its own postbox.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanEnv, fixture, startServe, type Fixture } from "./harness.ts";

const PALS = new URL("../bin/pals", import.meta.url).pathname;
const FROM_HS = new URL("../apps/needle/src/from-hs/cli.ts", import.meta.url).pathname;

function pals(f: Fixture, ...args: string[]) {
  const r = Bun.spawnSync([process.execPath, PALS, ...args], { env: { ...cleanEnv(), POSTBOX_HOME: f.postbox, NO_COLOR: "1" } });
  return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

describe("the shelf and a pal that reads it", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("hs publish puts Haystack's reports on the shelf in the standard envelope", async () => {
    expect((await f.fromHs("publish")).code).toBe(0);
    const shelf = pals(f, "shelf", "--json");
    const docs = JSON.parse(shelf.stdout) as { publisher: string; topic: string; summary: string; spec: string }[];
    expect(docs.map((d) => d.topic).sort()).toEqual(["example/widget-repo/atlas", "example/widget-repo/attention", "example/widget-repo/backlog", "example/widget-repo/health", "example/widget-repo/items", "example/widget-repo/punchlist", "example/widget-repo/stats", "example/widget-repo/tidy", "example/widget-repo/verify"]);
    expect(docs.every((d) => d.spec === "postbox/0.1" && d.publisher === "haystack")).toBe(true);
    expect(pals(f, "read", "haystack/example/widget-repo/punchlist").stdout).toContain("1 open defect or friction; first: WG-1 slugify drops unicode letters.");
  });

  test("a digest pal reads it and posts to the inbox; a frog tells a joke", () => {
    const owl = pals(f, "new", "--animal", "owl", "--voice", "digest", "--reads", "haystack/*");
    expect(owl.stdout).toMatch(/🦉 [a-z]+-owl moved in/);
    const said = pals(f, "wake", "owl").stdout;
    expect(said).toContain("example/widget-repo punchlist: 1 open defect or friction");
    expect(pals(f, "wake", "owl").stdout).toContain("had nothing to say");

    pals(f, "new", "--animal", "frog", "--voice", "jokes");
    expect(pals(f, "wake", "frog").stdout).toMatch(/🐸 [a-z]+-frog: Ribbit\./);
    const inbox = pals(f, "inbox").stdout;
    expect(inbox).toContain("-owl");
    expect(inbox).toContain("-frog");
  });
});

describe("needle writes to your inbox", () => {
  let f: Fixture;
  let serve: Awaited<ReturnType<typeof startServe>>;
  beforeAll(async () => {
    f = fixture();
    const agent = `const b = await Bun.stdin.text(); await Bun.write("NOTES.md", "noted\\n"); console.log("wrote the notes");`;
    await f.write(".haystack", `${await f.read(".haystack")}\n[agent.fake]\ncommand = ["${process.execPath}", "-e", ${JSON.stringify(agent)}]\nformat = "text"\ngates = ["verify"]\n`);
    await f.write("Needlefile", `${await f.read("Needlefile")}\n[postbox]\ninbox = true\n`);
    f.git("add", "-A");
    f.git("commit", "-qm", "inbox on");
    serve = await startServe(f);
  });
  afterAll(() => {
    serve.proc.kill();
    f.cleanup();
  });

  test("when an agent's patch is ready, the agent says so in the person's inbox", async () => {
    const job = (await f.needle("dispatch", "--agent", "fake", "--json", "write the notes")).json();
    const agent = (await f.needle("job", String(job.id), "--json")).json().agent;
    const listen = Bun.spawn([process.execPath, FROM_HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe", env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox } });
    expect(await listen.exited).toBe(0);
    const inbox = JSON.parse(pals(f, "inbox", "--json").stdout) as { from: { name: string; emoji: string; kind: string }; subject: string; body: string; to: string }[];
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ from: { name: agent.name, emoji: agent.emoji, kind: "agent" }, to: "you", subject: `job ${job.id} is ready for your review` });
    expect(inbox[0]!.body).toContain(`needle patch ${job.id}`);
  });
});

describe("pals as a person uses them", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  const run = (args: string[], stdin?: string) => {
    // PALS_ENDPOINTS="": no local model answers, whatever runs on this machine, so a pal without a voice tells jokes.
    const r = Bun.spawnSync([process.execPath, PALS, ...args], { env: { ...cleanEnv(), POSTBOX_HOME: f.postbox, NO_COLOR: "1", USER: "dana", PALS_ENDPOINTS: "" }, stdin: stdin ? new TextEncoder().encode(stdin) : undefined });
    return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
  };

  test("start a frog, list it, chat with it", () => {
    expect(run(["list"]).stdout).toContain("nobody lives here yet");
    expect(run(["new", "--animal", "frog"]).stdout).toMatch(/🐸 [a-z]+-frog moved in\. No local model answered \(pals doctor\), so it tells jokes\. Say hi: pals chat frog/);
    expect(run(["new", "--animal", "owl", "--voice", "jokes"]).code).toBe(0);
    expect(run(["list"]).stdout).toMatch(/🐸 [a-z]+-frog\s+thinks built in/);
    const chat = run(["chat", "frog"], "hello frog\n/quit\n");
    expect(chat.stdout).toMatch(/  🐸 Fond Frog\n {5}Ribbit\. You wrote "hello frog"/);
    const again = run(["chat", "frog"], "/quit\n");
    expect(again.stdout).toContain("❯ hello frog\n\n  🐸 Fond Frog"); // the conversation is remembered
  });

  test("a shared chat with several pals", () => {
    const out = run(["chat", "frog", "owl"], "hi @frog @owl\n/quit\n").stdout;
    expect(out).toContain("say something · @ one of them");
    expect(out).toMatch(/  🐸 Fond Frog\n {5}Ribbit\./);
    expect(out).toMatch(/  🦉 Outgoing Owl\n {5}Hoo\./);
    // @all opens the floor: one answers, and the rest add something or pass (canned voices pass).
    const floor = run(["chat", "frog", "owl"], "hi @all\n/quit\n").stdout;
    expect(floor).toMatch(/(Ribbit|Hoo)\./);
  });

  test("other systems speak through a bound pal: from a script, over HTTP with a token, and over stdio", async () => {
    expect(run(["say", "frog", "build is green", "--to", "you"]).code).toBe(0);
    expect(run(["inbox"]).stdout).toContain("build is green");

    const token = JSON.parse(run(["bind", "frog", "ci", "--json"]).stdout).token as string;
    const view = Bun.spawn([process.execPath, PALS, "view", "--port", "0"], { stdout: "pipe", env: { ...cleanEnv(), POSTBOX_HOME: f.postbox } });
    try {
      const reader = (view.stdout as ReadableStream<Uint8Array>).getReader();
      let seen = "";
      while (!/at (http:\S+)/.test(seen)) seen += new TextDecoder().decode((await reader.read()).value);
      reader.releaseLock();
      const url = /at (http:\S+)/.exec(seen)![1]!.replace(/\/$/, "");
      const frog = JSON.parse(run(["list", "--json"]).stdout)[0].name as string;
      const say = (auth: string) =>
        fetch(`${url}/api/pals/${frog}/say`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${auth}` }, body: JSON.stringify({ text: "deploy finished" }) });
      expect((await say("pal_nope")).status).toBe(401);
      expect((await say(token)).status).toBe(200);
      expect(run(["inbox"]).stdout).toContain("via ci");

      const room = await fetch(`${url}/api/rooms/lounge`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "hello room @all" }) });
      // Both pals answer; two canned jokes that say the same thing count once (the echo guard).
      expect(((await room.json()) as { replies: unknown[] }).replies.length).toBeGreaterThanOrEqual(1);
      expect((await (await fetch(`${url}/`)).text())).toContain("Everyone");
    } finally {
      view.kill();
    }

    const lane = run(["stdio", "frog"], '{"id":1,"op":"ask","text":"knock knock","from":"bot"}\n{"id":2,"op":"who"}\n');
    const out = lane.stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(out[0]).toMatchObject({ op: "hello", ok: true });
    expect(out[1]).toMatchObject({ id: 1, ok: true, reply: { body: expect.stringContaining('You wrote "knock knock"') } });
    expect(out[2]).toMatchObject({ id: 2, ok: true, pal: { voice: "jokes" } });
  });
});

describe("a local model by default, through the real CLI", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("pals new finds the endpoint and remembers it; pals doctor says what is reachable", async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ data: [{ id: "tiny" }] }) });
    const live = `http://127.0.0.1:${server.port}/v1`;
    // Async: the fake endpoint answers from this process while the CLI runs.
    const run = async (...args: string[]) => {
      const p = Bun.spawn([process.execPath, PALS, ...args], { stdout: "pipe", env: { ...cleanEnv(), POSTBOX_HOME: f.postbox, NO_COLOR: "1", PALS_ENDPOINTS: live } });
      return { stdout: await new Response(p.stdout).text(), code: await p.exited };
    };
    try {
      expect((await run("new", "--animal", "otter")).stdout).toContain(`It speaks through tiny at ${live}.`);
      expect((await run("list")).stdout).toMatch(/🦦 [a-z]+-otter\s+thinks on this Mac · tiny/);
      const ok = await run("doctor");
      expect(ok.code).toBe(0);
      expect(ok.stdout).toContain(`✓ ${live}  tiny`);
      expect(ok.stdout).toMatch(/✓ 🦦 [a-z]+-otter\s+model\s+tiny — reachable/);
    } finally {
      server.stop(true);
    }
    const down = await run("doctor");
    expect(down.code).toBe(1);
    expect(down.stdout).toContain(`✗ ${live}  unreachable`);
  });
});

test("wake-up: the sheets go out, the pals huddle, the voice decides, and needle holds off when told", async () => {
  const f = fixture();
  try {
    const pals = (...args: string[]) => Bun.spawnSync([process.execPath, PALS, ...args], { env: { ...cleanEnv(), POSTBOX_HOME: f.postbox, PALS_ENDPOINTS: "" } });
    expect(pals("new", "--animal", "frog", "--voice", "jokes").exitCode).toBe(0);
    expect(pals("new", "--animal", "owl", "--voice", "jokes", "--reads", "*").exitCode).toBe(0);
    const r = await f.needle("wake-up", "--no-start", "--no-work", "--json");
    const steps = r.json() as { step: string; ok: boolean; lines: string[] }[];
    expect(steps.map((s) => s.step)).toEqual(["services", "sheets", "huddle", "news", "work"]);
    expect(steps[0]).toMatchObject({ ok: false }); // --no-start, and nothing is serving in the fixture
    expect(steps[1]!.ok).toBe(true);
    expect(steps[1]!.lines.some((l) => l.startsWith("stats: "))).toBe(true);
    // Only the pal that reads the sheets has news; the frog reads nothing and is not asked.
    expect(steps[2]!.lines).toHaveLength(1);
    expect(steps[2]!.lines[0]).toContain("-owl › ");
    expect(steps[4]!.lines[0]).toContain("not dispatching");
    expect(r.code).toBe(1); // a step was not ok
  } finally {
    f.cleanup();
  }
});
