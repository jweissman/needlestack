// NS-450 acceptance, from a second hand: a ratchet that declares `from = "<support task>"` and a `pattern` reads that
// task's output, so a gate run (and a plain `hs ratchets`) runs the task once. Driven only through `hs` as a subprocess.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HS, run, type Result } from "./harness";

const REPO = new URL("..", import.meta.url).pathname;
const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

interface Opts {
  /** Shell body of the support task after it has logged its run. Default: print "N pass" where N is `count`. */
  body?: string;
  count?: number;
  baseline?: number;
  extra?: string; // appended to the task table
  gate?: string; // the rest of [gate.g]
  config?: string; // replaces everything after the task
}

/** A throwaway git repo whose support task `t` appends a line to runs.log each time it runs. */
async function repo(o: Opts = {}) {
  const root = mkdtempSync(join(tmpdir(), "ns450-"));
  roots.push(root);
  mkdirSync(join(root, "ratchets"));
  mkdirSync(join(root, "docs"));
  await Bun.write(join(root, "ratchets/t.json"), JSON.stringify({ value: o.baseline ?? 5 }) + "\n");
  await Bun.write(join(root, "ratchets/u.json"), JSON.stringify({ value: o.baseline ?? 5 }) + "\n");
  await Bun.write(join(root, "docs/register.md"), "# Register\n\n| id | title | state | priority |\n|---|---|---|---|\n| X-1 | thing | open | P3 |\n");
  await Bun.write(join(root, "input.txt"), "one\n");
  const body = o.body ?? `echo "  ${o.count ?? 5} pass"; echo "  0 fail" >&2`;
  await Bun.write(
    join(root, ".haystack"),
    `[register]
sources = ["docs/register.md"]

[support.t]
command = "echo x >> runs.log; ${body.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"
permissions = ["repository:read"]
${o.extra ?? ""}
${
  o.config ??
  `[ratchet.tests]
from = "repo:t"
pattern = '^\\s*(\\d+) pass'
baseline = "ratchets/t.json"
compare = "nondecreasing"

[gate.g]
${o.gate ?? 'requires = ["repo:t", "ratchets"]'}
`
}`,
  );
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=e@x.invalid", "-c", "user.name=e", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  const postbox = mkdtempSync(join(tmpdir(), "ns450-pb-"));
  roots.push(postbox);
  const hs = (...args: string[]): Promise<Result> =>
    run([process.execPath, HS, "--root", root, ...args], root, { HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: postbox });
  const runs = async () => {
    const f = Bun.file(join(root, "runs.log"));
    return (await f.exists()) ? (await f.text()).split("\n").filter(Boolean).length : 0;
  };
  return { root, hs, runs, write: (p: string, t: string) => Bun.write(join(root, p), t) };
}

/** The ratchet entries of a `--json` run's receipt (the stream is one JSON object per line). */
function ratchetsOf(r: Result): any[] {
  const lines = r.stdout.split("\n").filter((l) => l.startsWith("{"));
  const receipt = lines.map((l) => JSON.parse(l)).find((x) => x.type === "receipt");
  if (!receipt) throw new Error(`no receipt:\n${r.stdout}\n${r.stderr}`);
  return receipt.outputs.ratchets;
}

