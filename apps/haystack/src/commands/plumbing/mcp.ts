import { context, one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function mcpRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = await call.context();
  const { GRANTS, serveMcp } = await import("../../mcp.ts");
  const { builtFrom, selfArgv } = await import("../../self.ts");
  const grants = (one(o, "grant") ?? "read").split(",").map((g) => g.trim()).filter(Boolean) as (typeof GRANTS)[number][];
  const bad = grants.filter((g) => !(GRANTS as readonly string[]).includes(g));
  if (bad.length) throw new Error(`unknown grant ${bad.join(", ")} (grants: ${GRANTS.join(", ")})`);
  // Set where an older server of this session started this one (mcp-relay.ts): it starts no further one. Not for what a task here starts.
  const held = process.env.HS_MCP_HELD;
  delete process.env.HS_MCP_HELD;
  const fresh = call.o.flags.has("fresh");
  const argv = [...selfArgv(), "--root", call.root, "mcp", "--grant", grants.join(","), ...(fresh ? ["--fresh"] : [])];
  await serveMcp(ctx, { grants, version: "0.1.0", commands: call.commands, context: () => context(call.root, fresh, true), held, restart: held === undefined ? { argv, stamp: builtFrom } : undefined });
  return 0;
}

export const command: Command = {
  name: "mcp",
  group: "plumbing",
  family: "programs",
  order: 30,
  mode: "serve",
  summary: "an MCP server over stdio: read, order and run the project",
  usage: ["mcp [--grant read,register,landing,note]    MCP server over stdio: read, order and run the project"],
  reads: ["items", "atlas", "verify"],
  examples: ["mcp", "mcp --grant read"],
  see: ["kernel", "capabilities"],
  acts: ["write files", "run what .haystack declares"],
  run: mcpRun,
};
