// NS-415, NS-416: hs lane list shows items and what can go; hs landing history reads the receipts. Temp repos, no network.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { newLane } from "./lanes.ts";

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
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const commit = (cwd: string, file: string) => {
  writeFileSync(join(cwd, file), file);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
};

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-lh-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n\n[support.test]\ncommand = "true"\npermissions = ["repository:read"]\n\n[gate.land]\nrequires = ["repo:test"]\n`);
  writeFileSync(join(root, "register.md"), "| id | what | state |\n|---|---|---|\n| T-1 | one | closed |\n| T-2 | two | open |\n| T-3 | three | open |\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  return root;
}

describe("hs lane list marks what can go (NS-415)", () => {
  test("item and state in text and JSON; done for a closed item or a landed lane; nothing removed", async () => {
    const root = repo();
    for (const id of ["T-1", "T-2", "T-3"]) commit((await newLane(root, id, { item: id })).path, `${id}.txt`);
    await newLane(root, "free", { item: "T-9" });
    commit((await newLane(root, "W", { item: "T-8" })).path, "w.txt");
    const ctx: RunContext = { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
    expect((await land(ctx, ["T-3", "W"])).status).toBe("landed");

    const j = (JSON.parse(hs(root, "lane", "list", "--json").out) as { rows: { id: string; item?: string; itemState?: string; done?: string }[] }).rows;
    const by = Object.fromEntries(j.map((l) => [l.id, l]));
    expect(by["T-1"]).toMatchObject({ item: "T-1", itemState: "closed", done: "item closed" });
    expect(by["T-2"]).toMatchObject({ itemState: "open" });
    expect(by["T-2"]!.done).toBeUndefined();
    expect(by["T-3"]).toMatchObject({ itemState: "closed", done: "item closed" });
    expect(by["W"]).toMatchObject({ item: "T-8", done: "landed" });
    expect(by["W"]!.itemState).toBeUndefined();
    expect(by["free"]!.itemState).toBeUndefined();

    const text = hs(root, "lane", "list").out;
    expect(text).toMatch(/T-1 .*T-1 closed\s+done: item closed/);
    expect(text).toMatch(/W .*T-8\s+done: landed/);
    expect(text.split("\n").find((l) => l.trim().startsWith("T-2"))).not.toContain("done:");
    expect(j.length).toBe(5);
  });
});

describe("hs landing history (NS-416)", () => {
  test("newest first with lanes, closed items, gate and head; --days and --since narrow it", async () => {
    const root = repo();
    const ctx: RunContext = { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
    commit((await newLane(root, "L-1", { item: "T-2" })).path, "a.txt");
    const first = await land(ctx, ["L-1"]);
    commit((await newLane(root, "L-2")).path, "b.txt");
    const second = await land(ctx, ["L-2"]);

    const j = (JSON.parse(hs(root, "landing", "history", "--json").out) as { rows: { id: string; status: string; stacked: string[]; closed: string[]; gate?: { name: string; passed: boolean }; head: string }[] }).rows;
    expect(j.map((l) => l.id)).toEqual([second.id, first.id]);
    expect(j[1]!.closed).toEqual(["T-2"]);
    expect(j[0]).toMatchObject({ status: "landed", stacked: ["L-2"], closed: [], gate: { name: "land", passed: true }, head: second.head });

    const text = hs(root, "landing", "history");
    expect(text.code).toBe(0);
    expect(text.out).toContain(second.head.slice(0, 8));
    expect(text.out).toContain("stacked: L-1  closed: T-2");
    expect(text.out).toContain("gate: land passed");

    expect(JSON.parse(hs(root, "landing", "history", "--days", "0", "--json").out).rows).toEqual([]);
    expect(hs(root, "landing", "history", "--days", "0").out).toContain("no landings");
    expect(JSON.parse(hs(root, "landing", "history", "--since", "HEAD", "--json").out).rows.length).toBeGreaterThan(0);
    expect(hs(root, "landing", "history", "--since", "nope").code).not.toBe(0);
  });
});
