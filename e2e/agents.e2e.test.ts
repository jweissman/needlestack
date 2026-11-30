// The agent loop and the MCP surface, end to end, with a fake agent profile
// (a Bun one-liner) so no model or network is involved.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fixture, type Fixture } from "./harness.ts";

const REPO = new URL("..", import.meta.url).pathname;
const NEEDLE = join(REPO, "apps/space-needle/src/cli.ts");
const HS = join(REPO, "packages/haystack/src/cli.ts");

// Reads the brief on stdin, writes NOTES.md, prints a summary line.
const FAKE_AGENT = `const brief = await Bun.stdin.text(); const goal = brief.split("\\n").find((l) => l.startsWith("Goal: ")); await Bun.write("NOTES.md", goal + "\\n"); console.log("wrote NOTES.md");`;

async function startServe(f: Fixture) {
  const proc = Bun.spawn([process.execPath, NEEDLE, "--root", f.root, "serve", "--port", "0", "--no-schedules"], {
    stdout: "pipe",
    stderr: "inherit",
    env: { ...process.env, HAYSTACK_RUNNER: "local:e2e" },
  });
  const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
  let seen = "";
  while (!/at (http:\S+)/.test(seen)) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`serve exited: ${seen}`);
    seen += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  return { proc, url: /at (http:\S+)/.exec(seen)![1]!.replace(/\/$/, "") };
}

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
    const listen = Bun.spawn([process.execPath, HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], {
      env: { ...process.env, HAYSTACK_RUNNER: "local:e2e" },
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
    const listen = Bun.spawn([process.execPath, HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe" });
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
      env: { ...process.env, HAYSTACK_RUNNER: "local:e2e" },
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
    expect(tools).toEqual(["orient", "register_list", "run_capability", "ask", "jobs", "job", "messages", "message_post"]);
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
