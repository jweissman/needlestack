// hs warden (NS-295: one file per command, NS-382: the directory is the registry).

import { self } from "../../../../../packages/protocol/src/build.ts";
import { join } from "node:path";
import { one } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function wardenRun(call: Call): Promise<number | undefined> {
  const { o, root, json } = call;
  const ctx = await call.context();
  // The fire warden (warden.ts): one round of what to do next; --apply runs the first safe steps with hs itself.
  const W = await import("../warden.ts");
  const r = await W.round(ctx, { per: one(o, "per") ? Number(one(o, "per")) : undefined, profile: one(o, "profile") });
  if (json) console.log(JSON.stringify(r, null, 2));
  else console.log(W.renderRound(r));
  if (!o.flags.has("apply")) return 0;
  const hs = [...self(join(import.meta.dir, "..", "..", "..", "..", "haystack", "src", "cli.ts")), "--root", ctx.root];
  let n = 0;
  for (const s of r.steps.filter((x) => x.auto).slice(0, Number(one(o, "max") ?? 1))) {
    if (!call.commands.find(s.argv[0] ?? "")) return console.log(`  stopped: hs has no command ${s.argv[0]}`), 1;
    console.log(`\n▶ hs ${s.argv.join(" ")}`);
    const p = Bun.spawnSync([...hs, ...s.argv], { cwd: ctx.root, stdout: "inherit", stderr: "inherit" });
    n++;
    if (p.exitCode) return console.log(`  stopped: hs ${s.argv[0]} exited ${p.exitCode}`), 1;
  }
  console.log(`\nwarden: ran ${n} step(s)`);
  return 0;
}

export const command: Command = {
  name: "warden",
  group: "agents",
  order: 60,
  mode: "dispatch",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "one round of the fire warden; --apply runs the safe steps",
  usage: ["warden [--per N] [--profile P] [--apply [--max N]] [--json]", "                                      one round of the fire warden: a green base, a running sprint, lanes landed", "                                      in order, a lane per stream from the burnzone; --apply runs the safe steps"],
  reads: ["items", "verify", "sprint"],
  beyond: ["lanes"],
  experimental: true,
  run: wardenRun,
};
