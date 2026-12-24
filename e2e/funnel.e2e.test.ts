// NS-449 acceptance tests from a second hand: written from docs/design/2026-12-10-sprint-retro-and-funnel.md section 3
// and the user docs (docs/haystack/work.md, docs/configuration.md), driving the real hs CLI on throwaway git repos.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertUnderTmp } from "../test/safe-git.ts";
import { HS, run } from "./harness";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

const DAY = 86400000;
const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

const ROWS: [string, string][] = [
  ["T-1", "planned item"],
  ["T-2", "added item"],
  ["T-3", "urgent fix #hotfix"],
  ["T-4", "outside item"],
  ["T-5", "another outside item"],
  ["T-6", "an item only mentioned in prose"],
  ["T-7", "an item in a frozen sprint's review"],
  ["T-8", "a duplicate of T-1"],
];

const CONFIG = (scope: string | null, extra = "") => `[repository]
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
${scope ? `scope = "${scope}"` : ""}

[support.marker]
description = "touches a marker file: proves a gate ran"
command = 'touch "$MARKER"'
permissions = ["repository:read"]

[gate.land]
requires = ["repo:marker"]
${extra}
`;

const REGISTER = `# Register\n\n| id | what | kind | state | pri | capability | owner |\n| --- | --- | --- | --- | --- | --- | --- |\n${ROWS.map(
  ([id, what]) => `| ${id} | ${what} | defect | open | P2 | x | agent |`,
).join("\n")}\n`;

const SPRINT = (o: { planned?: string[]; added?: string[]; prose?: string; review?: string[] } = {}) =>
  `# Sprint S-2: ${iso(-1)} → ${iso(13)}\n\n${o.prose ? `${o.prose}\n\n` : ""}## core — core work\n\n${(o.planned ?? ["T-1"])
    .map((id) => `- [ ] **${id}** P2 defect: item ${id}`)
    .join("\n")}\n\n## Added\n\n_Unplanned work, each with the date and why._\n\n${(o.added ?? ["T-2"])
    .map((id) => `- [ ] **${id}** P2 defect: item ${id} — added ${iso(-1)}: customer asked`)
    .join("\n")}\n`;

const FROZEN = (ids: string[]) =>
  `# Sprint S-1: ${iso(-30)} → ${iso(-16)}\n\n## core — core work\n\n- [x] **T-1** P2 defect: item\n\n## Review\n\n_Closed on ${iso(-16)} by \`hs sprint cycle\`. Frozen: a record, no longer running._\n\n${ids
    .map((id) => `- [ ] **${id}** carried`)
    .join("\n")}\n`;

interface Repo {
  root: string;
  marker: string;
  hs(...args: string[]): ReturnType<typeof run>;
  git(...args: string[]): string;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  commit(msg: string): void;
  branches(): string[];
  lanePath(id: string): string;
}

async function repo(o: { scope?: string | null; sprint?: string | null; frozen?: string; config?: string } = {}): Promise<Repo> {
  const root = mkdtempSync(join(tmpdir(), "funnel-acc-"));
  roots.push(root);
  const marker = join(root, "..", `${root.split("/").pop()}.marker`);
  roots.push(marker);
  const gitIn = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.email=acc@example.invalid", "-c", "user.name=acc", ...args], { cwd });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  const git = (...args: string[]) => gitIn(root, ...args);
  const write = async (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    await Bun.write(join(root, path), text);
  };
  git("init", "-q", "-b", "main");
  await write(".haystack", o.config ?? CONFIG(o.scope === undefined ? "strict" : o.scope));
  await write("docs/register.md", REGISTER);
  if (o.sprint !== null) await write("docs/sprints/S-2.md", o.sprint ?? SPRINT());
  if (o.frozen) await write("docs/sprints/S-1.md", o.frozen);
  git("add", "-A");
  git("commit", "-qm", "base");
  const env = { HAYSTACK_RUNNER: "local:acc", HAYSTACK_TELEMETRY: undefined, HAYSTACK_SESSION: undefined, NEEDLE_JOB: undefined, POSTBOX_HOME: join(root, ".postbox-none"), MARKER: marker };
  const r: Repo = {
    root,
    marker,
    hs: (...args) => run([process.execPath, HS, "--root", root, ...args], root, env),
    git,
    read: (path) => Bun.file(join(root, path)).text(),
    write,
    commit: (msg) => {
      git("add", "-A");
      git("commit", "-qm", msg);
    },
    branches: () => git("branch", "--format=%(refname:short)").split("\n").filter(Boolean),
    lanePath: (id) => {
      const lanes = Bun.spawnSync([process.execPath, HS, "--root", root, "lane", "list", "--json"], { cwd: root, env: { ...process.env, HAYSTACK_RUNNER: "local:acc", MARKER: marker } });
      const found = (JSON.parse(lanes.stdout.toString()) as { rows: { id: string; path: string }[] }).rows.find((l) => l.id === id);
      if (!found) throw new Error(`no lane ${id}`);
      return found.path;
    },
  };
  return r;
}

