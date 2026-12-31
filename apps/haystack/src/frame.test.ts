// The frame (docs/design/2026-12-23-terminal-frame.md): what it draws, and that every word a report shows can be typed.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { COMMANDS } from "./commands/index.ts";
import { typedAs } from "./commands/registry.ts";
import { MOVES } from "./commands/moves.ts";
import { IDEAS, TOPICS } from "./commands/texts.ts";
import { GLOSS, unexplained } from "./gloss.ts";
import { clause, draw, dug, elapsed, listed, only, short, wrap, type Frame, wordFor, share } from "./frame.ts";

const BIN = join(import.meta.dir, "../../../bin/hs");
const f: Frame = {
  name: "REPO",
  about: "shop · main @ abc1234",
  aspects: [
    { name: "hotspots", value: ["src/price.ts ×12 (3 defects fixed)", "src/basket.ts ×9", "last 30d"] },
    { name: "boundaries", mark: "✓", value: "layers", lines: ["none new"] },
  ],
};
const command = { name: "repo", aspects: { hotspots: "", boundaries: "here", riskiest: "facts report code-risk", trunk: "here", tasks: "" } };

test("a frame is its name, what it is about, its aspects in one column, and the other words", () => {
  expect(draw(f, command).split("\n")).toEqual([
    "REPO  shop · main @ abc1234",
    "  hotspots   src/price.ts ×12 (3 defects fixed) · src/basket.ts ×9 · last 30d",
    "  boundaries ✓ layers",
    "             none new",
    // trunk and riskiest are parts with nothing to say here, so they are not offered; tasks is a report of its own.
    "  more       hs repo tasks   (or any word above)",
    // A noun of ours that the page uses is said in brackets, last (NS-864).
    "  (boundary: which parts of the code may import which)",
  ]);
  expect(draw({ ...f, mark: "✗" })).toStartWith("✗ REPO  ");
});

test("at a terminal nothing is cut and nothing starts off the screen: values wrap between parts", () => {
  const at = draw(f, command, { columns: 50 }).split("\n");
  for (const l of at) expect(Bun.stringWidth(l)).toBeLessThanOrEqual(50);
  expect(at.slice(1, 4)).toEqual(["  hotspots   src/price.ts ×12 (3 defects fixed)", "             src/basket.ts ×9 · last 30d", "  boundaries ✓ layers"]);
  expect(at.join(" ").replace(/\s+/g, "")).toContain("src/basket.ts×9");
  expect(wrap("one two three four five six seven", 24)).toEqual(["one two three four five", "six seven"]);
  expect(wrap(["a".repeat(40)], 24)).toEqual(["a".repeat(40)]); // one word is never broken
});

test("colour only adds: without it the text is the same, and a word to type is cyan where a plain one is dim", () => {
  const painted = draw(f, { name: "repo", aspects: { hotspots: "" } }, { colour: true });
  expect(Bun.stripANSI(painted)).toBe(draw(f, { name: "repo", aspects: { hotspots: "" } }));
  expect(painted).toContain("\x1b[36mhotspots\x1b[0m");
  expect(painted).toContain("\x1b[2mboundaries\x1b[0m");
});

test("one aspect alone has its parts a line each", () => {
  expect(draw(only(f, "hotspots")).split("\n")).toEqual(["REPO hotspots  shop · main @ abc1234", "  src/price.ts ×12 (3 defects fixed)", "  src/basket.ts ×9", "  last 30d"]);
  expect(draw(only(f, "trunk"))).toContain("nothing to say of trunk here");
});

test("a time is in the unit that fits it", () => {
  expect([0.084, 61.4, 1240, 129_400].map(elapsed)).toEqual(["84µs", "61ms", "1.24s", "2m9s"]);
});

