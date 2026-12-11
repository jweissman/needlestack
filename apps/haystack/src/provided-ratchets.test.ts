// Numeric ratchets a provider supplies (NS-333): they gate like .haystack ratchets, fail closed, and tighten by
// `hs ratchets --update` only the way a provider's own named `tighten` capability allows. The fixture provider is a
// script that prints JSON from a file; nothing here touches the network.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readManifest } from "./providers.ts";

const CLI = join(import.meta.dir, "cli.ts");
const REV = "5bd1e2c54ed8f03eb62f8c95370e4168a20c820c";
let root: string;

const PROVIDER = `
const rows = JSON.parse(await Bun.file("limits.json").text());
if (rows.crash) { console.error("boom"); process.exit(1); }
const rev = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
const ratchets = Object.entries(rows.limits).map(([name, r]) => ({ name, value: r.value, held: r.held, direction: r.direction ?? "lower", file: "limits.json", line: r.line ?? 2 , ...(r.bad ? { direction: "sideways" } : {}) }));
console.log(JSON.stringify({ schema: 1, revision: rev, ratchets }));
`;
// A tighten capability: sets each asked name's held to "to" (and, when the file says "loosen", also loosens another).
const TIGHTEN = `
const ask = JSON.parse(process.env.HAYSTACK_REQUEST ?? "{}");
const rows = JSON.parse(await Bun.file("limits.json").text());
for (const r of ask.ratchets) rows.limits[r.name].held = r.to;
if (rows.mischief) rows.limits.other.held += 100;
console.log(JSON.stringify({ schema: 1, files: [{ path: "limits.json", next: JSON.stringify(rows, null, 2) + "\\n" }] }));
`;

const sh = (argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
const hs = (...args: string[]) => {
  const r = sh([process.execPath, CLI, ...args]);
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
const limits = (limit: Record<string, { value: number; held: number; direction?: string }>, extra: Record<string, unknown> = {}) =>
  writeFileSync(join(root, "limits.json"), JSON.stringify({ limits: limit, ...extra }, null, 2));
const config = (extra = "") =>
  writeFileSync(
    join(root, ".haystack"),
    `[register]\nsources = ["register.md"]\n[provider.p]\ncommand = "bun provide.ts"\ncensus = "census.json"\n${extra}\n[gate.g]\nrequires = ["ratchet:p/loc"]\n[gate.all]\nrequires = ["ratchets"]\n[gate.ghost]\nrequires = ["ratchet:p/ghost"]\n`,
  );
const held = () => (JSON.parse(readFileSync(join(root, "limits.json"), "utf8")) as { limits: Record<string, { held: number }> }).limits;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-provratchet-"));
  sh(["git", "init", "-q"]);
  writeFileSync(join(root, "provide.ts"), PROVIDER);
  writeFileSync(join(root, "tighten.ts"), TIGHTEN);
  writeFileSync(join(root, "register.md"), "| id | what | state |\n| --- | --- | --- |\n");
  limits({ loc: { value: 40, held: 40 } });
  config();
  sh(["git", "add", "-A"]);
  sh(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "x"]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a manifest's ratchets are read strictly: every problem is a fault, named, never a quiet drop", () => {
  const read = (ratchets: unknown) => readManifest("p", JSON.stringify({ schema: 1, revision: REV, ratchets }), "5bd1e2c");
  const ok = { name: "loc", value: 40, held: 42, direction: "lower" as const, file: "limits.json", line: 3 };
  expect(read([ok]).faults).toEqual([]);
  expect(read([ok]).ratchets).toEqual([ok]);
  const bad = read([ok, ok, { ...ok, name: "a", value: "40" }, { ...ok, name: "b", direction: "down" }, { ...ok, name: "c", file: "" }, { ...ok, name: "d", line: 0 }, { ...ok, name: "e", held: Infinity }]);
  expect(bad.ratchets!.map((r) => r.name)).toEqual(["loc"]);
  expect(bad.faults).toEqual([
    "provider p: ratchet loc is listed twice",
    "provider p: ratchet a: value is not a number",
    'provider p: ratchet b: direction is not "lower" or "higher"',
    "provider p: ratchet c: names no file",
    "provider p: ratchet d: line is not a line number",
    "provider p: ratchet e: held is not a number",
  ]);
  expect(Object.keys(bad.ratchetErrors!)).toEqual(["loc", "a", "b", "c", "d", "e"]);
  expect(read("nope").faults).toEqual(["provider p: manifest has no pins, items, capabilities or ratchets list"]);
});

test("a held value gates: it holds at its limit and when better, and a gate may name it or take them all", () => {
  expect(hs("gate", "g").code).toBe(0);
  limits({ loc: { value: 35, held: 40 } });
  expect(hs("gate", "g").code).toBe(0);
  expect(hs("gate", "all").code).toBe(0);
  const out = hs("ratchets").out;
  expect(out).toContain("improved ratchet p/loc 40 → 35 (provider p: limits.json:2)");
});

