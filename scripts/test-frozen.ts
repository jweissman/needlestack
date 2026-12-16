// bun run test:frozen: runs the frozen needle and pals tests, and fails when it selects none,
// so a frozen suite cannot pass by running nothing (NS-599). The paths come from the package.json script.
import { existsSync, statSync } from "node:fs";

const paths = process.argv.slice(2);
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
