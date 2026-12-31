// NS-580 acceptance (second agent): `hs adopt mutations check` finds where each identity kind is AUTHORITATIVELY
// declared (a feature-file @PIN tag, a markdown table row, a JSON map entry), never the proof file that only cites it;
// proves, in a throwaway worktree, that the provider stops emitting it and that hs verify and the native gate both
// fail; reports an ineffective mutation as such; and lets `hs adopt parity` run all 12 cases from confirmed mutations.
// The fixture (kyrie-fixture.ts) has Kyrie's shape: the provider gives no `declared`/`file`/`line`, so hs must look.
//
// Tests marked test.failing pass while the feature is missing; the implementer flips each to `test`.
//
// THE CONTRACT (where the issue left it open, chosen here):
//   hs adopt mutations check [--json]     exit 0 when each of item, pin and capability has an effective mutation that
//                                         counts; exit 1 otherwise. Reads the checkout, writes nothing in it.
//   --json prints one object:
//     { schema: 1, provider, oracle,
//       mutations: [ { kind: "item"|"pin"|"capability",     one entry per kind, in that order
//                      id,                                  the sample identity
//                      declaration: { path, line, text, source: "found"|"configured" } | null,
//                                                           where it is declared: file, 1-based line, that line's text
//                      mutation,                            what was done, readable: names the file (and line)
//                      gone: boolean,                       the provider no longer emits `id`
//                      hs_failed: boolean, oracle_failed: boolean,
//                      gates_failed: boolean,               both of the above (hs verify AND the native gate)
//                      counts: boolean,                     gone && gates_failed: counts toward establishment
//                      status: "effective" | "ineffective" | "not run",
//                      why: string,                         for "ineffective": "ineffective: removed <X>, provider still
//                                                           emits <id>; the declaration appears to be <path>:<line>"
//                      apparent_declaration?: { path, line, text },   present when ineffective and one was found
//                      hint: string } ] }                   the [adopt.mutations] text that keeps this mutation
//   Text output: one block per kind, with the words "effective" / "ineffective", the declaration path:line, the
//   hint, and (at the end) the hint's `[adopt.mutations` table(s).
//   Configuration (.haystack), besides today's command string:
//     [adopt.mutations.missing_pin]
//     declared = { file = "doc/features/travel.feature", locator = "@PIN-2" }     # or line = N instead of locator
//     A locator is the first line of that file containing the text. The declaration is then "configured".
//   hs adopt parity: a missing case run from a configured mutation says why with the declaration path in `why`; a
//   mutation that runs but leaves the identity gives verdict "ineffective" (not "not run") and the `why` wording above;
//   with no configuration it keeps today's default (delete the declared or proof line); a case whose mutation did not
//   remove its identity stays in completeness.not_run, so establishment still needs a confirmed mutation per kind.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMAND_MUTATIONS, DECLARED_MUTATIONS, IDS, PROOF_ONLY_PIN_MUTATION, hs, json, kyrie, read, sh, snapshot } from "../../../test/kyrie-fixture.ts";

const KINDS = ["item", "pin", "capability"] as const;
const check = (root: string, ...more: string[]) => hs(root, "adopt", "mutations", "check", "--json", ...more);
const answers = new Map<string, ReturnType<typeof hs>>();
/** What hs answers in a repository nothing has changed, asked once: the tests that only read the answer share it (NS-1047). */
const asked = (...args: string[]) => {
  const key = args.join(" ");
  if (!answers.has(key)) answers.set(key, hs(kyrie(), ...args));
  return answers.get(key)!;
};
const entry = (report: { mutations: any[] }, kind: string) => report.mutations.find((m) => m.kind === kind)!;
const lineAt = (root: string, path: string, line: number) => read(root, path).split("\n")[line - 1] ?? "";

