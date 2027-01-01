// Tier-0 tests: canned pal voices (jokes) are allowed here and nowhere else.
// Everything a test spawns inherits this, so e2e pals stay offline too.
process.env.PALS_CANNED = "1";
// Tier-0 never reaches a model: no near-duplicate embeddings from hs register add or hs note (NS-199).
process.env.HAYSTACK_EMBED_ENDPOINT = "";
// Tier-0 never reaches GitHub: hs release skips its gh lookups (NS-499).
process.env.HAYSTACK_OFFLINE = "1";
// bun test runs in UTC; every hs a test spawns inherits TZ, so "today" is the same day on both sides at any hour.
process.env.TZ ??= "UTC";
// A gate's progress lines are for the person at the terminal; tests read hs output and never see them (NS-518).
delete process.env.HAYSTACK_PROGRESS;
// A suite run as a heavy task (NS-542) inherits the slot its parent holds; tests take and test slots of their own.
delete process.env.HAYSTACK_SLOT;

// hs check runs a red again where the machine is busy (NS-1171), and under the suite it always is: a test says itself when it means that.
process.env.HAYSTACK_LOAD = "0.5";

// A repository a test makes lives for seconds, so git's upkeep of it is waste: after a commit git starts `git maintenance` (2,036 of the suite's 27,409
// git processes), a new repository gets 15 sample hooks, and every object is flushed to disk (NS-675). An empty hooks directory stays: tests write there.
const quiet = [["maintenance.auto", "false"], ["gc.auto", "0"], ["core.fsync", "none"]] as const;
quiet.forEach(([k, v], i) => ((process.env[`GIT_CONFIG_KEY_${i}`] = k), (process.env[`GIT_CONFIG_VALUE_${i}`] = v)));
process.env.GIT_CONFIG_COUNT = String(quiet.length);
process.env.GIT_TEMPLATE_DIR = join(import.meta.dir, "git-template");

// A child started without `env` gets the environment bun was started with, not the one set above (bun 1.4.4), so a test that forgot it
// reached the machine's own embedding server and passed only where one runs (CI at c1f2b16, 2026-12-22). Every spawn here inherits process.env.
// In the parallel suite, hs is the compiled one (compiled-hs.ts says why).
const compiled = process.env.BUN_TEST_WORKER_ID ? await import("./compiled-hs.ts") : undefined;
const binary = await compiled?.compiledHs(tmpdir());
if (binary) process.env.NEEDLESTACK_COMPILED_HS = binary;
else delete process.env.NEEDLESTACK_COMPILED_HS;
const own = (argv: unknown) => (binary ? compiled!.withCompiled(argv, binary) : argv);
for (const f of ["spawn", "spawnSync"] as const) {
  const real = Bun[f] as (...a: unknown[]) => unknown;
  const sealed = (cmd: unknown, options?: object) =>
    Array.isArray(cmd) ? real(own(cmd), { env: process.env, ...options }) : real({ env: process.env, ...(cmd as object), cmd: own((cmd as { cmd: unknown }).cmd) });
  (Bun as unknown as Record<string, unknown>)[f] = sealed;
}

// Every test run gets its own temp dir, removed when the run ends (NS-147): temp repos, lanes
// (lanesHome follows tmpdir), actor workspaces and pin runs no longer pile up in the system temp dir.
// Spawned commands inherit it when a test passes process.env through.
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const scratch = mkdtempSync(join(tmpdir(), "needlestack-test-"));
process.env.TMPDIR = scratch;
// New lanes default to a folder beside their repository (NS-452); tests keep them in their own temp dir.
process.env.HAYSTACK_LANES = join(scratch, "lanes");
// A global afterAll in the preload runs once, after every file (process exit hooks do not fire under bun test).
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// Tests commit in their own temp repositories. A fresh machine (a CI runner, a newcomer's laptop) has no git identity,
// and every commit failed there with "Author identity unknown" (found by CI on 2026-12-04). Give tests one when the
// machine has none; a real identity is never overridden.
const { spawnSync } = await import("node:child_process");
const has = (key: string) => spawnSync("git", ["config", "--get", key]).stdout?.toString().trim();
// What the suite runs in this repository is not use of it, so hs does not note it in the log of commands run (NS-838).
const common = spawnSync("git", ["-C", import.meta.dir, "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout?.toString().trim();
if (common) process.env.HAYSTACK_TASK_OF = common;
if (!process.env.GIT_AUTHOR_NAME && !has("user.name")) process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "needlestack tests";
if (!process.env.GIT_AUTHOR_EMAIL && !has("user.email")) process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "tests@needlestack.invalid";

// A loaded machine (several suites at once, a landing beside lane agents) ran git-heavy tests past bun's 5 s
// default and failed landings that had nothing wrong with them (NS-486). A test that truly hangs still fails, later.
// Bun applies this to the first test file only (NS-496, bun 1.4.4): gates run `bun test --timeout 20000` ([support.test]).
const { setDefaultTimeout } = await import("bun:test");
setDefaultTimeout(20_000);
