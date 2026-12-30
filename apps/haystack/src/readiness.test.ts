// Readiness (NS-764): each capability in one state, by rules a person can check against the register and the atlas.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { facetOf } from "./facets.ts";

const BIN = join(import.meta.dir, "../../../bin/hs");
const made: string[] = [];
afterAll(() => made.forEach((root) => rmSync(root, { recursive: true, force: true })));

function repository(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "hs-ready-"));
  made.push(root);
  const put = (p: string, t: string) => (mkdirSync(join(root, p, ".."), { recursive: true }), writeFileSync(join(root, p), t));
  for (const [p, t] of Object.entries(files)) put(p, t);
  const run = (...a: string[]) => {
    const r = Bun.spawnSync(a, { cwd: root, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" }, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const git = (...a: string[]) => run("git", "-c", "user.name=t", "-c", "user.email=t@t", ...a);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "x");
  return { root, put, hs: (...a: string[]) => run(process.execPath, BIN, ...a), json: (...a: string[]) => JSON.parse(run(process.execPath, BIN, ...a, "--json").out) };
}

const table = (rows: string[]) => `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${rows.map((r) => `| ${r} |`).join("\n")}\n`;
const atlas = (caps: string[]) => `# Atlas\n\n## App\n\n### Core\n\n${caps.join("\n")}\n`;
const HAYSTACK = '[repository]\nprofile = "bun"\n[register]\nsources = ["r.md"]\n[atlas]\nsource = "atlas.md"\n';
const SPEC = 'import { expect, test } from "bun:test";\ntest("adds", () => expect(1).toBe(1));\n';
const many = Array.from({ length: 21 }, (_, i) => `later-${i + 1}`);

let repo: ReturnType<typeof repository>;
beforeAll(() => {
  repo = repository({
    ".haystack": `${HAYSTACK}\n[ratchet.size]\nbaseline = "ratchets/size.json"\ncommand = "echo 3"\n`,
    "a.test.ts": SPEC,
    "ratchets/size.json": '{ "value": 3 }\n',
    "perf-baseline.json": '{ "p95": 40, "alloc": 12 }\n',
    "atlas.md": atlas([
      "- `sums` Sums\n  - pin: it adds → a.test.ts › `adds`",
      "- `bare` Bare",
      "- `half` Half",
      "- `later` Later",
      "- `hurt` Hurt\n  - pin: it adds too → a.test.ts › `adds`",
      "- `rotten` Rotten\n  - pin: it subtracts → a.test.ts › `subtracts`",
      "- `idle` Idle",
      ...many.map((c) => `- \`${c}\` ${c}`),
    ]),
    "r.md": table([
      "A-1 | adds | feature | closed | P2 | sums",
      "A-2 | a tidy note | defect | open | P3 | sums",
      "A-3 | bare | requirement | closed | P2 | bare",
      "A-4 | first half | feature | closed | P2 | half",
      "A-5 | second half | direction | open | P2 | half",
      "A-6 | not yet | requirement | open | P1 | later",
      "A-7 | it is slow | defect | open | P1 | later",
      "A-8 | it works | feature | closed | P2 | hurt",
      "A-9 | it falls over | defect | open | P0 | hurt",
      "A-10 | it took away | feature | closed | P2 | rotten",
      "A-11 | never wanted | feature | closed: wontfix | P2 | idle",
      "A-12 | some day | feature | held | P2 | idle",
      "A-13 | nobody's | feature | open | P2 | nowhere",
      ...many.map((c, i) => `B-${i + 1} | ${c} | feature | open | P2 | ${c}`),
    ]),
  });
});

test("facets: an item's kind says whether it is a defect, a feature or debt; a hashtag does where there are no kinds", () => {
  expect(facetOf({ kind: "friction" })).toBe("defects");
  expect(facetOf({ kind: "requirement" })).toBe("features");
  expect(facetOf({ kind: "debt" })).toBe("debt");
  expect(facetOf({ kind: "task", tags: ["#parser/refactor"] })).toBe("debt");
  expect(facetOf({ kind: "task", tags: ["bug"] })).toBe("defects");
  expect(facetOf({ kind: "direction" })).toBeUndefined();
  expect(facetOf({ kind: "chore" }, { debt: ["chore"] })).toBe("debt");
});

test("roles are read from what the register says: observations, candidates, commitments (NS-302)", async () => {
  const { roleOf, commitmentsOf } = await import("./facets.ts");
  const item = (id: string, kind: string, state = "open", tags: string[] = [], initiative?: string) => ({ id, kind, state, tags, initiative }) as never as { id: string; kind: string; state: "open"; tags: string[] };
  const items = [
    item("I-1", "initiative", "active"), item("I-2", "initiative"),
    item("R-1", "requirement", "open", [], "I-1"), item("R-2", "requirement", "open", [], "I-2"), item("R-3", "requirement"), item("R-4", "requirement", "active"),
    item("R-5", "requirement", "open", ["committed"]), item("F-1", "friction"), item("F-2", "friction"),
  ];
  const c = commitmentsOf(items, ["R-3", "F-2"]);
  expect(Object.fromEntries(items.map((i) => [i.id, roleOf(i, c)]))).toEqual({
    "I-1": undefined, "I-2": undefined,
    "R-1": "commitment", "R-2": "candidate", "R-3": "commitment", "R-4": "commitment", "R-5": "commitment",
    "F-1": "observation", "F-2": "commitment",
  });
});

test("readiness puts each capability in one state by the register and the pins, and counts them: held and refused work is not asked for (NS-764)", () => {
  const r = repo.json("readiness");
  const state = Object.fromEntries(r.capabilities.map((c: { id: string; state: string }) => [c.id, c.state]));
  expect(state).toMatchObject({ sums: "ready", bare: "untested", half: "partial", later: "urgent", hurt: "urgent", rotten: "failing", idle: "quiet", "later-1": "unstarted" });
  // An open P3 defect does not change the state, and is counted beside it; an open P1 is urgent in what was never begun.
  expect(r.capabilities.find((c: { id: string }) => c.id === "sums")).toMatchObject({ asked: 1, delivered: 1, lesser_defects: 1, pins: 1, ran: 0 });
  expect({ ready: r.ready, asked_for: r.asked_for, share: r.share, unplaced: r.unplaced.map((i: { id: string }) => i.id) }).toEqual({ ready: 1, asked_for: 27, share: 3, unplaced: ["A-13"] });
  const said = repo.hs("readiness", "capabilities").out;
  expect(said).toMatch(/^READINESS capabilities {2}\S+ · main @ \S+ · 1 of 27 capabilities is ready/);
  expect(said).toContain("a pin ties a claim to the test that proves it; those of the ready: 0 ran here, 1 only names a test that is there");
  expect(said).toMatch(/\n {2}ready +1 +all that was asked of it is built, and no test it relies on is known to fail: sums\n/);
  expect(said).toMatch(/\n {2}failing +1 .*\n {2}urgent +2 /);
  expect(said).toMatch(/\n {2}unplaced +1 +item no capability claims/);
});

test("the report is one number and what is open, each word opens, and --short is one line (NS-764)", () => {
  // The owner on hs health: "this should be a brief report; just print defects/features/debt".
  expect(repo.hs("readiness").out.replace(/@ \S+/, "@ X").replace(/READINESS {2}\S+/, "READINESS  HERE").trimEnd().split("\n")).toEqual([
    "READINESS  HERE · main @ X · 1 of 27 capabilities is ready",
    "  🐞 defects      3 open",
    "  ✨ features     24 open, 5 delivered",
    "  🧱 debt         none filed · 3 numbers kept in files, so that they do not get worse",
    // Each state is counted with what it means, and named where one is failing or urgent (NS-862).
    "  🧭 capabilities one thing the product can do, a line of its feature map",
    "                   1 failing   a test it relies on is missing or does not pass: rotten",
    "                   2 urgent    a P0 or P1 defect is open in it: hurt later",
    "                  21 unstarted asked for, and none of it is built",
    "                   1 partial   some of what was asked of it is still open",
    "                   1 untested  all of it is built, but no test is tied to it, or how it did is not known",
    "                   1 ready     all that was asked of it is built, and no test it relies on is known to fail",
    "     more         hs readiness NAME opens a capability · or any word above",
  ]);
  expect(repo.hs("readiness", "--short").out).toBe("3% ready  🐞 3  ✨ 24  🧱 3 held\n");
  expect(repo.hs("health", "defects").out).toMatch(/3 open, the most pressing first\n {2}A-9 P0 defect · it falls over\n {2}A-7 P1/);
  expect(repo.hs("readiness", "features", "--ids").out.split("\n").filter(Boolean)).toHaveLength(24);
  expect(repo.hs("readiness", "urgent", "--short").code).toBe(2);
});

test("every state's word lists its capabilities, the worst first, each with what put it there, and a long list is cut with a count (NS-764)", () => {
  const urgent = repo.hs("readiness", "urgent").out.split("\n").filter((l) => /^ {2}(later|hurt|rotten) /.test(l));
  expect(urgent.map((l) => l.trim().split(/ +/)[0])).toEqual(["hurt", "later"]);
  expect(urgent[0]).toContain("open P0/P1: A-9");
  expect(repo.hs("readiness", "failing").out).toContain("pin does not hold: rotten/it-subtracts");
  // What the states were called says where each is now, and is no state.
  const old = repo.hs("readiness", "broken");
  expect([old.code, old.err.includes("hs readiness urgent, hs readiness failing")]).toEqual([2, true]);
  const unstarted = repo.hs("readiness", "unstarted").out;
  expect(unstarted).toContain("… 1 more: hs readiness unstarted --all");
  expect(repo.hs("readiness", "unstarted", "--all").out).not.toContain("more:");
  expect(repo.hs("readiness", "unplaced").out).toContain("A-13 P2 feature · nobody's");
});

test("a capability's name opens it: its state and why, what is open, its pins and by what they hold, and the next move (NS-764)", () => {
  const out = repo.hs("readiness", "hurt").out;
  expect(out).toMatch(/^READINESS hurt {2}\S+ · main @ \S+ · Hurt/);
  expect(out).toMatch(/state +urgent: /);
  expect(out).toContain("A-9 P0 defect · it falls over");
  expect(out).toContain("✓ hurt/it-adds-too · it adds too · names a test that is there; not run here");
  expect(out).toMatch(/next +fix A-9: hs context A-9/);
  expect(repo.hs("readiness", "rotten", "pins").out).toContain('a.test.ts declares no test named "subtracts"');
  expect(repo.hs("readiness", "half").out).toMatch(/next +deliver A-5: hs context A-5/);
});

test("debt is what is filed as debt and the numbers held in checked-in files; not tracked only where there is neither (NS-764)", () => {
  const out = repo.hs("readiness", "debt").out;
  expect(out).toContain("no item filed as debt · 3 numbers held in 2 baseline files, 1 of them checked by a ratchet · 0 ratchets slipped");
  expect(out).toContain("perf-baseline.json · 2 numbers · no ratchet checks it");
  expect(out).toContain("ratchets/size.json · 1 number · a ratchet checks it");
  const none = repository({ ".haystack": HAYSTACK, "atlas.md": atlas(["- `sums` Sums"]), "r.md": table(["A-1 | adds | feature | closed | P2 | sums"]) });
  expect(none.hs("readiness").out).toMatch(/debt +not tracked\n/);
  expect(none.hs("readiness", "debt").out).toContain("not tracked: no item was ever filed as debt, and no checked-in file holds numbers");
});

test("the numbers and the journeys readiness counts are tables of facts, so the report shows nothing plumbing does not give (NS-764)", () => {
  const r = repository({
    ".haystack": `${HAYSTACK}\n[cold.adopt]\nprompt = "p"\ncriteria = ["file x"]\n`,
    "perf-baseline.json": '{ "p95": 40 }\n',
    "docs/cold/adopt/2026-01-01.json": '{ "regime": "adopt", "at": "2026-01-01T00:00:00Z", "score": 1, "criteria": [] }\n',
    "atlas.md": atlas(["- `sums` Sums"]), "r.md": table(["A-1 | adds | feature | closed | P2 | sums"]),
  });
  const rows = (name: string) => JSON.parse(r.hs("facts", name, "--json").out).rows;
  expect(rows("held")).toEqual([{ path: "perf-baseline.json", name: "p95", value: 40, gated: 0 }]);
  expect(rows("journey")).toEqual([{ name: "adopt", counted: 1, runs: 1, passes: 0, score: null, tried: "2026-01-01" }]);
  const listed = Bun.spawnSync([process.execPath, join(BIN, "../../scripts/porcelain-gaps.ts"), "--list"]).stdout.toString();
  expect(listed).not.toMatch(/^(readiness|stats):/m);
});

test("a word readiness does not have is refused with the nearest names, by its old name too; hs health and hs stats health are hs readiness (NS-764)", () => {
  for (const argv of [["readiness", "hurtt"], ["health", "hurtt"], ["stats", "health", "hurtt"]]) {
    const r = repo.hs(...argv);
    expect({ code: r.code, out: r.out }).toEqual({ code: 2, out: "" });
    expect(r.err).toContain('does not take "hurtt" (did you mean hurt?)');
  }
  expect(repo.hs("health", "cold").err).toContain("cold: hs readiness newcomers");
  expect(repo.hs("readiness", "hurt", "nope").code).toBe(2);
  expect(repo.hs("readiness", "urgent", "--ids").out.split("\n").filter(Boolean).sort()).toEqual(["hurt", "later"]);
  const body = (s: string) => s.replace(/@ \S+/g, "@ X");
  expect(body(repo.hs("health").out)).toBe(body(repo.hs("readiness").out));
  expect(body(repo.hs("stats", "health").out)).toBe(body(repo.hs("readiness").out));
});

test("a failure recorded after verify passed is in the next hs readiness (NS-750)", () => {
  const r = repository({ ".haystack": HAYSTACK, "a.test.ts": SPEC.replace("toBe(1)", "toBe(2)"), "atlas.md": atlas(["- `sums` Sums\n  - pin: it adds → a.test.ts › `adds`"]), "r.md": table(["A-1 | adds | feature | closed | P2 | sums"]) });
  expect(r.hs("verify").out).toContain("✓ verify passed");
  expect(r.hs("readiness").out).toContain("1 of 1 capability is ready");
  r.hs("pins", "--run");
  expect(r.hs("readiness").out).toContain("0 of 1 capability is ready");
  expect(r.hs("readiness", "sums").out).toContain('✗ sums/it-adds · it adds · "adds" failed on its last run');
});

test("with no register, readiness says so and names hs init (NS-764)", () => {
  const r = repository({ "README.md": "# x\n" });
  expect(r.hs("readiness").out).toContain("no register to read yet (hs init finds or starts one)");
});

test("a measure a repository asks to have shown is beside readiness with its source's own time: kept while reused, stale once the source moves on, and nothing is run to show it (NS-795)", () => {
  const nightly = (at: string, share: number) => `${JSON.stringify({ made: { at }, gates: { play: share } })}\n`;
  const r = repository({
    ".haystack": `${HAYSTACK}\n[measure.play]\ndescription = "Responsive play"\ncommand = "echo ran >> runs.txt; bun -p 'require(\\"./health.json\\").gates.play'"\nshell = true\nunit = "%"\ninputs = ["health.json"]\nshow = true\nobserved = "health.json#made.at"\nstale_after = "7d"\n\n[measure.quiet]\ncommand = "echo 4"\n`,
    "health.json": nightly("2026-01-02T03:04:05Z", 15),
    "atlas.md": atlas(["- `sums` Sums"]),
    "r.md": table(["A-1 | adds | feature | open | P2 | sums"]),
  });
  const shown = () => r.json("readiness").measures as { name: string; state: string; value?: number; observed_at?: string; why?: string }[];
  const runs = () => (existsSync(join(r.root, "runs.txt")) ? readFileSync(join(r.root, "runs.txt"), "utf8").length / "ran\n".length : 0);

  // Never read: unknown, and the report reads nothing itself.
  expect(shown()).toEqual([{ name: "play", description: "Responsive play", unit: "%", source: "health.json", state: "unknown", why: "never read here: hs measure play reads it" } as never]);
  expect(runs()).toBe(0);
  const share = r.json("readiness").share;

  // One nightly read twice, the second from what was kept: the time is the source's both times. It is old, and says so.
  r.hs("measure", "play");
  r.hs("measure", "play");
  expect(runs()).toBe(1);
  expect(shown()[0]).toMatchObject({ value: 15, state: "stale", observed_at: "2026-01-02T03:04:05.000Z", why: expect.stringContaining("older than 7d") });

  // A new nightly arrives: the last reading is stale until it is read, and then is not.
  const now = new Date().toISOString();
  r.put("health.json", nightly(now, 22));
  expect(shown()[0]).toMatchObject({ value: 15, state: "stale", why: `health.json is now of ${now.slice(0, 16).replace("T", " ")} UTC: hs measure play reads it` });
  expect(runs()).toBe(1);
  r.hs("measure", "play");
  expect(shown()[0]).toMatchObject({ value: 22, state: "current", observed_at: now });
  expect(r.hs("readiness").out).toContain(`📏 measures     play 22% · of ${now.slice(0, 16).replace("T", " ")}`);
  expect(r.hs("readiness", "measures").out).toMatch(/play +22% · of .*\n +Responsive play · from health\.json/);
  expect(r.json("readiness").share).toBe(share);

  // A source that is gone, or has no such time: the number is not vouched for.
  r.put("health.json", "{}");
  expect(shown()[0]).toMatchObject({ value: 22, state: "unknown", why: "health.json has no time at made.at" });
  rmSync(join(r.root, "health.json"));
  expect(shown()[0]).toMatchObject({ value: 22, state: "unknown", why: "health.json is not here" });

  // A time hs cannot look for is lint's to say.
  r.put(".haystack", `${HAYSTACK}\n[measure.play]\ncommand = "echo 1"\nshow = true\nobserved = "health.json"\nstale_after = "a week"\n`);
  const lint = r.hs("lint").out;
  expect(lint).toContain('observed = "health.json" is not "FILE#KEY"');
  expect(lint).toContain('stale_after "a week" is not a length of time');
}, 30_000);

test("a retired capability is not counted, and is listed as retired; one with something still open is counted like any other (NS-796)", () => {
  const r = repository({
    ".haystack": HAYSTACK,
    "a.test.ts": SPEC,
    "atlas.md": atlas(["- `sums` Sums\n  - pin: it adds → a.test.ts › `adds`", "- `lobby` Lobby\n  - retired: with the app", "- `page` Page\n  - retired: with the app", "- `room` Room\n  - retired: with the app"]),
    "r.md": table(["A-1 | adds | feature | closed | P2 | sums", "A-2 | who is up | feature | closed | P2 | lobby", "A-3 | a page | feature | open | P2 | page", "A-4 | it leaks | defect | open | P1 | room"]),
  });
  const got = r.json("readiness");
  expect(Object.fromEntries(got.capabilities.map((c: { id: string; state: string }) => [c.id, c.state]))).toEqual({ sums: "ready", lobby: "retired", page: "unstarted", room: "urgent" });
  expect([got.ready, got.asked_for]).toEqual([1, 2]);
  expect(r.hs("readiness", "capabilities").out).toMatch(/\n {2}retired +1 +gone, and on the map only for its history; not counted: lobby\n/);
  expect(r.hs("readiness", "retired").out).toMatch(/lobby +Lobby · 1 of 1 asked for delivered before it went/);
  expect(r.hs("readiness", "lobby").out).toContain("nothing: it is retired");
});