test("a word another command answers becomes that command, with what was typed around it", () => {
  expect(dug(command, "riskiest", ["repo", "riskiest", "--limit", "3"])).toEqual(["facts", "report", "code-risk", "--limit", "3"]);
  expect(dug(command, "riskiest", ["--json", "repo", "riskiest"])).toEqual(["facts", "report", "code-risk", "--json"]);
  for (const own of ["hotspots", "boundaries", "nope", undefined]) expect(dug(command, own, ["repo", String(own)])).toBeUndefined();
});

test("every word a command declares leads to a command there is", () => {
  const declared = COMMANDS.all.flatMap((c) => Object.entries(c.aspects ?? {}).map(([word, by]) => ({ c, word, by })));
  expect(declared.length).toBeGreaterThan(40);
  for (const { c, word, by } of declared) {
    expect(word).toMatch(/^[a-z][a-z-]*$/);
    if (by && by !== "here" && !by.startsWith("help ")) expect({ word, found: !!COMMANDS.find(by.split(" ")[0]!) }).toEqual({ word, found: true });
    // A word that moved here already runs as the command it was; it must not also be sent elsewhere.
    if (MOVES.some((m) => m.host === c.name && m.word === word)) expect({ word, by }).toEqual({ word, by: "" });
  }
});

/** Reports that are not in the frame yet. Put one in it and take its name out; a new report starts in it. */
const NOT_YET: string[] = [];

test("the reports not in the frame are these, and only ever fewer", () => {
  const out = COMMANDS.all.filter((c) => c.mode === "show" && !c.hidden && !c.aspects).map((c) => c.name).sort();
  expect(out).toEqual(NOT_YET);
});

