// hs kernel (NS-295: one file per command, NS-382: the directory is the registry).

import { one, context } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function kernelRun(call: Call): Promise<number | undefined> {
  const { o, root, action } = call;
  // NS-339: the plumbing contract over stdio (docs/haystack/kernel.md); a warm snapshot, rebuilt when its inputs move.
  const K = await import("../../kernel.ts");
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

export const command: Command = {
  name: "kernel",
  group: "plumbing",
  order: 10,
  mode: "serve",
  summary: "the plumbing contract: NDJSON queries over stdio against a warm snapshot",
  usage: ["kernel [OP ['{\"arg\": …}']]            the plumbing contract: NDJSON queries over stdio (hello summary items item atlas", "                                      pins providers verify) against a warm snapshot; with OP, one answer (docs/haystack/kernel.md)"],
  reads: ["hello", "summary", "items", "item", "atlas", "pins", "providers", "verify"],
  examples: ["kernel summary", "kernel items '{\"state\":\"open\"}'"],
  see: ["mcp", "serve", "capabilities"],
  run: kernelRun,
};
