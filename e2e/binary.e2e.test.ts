// NS-292: hs as one binary. A repository without Bun installs it and pins it; the binary says what it was built
// from, and runs the gate in a repository with no JavaScript in it.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, stamp } from "../scripts/build-hs.ts";

const dir = mkdtempSync(join(tmpdir(), "hs-binary-"));
let built: Promise<string> | undefined;
const binary = () => (built ??= compile(join(dir, "dist")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the compiled hs prints the version and revision it was built from, and runs verify in a Python repository (NS-292)", async () => {
  const hs = await binary();
  const [version, revision] = stamp().split(" ");
  expect(Bun.spawnSync([hs, "--version"]).stdout.toString().trim()).toBe(`hs ${version} (${revision})`);

  const repo = join(dir, "py");
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  Bun.spawnSync(["mkdir", "-p", repo]);
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "app.py"), "print('hi')\n");
  writeFileSync(join(repo, "register.md"), "| id | what | kind | state |\n| --- | --- | --- | --- |\n| P-1 | a thing | defect | open |\n");
  writeFileSync(join(repo, ".haystack"), '[register]\nsources = ["register.md"]\n\n[pin.runs]\ndescription = "the app runs"\ncommand = "true"\ninputs = ["app.py"]\n');
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
  // No bun on the path: only git and the shell the pin needs.
  const r = Bun.spawnSync([hs, "verify", "--pure", "--json"], { cwd: repo, stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin", HOME: dir } });
  expect(r.exitCode).toBe(0);
  const receipt = JSON.parse(r.stdout.toString().trim().split("\n").at(-1)!);
  expect(receipt.tool).toMatchObject({ name: "hs", version, revision });
}, 60_000);

