import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { renderLanding } from "./landing-record.ts";
import { newLane } from "./lanes.ts";

// A landing is some 50 git commands, and a test here may make several: 20 s was too few on a loaded machine, with nothing hung.
setDefaultTimeout(60_000);

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function commit(cwd: string, file: string, text = `${file}\n`, message = file) {
  mkdirSync(join(cwd, file, ".."), { recursive: true });
  writeFileSync(join(cwd, file), text);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", message);
}

const TOML = `[register]
sources = ["register.md"]
census = "ratchets/census.json"

[support.test]
command = "true"
permissions = ["repository:read"]

[ratchet.passing]
command = "echo 1"
baseline = "ratchets/passing.json"
compare = "nondecreasing"

[ratchet.errors]
command = "echo 1"
baseline = "ratchets/errors.json"
compare = "nonincreasing"

[gate.land]
requires = ["repo:test"]
`;

async function baselineRepo(): Promise<RunContext> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-base-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), TOML);
  mkdirSync(join(root, "ratchets"));
  writeFileSync(join(root, "ratchets/passing.json"), `{ "value": 100 }\n`);
  writeFileSync(join(root, "ratchets/errors.json"), `{ "value": 10 }\n`);
  writeFileSync(join(root, "ratchets/census.json"), `{ "items": ["NS-1", "NS-2", "NS-3"] }\n`);
  writeFileSync(join(root, "register.md"), "# r\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  return { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
}

async function laneWith(ctx: RunContext, id: string, file: string, text: string) {
  const lane = await newLane(ctx.root, id);
  commit(lane.path, file, text, `edit ${file}`);
}

describe("hs land, baselines (NS-403)", () => {
  test("a nondecreasing ratchet baseline that falls is refused, naming the ratchet and the amount; --accept-config lands it", async () => {
    const ctx = await baselineRepo();
    await laneWith(ctx, "NS-5", "ratchets/passing.json", `{ "value": 90 }\n`);
    const before = sh(ctx.root, "rev-parse", "main");
    const refused = await land(ctx, ["NS-5"]);
    expect(refused.status).toBe("config-refused");
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);
    const text = renderLanding(refused);
    expect(text).toContain("loosened by this batch: ratchet passing: ratchets/passing.json 100 → 90 (-10; nondecreasing says lower is looser)");
    expect(text).toContain("--accept-config");
    expect(text).not.toContain(".haystack changed");
    expect((await land(ctx, ["NS-5"], { acceptConfig: true })).status).toBe("landed");
  });

  test("NS-622: a refused batch is refused before the gate runs: no gate result, no runs", async () => {
    const ctx = await baselineRepo();
    await laneWith(ctx, "NS-5", "ratchets/passing.json", `{ "value": 90 }\n`);
    const refused = await land(ctx, ["NS-5"]);
    expect(refused.status).toBe("config-refused");
    expect(refused.gate).toBeUndefined();
    expect(refused.gateRuns).toBe(0);
    expect(refused.config?.loosened.length).toBe(1);
    expect(renderLanding(refused)).toContain("--accept-config");
  });

  test("a nonincreasing ratchet baseline that rises is refused", async () => {
    const ctx = await baselineRepo();
    await laneWith(ctx, "NS-5", "ratchets/errors.json", `{ "value": 12 }\n`);
    const l = await land(ctx, ["NS-5"], { dryRun: true });
    expect(l.status).toBe("config-refused");
    expect(renderLanding(l)).toContain("ratchet errors: ratchets/errors.json 10 → 12 (+2; nonincreasing says higher is looser)");
  });

  test("tightening both ways lands without --accept-config", async () => {
    const ctx = await baselineRepo();
    const lane = await newLane(ctx.root, "NS-5");
    writeFileSync(join(lane.path, "ratchets/passing.json"), `{ "value": 120 }\n`);
    writeFileSync(join(lane.path, "ratchets/errors.json"), `{ "value": 4 }\n`);
    writeFileSync(join(lane.path, "ratchets/census.json"), `{ "items": ["NS-1", "NS-2", "NS-3", "NS-4"] }\n`);
    sh(lane.path, "add", ".");
    sh(lane.path, "commit", "--quiet", "-m", "tighten");
    const l = await land(ctx, ["NS-5"]);
    expect(l.status).toBe("landed");
    expect(l.config).toBeUndefined();
  });

  test("a census that drops an identity is refused, naming it", async () => {
    const ctx = await baselineRepo();
    await laneWith(ctx, "NS-5", "ratchets/census.json", `{ "items": ["NS-1", "NS-3"] }\n`);
    const l = await land(ctx, ["NS-5"], { dryRun: true });
    expect(l.status).toBe("config-refused");
    expect(renderLanding(l)).toContain("census: ratchets/census.json drops 1 items (NS-2)");
  });

  test("a pin that moved to another capability is told from one that is gone, and both are still refused (NS-800)", async () => {
    const ctx = await baselineRepo();
    const map = (a: string[], b: string[]) => `# Atlas\n\n## I. Core\n- \`one\` One\n${a.map((x) => `  - pin: ${x}\n`).join("")}- \`two\` Two\n${b.map((x) => `  - pin: ${x}\n`).join("")}`;
    const [stays, goes, weak] = ["words stay whole → a.test.ts › whole", "spaces go → a.test.ts › spaces", "case is kept → a.test.ts › case"];
    writeFileSync(join(ctx.root, ".haystack"), `${readFileSync(join(ctx.root, ".haystack"), "utf8")}\n[atlas]\nsource = "atlas.md"\n`);
    writeFileSync(join(ctx.root, "atlas.md"), map([stays, goes, weak], []));
    writeFileSync(join(ctx.root, "ratchets/census.json"), JSON.stringify({ items: ["NS-1"], pins: ["one/words-stay-whole", "one/spaces-go", "one/case-is-kept"] }));
    sh(ctx.root, "add", ".");
    sh(ctx.root, "commit", "--quiet", "-m", "an atlas with pins");
    const lane = await newLane(ctx.root, "NS-5");
    // One moves as it is; one moves with another proof, which is not the same pin; one stays.
    writeFileSync(join(lane.path, "atlas.md"), map([stays], [goes, "case is kept → a.test.ts › something easier"]));
    writeFileSync(join(lane.path, "ratchets/census.json"), JSON.stringify({ items: ["NS-1"], pins: ["one/words-stay-whole", "two/spaces-go", "two/case-is-kept"] }));
    sh(lane.path, "add", ".");
    sh(lane.path, "commit", "--quiet", "-m", "move two pins");
    const l = await land(ctx, ["NS-5"], { dryRun: true });
    expect(l.status).toBe("config-refused");
    const said = renderLanding(l);
    expect(said).toContain("moves 1 pin to another capability, with the same claim and the same proof (one/spaces-go → two/spaces-go)");
    expect(said).toContain("drops 1 pins (one/case-is-kept)");
  });

  test("a deleted baseline is refused", async () => {
    const ctx = await baselineRepo();
    const lane = await newLane(ctx.root, "NS-5");
    sh(lane.path, "rm", "--quiet", "ratchets/errors.json");
    sh(lane.path, "commit", "--quiet", "-m", "rm it");
    const l = await land(ctx, ["NS-5"], { dryRun: true });
    expect(l.status).toBe("config-refused");
    expect(renderLanding(l)).toContain("ratchet errors: ratchets/errors.json is deleted");
  });
});

