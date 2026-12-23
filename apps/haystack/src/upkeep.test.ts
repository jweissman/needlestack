// NS-306: what Haystack costs to keep, read from history already there.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { context } from "./commands/kit.ts";
import { falseFailures, upkeep } from "./upkeep.ts";

const root = mkdtempSync(join(tmpdir(), "hs-upkeep-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdout: "pipe", stderr: "pipe" });
const put = (f: string, s: string) => (mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), s));
const commit = (m: string) => (git("add", "-A"), git("commit", "-qm", m));

test("upkeep counts haystack-only commits and pin churn; a new pin with its new test is proof, not churn (NS-306)", async () => {
  git("init", "-q", "-b", "main");
  const config = { atlas: { source: "atlas.md" }, ratchet: { t: { command: "x", baseline: "ratchets/t.json" } } } as never;
  put("src/app.ts", "export const a = 1;\n");
  put("atlas.md", "# Atlas\n\n- pin: it adds → test/app.test.ts › adds\n");
  put("test/app.test.ts", "test('adds', () => {});\n");
  put(".haystack", "[ratchet.t]\n");
  put("ratchets/t.json", "1\n");
  commit("start");
  put("ratchets/t.json", "2\n");
  commit("ratchet: tighten");
  put("atlas.md", "# Atlas\n\n- pin: it adds → test/app.test.ts › adds\n- pin: it subtracts → test/app.test.ts › subtracts\n");
  put("test/app.test.ts", "test('adds', () => {});\ntest('subtracts', () => {});\n");
  commit("a new pin and its test");
  put("atlas.md", "# Atlas\n\n- pin: it adds → test/math.test.ts › adds\n- pin: it subtracts → test/app.test.ts › subtracts\n");
  put("test/math.test.ts", "test('adds', () => {});\n");
  commit("move a test, re-point its pin");
  put("src/app.ts", "export const a = 2;\n");
  put("atlas.md", "# Atlas\n\n- pin: it adds twice → test/math.test.ts › adds\n- pin: it subtracts → test/app.test.ts › subtracts\n");
  commit("change behaviour and its pin");

  const u = await upkeep({ ...(await context(root)), config });
  expect(u.commits).toBe(5);
  expect(u.haystackOnly.commits.map((c) => c.split(" ").slice(1).join(" "))).toEqual(["ratchet: tighten"]);
  expect(u.haystackOnly.share).toBe(20);
  expect(u.pinChurn.commits.map((c) => c.split(" ").slice(1).join(" "))).toEqual(["move a test, re-point its pin"]);
});

test("a false gate failure is a failed verify that later passed at the same clean revision (NS-306)", () => {
  const r = (status: string, revision: string, capability = "verify") => JSON.stringify({ capability, status, revision, finished_at: "2026-12-07T00:00:00Z" });
  mkdirSync(join(root, ".git", "haystack"), { recursive: true });
  writeFileSync(
    join(root, ".git", "haystack", "receipts.ndjson"),
    [r("failed", "abc1234"), r("passed", "abc1234"), r("failed", "def5678+dirty"), r("passed", "def5678+dirty"), r("failed", "0123456"), r("failed", "9999999", "pins"), r("passed", "9999999")].join("\n"),
  );
  expect(falseFailures(root)).toEqual({ failures: 3, falseFailures: 1, revisions: ["abc1234"] });
});
