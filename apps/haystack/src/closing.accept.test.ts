// NS-953, acceptance tests written from the specification: a close says what shows it, and what was left.
// Everything goes through the CLI. HS_LANE chooses the checkout under test.
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

setDefaultTimeout(60_000);

const SRC = process.env.HS_LANE ? process.env.HS_LANE + "/apps/haystack/src" : import.meta.dir;
const ENV = {
  ...process.env,
  NO_COLOR: "1",
  HAYSTACK_OFFLINE: "1",
  CI: "",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
};

const temps: string[] = [];
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, env: ENV, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.toString().trim();
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

interface Setup {
  /** [register] closes_say; absent when undefined. */
  say?: string;
  /** The number of the running sprint; null for none. */
  sprint?: number | null;
  /** id → state cell. */
  rows?: Record<string, string>;
  /** The ids the running sprint lists. */
  listed?: string[];
  /** Ids listed by an earlier sprint, S-1, which is over. */
  earlier?: string[];
}

const sprintFile = (n: number, start: string, end: string, ids: string[]) =>
  `# Sprint S-${n}: ${start} → ${end}\n\n## work\n\n${ids.map((id) => `- [ ] **${id}** a thing`).join("\n")}\n`;

function repo(o: Setup = {}) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "hs-closing-")));
  temps.push(parent);
  const root = join(parent, "repo");
  const marker = join(parent, "gate-ran");
  mkdirSync(join(root, "sprints"), { recursive: true });
  git(root, "init", "--quiet", "-b", "main");
  const rows = o.rows ?? { "X-1": "open", "X-2": "open", "X-3": "open", "X-8": "open", "X-9": "open" };
  writeFileSync(join(root, ".haystack"), [
    "[register]", 'sources = ["register.md"]', ...(o.say ? [`closes_say = "${o.say}"`] : []), "",
    "[sprint]", 'dir = "sprints"', "",
    "[support.ok]", `command = "touch '${marker}'"`, "shell = true", 'permissions = ["repository:read"]', "",
    "[gate.land]", 'requires = ["repo:ok"]', "",
  ].join("\n"));
  writeFileSync(join(root, "register.md"), `| id | what | state | pri |\n|---|---|---|---|\n${Object.entries(rows).map(([id, s]) => `| ${id} | thing ${id} | ${s} | P2 |`).join("\n")}\n`);
  const n = o.sprint === undefined ? 2 : o.sprint;
  if (n !== null) writeFileSync(join(root, `sprints/S-${n}.md`), sprintFile(n, day(-1), day(12), o.listed ?? Object.keys(rows)));
  if (o.earlier) writeFileSync(join(root, "sprints/S-1.md"), sprintFile(1, day(-30), day(-17), o.earlier));
  writeFileSync(join(root, "a.txt"), "one\n");
  mkdirSync(join(root, "test"), { recursive: true });
  writeFileSync(join(root, "test/lamp.test.ts"), 'test("it lights", () => {});\n'); // what the closes below name: a proof has to be there
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "init");

  const hs = (...args: string[]) => {
    const r = Bun.spawnSync([process.execPath, join(SRC, "cli.ts"), "--root", root, ...args], { cwd: root, env: ENV, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const out = r.stdout.toString();
    const err = r.stderr.toString();
    return { code: r.exitCode, out, err, all: out + err };
  };
  /** A lane with one empty commit per message: [subject, ...body lines]. */
  const lane = (name: string, ...commits: string[][]) => {
    const r = hs("lane", "add", name);
    if (r.code !== 0) throw new Error(`hs lane add ${name}: ${r.all}`);
    const path = r.out.trim().split("\n").at(-1)!;
    for (const [subject, ...body] of commits)
      git(path, "commit", "--quiet", "--allow-empty", "-m", subject!, ...(body.length ? ["-m", body.join("\n")] : []));
    return name;
  };
  const register = () => readFileSync(join(root, "register.md"), "utf8");
  /** The state cell of an item on the checked-out main. */
  const cell = (id: string) => register().split("\n").find((l) => l.startsWith(`| ${id} |`))!.split("|")[3]!.trim();
  const head = () => git(root, "rev-parse", "main");
  return { root, marker, hs, lane, register, cell, head, gateRan: () => existsSync(marker) };
}

type Repo = ReturnType<typeof repo>;

const word = (id: string) => new RegExp(`(^|[^A-Za-z0-9-])${id}([^0-9]|$)`);
const said = (words: string, left = "none") => new RegExp(`^closed \\(\\d{4}-\\d{2}-\\d{2}\\): shown by ${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}; left: ${left}$`);
const WORDS = "test/lamp.test.ts › it lights";
const SHOWN = `Shown-by: ${WORDS}`;
const LEFT = "Left: none";

function lands(r: Repo, lane: string) {
  const res = r.hs("land", lane);
  expect(res.code, res.all).toBe(0);
  expect(r.gateRan()).toBe(true);
  return res;
}

/** A landing and its dry run are both refused: before the gate, by item name, with the lines to add, and nothing changes. */
function refused(r: Repo, lanes: string[], ...ids: string[]) {
  const head = r.head();
  const register = r.register();
  for (const extra of [["--dry-run"], []]) {
    const res = r.hs("land", ...lanes, ...extra);
    expect(res.code, res.all).not.toBe(0);
    for (const id of ids) expect(res.all).toMatch(word(id));
    expect(res.all).toContain("Shown-by:");
    expect(res.all).toContain("Left:");
    expect(r.gateRan()).toBe(false);
    expect(r.head()).toBe(head);
    expect(r.register()).toBe(register);
    expect(git(r.root, "status", "--porcelain", "--untracked-files=no")).toBe("");
  }
}

describe("landing, while a close must be said", () => {
  test("a close with no Shown-by and no Left is refused before the gate, named, with the two lines to add", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1: a thing"])], "X-1");
  });

  test("a close with Left but no Shown-by is refused", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1: a thing", LEFT])], "X-1");
  });

  test("a close with Shown-by but no Left is refused", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1: a thing", SHOWN])], "X-1");
  });

  test("a Left that names an id the register does not have is refused", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1: a thing", SHOWN, "Left: X-99"])], "X-1");
  });

  test("a Left with one known and one unknown id is refused", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1: a thing", SHOWN, "Left: X-9, X-99"])], "X-1");
  });

  test("an item that closes by its lane's name, with no commit leading with it, is refused without the trailers", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("X-1", ["the work, said plainly"])], "X-1");
  });

  test("trailer names said inside a line of the body are not trailers", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1: a thing", "I will add Shown-by: a test later", "and also Left: none then"])], "X-1");
  });

  test("the trailers of a commit that leads with another id do not speak for this one", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1: a thing"], ["X-2: another", SHOWN, LEFT])], "X-1");
  });

  test("two ids in one commit with no trailers are both named", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("work", ["X-1, X-2: both"])], "X-1", "X-2");
  });

  test("one unsaid close refuses the whole batch: the well-said lane does not land either", () => {
    const r = repo({ say: "S-2" });
    refused(r, [r.lane("good", ["X-1: a thing", SHOWN, LEFT]), r.lane("bare", ["X-2: another"])], "X-2");
  });

  test("both trailers land it, and the state cell says what shows it and that nothing was left", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["X-1: a thing", "Some words about it.", "", SHOWN, LEFT]));
    expect(r.cell("X-1")).toMatch(said(WORDS));
  });

  test("Shown-by takes any words: a command and what it gave", () => {
    const r = repo({ say: "S-2" });
    const words = "bun test lamp.test.ts gave 3 pass, 0 fail";
    lands(r, r.lane("work", ["X-1: a thing", `Shown-by: ${words}`, LEFT]));
    expect(r.cell("X-1")).toMatch(said(words));
  });

  test("Left with one id is kept in the cell, and that item stays open", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["X-1: a thing", SHOWN, "Left: X-9"]));
    expect(r.cell("X-1")).toMatch(said(WORDS, "X-9"));
    expect(r.cell("X-9")).toBe("open");
  });

  test("Left with two ids, separated by commas, is kept in the cell", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["X-1: a thing", SHOWN, "Left: X-8, X-9"]));
    expect(r.cell("X-1")).toMatch(said(WORDS, "X-8, ?X-9"));
  });

  test("one commit that leads with two ids speaks for both", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["X-1, X-2: both", SHOWN, LEFT]));
    expect(r.cell("X-1")).toMatch(said(WORDS));
    expect(r.cell("X-2")).toMatch(said(WORDS));
  });

  test("each commit speaks for its own item", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["X-1: a thing", "Shown-by: first proof", LEFT], ["X-2: another", "Shown-by: second proof", "Left: X-9"]));
    expect(r.cell("X-1")).toMatch(said("first proof"));
    expect(r.cell("X-2")).toMatch(said("second proof", "X-9"));
  });

  test("the trailer names are read whatever their case", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["X-1: a thing", `shown-BY: ${WORDS}`, "LEFT: none"]));
    expect(r.cell("X-1")).toMatch(said(WORDS));
  });

  test("a dry run of a well-said close succeeds and writes nothing", () => {
    const r = repo({ say: "S-2" });
    const lane = r.lane("work", ["X-1: a thing", SHOWN, LEFT]);
    const head = r.head();
    const register = r.register();
    const res = r.hs("land", lane, "--dry-run");
    expect(res.code, res.all).toBe(0);
    expect(r.head()).toBe(head);
    expect(r.register()).toBe(register);
  });

  test("a commit that leads with an item already closed is not a close, and needs no trailers", () => {
    const r = repo({ say: "S-2", rows: { "X-1": "closed", "X-2": "open" } });
    lands(r, r.lane("work", ["X-1: a follow-up"]));
    expect(r.cell("X-1")).toBe("closed");
  });

  test("a lane that only names an item in passing closes nothing, and needs no trailers", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["Toward X-1: a slice"]));
    expect(r.cell("X-1")).toBe("open");
  });
});

