// hs init (NS-295: one file per command, NS-382: the directory is the registry).

import { one, register } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function initRun(call: Call): Promise<number | undefined> {
  const { init } = await import("../../init.ts");
  return init(call.root, call.o.flags.has("apply"), call.o.values.get("register") ?? [], call.o.flags.has("all-support"), call.o.flags.has("json"), call.o.flags.has("wire-test"));
}

export const command: Command = {
  name: "init",
  group: "core",
  order: 190,
  mode: "plan",
  summary: "what hs found here: one register, your tasks, CI (--apply keeps it)",
  booleans: ["all-support", "wire-test"],
  usage: ["init [--apply] [--register PATH] [--all-support] [--wire-test] [--json]", "                --wire-test also puts hs verify first in your own check script (package.json); without it that line is only proposed"],
  beyond: ["files"],
  context: false,
  examples: ["init", "init --apply"],
  see: ["adopt", "verify", "tutor"],
  antonym: "adopt offboard (what to remove so plain Markdown and tests remain)",
  run: initRun,
};
