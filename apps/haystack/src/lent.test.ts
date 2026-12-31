// A working tree that has read nothing itself answers from what another tree of the clone accepted (NS-1082).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectProviders } from "./providers.ts";

const CLI = join(import.meta.dir, "cli.ts");
let dir: string, main: string;
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_RUNNER: "local:scene" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const items = (...ids: string[]) => writeFileSync(join(main, "list.txt"), ids.join("\n"));
const commit = (what: string) => (git(main, "add", "."), git(main, "commit", "-qm", what));
const tree = (name: string, at = "HEAD") => (git(main, "worktree", "add", "-q", "--detach", join(dir, name), at), join(dir, name));

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-lent-")));
  main = join(dir, "main");
  Bun.spawnSync(["git", "init", "-q", "-b", "main", main]);
  writeFileSync(join(main, "atlas.md"), "## I. World\n- `travel` Travel\n");
  // What it prints is made from list.txt, and it fails in a tree without the file that is not in git, as a checkout not yet set up does.
  writeFileSync(join(main, "provide.sh"), `test -f ready || { echo "Error: not set up" >&2; exit 1; }\nrow=$(sed 's/.*/{"id":"&","what":"about &","state":"open","kind":"defect","pri":"P2","capability":"travel"}/' list.txt | paste -sd, -)\nprintf '{"schema":1,"revision":"%s","items":[%s],"pins":[]}' "$(git rev-parse HEAD)" "$row"\n`);
  writeFileSync(join(main, ".gitignore"), "ready\n");
  writeFileSync(join(main, ".haystack"), 'atlas = "atlas.md"\n[register]\nsources = ["provider:specs"]\n[provider.specs]\ncommand = "sh provide.sh"\ninputs = ["list.txt", "provide.sh"]\n');
  writeFileSync(join(main, "ready"), "");
  items("MG-1");
  commit("one");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a tree just made knows what the tree beside it accepted at the same commit, and says nothing of it; its own verify still reads here", () => {
  const fresh = tree("fresh");
  expect(selectProviders(fresh, ["specs"])[0]).toMatchObject({ basis: "unavailable", why: "never run" });
  expect(hs(main, "verify").code).toBe(0);
  const here = hs(fresh, "show", "MG-1");
  expect(here).toMatchObject({ code: 0, err: "" });
  expect(here.out).toBe(hs(main, "show", "MG-1").out);
  expect(hs(fresh, "stats").out).toContain("1 open");
  // A gate is of the tree it runs in: this one is not set up, and nothing is lent to it.
  const gate = hs(fresh, "verify");
  expect(gate.code).not.toBe(0);
  expect(gate.out + gate.err).toContain("not set up");
  // Nor does its own faulty run take away what was lent.
  expect(hs(fresh, "show", "MG-1").code).toBe(0);
  // A question of the tables runs the provider, which fails here: the lent items answer, beside why.
  const rows = hs(fresh, "list", "items", "--where", "id=MG-1");
  expect(rows.out).toContain("about MG-1");
  expect(rows.out).toContain("not set up");
  expect(rows.out).toContain("provider specs: as accepted at ");
  // --pure reads nothing kept anywhere.
  expect(hs(fresh, "show", "MG-1", "--pure").code).not.toBe(0);
}, 60_000);

test("where the files differ, the answer says whose it is and as of when; this commit's reading comes before a newer one of another", () => {
  const first = git(main, "rev-parse", "HEAD").stdout.toString().trim();
  const side = tree("side"); // reads at the first commit
  writeFileSync(join(side, "ready"), "");
  expect(hs(side, "verify").code).toBe(0);
  items("MG-1", "MG-2");
  commit("two");
  expect(hs(main, "verify").code).toBe(0);
  const old = tree("old", first);
  expect(selectProviders(old, ["specs"])[0]).toMatchObject({ basis: "provisional", from: side });
  const newer = tree("newer");
  expect(selectProviders(newer, ["specs"])[0]).toMatchObject({ basis: "provisional", from: main });
  expect(selectProviders(newer, ["specs"])[0]!.result!.items!.map((i) => i.id)).toEqual(["MG-1", "MG-2"]);
  writeFileSync(join(newer, "list.txt"), "MG-1\nMG-2\nMG-3");
  const said = hs(newer, "show", "MG-2");
  expect(said.code).toBe(0);
  expect(said.err).toContain(`(specs: as ${main} read it, at `);
  expect(said.err).toContain("its files are not the same here");
  // A page that was kept says it as the page that was made did (NS-1093).
  const [made, kept] = [hs(newer), hs(newer)];
  expect(made.err).toContain(`(specs: as ${main} read it, at `);
  expect(kept).toEqual(made);
  // Once it has read for itself, that is what it shows.
  writeFileSync(join(newer, "ready"), "");
  expect(hs(newer, "verify").code).toBe(0);
  expect(selectProviders(newer, ["specs"])[0]).toMatchObject({ basis: "accepted" });
  expect(hs(newer, "show", "MG-3")).toMatchObject({ code: 0, err: "" });
}, 60_000);