describe("NS-580 acceptance: the fixture has Kyrie's shape (these pass today)", () => {
  const root = kyrie();

  test("the provider emits every identity, and the pin's proof is a different file from its declaration", () => {
    const run = Bun.spawnSync(["bun", "scripts/provide.ts"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    const m = JSON.parse(run.stdout.toString());
    expect(m.items.map((i: any) => i.id)).toEqual(IDS.items);
    expect(m.pins.map((p: any) => p.id)).toEqual(IDS.pins);
    expect(m.capabilities.map((c: any) => c.id).sort()).toEqual([...IDS.capabilities].sort());
    expect(m.pins[0].proofs[0].file).toBe("test/travel.test.ts");
    expect(m.pins[0].declared).toBeUndefined();
    expect(read(root, "doc/features/travel.feature")).toContain("@PIN-1");
  });

  test("the native oracle passes on the clean fixture and fails, naming the id, when a declaration goes", () => {
    const oracle = () => Bun.spawnSync(["bun", "scripts/native.ts"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    expect(oracle().exitCode).toBe(0);
    const copy = kyrie();
    Bun.write(join(copy, "doc/features/travel.feature"), read(copy, "doc/features/travel.feature").replace(/^ *@PIN-2\n/m, ""));
    const r = Bun.spawnSync(["bun", "scripts/native.ts"], { cwd: copy, stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toContain("PIN-2");
  });

  test("hs verify passes cold, and today's parity runs 9 of 12: the three missing kinds are not run, and the default pin mutation deleted the proof line (Kyrie's report)", () => {
    expect(hs(root, "verify").code).toBe(0);
    const p = asked("adopt", "parity", "--json");
    const report = JSON.parse(p.out);
    expect(report.completeness).toEqual({ required: 12, run: 9, not_run: ["missing item", "missing pin", "missing capability"] });
    expect(report.established).toBe(false);
    expect(p.code).toBe(1);
    expect(report.cases.find((c: any) => c.case === "missing pin").why).toContain("test/travel.test.ts");
  }, 120_000);

  test("command-form mutations that delete the declaring lines give 12 of 12 today (so the fixture's mutations are sound)", () => {
    const r = kyrie(COMMAND_MUTATIONS);
    const report = JSON.parse(hs(r, "adopt", "parity", "--json").out);
    expect(report.completeness).toEqual({ required: 12, run: 12, not_run: [] });
    expect(report.established).toBe(true);
  }, 120_000);
});

describe("NS-580 acceptance: hs adopt mutations check", () => {
  const root = kyrie();
  const before = snapshot(root);
  const result = check(root);

  test("1. finds each declaration in its authoritative source, not the proof file; the identity goes; both gates fail; it counts", () => {
    expect(result.code, result.all).toBe(0);
    const report = json(result.out);
    expect(report.schema).toBe(1);
    expect(report.mutations.map((m: any) => m.kind)).toEqual([...KINDS]);
    const where = { item: "doc/register.md", pin: "doc/features/travel.feature", capability: "doc/feature-map.json" };
    for (const kind of KINDS) {
      const m = entry(report, kind);
      expect(m.declaration.path, `${kind}: declared in the owning source, never in test/travel.test.ts or doc/CHANGELOG.md`).toBe(where[kind]);
      expect(m.declaration.source).toBe("found");
      expect(lineAt(root, m.declaration.path, m.declaration.line)).toBe(m.declaration.text);
      expect(m.declaration.text).toContain(kind === "capability" ? `"id": "${m.id}"` : m.id.includes("PIN") ? `@${m.id}` : `| ${m.id} |`);
      expect(m.mutation).toContain(m.declaration.path);
      expect(m.gone).toBe(true);
      expect(m.hs_failed).toBe(true);
      expect(m.oracle_failed).toBe(true);
      expect(m.gates_failed).toBe(true);
      expect(m.counts).toBe(true);
      expect(m.status).toBe("effective");
    }
    // the pin's declaration is the tag line, not the comment that mentions it first
    expect(entry(report, "pin").declaration.text.trim()).toMatch(/^@PIN-\d$/);
    expect(IDS.pins).toContain(entry(report, "pin").id);
  });

  test("2. the checkout is byte for byte unchanged: same HEAD, clean status, no leftover worktree", () => {
    expect(result.code, result.all).toBe(0); // the check ran, so the comparison means something
    expect(snapshot(root)).toEqual(before);
    expect(before.status).toBe("");
    expect(read(root, "doc/features/travel.feature")).toContain("@PIN-2");
    expect(sh(root, "worktree", "list").split("\n")).toHaveLength(1);
  });

  test("text output names kind, sample id, declaration path:line, and prints the [adopt.mutations] hint to keep it", () => {
    const text = asked("adopt", "mutations", "check");
    expect(text.code, text.all).toBe(0);
    for (const kind of KINDS) expect(text.out).toContain(kind);
    expect(text.out).toContain("doc/features/travel.feature:");
    expect(text.out).toContain("effective");
    expect(text.out).toContain("[adopt.mutations");
    for (const kind of KINDS) expect(text.out).toContain(`missing_${kind}`);
    expect(text.out).toContain("declared");
    expect(text.out).not.toContain("test/travel.test.ts:"); // the proof is never offered as a declaration
  });

  test("6. --json shape is the stated contract, field by field", () => {
    expect(result.code, result.all).toBe(0);
    const report = json(result.out);
    expect(Object.keys(report).sort()).toEqual(expect.arrayContaining(["mutations", "oracle", "provider", "schema"]));
    expect(report.provider).toBe("native");
    expect(report.oracle).toBe("bun scripts/native.ts");
    for (const m of report.mutations) {
      expect(Object.keys(m)).toEqual(expect.arrayContaining(["kind", "id", "declaration", "mutation", "gone", "hs_failed", "oracle_failed", "gates_failed", "counts", "status", "why", "hint"]));
      expect(typeof m.id).toBe("string");
      expect(typeof m.mutation).toBe("string");
      expect(typeof m.gone).toBe("boolean");
      expect(typeof m.gates_failed).toBe("boolean");
      expect(typeof m.counts).toBe("boolean");
      expect(m.counts).toBe(m.gone && m.gates_failed);
      expect(Object.keys(m.declaration).sort()).toEqual(["line", "path", "source", "text"]);
      expect(Number.isInteger(m.declaration.line) && m.declaration.line >= 1).toBe(true);
      expect(m.hint).toContain("[adopt.mutations");
    }
  });
});

describe("NS-580 acceptance: an ineffective mutation is named, not 'not run'", () => {
  test("3. only the proof removed: ineffective, the provider still emits the pin, and the apparent declaration is named", () => {
    const root = kyrie(PROOF_ONLY_PIN_MUTATION);
    const before = snapshot(root);
    const r = check(root);
    expect(r.code, "an ineffective kind does not establish parity").toBe(1);
    const pin = entry(json(r.out), "pin");
    expect(pin.status).toBe("ineffective");
    expect(pin.gone).toBe(false);
    expect(pin.counts).toBe(false);
    expect(pin.id).toBe("PIN-1");
    expect(pin.why).toMatch(/ineffective: removed .*test\/travel\.test\.ts.*, provider still emits PIN-1; the declaration appears to be doc\/features\/travel\.feature:\d+/);
    expect(pin.apparent_declaration.path).toBe("doc/features/travel.feature");
    expect(pin.apparent_declaration.text).toContain("@PIN-1");
    expect(pin.why).not.toContain("not run");
    const text = hs(root, "adopt", "mutations", "check");
    expect(text.out).toContain("ineffective: removed");
    expect(text.out).toContain("provider still emits PIN-1");
    expect(text.out).toContain("the declaration appears to be doc/features/travel.feature");
    expect(snapshot(root)).toEqual(before);
  }, 120_000);

  test("3b. parity reports the same: verdict ineffective with the provider-still-emits wording, never 'no way to remove' or the bare 'still gives every identity'", () => {
    // no configuration: parity's default mutation deletes the proof line, as it did for Kyrie
    const p = asked("adopt", "parity", "--json");
    const pin = JSON.parse(p.out).cases.find((c: any) => c.case === "missing pin");
    expect(pin.verdict).toBe("ineffective");
    expect(pin.why).toMatch(/ineffective: removed .*test\/travel\.test\.ts.*, provider still emits PIN-\d; the declaration appears to be doc\/features\/travel\.feature/);
    expect(pin.why).not.toContain("still gives every identity");
    expect(p.code).toBe(1);
  }, 120_000);
});

describe("NS-580 acceptance: a declaration may be a locator", () => {
  test("4. [adopt.mutations.missing_pin] declared = { file, locator = \"@PIN-2\" } is honoured, and the check reports it as configured", () => {
    const root = kyrie(DECLARED_MUTATIONS);
    const before = snapshot(root);
    const r = check(root);
    expect(r.code, r.all).toBe(0);
    const report = json(r.out);
    const pin = entry(report, "pin");
    expect(pin.id).toBe("PIN-2");
    expect(pin.declaration).toMatchObject({ path: "doc/features/travel.feature", source: "configured" });
    expect(lineAt(root, pin.declaration.path, pin.declaration.line).trim()).toBe("@PIN-2");
    expect(pin.counts).toBe(true);
    // a line form and the JSON-map locator work the same way
    expect(entry(report, "item")).toMatchObject({ id: "OR-2", declaration: { path: "doc/register.md", line: 6, source: "configured" }, counts: true });
    expect(entry(report, "capability")).toMatchObject({ id: "trade", declaration: { path: "doc/feature-map.json", source: "configured" }, counts: true });
    expect(snapshot(root)).toEqual(before);
  }, 120_000);

  test("4b. a locator that matches no line is said so, and does not count", () => {
    const root = kyrie(DECLARED_MUTATIONS.replace("@PIN-2", "@PIN-404"));
    const r = check(root);
    expect(r.code).toBe(1);
    const pin = entry(json(r.out), "pin");
    expect(pin.counts).toBe(false);
    expect(pin.status).toBe("not run");
    expect(pin.why).toContain("@PIN-404");
  }, 120_000);
});

describe("NS-580 acceptance: parity uses confirmed mutations", () => {
  test("5. with the three declared mutations, parity runs 12 of 12, agrees, and is established; the case says what changed", () => {
    const root = kyrie(DECLARED_MUTATIONS);
    const p = hs(root, "adopt", "parity", "--json");
    const report = JSON.parse(p.out);
    expect(report.completeness).toEqual({ required: 12, run: 12, not_run: [] });
    expect(report.agreement).toBe(true);
    expect(report.established).toBe(true);
    expect(p.code).toBe(0);
    const why = (name: string) => report.cases.find((c: any) => c.case === name).why;
    expect(why("missing pin")).toContain("doc/features/travel.feature"); // the receipt: what changed, where
    expect(why("missing item")).toContain("doc/register.md");
    expect(why("missing capability")).toContain("doc/feature-map.json");
    expect(report.cases.find((c: any) => c.case === "missing pin").removed).toEqual(["PIN-2"]);
    expect(sh(root, "status", "--porcelain")).toBe("");
  }, 120_000);

  test("5b. without confirmed mutations, parity is not established and names the three kinds (today's behaviour, kept)", () => {
    const p = asked("adopt", "parity", "--json");
    const report = JSON.parse(p.out);
    expect(report.established).toBe(false);
    expect(report.completeness.run).toBeLessThan(report.completeness.required);
    expect(report.completeness.not_run).toEqual(["missing item", "missing pin", "missing capability"]);
    expect(p.code).toBe(1);
    expect(asked("adopt", "parity").out).toContain("not run");
  }, 120_000);

  test("5c. the hint the check prints, written to .haystack, confirms the mutations: parity then runs 12 of 12", () => {
    const root = kyrie();
    const r = asked("adopt", "mutations", "check");
    expect(r.code, r.all).toBe(0);
    const at = r.out.indexOf("[adopt.mutations");
    expect(at).toBeGreaterThanOrEqual(0);
    const hint = r.out.slice(at).split("\n").filter((l) => !/^(✓|✗|\?)/.test(l)).join("\n");
    const { writeFileSync } = require("node:fs") as typeof import("node:fs");
    writeFileSync(join(root, ".haystack"), `${readFileSync(join(root, ".haystack"), "utf8")}\n${hint}\n`);
    sh(root, "commit", "-qam", "keep the confirmed mutations");
    const report = JSON.parse(hs(root, "adopt", "parity", "--json").out);
    expect(report.completeness).toEqual({ required: 12, run: 12, not_run: [] });
    expect(report.established).toBe(true);
  }, 180_000);
});