describe("a gate that requires the task and ratchets", () => {
  for (const mode of ["collect", "fail-fast"]) {
    for (const order of [`"repo:t", "ratchets"`, `"ratchets", "repo:t"`]) {
      test(`${mode}, requires [${order}]: the task runs once and the ratchet reads its number`, async () => {
        const r = await repo({ count: 7, gate: `mode = "${mode}"\nrequires = [${order}]` });
        const g = await r.hs("gate", "g");
        expect(g.code).toBe(0);
        expect(await r.runs()).toBe(1);
        // The reading was the printed 7, not some second run's or a default.
        const j = await r.hs("ratchets", "--run", "--json");
        expect(ratchetsOf(j)[0].reading).toBe(7);
      });
    }
  }

  test("a regression below the baseline fails the gate and names the ratchet", async () => {
    const r = await repo({ count: 4, baseline: 5 });
    const g = await r.hs("gate", "g");
    expect(g.code).not.toBe(0);
    expect(g.stdout + g.stderr).toMatch(/tests/);
    expect(g.stdout + g.stderr).toMatch(/fell 5 → 4/);
    expect(await r.runs()).toBe(1);
  });

  test("a reading equal to the baseline holds", async () => {
    const r = await repo({ count: 5, baseline: 5 });
    expect((await r.hs("gate", "g")).code).toBe(0);
  });

  test("a reading above the baseline holds", async () => {
    const r = await repo({ count: 9, baseline: 5 });
    expect((await r.hs("gate", "g")).code).toBe(0);
  });

  test("a regression names the ratchet in fail-fast mode too (task first)", async () => {
    const r = await repo({ count: 1, gate: 'mode = "fail-fast"\nrequires = ["repo:t", "ratchets"]' });
    const g = await r.hs("gate", "g");
    expect(g.code).not.toBe(0);
    expect(g.stdout + g.stderr).toMatch(/tests/);
    expect(await r.runs()).toBe(1);
  });

  test("output with no match leaves the ratchet unknown: not holding, not a number", async () => {
    const r = await repo({ body: 'echo "all green"' });
    const g = await r.hs("gate", "g");
    expect(g.code).not.toBe(0);
    expect(g.stdout + g.stderr).toMatch(/could not be (judged|measured)/);
    expect(await r.runs()).toBe(1);
    const j = await r.hs("ratchets", "--run", "--json");
    const t = ratchetsOf(j)[0];
    expect(t.verdict).toBe("unknown");
    expect(t.verdict).not.toBe("holds");
    expect(t.reading ?? null).toBeNull();
  });

  test("the last match is the reading", async () => {
    const r = await repo({ body: 'echo "  3 pass"; echo "  8 pass"' });
    const j = await r.hs("ratchets", "--run", "--json");
    expect(ratchetsOf(j)[0].reading).toBe(8);
  });

  test("a match on stderr counts: stdout and stderr are read together", async () => {
    const r = await repo({ body: 'echo "  6 pass" >&2' });
    expect(ratchetsOf(await r.hs("ratchets", "--run", "--json"))[0].reading).toBe(6);
  });

  test("a failing task that still prints a count: the task's own requirement fails, it ran once", async () => {
    const r = await repo({ body: 'echo "  9 pass"; exit 1' });
    const g = await r.hs("gate", "g");
    expect(g.code).not.toBe(0);
    expect(g.stdout + g.stderr).toMatch(/repo:t/);
    expect(await r.runs()).toBe(1);
    // The ratchet still read the count, so it did not hide behind the failure as unknown.
    const j = await r.hs("ratchets", "--run", "--json");
    expect(ratchetsOf(j)[0].reading).toBe(9);
  });

  test("a failing task in a gate where ratchets would pass: the gate still fails", async () => {
    const r = await repo({ body: 'echo "  9 pass"; exit 1', gate: 'mode = "fail-fast"\nrequires = ["ratchets", "repo:t"]' });
    const g = await r.hs("gate", "g");
    expect(g.code).not.toBe(0);
    expect(await r.runs()).toBe(1);
  });

  test("two ratchets reading the task with different patterns share one run", async () => {
    const config = `[ratchet.tests]
from = "repo:t"
pattern = '^\\s*(\\d+) pass'
baseline = "ratchets/t.json"
compare = "nondecreasing"

[ratchet.failures]
from = "repo:t"
pattern = '^\\s*(\\d+) fail'
baseline = "ratchets/u.json"
compare = "nonincreasing"

[gate.g]
requires = ["repo:t", "ratchets"]
`;
    const r = await repo({ config, count: 6, baseline: 5 });
    const g = await r.hs("gate", "g");
    expect(await r.runs()).toBe(1);
    expect(g.code).toBe(0);
    const rs = ratchetsOf(await r.hs("ratchets", "--run", "--json"));
    expect(rs.find((x) => x.name === "tests").reading).toBe(6);
    expect(rs.find((x) => x.name === "failures").reading).toBe(0);
  });

  test("two ratchets, gate asks for ratchets only: still one run", async () => {
    const config = `[ratchet.tests]
from = "repo:t"
pattern = '^\\s*(\\d+) pass'
baseline = "ratchets/t.json"
compare = "nondecreasing"

[ratchet.failures]
from = "repo:t"
pattern = '^\\s*(\\d+) fail'
baseline = "ratchets/u.json"
compare = "nonincreasing"

[gate.g]
requires = ["ratchets"]
`;
    const r = await repo({ config, count: 6, baseline: 5 });
    expect((await r.hs("gate", "g")).code).toBe(0);
    expect(await r.runs()).toBe(1);
  });

  test("a gate that names the ratchet singly (ratchet: tests) with the task also runs the task once", async () => {
    const r = await repo({ gate: 'requires = ["ratchet: tests", "repo:t"]' });
    expect((await r.hs("gate", "g")).code).toBe(0);
    expect(await r.runs()).toBe(1);
  });

  test("each gate run runs the task once more (no cache declared): two runs, two executions", async () => {
    const r = await repo();
    await r.hs("gate", "g");
    await r.hs("gate", "g");
    expect(await r.runs()).toBe(2);
  });
});

