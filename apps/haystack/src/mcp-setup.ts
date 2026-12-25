// hs mcp setup and hs mcp check (NS-947): the file a client reads to start `hs mcp`, proposed or written, and the server tried as
// that file says. Only a project file inside the repository is ever written; for a client that keeps its servers in the home
// folder, the lines to paste are printed.

import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { inputLines } from "./input-lines.ts";
import { GRANTS, type Grant } from "./mcp.ts";
import type { Report } from "./report.ts";

interface Client {
  /** Its file in the repository; without one, `paste` is printed. */
  file?: string;
  type?: "stdio";
  /** What goes before `mcp` in the arguments. */
  before?: string[];
  paste?: (args: string[]) => string;
}

const CLIENTS: Record<string, Client> = {
  claude: { file: ".mcp.json" },
  // VS Code's Copilot reads the same file as Claude Code; its own examples name the type.
  vscode: { file: ".mcp.json", type: "stdio" },
  // Cursor does not say which directory it starts a server in, so the root is named, in its own variable.
  cursor: { file: ".cursor/mcp.json", type: "stdio", before: ["--root", "${workspaceFolder}"] },
  codex: { paste: (args) => `in ~/.codex/config.toml:\n\n[mcp_servers.haystack]\ncommand = "hs"\nargs = ${JSON.stringify(args)}` },
  "claude-desktop": { paste: (args) => `in claude_desktop_config.json (Settings, Developer, Edit Config), under "mcpServers":\n\n"haystack": ${JSON.stringify({ command: "hs", args })}` },
};

const MEANS: Record<Grant, string> = {
  read: "see the register, the feature map, the plan and reports, and run tasks declared to only read (a test suite may be one; declared, not sandboxed). Never edits the register, queues a landing or writes a note",
  register: "add an item and set its state, in the register's files. Never commits or pushes",
  landing: "put branches in the landing queue. Never lands them, and never approves a change to the gates",
  note: "append one raw note for a person to triage. Nothing else",
};

function client(name: string): Client {
  if (!Object.hasOwn(CLIENTS, name)) throw new Error(`unknown client ${name} (clients: ${Object.keys(CLIENTS).join(", ")})`);
  return CLIENTS[name]!;
}

/** The grants asked for, in one order; reading is always among them. */
function granted(list: string): Grant[] {
  const asked = list.split(",").map((g) => g.trim()).filter(Boolean);
  const bad = asked.filter((g) => !(GRANTS as readonly string[]).includes(g));
  if (bad.length) throw new Error(`unknown grant ${bad.join(", ")} (grants: ${GRANTS.join(", ")})`);
  return GRANTS.filter((g) => g === "read" || asked.includes(g));
}

type Doc = Record<string, any>;
const isObject = (v: unknown): v is Doc => !!v && typeof v === "object" && !Array.isArray(v);

