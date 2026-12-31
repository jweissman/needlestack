// hs site (NS-481, NS-461): the docs site, built to a directory or served live and read-only on 127.0.0.1.
// The documents are rendered by Bun.markdown; a link to a document the site renders becomes a link to its page, any other
// repository link goes to the file on GitHub. Command pages are written from the command registry. The live pages
// (status, sprint, landing, lanes, register) run the commands' own code in this process, never a spawned hs, and
// everything they print is escaped: register text is untrusted.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { FAMILIES, booleanFlags, manPage, type Call, type Command, type Registry } from "./commands/registry.ts";
import { context, options } from "./commands/kit.ts";
import { answer } from "./report.ts";
import { gitText } from "./git.ts";

const REPO = "https://github.com/jweissman/needlestack";

/** The documents the site renders, by repository path: the README, then the pages in the order they are read, and the ideas. */
export function documents(root: string): string[] {
  const ideas = (existsSync(join(root, "docs/haystack")) ? readdirSync(join(root, "docs/haystack")) : []).filter((f) => f.endsWith(".md")).sort().map((f) => `docs/haystack/${f}`);
  return ["README.md", "docs/tutorial.md", "docs/getting-started.md", "docs/manual.md", "docs/specification.md", "docs/adopt.md", "docs/release.md", "docs/configuration.md", ...ideas].filter((p) => existsSync(join(root, p)));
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

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Preserve links to Markdown headings when moving a document off GitHub. */
function headingIds(html: string): string {
  const used = new Set<string>();
  return html.replace(/<h([1-6])>(.*?)<\/h\1>/g, (_, level: string, content: string) => {
    const base = content.replace(/<[^>]*>|&(?:amp|lt|gt|quot|apos|#\d+);/g, "")
      .toLowerCase().trim().replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, "").replace(/\s/g, "-");
    let id = base;
    for (let suffix = 1; used.has(id); suffix++) id = `${base}-${suffix}`;
    used.add(id);
    return `<h${level} id="${id}">${content}</h${level}>`;
  });
}

const CSS = `
:root { color-scheme: light dark; --ink: #1d1f23; --soft: #5b616b; --line: #e3e5e8; --bg: #fbfbfa; --code: #f1f1ee; --accent: #a4622a; }
@media (prefers-color-scheme: dark) { :root { --ink: #e7e5df; --soft: #a3a29c; --line: #34363a; --bg: #17181a; --code: #222326; --accent: #e0a066; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.6 -apple-system, "Segoe UI", system-ui, sans-serif; }
header { border-bottom: 1px solid var(--line); }
header nav, main, footer { max-width: 54rem; margin: 0 auto; padding: 0 1.25rem; }
header nav { display: flex; gap: 1.25rem; align-items: baseline; min-height: 3.25rem; flex-wrap: wrap; }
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
figure.demo { margin: 1.5rem 0; }
figure.demo figcaption { color: var(--soft); }
video { display: block; width: 100%; aspect-ratio: 16 / 9; border-radius: 8px; border: 1px solid var(--line); margin: 0.5rem 0; background: #0f1012; }
.group { margin-top: 2rem; } .group p { color: var(--soft); margin-top: -0.5rem; }
dl.commands { display: grid; grid-template-columns: max-content 1fr; gap: 0.35rem 1.25rem; }
dl.commands dt a { font-family: ui-monospace, Menlo, monospace; }
dl.commands dd { margin: 0; color: var(--soft); }
footer { color: var(--soft); font-size: 0.85em; padding-bottom: 2rem; }
`;

/** Where a page sits: a built file (relative links, GitHub in the header) or a live one (absolute links, the repository's name). */
interface Frame {
  built: string;
  live?: { name: string; refresh?: boolean };
}

/** The live pages, in the header's order. */
const LIVE_PAGES = [["/", "Status"], ["/sprint", "Sprint"], ["/landing", "Landing"], ["/lanes", "Lanes"], ["/register", "Register"], ["/code", "Code"], ["/reports", "Reports"], ["/index.html", "About"], ["/docs/adopt.html", "Adopt"], ["/docs/haystack/README.html", "Ideas"], ["/commands/index.html", "Commands"]] as const;

function page(title: string, body: string, depth: number, frame: Frame): string {
  const up = depth ? "../".repeat(depth) : "";
  const { live } = frame;
  const nav = live
    ? `<a class="home" href="/">${esc(live.name)}</a>${LIVE_PAGES.slice(1).map(([href, label]) => `<a href="${href}">${label}</a>`).join("")}`
    : `<a class="home" href="${up}index.html">haystack</a><a href="${up}docs/tutorial.html">Tutorial</a><a href="${up}docs/getting-started.html">Getting started</a><a href="${up}docs/manual.html">Manual</a><a href="${up}commands/index.html">Commands</a><a href="${up}docs/haystack/README.html">Ideas</a><a href="${REPO}">GitHub</a>`;
  const foot = live
    ? `Live and read-only: <code>hs site --serve</code> on 127.0.0.1, rendered from the working tree at each request.`
    : `Built from <a href="${REPO}/commit/${frame.built}">${frame.built}</a> by <code>hs site</code>. Command pages are written from the command registry.`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${live?.refresh ? `<meta http-equiv="refresh" content="30">` : ""}
<title>${esc(title)}</title><link rel="stylesheet" href="${live ? "/" : up}site.css"></head>
<body><header><nav>${nav}</nav></header>
<main>${body}</main>
<footer><p>${foot}</p></footer>
</body></html>
`;
}

/** The commands' index, by family, from the registry. */
export function commandsIndex(all: readonly Command[]): string {
  const groups = Object.entries(FAMILIES).map(([g, about]) => {
    const cmds = all.filter((c) => c.family === g && !c.hidden);
    if (!cmds.length) return "";
    const rows = cmds.map((c) => `<dt><a href="${c.name}.html">hs ${esc(c.name)}</a></dt><dd>${esc(c.summary)}</dd>`).join("");
    return `<section class="group"><h2>${esc(g)}</h2><p>${esc(about)}</p><dl class="commands">${rows}</dl></section>`;
  });
  return `<h1>Commands</h1><p>Every command hs has, from its registry: ${all.filter((c) => !c.hidden).length} of them. <code>hs help all</code> prints the same list; <code>hs help NAME</code> prints a page.</p>${groups.join("")}`;
}

/** One command's page: its man page, as `hs help NAME` prints it. */
export function commandPage(c: Command, commands: Registry): string {
  return `<h1>hs ${esc(c.name)}</h1><p>${esc(c.summary)}</p><pre><code>${esc(manPage(c, commands))}</code></pre><p><a href="index.html">All commands</a></p>`;
}

const gitHead = (root: string) => gitText(root, "rev-parse", "--short", "HEAD") || "unknown";

/** Every static page of the site, by path: the documents, the command index and one page per listed command. */
/** The registry comes from the caller (Call.commands), so this module need not import the index that lists it. */
export function pages(root: string, commands: Registry, opts: { live?: string; scene?: boolean } = {}): Map<string, string> {
  const frame: Frame = { built: opts.live ? "" : gitHead(root), ...(opts.live ? { live: { name: opts.live } } : {}) };
  const docs = documents(root);
  const rendered = new Set(docs);
  const out = new Map<string, string>();
  out.set("site.css", CSS);
  for (const doc of docs) {
    let html = relink(headingIds(Bun.markdown.html(readFileSync(join(root, doc), "utf8"))), doc, rendered);
    if (doc === "README.md" && opts.scene) html = html.replace(/(<h2[^>]*>From a complaint to a kept promise<\/h2>)/, `$1<figure class="demo">
<video controls playsinline preload="metadata" aria-label="Terminal recording: a bug is filed, fixed, proved and closed"><source src="scene.mp4" type="video/mp4"></video>
<figcaption>Silent terminal recording, on the example shop. A bug is written down, listed, fixed, proved and closed; later a renamed test breaks the promise, and hs verify names it.</figcaption>
</figure>`);
    const title = /<h1[^>]*>(.*?)<\/h1>/.exec(html)?.[1]?.replace(/<[^>]+>/g, "") ?? doc;
    out.set(pageOf(doc), page(doc === "README.md" ? "haystack" : `${title} · haystack`, html, pageOf(doc).split("/").length - 1, frame));
  }
  const all = commands.all;
  out.set("commands/index.html", page("Commands · haystack", commandsIndex(all), 1, frame));
  for (const c of all.filter((x) => !x.hidden)) out.set(`commands/${c.name}.html`, page(`hs ${c.name} · haystack`, commandPage(c, commands), 1, frame));
  return out;
}

/** Builds the static site into `out`; returns the paths written. */
export function build(out: string, root: string, commands: Registry): string[] {
  const all = pages(root, commands, { scene: existsSync(join(out, "scene.mp4")) });
  all.set(".nojekyll", "");
  // Nothing of anyone's is written over: not into the repository's own root or above it, and over a page only where an earlier build left it.
  if (!relative(resolve(out), resolve(root)).startsWith("..")) throw new Error(`--out ${out}: the repository or a folder above it; give the site a folder of its own`);
  const theirs = existsSync(join(out, ".nojekyll")) ? undefined : [...all.keys()].find((path) => existsSync(join(out, path)));
  if (theirs) throw new Error(`--out ${out}: ${theirs} is there already and is no earlier build of this site; give the site a folder of its own`);
  for (const [path, text] of all) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), text);
  }
  return [...all.keys()];
}

// ---- live ----

/** What a command printed and how it ended: its own code, in this process, with its output taken. */
async function run(commands: Registry, root: string, argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const o = options(argv, booleanFlags(commands));
  const [subject = "", action, name] = o.words;
  const command = commands.find(subject);
  if (!command) return { code: 2, out: "", err: `no command ${subject}` };
  let ctx: Promise<Awaited<ReturnType<typeof context>>> | undefined;
  const call: Call = { commands, root, o, json: o.flags.has("json"), subject, action, name, context: () => (ctx ??= context(root, false, true)) };
  const out: string[] = [];
  const err: string[] = [];
  const log = console.log, error = console.error;
  const text = (a: unknown[]) => a.map((x) => (typeof x === "string" ? x : Bun.inspect(x))).join(" ");
  console.log = (...a: unknown[]) => void out.push(text(a));
  console.error = (...a: unknown[]) => void err.push(text(a));
  try {
    const code = (await answer(await command.run(call), call)) ?? 2;
    return { code, out: out.join("\n"), err: err.join("\n") };
  } catch (e) {
    return { code: 2, out: out.join("\n"), err: [...err, e instanceof Error ? e.message : String(e)].join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

/** One command at a time: the capture swaps console.log, which every request shares. */
let turn: Promise<unknown> = Promise.resolve();
const alone = <T>(f: () => Promise<T>): Promise<T> => {
  const next = turn.then(f, f);
  turn = next.catch(() => {});
  return next;
};

const cell = (v: unknown): string => esc(v === null || v === undefined ? "" : Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROWS = 300;

interface Row { id: string; what?: string; state?: string; pri?: string; kind?: string; [k: string]: unknown }

/** What /code shows, in order: the reports of docs/decisions/2026-12-17-code-insight-in-hs.md, and how defects were found. */
const CODE_REPORTS = ["code-risk", "found-by", "defect-life", "hot-files", "changes-together"];

/** One report as a table, an id linked to its item and a path left as text. Its own settings are fields, and only those it declares are passed on. */
async function reportSection(commands: Registry, root: string, name: string, query: URLSearchParams, form = false): Promise<string> {
  const list = await alone(() => run(commands, root, ["facts", "report", "--json"]));
  const known = list.code ? undefined : (JSON.parse(list.out) as { reports: { name: string; description: string; params: Record<string, unknown>; needs: string[] }[] }).reports.find((r) => r.name === name);
  if (!known) return `<h1>${esc(name)}</h1><p>No such report. <a href="/reports">Reports</a></p>`;
  const values = [...known.needs.map((n) => [n, ""] as const), ...Object.entries(known.params)].map(([k, v]) => [k, (query.get(k) ?? String(v ?? "")).slice(0, 200)] as const);
  const head = form
    ? `<h1>${esc(name)}</h1><p>${esc(known.description)}</p>${values.length ? `<form method="get">${values.map(([k, v]) => `<label>${esc(k)} <input name="${esc(k)}" value="${esc(v)}"></label> `).join("")}<button>ask</button></form>` : ""}`
    : `<h2><a href="/reports/${name}">${esc(name)}</a></h2><p>${esc(known.description)}</p>`;
  if (values.some(([k, v]) => v === "" && known.needs.includes(k))) return head; // nothing to ask yet
  const r = await alone(() => run(commands, root, ["facts", "report", name, ...values.filter(([, v]) => v !== "").map(([k, v]) => `${k}=${v}`), "--json"]));
  if (r.code) return `${head}<pre>${esc(r.err)}</pre>`;
  const { columns, rows } = JSON.parse(r.out) as { columns: string[]; rows: Record<string, unknown>[] };
  if (!rows.length) return `${head}<p>No rows.</p>`;
  const value = (k: string, v: unknown) => ((k === "item" || k === "id") && typeof v === "string" && ID.test(v) ? `<a href="/register/${encodeURIComponent(v)}">${esc(v)}</a>` : cell(v));
  const more = rows.length > ROWS ? `<p>The first ${ROWS} of ${rows.length}.</p>` : "";
  return `${head}<table><tr>${columns.map((c) => `<th>${esc(c.replaceAll("_", " "))}</th>`).join("")}</tr>${rows.slice(0, ROWS).map((x) => `<tr>${columns.map((c) => `<td>${value(c, x[c])}</td>`).join("")}</tr>`).join("")}</table>${more}`;
}

/** A live page: its title, its body and whether it should refresh. Throws nothing; a failed command is a 500 page with what it said. */
async function livePage(commands: Registry, root: string, path: string, query: URLSearchParams): Promise<{ title: string; body: string; status?: number; refresh?: boolean } | undefined> {
  const text = async (title: string, argv: string[]) => {
    const r = await alone(() => run(commands, root, argv));
    // Exit 1 is a verdict (a gate, a fault), not a failure: the text is the answer.
    if (r.code > 1 || (!r.out && r.err)) return { title, body: `<h1>${esc(title)}</h1><p>hs ${esc(argv.join(" "))} did not answer.</p><pre>${esc(r.err || r.out)}</pre>`, status: 500 };
    return { title, body: `<h1>${esc(title)}</h1><pre>${esc(r.out)}</pre>`, refresh: true };
  };
  if (path === "/") return text("Status", ["stats"]);
  if (path === "/sprint") return text("Sprint", ["sprint"]);
  if (path === "/landing") return text("Landing queue", ["landing", "queue", "--all"]);
  if (path === "/lanes") return text("Lanes", ["lane", "list"]);
  if (path === "/register") {
    const r = await alone(() => run(commands, root, ["register", "--json"]));
    if (r.code > 1) return { title: "Register", body: `<h1>Register</h1><pre>${esc(r.err)}</pre>`, status: 500 };
    const all = (JSON.parse(r.out) as { items: Row[] }).items;
    const state = ["open", "active", "held", "closed", "all"].includes(query.get("state") ?? "") ? query.get("state")! : "open";
    const grep = (query.get("grep") ?? "").slice(0, 200);
    const needle = grep.toLowerCase();
    const rows = all.filter((i) => (state === "all" || i.state === state) && (!needle || `${i.id} ${i.what ?? ""}`.toLowerCase().includes(needle)));
    const shown = rows.slice(0, ROWS).map((i) => `<tr><td><a href="/register/${encodeURIComponent(i.id)}">${esc(i.id)}</a></td><td>${cell(i.pri)}</td><td>${cell(i.state)}</td><td>${cell(i.kind)}</td><td>${cell(i.what)}</td></tr>`).join("");
    const states = ["open", "active", "held", "closed", "all"].map((s) => (s === state ? `<b>${s}</b>` : `<a href="/register?state=${s}${grep ? `&amp;grep=${encodeURIComponent(grep)}` : ""}">${s}</a>`)).join(" · ");
    const body = `<h1>Register</h1><p>${states}</p><form method="get" action="/register"><input type="hidden" name="state" value="${esc(state)}"><input name="grep" value="${esc(grep)}" placeholder="grep"> <button>search</button></form><p>${rows.length} item${rows.length === 1 ? "" : "s"}${rows.length > ROWS ? `, the first ${ROWS}` : ""}.</p><table><tr><th>id</th><th>pri</th><th>state</th><th>kind</th><th>what</th></tr>${shown}</table>`;
    return { title: "Register", body };
  }
  if (path === "/code") {
    const parts: string[] = [];
    for (const name of CODE_REPORTS) parts.push(await reportSection(commands, root, name, new URLSearchParams()));
    return { title: "Code", body: `<h1>Code</h1><p>Where the code breaks, and how we found out. Each table is a <a href="/reports">report</a>; its name opens it with its settings.</p>${parts.join("")}` };
  }
  if (path === "/reports") {
    const r = await alone(() => run(commands, root, ["facts", "report", "--json"]));
    if (r.code) return { title: "Reports", body: `<h1>Reports</h1><pre>${esc(r.err)}</pre>`, status: 500 };
    const all = (JSON.parse(r.out) as { reports: { name: string; description: string }[] }).reports;
    return { title: "Reports", body: `<h1>Reports</h1><p>Questions over the facts hs keeps. <code>hs facts report NAME</code> answers the same.</p><dl class="commands">${all.map((x) => `<dt><a href="/reports/${encodeURIComponent(x.name)}">${esc(x.name)}</a></dt><dd>${esc(x.description)}</dd>`).join("")}</dl>` };
  }
  const report = /^\/reports\/([a-z0-9-]{1,64})$/.exec(path);
  if (report) return { title: report[1]!, body: await reportSection(commands, root, report[1]!, query, true) };
  const show = /^\/register\/([^/]+)$/.exec(path);
  if (show) {
    const id = decodeURIComponent(show[1]!);
    if (!ID.test(id)) return undefined;
    const r = await alone(() => run(commands, root, ["register", "show", id, "--json"]));
    if (r.code !== 0 || !r.out.trim()) return undefined;
    const parsed = JSON.parse(r.out) as Row | Row[];
    const item = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!item) return undefined;
    const rows = Object.entries(item).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${cell(v)}</td></tr>`).join("");
    return { title: id, body: `<h1>${esc(id)}</h1><table>${rows}</table><p><a href="/register">Register</a></p>` };
  }
  return undefined;
}

