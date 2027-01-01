import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listedResults, outsideOf, runOutside } from "./outside-tests.ts";
import { judgeProviders } from "./providers.ts";
import { parseAtlas } from "./atlas.ts";

const HS = join(import.meta.dir, "../../../bin/hs.ts");
const FRONT = join(import.meta.dir, "../../../bin/hs");
const hs = (root: string, ...words: string[]) => {
  const p = Bun.spawnSync(["bun", Bun.file(HS).size ? HS : FRONT, ...words], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), all: p.stdout.toString() + p.stderr.toString() };
};
const git = (root: string, ...words: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...words], { cwd: root });

// A language that hs has no word of: a test is a line "NAME = yes", one that fails "NAME = no", one switched off "#NAME".
const TOOL = `
case "$1" in
list)
  printf '{"schema":1,"revision":"%s","tests":[' "$(git rev-parse HEAD)"
  sep=""
  for f in tests/*.toy; do
    while read -r name _ _; do
      off=false; case "$name" in "#"*) off=true; name="\${name#?}";; esac
      printf '%s{"file":"%s","name":"%s","disabled":%s}' "$sep" "$f" "$name" "$off"; sep=","
    done < "$f"
  done
  printf ']}';;
run)
  [ -f "$2" ] || { echo "no $2" >&2; exit 2; }
  bad=0
  echo '<testsuites><testsuite name="toy">'
  while read -r name _ how; do
    case "$name" in "#"*) echo "<testcase name=\\"\${name#?}\\"><skipped/></testcase>"; continue;; esac
    if [ "$how" = no ]; then bad=1; echo "<testcase name=\\"$name\\"><failure message=\\"it said no\\"/></testcase>"; else echo "<testcase name=\\"$name\\"/>"; fi
  done < "$2"
  echo '</testsuite></testsuites>'
  exit $bad;;
esac
`;
const PINS = ["a cart can be empty → tests/cart.toy › empty"];
const atlasOf = (pins: string[]) => `# Atlas\n\n## I. Shop\n\n- \`cart\` Cart\n${pins.map((p) => `  - pin: ${p}\n`).join("")}`;

describe("a language hs has no word of", () => {
  let root: string;
  const write = (file: string, text: string) => writeFileSync(join(root, file), text);
  const commit = () => (git(root, "add", "-A"), git(root, "commit", "-qm", "x"));
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "hs-toy-"));
    for (const d of ["tests", "tools", "docs"]) mkdirSync(join(root, d));
    write("tools/toy.sh", TOOL);
    write("tests/cart.toy", "empty = yes\nfull = yes\n#later = yes\n");
    write("docs/atlas.md", atlasOf(PINS));
    write("docs/register.md", "# Register\n\n| ID | What | State | Capability |\n| --- | --- | --- | --- |\n| T-1 | Carts can be shared | open | cart |\n");
    write(".haystack", '[register]\nsources = ["docs/register.md"]\n\n[atlas]\nsource = "docs/atlas.md"\n\n[provider.toy]\ncommand = "sh tools/toy.sh list"\nrun = "sh tools/toy.sh run"\ninputs = ["tests/**", "tools/toy.sh"]\n');
    git(root, "init", "-q");
    commit();
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("a promise names a test that a provider lists: hs verify knows the name, and hs check runs it", () => {
    const verify = hs(root, "verify");
    expect([verify.code, verify.all]).toEqual([0, expect.any(String)]);
    const check = hs(root, "check");
    expect([check.code, check.all.includes("1 toy file of tests")]).toEqual([0, true]);
  }, 30_000);

  test("one that fails is named with what it said, and a name that the list has not, or has switched off, proves nothing", () => {
    write("tests/cart.toy", "empty = no\nfull = yes\n#later = yes\n");
    commit();
    const red = hs(root, "check");
    expect([red.code, red.all.includes("it said no")]).toEqual([1, true]);
    write("tests/cart.toy", "empty = yes\nfull = yes\n#later = yes\n");
    write("docs/atlas.md", atlasOf(["it can wait → tests/cart.toy › later", "it can fly → tests/cart.toy › flies"]));
    commit();
    const wrong = hs(root, "verify");
    expect(wrong.code).toBe(1);
    expect(wrong.all).toContain("flies");
    expect(wrong.all).toContain("later");
    write("docs/atlas.md", atlasOf(PINS));
    commit();
  }, 30_000);

  test("hs provider check tries the list and the run before they are relied on", () => {
    const said = JSON.parse(hs(root, "provider", "check", "--name", "toy", "--no-worktree", "--json").out) as { outcome: string; checks: { rule: string; verdict: string }[] };
    expect([said.outcome, ...said.checks.filter((c) => ["tests", "run"].includes(c.rule)).map((c) => `${c.rule} ${c.verdict}`)]).toEqual(["holds", "tests holds", "run holds"]);
    const bare = JSON.parse(hs(root, "provider", "check", "--command", "sh tools/toy.sh list", "--no-worktree", "--json").out) as typeof said;
    expect(bare.checks.find((c) => c.rule === "run")?.verdict).toBe("fails");
  }, 30_000);

  test("a run is believed only where it ended as its report says, and the file is data to the shell", async () => {
    const tests = new Map([["empty", { disabled: false }], ["full", { disabled: false }]]);
    const run = (command: string, file = "tests/cart.toy") => runOutside(root, file, { run: command, tests });
    const report = (...names: string[]) => `printf '%s' '${names.map((n) => `<testcase name="${n}"/>`).join("")}'`;
    write("tools/a.sh", `${report("empty", "full")}; exit 3`);
    write("tools/b.sh", report("empty"));
    write("tools/c.sh", "echo all good");
    write("tools/d.sh", report("empty", "full"));
    expect((await run("sh tools/a.sh")).problem).toContain("exited 3, and its report has no failure");
    expect((await run("sh tools/b.sh")).problem).toContain("said nothing of full");
    expect((await run("sh tools/c.sh")).problem).toContain("reported no test");
    expect((await run("sh tools/d.sh", "x; touch broken; $(touch broken)")).tests).toEqual({ empty: "passed", full: "passed" });
    expect(await Bun.file(join(root, "broken")).exists()).toBe(false);
  });
});

