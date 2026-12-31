import { describe, expect, test } from "bun:test";
import { catalog, resolve } from "./capabilities.ts";
import { invalidInputs } from "./capability-run.ts";
import { judge } from "./ratchet-verdict.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closedNotDelivered, isDelivered, select } from "./register-item.ts";
import { insertRow, planSetField, planSetState, setCell } from "./register-plan.ts";
import { leadingState, stateOf, stateWords } from "./register-words.ts";
import { normalize, parseRegister } from "./register-parse.ts";
import { readRegister } from "./register.ts";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";

const TEXT = `# Register

Prose is ignored.

## Defects

| id | what | status | priority | capability |
|---|---|---|---|---|
| AA-1 | pipes \\| survive | open (2026-11-02) | P1 | parser |
| AA-2 | closed thing | closed | P2 | parser |

## Wanted

| id | title | kind | state | pri |
|---|---|---|---|---|
| AA-10 | a wish | requirement | open | P2 |
`;

describe("register", () => {
  test("bronze keeps source lines and sections; silver normalizes column names", () => {
    const rows = parseRegister(TEXT, "docs/r.md");
    expect(rows.map((r) => [r.line, r.section])).toEqual([
      [9, "Defects"],
      [10, "Defects"],
      [16, "Wanted"],
    ]);
    const { items, faults } = normalize(rows);
    expect(faults).toEqual([]);
    expect(items[0]).toMatchObject({ id: "AA-1", what: "pipes | survive", state: "open", pri: "P1", kind: "defect", capability: "parser" });
    expect(items[2]).toMatchObject({ id: "AA-10", what: "a wish", kind: "requirement" });
  });

  test("structural faults are reported, not repaired", () => {
    const bad = `| id | what | state |\n|---|---|---|\n| X-1 | a | open |\n| X-1 | b | opne |\n| | c | open |\n| X-2 | d | open | extra |\n`;
    const { items, faults } = normalize(parseRegister(bad, "b.md"));
    expect(items.map((i) => i.id)).toEqual(["X-1", "X-1", "X-2"]);
    expect(faults).toEqual([
      'b.md:4: duplicate id X-1 (first at b.md:3)',
      'b.md:4: X-1 has unknown state "opne" (did you mean "open"?)',
      "b.md:5: row has no id",
      "b.md:6: row has 4 cells, header has fewer or more",
    ]);
  });

  test("initiatives and needs must resolve and must not loop", () => {
    const text = `| id | what | kind | state | initiative | needs | owner |\n|---|---|---|---|---|---|---|\n| I-1 | big thing | initiative | active | | | human |\n| A | a | requirement | open | I-1 | B | agent |\n| B | b | requirement | open | I-1 | A | agent |\n| C | c | defect | open | A | Z | |\n`;
    const { items, faults } = normalize(parseRegister(text, "p.md"));
    expect(items.find((i) => i.id === "A")).toMatchObject({ initiative: "I-1", needs: ["B"], owner: "agent" });
    expect(faults).toEqual([
      "p.md:6: C needs unknown Z",
      "p.md:6: C belongs to A, which is not an initiative",
      "dependency cycle: A → B → A",
    ]);
  });

  test("select filters by state, kind and priority", () => {
    const { items } = normalize(parseRegister(TEXT, "r.md"));
    expect(select(items, { state: "open", pri: "p1" }).map((i) => i.id)).toEqual(["AA-1"]);
    expect(select(items, { kind: "requirement" }).map((i) => i.id)).toEqual(["AA-10"]);
  });

  test("mutations patch the Markdown in place", () => {
    const added = insertRow(TEXT, "r.md", { id: "AA-3", what: "new", state: "open", pri: "P3", capability: "x" }, "Defects");
    expect(added).toContain("| AA-2 | closed thing | closed | P2 | parser |\n| AA-3 | new | open | P3 | x |\n\n## Wanted");
    const empty = "## Defects\n\n| id | what | state |\n|---|---|---|\n\n## Wanted\n";
    expect(insertRow(empty, "e.md", { id: "E-1", what: "first", state: "open" }, "Defects")).toBe(
      "## Defects\n\n| id | what | state |\n|---|---|---|\n| E-1 | first | open |\n\n## Wanted\n",
    );
    const { items } = normalize(parseRegister(TEXT, "r.md"));
    const closed = setCell(TEXT, items[0]!, "state", "closed");
    expect(closed).toContain("| AA-1 | pipes \\| survive | closed | P1 | parser |");
  });
});

