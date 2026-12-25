import type { Command } from "../registry.ts";

export const command: Command = {
  name: "sprint",
  aliases: ["sprints"],
  group: "workflow",
  family: "sprint",
  order: 80,
  ids: { "": "streams.ids" },
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["short", "force", "no-retro", "no-release", "all"],
  summary: "the running sprint; sprint plan, sprint add, sprint retro and sprint cycle start, widen, review and close one",
  undo: { add: "none: the sprint file keeps what was added, with its date and why" },
  usage: ["sprint [--short | --json]", "sprint STREAM                         that stream's items alone", "sprint streams [NAME] [--all]         the streams, and what each holds (hs streams)", "sprint plan [--stream S] [--size N] [--apply]", "sprint add ID... --reason R [--apply]   work the plan did not list enters the running sprint under ## Added, with the date and why ([sprint] scope)", "sprint initiatives [--sprint S-N] [--json]   each initiative's measure at the sprint's start and now", "sprint retro [S-N] [--answers FILE] [--apply] [--json]   the sprint's report and questions; --apply records them in the sprint file and files the actions as #retro items", "sprint cycle [--size N] [--apply] [--force [--reason R]] [--no-retro --reason R] [--no-release --reason R]   closing needs the retro and, where [sprint.retro] release = required, a proven release; the flags record why one was skipped"],
  reads: ["items", "sprint", "notes"],
  asks: ["item", "item_commit", "item_event"],
  examples: ["sprint", "sprint plan --size 6", "sprint retro"],
  see: ["register", "release", "mission", "lane"],
  acts: ["write files", "run what .haystack declares", "ask GitHub"],
  run: async (call) => (await import("./_sprint.ts")).sprintRun(call),
};
