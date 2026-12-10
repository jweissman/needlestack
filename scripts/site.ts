// Builds the docs site (NS-481): the README as the front page, the adoption and idea docs, and one page per command,
// written from the command registry, so a command advertises itself: add a command and it has a page.
//   bun scripts/site.ts                 build into site/ (git-ignored)
//   bun scripts/site.ts --out DIR       somewhere else
// Markdown is rendered by Bun.markdown. A link to a document the site renders becomes a link to its page; any other
// repository link goes to the file on GitHub.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import { GROUPS, manPage, type Command } from "../apps/haystack/src/commands/registry.ts";

const ROOT = join(import.meta.dir, "..");
const REPO = "https://github.com/jweissman/needlestack";

/** The documents the site renders, by repository path: the README, then the adoption path and the ideas. */
export function documents(root = ROOT): string[] {
  const ideas = readdirSync(join(root, "docs/haystack")).filter((f) => f.endsWith(".md")).sort().map((f) => `docs/haystack/${f}`);
  return ["README.md", "docs/adopt.md", "docs/release.md", "docs/configuration.md", ...ideas].filter((p) => existsSync(join(root, p)));
}

/** Where a document's page lives in the site. */
export const pageOf = (doc: string) => (doc === "README.md" ? "index.html" : doc.replace(/\.md$/, ".html"));

/** Rewrites each relative href in a rendered page: to the site's page when it renders that document, else to GitHub. */
export function relink(html: string, doc: string, rendered: Set<string>): string {
  const from = posix.dirname(pageOf(doc));
  return html.replace(/href="([^"#:][^":]*?)(#[^"]*)?"/g, (whole, target: string, hash = "") => {
    if (target.startsWith("/")) return whole;
    const path = posix.normalize(posix.join(posix.dirname(doc), target));
    if (rendered.has(path)) return `href="${posix.relative(from, pageOf(path)) || "."}${hash}"`;
    return `href="${REPO}/blob/main/${path}${hash}"`;
  });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const CSS = `
:root { color-scheme: light dark; --ink: #1d1f23; --soft: #5b616b; --line: #e3e5e8; --bg: #fbfbfa; --code: #f1f1ee; --accent: #a4622a; }
@media (prefers-color-scheme: dark) { :root { --ink: #e7e5df; --soft: #a3a29c; --line: #34363a; --bg: #17181a; --code: #222326; --accent: #e0a066; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.6 -apple-system, "Segoe UI", system-ui, sans-serif; }
header { border-bottom: 1px solid var(--line); }
header nav, main, footer { max-width: 54rem; margin: 0 auto; padding: 0 1.25rem; }
header nav { display: flex; gap: 1.25rem; align-items: baseline; height: 3.25rem; }
header nav a { color: var(--soft); text-decoration: none; }
header nav a.home { color: var(--ink); font-weight: 650; margin-right: auto; }
main { padding-top: 1.5rem; padding-bottom: 3rem; }
h1, h2, h3 { line-height: 1.25; } h1 { font-size: 2rem; } h2 { margin-top: 2.25rem; }
a { color: var(--accent); }
code, pre { font: 0.9em/1.5 ui-monospace, "SF Mono", Menlo, monospace; }
code { background: var(--code); padding: 0.1em 0.3em; border-radius: 3px; }
pre { background: var(--code); padding: 0.9rem 1rem; border-radius: 6px; overflow-x: auto; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; width: 100%; font-size: 0.93em; display: block; overflow-x: auto; }
th, td { text-align: left; border-bottom: 1px solid var(--line); padding: 0.45rem 0.6rem; vertical-align: top; }
video { width: 100%; border-radius: 8px; border: 1px solid var(--line); margin: 0.5rem 0 1rem; }
.group { margin-top: 2rem; } .group p { color: var(--soft); margin-top: -0.5rem; }
dl.commands { display: grid; grid-template-columns: max-content 1fr; gap: 0.35rem 1.25rem; }
dl.commands dt a { font-family: ui-monospace, Menlo, monospace; }
dl.commands dd { margin: 0; color: var(--soft); }
footer { color: var(--soft); font-size: 0.85em; padding-bottom: 2rem; }
`;

