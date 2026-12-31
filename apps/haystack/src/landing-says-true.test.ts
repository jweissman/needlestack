// What a third stranger met (S-59): a landing that closed an item on a test that is not there, ran none of the repository's checks and said nothing of it, took a
// lane's commits in another name, and foretold a landing that was then refused.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { discover, propose } from "./init.ts";
import { land } from "./land.ts";
import { renderLanding } from "./landing-record.ts";
import { newLane } from "./lanes.ts";
import type { RunContext } from "./run-context.ts";

setDefaultTimeout(60_000);
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).stdout.toString().trim();
const put = (root: string, files: Record<string, string>, message?: string) => {
  for (const [f, text] of Object.entries(files)) mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), text);
  if (message) git(root, "add", "-A"), git(root, "commit", "-qm", message);
};
const LIST = "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| B-1 | one | defect | open | P1 |\n| B-2 | two | defect | open | P2 |\n";
function repo(config: Partial<HaystackConfig> = {}): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-true-")));
  made.push(root, `${root}.lanes`);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Pat Example");
  git(root, "config", "user.email", "pat@example.com");
  put(root, { "bugs.md": LIST, "test/f.test.js": 'test("is there", () => {});\ntest("is off", { skip: true }, () => {});\n' }, "all");
  return { root, runner: "test", revision: "test", config: { register: { sources: ["bugs.md"] }, support: { test: { command: "true", permissions: ["repository:read"] } }, ...config } };
}
const landing = async (ctx: RunContext, message: string) => {
  const lane = await newLane(ctx.root, `l${made.length}-${git(ctx.root, "rev-list", "--count", "HEAD")}`);
  put(lane.path, { "a.txt": `${message}\n` }, message);
  return { lane, l: await land(ctx, [lane.id]) };
};

test("an item is not closed by a test that is not there or is switched off: it stays open, and the landing says why", async () => {
  const ctx = repo();
  for (const [shown, why] of [["test/nowhere.test.js › no such", "there is no test/nowhere.test.js"], ["test/f.test.js › no such", "declares no test of that name"], ["test/f.test.js › is off", "that test is switched off"]] as const) {
    const { l } = await landing(ctx, `B-1: tidy\n\nShown-by: ${shown}\nLeft: none`);
    expect([l.status, l.closed]).toEqual(["landed", []]);
    expect(renderLanding(l)).toMatch(/B-1 stays open: it says "Shown-by: /);
    expect(renderLanding(l)).toContain(why);
  }
  expect(readFileSync(join(ctx.root, "bugs.md"), "utf8")).toBe(LIST);
  expect((await landing(ctx, "B-1: done\n\nShown-by: test/f.test.js › is there\nLeft: none")).l.closed).toEqual(["B-1"]);
  expect((await landing(ctx, "B-2: done\n\nShown-by: ran it by hand, and it printed 3\nLeft: none")).l.closed).toEqual(["B-2"]); // other words are taken as they are
});

test("a landing whose gate asks for none of the checks that are declared says so, also where a pin's command ran", async () => {
  const ctx = repo({ support: { "check-script": { command: "false", permissions: ["repository:read"] } } });
  expect(renderLanding((await landing(ctx, "one")).l)).toContain('no test ran: the gate asks for lint, pins, ratchets, boundaries, which read and run nothing of yours. In .haystack, add "repo:check-script" to [gate.land] requires');
  const pinned = { ...ctx, config: { ...ctx.config, pin: { smoke: { command: "true", description: "s" } } } as HaystackConfig };
  expect(renderLanding((await landing(pinned, "two")).l)).toContain('the gate runs none of the checks you declare. In .haystack, add "repo:check-script"');
});

test("hs init has a landing run make check where that is all there is", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-true-")));
  made.push(root);
  git(root, "init", "-q", "-b", "main");
  put(root, { Makefile: "check:\n\tcargo test --offline -q\n", "TODO.md": "- [ ] T-1 one\n- [ ] T-2 two\n", "Cargo.toml": '[package]\nname = "x"\nversion = "0.1.0"\n' });
  // Called check-script where hs has a command check, as it has when all its commands are loaded.
  expect(propose(await discover(root))).toMatch(/requires = \["lint", "pins", "ratchets", "boundaries", "repo:check(-script)?"\]/);
});

test("a lane's commits are in the name the repository has set, not in the machine's", async () => {
  const ctx = repo();
  const lane = await newLane(ctx.root, "who");
  expect(lane.kind).toBe("clone");
  expect([git(lane.path, "config", "user.name"), git(lane.path, "config", "user.email")]).toEqual(["Pat Example", "pat@example.com"]);
});

test("a dry run says that the landing would be refused while main has uncommitted changes; and a lane says where to land from", async () => {
  const ctx = repo();
  const lane = await newLane(ctx.root, "soon");
  put(lane.path, { "a.txt": "a\n" }, "a");
  put(ctx.root, { "bugs.md": `${LIST}| B-3 | three | defect | open | P3 |\n` });
  for (const root of [ctx.root, lane.path]) expect(renderLanding(await land({ ...ctx, root }, [root === lane.path ? "lane/soon" : "soon"], { dryRun: true }))).toContain("but not yet: main has uncommitted changes (bugs.md)");
  await expect(land({ ...ctx, root: lane.path }, ["soon"])).rejects.toThrow(`cd ${ctx.root}, then hs land soon`);
});
