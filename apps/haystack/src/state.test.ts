// NS-297: one module owns local state. Every store is declared with its class and schema, and a pure run reads
// none of it and writes none of it.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromRows, inventory, STORES, type StoreRow } from "./state.ts";

const HS = new URL("./cli.ts", import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), "hs-state-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("hs verify --pure reuses nothing and leaves nothing: no local state, no spool; a plain run keeps and declares it (NS-297)", () => {
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root, stdout: "pipe", stderr: "pipe" }).stdout.toString();
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, "register.md"), "| id | what | kind | state |\n| --- | --- | --- | --- |\n| X-1 | a thing | defect | open |\n");
  writeFileSync(
    join(root, ".haystack"),
    '[register]\nsources = ["register.md"]\n\n[pin.truth]\ndescription = "always"\ncommand = "true"\ninputs = ["register.md"]\n',
  );
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
  const hs = (...a: string[]) => {
    const env: Record<string, string | undefined> = { ...process.env };
    delete env.HAYSTACK_TELEMETRY;
    return Bun.spawnSync([process.execPath, HS, "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "pipe", env });
  };
  const state = join(root, ".git", "haystack");

  const pure = hs("verify", "--pure", "--json");
  expect(pure.exitCode).toBe(0);
  expect(existsSync(state)).toBe(false);
  expect(git("status", "--porcelain", "--untracked-files=all")).toBe("");

  // A plain run keeps its state, every piece of it declared, with the schemas it wrote.
  expect(hs("verify").exitCode).toBe(0);
  expect(existsSync(join(state, "cache.json"))).toBe(true);
  const inv = inventory(root);
  expect(inv.undeclared).toEqual([]);
  expect(inv.stores.find((s) => s.path === "receipts.ndjson")).toMatchObject({ class: "history", present: true, onDisk: 1, newer: false });

  // With a reusable result on disk, a pure run still runs the check rather than reuse it, and writes nothing more.
  const before = readdirSync(state).sort();
  const again = JSON.parse(hs("verify", "--pure", "--json").stdout.toString().trim().split("\n").at(-1)!);
  const truth = again.outputs.evidence.observations.find((o: { id: string }) => o.id === "pin:truth");
  expect(truth.execution).toBe("ran");
  expect(readdirSync(state).sort()).toEqual(before);

  expect(hs("state").stdout.toString()).toContain("cache is always safe to delete");
  // NS-687: hs state shows what hs facts store gives, so the rows alone make the inventory again (sizes move as commands log themselves).
  writeFileSync(join(state, "stray"), "x");
  const { rows } = JSON.parse(hs("facts", "store", "--json").stdout.toString()) as { rows: StoreRow[] };
  const steady = (i: ReturnType<typeof inventory>) => ({ stores: i.stores.map(({ bytes, present, ...s }) => s), undeclared: i.undeclared });
  expect(steady(fromRows(state, rows))).toEqual(steady(inventory(root)));
  expect(inventory(root).undeclared).toEqual(["stray"]);
  // Every store has a class and a schema; no two declare the same path.
  expect(new Set(STORES.map((s) => s.path)).size).toBe(STORES.length);
});
