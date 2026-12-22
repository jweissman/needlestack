// The adoption candidate (NS-319, Kyrie's N5): the acceptance matrix in docs/design/2026-12-04-kyrie-next-attempt.md,
// walked in a fresh clone of examples/magpie configured as docs/haystack/providers.md says, with a provider as the
// authority for part of the register. Cold, warm, reports, a missing ID, a failed provider, invalidation, a corrupt
// cache and a linked worktree. Every case is a stop, not a warning.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture, run, HS, type Fixture } from "./harness.ts";

/** The one configuration a provider-backed repository needs (the same text is in docs/haystack/providers.md). */
export const CANDIDATE_CONFIG = `[register]
sources = ["doc/buglist.md", "provider:specs"]
prefixes = ["PG", "SS"]

[atlas]
source = "doc/features.md"
aliases = { "page-ui" = "page.render" }

[provider.specs]
description = "magpie's .mag specs"
command = "bun script/spec-pins.ts"
inputs = ["spec/**", "src/**", "script/spec-pins.ts"]
census = "ratchets/specs-census.json"
`;

describe("the adoption candidate, from a fresh clone", () => {
  let origin: Fixture;
  let clone: string;
  const env = { HAYSTACK_RUNNER: "local:e2e", HAYSTACK_TELEMETRY: undefined, HAYSTACK_SESSION: undefined, NEEDLE_JOB: undefined };
  const hs = (root: string, ...args: string[]) => run([process.execPath, HS, "--root", root, ...args], root, env);
  const git = (root: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.email=e2e@example.invalid", "-c", "user.name=e2e", ...args], { cwd: root, stderr: "pipe" });
  const read = (path: string) => Bun.file(join(clone, path)).text();
  const write = (path: string, text: string) => Bun.write(join(clone, path), text);
  const state = (root: string, path: string) => join(git(root, "rev-parse", "--absolute-git-dir").stdout.toString().trim(), "haystack", path);
  const snapshot = (root = clone) => JSON.parse(readFileSync(state(root, "providers/accepted.json"), "utf8")).snapshot;

  beforeAll(async () => {
    origin = fixture({}, "magpie");
    await origin.write(".haystack", CANDIDATE_CONFIG);
    origin.git("add", "-A");
    origin.git("commit", "-qm", "adopt hs with a provider");
    clone = join(mkdtempSync(join(tmpdir(), "needlestack-candidate-")), "magpie");
    expect(git(origin.root, "clone", "-q", origin.root, clone).exitCode).toBe(0);
  });
  afterAll(() => {
    origin.cleanup();
    rmSync(join(clone, ".."), { recursive: true, force: true });
  });

  test("cold: no local state; verify runs the provider, passes, and accepts one snapshot", async () => {
    expect(existsSync(state(clone, "providers"))).toBe(false);
    const v = await hs(clone, "verify");
    expect(v.code).toBe(0);
    const s = snapshot();
    expect([s.by, s.providers[0].items, s.providers[0].pins]).toEqual(["verify", 4, 2]);
    // A census starts from what the provider gave, and is checked in like any baseline.
    expect((await hs(clone, "ratchets", "--update")).stdout).toContain("census specs: +8");
    git(clone, "add", "-A");
    git(clone, "commit", "-qm", "hold the census");
    expect((await hs(clone, "verify")).code).toBe(0);
  });

  test("warm: the same verdict and the same identity sets", async () => {
    const before = snapshot();
    expect((await hs(clone, "verify")).code).toBe(0);
    const after = snapshot();
    expect([after.providers[0].item_set, after.providers[0].pin_set]).toEqual([before.providers[0].item_set, before.providers[0].pin_set]);
    expect(after.providers[0].input).toBe(before.providers[0].input);
  });

  test("reports: stats, atlas and the register name the same items and pins, and nothing is stale", async () => {
    const stats = await hs(clone, "stats", "all");
    expect(stats.stdout).toContain("facts      provided 4 items · 2 pins, accepted by verify");
    expect(stats.stdout).not.toContain("stale");
    const atlas = (await hs(clone, "atlas", "--json")).json();
    // Four pins written in doc/features.md and two the provider vouches for: one relation.
    expect(atlas.totals.pins).toBe(6);
    expect(atlas.stale).toBeUndefined();
    const items = (await hs(clone, "register", "--json")).json().items.filter((i: { source: string }) => i.source === "provider:specs");
    expect(items.map((i: { id: string }) => i.id)).toEqual(["MG-10", "MG-11", "MG-20", "MG-21"]);
  });

  test("a missing item fails by name, however the count looks", async () => {
    const wanted = await read("spec/wanted.mag");
    await write("spec/wanted.mag", wanted.replace(/scenario harbour-tides[\s\S]*$/, ""));
    const v = await hs(clone, "verify");
    expect(v.code).toBe(1);
    expect(v.stdout + v.stderr).toContain("MG-21 disappeared from provider specs");
    await write("spec/wanted.mag", wanted);
  });

  test("a failed provider fails closed; views keep the accepted snapshot and say the attempt failed", async () => {
    const before = snapshot();
    const script = await read("script/spec-pins.ts");
    await write("script/spec-pins.ts", 'console.error("reader broke"); process.exit(2);\n');
    const v = await hs(clone, "verify");
    expect(v.code).toBe(1);
    expect(v.stdout + v.stderr).toContain("provider specs exited 2");
    expect(snapshot().accepted).toBe(before.accepted);
    expect((await hs(clone, "atlas", "--json")).json().stale).toContain("the last attempt failed");
    await write("script/spec-pins.ts", script);
    expect((await hs(clone, "verify")).code).toBe(0);
  });

  test("invalidation: changing a declared input runs the provider again, with the runner's own words", async () => {
    const spec = await read("spec/travel.mag");
    await write("spec/travel.mag", spec.replace("= Dover by sea", "= Calais by sea"));
    const v = await hs(clone, "verify");
    expect(v.code).toBe(1);
    expect(v.stdout + v.stderr).toContain("(pin travel.sea/ferry-names-port)");
    await write("spec/travel.mag", spec);
    expect((await hs(clone, "verify")).code).toBe(0);
  });

  test("a corrupt cache or accepted result is never read as an empty source", async () => {
    writeFileSync(state(clone, "providers/accepted.json"), "{ not json");
    for (const name of ["cache.json", "checks.json"]) if (existsSync(state(clone, name))) writeFileSync(state(clone, name), "garbage");
    const lint = (await hs(clone, "lint", "--json")).json();
    // NS-605: lint is a read and no longer reruns the provider; a corrupt result is an error, never an empty source, until verify refreshes it.
    expect(lint.errors.map((e: { rule: string; where: string }) => `${e.rule} ${e.where}`)).toEqual(["missing-source provider:specs"]);
    expect((await hs(clone, "verify")).code).toBe(0);
    expect((await hs(clone, "lint", "--json")).json().errors).toEqual([]);
    expect(snapshot().providers[0].items).toBe(4);
    expect((await hs(clone, "register", "--json")).json().items.filter((i: { source: string }) => i.source === "provider:specs")).toHaveLength(4);
  });

  test("a linked worktree keeps its own state in its real git dir, and every view sees every item", async () => {
    const wt = join(clone, "..", "wt");
    expect(git(clone, "worktree", "add", "-q", "--detach", wt).exitCode).toBe(0);
    expect((await hs(wt, "verify")).code).toBe(0);
    expect(snapshot(wt).providers[0].items).toBe(4);
    expect((await hs(wt, "stats", "all")).stdout).toContain("facts      provided 4 items · 2 pins");
    expect((await hs(wt, "register", "--json")).json().items.filter((i: { source: string }) => i.source === "provider:specs")).toHaveLength(4);
    git(clone, "worktree", "remove", "--force", wt);
  });
});
