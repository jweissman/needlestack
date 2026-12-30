// What hs advises about a provider's pin can be followed (NS-805), and what a provider's register says of an item's past (NS-803, NS-811).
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
  expect(verify.out).toContain("next: hs pins OR-1");
  expect(verify.out).not.toContain("--run --fresh");
  expect(hs("next").out).toMatch(/fix +hs pins OR-1 /);
  expect(hs("pins", "OR-1")).toMatchObject({ code: 0, out: expect.stringContaining("proved by lamp.test.ts") });
  expect(hs("pins", "OR-1", "--run")).toMatchObject({ code: 2, err: expect.stringContaining("`hs verify` asks its provider again, `hs proofs run lamp.test.ts` runs what proves it") });
  // The spec is one hs can run, so it is run; the provider's no is hs verify's to say. validate is a name for it (NS-901).
  for (const name of ["check", "validate"]) expect(hs(name, "lamps")).toMatchObject({ code: 0, out: expect.stringMatching(/1 of 1 proved[\s\S]*1 run/) });
}, 60_000);

test("an item's past is what the provider's kept versions say, or is said not to be known (NS-803)", () => {
  expect(hs("register", "history", "X-1").out).toContain("added      not known: the register comes from the provider own, and none of its past is kept here; hs facts refresh register reads it");
  commit("X-1: mend the lamp", "closed");
  hs("facts", "refresh", "register");
  const out = hs("register", "history", "X-1").out;
  expect(out).toMatch(/changed .*state open → closed .*X-1: mend the lamp/);
  expect(out).toMatch(/added {6}by \d{4}-\d\d-\d\d, in the oldest of the 2 versions kept of what own gave/);
}, 60_000);

test("a provider's past dates its items and counts its flow, as a file's does, and what is not kept is said (NS-811)", () => {
  const { flow } = JSON.parse(hs("stats", "--json").out);
  expect(flow.closed.map((e: { id: string }) => e.id)).toEqual(["X-1"]);
  expect(flow.opened).toEqual([]); // it was there in the oldest version kept, so nobody saw it open
  expect(flow.unseen_sources).toEqual(["provider:own"]);
  commit("X-1: the lamp flickers again", "open");
  hs("facts", "refresh", "register");
  expect(JSON.parse(hs("stats", "--json").out).flow.reopened.map((e: { id: string }) => e.id)).toEqual(["X-1"]);
}, 60_000);

test("files and a provider are one past, in order of time, open items counted together (NS-811)", async () => {
  const { pastOf, registerMirror } = await import("./item-history.ts");
  writeFileSync(join(root, "more.md"), "| ID | What | State |\n| --- | --- | --- |\n| Y-1 | the door sticks | open |\n");
  run(["git", "add", "more.md"]);
  run(["env", "GIT_COMMITTER_DATE=2020-01-01T00:00:00Z", "git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "Y-1: write down the door"]);
  const kept = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(await Bun.file(registerMirror(root, "own")!).bytes()))).chain.length;
  const past = await pastOf(root, { register: { sources: ["more.md", "provider:own"] }, provider: { own: { command: "bun provider.ts" } } });
  expect(past).toHaveLength(kept + 1);
  expect(past.map((v) => v.open)).toEqual([1, 2, 1, 2]); // the door, then the lamp: open, mended, open again
  expect(past[0]!.subject).toBe("Y-1: write down the door");
}, 60_000);
