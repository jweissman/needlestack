// The outer loop, end to end: real CLIs, a real git repository, the stdio
// runner protocol, the SQLite store and the deterministic pilot. No network.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanEnv, fixture, type Fixture } from "./harness.ts";

const DONE = 0;
const FAILED = 1;
const NEEDS_DECISION = 3;

describe("a fresh repository", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("orientation is honest about knowing nothing yet", async () => {
    const r = await f.needle();
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`example/widget-repo · ${f.revision()} · local · recommend`);
    expect(r.stdout).toContain("nothing in flight");
    expect(r.stdout).toContain("REGISTER  not yet observed");
    expect(r.stdout).toContain("SCHEDULE  daily-support");
  });

  test("hs works without Space Needle and leaves no telemetry when nobody listens", async () => {
    const fresh = fixture();
    try {
      const r = await fresh.hs("verify");
      expect(r.code).toBe(0);
      expect(r.stdout).not.toContain("receipt →");
      expect(await Bun.file(`${fresh.root}/.needle`).exists()).toBe(false);
    } finally {
      fresh.cleanup();
    }
  });
});

describe("the capability loop", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("a task becomes a durable job, a pilot decision, a runner execution and a revision-bound receipt", async () => {
    const r = await f.needle("task", "run the tests");
    expect(r.code).toBe(DONE);
    expect(r.stdout).toContain("→ repo:test");
    expect(r.stdout).toContain("2 pass");

    const { job, trace, runs } = (await f.needle("job", "1", "--json")).json();
    expect(job).toMatchObject({ id: 1, kind: "task", status: "done", pilot: "pilot:test", runner: "local:e2e" });
    expect(trace.map((t: { kind: string }) => t.kind)).toEqual(["plan", "plan", "call", "receipt", "finish"]);
    expect(runs[0].receipt).toMatchObject({ status: "passed", revision: f.revision(), runner: "local:e2e", capability: { name: "repo:test" } });
    expect(runs[0].receipt.capability.version).toMatch(/^sha256:/);
    expect(runs[0].events.some((e: { message?: string }) => e.message?.includes("2 pass"))).toBe(true);
  });

  test("verify observes the register, and orientation shows it with its source", async () => {
    expect((await f.needle("run", "verify")).code).toBe(DONE);
    const o = (await f.needle("--json")).json();
    expect(o.register.stats).toMatchObject({ items: 4, open: 3, openDefects: 1 });
    expect(o.register.attention).toEqual([
      { id: "WG-1", what: "slugify drops unicode letters", kind: "defect", pri: "P1", source: "docs/register.md:10" },
    ]);
    expect(o.attention.map((a: { text: string }) => a.text)).toContain("WG-1 P1 defect: slugify drops unicode letters");
    expect(o.runners[0]).toMatchObject({ id: "local:e2e", revision: f.revision() });
  });

  test("a direct hs run phones home through the spool", async () => {
    const r = await f.hs("pins");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(".needle/spool.ndjson");
    const o = (await f.needle("--json")).json();
    const pins = o.recent.find((x: { text: string }) => x.text.includes("pins passed"));
    expect(pins.source).toBe("local:e2e · direct");
    expect(await Bun.file(`${f.root}/.needle/spool.ndjson`).exists()).toBe(false);
  });

  test("a breaking change fails the job and surfaces in orientation at a dirty revision", async () => {
    const src = await f.read("src/widget.ts");
    await f.write("src/widget.ts", src.replace('.replace(/^-|-$/g, "")', '.replace(/^-|-$/g, "") + "!"'));
    try {
      const r = await f.needle("task", "run the tests", "--quiet");
      expect(r.code).toBe(FAILED);
      expect(r.stdout).toContain("✗ repo:test failed");
      const o = (await f.needle("--json")).json();
      expect(o.attention.map((a: { text: string }) => a.text)).toContain(`repo:test failed at ${f.revision()}+dirty`);
    } finally {
      await f.write("src/widget.ts", src);
    }
    expect((await f.needle("run", "repo:test")).code).toBe(DONE);
    const o = (await f.needle("--json")).json();
    expect(o.attention.some((a: { text: string }) => a.text.startsWith("repo:test failed"))).toBe(false);
  });
});

