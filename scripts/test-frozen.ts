// bun run test:frozen: runs the frozen needle and pals tests, and fails when it selects none,
// so a frozen suite cannot pass by running nothing (NS-599). Paths may be given as arguments.
import { existsSync, statSync } from "node:fs";

const DEFAULTS = [
  "./apps/needle",
  "./apps/pals",
  "./e2e/agents.e2e.test.ts",
  "./e2e/defect.e2e.test.ts",
  "./e2e/needle.e2e.test.ts",
  "./e2e/sandbox-confine.test.ts",
  "./e2e/pals.e2e.test.ts",
];

const paths = process.argv.length > 2 ? process.argv.slice(2) : DEFAULTS;
const glob = new Bun.Glob("**/*.{test,spec}.{ts,tsx,js,jsx}");
const files: string[] = [];
for (const p of paths) {
  if (!existsSync(p)) continue;
  if (statSync(p).isDirectory()) {
    for (const f of glob.scanSync({ cwd: p })) if (!f.includes("node_modules/")) files.push(`${p}/${f}`);
  } else files.push(p);
}

if (files.length === 0) {
  console.error(`test:frozen selected no test files: ${paths.join(" ")}`);
  process.exit(1);
}
console.log(`test:frozen: running ${files.length} test file${files.length === 1 ? "" : "s"}`);

const proc = Bun.spawn(["bun", "test", "--config=bunfig.frozen.toml", ...paths], {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(await proc.exited);
