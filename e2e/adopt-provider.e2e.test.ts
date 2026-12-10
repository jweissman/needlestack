// Issue #5: adopting hs in a repository whose authority is its own control plane (examples/ledger), through the
// real CLI. init recognises the appliance and proposes no Markdown table; adoption reads it as a provider; parity
// and shadow observations gather the evidence; readiness refuses until it holds; promotion never touches a census.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, type Fixture } from "./harness.ts";

const REPO = new URL("..", import.meta.url).pathname;
const PROVIDE = "bun scripts/haystack.ts provide";
const ORACLE = "bun scripts/haystack.ts verify --json";

describe("adopting hs over an existing control plane", () => {
  let f: Fixture;
  beforeAll(() => {
    f = fixture({}, "ledger");
    // The appliance imports needlestack's provider helpers, as an adopter's would after `bun add`.
    mkdirSync(join(f.root, "node_modules"), { recursive: true });
    symlinkSync(REPO, join(f.root, "node_modules/needlestack"));
    // NS-476: a worktree has no node_modules, so adoption writes [adopt] link for a repository with one and a lockfile.
    writeFileSync(join(f.root, "bun.lock"), "");
    f.git("add", "bun.lock");
    f.git("commit", "-qm", "lockfile");
  });
  afterAll(() => f?.cleanup());

  test("1. hs init sees the control plane, proposes no table, and init --apply writes nothing", async () => {
    const r = await f.hs("init");
    expect(r.stdout).toContain("Existing control plane detected");
    expect(r.stdout).toContain(`hs adopt provider --command "${PROVIDE}" --oracle "${ORACLE}"`);
    // Decoys stay decoys: the sprint page and the nightly report are not proposed as the register.
    expect(r.stdout).not.toMatch(/^\[register\]\nsources = \["doc\/(sprint|nightly)/m);
    await f.hs("init", "--apply");
    expect(existsSync(join(f.root, ".haystack"))).toBe(false);
  });

  test("2–3. the adoption plan writes nothing; the provider check passes; --apply writes the plan's files", async () => {
    const args = ["adopt", "provider", "--command", PROVIDE, "--oracle", ORACLE, "--inputs", "doc/** features/** scripts/** src/**"];
    const plan = await f.hs(...args);
    expect(plan.code).toBe(0);
    expect(plan.stdout).toContain(".haystack");
    expect(f.git("status", "--porcelain")).toBe("");
    expect((await f.hs(...args, "--apply")).code).toBe(0);
    const check = await f.hs("provider", "check", "--name", "native");
    expect(check.code, check.stdout + check.stderr).toBe(0);
  });

  test("4. a cold hs verify passes and the census is written by the ratchet, not by adoption", async () => {
    // Declare how to remove a capability: the map is JSON, so hs has no file-and-line default for it.
    const config = await f.read(".haystack");
    await f.write(".haystack", `${config}\n[adopt.mutations]\nmissing_capability = "bun -e 'const f = \\"doc/feature-map.json\\"; const m = await Bun.file(f).json(); m.capabilities = m.capabilities.filter((c) => c.id !== \\"accounts\\"); await Bun.write(f, JSON.stringify(m))'"\n`);
    const v = await f.hs("verify");
    expect(v.code, v.stdout + v.stderr).toBe(0);
    expect((await f.hs("ratchets", "--update")).code).toBe(0);
    const census = JSON.parse(await f.read("ratchets/haystack-census.json"));
    expect(JSON.stringify(census)).toContain("LG-1");
    f.git("add", "-A");
    f.git("commit", "-qm", "adopt hs over the ledger appliance");
  });

  test("5. parity: every acceptance case agrees between hs and the native gate", async () => {
    const r = await f.hs("adopt", "parity", "--json");
    const run = r.json();
    const verdicts = Object.fromEntries(run.cases.map((c: any) => [c.case, c.verdict]));
    expect(verdicts, r.stdout).toMatchObject({ unchanged: "agree", cold: "agree", warm: "agree", "missing item": "agree", "missing pin": "agree", "missing capability": "agree", "provider failure": "agree", "malformed output": "agree", "truncated output": "agree", "changed input": "agree", recovery: "agree" });
    expect(r.code).toBe(0);
    // Parity ran in a throwaway worktree: nothing here changed.
    expect(f.git("status", "--porcelain")).toBe("");
  }, 120_000);

  const observe = async (message: string) => {
    await f.write("NOTES.md", `${message}\n`);
    f.git("add", "-A");
    f.git("commit", "-qm", message);
    return f.hs("shadow", "--adoption");
  };

  test("6–8. shadow observations accumulate; readiness refuses, names an unexplained disagreement, then holds", async () => {
    const first = await observe("revision 1");
    expect(first.stdout).toContain("hs passes, native passes");
    expect((await f.hs("shadow", "report", "--gate-readiness")).stdout).toContain("not ready: 1 of 5 revisions observed");
    expect((await f.hs("adopt", "promote")).code).toBe(1);

    // A stale ID in the native census: the native gate fails, hs passes. A disagreement, and it blocks.
    const census = JSON.parse(await f.read("ratchets/census.json"));
    await f.write("ratchets/census.json", JSON.stringify({ ...census, ids: [...census.ids, "LG-99"] }));
    const odd = await observe("revision 2");
    expect(odd.stdout).toContain("they disagree");
    const stale = f.revision();
    await f.write("ratchets/census.json", JSON.stringify(census));
    for (const n of [3, 4, 5]) await observe(`revision ${n}`);
    const blocked = await f.hs("shadow", "report", "--gate-readiness");
    expect(blocked.code).toBe(1);
    expect(blocked.stdout).toContain("unexplained parity disagreement");

    // Explained in config, at the revision: it no longer blocks, and the report still lists it.
    await f.write(".haystack", `${await f.read(".haystack")}\n[adopt.explained]\n${stale} = "the native census held LG-99, which never existed"\n`);
    f.git("add", "-A");
    f.git("commit", "-qm", "explain the stale census disagreement");
    const ready = await f.hs("shadow", "report", "--gate-readiness");
    expect(ready.stdout).toContain("explained: the native census held LG-99");
    expect(ready.stdout).toContain("no known blocker");
    expect(ready.code).toBe(0);
  }, 120_000);

  test("9–10. promotion plans the hs gate, retires the shadow workflow, writes a receipt, and leaves the census alone", async () => {
    const before = await f.read("ratchets/haystack-census.json");
    const plan = await f.hs("adopt", "promote");
    expect(plan.code).toBe(0);
    expect(plan.stdout).toContain(".github/workflows/haystack.yml");
    expect(existsSync(join(f.root, ".github/workflows/haystack.yml"))).toBe(false);
    expect((await f.hs("adopt", "promote", "--apply")).code).toBe(0);
    expect(existsSync(join(f.root, ".github/workflows/haystack.yml"))).toBe(true);
    expect(existsSync(join(f.root, ".github/workflows/haystack-shadow.yml"))).toBe(false);
    expect(JSON.parse(await f.read(".haystack-adoption.json")).window.revisions).toBeGreaterThanOrEqual(5);
    expect(await f.read("ratchets/haystack-census.json")).toBe(before);
  });
});