function page(title: string, body: string, depth: number, built: string): string {
  const up = depth ? "../".repeat(depth) : "";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><link rel="stylesheet" href="${up}site.css"></head>
<body><header><nav><a class="home" href="${up}index.html">haystack</a><a href="${up}docs/adopt.html">Adopt</a><a href="${up}docs/haystack/README.html">Ideas</a><a href="${up}commands/index.html">Commands</a><a href="${REPO}">GitHub</a></nav></header>
<main>${body}</main>
<footer><p>Built from <a href="${REPO}/commit/${built}">${built}</a> by <code>bun scripts/site.ts</code>. Command pages are written from the command registry.</p></footer>
</body></html>
`;
}

/** The commands' index, by group, from the registry. */
export function commandsIndex(all: readonly Command[]): string {
  const groups = Object.entries(GROUPS).map(([g, about]) => {
    const cmds = all.filter((c) => c.group === g && !c.hidden);
    if (!cmds.length) return "";
    const rows = cmds.map((c) => `<dt><a href="${c.name}.html">hs ${esc(c.name)}</a></dt><dd>${esc(c.summary)}</dd>`).join("");
    return `<section class="group"><h2>${esc(g)}</h2><p>${esc(about)}</p><dl class="commands">${rows}</dl></section>`;
  });
  return `<h1>Commands</h1><p>Every command hs has, from its registry: ${all.filter((c) => !c.hidden).length} of them. <code>hs help all</code> prints the same list; <code>hs help NAME</code> prints a page.</p>${groups.join("")}`;
}

/** One command's page: its man page, as `hs help NAME` prints it. */
export function commandPage(c: Command): string {
  return `<h1>hs ${esc(c.name)}</h1><p>${esc(c.summary)}</p><pre><code>${esc(manPage(c))}</code></pre><p><a href="index.html">All commands</a></p>`;
}

export function build(out: string, root = ROOT): string[] {
  const built = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: root, stdout: "pipe" }).stdout.toString().trim() || "unknown";
  const docs = documents(root);
  const rendered = new Set(docs);
  const written: string[] = [];
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), text);
    written.push(path);
  };
  write("site.css", CSS);
  write(".nojekyll", "");
  for (const doc of docs) {
    let html = relink(Bun.markdown.html(readFileSync(join(root, doc), "utf8")), doc, rendered);
    if (doc === "README.md" && existsSync(join(out, "scene.mp4")))
      html = html.replace("</p>", `</p><video src="scene.mp4" controls muted playsinline loop autoplay></video>`);
    const title = /<h1[^>]*>(.*?)<\/h1>/.exec(html)?.[1]?.replace(/<[^>]+>/g, "") ?? doc;
    write(pageOf(doc), page(doc === "README.md" ? "haystack" : `${title} · haystack`, html, pageOf(doc).split("/").length - 1, built));
  }
  const all = COMMANDS.all;
  write("commands/index.html", page("Commands · haystack", commandsIndex(all), 1, built));
  for (const c of all.filter((x) => !x.hidden)) write(`commands/${c.name}.html`, page(`hs ${c.name} · haystack`, commandPage(c), 1, built));
  return written;
}

if (import.meta.main) {
  const i = process.argv.indexOf("--out");
  const out = i > 0 ? process.argv[i + 1]! : join(ROOT, "site");
  const scene = process.argv.indexOf("--scene");
  if (scene > 0) { mkdirSync(out, { recursive: true }); copyFileSync(process.argv[scene + 1]!, join(out, "scene.mp4")); }
  const files = build(out);
  console.log(`site: ${files.length} files in ${relative(process.cwd(), out) || "."}`);
}