describe("from which sprint it is asked", () => {
  const bare = (say: string | undefined, sprint: number | null) => {
    const r = repo({ say, sprint });
    return { r, lane: r.lane("work", ["X-1: a thing"]) };
  };

  test("a running sprint before the named one asks nothing, and the cell is plain closed", () => {
    const { r, lane } = bare("S-2", 1);
    lands(r, lane);
    expect(r.cell("X-1")).toBe("closed");
  });

  test("a later sprint than the named one asks", () => {
    const { r, lane } = bare("S-2", 3);
    refused(r, [lane], "X-1");
  });

  test("sprints compare by number: S-10 is after S-2", () => {
    const { r, lane } = bare("S-2", 10);
    refused(r, [lane], "X-1");
  });

  test("sprints compare by number: S-2 is before S-10", () => {
    const { r, lane } = bare("S-10", 2);
    lands(r, lane);
    expect(r.cell("X-1")).toBe("closed");
  });

  test("with no sprint running nothing is asked", () => {
    const { r, lane } = bare("S-2", null);
    lands(r, lane);
    expect(r.cell("X-1")).toBe("closed");
  });

  test("trailers given before the named sprint are kept in the cell", () => {
    const r = repo({ say: "S-2", sprint: 1 });
    lands(r, r.lane("work", ["X-1: a thing", SHOWN, LEFT]));
    expect(r.cell("X-1")).toMatch(said(WORDS));
  });
});

