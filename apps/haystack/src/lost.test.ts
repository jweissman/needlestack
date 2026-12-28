import { collecting } from "./observation.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { lintFacts } from "./run-facts.ts";
import { measureRatchets } from "./ratchets.ts";
import { tightenRatchets } from "./ratchet-tighten.ts";
import type { RunContext } from "./run-context.ts";

// NS-390: a missing thing is unknown, never held. A baseline or register that was committed and is gone is a loss.

let root: string;
const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe", stdout: "pipe" });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-lost-"));
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  mkdirSync(join(root, "ratchets"));
  writeFileSync(join(root, "ratchets/a.json"), '{ "value": 3 }\n');
  writeFileSync(join(root, "docs.md"), "x");
  writeFileSync(join(root, "register.md"), "| id | what | state |\n|---|---|---|\n| T-1 | a thing | open |\n");
  git("add", ".");
  git("commit", "-qm", "seed");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// A bare context observes (NS-614); these tests exercise the collecting path, so the fixture says so.
const ctx = (): RunContext => collecting<RunContext>({
  root,
  runner: "test",
  revision: "r",
  fresh: true,
  config: {
    register: { sources: ["register.md"] },
    ratchet: { a: { command: "echo 5", baseline: "ratchets/a.json" }, fresh: { command: "echo 2", baseline: "ratchets/fresh.json" } },
  } as unknown as HaystackConfig,
});

test("a committed ratchet baseline that is deleted is lost: it fails with the restore hint and --update refuses; adopt replaces it", async () => {
  rmSync(join(root, "ratchets/a.json"));
  const [a] = await measureRatchets(ctx(), "a");
  const sha = git("rev-parse", "--short", "HEAD").stdout.toString().trim();
  expect(a!.status).toBe("error");
  expect(a!.detail).toContain(`baseline lost: ratchets/a.json was committed at ${sha}; restore it (git checkout ${sha} -- ratchets/a.json)`);
  const refused = await tightenRatchets(ctx(), "a");
  expect(refused[0]).toContain("lost, not new");
  expect(Bun.file(join(root, "ratchets/a.json")).size).toBe(0);
  const adopted = await tightenRatchets(ctx(), "a", true);
  expect(adopted[0]).toContain("replaced a lost baseline");
  expect(JSON.parse(readFileSync(join(root, "ratchets/a.json"), "utf8"))).toEqual({ value: 5 });
});

test("a ratchet that never had a baseline is new: unbaselined, and --update writes it", async () => {
  const [f] = await measureRatchets(ctx(), "fresh");
  expect(f!.status).toBe("unbaselined");
  expect((await tightenRatchets(ctx(), "fresh"))[0]).toContain("none → 2");
});

test("a committed Markdown register that moved is a lint error naming its last commit; one never committed is a warning", async () => {
  renameSync(join(root, "register.md"), join(root, "moved.md"));
  const sha = git("rev-parse", "--short", "HEAD").stdout.toString().trim();
  const lost = await lintFacts(ctx());
  expect(lost.errors.find((e) => e.rule === "missing-source")?.message).toContain(`last at ${sha}`);
  const c = ctx();
  c.config = { register: { sources: ["never.md"] } } as unknown as HaystackConfig;
  const fresh = await lintFacts(c);
  expect(fresh.errors.filter((e) => e.rule === "missing-source")).toEqual([]);
  expect(fresh.warnings.some((w) => w.rule === "missing-source")).toBe(true);
});

test("NS-430: stats over a committed register that is gone says partial, never a bare zero", async () => {
  const { stats, render } = await import("./stats.ts");
  expect((await stats(ctx())).register.partial).toBeUndefined();
  rmSync(join(root, "register.md"));
  const s = await stats(ctx());
  expect(s.register.partial).toMatchObject([{ source: "register.md", why: "missing" }]);
  expect(render(s)).toMatch(/PARTIAL, absence unknown: register\.md is missing \(git checkout \w+ -- register\.md\)/);
});

test("a ratchet read from a task says a lost baseline as one read from a command does", async () => {
  rmSync(join(root, "ratchets/a.json"));
  const asked = ctx();
  asked.config.support = { t: { command: "echo n=5" } } as unknown as HaystackConfig["support"];
  asked.config.ratchet!.tasked = { from: "repo:t", pattern: "n=(\\d+)", baseline: "ratchets/a.json" };
  const [a] = await measureRatchets(asked, "a");
  const [tasked] = await measureRatchets(asked, "tasked");
  expect(tasked).toMatchObject({ status: "error", reading: 5, lost: a!.lost!, detail: a!.detail! });
});

test("while a register file is gone no id is given out, none is taken as free, and nobody is told that an item there does not exist (NS-981)", async () => {
  const { planAdd, planSetField, planSetState } = await import("./register-plan.ts");
  const table = (id: string) => `# R\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n| ${id} | it | defect | open | P2 |\n`;
  writeFileSync(join(root, "a.md"), table("KS-1"));
  writeFileSync(join(root, "b.md"), table("KS-7"));
  git("add", "."), git("commit", "-qm", "two files");
  const config = { sources: ["a.md", "b.md"] };
  expect((await planAdd(root, config, { id: "", what: "new" })).description).toContain("add KS-8");
  rmSync(join(root, "b.md"));
  const gone = /not known: b\.md is missing \(git checkout \w+ -- b\.md\)/;
  await expect(planAdd(root, config, { id: "", what: "new" })).rejects.toThrow(gone);
  await expect(planAdd(root, config, { id: "KS-7", what: "taken" })).rejects.toThrow(gone);
  await expect(planAdd(root, config, { id: "KS-1", what: "taken" })).rejects.toThrow("KS-1 already exists");
  await expect(planSetState(root, config, "KS-7", "closed", undefined, "fixed")).rejects.toThrow(gone);
  await expect(planSetField(root, config, "KS-7", "pri", "P1")).rejects.toThrow(gone);
  // What is here is changed as ever.
  expect((await planSetField(root, config, "KS-1", "pri", "P1")).description).toContain("P2 → P1");
  // A provider that never ran is as silent about its ids as a file that is gone.
  await expect(planAdd(root, { sources: ["a.md", "provider:ext"] }, { id: "", what: "new" })).rejects.toThrow(/provider:ext gave no items.*hs verify runs the provider/);
  // A file that was never written holds nothing: the first add starts it.
  expect((await planAdd(root, { sources: ["never.md"] }, { id: "", what: "first" })).description).toBe("add ITEM-1 to never.md");
});
