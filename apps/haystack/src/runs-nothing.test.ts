// What a clone nobody knows yet may do on its own: hs that only reads starts none of the commands that repository declares, and docs/adopt.md says which commands do (NS-1140).
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOME = join(import.meta.dir, "../../..");
const root = mkdtempSync(join(tmpdir(), "hs-runs-nothing-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("in a clone, what only reads starts none of its declared commands, and the documents name those that do", async () => {
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["docs/bugs.md"]\n[support.test]\ncommand = "touch ran-test"\ndescription = "t"\n[pin.p]\ncommand = "touch ran-pin"\ndescription = "p"
[ratchet.r]\ncommand = "touch ran-ratchet; echo 1"\ncompare = "nonincreasing"\nbaseline = "r.json"\n[gate.land]\nrequires = ["pins", "ratchets", "repo:test"]\n`);
  writeFileSync(join(root, "r.json"), '{ "value": 1 }\n');
  writeFileSync(join(root, "docs/bugs.md"), "| id | what | state | pri |\n|---|---|---|---|\n| A-1 | one thing | open | P2 |\n");
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "all"]]) Bun.spawnSync(["git", ...a], { cwd: root });
  const started = async (command: string) => {
    for (const f of ["ran-test", "ran-pin", "ran-ratchet"]) rmSync(join(root, f), { force: true });
    await Bun.spawn([process.execPath, join(HOME, "bin/hs"), ...command.split(" ").filter(Boolean)], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore", env: { ...process.env, HAYSTACK_STAYS: "0", HAYSTACK_TELEMETRY: "off" } }).exited;
    return readdirSync(root).filter((f) => f.startsWith("ran-")).sort();
  };
  const says = readFileSync(join(HOME, "docs/adopt.md"), "utf8").replace(/\s+/g, " ");
  const named = (sentence: RegExp) => [...sentence.exec(says)![1]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
  const reads = named(/In a clone you do not know, that is where to look: (.*?) start none/);
  const runs = named(/start none of the commands in its `.haystack`; (.*?) run them with your rights/).filter((c) => c !== "--pure" && c !== "land");
  expect([reads.length, runs.length]).toEqual([8, 5]);
  const args: Record<string, string> = { hs: "", show: "show A-1", context: "context A-1", gate: "gate land" };
  for (const c of reads) expect({ c, started: await started(args[c] ?? c) }).toEqual({ c, started: [] });
  for (const c of [...runs, "verify --pure"]) expect({ c, some: (await started(args[c] ?? c)).length > 0 }).toEqual({ c, some: true });
}, 60_000);
