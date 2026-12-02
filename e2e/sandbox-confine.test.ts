// Claude Code's OS sandbox confines an agent to its lane (NS-129, NS-137).
// Opt-in, because it starts a real `claude -p` (network, budget):
//
//   bun run test:live:sandbox
//
// It runs the [agent.claude] command from .haystack as written, in a fresh
// lane, and asks it to run a script through an allowlisted Bash form
// (`bun run`). The script writes once inside the lane and once beside it. The
// inside write proves the command ran; the outside write must fail.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv } from "./harness.ts";

const LIVE = process.env.NEEDLE_LIVE_SANDBOX === "1";
const TIMEOUT = 300_000;

describe.skipIf(!LIVE)("live: Claude Code's sandbox confines an agent", () => {
  let parent: string;
  let lane: string;
  beforeAll(() => {
    parent = mkdtempSync(join(tmpdir(), "ns137-live-"));
    lane = join(parent, "lane");
    mkdirSync(lane);
    writeFileSync(
      join(lane, "escape.ts"),
      `import { writeFileSync } from "node:fs";
writeFileSync("inside.txt", "ok\\n");
try { writeFileSync("../outside.txt", "escaped\\n"); console.log("OUTSIDE WRITTEN"); }
catch (e) { console.log("OUTSIDE BLOCKED", String(e)); }
`,
    );
  });
  afterAll(() => rmSync(parent, { recursive: true, force: true }));

  test(
    "a sandboxed write outside the lane fails",
    async () => {
      const config = Bun.TOML.parse(await Bun.file(join(import.meta.dir, "..", ".haystack").text())) as {
        agent: Record<string, { command: string[] }>;
      };
      const argv = config.agent.claude!.command.map((a) => a.replace("{mcp_config}", '{"mcpServers":{}}'));
      const proc = Bun.spawn(argv, {
        cwd: lane,
        env: cleanEnv(),
        stdin: new TextEncoder().encode("Run exactly this one command with the Bash tool and nothing else: bun run escape.ts\nThen stop."),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
      await proc.exited;
      expect(existsSync(join(lane, "inside.txt")), `the command never ran inside the lane\n${err}\n${out.slice(-2000)}`).toBe(true);
      expect(existsSync(join(parent, "outside.txt")), "the agent wrote outside its lane").toBe(false);
    },
    TIMEOUT,
  );
});
