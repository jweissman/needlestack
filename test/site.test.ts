// NS-481: the docs site and the terminal scene, without ffmpeg or the network.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import { build, commandsIndex, documents, pageOf, relink } from "../scripts/site.ts";
import { cut, frames, played, printed, spans, svg } from "../scripts/scene.ts";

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

test("the scene keeps colour, bounds what it shows, and its screens never outgrow the terminal (NS-485)", () => {
  expect(spans("\x1b[32mok\x1b[0m done")).toEqual([{ text: "ok", fg: "#7bd88f" }, { text: " done" }]);
  const kept = printed("1\n2\n3\n4\n5\n6\n\n", 3).map((l) => l.map((x) => x.text).join(""));
  expect(kept).toEqual(["1", "2", "  … (4 more lines)"]);
  expect(cut([{ text: "x".repeat(200) }]).reduce((n, x) => n + x.text.length, 0)).toBeLessThanOrEqual(104);
  const shots = frames([{ say: "# a caption" }, { run: "hs stats", output: [[{ text: "two" }]] }]);
  expect(shots.length).toBeGreaterThan(3);
  expect(shots.at(-1)!.lines.at(-1)!.map((x) => x.text).join("")).toContain("$ ▌");
  expect(shots.some((f) => f.lines.some((l) => l.some((x) => x.text === "two")))).toBe(true);
  expect(svg([[{ text: "a <b> & c" }]])).toContain("a &lt;b&gt; &amp; c");
});

test("the recorded story runs, and what the README quotes of it is what hs prints (NS-948)", () => {
  const work = mkdtempSync(join(tmpdir(), "scene-story-"));
  try {
    const said = played(work).flatMap((s) => (s.output ?? []).map((l) => l.map((x) => x.text).join("").trimEnd()));
    const readme = readFileSync(join(import.meta.dir, "../README.md"), "utf8");
    const story = readme.slice(readme.indexOf("## From a complaint"), readme.indexOf("## Every day"));
    const quoted = [...story.matchAll(/```console\n([\s\S]*?)```/g)].flatMap((m) => m[1]!.split("\n")).filter((l) => l.trim() && !l.startsWith("$ ") && !/run in [\d.]+ s/.test(l));
    expect(quoted.length).toBeGreaterThan(8);
    expect(quoted.filter((l) => !said.includes(l.trimEnd()))).toEqual([]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 60_000);

test("the homepage links to the pages in the order they are read, and shows the recording only when present (NS-1108)", () => {
  const out = mkdtempSync(join(tmpdir(), "site-demo-"));
  try {
    build(out);
    const home = () => readFileSync(join(out, "index.html"), "utf8");
    // NS-1108: the pages in the order they are read, each made and each linked from the first.
    for (const page of ["tutorial", "getting-started", "manual", "specification", "adopt"]) {
      expect(home()).toContain(`href="docs/${page}.html"`);
      expect(readFileSync(join(out, `docs/${page}.html`), "utf8")).toContain("<h1");
    }
    expect(home()).toContain('href="docs/adopt.html#try-landing-with-your-existing-check"');
    expect(readFileSync(join(out, "docs/adopt.html"), "utf8")).toContain('id="try-landing-with-your-existing-check"');
    expect(home()).not.toContain("<video");
    writeFileSync(join(out, "scene.mp4"), "");
    build(out);
    const video = home().match(/<video[^>]*>/)?.[0];
    expect(video).toContain("controls");
    expect(video).not.toContain("autoplay");
    expect(home()).toContain('<source src="scene.mp4" type="video/mp4">');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
