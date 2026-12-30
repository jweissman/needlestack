// NS-757: a question has one answer, whichever command is asked. Each command here is run on the same repository, whole and with a register
// file missing, and must name the same things, count the same number, and say when what it read was not all there is.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HS = join(import.meta.dir, "../../../bin/hs");
const head = "| id | what | kind | state | pri | owner | needs |\n|---|---|---|---|---|---|---|\n";

function made(partial: boolean): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-one-answer-")));
  const write = (p: string, t: string) => (mkdirSync(dirname(join(root, p)), { recursive: true }), writeFileSync(join(root, p), t));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  write(".haystack", '[register]\nsources = ["docs/register.md", "docs/more.md"]\n');
  write("docs/register.md", `${head}| A-1 | which name | direction | open | P2 | | |\n| A-2 | sign the contract | feature | open | P1 | human | |\n| A-3 | nobody waits for this | direction | open | P3 | | |\n| A-4 | on hold, urgent | feature | held | P1 | human | |\n| A-5 | build it | feature | open | P2 | agent | A-1 |\n| A-6 | small and nobody's | defect | open | P3 | — | |\n`);
  write("docs/more.md", `${head}| B-1 | choose a licence | feature | open | P2 | human | |\n`);
  write("docs/design/2026-12-05-shape.md", "# The shape\n\nStatus: proposed.\n\n## Open\n\n- Is it round?\n");
  write("docs/design/2026-12-06-old.md", "# Old\n\nStatus: accepted.\n\n## Open\n\n- Is it blue?\n");
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "start");
  if (partial) rmSync(join(root, "docs/more.md"));
  return root;
}
const hs = (root: string, ...a: string[]) => {
  const p = Bun.spawnSync([HS, ...a], { cwd: root, env: { ...process.env, HAYSTACK_OFFLINE: "1", NO_COLOR: "1" } });
  return { json: () => JSON.parse(p.stdout.toString()), out: p.stdout.toString(), all: p.stdout.toString() + p.stderr.toString() };
};

describe("one answer", () => {
  const roots: { partial: boolean; root: string }[] = [];
  beforeAll(() => void roots.push({ partial: false, root: made(false) }, { partial: true, root: made(true) }));

  test("what needs a ruling: decide, next, news, attention, stats and the table of questions name the same", () => {
    for (const { partial, root } of roots) {
      const wanted = ["A-1", "A-2", ...(partial ? [] : ["B-1"]), "docs/design/2026-12-05-shape.md"];
      const decide = hs(root, "decide", "--json").json();
      expect(decide.questions.map((q: { where: string }) => q.where)).toEqual(wanted);
      expect(decide.idle).toBe(3); // A-3, and an open point of each document
      expect(hs(root, "news", "--json").json().decision).toMatchObject({ count: wanted.length, ids: wanted });
      expect(hs(root, "stats", "--json").json().decisions).toMatchObject({ waiting: wanted.length, ids: wanted });
      expect(hs(root, "facts", "question", "--json").json().rows.map((r: { place: string }) => r.place)).toEqual(wanted);
      const next = hs(root, "next", "--json").json().options.find((o: { intent: string }) => o.intent === "decide");
      expect(next.why).toStartWith(`${wanted.length} questions need a ruling`);
      const needs = hs(root, "attention", "--json").json().needs.map((n: { says: string }) => n.says).filter((s: string) => s.startsWith("Decide "));
      expect(needs.map((s: string) => s.slice(7).split(": ")[0]).sort()).toEqual([...wanted].sort());
      // Urgent work on hold waits for its event and not for a ruling: said, and not counted.
      expect(hs(root, "news").out).toMatch(/held +1 urgent, set aside on purpose; first A-4/);
    }
  });

  test("what nobody has: stats, attention and tidy count the same", () => {
    for (const { root } of roots) {
      const wanted = ["A-1", "A-3", "A-6"];
      expect(hs(root, "tidy", "--json").json().ownerless).toEqual(wanted);
      expect(hs(root, "attention", "--json").json().owners.unassigned).toBe(wanted.length);
      expect(hs(root, "stats", "--json").json().register.unowned).toBe(wanted.length);
    }
  });

  test("a register that is not all there is said beside the answer", () => {
    for (const { partial, root } of roots) {
      const asked = ["decide", "next", "news", "attention", "stats", "stats register", "tidy", "register", "defects", "defects list", "features", "punchlist", "punchlist --ids", "kanban", "burnzone", "readiness", "readiness --short", "atlas", "sprint"];
      // By the command, or for it where it does not (NS-950), and not by both; in its JSON among the gaps.
      for (const words of asked) {
        const said = hs(root, ...words.split(" ")).all.split("\n").filter((l) => /docs\/more\.md/.test(l) && /missing|unread/.test(l));
        expect([words, said.length > 0]).toEqual([words, partial]);
        if (said.some((l) => l.startsWith("hs: the register is not all here, so"))) expect([words, said.length]).toEqual([words, 1]);
      }
      for (const words of ["punchlist", "kanban", "burnzone", "readiness", "defects"]) expect([words, hs(root, words, "--json").json().hs.gaps?.length ?? 0]).toEqual([words, partial ? 1 : 0]);
    }
  }, 60_000);
});
