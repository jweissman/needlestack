// NS-520 acceptance (second-hand, written before the fix): a register read never answers silently from a provider
// snapshot whose declared inputs have changed. Kyrie, hs 0.3.1: after an uncommitted edit to bugs.md, `hs register show`
// said "no item" for a row the provider emits, until `hs verify` ran, and nothing said the answer was stale.
// Either behaviour is acceptable: re-run the provider (fresh answer), or answer from the snapshot and SAY so, naming
// `hs verify`. Silence is the defect. Driven only through the real `hs` CLI on a throwaway repository.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HS, run } from "./harness.ts";

const CONFIG = `[register]
sources = ["provider:bugs"]
prefixes = ["B"]

[provider.bugs]
description = "bugs.md rows as register items"
command = "bun provide.ts"
inputs = ["bugs.md"]
`;

// Emits one open defect per "- B-n: text" line of bugs.md, and appends a line to .runs each time it runs.
const PROVIDER = `import { appendFileSync, readFileSync } from "node:fs";
appendFileSync(".runs", "run\\n");
const ids = [...readFileSync("bugs.md", "utf8").matchAll(/^- (B-\\d+): (.*)$/gm)].map((m) => m[1]!);
const text = readFileSync("bugs.md", "utf8");
const items = [...text.matchAll(/^- (B-\\d+): (.*)$/gm)].map((m, i) => ({ id: m[1], what: m[2], state: "open", kind: "defect", pri: "P2", file: "bugs.md", line: i + 1 }));
const digest = \`sha256:\${new Bun.CryptoHasher("sha256").update([...new Set(ids)].sort().join("\\n")).digest("hex")}\`;
const empty = \`sha256:\${new Bun.CryptoHasher("sha256").update("").digest("hex")}\`;
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
console.log(JSON.stringify({ schema: 1, revision, summary: { items: items.length, pins: 0, item_set: digest, pin_set: empty }, pins: [], items }));
`;

const root = mkdtempSync(join(tmpdir(), "ns520-"));
const env = { HAYSTACK_RUNNER: "local:e2e", HAYSTACK_TELEMETRY: undefined, HAYSTACK_SESSION: undefined, NEEDLE_JOB: undefined };
const hs = (...args: string[]) => run([process.execPath, HS, "--root", root, ...args], root, env);
const runs = () => (existsSync(join(root, ".runs")) ? readFileSync(join(root, ".runs"), "utf8").split("\n").filter(Boolean).length : 0);
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=e2e@example.invalid", "-c", "user.name=e2e", ...a], { cwd: root });

/** What a stale-but-silent answer would look like to a person: the answer must be fresh, or must own up. */
const owns = (text: string) => /stale|snapshot|changed since|inputs changed/i.test(text) && /hs verify/.test(text);

beforeAll(() => {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, ".haystack"), CONFIG);
  writeFileSync(join(root, "provide.ts"), PROVIDER);
  writeFileSync(join(root, "bugs.md"), "# bugs\n\n- B-1: first bug\n");
  writeFileSync(join(root, ".gitignore"), ".runs\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("register reads and provider inputs (NS-520)", () => {
  test("1. after hs verify, hs register show B-1 finds B-1 (NS-520)", async () => {
    const v = await hs("verify");
    expect(v.stdout + v.stderr, "verify must accept the fixture; the fixture is wrong otherwise").not.toMatch(/error/i);
    expect(runs()).toBeGreaterThan(0);
    const r = await hs("register", "show", "B-1");
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("first bug");
  });

  test("4/5. unchanged inputs: reads are quiet and do not run the provider (NS-520)", async () => {
    const before = runs();
    for (const args of [["register", "show", "B-1"], ["register"], ["register", "--json"]]) {
      const r = await hs(...args);
      expect(r.code, r.stdout + r.stderr).toBe(0);
      expect(r.stdout + r.stderr, `${args.join(" ")} must not warn when nothing changed`).not.toMatch(/stale|inputs changed|changed since/i);
    }
    expect(runs(), "a read with unchanged inputs must not run the provider").toBe(before);
  });

  describe("after an uncommitted edit to bugs.md that adds B-2, with no verify", () => {
    beforeAll(() => appendFileSync(join(root, "bugs.md"), "- B-2: second bug\n"));

    test("2. hs register show B-2 finds it, or says its answer is from a snapshot whose inputs changed and names hs verify; never silent (NS-520)", async () => {
      const r = await hs("register", "show", "B-2");
      const all = r.stdout + r.stderr;
      const fresh = r.code === 0 && all.includes("second bug");
      expect(fresh || owns(all), `neither fresh nor honest (exit ${r.code}):\n${all}`).toBe(true);
      if (!fresh) expect(/no item/i.test(all) && !owns(all)).toBe(false);
    });

    test("3a. hs register (the list) shows B-2, or says the snapshot is stale and names hs verify (NS-520)", async () => {
      const r = await hs("register");
      const all = r.stdout + r.stderr;
      expect(all.includes("second bug") || owns(all), `neither fresh nor honest (exit ${r.code}):\n${all}`).toBe(true);
    });

    test("3b. hs register --json carries B-2, or a stale marker that names hs verify (NS-520)", async () => {
      const r = await hs("register", "--json");
      const all = r.stdout + r.stderr;
      let fresh = false;
      try {
        fresh = r.json().items.some((i: { id: string }) => i.id === "B-2");
      } catch {}
      // A stale marker anywhere in the JSON (any key), or stderr, that names hs verify.
      expect(fresh || owns(all), `neither fresh nor marked stale (exit ${r.code}):\n${all}`).toBe(true);
    });

    test("NS-584, NS-1004: after a failed verify a read shows what it read and says that it is not accepted, and nothing is promoted", async () => {
      const config = join(root, ".haystack");
      const accepted = join(root, ".git/haystack/providers/accepted.json");
      const before = readFileSync(accepted, "utf8");
      writeFileSync(config, CONFIG + '\n[support.block]\ncommand = "false"\n[gate.verify]\nrequires = ["pins", "repo:block"]\n');
      try {
        expect((await hs("verify")).code).toBe(1);
        const beforeReads = runs();
        const cli = await hs("register", "show", "B-2");
        expect(cli.stdout).toContain("second bug");
        expect(cli.stdout + cli.stderr).toMatch(/as of its last run, at .*; hs verify has not passed on it/);
        expect(cli.code).toBe(0);
        const marked = (await hs("register", "--json")).json();
        expect(marked.providers[0]).toMatchObject({ provider: "bugs", basis: "provisional" });
        const kernel = await hs("kernel", "item", '{"id":"B-2"}');
        expect(kernel.json()).toMatchObject({ ok: true });
        expect(runs()).toBe(beforeReads);
        expect(readFileSync(accepted, "utf8")).toBe(before);
      } finally {
        writeFileSync(config, CONFIG);
      }
    });

    test("6. after hs verify the edit is accepted: B-2 is found and nothing warns (NS-520)", async () => {
      expect((await hs("verify")).code).toBe(0);
      const r = await hs("register", "show", "B-2");
      expect(r.code, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain("second bug");
      expect(r.stdout + r.stderr).not.toMatch(/stale|inputs changed|changed since/i);
    });
  });
});
