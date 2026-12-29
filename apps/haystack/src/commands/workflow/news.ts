// hs news (NS-434). Workflow group: it says what moved and what needs a person, beside attention and the sprint.
// It reads evidence only (the mission, boundary, landing receipts, register) and writes nothing.

import { basename } from "node:path";
import { waiting } from "../../phase.ts";
import { one, partialWords } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function newsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { gatherNews, newsFrame } = await import("../../news.ts");
  const since = one(o, "since");
  const days = one(o, "days");
  if (since && days) throw new Error("--since and --days both set the start: give one");
  let from: Date | undefined;
  let label: string | undefined;
  if (since) {
    from = (await import("../../landing-history.ts")).refTime(ctx.root, since);
    label = `since ${since}`;
  } else if (days) {
    const n = Number(days);
    if (!Number.isFinite(n) || n < 0) throw new Error("--days wants a number of days");
    from = new Date(Date.now() - n * 86_400_000);
    label = `in ${n} day${n === 1 ? "" : "s"}`;
  }
  const news = await waiting("reading what moved, and what needs a person", () => gatherNews(ctx, { since: from, label }));
  if (json) console.log(JSON.stringify(news, null, 2));
  else (await import("../../frame.ts")).show(newsFrame(news, `${basename(ctx.root)} · ${label ?? "the last day"}`), command);
  if (news.partial && !json) console.log(`the register is not all here${partialWords(news.partial)}`);
  return 0;
}

export const command: Command = {
  name: "news",
  group: "workflow",
  family: "status",
  order: 105,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "eight lines at most: the mission, the most pressed part, what landed, what needs a ruling, trunk",
  usage: ["news [--since REF | --days N] [--json]  at most eight lines, most important first, each from evidence (default: the last day)"],
  reads: ["items", "mission"],
  facts: ["receipt", "import"],
  asks: ["item_commit", "item_event", "trunk_commit"],
  aspects: { mission: "mission", landed: "landing history", ruling: "decide", held: "register --state held", domains: "domains", initiatives: "sprint", trunk: "landing" },
  run: newsRun,
};