describe("hs land, a lane behind trunk (NS-400)", () => {
  test("a lane that edits a file trunk also edited, without conflict, gets one warning line", async () => {
    const ctx = await baselineRepo();
    commit(ctx.root, "core.ts", "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n", "add core");
    await laneWith(ctx, "NS-5", "core.ts", "LANE\n2\n3\n4\n5\n6\n7\n8\n9\n10\n");
    await laneWith(ctx, "NS-6", "other.ts", "x\n");
    commit(ctx.root, "core.ts", "1\n2\n3\n4\n5\n6\n7\n8\n9\nTRUNK\n", "trunk edits core");
    const before = sh(ctx.root, "rev-parse", "main");
    const trunkSha = sh(ctx.root, "rev-parse", "--short", "main");
    const dry = await land(ctx, ["NS-5", "NS-6"], { dryRun: true });
    const warns = renderLanding(dry).split("\n").filter((l) => l.includes("is based on"));
    expect(warns.length).toBe(1);
    expect(warns[0]).toContain("warning: lane NS-5 is based on ");
    expect(warns[0]).toContain("behind main changes to 1 file it also changes (core.ts)");
    expect(warns[0]).toContain(`${trunkSha} trunk edits core`);
    expect(warns[0]).toContain("run git rebase main in the lane");
    expect(dry.status).toBe("dry-run");
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);
    const real = await land(ctx, ["NS-5", "NS-6"]);
    expect(real.status).toBe("landed");
    expect(renderLanding(real)).toContain("warning: lane NS-5 is based on ");
  });

  test("a lane whose base is trunk's tip, or that shares no file, gets no warning", async () => {
    const ctx = await baselineRepo();
    await laneWith(ctx, "NS-5", "a.ts", "lane\n");
    commit(ctx.root, "b.ts", "trunk\n");
    expect((await land(ctx, ["NS-5"], { dryRun: true })).behind).toBeUndefined();
  });
});