describe("authority", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("landing needs granted write authority, through needle run or a pilot", async () => {
    const run = await f.needle("run", "land", "--input", "change=pr:184");
    expect(run.code).toBe(NEEDS_DECISION);
    expect(run.stdout).toContain("held: land needs repository:write, network:github");

    const task = await f.needle("task", "land the change");
    expect(task.code).toBe(NEEDS_DECISION);
    expect(task.stdout).not.toContain("would merge");

    const o = (await f.needle("--json")).json();
    expect(o.attention.filter((a: { text: string }) => a.text.includes("needs a decision"))).toHaveLength(2);
  });

  test("granted, the repository's own landing procedure runs with its inputs", async () => {
    const r = await f.needle("run", "land", "--input", "change=pr:184", "--allow", "repository:write,network:github");
    expect(r.code).toBe(DONE);
    expect(r.stdout).toContain("would merge pr:184 via the provider");
  });

  test("Haystack refuses inputs a capability did not declare", async () => {
    const r = await f.needle("run", "register", "--input", "kind=P1");
    expect(r.code).toBe(FAILED);
    expect(r.stdout).toContain('register input kind="P1" is not one of');
  });
});

describe("ratchets, pins and the register as gates", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("a ratchet regression fails verify; hs ratchets --update never loosens it", async () => {
    await f.write("src/extra.ts", "// TODO: one more\nexport const x = 1;\n");
    const r = await f.needle("run", "verify");
    expect(r.code).toBe(FAILED);
    expect(r.stdout).toContain("ratchet: todos regressed 2 → 3 (nonincreasing)");
    expect((await f.hs("ratchets", "--update")).stdout).toContain("no baseline improved");
    expect(await f.read("ratchets/todos.json")).toContain('"value": 2');
  });

  test("an improvement can be tightened into the baseline", async () => {
    await f.write("src/extra.ts", "export const x = 1;\n");
    const src = await f.read("src/widget.ts");
    await f.write("src/widget.ts", src.replace("// TODO: accept a custom separator (WG-10)\n", ""));
    expect((await f.hs("ratchets", "--update")).stdout).toContain("todos: 2 → 1");
    expect((await f.needle("run", "verify")).code).toBe(DONE);
  });

  test("a broken pin fails verify", async () => {
    await f.write("pins/exports.txt", "slugify\n");
    const r = await f.needle("run", "verify");
    expect(r.code).toBe(FAILED);
    expect(r.stdout).toContain("pin: exports does not hold");
    await f.write("pins/exports.txt", "slugify\nwidgetCount\n");
  });

  test("register mutations are dry runs until applied, and faults are gated", async () => {
    const dry = await f.hs("register", "add", "--id", "WG-12", "--what", "count tabs as blank", "--pri", "P1", "--section", "Defects");
    expect(dry.stdout).toContain("dry run: add WG-12");
    expect(await f.read("docs/register.md")).not.toContain("WG-12");

    await f.hs("register", "add", "--id", "WG-12", "--what", "count tabs as blank", "--pri", "P1", "--section", "Defects", "--apply");
    await f.needle("run", "verify");
    let o = (await f.needle("--json")).json();
    expect(o.register.attention.map((i: { id: string }) => i.id)).toEqual(["WG-1", "WG-12"]);

    await f.hs("register", "set", "WG-12", "--state", "closed", "--apply");
    await f.needle("run", "verify");
    o = (await f.needle("--json")).json();
    expect(o.register.attention.map((i: { id: string }) => i.id)).toEqual(["WG-1"]);

    const text = await f.read("docs/register.md");
    await f.write("docs/register.md", `${text.trimEnd()}\n| WG-10 | duplicate | requirement | open | P3 | x |\n`);
    const r = await f.needle("run", "verify");
    expect(r.code).toBe(FAILED);
    expect(r.stdout).toContain("duplicate id WG-10");
  });
});