describe("landing without closes_say", () => {
  test("without trailers nothing is refused and the cell is plain closed", () => {
    const r = repo();
    lands(r, r.lane("work", ["X-1: a thing"]));
    expect(r.cell("X-1")).toBe("closed");
  });

  test("trailers that are there are kept in the cell the same way", () => {
    const r = repo();
    lands(r, r.lane("work", ["X-1: a thing", SHOWN, "Left: X-8, X-9"]));
    expect(r.cell("X-1")).toMatch(said(WORDS, "X-8, ?X-9"));
  });

  test("a Left that names an unknown id is not refused", () => {
    const r = repo();
    lands(r, r.lane("work", ["X-1: a thing", SHOWN, "Left: X-99"]));
    expect(r.cell("X-1")).toMatch(said(WORDS, "X-99"));
  });
});

describe("by hand", () => {
  const BOTH = ["--shown", WORDS, "--left", "none"];

  /** Exit 2, nothing written, and a message that is about the rule, not about an option hs does not have. */
  function no(r: Repo, args: string[], ...named: string[]) {
    const before = r.register();
    const res = r.hs(...args);
    expect(res.code, res.all).toBe(2);
    for (const n of named) expect(res.err).toContain(n);
    expect(res.err).not.toMatch(/unknown (option|flag)|unrecogni[sz]ed|no option|not an option|has no --|(set|register) does not take --/i);
    expect(r.register()).toBe(before);
  }

  for (const verb of [["set"], ["register", "set"]]) {
    test(`hs ${verb.join(" ")} with --shown and --left writes the same cell as a landing, only with --apply`, () => {
      const r = repo({ say: "S-2" });
      const before = r.register();
      const dry = r.hs(...verb, "X-1", "--state", "closed", ...BOTH);
      expect(dry.code, dry.all).toBe(0);
      expect(r.register()).toBe(before);
      const res = r.hs(...verb, "X-1", "--state", "closed", ...BOTH, "--apply");
      expect(res.code, res.all).toBe(0);
      expect(r.cell("X-1")).toMatch(said(WORDS));
    });
  }

  test("with --reason too, the reason comes first in the cell", () => {
    const r = repo({ say: "S-2" });
    const res = r.hs("set", "X-1", "--state", "closed", "--reason", "done by hand", "--shown", WORDS, "--left", "X-8, X-9", "--apply");
    expect(res.code, res.all).toBe(0);
    expect(r.cell("X-1")).toMatch(/^closed \(\d{4}-\d{2}-\d{2}\): done by hand; shown by test\/lamp\.test\.ts › it lights; left: X-8, ?X-9$/);
  });

  for (const [what, args] of [["neither option", []], ["only --shown", ["--shown", WORDS]], ["only --left", ["--left", "none"]]] as const) {
    test(`a close with ${what} is refused with exit 2, dry run or not, naming --shown and --left`, () => {
      const r = repo({ say: "S-2" });
      for (const apply of [[], ["--apply"]]) no(r, ["set", "X-1", "--state", "closed", ...args, ...apply], "--shown", "--left");
    });
  }

  test("hs register set refuses a bare close too", () => {
    const r = repo({ say: "S-2" });
    no(r, ["register", "set", "X-1", "--state", "closed", "--apply"], "--shown", "--left");
  });

  test("a close with only a reason that says it was delivered is refused", () => {
    const r = repo({ say: "S-2" });
    no(r, ["set", "X-1", "--state", "closed", "--reason", "delivered", "--apply"], "--shown", "--left");
  });

  for (const [what, args] of [
    ["--state wontfix", ["--state", "wontfix"]],
    ["--duplicate-of", ["--duplicate-of", "X-2"]],
    ["a reason 'duplicate of'", ["--state", "closed", "--reason", "duplicate of X-2"]],
    ["a reason 'superseded by'", ["--state", "closed", "--reason", "superseded by X-2"]],
    ["a reason 'wontfix'", ["--state", "closed", "--reason", "wontfix: not ours"]],
  ] as const) {
    test(`closing with ${what} is not asked what shows it`, () => {
      const r = repo({ say: "S-2" });
      const res = r.hs("set", "X-1", ...args, "--apply");
      expect(res.code, res.all).toBe(0);
      expect(r.cell("X-1")).not.toBe("open");
      expect(r.cell("X-1")).not.toContain("shown by");
    });
  }

  test("closing an item that is already closed is not a new close", () => {
    const r = repo({ say: "S-2", rows: { "X-1": "closed", "X-2": "open" } });
    const res = r.hs("set", "X-1", "--state", "closed", "--apply");
    expect(res.code, res.all).toBe(0);
  });

  test("a change that does not close is not asked for anything", () => {
    const r = repo({ say: "S-2" });
    const res = r.hs("set", "X-1", "--state", "active", "--apply");
    expect(res.code, res.all).toBe(0);
    expect(r.cell("X-1")).toBe("active");
  });

  for (const [what, o] of [["without closes_say", {}], ["before the named sprint", { say: "S-2", sprint: 1 }]] as const) {
    test(`${what}, a bare close by hand is accepted`, () => {
      const r = repo(o);
      const res = r.hs("set", "X-1", "--state", "closed", "--apply");
      expect(res.code, res.all).toBe(0);
      expect(r.cell("X-1")).toBe("closed");
    });

    test(`${what}, --shown and --left by hand are still written to the cell`, () => {
      const r = repo(o);
      const res = r.hs("set", "X-1", "--state", "closed", ...BOTH, "--apply");
      expect(res.code, res.all).toBe(0);
      expect(r.cell("X-1")).toMatch(said(WORDS));
    });
  }

  for (const [what, say] of [["with closes_say", "S-2"], ["without closes_say", undefined]] as const) {
    test(`--left with an id the register does not have is refused with exit 2, ${what}`, () => {
      const r = repo({ say });
      for (const left of ["X-99", "X-9, X-99"])
        for (const apply of [[], ["--apply"]]) no(r, ["set", "X-1", "--state", "closed", "--shown", WORDS, "--left", left, ...apply], "X-99");
    });
  }

  for (const [what, args, option] of [
    ["--shown with only a priority", ["--pri", "P1", "--shown", WORDS], "--shown"],
    ["--left with only a priority", ["--pri", "P1", "--left", "none"], "--left"],
    ["--shown and --left with a state that does not close", ["--state", "active", "--shown", WORDS, "--left", "none"], "--shown"],
    ["--shown and --left with no change at all", ["--shown", WORDS, "--left", "none"], "--shown"],
  ] as const) {
    test(`${what} is refused with exit 2`, () => {
      const r = repo({ say: "S-2" });
      no(r, ["set", "X-1", ...args, "--apply"], option);
    });
  }
});

