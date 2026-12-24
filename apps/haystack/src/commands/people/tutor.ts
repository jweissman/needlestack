import { basename } from "node:path";
import { show } from "../../frame.ts";
import type { Call, Command } from "../registry.ts";

async function tutorRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  const { lessons, renderLessons, tutorFrame } = await import("../../tutor.ts");
  const ls = await lessons(ctx);
  if (json) console.log(JSON.stringify(ls, null, 2));
  else if (action === "all") console.log(renderLessons(ls, basename(ctx.root)));
  else return show(tutorFrame(ls, basename(ctx.root)), command, action);
  return 0;
}

export const command: Command = {
  name: "tutor",
  group: "people",
  family: "adoption",
  order: 30,
  mode: "show",
  summary: "which parts of hs this repository uses, and the next to adopt",
  usage: ["tutor [--json]                        which parts of hs this repository uses, and the next to adopt, with a snippet", "tutor all|in-use|next|later           every lesson not yet taken up; or one part of the report"],
  aspects: { "in-use": "here", next: "here", later: "here", all: "here" },
  reads: ["config"],
  examples: ["tutor", "tutor all"],
  see: ["init", "next", "explain"],
  run: tutorRun,
};
