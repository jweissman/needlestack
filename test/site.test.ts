// NS-481: the docs site and the terminal scene, without ffmpeg or the network.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import { build, commandsIndex, documents, pageOf, relink } from "../scripts/site.ts";
import { frames, plain, screen, svg } from "../scripts/scene.ts";

test("every listed command has a page and a line in the index: a command advertises itself", () => {
  const out = mkdtempSync(join(tmpdir(), "site-"));
  const files = build(out);
  const listed = COMMANDS.all.filter((c) => !c.hidden);
  for (const c of listed) expect(files).toContain(`commands/${c.name}.html`);
  const index = commandsIndex(COMMANDS.all);
  for (const c of listed) expect(index).toContain(`href="${c.name}.html"`);
  expect(readFileSync(join(out, "commands/verify.html"), "utf8")).toContain("hs verify —");
  expect(existsSync(join(out, "index.html"))).toBe(true);
  expect(existsSync(join(out, ".nojekyll"))).toBe(true);
});

test("a link to a rendered document goes to its page; any other repository link goes to GitHub", () => {
  const rendered = new Set(["README.md", "docs/adopt.md", "docs/haystack/pins.md"]);
  const html = relink('<a href="docs/adopt.md#start">a</a> <a href="docs/register.md">r</a> <a href="https://x.dev">x</a> <a href="#top">t</a>', "README.md", rendered);
  expect(html).toContain('href="docs/adopt.html#start"');
  expect(html).toContain('href="https://github.com/jweissman/needlestack/blob/main/docs/register.md"');
  expect(html).toContain('href="https://x.dev"');
  expect(html).toContain('href="#top"');
  expect(relink('<a href="pins.md">p</a> <a href="../adopt.md">a</a>', "docs/haystack/ratchets.md", rendered)).toBe('<a href="pins.html">p</a> <a href="../adopt.html">a</a>');
  expect(pageOf("README.md")).toBe("index.html");
  expect(documents()).toContain("README.md");
});

test("the scene keeps output plain and short, and its screens never outgrow the terminal", () => {
  expect(plain("\x1b[32mok\x1b[0m\tdone\n\n", 5)).toEqual(["ok  done"]);
  expect(plain("1\n2\n3\n4\n5\n6", 3)).toEqual(["1", "2", "  … (4 more lines)"]);
  expect(screen(Array.from({ length: 50 }, (_, i) => `${i}`)).length).toBe(30);
  expect(screen(["x".repeat(200)])[0]!.length).toBe(100);
  const shots = frames([{ type: "hs stats", output: ["one", "two"] }]);
  expect(shots.at(-1)!.lines.at(-1)).toContain("$ ▌");
  expect(shots.some((s) => s.lines.includes("two"))).toBe(true);
  expect(svg(["a <b> & c"])).toContain("a &lt;b&gt; &amp; c");
});
