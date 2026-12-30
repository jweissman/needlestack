// NS-640: hs behaviour that only the frozen needle suites used to exercise (e2e/needle.e2e.test.ts), kept as tier-0
// tests against the real hs CLI in a throwaway git copy of examples/widget-repo. No network; stdin is "ignore".

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveMcp } from "./mcp.ts";
import { COMMANDS } from "./commands/index.ts";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";

const REPO = join(import.meta.dir, "../../..");
const HS = join(REPO, "apps/haystack/src/cli.ts");

interface Result {
  code: number;
  stdout: string;
  stderr: string;
  json<T = any>(): T;
}

function env() {
  const e: Record<string, string | undefined> = { ...process.env, TZ: "UTC", HAYSTACK_RUNNER: "local:guard" };
  for (const k of ["HAYSTACK_SESSION", "HAYSTACK_TELEMETRY", "NEEDLE_JOB", "NEEDLE_TOKEN", "NEEDLE_URL"]) delete e[k];
  return e;
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "hs-guard-"));
  cpSync(join(REPO, "examples/widget-repo"), root, { recursive: true });
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.email=g@example.invalid", "-c", "user.name=guard", ...args], { cwd: root, stdin: "ignore" });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  return {
    root,
    git,
    async hs(...args: string[]): Promise<Result> {
      const proc = Bun.spawn([process.execPath, HS, "--root", root, ...args], { cwd: root, env: env(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      return {
        code,
        stdout,
        stderr,
        json() {
          try {
            return JSON.parse(stdout);
          } catch {
            throw new Error(`not JSON (exit ${code}):\n${stdout}\n${stderr}`);
          }
        },
      };
    },
    write: async (path: string, text: string) => void (await Bun.write(join(root, path), text)),
    read: (path: string) => Bun.file(join(root, path)).text(),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
type Fixture = ReturnType<typeof fixture>;

function shared() {
  const box = {} as { f: Fixture };
  beforeAll(() => void (box.f = fixture()));
  afterAll(() => box.f.cleanup());
  return box;
}

describe("a fresh repository", () => {
  test("hs works without Space Needle and leaves no telemetry when nobody listens", async () => {
    const f = fixture();
    try {
      const r = await f.hs("verify");
      expect(r.code).toBe(0);
      expect(r.stdout).not.toContain("receipt →");
      expect(existsSync(join(f.root, ".needle"))).toBe(false);
    } finally {
      f.cleanup();
    }
  });
});

describe("ratchets, pins and the register as gates", () => {
  const box = shared();

  test("a ratchet regression fails verify; hs ratchets --update never loosens it", async () => {
    const f = box.f;
    await f.write("src/extra.ts", "// TODO: one more\nexport const x = 1;\n");
    const r = await f.hs("verify");
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("todos rose 2 → 3, and may only fall  (ratchet todos)");
    expect((await f.hs("ratchets", "--update")).stdout).toContain("no baseline improved");
    expect(await f.read("ratchets/todos.json")).toContain('"value": 2');
  });

  test("an improvement can be tightened into the baseline", async () => {
    const f = box.f;
    await f.write("src/extra.ts", "export const x = 1;\n");
    const src = await f.read("src/widget.ts");
    await f.write("src/widget.ts", src.replace("// TODO: accept a custom separator (WG-10)\n", ""));
    expect((await f.hs("ratchets", "--update")).stdout).toContain("todos: 2 → 1");
    expect((await f.hs("verify")).code).toBe(0);
  });

  test("a broken pin fails verify", async () => {
    const f = box.f;
    await f.write("pins/exports.txt", "slugify\n");
    const r = await f.hs("verify");
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("(pin exports)");
    await f.write("pins/exports.txt", "slugify\nwidgetCount\n");
    expect((await f.hs("verify")).code).toBe(0);
  });

  test("register mutations are dry runs until applied, and faults are gated", async () => {
    const f = box.f;
    const add = ["register", "add", "--id", "WG-12", "--what", "count tabs as blank", "--pri", "P1", "--section", "Defects"];
    const dry = await f.hs(...add);
    expect(dry.stdout).toContain("dry run: add WG-12");
    expect(await f.read("docs/register.md")).not.toContain("WG-12");

    await f.hs(...add, "--apply");
    expect(await f.read("docs/register.md")).toContain("WG-12");
    const open = ((await f.hs("punchlist", "--json")).json() as { rows: { item: { id: string } }[] }).rows;
    expect(open.map((p) => p.item.id)).toContain("WG-12");

    await f.hs("register", "set", "WG-12", "--state", "closed", "--apply");
    const after = ((await f.hs("punchlist", "--json")).json() as { rows: { item: { id: string } }[] }).rows;
    expect(after.map((p) => p.item.id)).not.toContain("WG-12");

    const text = await f.read("docs/register.md");
    await f.write("docs/register.md", `${text.trimEnd()}\n| WG-10 | duplicate | requirement | open | P3 | x |\n`);
    const r = await f.hs("verify");
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("duplicate id WG-10");
  });
});

describe("a repository without configuration", () => {
  test("hs reads the repository as init would", async () => {
    const f = fixture();
    try {
      f.git("rm", "-q", "Needlefile", ".haystack");
      const hs = await f.hs("verify");
      expect(hs.code).toBe(0);
      expect(hs.stderr.trim()).toBe("hs: no .haystack yet; reading this repository as `hs init` would (hs init --apply keeps it)");
    } finally {
      f.cleanup();
    }
  });
});

describe("hs stats", () => {
  const box = shared();

  test("reports the register, its flow from git, and last known gates, without needle", async () => {
    const f = box.f;
    await f.hs("verify");
    await f.hs("register", "set", "WG-10", "--state", "closed", "--apply");
    f.git("commit", "-qam", "close WG-10");
    const s = (await f.hs("stats", "--json")).json();
    expect(s.register).toMatchObject({ total: 4, by_state: { open: 1, closed: 2, active: 1 }, faults: [] });
    expect(s.flow.closed.map((e: { id: string }) => e.id)).toEqual(["WG-2", "WG-10"]);
    expect(s.gates[0]).toMatchObject({ capability: "verify", status: "passed", behind_head: true });
    expect(s.ratchets).toEqual([expect.objectContaining({ name: "todos", reading: 2, baseline: 2 })]);
    expect(s.recent.commits[0].subject).toBe("close WG-10");

    const summary = (await f.hs("stats")).stdout;
    expect(summary).toMatch(/work\s+2 open/);
    expect(summary).toContain("✓ verify");
    expect((await f.hs("stats", "register")).stdout).toContain("REGISTER     4 work items · 2 open (1 active) · 2 closed");
    expect((await f.hs("stats", "recent")).stdout).toContain("WG-10");
  });
});

describe("hs measure", () => {
  const box = shared();

  test("adds a measure, measures it, caches by inputs, and keeps a trend across revisions", async () => {
    const f = box.f;
    const add = ["measure", "add", "src_lines", "--command", "cat src/*.ts | wc -l", "--unit", "lines", "--inputs", "src/**/*.ts"];
    expect((await f.hs(...add)).stdout).toContain("dry run: add measure src_lines");
    await f.hs(...add, "--apply");
    expect((await f.hs("measure", "add", "src_lines", "--command", "x")).stderr).toContain("already exists");
    f.git("commit", "-qam", "measure");

    const first = await f.hs("measure");
    expect(first.code).toBe(0);
    expect(first.stdout).toMatch(/measure\s+src_lines\s+2\d lines/);
    expect(first.stdout).not.toContain("src_lines        (cached)");
    expect((await f.hs("measure")).stdout).toMatch(/src_lines.*\(cached\)/);

    await f.write("src/extra.ts", "export const a = 1;\nexport const b = 2;\n");
    f.git("add", "-A");
    f.git("commit", "-qm", "grow");
    expect((await f.hs("measure")).stdout).toMatch(/src_lines\s+\d+ lines\s+\(\+2\)/);
    const trend = (await f.hs("measure", "src_lines", "--trend", "--json")).json();
    expect(trend.rows).toHaveLength(2);
    expect(trend.rows[1].value - trend.rows[0].value).toBe(2);
  });
});

describe("hs lint, atlas and punchlist", () => {
  const box = shared();

  test("the fixture register is readable by every tool", async () => {
    const r = await box.f.hs("lint");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("0 errors, 0 warnings");
  });

  test("lint names what would break downstream tools, and verify gates on it", async () => {
    const f = box.f;
    const text = await f.read("docs/register.md");
    await f.write(
      "docs/register.md",
      text
        .replace("| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| WG-1", "| id | what | kind | state | pri | capability | owner | colour | impcat | impact |\n|---|---|---|---|---|---|---|---|---|---|\n| WG-1")
        .replace("| WG-1 | slugify drops unicode letters | defect | open | P1 | slugify |", "| WG-1 | slugify drops unicode letters | defect | open | high | slugify | dana | red | | enormous |")
        .replace("| WG-2 | widgetCount counted blank names | defect | closed (2026-11-02) | P2 | count |", "| WG-2 | widgetCount counted blank names | defect | closed (2026-11-02) | high | count | | | | |"),
    );
    const r = await f.hs("lint", "--json");
    expect(r.code).toBe(1);
    const { errors, warnings } = r.json();
    // A person may own an item and a repository may keep its own columns ("colour"); a near miss is named.
    expect(errors.map((e: { rule: string }) => e.rule)).toEqual(["impact"]);
    expect(warnings.map((w: { rule: string; message: string }) => `${w.rule}: ${w.message}`).sort()).toEqual([
      // WG-2 is closed: history keeps the priorities of its day, so only the open WG-1 is named.
      "priority-format: WG-1 priority \"high\" is not P0–P3; it is ranked as unknown",
      'unknown-column: column "impcat" is not read; did you mean "impact"?',
    ]);
    const v = await f.hs("verify");
    expect(v.code).toBe(1);
    expect(v.stdout).toContain('impact "enormous"');
    await f.write("docs/register.md", text);
  });

  test("an authored atlas places the register; the punchlist orders the defects", async () => {
    const f = box.f;
    await f.write("docs/atlas.md", "# Atlas\n\n## I. Text\n### A. Slugs\n- `slugify` Slugs from titles\n## II. Counting\n### A. Widgets\n- `count` Counting widgets\n");
    await f.write(".haystack", `${await f.read(".haystack")}\n[atlas]\nsource = "docs/atlas.md"\n`);
    const lint = (await f.hs("lint", "--json")).json();
    expect(lint.warnings.map((w: { message: string }) => w.message.split(";")[0])).toEqual(['capability "support" (WG-11) is not in the atlas']);
    expect((await f.hs("lint", "--strict")).code).toBe(1);

    const atlas = (await f.hs("atlas", "--json")).json();
    expect(atlas.nodes.map((n: { path: string; title: string; rollup: { items: number } }) => `${n.path} ${n.title} ${n.rollup.items}`)).toEqual(["I Text 2", "II Counting 1"]);
    expect(atlas.unmapped.map((i: { id: string }) => i.id)).toEqual(["WG-11"]);
    const text = (await f.hs("atlas", "--items")).stdout;
    expect(text).toContain("I. TEXT 📖");
    expect(text).toContain("○ WG-1 ");

    const punch = (await f.hs("punchlist", "--json")).json();
    expect(punch.rows.map((p: { item: { id: string }; where: string }) => `${p.item.id} ${p.where}`)).toEqual(["WG-1 I.A Slugs"]);
  });
});

describe("haystack note", () => {
  const box = shared();

  test("raw intake is written at once, outside the register, and counted until triaged", async () => {
    const f = box.f;
    const r = await f.hs("note", "-m", "the slug for café looks wrong", "--as", "dana");
    expect(r.stdout).toContain("noted in .git/haystack/notes.md");
    const notes = ((await f.hs("notes", "--json")).json() as { rows: { author: string; text: string }[] }).rows;
    expect(notes).toEqual([expect.objectContaining({ author: "dana", text: "the slug for café looks wrong" })]);
    expect((await f.hs("lint")).code).toBe(0); // the register is untouched
    expect((await f.hs("stats", "--json")).json().notes.untriaged).toBe(1);
    const text = await f.read(".git/haystack/notes.md");
    await f.write(".git/haystack/notes.md", text.replace("looks wrong", "looks wrong → WG-12"));
    expect((await f.hs("notes")).stdout).toContain("every note is triaged");
  });
});

describe("authority", () => {
  const box = shared();

  test("landing needs granted write authority: no MCP grant reaches repository:write, and nothing ran", async () => {
    const f = box.f;
    const config = await readHaystackConfig(f.root);
    const ctx = { fresh: true, root: f.root, config, runner: "test", revision: "test" };
    const msg = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_capability", arguments: { name: "repo:land", inputs: {} } } };
    const out: any[] = [];
    await serveMcp(ctx, { grants: ["read", "register", "note"], version: "test", commands: COMMANDS }, new Blob([JSON.stringify(msg) + "\n"]).stream(), (m) => out.push(m));
    expect(out[0].result.isError).toBe(true);
    expect(out[0].result.content[0].text).toContain("repo:land needs repository:write, network:github");
  });

  test("granted, the repository's own landing procedure runs with its inputs", async () => {
    const f = box.f;
    await f.write(".haystack", (await f.read(".haystack")).replace('permissions = ["repository:write", "network:github"]', 'permissions = ["repository:write", "network:github"]\ninputs = { change = "the change to land" }'));
    const r = await f.hs("repo:land", "--input", "change=pr:184");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("would merge pr:184 via the provider");
  });
});
