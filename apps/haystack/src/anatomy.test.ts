// NS-484: a failure says the claim, the reason and where (docs/design/2026-12-11-output.md §2).
import { expect, test } from "bun:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinReason } from "./pin-verdict.ts";
import { failureLines, failuresOf, verdictWords } from "./anatomy.ts";

const BIN = join(import.meta.dir, "../../../bin/haystack");

function hs(root: string, ...args: string[]) {
  const p = Bun.spawnSync(["bun", BIN, "--root", root, ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "", HAYSTACK_RUNNER: "local:scene", NO_COLOR: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

/** The orchard example, copied: a shop whose feature list names a test for every claim. */
async function orchard() {
  const root = await mkdtemp(join(tmpdir(), "hs-anatomy-"));
  await cp(join(import.meta.dir, "../../../examples/orchard"), root, { recursive: true });
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  return root;
}

test("a failing verify leads with a count, then the claim, a reason clause and the ID, and ends on one trailer line", async () => {
  const root = await orchard();
  try {
    const test = join(root, "test/basket.test.ts");
    await Bun.write(test, (await Bun.file(test).text()).replace("a dozen of one fruit is a tenth off", "a dozen is renamed"));
    const r = hs(root, "verify");
    expect(r.code).toBe(1);
    const lines = r.out.trimEnd().split("\n");
    expect(lines[0]).toBe("✗ verify: 1 thing no longer holds");
    expect(r.out).toContain("✗ a dozen is a tenth off");
    expect(r.out).toContain("(pin price/a-dozen-is-a-tenth-off)");
    expect(r.out).toContain('its test is gone: test/basket.test.ts › a dozen of one fruit is a tenth off');
    // The product being wrong is the default and needs no label; the progress line is not shown on a fast run.
    expect(r.out).not.toContain("why:");
    expect(r.out).not.toContain("› verify");
    expect(r.out).not.toContain("does not hold");
    expect(r.out).toContain("  next: hs check price");
    // The trailer is one line, last, and the digest is not on the terminal.
    expect(lines.at(-1)).toMatch(/^at \S+ on local:scene · hs \S+ · \d+\.\ds$/);
    expect(r.out.match(/^at /gm)?.length).toBe(1);
    expect(r.out).not.toContain("sha256");
    // --json is unchanged: the same verdict's words, the digest in the receipt.
    const j = hs(root, "verify", "--json").out.trim().split("\n");
    const receipt = JSON.parse(j.at(-1)!);
    expect(receipt.capability.version).toMatch(/^sha256:/);
    expect(receipt.outputs.failures).toEqual(["pin: price/a-dozen-is-a-tenth-off does not hold"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a ratchet that rose says so with its numbers; pins and ratchets share the render", async () => {
  const root = await orchard();
  try {
    const f = join(root, "src/core/price.ts");
    await Bun.write(f, (await Bun.file(f).text()) + "// TODO one more\n");
    const r = hs(root, "ratchets");
    expect(r.code).toBe(1);
    expect(r.out.split("\n")[0]).toMatch(/^✗ ratchets: \d things? no longer holds?$/);
    expect(r.out).toContain("todos rose 1 → 2, and may only fall");
    expect(r.out).toContain("(ratchet todos)");
    const p = hs(root, "pins");
    expect(p.code).toBe(0);
    expect(p.out).toContain("✓ pins hold");
    // A pass is one line, its trailer on the same line (NS-485).
    expect(p.out.trimEnd().split("\n")).toHaveLength(1);
    expect(p.out).toMatch(/^✓ pins hold: .* at \S+ on local:scene/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("progress shows under --verbose, and only when a run is slow otherwise", async () => {
  const root = await orchard();
  try {
    expect(hs(root, "verify", "--verbose").out).toContain("› verify (intrinsic)");
    expect(hs(root, "verify").out).not.toContain("›");
    await Bun.write(join(root, ".haystack"), (await Bun.file(join(root, ".haystack")).text()) + `\n[support.slow]\ncommand = "sleep 1.4"\npermissions = ["repository:read"]\n`);
    expect(hs(root, "slow").out).toContain("› repo:slow");
    // A check leads with its verdict however slow it was: that it is still running is said on stderr.
    await Bun.write(join(root, ".haystack"), (await Bun.file(join(root, ".haystack")).text()).replace('command = "grep', 'command = "sleep 1.4; grep'));
    const ratchets = hs(root, "ratchets");
    expect(ratchets.out.split("\n")[0]).toMatch(/^[✓✗?] ratchets/);
    expect(ratchets.err).toContain("› ratchets");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the verdict counts what broke and what could not be judged; a gate's blocked requirement is not a verdict on it", () => {
  const fs = failuresOf([
    { rule: "repo:test", outcome: "fails", explanation: ["(fail) a thing"] },
    { rule: "ratchets", outcome: "unknown", explanation: ["ratchet: x could not be measured (boom)"] },
    { rule: "pins", outcome: "unknown", explanation: ["blocked by repo:test"] },
  ]);
  expect(verdictWords("gate land", fs)).toBe("✗ gate land: 1 thing no longer holds, 2 things could not be judged");
  const lines = failureLines(fs).join("\n");
  expect(lines).toContain("✗ repo:test failed");
  expect(lines).toContain("? pins was not run");
  expect(lines).toContain("blocked by repo:test");
});

test("a failed test says what went wrong in the gate's report, though the error is a page above its (fail) line (NS-830)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-says-why-"));
  try {
    await Bun.write(join(root, "long.test.ts"), `import { expect, test } from "bun:test";
const names = Array.from({ length: 60 }, (_, i) => "name-" + i);
test("a long list", () => { expect([...names, "one too many"]).toEqual(names); });
test("a short one", () => { expect(1).toBe(2); });
test("no error of its own words", () => { throw 7; });
`);
    await Bun.write(join(root, ".haystack"), `[support.test]\ncommand = "bun test"\npermissions = ["repository:read"]\n\n[gate.land]\nrequires = ["repo:test"]\n`);
    Bun.spawnSync(["git", "init", "-q", root]);
    const { code, out } = hs(root, "gate", "land");
    expect(code).toBe(1);
    expect(out).toMatch(/\(fail\) a long list.*\n +error: expect\(received\)\.toEqual\(expected\).*one too many.*at long\.test\.ts:3/);
    expect(out).toMatch(/\(fail\) a short one.*\n +error: .*Expected: 2 · Received: 1 · at long\.test\.ts:4/);
    expect(out).toContain("(fail) no error of its own words");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a census ID that disappears reads as a register failure with restore and retire steps, not as a pin (NS-480)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-census-gone-"));
  try {
    const items = (ids: string[]) => ids.map((id) => ({ id, what: `row ${id}`, state: "open", kind: "defect", pri: "P2" }));
    const provide = (ids: string[]) => Bun.write(join(root, "provide.sh"), `printf '%s' '${JSON.stringify({ schema: 1, items: items(ids), pins: [] })}' | sed "s/^{/{\\"revision\\":\\"$(git rev-parse HEAD)\\",/"\n`);
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["provider:native"]\n\n[provider.native]\ncommand = "sh provide.sh"\ncensus = "ratchets/haystack-census.json"\n`);
    await Bun.write(join(root, "ratchets/haystack-census.json"), JSON.stringify({ items: ["R9-04", "R9-05"], pins: [] }));
    await provide(["R9-04", "R9-05"]);
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdout: "ignore", stderr: "ignore" });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "one");
    expect(hs(root, "verify").code).toBe(0);
    await provide(["R9-04"]);
    git("commit", "-qam", "two");
    const r = hs(root, "verify");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("R9-05 disappeared from provider native");
    expect(r.out).toContain("(census ratchets/haystack-census.json)");
    expect(r.out).not.toContain("pin: provider:native");
    expect(r.out).not.toContain("does not hold");
    expect(r.out).toContain("next: restore R9-05 in its source  ·  or retire it by removing it from ratchets/haystack-census.json");
    expect(r.out).not.toContain("hs verify\n");
    expect(r.out).not.toContain("next: hs verify");
    expect(r.out).not.toContain("still named");
    // NS-720: an ID whose tag was dropped may still be named; the failure says where. The census itself is not such a place.
    await Bun.write(join(root, "fights.feature"), "Feature: fights\n\n  Scenario: a hard fight is told as one (R9-05)\n  Scenario: not this one (R9-051)\n");
    git("add", "-A");
    git("commit", "-qm", "three");
    expect(hs(root, "verify").out).toContain("still named at fights.feature:3");
    const p = hs(root, "pins");
    expect(p.out).toContain("R9-05 disappeared from provider native");
    expect(p.out).not.toContain("next: hs verify");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("each ID gone is said with where it is still named, by one look; where the provider printed nothing to believe, none is looked for (NS-1060)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-census-many-"));
  try {
    const provide = (ids: string[]) => Bun.write(join(root, "said.json"), JSON.stringify({ schema: 1, revision: "REV", items: ids.map((id) => ({ id, what: `row ${id}`, state: "open", kind: "defect", pri: "P2" })), pins: [] }));
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["provider:native"]\n\n[provider.native]\ncommand = "sh provide.sh"\ncensus = "census.json"\n`);
    await Bun.write(join(root, "provide.sh"), 'sed "s/REV/$(git rev-parse HEAD)/" said.json\n');
    await Bun.write(join(root, "census.json"), JSON.stringify({ items: ["R9-04", "R9-05", "R9-06"], pins: [] }));
    await Bun.write(join(root, "fights.feature"), "R9-06 and R9-05\nR9-05 again, and R9-051\n");
    await provide(["R9-04"]);
    const trace = join(root, "trace");
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdout: "ignore", stderr: "ignore" });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "one");
    const verify = async () => {
      await rm(trace, { force: true });
      const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "verify"], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TRACE2_EVENT: trace } });
      return { out: r.stdout.toString() + r.stderr, looks: (await Bun.file(trace).text()).split("\n").filter((l) => l.includes('"event":"start"') && l.includes('"grep"')).length };
    };
    const two = await verify();
    expect(two.out.match(/still named at fights\.feature:1/g)).toHaveLength(2);
    expect(two.looks).toBe(1);
    await Bun.write(join(root, "said.json"), "{");
    const none = await verify();
    expect(none.out).toContain("printed no JSON manifest");
    expect(none.out).not.toContain("still named");
    expect(none.looks).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

test("many disappearances show the first few and a count (NS-480)", () => {
  const fs = failuresOf([{ rule: "pins", outcome: "fails", explanation: ["pin: provider:native does not hold: provider native: 6 items in c.json are missing: A-1, A-2, A-3, A-4, A-5, A-6 (retire one by removing it from the census)"] }]);
  expect(fs.map((f) => f.claim)).toEqual(["A-1 disappeared from provider native", "A-2 disappeared from provider native", "A-3 disappeared from provider native", "+3 more disappeared from provider native"]);
});

test("a pass says how pins hold: by reference until run, then ran; json carries proof; no receipt line (NS-300)", async () => {
  const root = await orchard();
  try {
    const before = hs(root, "pins");
    expect(before.code).toBe(0);
    expect(before.out.trimEnd().split("\n")).toHaveLength(1);
    expect(before.out).toContain("5 by reference (named tests exist, not run here)");
    expect(before.out).toContain("hs pins --run runs them");
    expect(before.out).not.toContain("ran and passed");
    expect(hs(root, "verify").out).toContain("pins: 5 by reference");
    expect(hs(root, "gate", "verify").out).toContain("pins: 5 by reference");
    const json = JSON.parse(hs(root, "pins", "--json").out.trim().split("\n").at(-1)!);
    expect(json.outputs.pins.map((p: { proof: string }) => p.proof)).toEqual(Array(5).fill("reference"));
    // A validated pin reads as ran.
    const ran = hs(root, "pins", "--run");
    expect(ran.out).toMatch(/^✓ pins hold: 5 ran and passed  at /);
    expect(ran.out).not.toContain("by reference");
    expect(ran.out).not.toContain("receipt →");
    expect(hs(root, "pins", "basket/adding-nothing-is-refused").out).toMatch(/proof +runner: ran and passed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a pin held only by a reference says so on hs pin NAME, and a spool write leaves no receipt line (NS-300)", async () => {
  const root = await orchard();
  try {
    expect(hs(root, "pins", "price/a-dozen-is-a-tenth-off").out).toMatch(/proof +reference: declared and present, no recorded run/);
    await Bun.write(join(root, ".needle/keep"), "");
    const r = Bun.spawnSync(["bun", BIN, "--root", root, "pins"], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "", HAYSTACK_RUNNER: "local:scene", NO_COLOR: "1" } });
    const out = r.stdout.toString();
    expect(out).not.toContain("receipt →");
    expect(out.trimEnd().split("\n")).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a pin that could not be judged says so and why, never that it does not hold", () => {
  const unseen = { name: "bun", holds: false, detail: [], error: "not observed here; `hs pin bun --run` observes it" };
  expect(pinReason(unseen)).toBe("bun was not judged: not observed here; `hs pin bun --run` observes it");
  expect(pinReason({ name: "bun", holds: false, detail: [] })).toBe("bun does not hold");
});
