// hs mcp setup and check (NS-947), through the CLI in throwaway repositories. `hs` on PATH is a shim that runs this checkout.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
const made: string[] = [];
let shim = "";

async function dir(name: string) {
  const d = await mkdtemp(join(tmpdir(), name));
  made.push(d);
  return d;
}

beforeAll(async () => {
  shim = await dir("hs-shim-");
  await Bun.write(join(shim, "hs"), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
  Bun.spawnSync(["chmod", "+x", join(shim, "hs")]);
});
afterAll(() => Promise.all(made.map((d) => rm(d, { recursive: true, force: true }))));

async function repo(files: Record<string, string> = {}) {
  const root = await dir("hs-mcp-");
  Bun.spawnSync(["git", "init", "-q", root]);
  for (const [path, text] of Object.entries(files)) await Bun.write(join(root, path), text);
  const read = (file = ".mcp.json") => Bun.file(join(root, file)).text();
  const hs = async (words: string, path = `${shim}:/usr/bin:/bin`) => {
    const p = Bun.spawn([process.execPath, CLI, ...words.split(" ")], { cwd: root, env: { ...process.env, PATH: path }, stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out, err };
  };
  return { root, hs, read };
}

const server = (command: string, ...args: string[]) => JSON.stringify({ mcpServers: { haystack: { command, args } } });

describe("hs mcp setup", () => {
  test("shows the file and writes it only with --apply, once", async () => {
    const r = await repo();
    const dry = await r.hs("mcp setup");
    expect(dry.out).toContain("dry run: --apply writes .mcp.json");
    expect(await Bun.file(join(r.root, ".mcp.json")).exists()).toBe(false);
    expect((await r.hs("mcp setup --apply")).code).toBe(0);
    const first = await r.read();
    expect(JSON.parse(first)).toEqual({ mcpServers: { haystack: { command: "hs", args: ["mcp", "--grant", "read"] } } });
    expect((await r.hs("mcp setup --apply")).out).toContain("already has haystack, with --grant read: nothing to write");
    expect(await r.read()).toBe(first);
  });

  test("keeps other servers, keys and the indent; other grants are shown, and kept unless asked", async () => {
    const r = await repo({ ".mcp.json": '{\n    "other": 1,\n    "mcpServers": { "x": { "command": "x" } }\n}\n' });
    expect((await r.hs("mcp setup --grant note --apply")).out).toContain("kept as they are: x");
    const text = await r.read();
    expect(text).toContain('\n    "other": 1');
    expect(JSON.parse(text).mcpServers).toEqual({ x: { command: "x" }, haystack: { command: "hs", args: ["mcp", "--grant", "read,note"] } });
    // No --grant asked: a wider grant is not narrowed.
    expect((await r.hs("mcp setup --apply")).out).toContain("with --grant read,note: nothing to write");
    const dry = await r.hs("mcp setup --grant register");
    expect(dry.out).toContain('- ["mcp","--grant","read,note"]');
    expect(dry.out).toContain('+ ["mcp","--grant","read,register"]');
    expect(await r.read()).toBe(text);
  });

  test("refuses what it cannot keep or does not know, and leaves the file", async () => {
    for (const [files, words, why] of [
      [{ ".mcp.json": "{nope" }, "mcp setup --apply", ".mcp.json is not valid JSON"],
      [{ ".mcp.json": server("x", "serve") }, "mcp setup --apply", "does not run hs mcp"],
      [{}, "mcp setup --grant all", "unknown grant all"],
      [{}, "mcp setup --client zed", "unknown client zed"],
      [{}, "mcp setup --within 2", "does not take --within"],
      [{}, "mcp check --apply", "does not take --apply"],
      [{}, "mcp --client cursor", "does not take --client"],
      [{}, "mcp bogus", 'does not take "bogus"'],
    ] as [Record<string, string>, string, string][]) {
      const r = await repo(files);
      const got = await r.hs(words);
      expect([words, got.code, got.err.includes(why)]).toEqual([words, 2, true]);
      for (const [path, text] of Object.entries(files)) expect(await r.read(path)).toBe(text);
    }
  });

  test("writes nothing through a link out of the repository", async () => {
    const r = await repo();
    const away = await dir("hs-away-");
    await symlink(away, join(r.root, ".cursor"));
    expect((await r.hs("mcp setup --client cursor --apply")).err).toContain("through a link");
    expect(await Bun.file(join(away, "mcp.json")).exists()).toBe(false);
  });

  test("Cursor's file names the root; a client with a home file gets lines to paste", async () => {
    const r = await repo();
    await mkdir(join(r.root, ".cursor"));
    await r.hs("mcp setup --client cursor --apply");
    expect(JSON.parse(await r.read(".cursor/mcp.json")).mcpServers.haystack.args).toEqual(["--root", "${workspaceFolder}", "mcp", "--grant", "read"]);
    const codex = await r.hs("mcp setup --client codex --apply");
    expect(codex.out).toContain("[mcp_servers.haystack]");
    expect(await Bun.file(join(r.root, ".mcp.json")).exists()).toBe(false);
  });

  test("says when hs is not on PATH", async () => {
    const r = await repo();
    expect((await r.hs("mcp setup", "/usr/bin:/bin")).out).toContain('"hs" is not on PATH');
  });
});

describe("hs mcp check", () => {
  test("a server that answers: its tools are counted and one is called, for each file", async () => {
    const r = await repo();
    for (const client of ["claude", "cursor"]) {
      await r.hs(`mcp setup --client ${client} --apply`);
      const got = await r.hs(`mcp check --client ${client}`);
      expect(got.out).toMatch(/✓ hs .*mcp --grant read[^]*\d\d tools; capabilities answered/);
      expect(got.code).toBe(0);
    }
  }, 30_000);

  test("says what is wrong, and exits 1", async () => {
    for (const [file, why] of [
      [undefined, "no .mcp.json here"],
      ["{}", 'no "haystack" server'],
      [server("nothere", "mcp"), "not on PATH"],
      [server("hs", "mcp", "--grant", "nope"), "unknown grant nope"],
      [server("sh", "-c", "echo boom >&2; exit 3"), "stopped (exit 3) before it answered initialize; its last lines:\nboom"],
      [server("sh", "-c", "sleep 5; true"), "no answer within 1 seconds"],
      [server("echo", "hello"), "not MCP: hello"],
    ] as [string | undefined, string][]) {
      const r = await repo(file === undefined ? {} : { ".mcp.json": file });
      // A short wait only where no answer is the point: a loaded machine is slow to start a server.
      const got = await r.hs(`mcp check --within ${why.startsWith("no answer") ? 1 : 30}`);
      expect([why, got.code, got.out.includes(why), got.out.includes("✓")]).toEqual([why, 1, true, false]);
    }
  }, 30_000);
});
