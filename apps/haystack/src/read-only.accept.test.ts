// NS-605 acceptance (second agent): a read never runs a declared collector. Each fixture declares one collector
// (a provider reached through the register census, a command pin and a measure reached through mission targets)
// whose command touches a marker file; every read below must leave no marker behind. Temp repos, no network.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const env = { ...process.env, HAYSTACK_TELEMETRY: "off", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const run = (cwd: string, args: string[]) => Bun.spawnSync(args, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });

type Kind = "provider" | "pin" | "measure";
const BASE = '[register]\nsources = ["register.md"]\n';
const MISSION = '[missions]\nregister = "docs/missions.md"\ndir = "docs"\n';

function fixture(kind: Kind): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `hs-readonly-${kind}-`)));
  const put = (p: string, s: string) => writeFileSync(join(root, p), s);
  mkdirSync(join(root, "docs"));
  put(".gitignore", "*.marker\n");
  put("register.md", "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a benign fixture | feature | open | P2 |\n");
  if (kind === "provider") {
    put(".haystack", `${BASE}census = "census.json"\n[provider.example]\ncommand = "touch provider.marker; echo {}"\ninputs = ["register.md"]\n`);
    put("census.json", '{"items":[],"pins":[],"capabilities":[]}\n');
  } else {
    const decl = kind === "pin" ? '[pin.demo]\nclaim = "fixture pin"\ncommand = "touch pin.marker"\n' : '[measure.demo]\ncommand = "touch measure.marker; echo 1"\n';
    put(".haystack", BASE + MISSION + decl);
    put("docs/missions.md", "| id | name | state | started | target | brief |\n| --- | --- | --- | --- | --- | --- |\n| m1-alpha-r1 | Fixture | active | 2026-12-10 | 2026-12-24 | docs/brief.md |\n");
    put("docs/brief.md", `---\ngoal: "Review fixture"\ntargets:\n  - "${kind === "pin" ? "pins" : "measure:demo <= 2"}"\n---\n`);
  }
  run(root, ["git", "init", "-q", "-b", "main"]);
  run(root, ["git", "add", "."]);
  run(root, ["git", "commit", "-qm", "fixture"]);
  return root;
}

// The everyday reads: what people, agents and the MCP read grant run to see where things stand.
const READS: string[][] = [[], ["stats"], ["stats", "--json"], ["stats", "all"], ["next"], ["punchlist"], ["register"], ["register", "--json"], ["atlas"], ["lint"], ["sprint"], ["mission"]];

// Reproduced 2026-12-16 at d7dcce5: these runs leave the marker. The rest already pass and must stay passing.
const RUNS_TODAY = new Set([
  "provider:", "provider:stats", "provider:stats --json", "provider:stats all", "provider:lint",
  "pin:", "pin:stats", "pin:stats --json", "pin:stats all", "pin:mission",
  "measure:", "measure:stats", "measure:stats --json", "measure:stats all", "measure:mission",
]);

describe("a read never runs a declared collector (NS-605)", () => {
  for (const kind of ["provider", "pin", "measure"] as const) {
    for (const args of READS) {
      const it = RUNS_TODAY.has(`${kind}:${args.join(" ")}`) ? test.failing : test;
      it(`hs ${args.join(" ") || "(bare)"} runs no ${kind} command`, () => {
        const root = fixture(kind);
        run(root, ["bun", CLI, "--root", root, ...args]);
        expect(existsSync(join(root, `${kind}.marker`))).toBe(false);
      }, 30_000);
    }
  }
});

describe("the read still says what it could not observe (NS-605)", () => {
  test.failing("stats --json reports a mission target it did not run as unknown, with the command that refreshes it", () => {
    const root = fixture("measure");
    const r = run(root, ["bun", CLI, "--root", root, "stats", "--json"]);
    expect(r.exitCode).toBe(0);
    const target = JSON.parse(r.stdout.toString()).mission?.targets?.find((t: { requirement: string }) => t.requirement === "measure:demo <= 2");
    expect(target?.outcome).toBe("unknown");
    expect(JSON.stringify(target)).toContain("hs measure");
  }, 30_000);
});
