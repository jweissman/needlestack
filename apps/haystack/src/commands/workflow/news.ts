// hs news (NS-434). Workflow group: it says what moved and what needs a person, beside attention and the sprint.
// It reads evidence only (the mission, boundary, landing receipts, register) and writes nothing.

import { one, partialWords } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function newsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { gatherNews } = await import("../../news.ts");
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
  const news = await gatherNews(ctx, { since: from, label });
  console.log(json ? JSON.stringify(news, null, 2) : news.lines.length ? news.lines.join("\n") : "nothing to report");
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
  facts: ["receipt", "item_event", "import"],
  run: newsRun,
};
