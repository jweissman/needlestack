// bun run rules (NS-1052): the specs that ask something of every command, or of every source file of hs, in one quick run,
// after the index of commands is asked whether it is current. A new command meets all its rules here, not one at a landing.
// No list is kept: a spec is one of these by what it goes through. The whole suite runs them too; this only asks them first.

const root = `${import.meta.dir}/..`;
const EVERY = /\bCOMMANDS\.all\b|\bREADS\b|Glob\("[^"]*\*\.ts"\)|readdirSync\(src\b/;

/** The spec files that go through every command or every source file, by path. */
export async function ruleSpecs(dir = root): Promise<string[]> {
  const specs = ["apps", "e2e", "test"].flatMap((d) => [...new Bun.Glob(`${d}/**/*.test.ts`).scanSync({ cwd: dir })]).filter((f) => !f.includes("node_modules"));
  const asks = await Promise.all(specs.map(async (f) => EVERY.test(await Bun.file(`${dir}/${f}`).text())));
  return specs.filter((_, i) => asks[i]).sort();
}

if (import.meta.main) {
  const run = (...argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdin: "ignore", stdout: "inherit", stderr: "inherit" }).exitCode;
  const index = run(process.execPath, "scripts/gen-commands.ts", "--check");
  const specs = run(process.execPath, "test", process.env.RULES_WORKERS ? `--parallel=${process.env.RULES_WORKERS}` : "--parallel", "--timeout", "20000", ...(await ruleSpecs()).map((f) => `./${f}`));
  process.exit(index || specs);
}
