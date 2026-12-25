import { context, one } from "../kit.ts";
import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

async function mcpRun(call: Call): Promise<Report | number | undefined> {
  const { o } = call;
  const { action } = call;
  // What one form takes and another does not is refused, not passed over.
  const foreign = (action === "setup" ? ["within"] : action === "check" ? ["grant", "apply"] : ["client", "within"]).find((f) => o.values.has(f) || (action !== undefined && o.flags.has(f)));
  if (foreign) throw new Error(`hs mcp${action ? ` ${action}` : ""} does not take --${foreign}`);
  if (action === "setup") return (await import("../../mcp-setup.ts")).setup(call.root, { client: one(o, "client"), grant: one(o, "grant"), apply: o.flags.has("apply") });
  if (action === "check") return (await import("../../mcp-setup.ts")).check(call.root, { client: one(o, "client"), within: one(o, "within") });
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
  usage: [
    "mcp [--grant read,register,landing,note]    MCP server over stdio: read, order and run the project",
    "mcp setup [--client claude|cursor|vscode|codex|claude-desktop] [--grant LIST] [--apply]",
    "                the file that connects a client to it (.mcp.json unless --client says), shown; --apply writes it",
    "mcp check [--client NAME] [--within SECONDS]    start the server as that file says and call one tool",
  ],
  reads: ["items", "atlas", "verify"],
  examples: ["mcp setup", "mcp setup --apply", "mcp check"],
  see: ["kernel", "capabilities"],
  acts: ["write files", "run what .haystack declares"],
  run: mcpRun,
};
