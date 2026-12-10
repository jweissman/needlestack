// NS-447 / NS-448 acceptance tests from a second hand: written from docs/design/2026-12-10-sprint-retro-and-funnel.md
// sections 1 and 2 and the user docs, driving the real hs CLI against throwaway git repos.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { HS, run } from "./harness";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

const DAY = 86400000;
const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const YESTERDAY = iso(-1);

const QUESTIONS = [
  "What went well?",
  "What went badly?",
  "Are we building it right? (What did our gates miss that someone else found?)",
  "Are we building the right thing? (Who used what we shipped, and what told us?)",
  "What do we change? (One action per line. Each becomes an item or a decision.)",
];

const CONFIG = (extra = "") => `[repository]
profile = "bun-library"

[register]
sources = ["docs/register.md"]
states = ["open", "active", "held", "closed"]

[stream.core]
about = "core work"
where = "kind = defect"

[sprint]
dir = "docs/sprints"
days = 14
${extra}
`;

const REGISTER = (rows: [string, string, string][]) =>
  `# Register\n\n| id | what | kind | state | pri | capability | owner |\n| --- | --- | --- | --- | --- | --- | --- |\n${rows
    .map(([id, what, state]) => `| ${id} | ${what} | defect | ${state} | P2 | x | agent |`)
    .join("\n")}\n`;

const SPRINT = (planned: string[], added: string[] = []) =>
  `# Sprint S-1: ${YESTERDAY} → ${iso(13)}\n\n## core — core work\n\n${planned.map((id) => `- [ ] **${id}** P2 defect: item ${id}`).join("\n")}\n\n## Added\n\n_Unplanned work, each with the date and why._\n\n${added
    .map((id) => `- [ ] **${id}** P2 defect: item ${id} — added ${YESTERDAY}: customer asked`)
    .join("\n")}\n`;

interface Repo {
  root: string;
  hs(...args: string[]): ReturnType<typeof run>;
  git(...args: string[]): string;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  commit(msg: string): void;
  close(id: string, reason?: string): Promise<void>;
  tree(): string;
}

async function repo(opts: { config?: string; sprint?: string; rows?: [string, string, string][]; sprintId?: boolean } = {}): Promise<Repo> {
  const root = mkdtempSync(join(tmpdir(), "retro-acc-"));
  roots.push(root);
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.email=acc@example.invalid", "-c", "user.name=acc", ...args], { cwd: root });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString();
  };
  const write = async (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    await Bun.write(join(root, path), text);
  };
  git("init", "-q", "-b", "main");
  await write(".haystack", opts.config ?? CONFIG());
  await write("docs/register.md", REGISTER(opts.rows ?? []));
  if (opts.sprint !== undefined) await write("docs/sprints/S-1.md", opts.sprint);
  git("add", "-A");
  git("commit", "-qm", "base");
  const env = { HAYSTACK_RUNNER: "local:acc", HAYSTACK_TELEMETRY: undefined, HAYSTACK_SESSION: undefined, NEEDLE_JOB: undefined, POSTBOX_HOME: join(root, ".postbox-none") };
  const r: Repo = {
    root,
    hs: (...args) => run([process.execPath, HS, "--root", root, ...args], root, env),
    git: (...args) => git(...args),
    read: (path) => Bun.file(join(root, path)).text(),
    write,
    commit: (msg) => {
      git("add", "-A");
      git("commit", "-qm", msg);
    },
    close: async (id, reason) => {
      const res = await r.hs("register", "set", id, "--state", "closed", ...(reason ? ["--reason", reason] : []), "--apply");
      if (res.code !== 0) throw new Error(`close ${id}: ${res.stdout}${res.stderr}`);
    },
    tree: () => git("status", "--porcelain").trim(),
  };
  return r;
}