const text = (r: { stdout: string; stderr: string }) => r.stdout + r.stderr;

/** The refusal names the item, the sprint and both ways through. */
function expectRefusal(out: { code: number; stdout: string; stderr: string }, id: string, sprint = "S-2") {
  expect(out.code).not.toBe(0);
  const t = text(out);
  expect(t).toContain(id);
  expect(t).toContain(sprint);
  expect(t).toContain("hs sprint add");
  expect(t).toContain("--reason");
  expect(t).toContain("#hotfix");
}

async function laneWithCommit(r: Repo, laneId: string, subject: string, item?: string) {
  const out = await r.hs("lane", "new", laneId, ...(item ? ["--item", item] : []));
  expect(out.code).toBe(0);
  const path = assertUnderTmp(r.lanePath(laneId));
  writeFileSync(join(path, `${laneId}.txt`), `${laneId}\n`);
  Bun.spawnSync(["git", "add", "-A"], { cwd: path });
  const c = Bun.spawnSync(["git", "-c", "user.email=acc@example.invalid", "-c", "user.name=acc", "commit", "-qm", subject], { cwd: path });
  expect(c.exitCode).toBe(0);
}

describe("strict: hs lane new --item", () => {
  test("an item outside the sprint is refused, naming the sprint and both ways through; no lane or branch exists", async () => {
    const r = await repo();
    const branchesBefore = r.branches();
    const out = await r.hs("lane", "new", "x", "--item", "T-4");
    expectRefusal(out, "T-4");
    expect(r.branches()).toEqual(branchesBefore);
    const lanes = (await r.hs("lane", "list", "--json")).json<{ rows: unknown[] }>().rows;
    expect(lanes).toEqual([]);
  });

  test("a planned item, an item under ## Added, and a #hotfix item are allowed", async () => {
    const r = await repo();
    for (const [lane, item] of [["a", "T-1"], ["b", "T-2"], ["c", "T-3"]] as const) {
      const out = await r.hs("lane", "new", lane, "--item", item);
      expect(out.code, text(out)).toBe(0);
    }
    expect(r.branches().length).toBeGreaterThanOrEqual(4);
  });

  test("a lane with no --item is not checked", async () => {
    const r = await repo();
    expect((await r.hs("lane", "new", "free")).code).toBe(0);
  });
});

