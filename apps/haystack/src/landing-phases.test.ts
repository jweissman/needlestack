// NS-612: landing time by phase, and queue transitions that cannot both act on one prior state. Local git repositories, no network.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commonDir } from "./lanes.ts";
import { mergePhases, phaseLine, phaseMedians, queueFile, readQueue, renderQueue } from "./landing-queue.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

/** main plus branches alpha and beta, landed through hs land with a one-requirement gate. */
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-ph-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n[gate.land]\nrequires = ["repo:ok"]\n[support.ok]\ncommand = "true"\n`);
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  for (const b of ["alpha", "beta"]) {
    sh(root, "checkout", "--quiet", "-b", b, "main");
    writeFileSync(join(root, `${b}.txt`), b);
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", b);
  }
  sh(root, "checkout", "--quiet", "main");
  return root;
}

describe("landing phases (NS-612)", () => {
  test("merging adds the times and lines the gate attempts up; a median is over entries", () => {
    expect(mergePhases({ slotMs: 5, gateMs: [100] }, { slotMs: 7, publishMs: 3, gateMs: [200] })).toEqual({ slotMs: 12, publishMs: 3, gateMs: [100, 200] });
    expect(phaseLine({ slotMs: 0, candidateMs: 12_000, gateMs: [98_000, 101_000], publishMs: 2100 })).toBe("slot 0.0s · prepare 12s · gate 1m38s, 1m41s · publish 2.1s");
    const item = (gate: number[]) => ({ phases: { gateMs: gate, slotMs: 1000 } }) as never;
    const m = phaseMedians({ items: [item([10_000]), item([30_000, 20_000]), item([40_000])], faults: [] });
    expect(m).toEqual({ n: 3, line: "slot 1.0s · gate 40s" });
  });

  test("a landing through the queue records slot, prepare, gate and publish times on its transitions, and the queue shows them", () => {
    const root = repo();
    expect(hs(root, "landing", "enqueue", "alpha", "--apply").code).toBe(0);
    expect(hs(root, "landing", "enqueue", "beta", "--apply").code).toBe(0);
    const r = hs(root, "landing", "run", "--apply");
    expect(r.code).toBe(0);
    const q = readQueue(root);
    expect(q.faults).toEqual([]);
    for (const i of q.items) {
      expect(i.state).toBe("landed");
      expect(i.phases?.gateMs?.length).toBeGreaterThanOrEqual(1);
      expect(i.phases?.gateMs?.every((ms) => ms > 0)).toBe(true);
      expect(i.phases?.slotMs).toBeGreaterThanOrEqual(0);
      expect(i.phases?.candidateMs).toBeGreaterThan(0);
      // The times ride on the transition that ended the phase: gating -> landing here.
      expect(i.history.find((t) => t.to === "landing")?.phases?.gateMs?.length).toBeGreaterThanOrEqual(1);
    }
    const shown = hs(root, "landing", "queue", "--all");
    expect(shown.out).toMatch(/time: slot .* · prepare .* · gate /);
    expect(shown.out).toContain("median over 2 recent entries:");
    const json = JSON.parse(hs(root, "landing", "queue", "--all", "--json").out);
    expect(json.items[0].phases.gateMs.length).toBeGreaterThanOrEqual(1);
    // The landing receipt records the same.
    expect(renderQueue(q, { all: true })).toContain("time:");
  });

  test("two writers on one prior state: of several concurrent holds exactly one is applied, and the log has no fault", async () => {
    const root = repo();
    expect(hs(root, "landing", "enqueue", "alpha", "--apply").code).toBe(0);
    const id = readQueue(root).items[0]!.id;
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-ph-w-")));
    const script = join(dir, "hold.ts");
    const go = join(dir, "go");
    // Every writer spins until the go file exists (15 s at most: a run cut short once left eight of them spinning for hours), so they act on the same prior state at (nearly) the same moment.
    writeFileSync(script, `import { existsSync } from "node:fs";\nimport { transition } from ${JSON.stringify(join(import.meta.dir, "landing-queue.ts"))};\nconst end = Date.now() + 15_000;\nwhile (!existsSync(${JSON.stringify(go)})) if (Date.now() > end) process.exit(1);\ntry { transition(${JSON.stringify(root)}, ${JSON.stringify(id)}, "held", { reason: "w" + process.argv[2], apply: true }); console.log("applied"); } catch (e) { console.log("refused: " + (e as Error).message); }\n`);
    const procs = Array.from({ length: 8 }, (_, n) => Bun.spawn(["bun", script, String(n)], { stdin: "ignore", stdout: "pipe", stderr: "pipe" }));
    await Bun.sleep(1500);
    writeFileSync(go, "");
    const outs = await Promise.all(procs.map(async (p) => (await new Response(p.stdout).text()).trim()));
    expect(outs.filter((o) => o === "applied")).toHaveLength(1);
    expect(outs.filter((o) => o.startsWith("refused: "))).toHaveLength(7);
    const q = readQueue(root);
    expect(q.faults).toEqual([]);
    expect(q.items[0]!.history.map((t) => t.to)).toEqual(["held"]);
    expect(readFileSync(queueFile(root), "utf8").trim().split("\n")).toHaveLength(2);
    expect(commonDir(root)).toBeTruthy();
  });
});
