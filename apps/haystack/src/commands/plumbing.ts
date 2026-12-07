// hs commands, plumbing: for programs: the kernel, the runner, MCP, capabilities (NS-295).
// Each is a plain object in the registry (./registry.ts); the bodies moved here from cli.ts unchanged.

import { catalog } from "../capabilities.ts";
import { serveStdio } from "../serve.ts";
import { one, runCapability, projectId, explain, context } from "./kit.ts";
import type { Call, Command } from "./registry.ts";

async function kernelRun(call: Call): Promise<number | undefined> {
  const { o, root, action } = call;
  // NS-339: the plumbing contract over stdio (docs/haystack/kernel.md); a warm snapshot, rebuilt when its inputs move.
  const K = await import("../kernel.ts");
  const answer = K.kernel(() => context(root, false, true));
  if (!action) return await K.serveKernel(answer), 0;
  let args: Record<string, unknown> = {};
  try {
    args = o.words[2] ? JSON.parse(o.words[2]) : {};
  } catch {
    throw new Error(`hs kernel ${action} '{"…": …}': the arguments are one JSON object`);
  }
  const r = await answer({ id: 1, op: action, args });
  console.log(JSON.stringify(r));
  return r.ok ? 0 : r.error.code === "failed" ? 2 : 1;
}

async function serveRun(call: Call): Promise<number | undefined> {
  const { o, root } = call;
  const ctx = await call.context();
  if (!o.flags.has("stdio")) throw new Error("only --stdio is implemented");
  await serveStdio(ctx, await projectId(root));
  return 0;
}

async function mcpRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = await call.context();
  const { GRANTS, serveMcp } = await import("../mcp.ts");
  const grants = (one(o, "grant") ?? "read").split(",").map((g) => g.trim()).filter(Boolean) as (typeof GRANTS)[number][];
  const bad = grants.filter((g) => !(GRANTS as readonly string[]).includes(g));
  if (bad.length) throw new Error(`unknown grant ${bad.join(", ")} (grants: ${GRANTS.join(", ")})`);
  await serveMcp(ctx, { grants, version: "0.1.0" });
  return 0;
}

async function capabilitiesRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const all = catalog(ctx.config);
  if (json) console.log(JSON.stringify(all, null, 2));
  else for (const c of all) console.log(`${c.name.padEnd(16)} ${c.permissions.join(",").padEnd(36)} ${c.description}`);
  return 0;
}

async function explainRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  if (action) return explain(ctx, action, json);
  return undefined;
}

async function runRun(call: Call): Promise<number | undefined> {
  const { o, action } = call;
  const ctx = await call.context();
  if (action) return runCapability(ctx, action, o);
  return undefined;
}

async function supportRun(call: Call): Promise<number | undefined> {
  const { action, name } = call;
  const ctx = await call.context();
  if (action === "list") {
    for (const [n, t] of Object.entries(ctx.config.support ?? {})) console.log(`${n}\t${t.description ?? ""}`.trimEnd());
    return 0;
  }
  if (action === "explain" && name) return explain(ctx, name, true);
  return undefined;
}

async function profileRun(call: Call): Promise<number | undefined> {
  const ctx = await call.context();
  console.log(ctx.config.repository?.profile ?? "default");
  return 0;
}

async function stateRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // NS-297: every local store, its class, schema and size; and anything no store declares.
  const st = await import("../state.ts");
  const inv = st.inventory(ctx.root);
  console.log(json ? JSON.stringify(inv, null, 2) : st.renderInventory(inv));
  return 0;
}

export const PLUMBING: Command[] = [
  {
    name: "kernel",
    group: "plumbing",
    mode: "serve",
    summary: "the plumbing contract: NDJSON queries over stdio against a warm snapshot",
    usage: ["kernel [OP ['{\"arg\": …}']]            the plumbing contract: NDJSON queries over stdio (hello summary items item atlas", "                                      pins providers verify) against a warm snapshot; with OP, one answer (docs/haystack/kernel.md)"],
    reads: ["hello", "summary", "items", "item", "atlas", "pins", "providers", "verify"],
    run: kernelRun,
  },
  {
    name: "serve",
    group: "plumbing",
    mode: "serve",
    summary: "runner mode (NDJSON runner protocol)",
    usage: ["serve --stdio                         runner mode (NDJSON runner protocol)"],
    run: serveRun,
  },
  {
    name: "mcp",
    group: "plumbing",
    mode: "serve",
    summary: "an MCP server over stdio: read, order and run the project",
    usage: ["mcp [--grant read,register]           MCP server over stdio: read, order and run the project"],
    reads: ["items", "atlas", "verify"],
    run: mcpRun,
  },
  {
    name: "capabilities",
    group: "plumbing",
    mode: "show",
    summary: "what this repository can do",
    usage: ["capabilities [--json]"],
    beyond: ["config"],
    run: capabilitiesRun,
  },
  {
    name: "explain",
    group: "plumbing",
    mode: "show",
    summary: "which definition of a capability wins, and why",
    usage: ["explain NAME [--json]                 which definition wins and why"],
    beyond: ["config"],
    run: explainRun,
  },
  {
    name: "run",
    group: "plumbing",
    mode: "run",
    summary: "run a capability by name (also: hs NAME)",
    usage: ["run NAME [--input k=v]... [--json]    run a capability (also: hs NAME)"],
    run: runRun,
  },
  {
    name: "support",
    group: "plumbing",
    mode: "show",
    summary: "the repository's own tasks: support list, support explain NAME",
    usage: ["support list", "support explain NAME"],
    beyond: ["config"],
    run: supportRun,
  },
  {
    name: "profile",
    group: "plumbing",
    mode: "show",
    summary: "the repository's profile",
    usage: ["profile"],
    beyond: ["config"],
    run: profileRun,
  },
  {
    name: "state",
    group: "plumbing",
    mode: "show",
    summary: "what hs keeps in <git-dir>/haystack, by class",
    usage: ["state [--json]                        what hs keeps in <git-dir>/haystack, by class: authority, evidence, cache, history, personal"],
    beyond: ["state"],
    run: stateRun,
  },
];