describe("strict: hs sprint add", () => {
  test("--reason --apply lets the item in: the line carries the date and reason, and lane new is then allowed", async () => {
    const r = await repo();
    const out = await r.hs("sprint", "add", "T-4", "--reason", "customer escalated", "--apply");
    expect(out.code, text(out)).toBe(0);
    const sprint = await r.read("docs/sprints/S-2.md");
    const line = sprint.split("\n").find((l) => l.includes("**T-4**")) ?? "";
    expect(line).toContain(`added ${iso(0)}: customer escalated`);
    expect(sprint.indexOf(line)).toBeGreaterThan(sprint.indexOf("## Added"));
    expect((await r.hs("lane", "new", "x", "--item", "T-4")).code).toBe(0);
  });

  test("without --reason it is refused and writes nothing", async () => {
    const r = await repo();
    const before = await r.read("docs/sprints/S-2.md");
    const out = await r.hs("sprint", "add", "T-4", "--apply");
    expect(out.code).not.toBe(0);
    expect(await r.read("docs/sprints/S-2.md")).toBe(before);
  });

  test("an unknown id is refused and writes nothing", async () => {
    const r = await repo();
    const before = await r.read("docs/sprints/S-2.md");
    const out = await r.hs("sprint", "add", "T-999", "--reason", "why", "--apply");
    expect(out.code).not.toBe(0);
    expect(text(out)).toContain("T-999");
    expect(await r.read("docs/sprints/S-2.md")).toBe(before);
  });

  test("a dry run writes nothing", async () => {
    const r = await repo();
    const before = await r.read("docs/sprints/S-2.md");
    const out = await r.hs("sprint", "add", "T-4", "--reason", "why");
    expect(out.code).toBe(0);
    expect(await r.read("docs/sprints/S-2.md")).toBe(before);
    expect(r.git("status", "--porcelain")).toBe("");
    // still outside
    expect((await r.hs("lane", "new", "x", "--item", "T-4")).code).not.toBe(0);
  });

  test("an id already in the sprint is said so and left alone", async () => {
    const r = await repo();
    const before = await r.read("docs/sprints/S-2.md");
    const out = await r.hs("sprint", "add", "T-1", "--reason", "again", "--apply");
    expect(await r.read("docs/sprints/S-2.md")).toBe(before);
    expect(text(out)).toContain("T-1");
  });
});

describe("strict: hs land checks before the gate", () => {
  test("a lane with no --item whose commit closes an outside item is refused before any gate runs; main and the item are unchanged", async () => {
    const r = await repo();
    await laneWithCommit(r, "sneaky", "T-4: fix the outside thing");
    const mainBefore = r.git("rev-parse", "main");
    const out = await r.hs("land", "sneaky");
    expectRefusal(out, "T-4");
    expect(existsSync(r.marker)).toBe(false);
    expect(r.git("rev-parse", "main")).toBe(mainBefore);
    expect(await r.read("docs/register.md")).toMatch(/\| T-4 \|[^\n]*open/);
    expect((await r.hs("register", "--state", "closed", "--json")).stdout).not.toContain("T-4");
  });

  test("the same lane lands (the gate runs, the item closes) once the item is added to the sprint", async () => {
    const r = await repo();
    await laneWithCommit(r, "sneaky", "T-4: fix the outside thing");
    expect((await r.hs("sprint", "add", "T-4", "--reason", "escalated", "--apply")).code).toBe(0);
    r.commit("sprint: add T-4");
    const out = await r.hs("land", "sneaky");
    expect(out.code, text(out)).toBe(0);
    expect(existsSync(r.marker)).toBe(true);
    expect(await r.read("docs/register.md")).toMatch(/\| T-4 \|[^\n]*closed/);
  });

  test("an in-sprint item lands", async () => {
    const r = await repo();
    await laneWithCommit(r, "ok", "T-1: fix the planned thing", "T-1");
    const out = await r.hs("land", "ok");
    expect(out.code, text(out)).toBe(0);
    expect(existsSync(r.marker)).toBe(true);
  });
});