/** The scenario of the journey: every kind of closure the retro must tell apart. */
async function scenario(extraConfig = ""): Promise<Repo> {
  const r = await repo({
    config: CONFIG(extraConfig),
    rows: [
      ["T-1", "planned item one", "open"],
      ["T-2", "planned item two", "open"],
      ["T-3", "planned item left open", "open"],
      ["T-4", "unplanned urgent fix #hotfix", "open"],
      ["T-5", "added mid sprint item", "open"],
      ["T-6", "unplanned untagged item", "open"],
      ["T-7", "a duplicate of T-1", "open"],
    ],
    sprint: SPRINT(["T-1", "T-2", "T-3"], ["T-5"]),
  });
  await r.close("T-1");
  await r.close("T-2");
  await r.close("T-4");
  await r.close("T-5");
  await r.close("T-6");
  await r.close("T-7", "duplicate of T-1");
  await r.write("docs/notes.md", "# Notes\n\n- 2026-12-10T10:00:00Z acc: an untriaged friction note\n");
  await r.write("docs/decisions/2026-12-10-acceptance-decision.md", "# A decision written in the window\n");
  r.commit("work in the window");
  return r;
}

const answersFile = (answers: (string | null)[], questions = QUESTIONS) =>
  `# Retro answers\n\n${questions.map((q, i) => (answers[i] === null ? "" : `## ${q}\n\n${answers[i]}\n`)).join("\n")}`;

const FULL = ["Landings were calm.", "The gate missed an export.", "An outsider found the export.", "Nobody used it yet.", "- Add an export pin\n- Write the missing decision"];

const lineOf = (text: string, needle: string) => text.split("\n").filter((l) => l.includes(needle));

describe("hs sprint retro: the report", () => {
  test("names planned, unplanned (with how each came in), intake and decisions, and writes nothing", async () => {
    const r = await scenario();
    const sprintBefore = await r.read("docs/sprints/S-1.md");
    const registerBefore = await r.read("docs/register.md");
    const out = await r.hs("sprint", "retro");
    expect(out.code).toBe(0);
    const text = out.stdout;
    expect(text).toContain("S-1");
    // plan: T-1, T-2 done, T-3 not done
    const plan = lineOf(text, "plan")[0] ?? "";
    expect(plan).toMatch(/2 of 3/);
    expect(plan).toContain("T-1");
    expect(plan).toContain("T-2");
    expect(plan).toContain("T-3");
    // unplanned
    const unplanned = lineOf(text, "unplanned")[0] ?? "";
    expect(unplanned).toContain("T-4");
    expect(unplanned).toContain("#hotfix");
    expect(unplanned).toContain("T-5");
    expect(unplanned).toContain("customer asked");
    expect(unplanned).toContain("T-6");
    // the duplicate is grooming, not delivered unplanned work; planned items are not unplanned
    expect(unplanned).not.toContain("T-7");
    expect(unplanned).not.toContain("T-1");
    expect(unplanned).not.toContain("T-2");
    // intake: the untriaged note; decisions: the new record
    expect(text).toMatch(/1 untriaged/);
    expect(text).toContain("2026-12-10-acceptance-decision");
    // nothing is written by a dry run
    expect(r.tree()).toBe("");
    expect(await r.read("docs/sprints/S-1.md")).toBe(sprintBefore);
    expect(await r.read("docs/register.md")).toBe(registerBefore);
  });

  test("an untagged, unplanned closure shows as 'none' or an equivalent word, not as a tag", async () => {
    const r = await scenario();
    const json = (await r.hs("sprint", "retro", "--json")).json();
    const t6 = JSON.stringify(json.report.unplanned.find((u: any) => u.id === "T-6"));
    expect(t6).toBeTruthy();
    expect(t6).not.toContain("#hotfix");
    expect(t6).not.toContain("customer asked");
  });

  test("--json is one parseable document with the report, the questions and no invented answers", async () => {
    const r = await scenario();
    const out = await r.hs("sprint", "retro", "--json");
    expect(out.code).toBe(0);
    const doc = out.json();
    expect(doc.report).toBeTruthy();
    expect(doc.report.plan.done.sort()).toEqual(["T-1", "T-2"]);
    expect(doc.report.plan.carried).toEqual(["T-3"]);
    const ids = doc.report.unplanned.map((u: any) => u.id).sort();
    expect(ids).toEqual(["T-4", "T-5", "T-6"]);
    expect(doc.questions.map((q: any) => q.question)).toEqual(QUESTIONS);
    for (const q of doc.questions) expect(q.answer).toBe("(no answer)");
    expect(ids).not.toContain("T-7");
    expect(r.tree()).toBe("");
  });

  test("a sprint with nothing closed still reports, with nothing delivered and nothing invented", async () => {
    const r = await repo({ rows: [["T-1", "planned", "open"], ["T-2", "planned too", "open"]], sprint: SPRINT(["T-1", "T-2"]) });
    const out = await r.hs("sprint", "retro");
    expect(out.code).toBe(0);
    expect(lineOf(out.stdout, "plan")[0]).toMatch(/0 of 2/);
    const doc = (await r.hs("sprint", "retro", "--json")).json();
    expect(doc.report.plan.done).toEqual([]);
    expect(doc.report.unplanned).toEqual([]);
    expect(r.tree()).toBe("");
  });

  test("an explicit sprint id that does not exist is a clear error, and writes nothing", async () => {
    const r = await scenario();
    const out = await r.hs("sprint", "retro", "S-99");
    expect(out.code).not.toBe(0);
    expect(out.stdout + out.stderr).toContain("S-99");
    expect(out.stdout + out.stderr).toMatch(/no sprint|not found|unknown|no such|does not exist/i);
    const apply = await r.hs("sprint", "retro", "S-99", "--apply");
    expect(apply.code).not.toBe(0);
    expect(r.tree()).toBe("");
  });

  test("with no sprint at all, the retro says so and fails", async () => {
    const r = await repo({ rows: [["T-1", "x", "open"]] });
    const out = await r.hs("sprint", "retro");
    expect(out.code).not.toBe(0);
    expect(out.stdout + out.stderr).toMatch(/sprint/i);
  });
});

