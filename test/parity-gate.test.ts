// The landing gate includes hs/hsr parity (NS-420), and the support task says unknown, not pass, when it cannot look.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { readHaystackConfig } from "../packages/protocol/src/config.ts";
import { elsewhere, NEED_HSR, parityGate, UNKNOWN, type GateIO } from "../scripts/parity-gate.ts";

const root = join(import.meta.dir, "..");

function io(codes: (argv: string[]) => number, cargo = true) {
  const ran: string[][] = [];
  const log: string[] = [];
  const stub: GateIO = { cargo: () => cargo, run: async (argv) => (ran.push(argv), { code: codes(argv), out: "" }), log: (l) => log.push(l) };
  return { stub, ran, log };
}

test("[gate.land] requires repo:parity, which runs the parity gate script", async () => {
  const config = await readHaystackConfig(root);
  expect(config.gate?.land?.requires).toContain("repo:parity");
  expect(config.support?.parity?.command).toBe("bun scripts/parity-gate.ts");
});

test("the parity gate builds hsr, then runs the kernel suite and porcelain against it", async () => {
  const { stub, ran } = io(() => 0);
  expect(await parityGate("/r", stub)).toBe(0);
  expect(ran.map((a) => a.slice(1).join(" "))).toEqual([
    "build --release -q",
    "scripts/conformance.ts --bin /r/target/release/hsr",
    "scripts/parity.ts --suite --b /r/target/release/hsr kernel",
    "scripts/parity.ts --porcelain /r/target/release/hsr",
    "scripts/native-guard.ts /r/target/release/hsr",
    `test --timeout 60000 ${NEED_HSR.join(" ")}`,
    "scripts/speed.ts /r/target/release/hsr",
  ]);
});

test("the parity gate fails when one suite fails, and still runs the other", async () => {
  for (const bad of ["--suite", "--porcelain"]) {
    const { stub, ran, log } = io((argv) => (argv.includes(bad) ? 1 : 0));
    expect(await parityGate("/r", stub)).toBe(1);
    expect(ran).toHaveLength(7);
    expect(log.at(-1)).toContain("FAILED");
  }
  const guard = io((argv) => (argv.some((a) => a.includes("native-guard")) ? 1 : 0)); // NS-632
  expect(await parityGate("/r", guard.stub)).toBe(1);
  expect(guard.log.at(-1)).toContain("native reads");
});

test("a native command that is handed over, or slower than its hand-over, fails the gate, and it is timed when nothing else runs (NS-1037)", async () => {
  let now = 0;
  const log: string[] = [];
  const run = async (argv: string[]) => {
    const timed = argv[1] === "scripts/speed.ts";
    if (timed) expect(now).toBe(0);
    now++;
    await Bun.sleep(5);
    now--;
    return timed ? { code: 1, out: "✗ census 3000      lint --json   hand-over 93 ms  native 117 ms\n" } : { code: 0, out: "" };
  };
  expect(await parityGate("/r", { cargo: () => true, run, log: (l) => log.push(l) })).toBe(1);
  expect(log.filter((l) => l.startsWith("(fail)"))).toEqual(["(fail) native speed: census 3000 lint --json hand-over 93 ms native 117 ms"]);
});

test("once hsr is built its parts run side by side, and what failed is told in their order, not that of their ends (NS-1002)", async () => {
  let [now, most] = [0, 0];
  const log: string[] = [];
  const run = async (argv: string[]) => {
    most = Math.max(most, ++now);
    const kernel = argv.includes("--suite");
    await Bun.sleep(kernel ? 30 : 5); // the first to fail ends last
    now--;
    if (argv[1] === "build") expect(most).toBe(1);
    return { code: kernel || argv.includes("--porcelain") ? 1 : 0, out: kernel ? "✗ orchard 1 of 2\n" : "✗ stats 3 of 4\n" };
  };
  expect(await parityGate("/r", { cargo: () => true, run, log: (l) => log.push(l) })).toBe(1);
  expect(most).toBe(5);
  expect(log.filter((l) => l.startsWith("(fail)"))).toEqual(["(fail) kernel parity: orchard 1 of 2", "(fail) porcelain parity: stats 3 of 4"]);
});

test("a build that fails compares nothing; no cargo is unknown (distinct code), never a pass", async () => {
  const broke = io((argv) => (argv[1] === "build" ? 101 : 0));
  expect(await parityGate("/r", broke.stub)).toBe(1);
  expect(broke.ran).toHaveLength(1);
  const none = io(() => 0, false);
  expect(await parityGate("/r", none.stub)).toBe(UNKNOWN);
  expect(none.ran).toHaveLength(0);
  expect(none.log.join("\n")).toContain("unknown");
});