test("a report's names are matched whatever the tool puts in the suite, the class or the name", () => {
  const listed = new Map(["CartTest > empty", "Cart > adds > one", "plain", "Cart > cases"].map((n) => [n, {}]));
  const { tests, whys, strays } = listedResults(
    `<testsuites name="all"><testsuite name="Cart"><testsuite name="adds"><testcase name="one"/></testsuite>
     <testcase name="cases[1]"/><testcase name="cases[2]"><failure>boom &lt;here&gt;
at line 3</failure></testcase></testsuite><testsuite name="x"><testcase classname="com.shop.CartTest" name="empty"><skipped/></testcase><testcase name="plain"/><testcase name="other"/></testsuite></testsuites>`,
    listed,
  );
  expect({ ...tests }).toEqual({ "Cart > adds > one": "passed", "Cart > cases": "failed", "CartTest > empty": "skipped", plain: "passed", "x > other": "passed" });
  expect({ ...whys }).toEqual({ "Cart > cases": "boom <here>" });
  expect(strays).toEqual(["other"]);
});

test("a list with nothing to run it, of a file hs runs itself, or that another provider has too, is a fault", () => {
  const { atlas } = parseAtlas("## I. World\n- `travel` Travel\n", "a.md");
  const REV = "5bd1e2c54ed8f03eb62f8c95370e4168a20c820c";
  const given = (name: string, ...tests: object[]) => ({ name, failed: "", text: JSON.stringify({ schema: 1, revision: REV, tests }) });
  const faults = (run: boolean, ...outputs: ReturnType<typeof given>[]) =>
    judgeProviders("/nowhere", outputs as never, REV, atlas, new Set(), { provider: Object.fromEntries(outputs.map((o) => [o.name, { command: "x", ...(run ? { run: "y" } : {}) }])) }, false).flatMap((r) => r.faults.filter((f) => !f.includes("does not exist")));
  const one = { file: "a.toy", name: "x" };
  expect(faults(true, given("a", one))).toEqual([]);
  expect(faults(false, given("a", one))).toEqual(["provider a: it lists tests, and [provider.a] has no run to run them with"]);
  expect(faults(true, given("a", { file: "a.test.ts", name: "x" }))).toEqual(["provider a: tests: hs reads and runs a.test.ts itself, so no provider lists its tests"]);
  expect(faults(true, given("a", one), given("b", one))).toEqual(["provider b: a lists the tests of a.toy too; a file has one owner"]);
  expect(faults(true, given("a", one, one, { file: "a.toy" }, { file: "../b.toy", name: "x" }))).toEqual(["provider a: tests: a.toy › x is listed twice", "provider a: tests[2] needs a file and a name", "provider a: tests: ../b.toy is outside the repository"]);
  expect(outsideOf([{ provider: "a", tests: [one] }], { provider: { a: {} } }).size).toBe(0);
});
