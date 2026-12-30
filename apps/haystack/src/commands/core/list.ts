import { basename } from "node:path";
import { memoUntilRun } from "../../gitmemo.ts";
import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";
import { names, question, tableAsked } from "./facts.ts";

const plural = (t: string) => (t.endsWith("y") ? `${t.slice(0, -1)}ies` : t.endsWith("s") ? t : `${t}s`);

/** The things of one kind that fit (NS-1044): a table of facts by its name, one or many, or a named question. Words after a kind are ids. */
async function listRun(call: Call): Promise<Report | number | undefined> {
  const [kind, ...rest] = call.o.words.slice(1);
  const { now, past, questions: named } = await names(call);
  const tables = [...now, ...past];
  // Where a table and a question share a name (item, capability), it is the table here; hs facts report asks the question.
  const questions = named.filter((q) => !tables.includes(q));
  if (!kind) {
    const wrapped = (all: string[]) => all.reduce<string[]>((lines, n) => (lines.at(-1)!.length + n.length > 96 ? [...lines, `  ${n}`] : [...lines.slice(0, -1), `${lines.at(-1)} ${lines.at(-1)!.trim() ? "" : " "}${n}`]), [""]);
    return {
      data: { schema: 1, kinds: tables.map((name) => ({ name, now: now.includes(name) })), questions },
      page: [`LIST  ${basename(call.root)} · ${tables.length} kinds of thing, ${questions.length} questions with a name`, "", "what is so now", ...wrapped(now), "what happened here", ...wrapped(past), '  ask: hs list items --where "state = open" · what each one holds: hs facts · the questions: hs facts report'].join("\n"),
    };
  }
  const asked = kind.replaceAll("-", "_");
  const table = tables.find((t) => t === asked || plural(t) === asked);
  if (table) return memoUntilRun(() => tableAsked(call, table, `hs list ${kind}`, rest));
  if (!questions.includes(kind)) {
    const { nearest } = await import("../../requirements.ts");
    const near = nearest(kind, [...tables, ...questions]);
    console.error(`hs list: no kind "${kind}"${near ? ` (did you mean ${near}?)` : ""}: hs list names them`);
    return 2;
  }
  const flag = ["where", "by", "fields", "order", "limit"].find((f) => call.o.values.has(f) || call.o.flags.has(f));
  if (flag) {
    console.error(`hs list ${kind}: a question with a name takes PARAM=VALUE, not --${flag}`);
    return 2;
  }
  return memoUntilRun(() => question(call, "report", [kind, ...rest], "hs list"));
}

export const command: Command = {
  name: "list",
  group: "core",
  family: "repo",
  order: 32,
  mode: "show",
  ids: { "": "kinds.name", TABLE: "rows.id" },
  summary: "the things of any kind that fit: items, pins, files, lanes, commits, CI runs; --ids for the next command, ids in from the last",
  usage: [
    "list [--json]                         the kinds there are, and the questions that have a name",
    "list KIND [ID ... | -] [--where S] [--by F[,F]] [--fields F[,F]] [--order [-]F] [--limit N] [--ids] [--json]   those that fit, as hs facts TABLE",
    "                                      asks; KIND may be one or many (item, items); ID, or - for ids on stdin, keeps to those",
    "list QUESTION [PARAM=VALUE ...] [--json]   a question with a name, as hs facts report asks it",
  ],
  // Its words are kinds and questions, which hs list itself names: no part of a report to open.
  aspects: {},
  asks: ["receipt", "reading", "landing", "item_event", "trunk_commit", "ci_run"],
  examples: ["list items --where \"state = open and pri = P1\"", "list pins --where \"holds = 0\" --by capability", "list items --where \"pin.holds = 0\" --ids | hs show -"],
  see: ["show", "facts", "register"],
  run: listRun,
};