test("a failed comparison names its cases on (fail) lines, which a gate keeps however much passes after them (NS-703)", async () => {
  const said: string[] = [];
  const suite = "✓ orchard        24 of 24\n✗ widget-repo    23 of 24\n    not compared: ratchet:t (reads x)\n    notes {\"all\":true}: $.result.total: 1 ≠ 2\n✓ needlestack    24 of 24\n";
  const run = async (argv: string[]) => (argv.includes("--suite") ? { code: 1, out: suite } : { code: 0, out: "" });
  expect(await parityGate("/r", { cargo: () => true, run, log: (l) => said.push(l) })).toBe(1);
  expect(said).toContain('(fail) kernel parity: widget-repo 23 of 24: notes {"all":true}: $.result.total: 1 ≠ 2');
  expect(said.filter((l) => l.startsWith("(fail)"))).toHaveLength(1);
});

test("every test file that skips itself without hsr is run by the parity gate, which CI's hsr job runs (NS-704)", async () => {
  const need: string[] = [];
  for await (const f of new Bun.Glob("{apps,packages,scripts,test}/**/*.test.ts").scan({ cwd: root })) {
    if (f.includes("node_modules")) continue;
    if (/skipIf\(!built\)/.test(await Bun.file(join(root, f)).text()) && f !== "test/parity-gate.test.ts") need.push(f);
  }
  expect(need.sort()).toEqual([...NEED_HSR].sort());
  // And a change to one of them is a change to what the gate's kept pass covers.
  const inputs = (await readHaystackConfig(root)).support?.parity?.cache_inputs ?? [];
  const out = inputs.filter((g) => g.startsWith("!")).map((g) => new Bun.Glob(g.slice(1)));
  for (const f of NEED_HSR) expect(out.some((g) => g.match(f))).toBe(false);
});

test("a folder left out of a gate's key holds nothing git tracks, so no change in a commit is hidden from it (NS-701)", async () => {
  const support = (await readHaystackConfig(root)).support ?? {};
  const tracked = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: root }).stdout.toString().split("\0").filter(Boolean);
  expect(tracked.length).toBeGreaterThan(0);
  for (const task of ["test", "parity"]) {
    const folders = (support[task]?.cache_inputs ?? []).filter((g) => /^![^*{]+\/\*\*$/.test(g)).map((g) => g.slice(1, -2));
    expect(folders).toContain(".claude/");
    expect(tracked.filter((f) => folders.some((d) => f.startsWith(d)))).toEqual([]);
  }
});

test("the one tracked file left out of the suite's key is the count its own pass gives, and no test reads it (NS-719)", async () => {
  const count = "ratchets/tests_haystack.json";
  const config = await readHaystackConfig(root);
  const files = (config.support?.test?.cache_inputs ?? []).filter((g) => /^!/.test(g) && !g.endsWith("/**"));
  expect(files).toEqual([`!${count}`]);
  expect(config.ratchet?.tests_haystack).toMatchObject({ from: "repo:test", baseline: count });
  const readers = Bun.spawnSync(["git", "grep", "-lF", "tests_haystack.json", "--", "*.ts"], { cwd: root }).stdout.toString().split("\n").filter(Boolean);
  expect(readers).toEqual(["test/parity-gate.test.ts"]);
});

test("CI runs the land gate, and the parity it requires once, by this script in the job that builds hsr (NS-27)", async () => {
  const yml = Bun.YAML.parse(await Bun.file(join(root, ".github/workflows/haystack.yml")).text()) as { jobs: Record<string, { steps: { run?: string; env?: Record<string, string> }[] }> };
  const steps = (job: string) => yml.jobs[job]!.steps;
  const gate = steps("haystack").find((s) => s.run === "bun bin/hs gate land --pure")!;
  expect(gate.env).toEqual({ HS_PARITY_JOB: "hsr" });
  expect(steps("hsr").map((s) => s.run)).toContain("bun scripts/parity-gate.ts");
  expect(steps("hsr").some((s) => s.env?.HS_PARITY_JOB)).toBe(false);
  expect(steps("hsr").filter((s) => s.run?.includes("scripts/speed.ts"))).toEqual([]); // the gate times them (NS-1037)
  expect(elsewhere({ ...gate.env, GITHUB_ACTIONS: "true" })).toContain("the hsr job");
  expect(elsewhere(gate.env!)).toBeUndefined(); // a name left in someone's shell skips nothing
  expect(elsewhere({})).toBeUndefined();
});