const root = mkdtempSync(join(tmpdir(), "hs-frame-"));
const hs = async (words: string[]) => {
  const p = Bun.spawn([process.execPath, BIN, ...words], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
};

beforeAll(() => {
  const write = (p: string, t: string) => (mkdirSync(join(root, p, ".."), { recursive: true }), writeFileSync(join(root, p), t));
  write(".haystack", '[register]\nsources = ["docs/register.md"]\n\n[support.hello]\ncommand = "echo hello"\npermissions = ["repository:read"]\n\n[boundary.parts]\nfiles = []\nmodules = { shop = ["src/**"], till = ["till/**"] }\nallow = { shop = ["till"] }\n\n[stream.shop]\nwhere = "capability = shop"\n\n[missions]\nregister = "docs/missions.md"\ndir = "docs/missions"\n');
  write("docs/register.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| A-1 | a dozen is a tenth off | defect | open | P1 | shop |\n| A-2 | a basket | requirement | closed | P2 | shop |\n");
  write("docs/missions.md", "| id | name | state | started | target |\n|---|---|---|---|---|\n| m1-alpha-r1 | calm-heron | active | 2026-12-01 | 2026-12-31 |\n");
  write("docs/missions/1/alpha/r1/brief.md", '---\ngoal: "A shop"\ntargets:\n  - "register: no open P0"\nepics: []\ninitiatives: []\nscope: "capability = shop"\n---\n\nProse.\n');
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  write("docs/sprints/S-1.md", `# Sprint S-1: ${day(-1)} → ${day(12)}\n\n## shop\n\n- [ ] **A-1** P1 defect: a dozen\n`);
  write("src/price.ts", "export const price = 1;\n");
  write("docs/notes.md", "# Notes\n\n- 2026-12-20T10:00:00Z (ana) Handoff (bold-otter, A-1): rewrote it by hand\n- 2026-12-20T11:00:00Z (ana) the till is slow\n");
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "A-2: a basket");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("every title is NAME, then the repository, then the rest (NS-844)", async () => {
  // The report of nothing is one line that says how to start; `next` in a pipe is its steps alone; a brief's subject is what was asked about.
  const APART = new Set(["next", "context", "lint", "ideas", "register", "show", "explain", "profile", "db"]); // db is plumbing: its lines are table names // show: one item, as hs register show prints it
  const place = basename(root);
  const wrong: string[] = [];
  await Promise.all(COMMANDS.all.filter((c) => c.mode === "show" && !APART.has(c.name)).map(async (c) => {
    for (const words of [typedAs(c), ...Object.entries(c.aspects ?? {}).filter(([, to]) => to === "here" || to === "").map(([w]) => typedAs(c, [w]))].map((l) => l.split(" "))) {
      const { out, code } = await hs(words);
      const [title = "", ...rest] = out.trimEnd().split("\n");
      if (code !== 0 || !rest.length) continue;
      if (!new RegExp(`^(?:[✓✗?] )?[A-Z]+(?: [\\w-]+)?  ${place}(?: · |$)`).test(title)) wrong.push(`hs ${words.join(" ")}: ${title.slice(0, 90)}`);
    }
  }));
  expect(wrong).toEqual([]);
}, 60_000);

test("a report's front page explains each noun of ours that it uses, and every noun hs help teaches has a meaning short enough for it (NS-864)", async () => {
  // Said to be plain English here, each with its own page all the same.
  const PLAIN = new Set(["register", "measure", "task", "defect", "defects", "feature", "features", "debt", "claim", "proof", "evidence", "item", "batch", "states", "cold", "stays"]);
  const taught = [...[...IDEAS.matchAll(/^ {2}([a-z]+) {2,}\S/gm)].map((m) => m[1]!), ...Object.keys(TOPICS)];
  expect(taught.filter((w) => !PLAIN.has(w) && !GLOSS[w])).toEqual([]);
  // hs help ideas is the page of these words, and a command's own page (hs help) is not a report. hs db and hs list name tables, which hs facts explains.
  const wrong: string[] = [];
  const at = await Promise.all(COMMANDS.all.filter((c) => c.mode === "show" && c.name !== "ideas" && c.name !== "show" && c.name !== "db" && c.name !== "list").map(async (c) => ({ name: c.name, ...(await hs(typedAs(c).split(" "))) })));
  for (const r of at) if (r.code === 0) wrong.push(...unexplained(r.out).map((w) => `hs ${r.name} uses "${w}" and does not say what it is`));
  expect(at.filter((r) => r.code === 0).length).toBeGreaterThan(15);
  expect(wrong).toEqual([]);
}, 60_000);

test("a noun is explained once, where the page has not; not in a command, a title or a name, nor in one part asked for alone (NS-864)", () => {
  const f = { name: "X", about: "p", aspects: [{ name: "held", value: "2 items" }, { name: "next", value: ["A-1 the pin is lost", "hs pins", "on lane/pin", "a gate (what must pass)"] }] };
  const x = { name: "x" };
  expect(draw(f, x).split("\n").at(-1)).toBe("  (held: set aside on purpose, with a reason)");
  expect(draw(f)).not.toContain("set aside");
  expect(draw({ ...f, aspects: f.aspects.map((a) => ({ ...a, theirs: true })) }, x)).not.toContain("set aside"); // a stream the repository calls so
  expect(draw({ name: "X", about: "p", lede: ["each lane is quick"], quoted: true, aspects: [] }, x)).not.toContain("a folder and a branch"); // a sprint's goal
  expect(draw({ ...f, after: ["held: A-1 (held on purpose; not counted)"] }, x)).not.toContain("set aside");
  expect(draw({ ...f, aspects: [{ name: "open", value: "2 items" }] }, { name: "x" })).not.toContain("(");
});

test("a bar is full only when all is done, and empty only when nothing is", () => {
  expect([share(586, 599), share(1, 599), share(0, 3, "closed"), share(3, 3), share(0, 0)]).toEqual(["█████████░ 586 of 599 done", "█░░░░░░░░░ 1 of 599 done", "░░░░░░░░░░ 0 of 3 closed", "██████████ 3 of 3 done", "░░░░░░░░░░ 0 of 0 done"]);
});

test("every aspect a report shows can be typed after it", async () => {
  const framed = ["stats", "next", "repo", "sprint", "mission", "upkeep", "landing", "readiness", "capabilities", "context", "domains", "explain", "plan", "state", "support", "tutor", "atlas", "punchlist", "tidy", "kanban", "decisions", "epics", "streams", "baselines", "initiatives"];
  const typed = await Promise.all(
    framed.map(async (name) => {
      const r = await hs([name]);
      expect({ name, code: r.code, err: r.err }).toMatchObject({ name, code: 0 });
      // A piped next is its steps alone (NS-491).
      if (name !== "next") expect(r.out).toMatch(new RegExp(`^${name.toUpperCase()}(?: S-1)? {2}\\S`));
      const aspects = [...r.out.split("\n\n")[0]!.matchAll(/^ {2}(?:\p{Emoji_Presentation} )?([a-z][a-z-]*) +\S/gmu)].map((m) => m[1]!);
      return aspects.filter((w) => w !== "more").map((w) => [name, w]);
    }),
  );
  const all = typed.flat();
  expect(all.length).toBeGreaterThan(20);
  const wrong: string[] = [];
  const queue = [...all];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let words = queue.shift(); words; words = queue.shift()) {
      const r = await hs(words);
      if (r.code === 2 || !r.out.trim()) wrong.push(`hs ${words.join(" ")}: exit ${r.code} ${r.err.slice(0, 120)}`);
    }
  }));
  expect(wrong).toEqual([]);
}, 60_000);

