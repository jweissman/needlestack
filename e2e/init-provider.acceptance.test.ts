// NS-477 acceptance (second-hand): hs init prefers the script package.json wires as the gate, and never proposes
// a mode it has not seen the script declare. Driven only through the real `hs init` CLI on throwaway repositories.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HS = new URL("../bin/hs", import.meta.url).pathname;
const roots: string[] = [];

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ns477-"));
  roots.push(root);
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), text);
  }
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=e2e@example.invalid", "-c", "user.name=e2e", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  return root;
}

async function hs(root: string, ...args: string[]) {
  const proc = Bun.spawn([process.execPath, HS, ...args], { cwd: root, env: { ...process.env, HAYSTACK_RUNNER: "local:test", HAYSTACK_TELEMETRY: undefined, TZ: "UTC" }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { stdout, stderr, code, all: stdout + stderr };
}

afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const HAYSTACK_TS = `// the repository's control plane
const mode = process.argv[2];
const json = process.argv.includes("--json");
switch (mode) {
  case "verify":
    console.log(json ? JSON.stringify({ ok: true, failures: [] }) : "ok");
    break;
  case "issues":
    console.log(json ? JSON.stringify({ issues: [] }) : "none");
    break;
  default:
    console.error("usage: haystack.ts verify|issues [--json]");
    process.exit(2);
}
`;
const PAGE_TSX = `// Renders the feature map as HTML. Someday a provide mode may exist, but not today.
const html = "<html><body><h1>features</h1></body></html>";
await Bun.write("feature-map.html", html);
`;

describe("hs init provider proposal (NS-477)", () => {
  test("1. Kyrie-shaped: proposes the wired scripts/haystack.ts verify, never feature-map-page provide", async () => {
    const root = repo({
      "package.json": JSON.stringify({ name: "kyrie", scripts: { haystack: "bun scripts/haystack.ts verify", "feature-map": "bun scripts/feature-map-page.tsx" } }),
      "scripts/haystack.ts": HAYSTACK_TS,
      "scripts/feature-map-page.tsx": PAGE_TSX,
    });
    const r = await hs(root, "init");
    expect(r.code, r.all).toBe(0);
    expect(r.all).toContain("scripts/haystack.ts");
    expect(r.all).toMatch(/scripts\/haystack\.ts verify/);
    expect(r.all).not.toMatch(/feature-map-page\.tsx\s+provide/);
    // The word may appear in a note saying no provide mode is declared; no command may end in a provide mode.
    expect(r.all).not.toMatch(/\.tsx?\s+provide\b/);
    expect(r.all).not.toMatch(/--command\s+"[^"]*\bprovide\b/);
    // The page script is not the gate or the provider.
    expect(r.all).not.toMatch(/--command\s+"[^"]*feature-map-page/);
    expect(r.all).not.toMatch(/--oracle\s+"[^"]*feature-map-page/);

    const apply = await hs(root, "init", "--apply");
    expect(apply.code, apply.all).toBe(0);
    if (existsSync(join(root, ".haystack"))) {
      const cfg = await Bun.file(join(root, ".haystack")).text();
      expect(cfg).not.toMatch(/feature-map-page\.tsx\s+provide/);
      expect(cfg).not.toMatch(/\bprovide\b.*feature-map-page|feature-map-page.*\bprovide\b/);
    }
  });

  test("2. a script found only by its name and wired by nothing gets no mode proposed", async () => {
    const root = repo({
      "package.json": JSON.stringify({ name: "x", scripts: { build: "bun build src/index.ts" } }),
      "scripts/haystack.ts": `console.log("hello");\n`,
      "src/index.ts": "export {};\n",
    });
    const r = await hs(root, "init");
    expect(r.code, r.all).toBe(0);
    expect(r.all).not.toMatch(/scripts\/haystack\.ts\s+(verify|provide)/);
    expect(r.all).not.toMatch(/--(command|oracle)\s+"[^"]*scripts\/haystack\.ts/);
  });

  test("3. a mode mentioned only in prose or comments is not proposed", async () => {
    const root = repo({
      "package.json": JSON.stringify({ name: "x", scripts: { haystack: "bun scripts/haystack.ts" } }),
      "scripts/haystack.ts": `// Modes we might add: provide, verify. TODO: implement verify and provide.\nconsole.log("report only");\n`,
      "README.md": "Run `bun scripts/haystack.ts provide` to provide the map (planned).\n",
    });
    const r = await hs(root, "init");
    expect(r.code, r.all).toBe(0);
    expect(r.all).not.toMatch(/haystack\.ts\s+provide/);
    expect(r.all).not.toMatch(/haystack\.ts\s+verify/);
  });

  test("4. a script that dispatches on verify but not provide gets verify and no provide", async () => {
    const root = repo({
      "package.json": JSON.stringify({ name: "x", scripts: { gate: "bun scripts/gate.ts verify" } }),
      "scripts/gate.ts": `if (process.argv[2] === "verify") console.log("ok");\n`,
    });
    const r = await hs(root, "init");
    expect(r.code, r.all).toBe(0);
    expect(r.all).not.toMatch(/\.tsx?\s+provide\b/);
    expect(r.all).not.toMatch(/--command\s+"[^"]*\bprovide\b/);
  });
});