describe("capabilities", () => {
  const config = {
    support: { test: { command: "bun test", permissions: ["repository:read"] }, ship: { command: "x", permissions: ["repository:write"] } },
    land: { support: "ship" },
  };

  test("extensions are namespaced; land is advertised only when configured", () => {
    const names = catalog(config).map((c) => c.name);
    expect(names).toEqual(["verify", "gate", "pins", "ratchets", "measure", "register", "lint", "atlas", "punchlist", "recon", "stats", "register-add", "register-set", "land", "repo:test", "repo:ship"]);
    expect(catalog({}).map((c) => c.name)).not.toContain("land");
    expect(resolve(config, "land")?.permissions).toEqual(["repository:write"]);
    expect(resolve(config, "test")?.name).toBe("repo:test");
  });

  test("undeclared inputs and values outside a declared set are refused", () => {
    const register = resolve(config, "register")!;
    expect(invalidInputs(register, { state: "open", pri: "P1" })).toEqual([]);
    expect(invalidInputs(register, { kind: "P1" })).toEqual(['register input kind="P1" is not one of initiative, defect, requirement, direction, support, feature, debt']);
    expect(invalidInputs(register, { colour: "red" })[0]).toContain('has no input "colour"');
  });

  test("ratchets move only in their permitted direction", () => {
    expect(judge("nonincreasing", 2, 2)).toBe("held");
    expect(judge("nonincreasing", 1, 2)).toBe("improved");
    expect(judge("nonincreasing", 3, 2)).toBe("regressed");
    expect(judge("nondecreasing", 3, 2)).toBe("improved");
    expect(judge("nonincreasing", 3, undefined)).toBe("unbaselined");
  });
});

describe("register history", () => {
  test("transitions turn versions into opened, changed and closed events", async () => {
    const { transitions } = await import("./history.ts");
    // Whole versions as versions of what changed (state is all these rows vary in).
    type Row = { id: string; state: string; what: string; kind: string };
    const asChanges = (versions: { sha: string; at: string; subject: string; items: Row[] }[]) => {
      let prior = new Map<string, Row>();
      return versions.map((v) => {
        const now = new Map(v.items.map((i) => [i.id, i]));
        const changed = v.items.filter((i) => prior.get(i.id)?.state !== i.state);
        const gone = [...prior.keys()].filter((id) => !now.has(id));
        prior = now;
        return { sha: v.sha, at: v.at, subject: v.subject, changed, gone, open: v.items.filter((i) => i.state !== "closed").length };
      });
    };
    const v = (sha: string, at: string, items: [string, string][]) => ({ sha, at, subject: sha, items: items.map(([id, state]) => ({ id, state, what: id, kind: "defect" })) });
    const { events, items } = transitions(asChanges([
      v("a", "2026-11-01", [["X", "open"]]),
      v("b", "2026-11-05", [["X", "open"], ["Y", "open"]]),
      v("c", "2026-11-09", [["X", "closed"], ["Y", "active"]]),
      v("d", "2026-11-10", [["X", "open"], ["Y", "active"]]),
    ]));
    expect(events.map((e) => `${e.sha}:${e.id}:${e.from ?? "new"}→${e.to}`)).toEqual(["a:X:new→open", "b:Y:new→open", "c:X:open→closed", "c:Y:open→active", "d:X:closed→open"]);
    expect(items.get("X")).toEqual({ firstSeen: "2026-11-01", lastChanged: "2026-11-10" });
    expect(items.get("Y")).toEqual({ firstSeen: "2026-11-05", lastChanged: "2026-11-09" });
  });
});

