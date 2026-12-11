import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAtlas } from "./atlas.ts";
import { asPins, lastProvided, providePins, providerSavedPath, readManifest } from "./providers.ts";

const { atlas } = parseAtlas("## I. World\n- `travel` Travel\n  - pin: a road joins → t.test.ts › road\n", "a.md");
const atlasIds = new Set(["travel/a-road-joins"]);
const REV = "5bd1e2c54ed8f03eb62f8c95370e4168a20c820c";
const pin = (over: Record<string, unknown> = {}) => ({ id: "travel/gold", capability: "travel", claim: "gold is continuous", proofs: [{ file: "spec/t.kyr", test: "gold" }], holds: true, ...over });
const manifest = (pins: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({ schema: 1, revision: REV, pins, ...over });

test("a manifest's pins join the atlas's, with their proofs; one that fails says why", () => {
  const r = readManifest("specs", manifest([pin(), pin({ id: "travel/silver", holds: false, detail: ["expected 2, got 3"] })]), "5bd1e2c+dirty", atlas, atlasIds);
  expect(r.faults).toEqual([]);
  expect(r.pins.map((p) => [p.name, p.holds, p.detail])).toEqual([["travel/gold", true, []], ["travel/silver", false, ["expected 2, got 3"]]]);
  expect(r.proofs["travel/gold"]).toEqual([{ file: "spec/t.kyr", test: "gold" }]);
});

test("a provider fails closed: nothing it says is dropped silently, and nothing doubtful holds", () => {
  const faults = (text: string, revision = "5bd1e2c") => readManifest("specs", text, revision, atlas, atlasIds).faults;
  expect(faults("all good!")).toEqual(["provider specs printed no JSON manifest"]);
  expect(faults('[{"id":"X-1"}]')[0]).toContain("provider specs: the provider printed a bare JSON array of 1 entry");
  expect(faults(manifest([], { schema: 2 }))).toEqual(["provider specs: manifest schema 2 is not 1"]);
  expect(faults(manifest([pin()]), "aaaaaaa")).toEqual([`provider specs: manifest is for revision ${REV}, not aaaaaaa`]);
  const bad = readManifest("specs", manifest([pin(), pin(), pin({ id: "travel/a-road-joins" }), pin({ id: "x/y", capability: "sound" }), pin({ id: "travel/z", holds: "yes" })]), "5bd1e2c", atlas, atlasIds);
  expect(bad.faults).toEqual([
    "provider specs: travel/gold is listed twice",
    "provider specs: travel/a-road-joins is also in the atlas; a pin has one owner",
    'provider specs: x/y: capability "sound" is not in the atlas',
    "provider specs: travel/z: holds is not true or false",
  ]);
  expect(bad.pins.filter((p) => !p.holds).map((p) => p.name)).toEqual(["travel/gold", "travel/a-road-joins", "x/y", "travel/z"]);
  // A fault that names no pin becomes a pin of its own that does not hold.
  expect(asPins([{ provider: "specs", revision: "r", at: "", pins: [], faults: ["provider specs exited 1: boom"], proofs: {} }])).toEqual([
    { name: "provider:specs", capability: "", claim: "provider specs exited 1: boom", holds: false, detail: ["provider specs exited 1: boom"] },
  ]);
});

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-provider-"));
  mkdirSync(join(root, ".git"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("one run for every reader: the result is saved for health, and a failed command is a fault", async () => {
  const config = { provider: { specs: { command: "spec-pins" } } };
  let runs = 0;
  const run = async () => (runs++, { exitCode: 0, stdout: manifest([pin()]), tail: [] });
  const [r] = await providePins({ root, revision: "5bd1e2c", run }, config, atlas, atlasIds);
  expect([runs, r!.pins[0]!.holds]).toEqual([1, true]);
  expect(lastProvided(root, config)[0]!.pins.map((p) => p.name)).toEqual(["travel/gold"]);
  const refused = async () => ({ exitCode: 1, stdout: "", tail: ["listen EPERM"], outcome: "refused" });
  const [f] = await providePins({ root, revision: "5bd1e2c", run: refused }, config, atlas, atlasIds);
  expect(f!.faults).toEqual(["provider specs was refused by the sandbox: listen EPERM"]);
});

test("the items verb: a provider keeps register items where they live; a malformed one is a fault, never dropped silently", async () => {
  const r = readManifest("specs", JSON.stringify({ schema: 1, revision: REV, items: [{ id: "MG-20", what: "trains at night", state: "wanted", capability: "travel" }, { id: "MG-21", what: "no state" }, { id: "MG-20", what: "again", state: "open" }] }), "5bd1e2c", atlas, atlasIds);
  expect(r.items).toEqual([{ id: "MG-20", what: "trains at night", state: "wanted", capability: "travel", kind: undefined, pri: undefined, file: undefined, line: undefined }]);
  expect(r.faults).toEqual(["provider specs: item MG-21 needs an id, what and state", "provider specs: item MG-20 is listed twice"]);
});

test("provider memory follows a linked worktree's real git dir", async () => {
  const repo = mkdtempSync(join(tmpdir(), "hs-provider-repo-"));
  const worktree = mkdtempSync(join(tmpdir(), "hs-provider-worktree-"));
  rmSync(worktree, { recursive: true });
  const git = (args: string[], cwd = repo) => Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  try {
    expect(git(["init", "-q"]).exitCode).toBe(0);
    git(["config", "user.email", "hs@example.test"]); git(["config", "user.name", "Haystack"]);
    writeFileSync(join(repo, "seed"), "one\n"); git(["add", "seed"]); git(["commit", "-qm", "seed"]);
    expect(git(["worktree", "add", "-q", "--detach", worktree]).exitCode).toBe(0);
    expect(providerSavedPath(worktree, "specs").startsWith(join(worktree, ".git"))).toBe(false);
    const config = { provider: { specs: { command: "spec-pins" } } };
    const run = async () => ({ exitCode: 0, stdout: manifest([pin()]), tail: [] });
    await providePins({ root: worktree, revision: "5bd1e2c", run }, config, atlas, atlasIds);
    expect(lastProvided(worktree, config)[0]!.pins.map((p) => p.name)).toEqual(["travel/gold"]);
  } finally {
    git(["worktree", "remove", "--force", worktree]);
    rmSync(repo, { recursive: true, force: true });
    rmSync(worktree, { recursive: true, force: true });
  }
});
