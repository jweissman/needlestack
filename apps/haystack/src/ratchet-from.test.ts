// NS-450: a ratchet may read a support task's output instead of running its own command, and a gate runs that task once.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/haystack");

let env: Record<string, string> = {};
function hs(root: string, ...args: string[]) {
  const p = Bun.spawnSync(["bun", BIN, "--root", root, ...args], { cwd: root, env: { ...process.env, CI: "", HAYSTACK_TELEMETRY: "", ...env } });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

/** A repo whose support task counts its own runs in `runs` and prints `${n} pass` on stderr (as bun test does). */
async function fixture(opts: { passes?: number; baseline?: number; print?: string; extra?: string } = {}) {
  const root = await mkdtemp(join(tmpdir(), "hs-from-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  await Bun.write(join(root, "docs/register.md"), "# Register\n\n| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n");
  await Bun.write(join(root, "ratchets/passing.json"), JSON.stringify({ value: opts.baseline ?? 7 }));
  await Bun.write(
    join(root, ".haystack"),
    `[register]
sources = ["docs/register.md"]

[support.test]
command = "echo run >> runs; ${opts.print ?? `echo ' ${opts.passes ?? 7} pass' >&2; echo ' 0 fail' >&2`}"
permissions = ["repository:read"]

[ratchet.passing]
from = "repo:test"
pattern = '^\\s*(\\d+) pass'
baseline = "ratchets/passing.json"
compare = "nondecreasing"
${opts.extra ?? ""}
[gate.both]
requires = ["repo:test", "ratchets"]

[gate.ratchet_first]
requires = ["ratchets", "repo:test"]

[gate.ratchet_only]
requires = ["ratchet:passing"]
`,
  );
  const runs = async () => ((await Bun.file(join(root, "runs")).text().catch(() => "")).match(/run/g) ?? []).length;
  return { root, runs };
}

test("a gate that requires the task and a ratchet from it runs the task once", async () => {
  const f = await fixture();
  try {
    const g = hs(f.root, "gate", "both", "--verbose");
    expect(g.out).toContain("✓ ratchets");
    expect(g.code).toBe(0);
    expect(await f.runs()).toBe(1);
    // the ratchet read 7: the baseline 7 held (a nondecreasing ratchet at 7 would regress at a smaller reading)
    const r = JSON.parse(hs(f.root, "gate", "both", "--json").out.trim().split("\n").at(-1)!);
    const seen = r.outputs.evidence.observations.find((o: { id: string }) => o.id === "ratchet:passing");
    expect(seen.value.reading).toBe(7);
    expect(await f.runs()).toBe(2); // one more gate, one more run, not two
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("the ratchet may come first: the task still runs once, and the later repo requirement shares it", async () => {
  const f = await fixture();
  try {
    const g = hs(f.root, "gate", "ratchet_first");
    expect(g.code).toBe(0);
    expect(await f.runs()).toBe(1);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("a ratchet alone runs the task itself, once", async () => {
  const f = await fixture();
  try {
    const g = hs(f.root, "gate", "ratchet_only");
    expect(g.code).toBe(0);
    expect(await f.runs()).toBe(1);
    // hs ratchets outside any gate answers the same, one run
    const r = hs(f.root, "ratchets", "--run", "--verbose");
    expect(r.out).toContain("passing");
    expect(await f.runs()).toBe(2);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("a regression of the count fails the ratchet", async () => {
  const f = await fixture({ passes: 5, baseline: 7 });
  try {
    const g = hs(f.root, "gate", "both");
    expect(g.code).toBe(1);
    expect(g.out).toContain("passing fell 7 → 5, and may only rise");
    expect(g.out).toContain("passing");
    expect(await f.runs()).toBe(1);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("NS-472: a regression read from a failed task names the task's (fail) lines, in the gate and in hs ratchets", async () => {
  const f = await fixture({ baseline: 7, print: "echo '(fail) widget > bends under load' >&2; echo ' 6 pass' >&2; echo ' 1 fail' >&2; exit 1" });
  try {
    const g = hs(f.root, "gate", "ratchet_only");
    expect(g.code).toBe(1);
    expect(g.out).toContain("passing fell 7 → 6");
    expect(g.out).toContain("(fail) widget > bends under load");
    const r = JSON.parse(hs(f.root, "gate", "ratchet_only", "--json").out.trim().split("\n").at(-1)!);
    expect(JSON.stringify(r.outputs.evidence.verdicts)).toContain("repo:test failed: (fail) widget > bends under load");
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("NS-1062: what each failed test expected and got is said with it, where bun said it", async () => {
  const said = ["error: expect(received).toEqual(expected)", "-   \"src/a.ts\",", "+   undefined,", "- Expected  - 1", "      at <anonymous> (/x/lamp.test.ts:4:9)", "(fail) it lights [1.00ms]", "(fail) it hums [1.00ms]", " 5 pass", " 2 fail"];
  const f = await fixture({ baseline: 7, print: "cat said.txt >&2; exit 1" });
  try {
    await Bun.write(join(f.root, "said.txt"), `${said.join("\n")}\n`);
    for (const out of [hs(f.root, "gate", "ratchet_only").out, hs(f.root, "gate", "both").out]) {
      expect(out).toContain("repo:test failed");
      expect(out).toMatch(/\(fail\) it lights .*\n\s+error: expect\(received\)\.toEqual\(expected\) · - "src\/a\.ts", · \+ undefined, · at lamp\.test\.ts:4\n\s+\(fail\) it hums/);
    }
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("NS-1075: a refusal keeps what a failed test expected and got, and is not told by the reading of another tree", async () => {
  const { ratchetReason } = await import("./ratchet-verdict.ts");
  const { failuresOfVerdict, noteRatchets } = await import("./anatomy.ts");
  const read = (reading: number, status: string) => ({ name: "tests-of-1075", compare: "nondecreasing", baseline: 7, reading, status }) as Parameters<typeof ratchetReason>[0];
  const line = ratchetReason({ ...read(6, "regressed"), failed: { task: "repo:test", fails: ["(fail) it lights [1.00ms]", "(fail) it hums"], why: ["error: no · Expected: 1 · Received: 2", ""] } })!;
  expect(line).toBe("tests-of-1075 regressed 7 → 6 (nondecreasing); repo:test failed: (fail) it lights [1.00ms]: error: no · Expected: 1 · Received: 2 | (fail) it hums");
  noteRatchets([read(7, "held")]); // the trunk's, judged after the batch
  expect(failuresOfVerdict({ rule: "ratchets", outcome: "fails", explanation: [line] })).toEqual([{ mark: "✗", claim: line, id: "ratchet tests-of-1075" }]);
});

test("output without the pattern leaves the ratchet unknown, not failed and not holding", async () => {
  const f = await fixture({ print: "echo nothing to count" });
  try {
    const g = hs(f.root, "gate", "both", "--json");
    const r = JSON.parse(g.out.trim().split("\n").at(-1)!);
    const verdict = r.outputs.evidence.verdicts.find((v: { rule: string }) => v.rule === "ratchets");
    expect(verdict.outcome).toBe("unknown");
    expect(JSON.stringify(verdict.explanation)).toContain("no match");
    expect(g.code).not.toBe(0);
    expect(await f.runs()).toBe(1);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("fail-fast: a ratchet declared after a task runs before it (built-ins first, NS-525), and the task still ran once", async () => {
  const f = await fixture({ print: "echo ' 7 pass' >&2; exit 1" });
  try {
    await Bun.write(join(f.root, ".haystack"), (await Bun.file(join(f.root, ".haystack")).text()) + `\n[gate.fast]\nmode = "fail-fast"\nrequires = ["repo:test", "ratchets"]\n`);
    const g = hs(f.root, "gate", "fast");
    expect(g.code).toBe(1);
    expect(g.out).toContain("repo:test failed"); // the ratchet ran first and shared the task's one run
    expect(await f.runs()).toBe(1);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("a task with cache_inputs answers a later gate's ratchet from the cache without running", async () => {
  const f = await fixture({ extra: "" });
  try {
    const cfg = await Bun.file(join(f.root, ".haystack")).text();
    await Bun.write(join(f.root, ".haystack"), cfg.replace('permissions = ["repository:read"]', 'permissions = ["repository:read"]\ncache_inputs = ["src/**"]'));
    await Bun.write(join(f.root, "src/a.txt"), "a");
    Bun.spawnSync(["git", "add", "-A"], { cwd: f.root });
    Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x"], { cwd: f.root });
    expect(hs(f.root, "gate", "both").code).toBe(0);
    expect(await f.runs()).toBe(1);
    const again = hs(f.root, "gate", "both");
    expect(again.code).toBe(0);
    expect(await f.runs()).toBe(1); // cached task and its output answered the ratchet
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("lint: from needs a declared task and a pattern with exactly one capture group", async () => {
  const f = await fixture({ extra: "" });
  try {
    const cfg = await Bun.file(join(f.root, ".haystack")).text();
    await Bun.write(join(f.root, ".haystack"), cfg + `\n[ratchet.nosuch]\nfrom = "repo:nope"\npattern = '(\\d+)'\n\n[ratchet.nogroup]\nfrom = "repo:test"\npattern = '\\d+ pass'\n\n[ratchet.nopattern]\nfrom = "repo:test"\n`);
    const l = hs(f.root, "lint");
    expect(l.out).toContain("nope");
    expect(l.out).toContain("exactly one capture group");
    expect(l.out).toContain("needs a pattern");
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("NS-615: plus adds skipped tests in, so a machine that skips reads what one that runs reads", async () => {
  const extra = String.raw`plus = ['^\s*(\d+) skip']`;
  const ran = await fixture({ print: "echo ' 7 pass' >&2; echo ' 0 fail' >&2", extra });
  const skipped = await fixture({ print: "echo ' 4 pass' >&2; echo ' 3 skip' >&2; echo ' 0 fail' >&2", extra });
  try {
    const read = (f: { root: string }) => JSON.parse(hs(f.root, "gate", "ratchet_only", "--json").out.trim().split("\n").at(-1)!).outputs.evidence.observations.find((o: { id: string }) => o.id === "ratchet:passing").value.reading;
    expect(read(ran)).toBe(7);
    expect(read(skipped)).toBe(7);
  } finally {
    await rm(ran.root, { recursive: true, force: true });
    await rm(skipped.root, { recursive: true, force: true });
  }
});

test("hs ratchets and hs ci start no suite to read a number from: they say what it was, never that it holds; --run and a CI run measure (NS-836)", async () => {
  const f = await fixture({ extra: '\n[ratchet.todos]\ncommand = "echo 0"\nbaseline = "ratchets/todos.json"\ncompare = "nonincreasing"\n' });
  try {
    await Bun.write(join(f.root, ".gitignore"), "runs\n");
    await Bun.write(join(f.root, "ratchets/todos.json"), JSON.stringify({ value: 0 })); // committed, so it must be there (NS-927)
    for (const a of [["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...a], { cwd: f.root });
    const first = hs(f.root, "ratchets");
    expect(first.out).toStartWith("? ratchets");
    expect(first.out).toContain("passing was not measured");
    expect(first.out).toContain("it was never read here, and repo:test has not passed on these files; --run runs it");
    expect(first.code).not.toBe(0);
    expect(await f.runs()).toBe(0);
    const looked = hs(f.root, "measure"); // every number at once is a look too (NS-882)
    expect(looked.out).toMatch(/\? ratchet +passing .*unknown.*\n +it was never read here, and repo:test has not passed on these files/);
    expect(looked.code).not.toBe(0);
    expect(await f.runs()).toBe(0);
    expect(hs(f.root, "next").out).not.toContain("fix ");
    expect(hs(f.root, "ratchets", "--run").code).toBe(0);
    expect(await f.runs()).toBe(1);
    expect(hs(f.root, "ratchets").out).toMatch(/it was 7 \d+s ago at [0-9a-f]{7,9}, and repo:test has not passed/);
    const ci = hs(f.root, "ci", "--base", "HEAD");
    expect(ci.out).toMatch(/\| \? \| `passing` \| 7 \| 7 \| .* \| not run — it was 7/);
    expect(ci.out).toContain("`hs ci --run`");
    expect(ci.code).not.toBe(0);
    expect(await f.runs()).toBe(1);
    expect(hs(f.root, "ci", "--base", "HEAD", "--run").code).toBe(0);
    expect(await f.runs()).toBe(2);
    env = { CI: "true" };
    expect(hs(f.root, "ratchets").code).toBe(0);
    expect(hs(f.root, "ci", "--base", "HEAD").code).toBe(0);
    expect(await f.runs()).toBe(4);
  } finally {
    env = {};
    await rm(f.root, { recursive: true, force: true });
  }
});

test("a pass that is kept for the files as they are answers without a run (NS-836)", async () => {
  const f = await fixture();
  try {
    const at = join(f.root, ".haystack");
    await Bun.write(at, (await Bun.file(at).text()).replace('permissions = ["repository:read"]', 'permissions = ["repository:read"]\ncache_inputs = ["src/**"]'));
    await Bun.write(join(f.root, "src/a.ts"), "1\n");
    expect(hs(f.root, "ratchets", "--run").code).toBe(0);
    expect(hs(f.root, "ratchets").code).toBe(0);
    expect(await f.runs()).toBe(1);
    await Bun.write(join(f.root, "src/a.ts"), "2\n");
    expect(hs(f.root, "ratchets").code).not.toBe(0);
    expect(await f.runs()).toBe(1);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("a script or an agent that waits for a task is told which, once it has waited; what is quick says nothing (NS-954)", async () => {
  const f = await fixture({ print: "[ ! -e slow ] || sleep 2.5; echo ' 7 pass'" });
  try {
    expect(hs(f.root, "verify").out).not.toContain("running repo:test");
    await Bun.write(join(f.root, "slow"), "");
    expect(hs(f.root, "verify").out).toMatch(/hs: running repo:test \(.*to read ratchet/);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});

test("hs verify does not keep a person waiting for a suite: it runs in the background, unknown until it is done, and one that failed says so and is not begun again (NS-932)", async () => {
  const f = await fixture({ print: "while [ -e hold ]; do sleep 0.05; done; echo ' 7 pass'; [ ! -e bad ] || { echo '(fail) the lamp flickers'; exit 1; }" });
  const until = async (done: () => boolean) => { for (let k = 0; k < 200 && !done(); k++) await Bun.sleep(50); };
  const job = () => { try { return JSON.parse(readFileSync(join(f.root, ".git/haystack/later/test.json"), "utf8")); } catch { return {}; } };
  try {
    const at = join(f.root, ".haystack");
    await Bun.write(at, (await Bun.file(at).text()).replace('permissions = ["repository:read"]', 'permissions = ["repository:read"]\ncache_inputs = ["src/**"]'));
    await Bun.write(join(f.root, "src/a.ts"), "1\n");
    await Bun.write(join(f.root, "hold"), "");
    const first = hs(f.root, "verify", "--background");
    expect(first.code).toBe(1);
    expect(first.out).toStartWith("? verify");
    expect(first.out).toContain("repo:test runs in the background now: how long it takes is not known here; ask again, with hs verify");
    expect(first.out).not.toContain("--run");
    expect(first.out).not.toContain("a check broke");
    await until(() => existsSync(join(f.root, "runs")));
    await Bun.write(join(f.root, "src/a.ts"), "2\n");
    expect(hs(f.root, "verify", "--background").out).toMatch(/repo:test has run in the background for \d+s, on files that have changed since/);
    await Bun.write(join(f.root, "src/a.ts"), "1\n");
    expect(hs(f.root, "verify", "--background").out).toMatch(/repo:test has run in the background for \d+s: /);
    expect(await f.runs()).toBe(1);

    await rm(join(f.root, "hold"));
    await until(() => job().ended);
    expect(job()).toMatchObject({ code: 0 });
    const done = hs(f.root, "verify", "--background");
    expect([done.code, done.out.includes("background")]).toEqual([0, false]);
    expect(await f.runs()).toBe(1);

    // One that is known to be quick is not put off.
    await Bun.write(join(f.root, "src/a.ts"), "3\n");
    expect(job().took).toBeLessThan(5000);
    expect(hs(f.root, "verify", "--background").code).toBe(0);
    expect(await f.runs()).toBe(2);

    // The same by the other way in: a gate.verify that requires the task itself.
    await Bun.write(join(f.root, "src/a.ts"), "4\n");
    await Bun.write(join(f.root, "bad"), "");
    await Bun.write(at, `${await Bun.file(at).text()}\n[gate.verify]\nrequires = ["repo:test", "lint"]\n`);
    await Bun.write(join(f.root, ".git/haystack/later/test.json"), JSON.stringify({ ...job(), took: 60_000 }));
    const gated = hs(f.root, "verify", "--background");
    expect(gated.out).toContain("repo:test runs in the background now: check back in about 1m00s, with hs verify");
    expect([gated.code, gated.out[0]]).toEqual([1, "?"]);
    await until(() => job().ended);
    await Bun.write(join(f.root, ".git/haystack/later/test.json"), JSON.stringify({ ...job(), took: 60_000 }));
    const bad = hs(f.root, "verify", "--background");
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("(fail) the lamp flickers");
    expect(bad.out).toMatch(/repo:test ended \d+s ago without a pass on these files/);
    expect(await f.runs()).toBe(3);

    // A script gets its answer: it waits, and nothing is left running.
    await rm(join(f.root, "bad"));
    expect(hs(f.root, "verify").code).toBe(0);
    expect(await f.runs()).toBe(4);
  } finally {
    await rm(join(f.root, "hold"), { force: true });
    await rm(f.root, { recursive: true, force: true });
  }
}, 20_000);
