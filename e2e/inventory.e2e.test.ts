// NS-488: every non-hidden reading command, run bare on each example repository. A bare command does something:
// it exits with a code it documents and never says "that is not a use of". Output and time are recorded; set
// HS_INVENTORY=1 to print the table.

import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import { fixture } from "./harness.ts";

/** Commands left out: they take a model, the network or a measurement on purpose (run and measure by mode or name; the rest asked for a model). */
const SKIPPED = new Set(["measure", "guru", "tutor", "doctor", "recon", "ideas"]);

/**
 * Exits documented here for commands whose own page does not list them: 2 is a refusal that names what is missing
 * (never "not a use of"). domains, streams and sprint need configuration the example may lack; ci needs origin/main;
 * readiness needs a register that was read (NS-797: examples/issues asks GitHub, and a copy of it has no remote);
 * set names the item it was not given.
 */
const ALSO: Record<string, number[]> = { domains: [2], streams: [2], sprint: [2], ci: [2], readiness: [2], set: [2] };

/** The exits a command may return bare. Its plumbing contract when it has one; otherwise 0, and 1 for a command that checks; plus ALSO. */
function exitsOf(name: string): number[] {
  return [...new Set([...base(name), ...(ALSO[name] ?? [])])];
}

function base(name: string): number[] {
  const c = COMMANDS.find(name)!;
  if (c.plumbing) return Object.keys(c.plumbing.exits).map(Number);
  return c.mode === "check" ? [0, 1] : [0];
}

const commands = COMMANDS.all.filter((c) => !c.hidden && ["show", "check", "plan"].includes(c.mode) && !SKIPPED.has(c.name));
const examples = readdirSync(new URL("../examples", import.meta.url).pathname, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

for (const example of examples) {
  test(
    `every bare reading command on ${example} exits as documented and is a use`,
    async () => {
      const f = fixture({ NO_COLOR: "1" }, example);
      try {
        const table: { name: string; exit: number; ms: number; lines: number }[] = [];
        const faults: string[] = [];
        for (const c of commands) {
          const t = performance.now();
          const r = await f.hs(c.name);
          const ms = Math.round(performance.now() - t);
          const text = `${r.stdout}\n${r.stderr}`;
          table.push({ name: c.name, exit: r.code, ms, lines: r.stdout.split("\n").filter(Boolean).length });
          if (text.includes("that is not a use of")) faults.push(`hs ${c.name}: "that is not a use of"`);
          if (!exitsOf(c.name).includes(r.code)) faults.push(`hs ${c.name} exited ${r.code}, not one of ${exitsOf(c.name).join(", ")}: ${text.trim().split("\n")[0]}`);
        }
        expect(faults, example).toEqual([]);
        if (process.env.HS_INVENTORY === "1") {
          console.log(`\n${example}\n${"command".padEnd(14)} exit     ms  lines`);
          for (const r of table) console.log(`${r.name.padEnd(14)} ${String(r.exit).padStart(4)} ${String(r.ms).padStart(6)} ${String(r.lines).padStart(6)}`);
        }
      } finally {
        f.cleanup();
      }
    },
    commands.length * 20_000,
  );
}
