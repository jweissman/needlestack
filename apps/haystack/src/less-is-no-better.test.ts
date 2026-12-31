// Take something away from a repository that fails, and it must not pass for it (NS-1144): what hs could not read is no proof that nothing is wrong. This one is
// wrong in four ways. Each of its files is lost, emptied, cut short, and broken at every line; what then holds is a silent wrong answer.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { runGate } from "./gate.ts";
import { memoScope } from "./gitmemo.ts";
import { loadHandlers } from "./handlers.ts";
import { collecting } from "./observation.ts";
import type { RunContext } from "./run-context.ts";

loadHandlers();
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const row = (id: string, what: string, pri: string) => `| ${id} | ${what} | defect | open | ${pri} | sums |\n`;
const HEAD = "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n";
const SOUND: Record<string, string> = {
  ".haystack": `[register]
sources = ["docs/bugs.md", "docs/later.md"]
[atlas]
source = "docs/atlas.md"
[ratchet.lines]
command = "wc -l < src/sum.ts"
compare = "nonincreasing"
baseline = "ratchets/lines.json"
[boundary.layers]
modules = { core = "src/core/**", ui = "src/ui/**" }
allow = { core = [], ui = ["core"] }
baseline = "ratchets/layers.json"
[gate.ship]
requires = ["lint", "pins", "ratchets", "boundaries", "register: no open P0"]
`,
  "docs/bugs.md": `# Bugs\n\nWhat is wrong.\n\n${HEAD}${row("A-1", "one", "P2")}${row("A-2", "two", "P2")}${row("A-3", "three", "P2")}`,
  "docs/later.md": `# Later\n\n${HEAD}${row("A-4", "four", "P3")}`,
  "docs/atlas.md": "# Atlas\n\n## Shop\n\n- `sums` Adding up\n  - pin: adds two → src/sum.test.ts › `adds two`\n  - pin: adds none → tests/test_sum.py › test_none\n",
  "src/sum.ts": "export const sum = 1;\n",
  "src/sum.test.ts": 'import { expect, test } from "bun:test";\ntest("adds two", () => {\n  expect(1).toBe(1);\n});\n',
  "tests/test_sum.py": "def test_none():\n    assert True\n",
  "src/core/a.ts": "export const a = 1;\n",
  "src/ui/b.ts": 'import { a } from "../core/a";\nexport const b = a;\n',
  "ratchets/lines.json": '{ "value": 1 }\n',
  "ratchets/layers.json": '{ "violations": [], "knot": {} }\n',
};
/** What is wrong, the requirement that must say so, and the line whose loss is an edit like any other: with it gone, that is not wrong any more. */
const WRONG: Record<string, { file: string; from: string; to: string; itself: RegExp }> = {
  "register: no open P0": { file: "docs/bugs.md", from: "| three | defect | open | P2", to: "| three | defect | open | P0", itself: /A-3/ },
  pins: { file: "docs/atlas.md", from: "`adds two`", to: "`adds three`", itself: /adds three/ },
  ratchets: { file: "src/sum.ts", from: "sum = 1;\n", to: "sum = 1;\nexport const more = 2;\n", itself: /sum\b.*=|more/ },
  boundaries: { file: "src/core/a.ts", from: "export", to: 'import { b } from "../ui/b";\nexport', itself: /ui\/b/ },
};

type Damage = { how: string; text: string | undefined; lost: string };
function* damagesOf(file: string, text: string): Generator<Damage> {
  const lines = text.split("\n");
  const all = (l: string[]) => l.join("\n");
  yield { how: "the file is gone", text: undefined, lost: text };
  yield { how: "the file is empty", text: "", lost: text };
  for (let i = 0; i < lines.length - 1; i++) {
    const at = `at line ${i + 1}`;
    if (i) yield { how: `cut short ${at}`, text: all(lines.slice(0, i)), lost: all(lines.slice(i)) };
    yield { how: `without the line ${at}`, text: all(lines.toSpliced(i, 1)), lost: lines[i]! };
    for (const [name, put] of [["a blank line", ""], ["a line of words", "ask about these"], ["a heading", "## More"], ["a conflict", "<<<<<<< HEAD\n=======\n>>>>>>> theirs"], ["a code fence", "```"], ["a comment", "<!--"]] as const)
      if (!/\.tsx?$|\.py$/.test(file)) // in code these are only code that does not run
      yield { how: `${name} ${at}`, text: all(lines.toSpliced(i, 0, put)), lost: "" };
  }
}

/** The files in a repository of their own, and what the gate says of them: the requirements that hold, or the message it broke with. */
function world(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "hs-less-"));
  made.push(root);
  const put = (f: string, text?: string) => (text === undefined ? rmSync(join(root, f)) : (mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), text)));
  for (const [f, text] of Object.entries(files)) put(f, text);
  for (const argv of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "all"]]) Bun.spawnSync(["git", ...argv], { cwd: root });
  const judged = () =>
    memoScope(async () => {
      const ctx = collecting<RunContext>({ root, runner: "test", revision: "abc1234", config: await readHaystackConfig(root), fresh: true });
      return (await runGate(ctx, "ship", { keep: false })).requirements.filter((r) => r.outcome === "holds").map((r) => r.requirement);
    }).catch((e: Error) => e.message);
  return { put, judged };
}

test("a sound repository holds, and one wrong in four ways is told each of them", async () => {
  expect(await world(SOUND).judged()).toEqual(["lint", "pins", "ratchets", "boundaries", "register: no open P0"]);
  expect(await world(broken()).judged()).toEqual(["lint"]);
});

const broken = () => Object.values(WRONG).reduce((files, w) => ({ ...files, [w.file]: files[w.file]!.replace(w.from, w.to) }), SOUND);

test("whatever is lost of a file, nothing that was wrong holds for it, or what stops hs names the file (NS-1144)", async () => {
  const files = broken();
  const { put, judged } = world(files);
  const wrong: string[] = [];
  let tried = 0;
  for (const [f, text] of Object.entries(files)) {
    if (f === ".haystack") continue; // what is asked for is a person's to change, and a landing refuses less of it
    for (const d of damagesOf(f, text)) {
      put(f, d.text);
      tried++;
      const holds = await judged();
      put(f, text);
      if (typeof holds === "string") {
        if (!holds.includes(f)) wrong.push(`${f}, ${d.how}: stopped without its name: ${holds}`);
        continue;
      }
      // Each requirement by itself: a gate need not ask for lint beside it.
      for (const [rule, w] of Object.entries(WRONG)) if (holds.includes(rule) && !w.itself.test(d.lost)) wrong.push(`${f}, ${d.how}: ${rule} holds`);
    }
  }
  expect(tried).toBeGreaterThan(150);
  expect(wrong).toEqual([]);
}, 120_000);