describe("the register's own words for states", () => {
  const TABLE = "| ID | What | Owner | Status |\n|---|---|---|---|\n| KS-1 | a | dana | fixed (2026-11-20) |\n| KS-2 | b | | In Progress |\n| KS-3 | c | | parked |\n| KS-4 | d | | shipped-ish |\n";
  test("common words mean one of the four states, are shown as written, and keep their date", () => {
    const { items, faults } = normalize(parseRegister(TABLE, "doc/bugs.md"));
    expect(items.map((i) => [i.id, i.state, i.said, i.since])).toEqual([
      ["KS-1", "closed", "fixed", "2026-11-20"],
      ["KS-2", "active", "in progress", undefined],
      ["KS-3", "held", "parked", undefined],
      ["KS-4", "shipped-ish", undefined, undefined],
    ]);
    expect(faults).toEqual(['doc/bugs.md:6: KS-4 has unknown state "shipped-ish" (say which state it means in .haystack: [register] states = { closed = ["shipped-ish"] }, or open, active, held)']);
  });
  test("[register] states adds the repository's words; the first is the one written", () => {
    const config = { states: { closed: ["shipped-ish", "fixed"] } };
    expect(normalize(parseRegister(TABLE, "doc/bugs.md"), config).faults).toEqual([]);
    expect(stateWords(config).closed!.slice(0, 2)).toEqual(["shipped-ish", "fixed"]);
    expect(stateOf("WONTFIX", stateWords())).toBe("closed");
    // The older list form still allows a state of its own.
    expect(stateOf("triaged", stateWords({ states: ["open", "triaged", "closed"] }))).toBe("triaged");
  });
  test("a narrative cell is read by its deliberate leading state", () => {
    const words = stateWords();
    expect(leadingState("open (2026-12-03): acceptance: the exact test", words)).toEqual({ state: "open", said: "open" });
    expect(leadingState("**fixed**: proved by test/widget.test.ts", words)).toEqual({ state: "closed", said: "fixed" });
    expect(leadingState("open · progress: one half remains", words)).toEqual({ state: "open", said: "open" });
    expect(leadingState("_open_: being looked at", words)).toEqual({ state: "open", said: "open" });
    expect(leadingState("open risk", words)).toBeUndefined();

    const facts = normalize(parseRegister(`| id | what | status | pri |
|---|---|---|---|
| KS-1 | It works | open (2026-12-03): acceptance: one proof | P1 |
| KS-2 | It worked | fixed: test/widget.test.ts | P2 |`, "doc/bugs.md"));
    expect(facts.faults).toEqual([]);
    expect(facts.items.map((i) => [i.id, i.state, i.said, i.since])).toEqual([
      ["KS-1", "open", undefined, "2026-12-03"],
      ["KS-2", "closed", "fixed", undefined],
    ]);
  });
  test("work that is done is never closed with a word for work that was refused (NS-1112)", async () => {
    const root = mkdtempSync(join(tmpdir(), "hs-words-"));
    try {
      writeFileSync(join(root, "bugs.md"), "| id | what | status |\n|---|---|---|\n| KS-1 | Windows | In progress |\n| KS-2 | Doors | Done |\n| KS-3 | Roof | Won't do |\n| KS-4 | Walls | Done |\n");
      const word = async (closed: string[]) => /KS-1 state .* → (\S+)/.exec((await planSetState(root, { sources: ["bugs.md"], states: { closed } }, "KS-1", "closed")).description)![1];
      expect(await word(["won't do"])).toBe("done"); // the list's own word for what is done
      expect(await word(["won't do", "shipped"])).toBe("shipped");
      expect(await word(["fixed", "wontfix"])).toBe("fixed");
      const { items } = await readRegister(root, { sources: ["bugs.md"] });
      expect(items.map((i) => [i.id, i.state, i.disposition])).toEqual([["KS-1", "active", undefined], ["KS-2", "closed", undefined], ["KS-3", "closed", "wontfix"], ["KS-4", "closed", undefined]]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("the advice on an unknown state is a line that works: the one that is there, with the word in it (NS-1113)", async () => {
    const root = mkdtempSync(join(tmpdir(), "hs-words-"));
    try {
      writeFileSync(join(root, "bugs.md"), "| id | what | status |\n|---|---|---|\n| KS-1 | Windows | binned |\n");
      const { faults } = await readRegister(root, { sources: ["bugs.md"], states: { active: ["painting"], closed: ["done"] } });
      expect(faults[0]).toContain('make the line that is there states = { active = ["painting"], closed = ["done", "binned"] }');
      writeFileSync(join(root, ".haystack"), '[register]\nstates = { closed = ["done"] }\nstates = { closed = ["binned"] }\n');
      await expect(readHaystackConfig(root)).rejects.toThrow(".haystack cannot be read: states is given on lines 2 and 3; keep one of them");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("closing a narrative cell changes only its leading word and keeps the evidence", async () => {
    const root = mkdtempSync(join(tmpdir(), "hs-narrative-"));
    try {
      writeFileSync(join(root, "bugs.md"), `| id | what | status | pri |
|---|---|---|---|
| KS-1 | It works | open (2026-12-03): acceptance: one proof | P1 |
| KS-2 | It holds | **open** · progress: half | P2 |
| KS-3 | Plain | open | P2 |`);
      const config = { sources: ["bugs.md"] };
      const today = new Date().toISOString().slice(0, 10);
      const cell = async (id: string) => {
        const { next } = await planSetState(root, config, id, "closed");
        return parseRegister(next, "bugs.md").find((r) => r.cells.id === id)!.cells.status;
      };
      expect(await cell("KS-1")).toBe(`closed (${today}): acceptance: one proof`);
      expect(await cell("KS-2")).toBe("**closed** · progress: half");
      expect(await cell("KS-3")).toBe("closed");
      // Grooming in place: state and other fields in one patch, each cell rewritten alone.
      const state = await planSetState(root, config, "KS-3", "held");
      const both = await planSetField(root, config, "KS-3", "pri", "P1", state.next);
      expect(both.description).toBe("set KS-3 pri P2 → P1");
      expect(parseRegister(both.next, "bugs.md").find((r) => r.cells.id === "KS-3")!.cells).toMatchObject({ status: "held", pri: "P1", what: "Plain" });
      await expect(planSetField(root, config, "KS-3", "pri", "urgent")).rejects.toThrow("not P0–P3");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});


test("hs register add takes the next free id when none is given (NS-177)", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { nextId, planAdd } = await import("./register-plan.ts");
  const root = mkdtempSync(join(tmpdir(), "next-id-"));
  writeFileSync(join(root, "reg.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| I-1 | goal | initiative | open | P1 |\n| AB-3 | a | defect | open | P2 |\n| AB-12 | b | defect | closed | P2 |\n| CD-40 | c | defect | open | P2 |\n");
  expect(nextId([{ id: "AB-3", kind: "defect" }, { id: "AB-12", kind: "defect" }, { id: "CD-40", kind: "defect" }])).toBe("AB-13");
  expect(nextId([])).toBe("ITEM-1");
  const p = await planAdd(root, { sources: ["reg.md"] }, { id: "", what: "new thing" });
  expect(p.next).toContain("| AB-13 | new thing |");
  expect(p.description).toContain("AB-13");
  expect((await planAdd(root, { sources: ["reg.md"] }, { id: "AB-99", what: "x" })).next).toContain("| AB-99 | x |");
});

test("grooming by command: reword an item, close it with a reason, or as a duplicate of another (NS-190)", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-groom-"));
  try {
    writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | parser crash | defect | open | P2 |\n| X-2 | the parser crashes on commas | defect | open | P1 |\n");
    writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    const hs = (...a: string[]) => Bun.spawnSync([process.execPath, new URL("./cli.ts", import.meta.url).pathname, "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
    const today = new Date().toISOString().slice(0, 10);
    expect(hs("register", "set", "X-2", "--what", "The parser | crashes on trailing commas", "--apply").exitCode).toBe(0);
    expect(hs("register", "set", "X-1", "--duplicate-of", "X-2", "--apply").stdout.toString()).toContain("set X-1 state open → closed: duplicate of X-2");
    const text = await Bun.file(join(root, "register.md")).text();
    expect(text).toContain(`| X-1 | parser crash | defect | closed (${today}): duplicate of X-2 | P2 |`);
    expect(text).toContain("| X-2 | The parser / crashes on trailing commas | defect | open | P1 |");
    // The reason is narrative: the item reads as closed.
    const { items } = await readRegister(root, { sources: ["register.md"] });
    expect(items.find((i) => i.id === "X-1")?.state).toBe("closed");
    // A reason needs a state; a duplicate needs a real item.
    expect(hs("register", "set", "X-2", "--reason", "because").stderr.toString()).toContain("--reason says why a change was made");
    expect(hs("register", "set", "X-2", "--duplicate-of", "X-9").stderr.toString()).toContain("no such item");
    expect(hs("register", "set", "X-2", "--state", "held", "--reason", "waits on the parser rewrite", "--apply").exitCode).toBe(0);
    expect(await Bun.file(join(root, "register.md")).text()).toContain(`| X-2 | The parser / crashes on trailing commas | defect | held (${today}): waits on the parser rewrite | P1 |`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("NS-426: closure is not delivery: self-duplicates and contradictory reasons are refused, dispositions are read where the source says them", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-closure-"));
  try {
    const table = "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | one | defect | open | P2 |\n| X-2 | two | defect | closed | P2 |\n| X-3 | three | defect | closed (2026-12-01): duplicate of X-1 | P2 |\n| X-4 | four | defect | wontfix | P2 |\n| X-5 | five | defect | closed: superseded by X-2 | P2 |\n| X-6 | six | defect | closed (2026-12-01): fixed the parser, not a duplicate of X-1 | P2 |\n";
    writeFileSync(join(root, "register.md"), table);
    writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    const hs = (...a: string[]) => Bun.spawnSync([process.execPath, new URL("./cli.ts", import.meta.url).pathname, "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
    for (const args of [["--duplicate-of", "X-1"], ["--state", "closed", "--reason", "duplicate of X-1"], ["--state", "closed", "--reason", "superseded by X-1"]]) {
      const r = hs("register", "set", "X-1", ...args, "--apply");
      expect(r.exitCode).not.toBe(0);
      expect(r.stderr.toString()).toContain("cannot be");
    }
    for (const args of [["--state", "active", "--reason", "duplicate of X-2"], ["--state", "open", "--reason", "wontfix"], ["--state", "held", "--duplicate-of", "X-2"], ["--state", "active", "--duplicate-of", "X-2"]]) {
      const r = hs("register", "set", "X-1", ...args, "--apply");
      expect(r.exitCode).not.toBe(0);
      expect(r.stderr.toString()).toContain("says why an item is closed");
    }
    expect(await Bun.file(join(root, "register.md")).text()).toBe(table);
    // A closing reason that is not about disposition, and a duplicate of another item, are fine.
    expect(hs("register", "set", "X-1", "--state", "closed", "--reason", "fixed in the parser", "--apply").exitCode).toBe(0);
    const { items } = await readRegister(root, { sources: ["register.md"] });
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(by["X-2"]!.disposition).toBeUndefined(); // a bare closed row: nothing invented
    expect(by["X-3"]!.disposition).toBe("duplicate");
    expect(by["X-4"]!.disposition).toBe("wontfix");
    expect(by["X-5"]!.disposition).toBe("superseded");
    expect(by["X-6"]!.disposition).toBeUndefined(); // only a reason that opens the cell says how it closed
    expect(by["X-1"]!.disposition).toBeUndefined();
    expect(by["X-3"]!.state).toBe("closed");
    expect(items.filter(isDelivered).map((i) => i.id)).toEqual(["X-1", "X-2", "X-6"]);
    expect(items.filter(closedNotDelivered).map((i) => i.id)).toEqual(["X-3", "X-4", "X-5"]);
    // A disposition column says it outright, only for closed rows.
    writeFileSync(join(root, "register.md"), "| id | what | state | disposition |\n|---|---|---|---|\n| Y-1 | a | closed | duplicate |\n| Y-2 | b | closed | delivered |\n| Y-3 | c | open | wontfix |\n");
    const cols = (await readRegister(root, { sources: ["register.md"] })).items;
    expect(cols.map((i) => i.disposition)).toEqual(["duplicate", "delivered", undefined]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unknown states are one finding per state with a count and examples; a provider item shows its file and line, not an index (R2 provider)", async () => {
  const { providerRows } = await import("./register.ts");
  const items = [
    ...Array.from({ length: 5 }, (_, k) => ({ id: `T${k + 1}`, what: "w", state: "reference", file: "spec/a.md", line: 10 + k })),
    { id: "T9", what: "w", state: "open", kind: "defect" },
  ];
  const rows = (await providerRows("", "provider:native", { native: items }))!;
  const { faults } = normalize(rows);
  expect(faults).toEqual([
    'spec/a.md:10: 5 items have unknown state "reference", e.g. T1, T2, T3 (say which state it means in .haystack: [register] states = { closed = ["reference"] }, or open, active, held)',
  ]);
  expect(normalize(rows, { states: { closed: ["reference"] } }).faults).toEqual([]);
  // Without a file, the index stays the only place there is.
  expect(normalize((await providerRows("", "provider:native", { native: [{ id: "A", what: "w", state: "zzz" }] }))!).faults[0]).toStartWith("provider:native:1: A has unknown state");
});

test("a register file with nothing to read a register from is said; a table with no rows is only empty (NS-760)", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-no-register-"));
  writeFileSync(join(root, "prose.md"), "# Register\n\nNothing yet.\n");
  writeFileSync(join(root, "empty.md"), "| id | what | state |\n| --- | --- | --- |\n");
  expect((await readRegister(root, { sources: ["prose.md"] })).faults).toEqual(["prose.md: no table with an id column, and no checklist, heading or front matter item"]);
  expect((await readRegister(root, { sources: ["empty.md"] })).faults).toEqual([]);
  rmSync(root, { recursive: true, force: true });
});

test("a checklist line with a Windows line ending keeps it at the end when it is written", () => {
  const text = "- [ ] T-1 A thing\r\n- [ ] T-2 Another\r\n";
  const item = normalize(parseRegister(text, "todo.md")).items[0]!;
  expect(setCell(text, item, "pri", "P1")).toBe("- [ ] T-1 A thing P1\r\n- [ ] T-2 Another\r\n");
});

test("a file with Windows line endings is written as the same file with Unix ones would be, in every shape (NS-904)", () => {
  const shapes = {
    "table.md": "## W\n\n| id | what | state | pri |\n| --- | --- | --- | --- |\n| T-1 | A thing | open | P2 |\n| T-2 | Another | open | P2 |\n",
    "todo.md": "- [ ] T-1 A thing\n- [ ] T-2 Another\n",
    "head.md": "## T-1 A thing\nStatus: open\nOwner:\n\n## T-2 Another\nStatus: open\n",
    "T-1.md": "---\nid: T-1\ntitle: A thing\nstatus: open\nowner:\n---\nbody\n",
  };
  const windows = (text: string) => text.replace(/\n/g, "\r\n");
  const edit = (text: string, source: string, field: "state" | "owner" | "pri", value: string) => setCell(text, normalize(parseRegister(text, source)).items.find((i) => i.id === "T-1")!, field, value);
  for (const [source, plain] of Object.entries(shapes)) {
    for (const [field, value] of [["state", "closed"], ["owner", "ann"], ["pri", "P1"]] as const) {
      if (source === "table.md" && field === "owner") continue;
      expect([source, field, edit(windows(plain), source, field, value)]).toEqual([source, field, windows(edit(plain, source, field, value))]);
      // The last line may have no newline of its own.
      const cut = plain.trimEnd();
      expect([source, field, edit(windows(cut), source, field, value)]).toEqual([source, field, windows(edit(cut, source, field, value))]);
    }
    if (source !== "T-1.md") {
      const add = (text: string) => insertRow(text, source, { id: "T-3", what: "New", state: "open" });
      expect([source, add(windows(plain))]).toEqual([source, windows(add(plain))]);
    }
  }
});