describe("lint: unshown-close", () => {
  const D = "2026-01-05";
  const rows = {
    "X-1": "closed",
    "X-2": `closed (${D}): shown by a test; left: none`,
    "X-3": `closed (${D}): shown by a test`,
    "X-4": `closed (${D}): left: none`,
    "X-5": "open",
    "X-6": `closed (${D}): duplicate of X-5`,
    "X-7": "wontfix",
    "X-11": `closed (${D}): superseded by X-5`,
    "X-12": `closed (${D}): done by hand; shown by a test; left: X-5`,
    "X-20": "closed",
    "X-21": "closed",
  };
  const listed = ["X-1", "X-2", "X-3", "X-4", "X-5", "X-6", "X-7", "X-11", "X-12"];
  const lintRepo = (o: Setup = {}) => repo({ say: "S-2", rows, listed, earlier: ["X-20"], ...o });
  const unshown = (r: Repo) => {
    const res = r.hs("lint", "--json");
    const j = JSON.parse(res.out) as { warnings: { rule: string; where: string; message: string }[] };
    return { code: res.code, text: j.warnings.filter((w) => w.rule === "unshown-close").map((w) => `${w.where} ${w.message}`).join("\n") };
  };

  test("it warns, and names each closed item of the running sprint whose row does not say both", () => {
    const { code, text } = unshown(lintRepo());
    for (const id of ["X-1", "X-3", "X-4"]) expect(text).toMatch(word(id));
    expect(code).toBe(0);
  });

  test("it names no item that says both, is open, or was not closed as delivered work, and none outside the running sprint", () => {
    const { text } = unshown(lintRepo());
    expect(text).not.toBe("");
    // X-5 is left out of this: a row may name it as what another was closed for.
    for (const id of ["X-2", "X-6", "X-7", "X-11", "X-12", "X-20", "X-21"]) expect(text).not.toMatch(word(id));
  });

  test("hs lint says the rule by name, and --strict makes it fail", () => {
    const r = lintRepo();
    const plain = r.hs("lint");
    expect(plain.all).toContain("unshown-close");
    expect(plain.code, plain.all).toBe(0);
    const strict = r.hs("lint", "--strict");
    expect(strict.code, strict.all).toBe(1);
  });

  for (const [what, o] of [["without closes_say", { say: undefined }], ["before the named sprint", { say: "S-3" }], ["with no sprint running", { sprint: null }]] as const) {
    test(`${what}, lint does not warn, even under --strict`, () => {
      const r = lintRepo(o);
      expect(unshown(r).text).toBe("");
      const strict = r.hs("lint", "--strict");
      expect(strict.code, strict.all).toBe(0);
    });
  }

  test("after a landing that said both, lint has nothing to say of it under --strict", () => {
    const r = repo({ say: "S-2" });
    lands(r, r.lane("work", ["X-1: a thing", SHOWN, LEFT]));
    expect(r.cell("X-1")).toMatch(said(WORDS));
    const strict = r.hs("lint", "--strict");
    expect(strict.code, strict.all).toBe(0);
  });
});