test("a list shows its first few, how many more, and what prints them all; a title is cut at a word (NS-766)", () => {
  const ten = Array.from({ length: 10 }, (_, i) => `K-${i}`);
  expect(listed(ten, (x) => x, "punchlist --all", { most: 3 })).toEqual(["K-0", "K-1", "K-2", "… 7 more: hs punchlist --all"]);
  expect(listed(ten, (x) => x, "punchlist --all", { most: 9 })).toHaveLength(10); // "1 more" is no shorter than the one
  expect(listed(ten, (x) => x, "punchlist --all", { whole: true, most: 3 })).toHaveLength(10);
  expect(clause("a dozen of one fruit is a tenth off, and more", 38)).toBe("a dozen of one fruit is a tenth off…");
  expect(clause("short")).toBe("short");
  expect(clause("NS-7 closed hs proofs calls a spec proved after a change to code that it starts", 40)).toBe("NS-7 closed…");
  expect(clause("NS-7 hs proofs calls a spec proved after a change to code that it starts", 40)).toBe("NS-7 hs proofs calls a spec proved…");
  expect(Bun.stringWidth(short("47% ready", false, "🐞 0", "x".repeat(200)))).toBeLessThanOrEqual(80);
});

test("a report's one number is drawn large at a terminal, with its word, what it is of, and the last readings; a pipe gets the title (NS-766)", () => {
  const f = { name: "READINESS", about: "47% ready", aspects: [{ name: "debt", value: "none" }], dial: { score: 47, says: "11 of 23 capabilities ready", about: "p · wed, dec 23", trend: [...Array(14)].map((_, n) => n) } };
  expect(draw(f, undefined, { columns: 80 }).split("\n")).toEqual([
    "",
    "   █ █ ▀▀█    STRAINED  11 of 23 capabilities ready",
    "   ▀▀█   █    p · wed, dec 23",
    "     ▀   ▀    ▁▂▂▃▄▄▅▅▆▇▇█ last 12",
    "",
    "  debt     none",
  ]);
  expect(draw(f)).toStartWith("READINESS  47% ready\n");
  // One reading is no trend.
  expect(draw({ ...f, dial: { ...f.dial, trend: [47] } }, undefined, { columns: 80 })).not.toContain("last");
  expect([100, 85, 84, 70, 55, 54, 40, 39, 0].map(wordFor)).toEqual(["thriving", "thriving", "healthy", "healthy", "fair", "strained", "strained", "ailing", "ailing"]);
});
