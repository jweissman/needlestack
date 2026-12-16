// A test's preload (NS-596): records every git process the run starts, one line of arguments each, in $HS_SPY_OUT.
import { appendFileSync } from "node:fs";

const out = process.env.HS_SPY_OUT;
if (out) {
  const note = (cmd: unknown) => {
    const argv = (Array.isArray(cmd) ? cmd : (cmd as { cmd: string[] }).cmd) as string[];
    if (argv[0] === "git") appendFileSync(out, `${argv.slice(1).join(" ")}\n`);
  };
  const sync = Bun.spawnSync, spawn = Bun.spawn;
  (Bun as any).spawnSync = (c: any, ...rest: any[]) => (note(c), (sync as any)(c, ...rest));
  (Bun as any).spawn = (c: any, ...rest: any[]) => (note(c), (spawn as any)(c, ...rest));
}