// Not of the specification above: NS-1008, by the hand that built it.
test("hs verify in a lane says at once what a landing would refuse for its close, passes all the same, and is quiet where nothing would be", () => {
  const r = repo({ say: "S-2" });
  const verify = (at: string) => r.hs("verify", "--root", at);
  const at = (of: Repo, name: string) => JSON.parse(readFileSync(join(of.root, ".git/haystack/lanes.json"), "utf8")).lanes.find((l: { id: string }) => l.id === name).path as string;
  const words = "hs land would refuse this lane: X-1";
  r.lane("bare", ["X-1: a thing"]);
  r.lane("wrong", ["X-1: a thing", SHOWN, "Left: nothing"]);
  r.lane("whole", ["X-1: a thing", SHOWN, LEFT]);
  r.lane("part", ["Towards X-1: a thing"]);
  r.lane("fresh");
  const told = ["bare", "wrong", "whole", "part", "fresh"].map((name) => verify(at(r, name)));
  expect(told.map((v) => [v.code, v.err.includes(words)])).toEqual([[0, true], [0, true], [0, false], [0, false], [0, false]]);
  expect(told[1]!.err).toContain('says "Left: nothing"');
  expect(verify(r.root).err).not.toContain("would refuse");
  // A lane that is a worktree, and not a clone as the small ones are.
  git(r.root, "worktree", "add", "--quiet", "-b", "tree", join(r.root, "..", "tree"));
  git(join(r.root, "..", "tree"), "commit", "--quiet", "--allow-empty", "-m", "X-1: a thing");
  expect(r.hs("lane", "adopt", join(r.root, "..", "tree")).code).toBe(0);
  expect(verify(join(r.root, "..", "tree")).err).toContain(words);
  // Nothing is asked of a close here, so nothing is said.
  const s = repo();
  s.lane("bare", ["X-1: a thing"]);
  expect(s.hs("verify", "--root", at(s, "bare")).err).not.toContain("would refuse");
});