describe("outside a gate", () => {
  test("`hs ratchets --run` alone runs the task once", async () => {
    const r = await repo();
    const out = await r.hs("ratchets", "--run");
    expect(out.code).toBe(0);
    expect(await r.runs()).toBe(1);
  });

  test("`hs ratchets --run --json` alone runs the task once", async () => {
    const r = await repo();
    await r.hs("ratchets", "--run", "--json");
    expect(await r.runs()).toBe(1);
  });

  test("`hs ratchets --run` with two readers of the task runs it once", async () => {
    const config = `[ratchet.tests]
from = "repo:t"
pattern = '^\\s*(\\d+) pass'
baseline = "ratchets/t.json"
compare = "nondecreasing"

[ratchet.failures]
from = "repo:t"
pattern = '^\\s*(\\d+) fail'
baseline = "ratchets/u.json"
compare = "nonincreasing"
`;
    const r = await repo({ config });
    await r.hs("ratchets", "--run");
    expect(await r.runs()).toBe(1);
  });

  test("`hs verify` runs the task at most once", async () => {
    const r = await repo();
    await r.hs("verify");
    expect(await r.runs()).toBeLessThanOrEqual(1);
  });

  test("`hs ratchets` below baseline exits nonzero", async () => {
    const r = await repo({ count: 2 });
    expect((await r.hs("ratchets", "--run")).code).not.toBe(0);
  });
});

describe("lint", () => {
  const ratchet = (body: string) => `[ratchet.tests]\n${body}\nbaseline = "ratchets/t.json"\ncompare = "nondecreasing"\n`;
  async function lintOf(config: string) {
    const r = await repo({ config });
    const l = await r.hs("lint");
    return { code: l.code, text: l.stdout + l.stderr };
  }

  test("a clean declaration lints without an error about the ratchet", async () => {
    const l = await lintOf(ratchet(`from = "repo:t"\npattern = '(\\d+) pass'`));
    expect(l.text).not.toMatch(/ratchet/i);
    expect(l.code).toBe(0);
  });

  test("`from` naming an undeclared task is an error", async () => {
    const l = await lintOf(ratchet(`from = "repo:nope"\npattern = '(\\d+) pass'`));
    expect(l.code).not.toBe(0);
    expect(l.text).toMatch(/nope|tests/);
  });

  test("a pattern without a capture group is an error", async () => {
    const l = await lintOf(ratchet(`from = "repo:t"\npattern = '\\d+ pass'`));
    expect(l.code).not.toBe(0);
    expect(l.text).toMatch(/capture|group|pattern/i);
  });

  test("a pattern with two capture groups is an error", async () => {
    const l = await lintOf(ratchet(`from = "repo:t"\npattern = '(\\d+) (pass)'`));
    expect(l.code).not.toBe(0);
    expect(l.text).toMatch(/capture|group|pattern/i);
  });

  test("`from` together with `command` is an error", async () => {
    const l = await lintOf(ratchet(`from = "repo:t"\npattern = '(\\d+) pass'\ncommand = "echo 3"`));
    expect(l.code).not.toBe(0);
    expect(l.text).toMatch(/command|from/i);
  });

  test("`from` without a pattern is an error", async () => {
    const l = await lintOf(ratchet(`from = "repo:t"`));
    expect(l.code).not.toBe(0);
  });

  test("an invalid regular expression is an error", async () => {
    const l = await lintOf(ratchet(`from = "repo:t"\npattern = '(\\d+'`));
    expect(l.code).not.toBe(0);
  });
});

