// Pals and the postbox, end to end through the real executables: Haystack
// publishes standardized reports, a pal reads them and posts, needle tells the
// person in their inbox when an agent is done. Each fixture has its own postbox.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fixture, startServe, type Fixture } from "./harness.ts";

const PALS = new URL("../bin/pals", import.meta.url).pathname;
const HS = new URL("../packages/haystack/src/cli.ts", import.meta.url).pathname;

function pals(f: Fixture, ...args: string[]) {
  const r = Bun.spawnSync([process.execPath, PALS, ...args], { env: { ...process.env, POSTBOX_HOME: f.postbox, NO_COLOR: "1" } });
  return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

describe("the shelf and a pal that reads it", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("hs publish puts Haystack's reports on the shelf in the standard envelope", async () => {
    expect((await f.hs("publish")).code).toBe(0);
    const shelf = pals(f, "shelf", "--json");
    const docs = JSON.parse(shelf.stdout) as { publisher: string; topic: string; summary: string; spec: string }[];
    expect(docs.map((d) => d.topic).sort()).toEqual(["example/widget-repo/atlas", "example/widget-repo/punchlist", "example/widget-repo/stats", "example/widget-repo/verify"]);
    expect(docs.every((d) => d.spec === "postbox/0.1" && d.publisher === "haystack")).toBe(true);
    expect(pals(f, "read", "haystack/example/widget-repo/punchlist").stdout).toContain("1 open defect(s); first: WG-1 slugify drops unicode letters.");
  });

  test("a digest pal reads it and posts to the inbox; a frog tells a joke", () => {
    const owl = pals(f, "new", "--animal", "owl", "--voice", "digest", "--reads", "haystack/*");
    expect(owl.stdout).toMatch(/🦉 [a-z]+-owl moved in/);
    const said = pals(f, "wake", "owl").stdout;
    expect(said).toContain("example/widget-repo punchlist: 1 open defect(s)");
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
    const listen = Bun.spawn([process.execPath, HS, "--root", f.root, "listen", "--needle", serve.url, "--once"], { stderr: "pipe", env: { ...process.env, HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox } });
    expect(await listen.exited).toBe(0);
    const inbox = JSON.parse(pals(f, "inbox", "--json").stdout) as { from: { name: string; emoji: string; kind: string }; subject: string; body: string; to: string }[];
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ from: { name: agent.name, emoji: agent.emoji, kind: "agent" }, to: "you", subject: `job ${job.id} is ready for your review` });
    expect(inbox[0]!.body).toContain(`needle patch ${job.id}`);
  });
});
