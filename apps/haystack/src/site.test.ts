// hs site --serve (NS-461): the live pages are read-only, local, escaped and drawn from the commands' own code. Tier 0: localhost only.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, serveSite, type Site } from "./site.ts";
import { COMMANDS } from "./commands/index.ts";

let root: string;
let site: Site & { moved: boolean };

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-site-"));
  const put = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));
  put("docs/register.md", "# Register\n\n| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | slugify drops unicode | defect | open | P1 | slugify |\n| T-2 | <script>alert(1)</script> a hostile row | defect | open | P2 | slugify |\n| T-3 | done thing | defect | closed | P2 | slugify |\n");
  put("docs/haystack/README.md", "# Ideas\n");
  put("README.md", "# Fixture\n\nA fixture repository.\n");
  put(".haystack", '[register]\nsources = ["docs/register.md"]\n');
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root });
  git("init", "-q");
  git("-c", "user.email=a@b", "-c", "user.name=a", "add", "-A");
  git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "fixture");
  site = serveSite(root, COMMANDS, { port: 0 });
});
afterAll(() => {
  site.stop();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string, init?: RequestInit) => fetch(site.url + path, init);

test("it binds 127.0.0.1 and nothing wider", () => {
  expect(site.server.hostname).toBe("127.0.0.1");
  expect(site.url).toStartWith("http://127.0.0.1:");
});

test("each live page answers, with the shared header", async () => {
  for (const [path, text] of [["/", "Status"], ["/sprint", "Sprint"], ["/landing", "Landing queue"], ["/lanes", "Lanes"], ["/register", "Register"]] as const) {
    const r = await get(path);
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).toContain(`<h1>${text}</h1>`);
    for (const link of ['href="/sprint"', 'href="/landing"', 'href="/lanes"', 'href="/register"', 'href="/commands/index.html"']) expect(body).toContain(link);
    expect(body).toContain(">hs-site-");
  }
  
});

test("the register lists and searches, and one item shows; a hostile row is escaped", async () => {
  const list = await (await get("/register?grep=unicode")).text();
  expect(list).toContain("T-1");
  expect(list).not.toContain("T-2");
  const hostile = await (await get("/register?grep=hostile")).text();
  expect(hostile).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(hostile).not.toContain("<script>");
  const one = await get("/register/T-2");
  expect(one.status).toBe(200);
  const text = await one.text();
  expect(text).toContain("&lt;script&gt;");
  expect(text).not.toContain("<script>");
  expect((await get("/register/T-404")).status).toBe(404);
  expect((await get("/register/..%2F..%2Fetc")).status).toBe(404);
  expect(await (await get('/register?grep="><script>x</script>')).text()).not.toContain("<script>x");
});

test("the docs and command pages are served from the built set", async () => {
  const css = await get("/site.css");
  expect(css.headers.get("content-type")).toContain("text/css");
  expect(await (await get("/index.html")).text()).toContain("A fixture repository.");
  const c = await get("/commands/site.html");
  expect(c.status).toBe(200);
  expect(await c.text()).toContain("hs site --serve");
});

test("only GET: anything else is 405, and nothing outside the built set is found", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) expect((await get("/", { method })).status).toBe(405);
  expect((await get("/register", { method: "POST", body: "x=1" })).status).toBe(405);
  expect((await get("/../../etc/passwd")).status).toBe(404);
  expect((await get("/%2e%2e/%2e%2e/etc/passwd")).status).toBe(404);
  expect((await get("/.haystack")).status).toBe(404);
  expect((await get("/docs/register.md")).status).toBe(404);
  expect((await get("/nope")).status).toBe(404);
  expect((await get("/", { headers: { host: "evil.example" } })).status).toBe(403);
});

test("a taken port moves to the next free one", () => {
  const second = serveSite(root, COMMANDS, { port: site.port });
  try {
    expect(second.moved).toBe(true);
    expect(second.port).not.toBe(site.port);
  } finally {
    second.stop();
  }
});

test("every report is a page, its settings are fields, and what a register says is text there (NS-648)", async () => {
  expect(await (await get("/reports")).text()).toContain('href="/reports/code-risk"');
  const code = await (await get("/code")).text();
  for (const name of ["code-risk", "found-by", "defect-life", "hot-files", "changes-together"]) expect(code).toContain(`<a href="/reports/${name}">${name}</a>`);
  const page = await get('/reports/defect-life?by=capability&nonsense=1');
  const body = await page.text();
  expect(page.status).toBe(200);
  expect(body).toContain('name="by" value="capability"');
  expect(body).toContain("<th>open past median</th>");
  expect(body).not.toContain("nonsense");
  // What someone typed is only ever a value of a setting.
  const hostile = await (await get(`/reports/defect-life?by=${encodeURIComponent('"><script>x</script>')}`)).text();
  expect(hostile).not.toContain("<script>x");
  expect(await (await get(`/reports/item?id=${encodeURIComponent("--apply")}`)).text()).toContain('value="--apply"');
  // A setting with no default is an empty field, not an error.
  const unasked = await (await get("/reports/item")).text();
  expect(unasked).toContain('name="id" value=""');
  expect(unasked).not.toContain("no value for");
  expect(await (await get("/reports/nothing-here")).text()).toContain("No such report");
}, 60_000);

test("a build writes over nothing of anyone's: not into the repository or above it, and not over a page it did not make", () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-site-out-"));
  const repo = join(dir, "repo");
  mkdirSync(join(dir, "theirs"), { recursive: true });
  mkdirSync(repo);
  writeFileSync(join(repo, "README.md"), "# A thing\n");
  writeFileSync(join(dir, "theirs/index.html"), "mine");
  expect(() => build(repo, repo, COMMANDS)).toThrow("the repository or a folder above it");
  expect(() => build(dir, repo, COMMANDS)).toThrow("the repository or a folder above it");
  expect(() => build(join(dir, "theirs"), repo, COMMANDS)).toThrow("index.html is there already");
  expect(readFileSync(join(dir, "theirs/index.html"), "utf8")).toBe("mine");
  // Its own build is written over, and a folder that holds nothing it would write is taken.
  for (const out of [join(repo, "site"), join(repo, "site"), join(dir, "new")]) expect(build(out, repo, COMMANDS)).toContain("index.html");
  rmSync(dir, { recursive: true, force: true });
});
