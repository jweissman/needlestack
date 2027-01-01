// NS-327: the vocabulary (docs/design/2026-12-11-vocabulary.md): removes, lane add/remove, bare status, repository aliases, decisions, synonyms, --grep.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");

function repo(haystack = "", files: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-vocab-")));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n${haystack}`);
  writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| T-1 | one apple | defect | open | P1 |\n| T-2 | two pears | defect | open | P2 |\n");
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  git("add", ".");
  git("commit", "-qm", "base");
  return root;
}
const hs = (root: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env: { ...process.env, NO_COLOR: "1", HAYSTACK_RUNNER: "local:test" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const haystack = (root: string) => readFileSync(join(root, ".haystack"), "utf8");

const CHECKS = `
[pin.p1]
command = "true"

[ratchet.r1]
command = "echo 1"
compare = "nonincreasing"
baseline = "ratchets/r1.json"

[measure.m1]
command = "echo 2"

[pin.keep]
command = "true"
`;

test("pin, ratchet and measure remove: a dry run unless --apply, the reverse of add", () => {
  const root = repo(CHECKS);
  for (const [kind, name] of [["pin", "p1"], ["ratchet", "r1"], ["measure", "m1"]] as const) {
    const dry = hs(root, kind === "measure" ? kind : `${kind}s`, "remove", name);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain(`dry run: remove ${kind} ${name}`);
    expect(haystack(root)).toContain(`[${kind}.${name}]`);
    const done = hs(root, kind === "measure" ? kind : `${kind}s`, "remove", name, "--apply");
    expect(done.code).toBe(0);
    expect(haystack(root)).not.toContain(`[${kind}.${name}]`);
  }
  expect(haystack(root)).toContain("[pin.keep]");
  expect(haystack(root)).not.toContain("baseline");
});

test("a ratchet's baseline file is left and named", () => {
  const root = repo(CHECKS, { "ratchets/r1.json": "{}" });
  expect(hs(root, "ratchets", "remove", "r1").out).toContain("ratchets/r1.json is left in place");
  hs(root, "ratchets", "remove", "r1", "--apply");
  expect(readFileSync(join(root, "ratchets/r1.json"), "utf8")).toBe("{}");
});

test("remove refuses what a gate requires by name, and names the gate", () => {
  const root = repo(`${CHECKS}\n[gate.ship]\nrequires = ["pin:p1", "ratchet:r1", "measure:m1 < 5"]\n`);
  for (const [kind, name] of [["pin", "p1"], ["ratchet", "r1"], ["measure", "m1"]] as const) {
    const r = hs(root, kind === "measure" ? kind : `${kind}s`, "remove", name, "--apply");
    expect(r.code).toBe(2);
    expect(r.err).toContain("gate ship requires");
    expect(haystack(root)).toContain(`[${kind}.${name}]`);
  }
  expect(hs(root, "pins", "remove", "nope").err).toContain("no pin nope");
});

test("hs status is bare hs; the old and new words for lanes both run", () => {
  const root = repo();
  const bare = hs(root);
  const status = hs(root, "status");
  expect(status.code).toBe(0);
  expect(status.out).toBe(bare.out);
  expect(hs(root, "help", "all").out).toContain("hs (or hs status)");
  expect(hs(root, "help", "all").out).not.toMatch(/^ +status\s/m);
  // lane add / lane remove are the names; new and rm still run.
  const help = hs(root, "help", "lane").out;
  expect(help).toContain("lane add ID");
  expect(help).toContain("lane remove ID");
  expect(help).not.toMatch(/lane (new|rm)\b/);
  const alpha = join(root, "..", `alpha-${Date.now()}`);
  const made = hs(root, "lane", "add", "alpha", "--path", alpha);
  expect(made.code).toBe(0);
  expect(hs(root, "lane", "ls").out).toContain("alpha");
  Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-q", "--allow-empty", "-m", "work"], { cwd: alpha });
  const gone = hs(root, "lane", "rm", "alpha");
  expect(gone.out).toContain("removed lane alpha; branch lane/alpha is still there, with 1 commit that main does not have"); // NS-1121
  expect(hs(root, "help", "pin").out).toMatch(/^pin — a claim [^]*test\/basket.test.ts › [^]*hs pins shows yours$/m);
  const again = hs(root, "lane", "new", "beta", "--path", join(root, "..", `beta-${Date.now()}`));
  expect(again.code).toBe(0);
  expect(hs(root, "lane", "remove", "beta").out).toContain("removed lane beta");
});

const ALIASES = `\n[alias]\nmorning = "stats sprint"\nreg = "register --state open"\n`;

test("a repository alias runs its target with the alias's args, then the user's", () => {
  const root = repo(ALIASES);
  expect(hs(root, "morning").out).toBe(hs(root, "stats", "sprint").out);
  const r = hs(root, "reg", "--json");
  expect(r.code).toBe(0);
  expect(JSON.parse(r.out).items).toHaveLength(2);
  expect(hs(root, "reg", "--grep", "pears", "--json").out).toContain("T-2");
  expect(JSON.parse(hs(root, "reg", "--grep", "pears", "--json").out).items).toHaveLength(1);
});

test("hs help lists the repository's aliases in a short section", () => {
  const out = hs(repo(ALIASES), "help").out;
  expect(out).toContain("this repository's own words");
  expect(out).toContain("morning     = hs stats sprint");
  expect(hs(repo(), "help").out).not.toContain("this repository's own words");
});

test("lint refuses an alias that shadows a command or a support task, or points at nothing or at another alias", () => {
  const root = repo(`\n[support.deploy]\ncommand = "true"\n\n[alias]\nverify = "stats"\ndeploy = "stats"\nnowhere = "frobnicate now"\nloop = "morning"\nmorning = "stats attention"\nok = "stats"\n`);
  const r = hs(root, "lint");
  expect(r.code).toBe(1);
  expect(r.out).toContain("shadows the built-in command verify");
  expect(r.out).toContain("shadows the support task deploy");
  expect(r.out).toContain("which is not an hs command");
  expect(r.out).toContain("points at another alias (morning)");
  expect(r.out).not.toContain("ok:");
});

test("hs decisions lists the records newest first, with what each supersedes; one shows in full", () => {
  const root = repo("", {
    "docs/decisions/2026-11-01-old.md": "# 2026-11-01: the old way\n\n_Status: decision record._\n",
    "docs/decisions/2026-12-01-new.md": "# 2026-12-01: the new way\n\n_Status: decision record. It supersedes NS-75 (pal modules) and the old way._\n",
  });
  // The front page is dates and titles; --all has what each supersedes, and the file's name (NS-766).
  const front = hs(root, "decisions").out;
  expect(front.indexOf("2026-12-01  the new way")).toBeLessThan(front.indexOf("2026-11-01  the old way"));
  expect(front).toContain("1 of them replace an earlier one");
  expect(hs(root, "decisions", "supersedes").out).toContain("the new way → NS-75");
  const out = hs(root, "decisions", "--all").out;
  expect(out.indexOf("the new way")).toBeLessThan(out.indexOf("the old way"));
  expect(out).toContain("2026-12-01  the new way  (supersedes NS-75 (pal modules) and the old way)");
  const j = JSON.parse(hs(root, "decisions", "--json").out);
  expect(j.decisions.map((d: { name: string }) => d.name)).toEqual(["2026-12-01-new", "2026-11-01-old"]);
  expect(j.decisions[1].supersedes).toBeUndefined();
  expect(hs(root, "decisions", "--grep", "^2026-11", "--json").out).not.toContain("new.md");
  expect(hs(root, "decisions", "2026-11-01").out).toContain("# 2026-11-01: the old way");
  expect(hs(root, "decisions", "2026-12-01-new").out).toContain("It supersedes");
  expect(hs(root, "decisions", "nope").code).toBe(2);
  expect(hs(root, "help", "decide").out).toContain("hs decisions");
  expect(hs(root, "help", "decisions").out).toContain("hs decide");
});

test("--grep filters the lists, and --match is its synonym", () => {
  const root = repo("", { "docs/notes.md": "" });
  expect(JSON.parse(hs(root, "register", "--grep", "APPLE", "--json").out).items.map((i: { id: string }) => i.id)).toEqual(["T-1"]);
  expect(JSON.parse(hs(root, "register", "--match", "T-2", "--json").out).items.map((i: { id: string }) => i.id)).toEqual(["T-2"]);
  expect(hs(root, "register", "--grep", "pears", "--where", "pri = P1", "--json").out).toContain('"items": []');
  expect(hs(root, "pins", "--match", "zzz").code).toBe(0);
});

test("a search of the pins reads their claims, and one that finds nothing does not say that there are none", () => {
  const root = repo(`\n[atlas]\nsource = "atlas.md"\n\n[ratchet.lines]\ncommand = "echo 1"\n`, { "atlas.md": "# Atlas\n\n## A\n\n- `lamp` The lamp\n  - pin: the lamp's glow is steady → lamp.test.ts › glows\n", "lamp.test.ts": 'test("glows", () => {});\n' });
  expect(hs(root, "pins", "--grep", "lamp's glow").out).toContain("the-lamp-s-glow-is-steady");
  for (const [list, all] of [["pins", "1 pins"], ["ratchets", "1 ratchets"]] as const) {
    expect(hs(root, list, "--grep", "e").out).toContain(all);
    const none = hs(root, list, "--grep", "zzz").out;
    expect(none).toContain("matches zzz");
    expect(none).not.toMatch(/no pins here|no ratchets declared/);
  }
});
