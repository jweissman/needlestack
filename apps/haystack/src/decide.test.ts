// NS-492: hs decide lists what needs a person's ruling, from four sources, and records a ruling only with --apply.
import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
const write = (p: string, t: string) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), t);
};
const read = (p: string) => readFileSync(join(root, p), "utf8");
const hs = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
type Q = { id: string; kind: string; question: string; where: string; age_days: number | null; holds: string[] };
const qs = () => (JSON.parse(hs("decide", "--json").out) as { schema: number; questions: Q[] }).questions;

const REGISTER = [
  "| id | what | kind | state | pri | owner | needs |",
  "|---|---|---|---|---|---|---|",
  "| A-1 | pick a name | direction | open (2026-12-01) | P2 | | |",
  "| A-2 | sign off the vendor | feature | open | P2 | human | |",
  "| A-3 | held direction | direction | held | P2 | | |",
  "| A-4 | held human | feature | held | P2 | human | |",
  "| A-5 | build after A-1 | feature | open | P2 | | A-1 |",
  "| A-6 | plain work | feature | open | P2 | agent | |",
  "",
].join("\n");

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-decide-")));
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n`);
  write("docs/register.md", REGISTER);
  write("docs/design/2026-12-05-shape.md", "# The shape (2026-12-05)\n\nStatus: proposed. Owner's prompt.\n\n## Open\n\n- Should it be round? The proposal says yes,\n  because circles.\n- Is it blue?\n\n## Order\n\n- not a question\n");
  write("docs/design/2026-12-06-done.md", "# Done\n\nStatus: accepted, 2026-12-06.\n");
  write("docs/decisions/2026-12-07-rule.md", "# A rule\n\n## Open questions\n\n- Who keeps it? — ruled 2026-12-08: the owner\n- How long?\n");
  write("docs/notes.md", "# Notes\n\n- 2026-12-01 joe: raw one\n- 2026-12-02 joe: raw two\n- 2026-12-03 joe: done → A-1\n");
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
});

test("every source shows up; held and ruled ones do not", () => {
  const q = qs();
  const where = q.map((x) => x.where);
  expect(where).toEqual(["A-1", "A-2", "docs/design/2026-12-05-shape.md", "hs notes"]);
  // An open point of a document is there to be asked for: nobody waits for it until an open item names the document (NS-757).
  const all = (JSON.parse(hs("decide", "--all", "--json").out) as { questions: Q[] }).questions;
  expect(all.slice(4).map((x) => x.where)).toEqual(["docs/design/2026-12-05-shape.md:7", "docs/design/2026-12-05-shape.md:9", "docs/decisions/2026-12-07-rule.md:6"]);
  expect(q.map((x) => x.id)).toEqual(["D1", "D2", "D3", "D4"]);
  expect(q[0]).toMatchObject({ kind: "item", holds: ["A-5"] });
  expect(q[2]).toMatchObject({ kind: "design", question: "accept The shape?" });
  expect(all[4]!.question).toBe("Should it be round?");
  expect(q[3]).toMatchObject({ kind: "notes", question: "2 notes to triage: hs notes" });
  expect(typeof q[0]!.age_days).toBe("number");
  expect(hs("decide").out).toContain("D1   pick a name");
});

test("a ruling on a proposed design doc rewrites only its status line, and only with --apply", () => {
  const before = read("docs/design/2026-12-05-shape.md");
  const dry = hs("decide", "docs/design/2026-12-05-shape.md", "--ruling", "yes, as written");
  expect(dry.code).toBe(0);
  expect(dry.out).toContain("dry run");
  expect(read("docs/design/2026-12-05-shape.md")).toBe(before);
  expect(hs("decide", "D3", "--ruling", "yes, as written", "--apply").code).toBe(0);
  const after = read("docs/design/2026-12-05-shape.md").split("\n");
  expect(after[2]).toMatch(/^Status: accepted \(ruling, \d{4}-\d{2}-\d{2}\): yes, as written\. Owner's prompt\.$/);
  expect(after.filter((_, i) => i !== 2)).toEqual(before.split("\n").filter((_, i) => i !== 2));
  expect(qs().some((x) => x.kind === "design")).toBe(false);
});

test("a ruling on an Open bullet appends to it (its continuation line, too)", () => {
  expect(hs("decide", "docs/design/2026-12-05-shape.md:7", "--ruling", "round", "--apply").code).toBe(0);
  const text = read("docs/design/2026-12-05-shape.md");
  expect(text).toMatch(/because circles\. — ruled \d{4}-\d{2}-\d{2}: round\n/);
  expect(qs().map((x) => x.where)).not.toContain("docs/design/2026-12-05-shape.md:7");
});

test("a ruling on a direction item closes it with the ruling; on another item it is appended", () => {
  expect(hs("decide", "A-1", "--ruling", "call it needle").out).toContain("dry run");
  expect(read("docs/register.md")).toBe(REGISTER);
  expect(hs("decide", "A-1", "--ruling", "call it needle", "--apply").code).toBe(0);
  expect(read("docs/register.md")).toMatch(/\| A-1 \|[^\n]*closed[^\n]*call it needle/);
  expect(hs("decide", "A-2", "--ruling", "approved", "--apply").code).toBe(0);
  expect(read("docs/register.md")).toMatch(/\| A-2 \| sign off the vendor — ruled \d{4}-\d{2}-\d{2}: approved \|/);
  expect(hs("decide", "nope", "--ruling", "x").code).not.toBe(0);
});

test("a direction with no owner that holds nothing up is counted apart, listed on request, and can still be ruled on (NS-731)", () => {
  write("docs/register.md", `${REGISTER}| A-7 | a cloud of its own | direction | open | P2 | | |\n| A-8 | a second cloud | direction | open | P2 | human | |\n`);
  expect(qs().map((x) => x.where)).not.toContain("A-7");
  expect(qs().map((x) => x.where)).toContain("A-8");
  expect(hs("decide").out).toContain("and 4 more that nobody waits for: hs decide --all");
  expect(hs("decide", "--all").out).toContain("a cloud of its own");
  expect(hs("decide", "--grep", "cloud of").out).toContain("A-7");
  expect(hs("next").out).toContain("5 questions need a ruling");
  expect(hs("decide", "A-7", "--ruling", "no", "--apply").code).toBe(0);
  expect(read("docs/register.md")).toMatch(/A-7 \| a cloud of its own.*closed/);
});

test("the documents a brief can name are the design notes and decisions, else every Markdown file but the register, or what [facts] docs says (NS-730)", async () => {
  const { documents } = await import("./decide.ts");
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  const paths = async (config: object) => (await documents(root, { register: { sources: ["docs/register.md"] }, ...config } as never)).map((d) => d.path);
  write("guide/BIBLE.md", "# The bible\n");
  git("add", "-A");
  expect(await paths({})).toEqual(["docs/design/2026-12-05-shape.md", "docs/design/2026-12-06-done.md", "docs/decisions/2026-12-07-rule.md"]);
  expect(await paths({ facts: { docs: ["guide/**"] } })).toEqual(["guide/BIBLE.md"]);
  git("rm", "-rqf", "docs/design", "docs/decisions");
  expect(await paths({})).toEqual(["docs/notes.md", "guide/BIBLE.md"]);
});
