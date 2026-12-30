import { expect, test } from "bun:test";
import { COMMANDS } from "./commands/index.ts";
import { GLOBAL_BOOLEAN, options } from "./commands/kit.ts";
import { booleanFlags, valueless } from "./commands/registry.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const run = (cli: string, ...args: string[]) => Bun.spawnSync([process.execPath, cli, ...args], { stderr: "pipe", stdout: "pipe" });

test("hs refuses an option a shell joined into one word, instead of ignoring it (NS-88)", () => {
  {
    const r = run("apps/haystack/src/cli.ts", "--needs X", "register");
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString()).toContain('mangled option "--needs X"');
  }
});

test("a flag that lost its value is refused by every command, one that means something alone is not, and what follows -- is words (NS-912)", () => {
  const none = new Set([...GLOBAL_BOOLEAN, ...booleanFlags(COMMANDS)]);
  const refused = (line: string) => valueless(COMMANDS.find(line.split(" ")[0]!)!, options(line.split(" "), none), none);
  expect(refused("register --grep")).toBe("hs: --grep needs a value; hs help register shows which");
  expect(refused("register --pri --json")).toContain("--pri needs a value");
  expect(refused("register --pri P1 --json")).toBeUndefined();
  expect(refused("notes handoffs --count")).toBeUndefined();
  expect(options(["bug", "--pri", "P1", "--", "--new", "does nothing"], none)).toMatchObject({ words: ["bug", "--new", "does nothing"], flags: new Set() });
  // Each flag the usage of a command gives a value is refused without one, but where another command has made it one that takes none.
  for (const c of COMMANDS.all) for (const [, flag] of c.usage.join("\n").matchAll(/\[--([a-z][a-z0-9-]*) [A-Z]+\]/g)) if (!none.has(flag!)) expect([c.name, flag, valueless(c, options([c.name, `--${flag}`], none), none)]).toEqual([c.name, flag, expect.stringContaining(`--${flag} needs a value`)]);
});

test("hs help NAME for an unknown name exits 2 after its message; a known one exits 0 (NS-474)", () => {
  const bad = run("apps/haystack/src/cli.ts", "help", "stack");
  expect(bad.exitCode).toBe(2);
  expect(bad.stderr.toString()).toContain('hs: no command "stack"');
  expect(run("apps/haystack/src/cli.ts", "help", "stats").exitCode).toBe(0);
});

test("the hs wrapper does not load a repository's .env into hs or its support tasks (NS-473)", () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-env-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
    writeFileSync(join(dir, ".env"), "HS_SECRET_TEST=leak\n");
    writeFileSync(join(dir, ".haystack"), `[repository]\n[support.envcheck]\ncommand = "printenv HS_SECRET_TEST"\npermissions = ["repository:read"]\n`);
    const hs = join(process.cwd(), "bin/hs");
    const r = Bun.spawnSync([hs, "envcheck"], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, HS_SECRET_TEST: undefined } as never });
    expect(r.stdout.toString() + r.stderr.toString()).not.toContain("leak");
    // What the user exported themselves is kept.
    const kept = Bun.spawnSync([hs, "envcheck"], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, HS_SECRET_TEST: "mine" } });
    expect(kept.stdout.toString() + kept.stderr.toString()).toContain("mine");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the compiled hs is built without .env autoload (NS-473)", async () => {
  expect(await Bun.file("scripts/build-hs.ts").text()).toContain("--no-compile-autoload-dotenv");
});

test("--version followed by a version names it, as hs release's help writes it; alone it asks for hs's own (NS-676)", () => {
  expect(options(["release", "--version", "1.2.0", "--apply"]).values.get("version")).toEqual(["1.2.0"]);
  expect(options(["release", "--version=1.2.0"]).values.get("version")).toEqual(["1.2.0"]);
  for (const argv of [["--version"], ["release", "--version", "--json"], ["--version", "release"]]) expect(options(argv).flags.has("version")).toBe(true);
});

test("--root after the command names the repository, as before it, and is not passed over", () => {
  const cli = join(process.cwd(), "apps/haystack/src/cli.ts");
  const dir = mkdtempSync(join(tmpdir(), "hs-root-"));
  Bun.spawnSync(["git", "init", "-q", dir]);
  writeFileSync(join(dir, ".haystack"), '[register]\nsources = ["register.md"]\n');
  writeFileSync(join(dir, "register.md"), "| id | what | state |\n| --- | --- | --- |\n| ZZ-1 | only here | open |\n");
  const r = run(cli, "register", "--root", dir);
  expect([r.exitCode, r.stdout.toString()]).toEqual([0, expect.stringContaining("ZZ-1")]);
  expect(run(cli, "register", "--root").stderr.toString()).toContain("--root needs a directory");
  // A priority that is none is refused when an item is added, as when one is set.
  const bad = run(cli, "register", "add", "--what", "x", "--pri", "P9", "--apply", "--root", dir);
  expect([bad.exitCode, bad.stderr.toString()]).toEqual([2, expect.stringContaining("priority P9 is not P0–P3")]);
  expect(readFileSync(join(dir, "register.md"), "utf8")).not.toContain("P9");
  rmSync(dir, { recursive: true, force: true });
});

test("a number flag that is no number is refused by name, and does not answer as NaN", () => {
  const cli = join(process.cwd(), "apps/haystack/src/cli.ts");
  for (const [args, flag] of [[["stats", "--days", "abc"], "days"], [["upkeep", "--days", "0"], "days"], [["atlas", "--depth", "two"], "depth"], [["provider", "check", "--command", "true", "--timeout", "abc"], "timeout"], [["repo", "hotspots", "--days", "soon"], "days"], [["shadow", "report", "--days", "-3"], "days"]] as const) {
    const r = run(cli, ...args);
    expect([args[0], r.exitCode, r.stderr.toString()]).toEqual([args[0], 2, expect.stringContaining(`--${flag} wants a number above 0`)]);
  }
  // Those that check for themselves, in their own words; and a sprint's size.
  for (const [args, says] of [
    [["sprint", "plan", "--size", "abc"], '--size wants a number above 0, not "abc"'],
    [["sprint", "cycle", "--size", "0"], '--size wants a number above 0, not "0"'],
    [["landing", "run", "--idle", "abc"], "--idle wants a number of seconds"],
    [["landing", "history", "--days", "abc"], "--days wants a number of days"],
    [["plan", "a thing", "--days", "abc"], "--days: expected a number of days above 0"],
    [["lane", "ids", "--lane", "x", "--count", "abc"], "--count is a positive whole number"],
    [["repo", "nightly", "--runs", "abc"], "--runs N and --seconds N"],
  ] as const) {
    const r = run(cli, ...args);
    expect([...args, r.exitCode, r.stderr.toString()]).toEqual([...args, 2, expect.stringContaining(says)]);
  }
}, 30_000);

test("pin and ratchet add or remove with no name say they need one", () => {
  const cli = join(process.cwd(), "apps/haystack/src/cli.ts");
  for (const [subject, action] of [["ratchets", "add"], ["pins", "remove"]] as const) {
    const r = run(cli, subject, action);
    expect([r.exitCode, r.stderr.toString()]).toEqual([2, expect.stringContaining(`${action} needs a name`)]);
  }
});
