import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAtlas } from "./atlas.ts";
import { localState } from "./ledger.ts";
import { acceptedResults, asPins, lastAttempt, lastWords, lastProvided, providePins, providerSavedPath, publishAccepted, readAcceptedManifest, readManifest, type ProviderResult } from "./providers.ts";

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

// NS-608: accepted results are generation-qualified; one manifest names one generation, whole.
describe("accepted provider generations (NS-608)", () => {
  const result = (provider: string, tag: string): ProviderResult => ({ provider, revision: "5bd1e2c", at: "2026-12-16T10:00:00.000Z", pins: [], proofs: {}, faults: [], items: [{ id: tag, what: tag, state: "open" }] });
  const tagsOf = (root: string) => [...acceptedResults(root).values()].map((r) => `${r.provider}:${r.items![0]!.id}`).sort();
  const fresh = () => {
    const root = mkdtempSync(join(tmpdir(), "hs-ns608-"));
    mkdirSync(join(root, ".git"));
    return root;
  };

  test("an interrupted publish leaves the previous generation fully readable", () => {
    const root = fresh();
    try {
      publishAccepted(root, [result("a", "A1"), result("b", "B1")]);
      expect(tagsOf(root)).toEqual(["a:A1", "b:B1"]);
      // A crash after the new generation's results and before the manifest rename: results on disk, manifest untouched.
      const dir = localState(root, "providers");
      mkdirSync(join(dir, "gen-crashed"));
      writeFileSync(join(dir, "gen-crashed", "a.json"), JSON.stringify(result("a", "A2")));
      writeFileSync(join(dir, "gen-crashed", "b.json"), "{ torn");
      writeFileSync(join(dir, "accepted.json.gen-crashed.next"), "{ torn");
      expect(tagsOf(root)).toEqual(["a:A1", "b:B1"]);
      // The next publish replaces it whole, and the sweep never removes what the manifest names.
      publishAccepted(root, [result("a", "A3"), result("b", "B3")], 0);
      expect(tagsOf(root)).toEqual(["a:A3", "b:B3"]);
      expect(readdirSync(dir).filter((f) => f.startsWith("gen-"))).toHaveLength(1);
      expect(readdirSync(dir).some((f) => f.endsWith(".next"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("two overlapping verifies never yield a mixed read", () => {
    const root = fresh();
    try {
      publishAccepted(root, [result("a", "X1"), result("b", "X1")]);
      // A reader opened the manifest, then a second verify published and swept (grace 0) before it read the files.
      const opened = readAcceptedManifest(root)!;
      publishAccepted(root, [result("a", "Y1"), result("b", "Y1")], 0);
      expect(Object.values(opened.providers).every((f) => f.startsWith(opened.generation))).toBe(true);
      // Every full read sees one generation, never an X with a Y.
      for (let i = 0; i < 20; i++) {
        publishAccepted(root, [result("a", `Z${i}`), result("b", `Z${i}`)], 0);
        const tags = [...acceptedResults(root).values()].map((r) => r.items![0]!.id);
        expect(new Set(tags).size).toBe(1);
      }
      // A provider accepted alone (providePins) keeps the others' files from the current generation.
      publishAccepted(root, [result("a", "Q")]);
      expect(tagsOf(root)).toEqual(["a:Q", "b:Z19"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the old layout is no accepted result, and attempts are kept apart", () => {
    const root = fresh();
    try {
      const dir = localState(root, "providers");
      mkdirSync(dir, { recursive: true });
      writeFileSync(providerSavedPath(root, "a"), JSON.stringify(result("a", "OLD")));
      expect(lastProvided(root, { provider: { a: { command: "x" } } })).toEqual([]);
      writeFileSync(join(dir, "a.attempt.json"), JSON.stringify({ ...result("a", "ATT"), faults: ["failed"] }));
      publishAccepted(root, [result("a", "A1")]);
      expect(lastProvided(root, { provider: { a: { command: "x" } } })[0]!.items![0]!.id).toBe("A1");
      expect(lastAttempt(root, "a")!.faults).toEqual(["failed"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

test("a provider's failure is told by the line that names it, not by the stack trace after it", () => {
  expect(lastWords(["12 | throw new Error()", "error: gh issue list failed: no network", "      at run (/r/p.ts:9:40)", "", "Bun v1.4.4 (macOS arm64)"])).toBe("error: gh issue list failed: no network");
  expect(lastWords(["TypeError: x is not a function", "    at p.js:3"])).toBe("TypeError: x is not a function");
  expect(lastWords(["reading", "", "listen EPERM"])).toBe("reading listen EPERM");
});
