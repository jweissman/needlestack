// NS-940: a small shop, a change to it, and which specs must run after that change, worked out by hand and not by any command
// (docs/decisions/2026-12-25-one-change-one-answer.md, point 2). A spec must run when the change reaches it and its last pass no longer
// covers the files as they are. One the change does not reach, whose recorded run does not hold either, is said apart: left out, it would be
// taken for proved (NS-884). One that never ran and that the change does not reach is in neither: nothing is claimed of it.
//
// And which claims are proved after it (NS-890). A claim is proved when each test it names passed on the files as they are, whatever was committed since.
// It is judged for the named test and not for its file: a file passes though the test was renamed or skipped, and then proves nothing.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HS = join(import.meta.dir, "../../bin/hs");

const spec = (tests: string[], head = "", body = "expect(1).toBe(1);") =>
  `import { expect, test } from "bun:test";\n${head}${tests.map((t) => `test(${JSON.stringify(t)}, () => { ${body} });\n`).join("")}`;

const FILES: Record<string, string> = {
  "src/price.ts": "export const price = 40;\n",
  "src/basket.ts": 'import { price } from "./price.ts";\nexport const basket = () => price * 2;\n',
  "src/label.ts": 'export const label = "pear";\n',
  "src/scale.ts": "export const scale = 1;\n",
  "src/late.ts": "export const late = 1;\n",
  "data/rates.json": '{ "vat": 20 }\n',
  "docs/guide.md": "# Guide\n",
  "test/price.test.ts": spec(["a price is in cents"], 'import { price } from "../src/price.ts";\n', "expect(price).toBeGreaterThan(0);"),
  // Reaches price.ts through basket.ts.
  "test/basket.test.ts": spec(["a basket adds up"], 'import { basket } from "../src/basket.ts";\n', "expect(basket()).toBeGreaterThan(0);"),
  // Two claims rest on this one, and one of the two proofs of a third.
  "test/label.test.ts": spec(["a label is short", "a label is plain"], 'import { label } from "../src/label.ts";\n', "expect(label.length).toBeGreaterThan(0);"),
  // Reads its data as it runs: no import says so.
  "test/rates.test.ts": spec(["a rate is a number"], 'import { readFileSync } from "node:fs";\n', 'expect(JSON.parse(readFileSync("data/rates.json", "utf8")).vat).toBeNumber();'),
  // Its last run failed.
  "test/scale.test.ts": spec(["a scale is true"], 'import { scale } from "../src/scale.ts";\n', "expect(scale).toBe(2);"),
  // Never run here: what is known of it is its imports.
  "test/late.test.ts": spec(["a late one is late"], 'import { late } from "../src/late.ts";\n', "expect(late).toBeGreaterThan(0);"),
  "register.md": "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| S-1 | the till is slow | defect | open | P2 | till |\n",
  "atlas.md": `# Atlas

## The shop

- \`till\` The till
  - pin: a price is in cents → test/price.test.ts › a price is in cents
  - pin: a basket adds up → test/basket.test.ts › a basket adds up
  - pin: a rate is a number → test/rates.test.ts › a rate is a number
  - pin: a receipt is right → test/price.test.ts › a price is in cents; test/label.test.ts › a label is short
- \`shelf\` The shelf
  - pin: a label is short → test/label.test.ts › a label is short
  - pin: a label is plain → test/label.test.ts › a label is plain
  - pin: a scale is true → test/scale.test.ts › a scale is true
  - pin: a late one is late → test/late.test.ts › a late one is late
`,
  ".haystack": '[register]\nsources = ["register.md"]\n\n[atlas]\nsource = "atlas.md"\n',
};
const LISTS = spec(["a rate is a number"], 'import { readdirSync } from "node:fs";\n', 'expect(readdirSync("data").length).toBeGreaterThan(0);');
const NEVER_RUN = "test/late.test.ts";