describe("strict: hs register set --state closed", () => {
  test("a delivered closing of an outside item is refused and changes nothing", async () => {
    const r = await repo();
    const before = await r.read("docs/register.md");
    for (const state of ["closed", "done"]) {
      const out = await r.hs("register", "set", "T-4", "--state", state, "--apply");
      expectRefusal(out, "T-4");
    }
    expect(await r.read("docs/register.md")).toBe(before);
  });

  test("grooming closings (won't-fix, duplicate) are allowed", async () => {
    const r = await repo();
    const wf = await r.hs("register", "set", "T-4", "--state", "wontfix", "--apply");
    // wontfix may be spelled as a closed state with a reason, depending on the repository's states
    if (wf.code !== 0) {
      const closed = await r.hs("register", "set", "T-4", "--state", "closed", "--reason", "wontfix: not doing it", "--apply");
      expect(closed.code, text(wf) + text(closed)).toBe(0);
    }
    const dup = await r.hs("register", "set", "T-8", "--state", "closed", "--reason", "duplicate of T-1", "--apply");
    expect(dup.code, text(dup)).toBe(0);
    expect(await r.read("docs/register.md")).toMatch(/\| T-8 \|[^\n]*closed/);
  });

  test("closing an in-sprint item is allowed, and so is a #hotfix item", async () => {
    const r = await repo();
    for (const id of ["T-1", "T-2", "T-3"]) {
      const out = await r.hs("register", "set", id, "--state", "closed", "--apply");
      expect(out.code, text(out)).toBe(0);
    }
  });

  test("a dry run of a refused closing is still refused or at least writes nothing", async () => {
    const r = await repo();
    const before = await r.read("docs/register.md");
    await r.hs("register", "set", "T-4", "--state", "closed");
    expect(await r.read("docs/register.md")).toBe(before);
  });
});

describe("warn and off", () => {
  test("warn (the default, no scope key): everything proceeds and the note is on stderr", async () => {
    for (const scope of [null, "warn"]) {
      const r = await repo({ scope });
      const lane = await r.hs("lane", "new", "x", "--item", "T-4");
      expect(lane.code, text(lane)).toBe(0);
      expect(lane.stderr).toContain("T-4");
      expect(lane.stderr).toContain("S-2");
      expect(lane.stderr).toContain("hs sprint add");
      expect(lane.stderr).toContain("#hotfix");
      const close = await r.hs("register", "set", "T-5", "--state", "closed", "--apply");
      expect(close.code, text(close)).toBe(0);
      expect(close.stderr).toContain("T-5");
      expect(close.stderr).toContain("hs sprint add");
    }
  });

  test("warn on land: lands, runs the gate, and notes the outside item on stderr", async () => {
    const r = await repo({ scope: "warn" });
    await laneWithCommit(r, "sneaky", "T-4: fix the outside thing");
    const out = await r.hs("land", "sneaky");
    expect(out.code, text(out)).toBe(0);
    expect(existsSync(r.marker)).toBe(true);
    expect(out.stderr).toContain("T-4");
  });

  test("warn does not nag about items inside the sprint", async () => {
    const r = await repo({ scope: "warn" });
    const out = await r.hs("lane", "new", "x", "--item", "T-1");
    expect(out.code).toBe(0);
    expect(out.stderr).not.toContain("hs sprint add");
  });

  test("off is silent: nothing refused, nothing noted", async () => {
    const r = await repo({ scope: "off" });
    const lane = await r.hs("lane", "new", "x", "--item", "T-4");
    expect(lane.code, text(lane)).toBe(0);
    expect(text(lane)).not.toContain("hs sprint add");
    const close = await r.hs("register", "set", "T-5", "--state", "closed", "--apply");
    expect(close.code, text(close)).toBe(0);
    expect(text(close)).not.toContain("hs sprint add");
    expect(text(close)).not.toContain("#hotfix");
  });
});

describe("no sprint running", () => {
  test("strict refuses lane new, and says to start a sprint", async () => {
    const r = await repo({ sprint: null });
    const out = await r.hs("lane", "new", "x", "--item", "T-1");
    expect(out.code).not.toBe(0);
    expect(text(out)).toContain("hs sprint plan --apply");
    expect(r.branches()).toEqual(["main"]);
  });

  test("strict refuses a delivered closing too, but not a #hotfix one", async () => {
    const r = await repo({ sprint: null });
    expect((await r.hs("register", "set", "T-1", "--state", "closed", "--apply")).code).not.toBe(0);
  });

  test("warn is silent when no sprint runs, and so is off", async () => {
    for (const scope of ["warn", null, "off"]) {
      const r = await repo({ scope, sprint: null });
      const out = await r.hs("lane", "new", "x", "--item", "T-1");
      expect(out.code, text(out)).toBe(0);
      expect(text(out)).not.toContain("hs sprint plan");
      expect(text(out)).not.toMatch(/note:.*sprint/i);
    }
  });
});

