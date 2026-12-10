// NS-484: a failure says the claim, the reason and where (docs/design/2026-12-11-output.md §2).
import { expect, test } from "bun:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    expect(r.out).toContain("  next: hs validate price");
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
    expect(p.out).toContain("✓ pins passed");
    expect(p.out.trimEnd().split("\n").at(-1)).toMatch(/^at \S+ on local:scene/);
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
