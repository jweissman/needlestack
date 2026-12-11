// hs tutor (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

async function tutorRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  const { lessons, renderLessons } = await import("../../tutor.ts");
  const ls = await lessons(ctx);
  console.log(json ? JSON.stringify(ls, null, 2) : renderLessons(ls, action === "all"));
  return 0;
}

export const command: Command = {
  name: "tutor",
  group: "people",
  order: 30,
  mode: "show",
  summary: "which widgets this repository uses, and the next to adopt",
  usage: ["tutor [all] [--json]                  which widgets this repository uses, and the next to adopt, with a snippet"],
  reads: ["config"],
  examples: ["tutor", "tutor all"],
  see: ["init", "next", "ideas"],
  run: tutorRun,
};