export interface Case {
  /** What is done to the shop, in words, and done. */
  name: string;
  change: (shop: Shop) => unknown;
  /** The base given to a command that takes one; without it, the trunk. */
  base?: string;
  /** The specs the change makes run again. Undefined: hs cannot know, and must say so. */
  due?: string[];
  /** The specs it does not reach that must run all the same, beside the one that failed last time. */
  apart?: string[];
  /** The claims it leaves with no proof, beside the one whose test failed and the one whose test never ran. */
  unproved?: string[];
  /** The claims that do not hold. Without it, the one whose test failed on these files. */
  broken?: string[];
}

export const CLAIMS = ["a price is in cents", "a basket adds up", "a rate is a number", "a receipt is right", "a label is short", "a label is plain", "a scale is true", "a late one is late"];
/** Not proved whatever the change: its test failed, or never ran. */
export const NEVER = ["a scale is true", "a late one is late"];

/** It failed on these very files, so every answer names it, apart, until the change reaches it. */
export const RED = "test/scale.test.ts";

/** The cases of the decision, with their answers. */
export const CASES: Case[] = [
  { name: "nothing changed; one spec failed last time and one never ran", change: () => {}, due: [] },
  { name: "a file a spec reads as it runs", change: (s) => s.write("data/rates.json", '{ "vat": 21 }\n'), due: ["test/rates.test.ts"], unproved: ["a rate is a number"] },
  { name: "a file imported at one remove; a claim of two proofs keeps the one that still holds", change: (s) => s.write("src/price.ts", "export const price = 41;\n"), due: ["test/basket.test.ts", "test/price.test.ts"], unproved: ["a price is in cents", "a basket adds up", "a receipt is right"] },
  { name: "a file that only a spec with no record imports", change: (s) => s.write("src/late.ts", "export const late = 2;\n"), due: ["test/late.test.ts"] },
  { name: "a commit of documents", change: (s) => (s.write("docs/guide.md", "# Guide, again\n"), s.commit("Say it better")), due: [] },
  { name: "a file of the spec that failed last time", change: (s) => s.write("src/scale.ts", "export const scale = 2;\n"), due: ["test/scale.test.ts"], broken: [] },
  { name: "a file under a spec that two claims share", change: (s) => s.write("src/label.ts", 'export const label = "plum";\n'), due: ["test/label.test.ts"], unproved: ["a label is short", "a label is plain", "a receipt is right"] },
  {
    name: "a base that is not the trunk: only what came after it", base: "part-one",
    change: (s) => (s.git("checkout", "-qb", "work"), s.write("src/price.ts", "export const price = 42;\n"), s.commit("Part one"), s.git("branch", "part-one"), s.write("src/label.ts", 'export const label = "fig";\n'), s.commit("Part two")),
    due: ["test/label.test.ts"], apart: ["test/basket.test.ts", "test/price.test.ts"],
    unproved: CLAIMS.filter((c) => c !== "a rate is a number"),
  },
  {
    // The new file is in the trunk's answer to "what is new", and came before this base: the spec that lists the folder is due, but not for this change.
    name: "a base after a file that was added to a folder a spec lists", base: "part-one",
    change: async (s) => (s.write("test/rates.test.ts", LISTS), await s.hs("proofs", "run", "test/rates.test.ts"), s.git("checkout", "-qb", "work"), s.write("data/more.json", "{}\n"), s.commit("Part one"), s.git("branch", "part-one"), s.write("docs/guide.md", "# Guide, more\n"), s.commit("Part two")),
    due: [], apart: ["test/rates.test.ts"], unproved: ["a rate is a number"],
  },
  {
    name: "a claim's test renamed", change: (s) => s.label(`test("a label is flat"`), due: ["test/label.test.ts"],
    unproved: ["a label is short", "a label is plain", "a receipt is right"], broken: ["a label is plain", "a scale is true"],
  },
  {
    // Its file passes: the other claims on it are proved, and nothing is due.
    name: "a claim's test skipped, and its file run again", change: async (s) => (s.label(`test.skip("a label is plain"`), await s.hs("proofs", "run", "test/label.test.ts")), due: [],
    unproved: ["a label is plain"], broken: ["a label is plain", "a scale is true"],
  },
  {
    // Only the run knows that it was skipped. It did not fail either.
    name: "a claim's test that skips itself as it runs", change: async (s) => (s.label(`test.skipIf(label.length > 0)("a label is plain"`), await s.hs("proofs", "run", "test/label.test.ts")), due: [],
    unproved: ["a label is plain"],
  },
  {
    name: "a feature map that could not be read",
    change: (s) => (s.write(".haystack", '[register]\nsources = ["register.md"]\n\n[atlas]\nsource = "provider:map"\n\n[provider.map]\ncommand = "false"\n'), s.write("src/price.ts", "export const price = 43;\n")),
  },
];

