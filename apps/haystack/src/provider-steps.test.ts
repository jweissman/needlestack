// What hs advises about a provider's pin can be followed (NS-805), and what a provider's register says of an item's past (NS-803).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HS = join(import.meta.dir, "../../../bin/hs");
let root = "";
const run = (cmd: string[]) => {
  const r = Bun.spawnSync(cmd, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const hs = (...a: string[]) => run([process.execPath, HS, ...a]);
const commit = (subject: string, state: string) => {
  writeFileSync(join(root, "reg.json"), JSON.stringify([{ id: "X-1", what: "the lamp flickers", state, kind: "defect", pri: "P1" }]));
  run(["git", "add", "-A"]);
  run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", subject]);
};
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-provider-steps-"));
  run(["git", "init", "-q", "-b", "main"]);
  writeFileSync(join(root, "lamp.test.ts"), 'import { test } from "bun:test";\ntest("is lit", () => {});\n');
  writeFileSync(join(root, "provider.ts"), `const items = JSON.parse(await Bun.file("reg.json").text());
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
const pins = [{ id: "OR-1", capability: "lamps", claim: "the lamp is lit", holds: false, proofs: [{ file: "lamp.test.ts", test: "is lit" }] }];
console.log(JSON.stringify({ schema: 1, revision, items, pins, capabilities: [{ id: "lamps", label: "Lamps" }] }));
`);
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["provider:own"]\n\n[atlas]\nsource = "provider:own"\n\n[provider.own]\ncommand = "bun provider.ts"\ninputs = ["reg.json", "provider.ts"]\n');
  commit("Start", "open");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the step hs verify and hs next give for a provider's pin opens it, and running it says what proves it (NS-805)", () => {
  const verify = hs("verify");
  expect(verify.code).toBe(1);
  expect(verify.out).toContain("next: hs pin OR-1");
  expect(verify.out).not.toContain("--run --fresh");
  expect(hs("next").out).toMatch(/fix +hs pin OR-1 /);
  expect(hs("pin", "OR-1")).toMatchObject({ code: 0, out: expect.stringContaining("proved by lamp.test.ts") });
  expect(hs("pin", "OR-1", "--run")).toMatchObject({ code: 2, err: expect.stringContaining("`hs verify` asks its provider again, `hs proofs run lamp.test.ts` runs what proves it") });
  expect(hs("validate", "lamps")).toMatchObject({ code: 2, err: expect.stringContaining("so nothing ran: `hs verify` asks it; `hs proofs run lamp.test.ts` runs what proves it") });
}, 60_000);

test("an item's past is what the provider's kept versions say, or is said not to be known (NS-803)", () => {
  expect(hs("register", "history", "X-1").out).toContain("added      not known: the register comes from the provider own, and none of its past is kept here; hs facts refresh register reads it");
  commit("X-1: mend the lamp", "closed");
  hs("facts", "refresh", "register");
  const out = hs("register", "history", "X-1").out;
  expect(out).toMatch(/changed .*state open → closed .*X-1: mend the lamp/);
  expect(out).toMatch(/added {6}by \d{4}-\d\d-\d\d, in the oldest of the 2 versions kept of what own gave/);
}, 60_000);
