// NS-399: `hs measure`, `hs ratchets` and `hs ratchet NAME --run` render the verdict the gate judges (ratchetOutcome),
// in the same words and with the exit code the gate's table gives. Nothing here touches the network.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;

const sh = (argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: "pipe", stderr: "pipe" });
const last = (out: string) => JSON.parse(out.trim().split("\n").at(-1)!);
const hs = (...args: string[]) => {
  const r = sh([process.execPath, CLI, ...args]);
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-one-verdict-"));
  sh(["git", "init", "-q"]);
  writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a thing | defect | closed | P2 |\n");
  writeFileSync(join(root, "low.json"), JSON.stringify({ value: 1 }));
  writeFileSync(
    join(root, ".haystack"),
    `[register]\nsources = ["register.md"]\n[ratchet.ok]\ncommand = "echo 1"\nbaseline = "low.json"\n[ratchet.worse]\ncommand = "echo 9"\nbaseline = "low.json"\n[ratchet.broken]\ncommand = "exit 3"\nbaseline = "low.json"\n[gate.ok]\nrequires = ["ratchet:ok"]\n[gate.worse]\nrequires = ["ratchet:worse"]\n[gate.broken]\nrequires = ["ratchet:broken"]\n`,
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

for (const [name, mark, word, outcome] of [["ok", "✓", "", "holds"], ["worse", "✗", "fails", "fails"], ["broken", "?", "unknown", "unknown"]] as const) {
  test(`ratchet ${name}: measure, ratchets and ratchet --run say what the gate says (${outcome})`, () => {
    const gate = hs("gate", name, "--json");
    const verdict = last(gate.out).outputs.evidence.verdicts[0].outcome;
    expect(verdict).toBe(outcome);
    const one = hs("ratchets", name, "--run");
    expect(one.out).toStartWith(`${mark} ratchet ${name}`);
    if (word) expect(one.out).toContain(`· ${word}`);
    expect(one.code).toBe(outcome === "holds" ? 0 : 1);
    const json = JSON.parse(hs("ratchets", name, "--run", "--json").out);
    expect(json.verdict).toBe(outcome);
    // measure runs every ratchet, so its exit follows the worst; its line for this one carries the same mark and word.
    const m = hs("measure");
    const line = m.out.split("\n").find((l) => l.includes(`ratchet  ${name} `))!;
    expect(line.startsWith(mark)).toBe(true);
    if (word) expect(line).toContain(` ${word} `);
    expect(m.code).toBe(1);
  });
}

test("ratchets --json carries a verdict beside each old field; the receipt is unknown (not failed) when nothing could be read", () => {
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n[ratchet.broken]\ncommand = "exit 3"\nbaseline = "low.json"\n`);
  const r = hs("ratchets", "--json");
  expect(r.code).toBe(1);
  const receipt = last(r.out);
  expect(receipt.status).toBe("unknown");
  expect(receipt.outputs.ratchets[0]).toMatchObject({ name: "broken", status: "error", verdict: "unknown" });
  expect(last(hs("verify", "--json").out).outputs.evidence.verdicts.find((v: { rule: string }) => v.rule === "ratchets").outcome).toBe("unknown");
});

test("a held value no command reads is marked observed, not passing", () => {
  const { ratchetMark, ratchetOutcome } = require("./ratchet-verdict.ts");
  expect(ratchetMark({ status: "observed" })).toBe("·");
  expect(ratchetOutcome({ status: "observed" })).toBe("holds");
  expect([ratchetMark({ status: "held" }), ratchetMark({ status: "regressed" }), ratchetMark({ status: "error" })]).toEqual(["✓", "✗", "?"]);
});
