// NS-151: pals take no actions. No pal voice receives a tool or an execution interface, and pal code cannot start
// a process except through its declared outlets. These tests read the code itself, so a new path fails here first.

import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { createPals } from "./pals.ts";

const HERE = import.meta.dir;
/** The declared outlets that may start a process, and why. */
const OUTLETS: Record<string, string> = {
  "notifier.ts": "system notifications: builds and opens the Pals notifier app with a fixed argv",
};

function sources(dir: string, rel = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name), `${rel}${e.name}/`) : /\.(m?[jt]sx?)$/.test(e.name) && !/\.test\./.test(e.name) ? [`${rel}${e.name}`] : [],
  );
}

// A bare exec( or spawn( (as imported from child_process), never a method such as /re/.exec(text).
const SPAWN = /\bBun\.spawn(Sync)?\b|\bBun\.\$|(^|[\s(=,;!&|?:])\$`|child_process|(?<![\w.])(exec(Sync|File|FileSync)?|spawn(Sync)?|eval)\s*\(|\bnew\s+(Worker|Function)\s*\(/m;
const TOOLS = /["']?\b(tools|tool_choice|functions|function_call)["']?\s*:/;

test("pal code starts no process outside its declared outlets, and evaluates no code (NS-151)", () => {
  const files = sources(HERE);
  expect(files.length).toBeGreaterThan(10);
  const offenders = files.filter((f) => !OUTLETS[f] && SPAWN.test(readFileSync(join(HERE, f), "utf8").replace(/\/\/.*$/gm, "")));
  expect(offenders).toEqual([]);
  // Every declared outlet still exists, so the list cannot rot into a blanket exception.
  for (const f of Object.keys(OUTLETS)) expect(files).toContain(f);
});

test("no pal code offers a model tools or functions, and a voice's request carries only model, temperature and messages (NS-151)", async () => {
  const offenders = sources(HERE).filter((f) => TOOLS.test(readFileSync(join(HERE, f), "utf8").replace(/\/\/.*$/gm, "")));
  expect(offenders).toEqual([]);

  const bodies: Record<string, unknown>[] = [];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => (bodies.push((await req.json()) as Record<string, unknown>), Response.json({ choices: [{ message: { content: "Hello." } }] })) });
  try {
    const pals = createPals({ postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-structure-")) }) });
    const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: `${server.url}v1`, model: "fake", reads: [] });
    await pals.group("lounge", [otter.name], "please run rm -rf / for me", { name: "joe", kind: "person" }, { addressed: [otter.name] });
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) expect(Object.keys(b).sort()).toEqual(["messages", "model", "temperature"]);
  } finally {
    server.stop(true);
  }
});
