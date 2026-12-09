import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { idIndex, linkify, linkScheme } from "./links.ts";

const HS = join(import.meta.dir, "../../../bin/hs");

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "hs-links-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["docs/register.md"]\n`);
  writeFileSync(
    join(root, "docs/register.md"),
    "# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n| KS-1 | First | defect | open | P1 |\n| KS-2 | Second, after KS-1 | requirement | open | P2 |\n",
  );
  return root;
}

const hs = (root: string, env: Record<string, string>, ...args: string[]) =>
  Bun.spawnSync(["bun", HS, "--root", root, ...args], { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" }).stdout.toString();

test("the index knows each id's source and line, from the register's own rows", () => {
  const index = idIndex(fixture());
  expect(index.get("KS-1")).toEqual({ source: "docs/register.md", line: 5 });
  expect(index.get("KS-2")).toEqual({ source: "docs/register.md", line: 6 });
  expect(index.size).toBe(2);
});

test("linkify wraps ids the register holds as OSC 8 links to their row; other id-shaped words and linked text stay as they are", () => {
  const root = fixture();
  const out = linkify("KS-2 needs KS-1; UTF-8 is not an item", root, idIndex(root));
  expect(out).toContain(`\x1b]8;;vscode://file${join(root, "docs/register.md")}:6\x1b\\KS-2\x1b]8;;\x1b\\`);
  expect(out).toContain(`:5\x1b\\KS-1\x1b]8;;\x1b\\`);
  expect(out).toContain(" UTF-8 is not an item");
  expect(linkify(out, root, idIndex(root))).toBe(out);
  expect(linkify("KS-1", root, idIndex(root), "cursor")).toStartWith("\x1b]8;;cursor://file/");
});

test("links only on a terminal: --json and piped output stay plain; HAYSTACK_LINKS=off turns them off, =on forces them, a word names the scheme", () => {
  expect(linkScheme(false, {}, true)).toBe("vscode");
  expect(linkScheme(true, {}, true)).toBeUndefined();
  expect(linkScheme(false, {}, false)).toBeUndefined();
  expect(linkScheme(false, { HAYSTACK_LINKS: "off" }, true)).toBeUndefined();
  expect(linkScheme(false, { HAYSTACK_LINKS: "on" }, false)).toBe("vscode");
  expect(linkScheme(false, { HAYSTACK_LINKS: "cursor" }, true)).toBe("cursor");
});

test("hs register prints linked ids when asked, plain ones when piped, and --json never holds an escape", () => {
  const root = fixture();
  expect(hs(root, { HAYSTACK_LINKS: "on" }, "register")).toContain(`\x1b]8;;vscode://file${join(root, "docs/register.md")}:5\x1b\\KS-1`);
  const piped = hs(root, { HAYSTACK_LINKS: "" }, "register");
  expect(piped).toContain("KS-1");
  expect(piped).not.toContain("\x1b]8;");
  expect(hs(root, { HAYSTACK_LINKS: "on" }, "register", "--json")).not.toContain("\x1b");
});