test("the compiled hs starts itself again: it lands two lanes that edit neighbouring register rows, and its release runs the gate (NS-674)", async () => {
  const hs = await binary();
  const repo = join(dir, "rows");
  Bun.spawnSync(["mkdir", "-p", repo]);
  const env = { PATH: "/usr/bin:/bin", HOME: dir, HAYSTACK_LANES: dir, HAYSTACK_OFFLINE: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = (cwd: string, ...argv: string[]) => {
    const r = Bun.spawnSync(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const register = (at: string) => join(at, "register.md");
  const row = (id: string, what: string) => `| ${id} | ${what} | defect | open |\n`;
  const head = "| id | what | kind | state |\n| --- | --- | --- | --- |\n";
  run(repo, "git", "init", "-q", "-b", "main");
  writeFileSync(register(repo), head + row("P-1", "one"));
  writeFileSync(join(repo, ".haystack"), '[register]\nsources = ["register.md"]\n\n[gate.land]\nrequires = ["lint"]\n\n[gate.release]\nrequires = ["lint"]\n');
  run(repo, "git", "add", "-A");
  run(repo, "git", "commit", "-qm", "start");
  // One lane rewrites the last row, the other adds a row right after it: git alone calls that a conflict.
  for (const [name, rows] of [["a", row("P-1", "one, reworded")], ["b", row("P-1", "one") + row("P-2", "two")]] as const) {
    run(repo, "git", "worktree", "add", "-q", "-b", `lane/${name}`, join(dir, name));
    writeFileSync(register(join(dir, name)), head + rows);
    run(join(dir, name), "git", "commit", "-qam", `row ${name}`);
  }
  const landed = run(repo, hs, "land", "lane/a", "lane/b");
  expect(landed.out).not.toContain("conflict");
  expect(landed.code).toBe(0);
  expect(readFileSync(register(repo), "utf8")).toBe(head + row("P-1", "one, reworded") + row("P-2", "two"));
  expect(run(repo, hs, "release", "--gate").out).toContain("hs gate release holds");
}, 60_000);

test("no source file but self.ts starts cli.ts by its path: compiled, that path is a word hs does not know (NS-674)", () => {
  const src = join(import.meta.dir, "../apps/haystack/src");
  const files = [...new Bun.Glob("**/*.ts").scanSync(src)].filter((f) => !f.endsWith(".test.ts") && f !== "self.ts");
  expect(files.filter((f) => /import\.meta\.\w+,\s*"[^"]*cli\.ts"|execPath,\s*Bun\.main/.test(readFileSync(join(src, f), "utf8")))).toEqual([]);
});

test("the installed hs replaces itself: hs mcp is ended, a job under way is named and left alone, then both files change (NS-679)", async () => {
  const at = join(dir, "bin");
  const repo = join(dir, "updating");
  for (const d of [at, repo]) Bun.spawnSync(["mkdir", "-p", d]);
  const front = join(import.meta.dir, "../target/release/hsr");
  // A checkout without cargo's build, or with one older than crates/, tests hs-ts as hs: an old hsr failed here for what it could not know yet.
  const crates = join(import.meta.dir, "../crates");
  const native = existsSync(front) && [...new Bun.Glob("**/*").scanSync(crates)].filter((f) => !f.includes("target/")).every((f) => statSync(join(crates, f)).mtimeMs <= statSync(front).mtimeMs);
  Bun.spawnSync(["cp", await binary(), join(at, native ? "hs-ts" : "hs")]);
  if (native) Bun.spawnSync(["cp", front, join(at, "hs")]);
  const hs = join(at, "hs");
  Bun.spawnSync(["git", "init", "-q"], { cwd: repo });
  writeFileSync(join(repo, "register.md"), "| id | what | kind | state |\n| --- | --- | --- | --- |\n| P-1 | a thing | defect | open |\n");
  writeFileSync(join(repo, ".haystack"), '[register]\nsources = ["register.md"]\n\n[support.slow]\ndescription = "a job"\ncommand = "sleep 60"\n');

  const next = "#!/bin/sh\necho 'hs 9.9.9 (abc1234)'\n";
  const name = `hs-${process.platform}-${process.arch}`;
  const server = Bun.serve({
    port: 0,
    fetch: ({ url }) =>
      url.endsWith("/latest") ? new Response(null, { status: 302, headers: { location: "/x/releases/tag/v9.9.9" } })
      : url.endsWith("SHA256SUMS") ? new Response([name, name.replace("hs", "hsr")].map((n) => `${new Bun.CryptoHasher("sha256").update(next).digest("hex")}  ${n}\n`).join(""))
      : new Response(next),
  });
  const env = { PATH: "/usr/sbin:/usr/bin:/bin", HOME: dir, HAYSTACK_OFFLINE: "1", HS_RELEASES: `http://localhost:${server.port}/releases/download` };
  const run = async (...a: string[]) => {
    const p = Bun.spawn([hs, ...a], { cwd: repo, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { out: (await new Response(p.stdout).text()) + (await new Response(p.stderr).text()), code: await p.exited };
  };
  const mcp = Bun.spawn([hs, "mcp"], { cwd: repo, env, stdin: "pipe", stdout: "ignore", stderr: "ignore" });
  const job = Bun.spawn([hs, "slow"], { cwd: repo, env, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  try {
    await Bun.sleep(1500); // both are up
    expect((await run("update", "--check")).out).toContain("→ 9.9.9: hs update installs it in");
    const refused = await run("--update", "--wait", "0");
    expect(refused.out).toContain(`still running: hs slow (pid ${job.pid})`);
    expect(refused.code).toBe(2);
    expect(refused.out).not.toContain("hs stay"); // the process that stays is not work under way (NS-1095)
    expect([job.exitCode, mcp.exitCode, mcp.signalCode]).toEqual([null, null, null]);
    // The native hs has started one by now, or does as it is asked again; on a full machine it takes a moment to be there.
    const stay = () => Bun.spawnSync(["ps", "-axww", "-o", "command="]).stdout.toString().includes(`${realpathSync(at)}/hs-ts stay `);
    for (let i = 0; native && !stay() && i < 100; i++) await Bun.sleep(100), await run("update", "--check");
    const done = await run("--update", "--stop");
    expect(done.out).toContain(`→ 9.9.9 in ${realpathSync(at)}\nended hs slow (pid ${job.pid}), hs mcp (pid ${mcp.pid})`);
    if (native) expect(done.out).toContain("hs stay "); // the native hs started one, and it is ended with the rest
    expect(done.code).toBe(0);
    await Promise.all([mcp.exited, job.exited]);
    expect((await run("--version")).out).toBe("hs 9.9.9 (abc1234)\n");
  } finally {
    for (const p of [mcp, job]) p.kill();
    server.stop(true);
  }
}, 60_000);
