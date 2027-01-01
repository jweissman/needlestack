// A provider that fails, and that never gave anything hs accepted, is not an empty repository (NS-827). Every command that reads is asked here of a
// house whose provider crashes: each names the fault, or is below, because the register has no part in what it says.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { READS } from "../scripts/adopter-times.ts";

const HS = join(import.meta.dir, "../bin/hs");
const root = mkdtempSync(join(tmpdir(), "hs-unread-"));
const git = (...a: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root }).exitCode).toBe(0);
const hs = async (...words: string[]) => {
  const p = Bun.spawn([process.execPath, HS, ...words], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 30_000, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, said: out + err };
};
const FAULT = "the cellar is flooded";

/** What these say is of the code, of git, of hs itself or of files kept here. */
const NOT_ITS_BUSINESS = [
  "repo", "repo hotspots", "repo nightly", "proofs", "ratchets", "boundaries", "domains", "baselines", "facts", "facts changed", "facts report changes-together", "list", "upkeep", "mission", "plan", "notes",
  "decisions", "initiatives", "lane", "lane ids", "landing", "help ideas", "capabilities", "support", "state", "stay", "explain verify",
];

beforeAll(async () => {
  const write = (p: string, t: string) => (mkdirSync(dirname(join(root, p)), { recursive: true }), writeFileSync(join(root, p), t));
  write("src/lamp.ts", "export const lamp = 1;\n");
  write(".haystack", '[register]\nsources = ["provider:native"]\n\n[atlas]\nsource = "provider:native"\n\n[provider.native]\ncommand = "bun tools/provide.ts"\n\n[stream.hall]\nwhere = "capability = lamp"\n\n[epic.light]\nwhere = "capability = lamp"\n');
  write("tools/provide.ts", `console.error("${FAULT}"); process.exit(1);\n`);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "one");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  write("src/lamp.ts", "export const lamp = 2;\n");
  await hs("verify");
}, 30_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("every reading command names the fault of a provider that gave nothing, or has nothing to do with the register (NS-827)", async () => {
  const silent: string[] = [];
  const left = [...READS];
  const one = async () => {
    for (let c = left.shift(); c !== undefined; c = left.shift()) {
      const words = c.split(" ").filter(Boolean).flatMap((w) => (w === "ITEM" ? ["D-5"] : w === "FILE" ? ["src/lamp.ts"] : w === "WORDS" ? ["lamp", "flickers"] : [w]));
      // Asked three times: an answer that was kept says so as the first one did (NS-842).
      for (let i = 0; i < 3; i++) if (!(await hs(...words)).said.includes("provider native exited 1")) { silent.push(c); break; }
    }
  };
  await Promise.all([one(), one(), one()]);
  expect(silent.sort()).toEqual([...NOT_ITS_BUSINESS].sort());
}, 120_000);

test("hs list of what the provider keeps names the fault, though hs list alone only says the kinds (NS-1044)", async () => {
  for (const kind of ["items", "pins"]) expect((await hs("list", kind)).said).toContain("provider native exited 1");
});

test("an item is not filed in a register that was not read, and the fault is named", async () => {
  for (const verb of ["bug", "feature"]) {
    const r = await hs(verb, "the lamp hums at night");
    expect([r.code, r.said]).toEqual([2, expect.stringContaining("provider native exited 1")]);
  }
});

test("what a change affects is then not known, which is not nothing to run", async () => {
  const [plain, json, ids, ci] = await Promise.all([hs("assess"), hs("assess", "--json"), hs("assess", "--ids"), hs("ci")]);
  expect(plain).toMatchObject({ code: 1 });
  expect(plain.out).toContain("Not known: what it affects of the promises of provider:native");
  expect(plain.out).not.toMatch(/Nothing to run|No promise's proof is touched/);
  expect(JSON.parse(json.out)).toMatchObject({ unread: [expect.stringContaining(FAULT)], next: ["hs verify"] });
  expect(ids).toMatchObject({ code: 1, out: "" });
  expect(ids.said).toContain(FAULT);
  expect(ci.out).toContain("### ? Haystack: the register was not read");
  expect(ci.out).not.toMatch(/nothing to judge|No pin's proving test changed/);
});
