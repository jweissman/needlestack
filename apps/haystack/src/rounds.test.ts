// NS-1170: a long check says what it has after each round, and one that is stopped answers with it.
import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dealt, type Ran } from "./proofs.ts";
import { inRounds, passAlone, round } from "./rounds.ts";

const ran = (failed: string[]) => ({ failed, ms: 1000, said: [] }) as unknown as Ran;

test("a round has what failed last and what is cheapest, as much as fits; the first is short, and what is too dear for any runs by itself", () => {
  const ms = new Map([["a", 5000], ["b", 9000], ["c", 14_000], ["d", 90_000]]);
  expect(round(["a", "b", "c", "d"], ms, new Set(), 0, 1)).toEqual(["a", "b"]);
  expect(round(["a", "b", "c", "d"], ms, new Set(["c"]), 0, 1)).toEqual(["c"]);
  expect(round(["a", "b", "c", "d"], ms, new Set(), 2, 1)).toEqual(["a", "b", "c"]);
  expect(round(["d"], ms, new Set(), 2, 1)).toEqual(["d"]);
  // With no time kept of any, a round is not one spec for each worker.
  expect(round(Array.from({ length: 40 }, (_, i) => `${i}`), new Map(), new Set(), 0, 2).length).toBe(14);
});

test("each round is told of but the last, and a short check is one run", async () => {
  const lines: string[] = [];
  const o = { ms: new Map([["a", 15_000], ["b", 20_000]]), failed: new Set<string>(), workers: 1, say: (l: string) => lines.push(l) };
  const asked: string[][] = [];
  const go = async (some: string[]) => (asked.push(some), ran(some.includes("a") ? ["a"] : []));
  expect(await inRounds(["a", "b"], go, { ...o, long: true })).toEqual({ done: ["a", "b"], left: [], ran: { failed: ["a"], ms: 2000, said: [] } });
  expect([asked, lines]).toEqual([[["a"], ["b"]], ["  › 1 of 2 specs, 1 s · 1 failed: a"]]);
  asked.length = 0;
  await inRounds(["a", "b"], go, { ...o, long: false });
  expect(asked).toEqual([["a", "b"]]);
});

test("hs check that is stopped says what it found and what it did not reach, keeps it, and goes on from there", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-rounds-")));
  try {
    const names = Array.from({ length: 12 }, (_, i) => `s${i}`);
    writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[assess]\ntimings = "times.json"\n');
    writeFileSync(join(root, "r.md"), "| id | what | kind | state | capability |\n|---|---|---|---|---|\n| A-1 | light | requirement | closed | lamp |\n");
    writeFileSync(join(root, "a.md"), `# A\n\n## I. House\n\n- \`lamp\` Lamp\n${[...names, "slow"].map((n) => `  - pin: ${n} holds → ${n}.test.ts › ${n}\n`).join("")}`);
    writeFileSync(join(root, "times.json"), JSON.stringify({ ...Object.fromEntries(names.map((n) => [`${n}.test.ts`, 0.1])), "slow.test.ts": 200 }));
    writeFileSync(join(root, "lib.ts"), "export const one = 1;\n");
    for (const n of names) writeFileSync(join(root, `${n}.test.ts`), `import { expect, test } from "bun:test";\nimport { one } from "./lib.ts";\ntest("${n}", () => expect(one).toBe(${n === "s3" ? 2 : 1}));\n`);
    writeFileSync(join(root, "slow.test.ts"), 'import { test } from "bun:test";\nimport { one } from "./lib.ts";\ntest("slow", () => Bun.sleep(process.env.QUICK ? one : 50_000), 60_000);\n');
    for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "one"]]) Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
    writeFileSync(join(root, "lib.ts"), "export const one = 1; // changed\n");
    const check = (env: Record<string, string>, ...more: string[]) => Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "check", "--changed", ...more], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", COLUMNS: "200", HAYSTACK_OFFLINE: "1", HAYSTACK_SLOTS_DIR: join(root, ".git/slots"), ...env } });
    const p = check({ QUICK: "" });
    let said = "";
    const began = Date.now();
    for await (const some of p.stderr.pipeThrough(new TextDecoderStream())) if (!said.includes("12 of 13") && (said += some).includes("12 of 13")) p.kill("SIGTERM");
    const page = await new Response(p.stdout).text();
    expect(said).toMatch(/12 of 13 specs, \d+ s · 1 failed: s3\.test\.ts/);
    expect(await p.exited).toBe(1);
    expect(page).toContain("s3 holds");
    expect(page).toContain("1 spec had not run when this was stopped, so 1 promise was not looked at: hs check --changed goes on from here");
    expect(Date.now() - began).toBeLessThan(40_000); // not the slow one's end
    // What ran is kept: only what failed and what was not reached is left to run.
    const rest = JSON.parse(await new Response(check({ QUICK: "1" }, "--json").stdout).text());
    expect([rest.stopped, rest.specs.run, rest.specs.failed, rest.specs.left]).toEqual([undefined, 2, ["s3.test.ts"], []]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

test("a spec that failed on a busy machine is run once by itself, and is no red where it then passes; nothing is asked on a quiet one (NS-1171)", async () => {
  const asked: unknown[] = [];
  const go = async (some: string[], o: object) => (asked.push([some, o]), ran(["b"]));
  const ms = new Map([["a", 1000], ["b", 1000], ["long", 40_000]]);
  expect(await passAlone(["a", "b"], ms, 1.7, go)).toEqual(["a"]);
  expect(asked).toEqual([[["a", "b"], { workers: 1, round: true }]]);
  for (const [failed, load] of [[["a"], 0.9], [[], 3], [["long"], 3], [["1", "2", "3", "4", "5", "6", "7"], 3]] as [string[], number][]) expect(await passAlone(failed, ms, load, go)).toEqual([]);
  expect(await passAlone(["a", "b"], ms, 3, go, 1500)).toEqual([]);
  expect(asked).toHaveLength(1);
});

test("few specs that take long get a process each, and few that are quick share one (NS-1170)", () => {
  const costs = (ms: number) => Object.fromEntries(["a", "b", "c", "d"].map((s) => [s, { ms }]));
  expect(dealt(costs(60_000), ["a", "b", "c", "d"], 6)).toEqual([["a"], ["b"], ["c"], ["d"]]);
  expect(dealt(costs(100), ["a", "b", "c", "d"], 6)).toHaveLength(1);
  expect(dealt(costs(60_000), ["a", "b", "c", "d"], 2)).toHaveLength(2);
});