/** The project file as it is; `doc` is empty where there is none. One that cannot be kept as it is, is refused. */
async function load(root: string, file: string): Promise<{ text?: string; doc: Doc }> {
  const path = join(root, file);
  // A link may lead out of the repository.
  for (const p of [dirname(path), path])
    if (p !== root && lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${file} is reached through a link, which may leave the repository: left alone`);
  if (!(await Bun.file(path).exists())) return { doc: {} };
  const text = await Bun.file(path).text();
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new Error(`${file} is not valid JSON, so it is left alone: ${(e as Error).message}`);
  }
  if (!isObject(doc) || (doc.mcpServers !== undefined && !isObject(doc.mcpServers))) throw new Error(`${file} does not hold an object of mcpServers: left alone`);
  return { text, doc };
}

/** The file again, with the indent, line ends and last newline it had. */
function written(doc: Doc, before = "\n"): string {
  const indent = /\n([ \t]+)\S/.exec(before)?.[1] ?? 2;
  const text = JSON.stringify(doc, null, indent) + (before.endsWith("\n") ? "\n" : "");
  return before.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text;
}

/** Where the arguments give the grant, and what it is; the server's own default is read. */
function grantIn(args: string[]): { at: number; value: string } {
  const at = args.findIndex((a) => a === "--grant" || a.startsWith("--grant="));
  if (at < 0) return { at, value: "read" };
  return { at, value: args[at] === "--grant" ? (args[at + 1] ?? "") : args[at]!.slice("--grant=".length) };
}

function regranted(args: string[], grant: string): string[] {
  const { at } = grantIn(args);
  if (at < 0) return [...args, "--grant", grant];
  return args[at] === "--grant" ? args.toSpliced(at + 1, 1, grant) : args.toSpliced(at, 1, `--grant=${grant}`);
}

/** What the file needs: the entry to write, or none, and the lines that say so. */
function change(file: string, c: Client, has: unknown, asked: string | undefined, apply: boolean): { entry?: Doc; on: Grant[]; says: string[] } {
  const on = granted(asked ?? "read");
  const wanted = on.join(",");
  const writes = apply ? `wrote ${file}` : `dry run: --apply writes ${file}`;
  if (has === undefined) {
    const entry = { ...(c.type && { type: c.type }), command: "hs", args: [...(c.before ?? []), "mcp", "--grant", wanted] };
    return { entry, on, says: [writes, `  "haystack": ${JSON.stringify(entry)}`] };
  }
  if (!isObject(has) || !Array.isArray(has.args) || !has.args.includes("mcp")) throw new Error(`${file} has a "haystack" server that does not run hs mcp: left alone (${JSON.stringify(has)})`);
  const now = grantIn(has.args).value;
  const same = now.split(",").every((g) => wanted.split(",").includes(g.trim())) && wanted.split(",").every((g) => g === "read" || now.split(",").includes(g));
  // What the file grants stays in effect; a grant hs does not know is for check to report.
  const kept = GRANTS.filter((g) => g === "read" || now.split(",").includes(g));
  if (asked === undefined || same) return { on: kept, says: [`${file} already has haystack, with --grant ${now}: nothing to write`] };
  const entry = { ...has, args: regranted(has.args, wanted) };
  return { entry, on, says: [`${file} already has haystack, with --grant ${now}`, `  - ${JSON.stringify(has.args)}`, `  + ${JSON.stringify(entry.args)}`, writes] };
}

function explained(on: Grant[]): string[] {
  return ["", "grants (what an agent may do; --grant read,note widens it, then --apply):", ...GRANTS.map((g) => `  ${on.includes(g) ? "*" : " "} ${g.padEnd(9)}${MEANS[g]}`)];
}

export async function setup(root: string, o: { client?: string; grant?: string; apply: boolean }): Promise<Report> {
  const c = client(o.client ?? "claude");
  if (!c.file) {
    const on = granted(o.grant ?? "read");
    const args = ["--root", root, "mcp", "--grant", on.join(",")];
    return { page: [`hs writes no file outside the repository. Paste this ${c.paste!(args)}`, ...explained(on)].join("\n") };
  }
  if (![".git", ".haystack"].some((m) => lstatSync(join(root, m), { throwIfNoEntry: false }))) throw new Error(`${root} is not a repository: run this in one, or give --root`);
  const { text, doc } = await load(root, c.file);
  const { entry, on, says } = change(c.file, c, doc.mcpServers?.haystack, o.grant, o.apply);
  const others = Object.keys(doc.mcpServers ?? {}).filter((n) => n !== "haystack");
  if (entry && others.length) says.push(`  kept as they are: ${others.join(", ")}`);
  if (entry && o.apply) await Bun.write(join(root, c.file), written({ ...doc, mcpServers: { ...doc.mcpServers, haystack: entry } }, text));
  const found = Bun.which("hs", { PATH: process.env.PATH ?? "" });
  says.push("", found ? `the client starts "hs", here ${found}` : `"hs" is not on PATH here, so the client could not start it: install hs, or put its directory on PATH`);
  const flag = o.client ? ` --client ${o.client}` : "";
  says.push(entry && !o.apply ? `next: hs mcp setup${flag}${o.grant ? ` --grant ${o.grant}` : ""} --apply` : `next: hs mcp check${flag}, then restart the client or reconnect it (Claude Code: /mcp)`);
  return { page: [...says, ...explained(on)].join("\n") };
}

/** One session with a server: the handshake, its tools and one that only reads. Says how many tools; throws what is wrong. */
async function session(argv: string[], cwd: string, seconds: number): Promise<number> {
  const env = { ...process.env };
  delete env.HS_MCP_HELD;
  const p = Bun.spawn(argv, { cwd, env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  // Its pipes are let go at the end: what a wrapper started can hold them open long after the wrapper is stopped.
  const done = new AbortController();
  const piped = (s: ReadableStream<Uint8Array>) => s.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal: done.signal });
  let said = "";
  const drained = (async () => { for await (const chunk of piped(p.stderr)) said = (said + new TextDecoder().decode(chunk)).slice(-800); })().catch(() => {});
  const lines = inputLines(piped(p.stdout));
  const send = async (msg: object) => {
    try {
      p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
      await p.stdin.flush();
    } catch {} // one that has died is found by reading
  };
  const ask = async (id: number, method: string, params: object = {}): Promise<any> => {
    await send({ id, method, params });
    for (let next = await lines.next(); !next.done; next = await lines.next()) {
      let m: any;
      try {
        m = JSON.parse(next.value);
      } catch {
        throw new Error(`it printed something that is not MCP: ${next.value.slice(0, 200)}`);
      }
      if (m.id !== id) continue;
      if (m.error) throw new Error(`it answered ${method} with an error: ${m.error.message}`);
      return m.result;
    }
    await Promise.race([Promise.all([p.exited, drained]), Bun.sleep(500)]);
    throw new Error(`the server stopped (exit ${p.exitCode}) before it answered ${method}${said.trim() ? `; its last lines:\n${said.trim().split("\n").slice(-8).join("\n")}` : ", and said nothing"}`);
  };
  const talk = async () => {
    await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "hs mcp check", version: "1" } });
    await send({ method: "notifications/initialized" });
    const { tools } = await ask(2, "tools/list");
    const result = await ask(3, "tools/call", { name: "capabilities", arguments: {} });
    if (result?.isError || !result?.content?.length) throw new Error(`the tool "capabilities" did not answer: ${result?.content?.[0]?.text ?? "nothing"}`);
    return tools.length as number;
  };
  let timer: Timer | undefined;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error(`no answer within ${seconds} seconds (--within SECONDS waits longer)`)), seconds * 1000)));
  try {
    return await Promise.race([talk(), late]);
  } finally {
    clearTimeout(timer);
    p.kill();
    done.abort();
  }
}

export async function check(root: string, o: { client?: string; within?: string }): Promise<Report> {
  const name = o.client ?? "claude";
  const { file } = client(name);
  if (!file) throw new Error(`hs mcp check reads a file in the repository, and ${name} keeps its servers elsewhere`);
  const seconds = Number(o.within ?? 10);
  if (!(seconds > 0)) throw new Error(`--within wants seconds above 0, not ${o.within}`);
  const bad = (why: string): Report => ({ page: `✗ ${why}`, exit: 1 });
  const flag = o.client ? ` --client ${o.client}` : "";
  const { text, doc } = await load(root, file);
  if (text === undefined) return bad(`no ${file} here: hs mcp setup${flag} --apply writes it`);
  const entry = doc.mcpServers?.haystack;
  if (typeof entry?.command !== "string") return bad(`${file} has no "haystack" server with a command: hs mcp setup${flag} --apply adds it`);
  const args = ((entry.args ?? []) as unknown[]).map((a) => String(a).replaceAll("${workspaceFolder}", root));
  const program = Bun.which(entry.command, { PATH: process.env.PATH ?? "", cwd: root });
  if (!program) return bad(`${file} starts "${entry.command}", which is not on PATH: a client could not start it`);
  const ran = `${[entry.command, ...args].join(" ")} (from ${file})`;
  try {
    const tools = await session([program, ...args], root, seconds);
    return { page: `✓ ${ran}\n  ${tools} tools; capabilities answered` };
  } catch (e) {
    return bad(`${ran}\n  ${(e as Error).message}`);
  }
}