const HEADERS = { "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'self'; img-src 'self'; media-src 'self'; form-action 'self'", "cache-control": "no-store" };
const html = (body: string, status = 200) => new Response(body, { status, headers: { ...HEADERS, "content-type": "text/html; charset=utf-8" } });
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8" };

export interface Site {
  server: ReturnType<typeof Bun.serve>;
  port: number;
  url: string;
  stop(): void;
}

/** The read-only app: GET only, 127.0.0.1 only, static files only from the built set. `port` 0 asks for any free port; a taken one moves up to the next. */
export function serveSite(root: string, commands: Registry, opts: { port?: number } = {}): Site & { moved: boolean } {
  const name = basename(root);
  const frame: Frame = { built: "", live: { name } };
  const built = pages(root, commands, { live: name });
  const notFound = () => html(page("Not found", `<h1>Not found</h1><p>No such page. <a href="/">Status</a></p>`, 0, frame), 404);
  const fetch = async (req: Request): Promise<Response> => {
    if (req.method !== "GET") return new Response("method not allowed: this app only reads\n", { status: 405, headers: { ...HEADERS, allow: "GET", "content-type": "text/plain; charset=utf-8" } });
    // A page another site asks for by a name that resolves here (DNS rebinding) is not this app's to answer.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.get("host") ?? "")) return new Response("forbidden\n", { status: 403, headers: HEADERS });
    const url = new URL(req.url);
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { return notFound(); }
    const live = await livePage(commands, root, path.length > 1 ? path.replace(/\/$/, "") : path, url.searchParams).catch((e: unknown) => ({ title: "Error", body: `<h1>Error</h1><pre>${esc(e instanceof Error ? e.message : String(e))}</pre>`, status: 500 as number | undefined, refresh: false as boolean | undefined }));
    if (live) return html(page(`${live.title} · ${name}`, live.body, 0, { built: "", live: { name, refresh: live.refresh } }), live.status ?? 200);
    const file = path.slice(1);
    const text = built.get(file);
    if (text === undefined) return notFound();
    return new Response(text, { headers: { ...HEADERS, "content-type": TYPES[file.slice(file.lastIndexOf("."))] ?? "text/plain; charset=utf-8" } });
  };
  const want = opts.port ?? 4173;
  for (let port = want; port < want + (want === 0 ? 1 : 50); port++) {
    try {
      const server = Bun.serve({ hostname: "127.0.0.1", port, fetch });
      return { server, port: server.port!, url: `http://127.0.0.1:${server.port}`, stop: () => void server.stop(true), moved: port !== want };
    } catch (e) {
      if ((e as { code?: string }).code !== "EADDRINUSE") throw e;
    }
  }
  throw new Error(`no free port from ${want} to ${want + 49}`);
}
