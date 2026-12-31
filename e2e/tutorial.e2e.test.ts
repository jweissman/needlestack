// docs/tutorial.md and docs/getting-started.md are run as a reader would follow them (NS-1102): each file it gives is written, each command run in order, and what it says is printed is
// compared. A line of `…` stands for any lines, and `…` in a line for any words. So the page cannot come to say what hs no longer does.
import { afterAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HOME = join(import.meta.dir, "..");
const top = mkdtempSync(join(tmpdir(), "hs-tutorial-"));
const bin = join(top, "bin");
mkdirSync(bin);
symlinkSync(join(HOME, "bin/hs"), join(bin, "hs"));
afterAll(() => rmSync(top, { recursive: true, force: true }));
const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, NO_COLOR: "1", HAYSTACK_OFFLINE: "1", HAYSTACK_LANES: "", HAYSTACK_RUNNER: "local:reader", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@example.com" };
const sh = (root: string, line: string) => Bun.spawnSync(["sh", "-c", line], { cwd: root, env, stdin: "ignore" }).stdout.toString().trimEnd();

/** The page's fences: what kind, which file it is (and whether it is added to it), and what it holds. */
const fences = (page: string) => [...page.matchAll(/^```(\w+)(?: (\S+))?( \+)?\n([\s\S]*?)^```$/gm)].map((m) => ({ kind: m[1]!, file: m[2], adds: !!m[3], text: m[4]! }));

/** Whether `said` is what the page shows. */
function shows(page: string, said: string): boolean {
  const pattern = page.split("\n").map((l) => (l === "…" ? "[\\s\\S]*" : l.split("…").map((p) => RegExp.escape(p)).join(".*"))).join("\n");
  return new RegExp(`^${pattern.replaceAll("\n[\\s\\S]*", "(?:\n[\\s\\S]*)?")}$`).test(said);
}

/** A page as a reader sees it does not show what stands beside a fence's opening, so the line above has to name the file. */
function unnamed(page: string): string[] {
  const text = readFileSync(join(HOME, page), "utf8");
  return [...text.matchAll(/([^\n]*)\n+```\w+ (\S+)[^\n]*\n/g)].filter(([, above, file]) => !above!.includes(`\`${file}\``)).map(([, , file]) => `${page}: ${file}`);
}

/** Follows a page in a folder of its own, and says how many commands it ran. */
function follow(page: string, folder: string): number {
  const root = join(top, folder, folder);
  mkdirSync(root, { recursive: true });
  let ran = 0;
  for (const f of fences(readFileSync(join(HOME, page), "utf8"))) {
    if (f.file) {
      const path = join(root, f.file);
      mkdirSync(dirname(path), { recursive: true });
      if (f.adds) appendFileSync(path, `\n${f.text}`);
      else writeFileSync(path, f.text);
    } else if (f.kind === "sh") sh(root, f.text);
    else if (f.kind === "console") {
      for (const part of f.text.split(/^\$ /m).slice(1)) {
        const [command = "", ...lines] = part.trimEnd().split("\n");
        const said = sh(root, command);
        ran++;
        if (!shows(lines.join("\n"), said)) expect({ command, said }).toEqual({ command, said: lines.join("\n") });
      }
    }
  }
  return ran;
}

test.skipIf(process.platform === "win32")("the tutorial does what it says, from an empty folder to a kept promise (NS-1102)", () => {
  expect(follow("docs/tutorial.md", "shop")).toBeGreaterThan(12);
}, 60_000);

test.skipIf(process.platform === "win32")("getting started does what it says, from a list and a test to a change that landed (NS-1102)", () => {
  expect(follow("docs/getting-started.md", "paint")).toBeGreaterThan(5);
  // The manual goes on from there.
  expect(follow("docs/manual.md", "paint")).toBeGreaterThan(15);
}, 60_000);

test("a page that says something else is found out", () => {
  expect(shows("a\n…", "a\nb\nc")).toBe(true);
  expect(shows("a …", "a 12 ms")).toBe(true);
  expect(shows("a\n…", "b\na")).toBe(false);
  expect(shows("a", "a\nb")).toBe(false);
  expect(shows("", "words nobody expected")).toBe(false);
});

test("each file a page asks for is named where a reader sees it (NS-1108)", () => {
  expect(["docs/tutorial.md", "docs/getting-started.md", "docs/manual.md"].flatMap(unnamed)).toEqual([]);
});
