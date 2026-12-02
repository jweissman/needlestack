// Tier-0 tests: canned pal voices (jokes) are allowed here and nowhere else.
// Everything a test spawns inherits this, so e2e pals stay offline too.
process.env.PALS_CANNED = "1";

// Every test run gets its own temp dir, removed when the run ends (NS-147): temp repos, lanes
// (lanesHome follows tmpdir), actor workspaces and pin runs no longer pile up in the system temp dir.
// Spawned commands inherit it when a test passes process.env through.
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const own = mkdtempSync(join(tmpdir(), "needlestack-test-"));
process.env.TMPDIR = own;
// A global afterAll in the preload runs once, after every file (process exit hooks do not fire under bun test).
afterAll(() => rmSync(own, { recursive: true, force: true }));