describe("cache_inputs on the task", () => {
  const cached = { extra: 'cache_inputs = ["input.txt"]' };

  test("unchanged inputs: a second gate run does not run the task, and the ratchet still reads", async () => {
    const r = await repo({ ...cached, count: 7 });
    expect((await r.hs("gate", "g")).code).toBe(0);
    expect(await r.runs()).toBe(1);
    const g2 = await r.hs("gate", "g");
    expect(g2.code).toBe(0);
    expect(await r.runs()).toBe(1);
    const rs = ratchetsOf(await r.hs("ratchets", "--run", "--json"));
    expect(rs[0].reading).toBe(7);
  });

  test("the cached read still judges a regression", async () => {
    const r = await repo({ ...cached, count: 3, baseline: 5 });
    expect((await r.hs("gate", "g")).code).not.toBe(0);
    const g2 = await r.hs("gate", "g");
    expect(g2.code).not.toBe(0);
    expect(g2.stdout + g2.stderr).toMatch(/tests/);
  });

  test("changing an input file reruns the task", async () => {
    const r = await repo(cached);
    await r.hs("gate", "g");
    await r.write("input.txt", "two\n");
    expect((await r.hs("gate", "g")).code).toBe(0);
    expect(await r.runs()).toBe(2);
  });

  test("--fresh runs the task anyway", async () => {
    const r = await repo(cached);
    await r.hs("gate", "g");
    await r.hs("gate", "g", "--fresh");
    expect(await r.runs()).toBe(2);
  });

  test("a failing run is not cached: the next gate runs it again", async () => {
    const r = await repo({ ...cached, body: 'echo "  9 pass"; exit 1' });
    await r.hs("gate", "g");
    await r.hs("gate", "g");
    expect(await r.runs()).toBe(2);
  });
});

describe("needlestack's own configuration", () => {
  test("tests_haystack reads from repo:test with a one-group pattern, and has no command", async () => {
    const r = await run([process.execPath, HS, "--root", REPO, "ratchets", "--help"], REPO, {});
    expect(r.code).toBe(0); // the CLI answers; nothing is run
    const cfg = await Bun.file(join(REPO, ".haystack")).text();
    const block = /\[ratchet\.tests_haystack\]([\s\S]*?)(?=\n\[|$)/.exec(cfg)?.[1] ?? "";
    expect(block).toMatch(/^from\s*=\s*"repo:test"/m);
    expect(block).toMatch(/^pattern\s*=/m);
    expect(block).not.toMatch(/^command\s*=/m);
    expect(cfg).toMatch(/\[support\.test\]/);
    // The land gate asks for repo:test and ratchets.
    const land = /\[gate\.land\]([\s\S]*?)(?=\n\[|$)/.exec(cfg)?.[1] ?? "";
    expect(land).toMatch(/"repo:test"/);
    expect(land).toMatch(/"ratchets"/);
  });

  test("`hs lint` in needlestack finds no ratchet problem", async () => {
    const r = await run([process.execPath, HS, "--root", REPO, "lint"], REPO, {});
    expect(r.stdout + r.stderr).not.toMatch(/tests_haystack/);
  });
});
