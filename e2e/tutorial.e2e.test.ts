// docs/tutorial.md is run as a reader would follow it (NS-1102): each file it gives is written, each command run in order, and what it says is printed is
// compared. A line of `…` stands for any lines, and `…` in a line for any words. So the page cannot come to say what hs no longer does.
import { afterAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HOME = join(import.meta.dir, "..");
const top = mkdtempSync(join(tmpdir(), "hs-tutorial-"));
const root = join(top, "shop");
const bin = join(top, "bin");
mkdirSync(root);
mkdirSync(bin);
symlinkSync(join(HOME, "bin/hs"), join(bin, "hs"));
afterAll(() => rmSync(top, { recursive: true, force: true }));
const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, NO_COLOR: "1", HAYSTACK_OFFLINE: "1", HAYSTACK_RUNNER: "local:reader", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@example.com" };
const sh = (line: string) => Bun.spawnSync(["sh", "-c", line], { cwd: root, env, stdin: "ignore" }).stdout.toString().trimEnd();

/** The page's fences: what kind, which file it is (and whether it is added to it), and what it holds. */
const fences = (page: string) => [...page.matchAll(/^```(\w+)(?: (\S+))?( \+)?\n([\s\S]*?)^```$/gm)].map((m) => ({ kind: m[1]!, file: m[2], adds: !!m[3], text: m[4]! }));

/** Whether `said` is what the page shows. */
function shows(page: string, said: string): boolean {
  const pattern = page.split("\n").map((l) => (l === "…" ? "[\\s\\S]*" : l.split("…").map((p) => RegExp.escape(p)).join(".*"))).join("\n");
  return new RegExp(`^${pattern.replaceAll("\n[\\s\\S]*", "(?:\n[\\s\\S]*)?")}$`).test(said);
}

test.skipIf(process.platform === "win32")("the tutorial does what it says, from an empty folder to a kept promise (NS-1102)", () => {
  let ran = 0;
  for (const f of fences(readFileSync(join(HOME, "docs/tutorial.md"), "utf8"))) {
    if (f.file) {
      const path = join(root, f.file);
      mkdirSync(dirname(path), { recursive: true });
      if (f.adds) appendFileSync(path, `\n${f.text}`);
      else writeFileSync(path, f.text);
    } else if (f.kind === "sh") sh(f.text);
    else if (f.kind === "console") {
      for (const part of f.text.split(/^\$ /m).slice(1)) {
        const [command = "", ...lines] = part.trimEnd().split("\n");
        const said = sh(command);
        ran++;
        if (!shows(lines.join("\n"), said)) expect({ command, said }).toEqual({ command, said: lines.join("\n") });
      }
    }
  }
  expect(ran).toBeGreaterThan(12);
}, 60_000);

test("a page that says something else is found out", () => {
  expect(shows("a\n…", "a\nb\nc")).toBe(true);
  expect(shows("a …", "a 12 ms")).toBe(true);
  expect(shows("a\n…", "b\na")).toBe(false);
  expect(shows("a", "a\nb")).toBe(false);
  expect(shows("", "words nobody expected")).toBe(false);
});