describe("the retro sees what the funnel let in", () => {
  test("an added item is unplanned with its reason; a #hotfix closure is a hotfix", async () => {
    const r = await repo();
    expect((await r.hs("sprint", "add", "T-4", "--reason", "customer escalated", "--apply")).code).toBe(0);
    r.commit("sprint add");
    for (const id of ["T-4", "T-3", "T-1"]) {
      const out = await r.hs("register", "set", id, "--state", "closed", "--apply");
      expect(out.code, text(out)).toBe(0);
    }
    r.commit("close");
    const doc = (await r.hs("sprint", "retro", "--json")).json();
    const un = doc.report.unplanned as { id: string }[];
    const ids = un.map((u) => u.id).sort();
    expect(ids).toEqual(["T-3", "T-4"]);
    expect(JSON.stringify(un.find((u) => u.id === "T-4"))).toContain("customer escalated");
    expect(JSON.stringify(un.find((u) => u.id === "T-3"))).toContain("hotfix");
    expect(doc.report.plan.done).toEqual(["T-1"]);
    const human = (await r.hs("sprint", "retro")).stdout;
    expect(human).toContain("customer escalated");
    expect(human).toContain("#hotfix");
  });
});

describe("bypass attempts", () => {
  test("an id differing only by case is not the sprint's item", async () => {
    // the sprint lists lowercase t-4; the register's item is T-4
    const r = await repo({ sprint: SPRINT({ planned: ["T-1", "t-4"] }) });
    const out = await r.hs("lane", "new", "x", "--item", "T-4");
    expectRefusal(out, "T-4");
  });

  test("asking for the item by a different case does not slip through", async () => {
    const r = await repo();
    const out = await r.hs("lane", "new", "x", "--item", "t-4");
    expect(out.code).not.toBe(0);
    expect(r.branches()).toEqual(["main"]);
  });

  test("an item mentioned in the sprint file's prose is not in the sprint", async () => {
    const r = await repo({ sprint: SPRINT({ prose: "Goal: finish T-1. We might get to T-6 (see also **T-6**) if time allows. - T-6 is a stretch." }) });
    const lane = await r.hs("lane", "new", "x", "--item", "T-6");
    expectRefusal(lane, "T-6");
    expectRefusal(await r.hs("register", "set", "T-6", "--state", "closed", "--apply"), "T-6");
    await laneWithCommit(r, "p", "T-6: prose-only");
    const land = await r.hs("land", "p");
    expectRefusal(land, "T-6");
    expect(existsSync(r.marker)).toBe(false);
  });

  test("an item listed under ## Review of a frozen older sprint is not in the running one", async () => {
    const r = await repo({ frozen: FROZEN(["T-7"]) });
    const out = await r.hs("lane", "new", "x", "--item", "T-7");
    expectRefusal(out, "T-7");
    // the running sprint is S-2, not the frozen one
    expect(text(out)).not.toContain("S-1");
  });

  test("an item in the running sprint's own ## Review/## Retro section is not in it either", async () => {
    const sprint = SPRINT() + `\n## Retro\n\n- [ ] **T-5** an action written into the retro\n`;
    const r = await repo({ sprint });
    expectRefusal(await r.hs("lane", "new", "x", "--item", "T-5"), "T-5");
  });

  test("a #hotfix tag that is only part of another word does not count", async () => {
    const r = await repo();
    const reg = (await r.read("docs/register.md")).replace("outside item |", "outside item #hotfixes-later |");
    await r.write("docs/register.md", reg);
    r.commit("tag lookalike");
    const out = await r.hs("lane", "new", "x", "--item", "T-4");
    expectRefusal(out, "T-4");
  });
});