describe("schedules", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("a Needlefile schedule runs once when due, with read authority only", async () => {
    const listed = (await f.needle("schedule", "list", "--json")).json();
    expect(listed).toEqual([expect.objectContaining({ name: "daily-support", cron: "0 9 * * *", action: "run verify", due: false, last_run_at: null })]);

    // Two days on, just as 09:00 comes round (the CLI runs in UTC; missed runs are lost, not replayed).
    const later = new Date(Date.now() + 2 * 86_400_000);
    later.setUTCHours(9, 0, 30, 0);
    const ran = (await f.needle("tick", "--now", later.toISOString(), "--json")).json();
    expect(ran).toHaveLength(1);
    expect(ran[0].job).toMatchObject({ kind: "run", status: "done", origin: "schedule:daily-support" });

    expect((await f.needle("tick", "--now", later.toISOString())).stdout).toContain("nothing due");
    const after = (await f.needle("schedule", "list", "--json")).json();
    expect(after[0].last_run_at).toBe(later.toISOString());
  });
});

describe("the project room", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("messages attach to jobs and are readable by agents as JSON", async () => {
    await f.needle("task", "run the tests");
    await f.needle("message", "Hold parser work until PR 184 lands", "--as", "joe");
    await f.needle("message", "flake reproduces with four workers", "--to", "job:1", "--as", "agent:claude");
    const all = (await f.needle("messages", "--json")).json();
    expect(all.map((m: { author: string; body: string }) => `${m.author}: ${m.body}`)).toEqual([
      "joe: Hold parser work until PR 184 lands",
      "agent:claude: flake reproduces with four workers",
    ]);
  });

  test("a pilot that cannot match the goal asks the room instead of guessing", async () => {
    const r = await f.needle("task", "make the coffee");
    expect(r.code).toBe(NEEDS_DECISION);
    const ms = (await f.needle("messages", "--json")).json();
    expect(ms.at(-1)).toMatchObject({ author: "pilot:test", body: expect.stringContaining("No capability matches") });
  });
});