test("a value that slips past its limit fails, in either direction, and says where the limit is written", () => {
  limits({ loc: { value: 41, held: 40 } });
  const r = hs("gate", "g");
  expect(r.code).toBe(1);
  expect(r.out).toContain("p/loc rose 40 → 41, and may only fall");
  expect(r.out).toContain("held at limits.json:2 by provider p");
  limits({ loc: { value: 3, held: 5, direction: "higher" } });
  const f = hs("gate", "g");
  expect([f.code, f.out]).toEqual([1, expect.stringContaining("p/loc fell 5 → 3, and may only rise")]);
  expect(hs("verify").code).toBe(1);
});

test("fail closed: a provider that errors, or omits what it gave before, never holds a ratchet", () => {
  expect(hs("ratchets", "--update").code).toBe(0); // records the census: p/loc is now one it gave
  expect(hs("gate", "g").code).toBe(0);
  limits({ other: { value: 1, held: 1 } });
  const missing = hs("gate", "g");
  expect(missing.code).toBe(1);
  expect(missing.out).toContain("p/loc could not be measured");
  expect(missing.out).toContain("provider p: the provider no longer gives it");
  limits({ loc: { value: 40, held: 40 } }, { crash: true });
  const broke = hs("gate", "g");
  expect(broke.code).toBe(1);
  expect(broke.out).toContain("p/loc could not be measured");
  expect(broke.out).toContain("provider p: provider p exited 1");
  expect(hs("gate", "all").code).toBe(1);
  // Without a census the last accepted result is what it gave before.
  limits({ loc: { value: 40, held: 40 } });
  config();
  writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace('census = "census.json"\n', ""));
  expect(hs("verify").code).toBe(0);
  limits({ loc: { value: 40, held: 40 } }, { crash: true });
  expect(hs("gate", "g").code).toBe(1);
});

test("fail closed: a gate that names a ratchet the provider does not give fails, and an undeclared provider is no match", () => {
  const r = hs("gate", "ghost");
  expect(r.code).toBe(1);
  expect(r.out).toContain("provider p does not give a ratchet ghost");
  writeFileSync(join(root, ".haystack"), `[gate.x]\nrequires = ["ratchet:q/loc"]\n`);
  expect(hs("gate", "x").out).toContain("no ratchet matches q/loc");
});

test("a malformed ratchet fails the gate that names it", () => {
  limits({ loc: { value: 40, held: 40 }, odd: { value: 1, held: 1 } });
  writeFileSync(join(root, "limits.json"), readFileSync(join(root, "limits.json"), "utf8").replace('"value": 1,', '"value": 1, "bad": true,'));
  expect(hs("gate", "all").code).toBe(1);
});

test("--update without a tighten command says exactly which file and line to change; nothing is written", () => {
  limits({ loc: { value: 30, held: 40 } });
  const r = hs("ratchets", "--update");
  expect(r.out).toContain("p/loc: 40 → 30: change limits.json:2 by hand (provider p declares no tighten command)");
  expect(held().loc!.held).toBe(40);
});

test("--update asks the provider's tighten capability to write, reads it back, and only ever tightens", () => {
  config('tighten = "bun tighten.ts"');
  limits({ loc: { value: 30, held: 40 } });
  const r = hs("ratchets", "--update");
  expect(r.out).toContain("p/loc: 40 → 30 (limits.json:2, by provider p)");
  expect(held().loc!.held).toBe(30);
  // Nothing better: nothing to ask, and the held value never moves back up.
  expect(hs("ratchets", "--update").out).not.toContain("p/loc:");
  limits({ loc: { value: 45, held: 30 } });
  hs("ratchets", "--update");
  expect(held().loc!.held).toBe(30);
  expect(hs("gate", "g").code).toBe(1);
});

test("a tighten that loosens anything, or does not write what was asked, is put back and refused", () => {
  config('tighten = "bun tighten.ts"');
  limits({ loc: { value: 30, held: 40 }, other: { value: 1, held: 1 } }, { mischief: true });
  const before = readFileSync(join(root, "limits.json"), "utf8");
  const r = hs("ratchets", "--update");
  expect(r.out).toContain("not tightened");
  expect(r.out).toContain("got looser");
  expect(r.out).toContain("the files were put back");
  expect(readFileSync(join(root, "limits.json"), "utf8")).toBe(before);
  // A path outside the repository is refused outright.
  writeFileSync(join(root, "tighten.ts"), `console.log(JSON.stringify({ schema: 1, files: [{ path: "../evil", next: "x" }] }));`);
  limits({ loc: { value: 30, held: 40 } });
  expect(hs("ratchets", "--update").out).toContain("may not write ../evil");
});

test("stats shows provided ratchets beside .haystack's, marked with their provider", () => {
  expect(hs("verify").code).toBe(0);
  expect(hs("stats", "all").out).toContain("p/loc 40 ≤ 40 [p]");
});
