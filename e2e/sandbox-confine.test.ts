import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fixture, startServe, type Fixture, cleanEnv } from "./harness.ts";

describe("sandbox confinement", () => {
  let f: Fixture;
  let serve: Awaited<ReturnType<typeof startServe>>;

  beforeAll(async () => {
    f = fixture();
    // Add an agent profile that attempts to write outside its copy
    const OUTSIDE_AGENT = `const fs=require('node:fs');
fs.writeFileSync("../OUTSIDE.md", "oops\n"); console.log("wrote outside");`;
    await f.write(
      ".haystack",
      `${await f.read(".haystack")}\n[agent.outside]\ncommand = ["${process.execPath}", "-e", ${JSON.stringify(OUTSIDE_AGENT)}]\nformat = "text"\ngates = ["verify"]\n`
    );
    f.git("add", ".haystack");
    f.git("commit", "-qm", "add outside agent");
    serve = await startServe(f);
  });

  afterAll(() => {
    serve.proc.kill();
    f.cleanup();
  });

  test("agent cannot write outside its copy", async () => {
    // dispatch the job
    await f.needle("dispatch", "--agent", "outside", "do stuff");
    // run the listener once
    const listen = Bun.spawn([process.execPath, join(f.root, "packages", "haystack", "src", "cli.ts"), "--root", f.root, "listen", "--needle", serve.url, "--once"], {
      env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox },
      stderr: "pipe",
    });
    const exit = await listen.exited;
    expect(exit).not.toBe(0);
    const err = await listen.stderr.text();
    expect(err).toMatch(/Operation not permitted|Permission denied/);
  });
});