describe("needle serve", () => {
  let f: Fixture;
  let proc: ReturnType<typeof Bun.spawn>;
  let url: string;

  beforeAll(async () => {
    f = fixture();
    proc = Bun.spawn(
      [process.execPath, new URL("../apps/needle/src/cli.ts", import.meta.url).pathname, "--root", f.root, "serve", "--port", "0", "--no-schedules"],
      { stdout: "pipe", stderr: "inherit", env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox } },
    );
    const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
    let seen = "";
    while (!/at (http:\S+)/.test(seen)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`serve exited: ${seen}`);
      seen += new TextDecoder().decode(value);
    }
    url = /at (http:\S+)/.exec(seen)![1]!.replace(/\/$/, "");
    reader.releaseLock();
  });
  afterAll(() => {
    proc.kill();
    f.cleanup();
  });

  test("Haystack telemetry posted over HTTP shows up in orientation", async () => {
    const r = await f.hs("repo:test");
    expect(r.code).toBe(0); // spool path: .needle exists because serve created the store
    const direct = await Bun.spawn(
      [process.execPath, new URL("../apps/haystack/src/cli.ts", import.meta.url).pathname, "--root", f.root, "verify"],
      { env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", HAYSTACK_TELEMETRY: `${url}/api/telemetry` }, stdout: "pipe" },
    );
    const out = await new Response(direct.stdout).text();
    expect(out).toContain(`receipt → ${url}/api/telemetry`);
    const o = (await (await fetch(`${url}/api/orient`)).json()) as { recent: { text: string; source: string }[]; register: unknown };
    expect(o.recent.some((x) => x.text.includes("verify passed") && x.source.includes("direct"))).toBe(true);
    expect(o.register).not.toBeNull();
  });

  test("agents can start read-only jobs and read their traces", async () => {
    const res = await fetch(`${url}/api/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "run the tests", kind: "ask" }) });
    expect(res.status).toBe(202);
    const job = (await res.json()) as { id: number };
    let detail: { job: { status: string }; runs: unknown[] } | undefined;
    for (let i = 0; i < 50; i++) {
      detail = (await (await fetch(`${url}/api/jobs/${job.id}`)).json()) as typeof detail;
      if (detail!.job.status !== "running") break;
      await Bun.sleep(100);
    }
    expect(detail!.job.status).toBe("done");
    expect(detail!.runs).toHaveLength(1);
  });

  test("the dashboard page and its snapshot are served", async () => {
    const html = await (await fetch(`${url}/`)).text();
    expect(html).toContain('id="atlas"');
    const d = (await (await fetch(`${url}/api/dashboard`)).json()) as {
      tiles: { key: string; value: string }[];
      atlas: { title: string; sections: unknown[] }[];
      actions: { capability: string; label: string }[];
      defects: { id: string }[];
    };
    expect(d.tiles.map((t) => t.key)).toEqual(expect.arrayContaining(["open", "defects", "health", "agents", "decisions"]));
    expect(d.tiles.find((t) => t.key === "defects")!.value).toBe("1");
    expect(d.actions.map((a) => a.label)).toEqual(["Tests", "Land", "Verify", "Measure"]);
    expect(d.defects.map((x) => x.id)).toEqual(["WG-1"]);
    expect(d.atlas.length).toBeGreaterThan(0);
  });

  test("the page can run a support task, with read authority only", async () => {
    const post = (capability: string) =>
      fetch(`${url}/api/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ capability }) });
    const res = await post("repo:test");
    expect(res.status).toBe(202);
    const job = (await res.json()) as { id: number };
    let status = "running";
    for (let i = 0; i < 100 && status === "running"; i++) {
      await Bun.sleep(100);
      status = ((await (await fetch(`${url}/api/jobs/${job.id}`)).json()) as { job: { status: string } }).job.status;
    }
    expect(status).toBe("done");
    const land = (await (await post("land")).json()) as { id: number };
    for (let i = 0; i < 50 && status !== "needs-decision"; i++) {
      await Bun.sleep(100);
      status = ((await (await fetch(`${url}/api/jobs/${land.id}`)).json()) as { job: { status: string } }).job.status;
    }
    expect(status).toBe("needs-decision");
  });

  test("a listening agent answers in the room", async () => {
    await fetch(`${url}/api/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "please verify the repository", author: "you" }) });
    let room: { author: string; body: string }[] = [];
    for (let i = 0; i < 100; i++) {
      await Bun.sleep(100);
      room = (await (await fetch(`${url}/api/messages`)).json()) as typeof room;
      if (room.length >= 2) break;
    }
    expect(room.at(-1)!.author).toMatch(/^\p{Extended_Pictographic}\S* [a-z]+-[a-z]+$/u);
    expect(room.at(-1)!.body).toContain("verify passed");
  });
});

describe("a repository without configuration", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("needle names the missing file and suggests init; hs reads the repository as init would", async () => {
    f.git("rm", "-q", "Needlefile", ".haystack");
    const needle = await f.needle();
    expect(needle.code).toBe(2);
    expect(needle.stderr.trim()).toBe(`needle: no Needlefile in ${f.root}; run 'needle init' to create one`);
    const hs = await f.hs("verify");
    expect(hs.code).toBe(0);
    expect(hs.stderr.trim()).toBe("hs: no .haystack yet; reading this repository as `hs init` would (hs init --apply keeps it)");
  });

  test("needle init writes a working minimal configuration and never overwrites", async () => {
    const r = await f.needle("init");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("wrote Needlefile");
    expect(r.stdout).toContain("wrote .haystack");
    const inspected = (await f.needle("inspect")).json();
    expect(inspected.repository.id).toBe(f.root.split("/").pop());
    expect(Object.keys(inspected.runners)).toEqual(["local"]);
    expect(Object.keys(inspected.pilots)).toEqual(["test"]);
    expect(inspected.haystack.support).toEqual(["test"]);

    await f.write(".haystack", "# mine\n");
    const again = await f.needle("init");
    expect(again.code).toBe(0);
    expect(again.stdout).toContain("Needlefile exists; left alone");
    expect(await f.read(".haystack")).toBe("# mine\n");
  });
});

describe("hs stats", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("reports the register, its flow from git, and last known gates, without needle", async () => {
    await f.hs("verify");
    await f.hs("register", "set", "WG-10", "--state", "closed", "--apply");
    f.git("commit", "-qam", "close WG-10");
    const s = (await f.hs("stats", "--json")).json();
    expect(s.register).toMatchObject({ total: 4, by_state: { open: 1, closed: 2, active: 1 }, faults: [] });
    expect(s.flow.closed.map((e: { id: string }) => e.id)).toEqual(["WG-2", "WG-10"]);
    expect(s.gates[0]).toMatchObject({ capability: "verify", status: "passed", behind_head: true });
    expect(s.ratchets).toEqual([expect.objectContaining({ name: "todos", reading: 2, baseline: 2 })]);
    expect(s.recent.commits[0].subject).toBe("close WG-10");
    expect(s.needle).toBeNull();

    const text = (await f.hs("stats")).stdout;
    expect(text).toContain("REGISTER     4 work items · 2 open · 1 active · 2 closed");
    expect(text).toContain("✓ verify");
    expect(text).toContain("WG-10   ");
  });
});

describe("hs measure", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("adds a measure, measures it, caches by inputs, and keeps a trend across revisions", async () => {
    const dry = await f.hs("measure", "add", "src_lines", "--command", "cat src/*.ts | wc -l", "--unit", "lines", "--inputs", "src/**/*.ts");
    expect(dry.stdout).toContain("dry run: add measure src_lines");
    await f.hs("measure", "add", "src_lines", "--command", "cat src/*.ts | wc -l", "--unit", "lines", "--inputs", "src/**/*.ts", "--apply");
    expect((await f.hs("metric", "add", "src_lines", "--command", "x")).stderr).toContain("already exists");
    f.git("commit", "-qam", "measure");

    const first = await f.hs("measure");
    expect(first.code).toBe(0);
    expect(first.stdout).toMatch(/measure\s+src_lines\s+2\d lines/);
    expect(first.stdout).not.toContain("src_lines        (cached)");
    expect((await f.hs("measure")).stdout).toMatch(/src_lines.*\(cached\)/);

    await f.write("src/extra.ts", "export const a = 1;\nexport const b = 2;\n");
    f.git("add", "-A");
    f.git("commit", "-qm", "grow");
    const grown = await f.hs("measure");
    expect(grown.stdout).toMatch(/src_lines\s+\d+ lines\s+\(\+2\)/);
    const trend = (await f.hs("trend", "src_lines", "--json")).json();
    expect(trend).toHaveLength(2);
    expect(trend[1].value - trend[0].value).toBe(2);
  });
});

describe("hs lint, atlas and punchlist", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("the fixture register is readable by every tool", async () => {
    const r = await f.hs("lint");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("0 errors, 0 warnings");
  });

  test("lint names what would break downstream tools, and verify gates on it", async () => {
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
    expect(punch.map((p: { item: { id: string }; where: string }) => `${p.item.id} ${p.where}`)).toEqual(["WG-1 I.A Slugs"]);
  });
});

describe("haystack note", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture()));
  afterAll(() => f.cleanup());

  test("raw intake is written at once, outside the register, and counted until triaged", async () => {
    const r = await f.hs("note", "-m", "the slug for café looks wrong", "--as", "dana");
    expect(r.stdout).toContain("noted in docs/notes.md");
    const notes = (await f.hs("notes", "--json")).json() as { author: string; text: string }[];
    expect(notes).toEqual([expect.objectContaining({ author: "dana", text: "the slug for café looks wrong" })]);
    expect((await f.hs("lint")).code).toBe(0); // the register is untouched
    expect((await f.hs("stats", "--json")).json().notes.untriaged).toBe(1);
    const text = await f.read("docs/notes.md");
    await f.write("docs/notes.md", text.replace("looks wrong", "looks wrong → WG-12"));
    expect((await f.hs("notes")).stdout).toContain("every note is triaged");
  });
});