describe("hs sprint retro --answers --apply", () => {
  test("records ## Retro with the report and the answers, and files each action of the last answer as a #retro item", async () => {
    const r = await scenario();
    await r.write("answers.md", answersFile(FULL));
    r.git("config", "user.name", "Retro Runner");
    const out = await r.hs("sprint", "retro", "--answers", "answers.md", "--apply");
    expect(out.code).toBe(0);
    const sprint = await r.read("docs/sprints/S-1.md");
    expect(sprint).toContain("## Retro");
    for (const q of QUESTIONS) expect(sprint).toContain(q);
    for (const a of ["Landings were calm.", "The gate missed an export.", "An outsider found the export.", "Nobody used it yet."]) expect(sprint).toContain(a);
    expect(sprint).toContain("Add an export pin");
    expect(sprint).toContain("Write the missing decision");
    // the report is in the record
    expect(sprint.slice(sprint.indexOf("## Retro"))).toContain("T-4");
    expect(sprint.slice(sprint.indexOf("## Retro"))).toContain("#hotfix");
    // whoever ran it is recorded
    expect(sprint).toContain("Retro Runner");
    // nothing was marked "(no answer)"
    expect(sprint.slice(sprint.indexOf("## Retro"))).not.toContain("(no answer)");
    // two register items tagged #retro
    const register = await r.read("docs/register.md");
    const retroRows = register.split("\n").filter((l) => l.startsWith("|") && l.includes("#retro"));
    expect(retroRows.length).toBe(2);
    expect(retroRows.some((l) => l.includes("Add an export pin"))).toBe(true);
    expect(retroRows.some((l) => l.includes("Write the missing decision"))).toBe(true);
    const listed = await r.hs("register", "--json");
    expect(listed.stdout).toContain("#retro");
  });

  test("a second --apply does not duplicate the retro or its actions (a sprint file takes one retro)", async () => {
    const r = await scenario();
    await r.write("answers.md", answersFile(FULL));
    expect((await r.hs("sprint", "retro", "--answers", "answers.md", "--apply")).code).toBe(0);
    const sprint1 = await r.read("docs/sprints/S-1.md");
    const register1 = await r.read("docs/register.md");
    const again = await r.hs("sprint", "retro", "--answers", "answers.md", "--apply");
    expect(await r.read("docs/sprints/S-1.md")).toBe(sprint1);
    expect(await r.read("docs/register.md")).toBe(register1);
    expect(sprint1.match(/^## Retro/gm)?.length).toBe(1);
    // refused is the documented behaviour; at the least it must not claim success while writing nothing new
    expect(again.code).not.toBe(0);
  });

  test("without --apply, answers are read but nothing is written", async () => {
    const r = await scenario();
    await r.write("answers.md", answersFile(FULL));
    r.commit("answers");
    const before = await r.read("docs/register.md");
    const out = await r.hs("sprint", "retro", "--answers", "answers.md");
    expect(out.code).toBe(0);
    expect(r.tree()).toBe("");
    expect(await r.read("docs/register.md")).toBe(before);
    expect(await r.read("docs/sprints/S-1.md")).not.toContain("## Retro");
  });

  test("a missing question is recorded as (no answer); no text is invented", async () => {
    const r = await scenario();
    await r.write("answers.md", answersFile(["Went fine.", null, "Something.", null, "- one action"]));
    const out = await r.hs("sprint", "retro", "--answers", "answers.md", "--apply");
    expect(out.code).toBe(0);
    const retro = (await r.read("docs/sprints/S-1.md")).split("## Retro")[1] ?? "";
    expect(retro).toContain(QUESTIONS[1]!);
    const afterQ2 = retro.slice(retro.indexOf(QUESTIONS[1]!));
    expect(afterQ2.slice(0, afterQ2.indexOf(QUESTIONS[2]!))).toContain("(no answer)");
    const afterQ4 = retro.slice(retro.indexOf(QUESTIONS[3]!));
    expect(afterQ4.slice(0, afterQ4.indexOf(QUESTIONS[4]!))).toContain("(no answer)");
    expect(retro.match(/\(no answer\)/g)?.length).toBe(2);
  });

  test("an empty last answer files no actions", async () => {
    const r = await scenario();
    await r.write("answers.md", answersFile(["a", "b", "c", "d", null]));
    const before = await r.read("docs/register.md");
    const out = await r.hs("sprint", "retro", "--answers", "answers.md", "--apply");
    expect(out.code).toBe(0);
    expect(await r.read("docs/register.md")).toBe(before);
  });

  test("a heading that is not a question is refused loudly and nothing is written", async () => {
    const r = await scenario();
    await r.write("answers.md", answersFile(FULL) + "\n## What is the weather like?\n\nSunny.\n");
    r.commit("answers");
    const out = await r.hs("sprint", "retro", "--answers", "answers.md", "--apply");
    expect(out.code).not.toBe(0);
    expect(out.stdout + out.stderr).toContain("What is the weather like?");
    expect(r.tree()).toBe("");
    expect(await r.read("docs/sprints/S-1.md")).not.toContain("## Retro");
  });

  test("a missing answers file is an error and writes nothing", async () => {
    const r = await scenario();
    const out = await r.hs("sprint", "retro", "--answers", "nope.md", "--apply");
    expect(out.code).not.toBe(0);
    expect(r.tree()).toBe("");
  });
});

describe("custom questions", () => {
  const CUSTOM = ["Did we ship?", "Who is surprised?"];
  const cfg = `\n[sprint.retro]\nquestions = ["Did we ship?", "Who is surprised?"]\n`;

  test("the configured questions replace the defaults", async () => {
    const r = await scenario(cfg);
    const doc = (await r.hs("sprint", "retro", "--json")).json();
    expect(doc.questions.map((q: any) => q.question)).toEqual(CUSTOM);
  });

  test("--apply records exactly those, and a default question heading is refused", async () => {
    const r = await scenario(cfg);
    await r.write("bad.md", answersFile(["yes", "nobody"], CUSTOM) + `\n## ${QUESTIONS[0]}\n\nextra\n`);
    const bad = await r.hs("sprint", "retro", "--answers", "bad.md", "--apply");
    expect(bad.code).not.toBe(0);
    await r.write("good.md", answersFile(["yes", "nobody"], CUSTOM));
    const out = await r.hs("sprint", "retro", "--answers", "good.md", "--apply");
    expect(out.code).toBe(0);
    const sprint = await r.read("docs/sprints/S-1.md");
    expect(sprint).toContain("## Retro");
    expect(sprint).toContain("Did we ship?");
    expect(sprint).toContain("Who is surprised?");
    expect(sprint).not.toContain("What went badly?");
  });
});

describe("hs sprint cycle requires the retro", () => {
  const cycle = (r: Repo, ...extra: string[]) => r.hs("sprint", "cycle", "--apply", ...extra);

  test("before a retro: refused, nonzero, points at hs sprint retro --apply, files unchanged", async () => {
    const r = await scenario();
    const head = r.git("rev-parse", "HEAD");
    const out = await cycle(r);
    expect(out.code).not.toBe(0);
    expect(out.stdout + out.stderr).toContain("hs sprint retro --apply");
    expect(r.tree()).toBe("");
    expect(r.git("rev-parse", "HEAD")).toBe(head);
    expect(r.git("tag").trim()).toBe("");
    expect(await Bun.file(join(r.root, "docs/sprints/S-2.md")).exists()).toBe(false);
  });

  test("a retro missing one question's section still refuses", async () => {
    const r = await scenario();
    // a hand-written, partial ## Retro: only the first question has a section
    const sprint = await r.read("docs/sprints/S-1.md");
    await r.write("docs/sprints/S-1.md", `${sprint}\n## Retro\n\n### ${QUESTIONS[0]}\n\nfine\n\n## ${QUESTIONS[0]}\n\nfine\n`);
    r.commit("partial retro");
    const out = await cycle(r);
    expect(out.code).not.toBe(0);
    expect(out.stdout + out.stderr).toContain("hs sprint retro --apply");
    expect(r.tree()).toBe("");
  });

  test("after the retro it cycles: the sprint is tagged and the next one planned", async () => {
    const r = await scenario();
    await r.write("answers.md", answersFile(FULL));
    expect((await r.hs("sprint", "retro", "--answers", "answers.md", "--apply")).code).toBe(0);
    r.commit("retro");
    const out = await cycle(r);
    expect(out.stdout + out.stderr).not.toContain("hs sprint retro --apply");
    expect(out.code).toBe(0);
    expect(r.git("tag")).toContain("sprint/S-1");
  });

  test("--no-retro --reason R cycles and records the reason", async () => {
    const r = await scenario();
    const out = await cycle(r, "--no-retro", "--reason", "owner was away");
    expect(out.code).toBe(0);
    const sprint = await r.read("docs/sprints/S-1.md");
    expect(sprint).toContain("Closed without a retro: owner was away");
    expect(r.git("tag")).toContain("sprint/S-1");
  });

  test("--no-retro without a reason is refused", async () => {
    const r = await scenario();
    const out = await cycle(r, "--no-retro");
    expect(out.code).not.toBe(0);
    expect(r.tree()).toBe("");
  });

  test("[sprint.retro] required = false cycles without a retro", async () => {
    const r = await scenario("\n[sprint.retro]\nrequired = false\n");
    const out = await cycle(r);
    expect(out.code).toBe(0);
    expect(r.git("tag")).toContain("sprint/S-1");
    expect(await r.read("docs/sprints/S-1.md")).not.toContain("Closed without a retro");
  });

  test("custom questions are the ones cycle requires", async () => {
    const r = await scenario(`\n[sprint.retro]\nquestions = ["Did we ship?"]\n`);
    expect((await cycle(r)).code).not.toBe(0);
    await r.write("answers.md", answersFile(["yes"], ["Did we ship?"]));
    expect((await r.hs("sprint", "retro", "--answers", "answers.md", "--apply")).code).toBe(0);
    r.commit("retro");
    expect((await cycle(r)).code).toBe(0);
  });
});
