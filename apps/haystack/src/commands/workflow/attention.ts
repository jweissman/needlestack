import { basename } from "node:path";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function attentionRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // NS-322: one feed, by rules; the steward, needle and the pals read the same answer.
  const { gatherAttention, gatherChanges, attentionFrame, ownersLine } = await import("../../attention.ts");
  if (call.o.flags.has("changes")) throw new Error("--changes wants a name: who is told, such as --changes slack");
  const name = one(call.o, "changes");
  if (name !== undefined) {
    // NS-381: silence is the answer when nothing changed, so whatever carries this message sends nothing.
    const { renderChanges } = await import("../../changes.ts");
    const changes = await gatherChanges(ctx, name);
    if (json) console.log(JSON.stringify({ schema: 1, name, changes }, null, 2));
    else if (changes.length) console.log(renderChanges(changes));
    return 0;
  }
  const a = await gatherAttention(ctx);
  if (json) {
    const mission = await (await import("../../news.ts")).missionHead(ctx);
    return console.log(JSON.stringify(mission ? { mission, ...a } : a, null, 2)), 0;
  }
  const { show } = await import("../../frame.ts");
  const about = basename(ctx.root);
  const word = call.action;
  // A word whose part is empty now is still a word: it says that it is empty.
  if (word === "owners") return show({ name: "ATTENTION owners", about, aspects: [], after: [a.owners ? ownersLine(a.owners) : "no open work"] });
  return show(attentionFrame(a, about), command, word);
}

export const command: Command = {
  name: "attention",
  group: "workflow",
  family: "status",
  order: 110,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "what needs you now, what is ready to take, what just landed, and that the rest is quiet",
  usage: [
    "attention [WORD] [--json]             what needs you now, what is ready, what just landed; a part with nothing in it is left out",
    "attention --changes NAME [--json]     only what changed since NAME last asked, and nothing at all when nothing did",
  ],
  reads: ["items", "verify"],
  facts: ["receipt", "lane"],
  aspects: { needs: "here", next: "here", trunk: "here", lanes: "here", queue: "here", ready: "here", landed: "here", watching: "here", owners: "" },
  run: attentionRun,
};
