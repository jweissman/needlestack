import { expect, test } from "bun:test";

const run = (cli: string, ...args: string[]) => Bun.spawnSync([process.execPath, cli, ...args], { stderr: "pipe", stdout: "pipe" });

test("hs and needle refuse an option a shell joined into one word, instead of ignoring it (NS-88)", () => {
  for (const cli of ["packages/haystack/src/cli.ts", "apps/space-needle/src/cli.ts"]) {
    const r = run(cli, "--needs X", "register");
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString()).toContain('mangled option "--needs X"');
  }
});