export class Shop {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), "hs-one-answer-")));
  write(path: string, text: string): void {
    mkdirSync(dirname(join(this.root, path)), { recursive: true });
    writeFileSync(join(this.root, path), text);
  }
  /** The label's spec, with its second test begun this way. */
  label(second: string): void {
    this.write("test/label.test.ts", FILES["test/label.test.ts"]!.replace('test("a label is plain"', second));
  }
  git(...args: string[]): void {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: this.root, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    if (r.exitCode) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  }
  commit(subject: string): void {
    this.git("add", "-A");
    this.git("commit", "-qm", subject);
  }
  async hs(...args: string[]): Promise<{ code: number; out: string; err: string }> {
    const p = Bun.spawn([process.execPath, HS, "--root", this.root, ...args], { cwd: this.root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", CI: "", HAYSTACK_OFFLINE: "1" } });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out, err };
  }
  /** The shop as it stands before a change: every spec run once at the trunk, but the one that never was. */
  static async open(): Promise<Shop> {
    const shop = new Shop();
    for (const [path, text] of Object.entries(FILES)) shop.write(path, text);
    shop.git("init", "-q", "-b", "main");
    shop.commit("The shop");
    shop.git("update-ref", "refs/remotes/origin/main", "HEAD");
    await Bun.sleep(5); // what is written before a run is older than it
    await shop.hs("proofs", "run", ...Object.keys(FILES).filter((f) => f.endsWith(".test.ts") && f !== NEVER_RUN));
    return shop;
  }
  close(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** Nine items, one in each state, and the words a register may have for them. */
export const NINE = `| id | what | kind | state | pri | capability |
|---|---|---|---|---|---|
| S-1 | the till is slow | defect | open | P2 | till |
| S-2 | the till is wrong | defect | in-progress | P1 | till |
| S-3 | a till that prints | feature | open | P2 | till |
| S-4 | an old fault | defect | closed | P1 | till |
| S-5 | a fault set aside | defect | held | P3 | shelf |
| S-6 | not worth it | defect | wontfix | P3 | shelf |
| S-7 | a shelf held with string | debt | open | P3 | shelf |
| S-8 | a fault of no place | defect | open | P0 | |
| S-9 | a taller shelf | requirement | blocked | P2 | shelf |
`;
/** Work somebody has begun is open. What is on hold is neither open nor closed. */
export const COUNTED = {
  open: ["S-1", "S-2", "S-3", "S-7", "S-8"], active: ["S-2"], held: ["S-5", "S-9"], closed: ["S-4", "S-6"],
  defects: { open: ["S-1", "S-2", "S-8"], held: 1, closed: 2 }, features: { open: ["S-3"], held: 1, closed: 0 },
  of: { till: { all: ["S-1", "S-2", "S-3", "S-4"], open: ["S-1", "S-2", "S-3"], says: "4 items name it: 3 open (1 urgent defect) · 1 closed" }, shelf: { all: ["S-5", "S-6", "S-7", "S-9"], open: ["S-7"], says: "4 items name it: 1 open · 2 held · 1 closed" } },
};
