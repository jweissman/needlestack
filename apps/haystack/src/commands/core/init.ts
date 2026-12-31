import type { Call, Command } from "../registry.ts";

async function initRun(call: Call): Promise<number | undefined> {
  const { init } = await import("../../init.ts");
  return init(call.root, call.o.flags.has("apply"), call.o.values.get("register") ?? [], call.o.flags.has("all-support"), call.o.flags.has("json"), call.o.flags.has("wire-test"));
}

export const command: Command = {
  name: "init",
  group: "core",
  family: "adoption",
  order: 190,
  mode: "plan",
  summary: "what hs found here: one register, your tasks, CI (--apply keeps it)",
  undo: { "": "adopt offboard: what to remove so plain Markdown and tests remain" },
  booleans: ["all-support", "wire-test"],
  usage: ["init [--apply] [--register PATH] [--all-support] [--wire-test] [--json]", "                --wire-test also puts hs verify first in your own check script (package.json, Makefile or justfile); without it that is only proposed"],
  facts: ["file"],
  acts: ["write files"],
  context: false,
  examples: ["init", "init --apply"],
  see: ["adopt", "verify", "tutor"],
  run: initRun,
};
