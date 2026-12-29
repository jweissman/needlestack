// hs info (NS-936): one entry on an item, an epic, a capability or a word of ours, each line with its source.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
const made: string[] = [];
let root: string;
const make = () => {
  made.push((root = mkdtempSync(join(tmpdir(), "hs-info-"))));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  return root;
};
const put = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=a@b", "-c", "user.name=a", ...a], { cwd: root });
const hs = (...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const entry = (...a: string[]) => JSON.parse(hs("info", ...a, "--json").out).entries;

beforeAll(() => {
  make();
  put(".haystack", '[register]\nsources = ["r.md"]\n[atlas]\nsource = "map.md"\n[epic.light]\nabout = "everything that shines"\nwhere = "capability = lamp"\n');
  put("map.md", "# Map\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → lamp.test.ts › `lights`\n- `gate` The garden gate\n");
  put("lamp.test.ts", 'import { test } from "bun:test";\ntest("lights", () => {});\n');
  const rows = Array.from({ length: 12 }, (_, n) => `| A-${n + 1} | lamp thing number ${n + 1} | defect | open | P2 | lamp |  |`);
  put("r.md", `# R\n\n| ID | What | Kind | State | Pri | Capability | Initiative |\n| --- | --- | --- | --- | --- | --- | --- |\n| I-1 | light the house | initiative | open | P1 |  |  |\n${rows.join("\n")}\n`);
  git("add", "-A");
  git("commit", "-qm", "A-1: the lamp");
});
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("an item's entry says what it is, where it stands, what it is in, its proof and what happened, each with where to open it", () => {
  const r = hs("info", "a-1");
  expect(r.code).toBe(0);
  expect(r.out).toStartWith("INFO  ");
  for (const s of ["A-1 · an item", "lamp thing number 1  (r.md:", "open · P2 defect  (r.md:", "capability lamp  (hs info capability lamp)", "it lights  (map.md:", "A-1: the lamp", "hs register show A-1 --why", "hs context A-1"]) expect(r.out).toContain(s);
}, 60_000);

test("an epic and a capability list what belongs to them; a long list is cut and --all has it whole", () => {
  const short = hs("info", "light").out;
  expect(short).toContain("an epic");
  expect(short).toContain("everything that shines  (.haystack [epic.light])");
  expect(short).toMatch(/0% delivered: 0 of 12 closed · 12 open/);
  expect(short).toContain("more: hs info epic light --all");
  expect(short.split("\n").length).toBeLessThan(30);
  const all = hs("info", "light", "--all").out;
  expect(all).toContain("A-12 open");
  expect(all).not.toContain("more: hs info");
  expect(hs("info", "lamp").out).toContain("The lamp  (map.md:");
  expect(entry("lamp")[0]).toMatchObject({ kind: "capability", name: "lamp" });
  expect(entry("lamp")[0].belongs).toHaveLength(12);
  expect(entry("I-1")).toMatchObject([{ kind: "epic", name: "I-1" }]);
}, 60_000);

test("a name with two meanings shows both and says how to pick; a kind before it picks", () => {
  const r = hs("info", "gate");
  expect(r.code).toBe(0);
  expect(r.out).toContain('"gate" means 2 things here.');
  expect(r.out).toContain("  hs info capability gate\n  hs info word gate");
  expect(entry("word", "gate")).toMatchObject([{ kind: "word" }]);
  expect(entry("capability", "gate")).toMatchObject([{ kind: "capability" }]);
}, 60_000);

test("every command an entry offers is one hs answers", () => {
  for (const name of ["A-1", "light", "lamp", "word pin", "word debt", "word held", "word lane", "word epic", "word register", "word defect"]) {
    for (const e of entry(...name.split(" ")))
      for (const more of e.more) {
        const words = (more.match(/"[^"]*"|\S+/g) as string[]).map((w) => w.replaceAll('"', ""));
        expect([more, hs(...words).code]).toEqual([more, 0]);
      }
  }
}, 120_000);

test("an unknown name is refused by name with the nearest, never answered with an empty entry", () => {
  const r = hs("info", "lmap");
  expect([r.code, r.out]).toEqual([1, ""]);
  expect(r.err).toContain('called "lmap"');
  expect(r.err).toContain("hs info lamp");
  expect(hs("info", "capability", "A-1").code).toBe(1);
  expect(hs("info", "land").err).toContain("land is a command: hs help land");
  expect(entry(".haystack")).toMatchObject([{ kind: "file", name: ".haystack" }]);
  expect(hs("info", ".git/HEAD").err).toContain(".git/HEAD is a file here: hs context .git/HEAD"); // one that git does not keep
  expect(hs("info")).toMatchObject({ code: 0, out: expect.stringContaining("hs info NAME") });
  expect(hs("info", "A-1", "--bogus").code).toBe(2);
}, 60_000);

test("in an empty repository a word still has an entry and an id does not", () => {
  make();
  expect(hs("info", "epic").out).toContain("none here yet");
  expect(hs("info", "A-1")).toMatchObject({ code: 1, out: "" });
}, 60_000);

test("the pins a provider gives are a capability's proof as those in the map are, and a commit is found however old it is (NS-1001)", () => {
  const was = root;
  make();
  put(".haystack", '[provider.own]\ncommand = "sh own.sh"\ninputs = ["own.json"]\n\n[register]\nsources = ["provider:own"]\n\n[atlas]\nsource = "provider:own"\n\n[gate.verify]\nrequires = ["lint"]\n');
  const pin = (id: string, claim: string) => ({ id, capability: "lamp", claim, proofs: [{ file: "lamp.test.ts", test: claim }], holds: true });
  put("own.json", `"items":${JSON.stringify([{ id: "A-1", what: "the lamp smokes", kind: "defect", state: "open", capability: "lamp" }])},"capabilities":${JSON.stringify([{ id: "lamp", title: "The lamp", path: ["House"] }])},"pins":${JSON.stringify([pin("P-1", "it lights"), pin("P-2", "it goes out")])}`);
  put("own.sh", `printf '{"schema":1,"revision":"%s",%s}' "$(git rev-parse HEAD)" "$(cat own.json)"\n`);
  put("lamp.test.ts", 'import { test } from "bun:test";\ntest("it lights", () => {});\ntest("it goes out", () => {});\n');
  git("add", "-A");
  git("commit", "-qm", "A-1: trim the wick");
  // A thousand commits later, made in one go.
  const later = Array.from({ length: 1001 }, (_, i) => `commit refs/heads/main\ncommitter a <a@b> ${1_800_000_000 + i} +0000\ndata 5\nother\n${i ? "" : "from refs/heads/main^0\n"}\n`).join("");
  expect(Bun.spawnSync(["git", "fast-import", "--quiet"], { cwd: root, stdin: Buffer.from(later) }).exitCode).toBe(0);
  const passed = hs("verify", "--foreground");
  expect([passed.code, passed.out + passed.err]).toEqual([0, expect.any(String)]);

  const [lamp] = entry("capability", "lamp");
  expect(lamp.proof.map((l: any) => [l.text, l.source])).toEqual([["2 pins", "hs readiness lamp pins"], ["it lights", "hs pins P-1"], ["it goes out", "hs pins P-2"]]);
  expect(entry("word", "pin")[0].stands[0].text).toBe("here: 2 declared");
  expect(lamp.lately.map((l: any) => l.text.slice(11))).toEqual(["A-1: trim the wick"]);
  expect(entry("A-1")[0].lately).toHaveLength(1);
  root = was;
}, 60_000);
