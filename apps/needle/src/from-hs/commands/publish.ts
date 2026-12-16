import { collecting } from "../../../../haystack/src/observation.ts";
import { readNeedleConfig } from "../../config.ts";
import { one } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

/** Puts the sheets on the shelf; wake runs it too. */
export async function publishNow(call: Call): Promise<number> {
  const { o, json } = call;
  const ctx = collecting(await call.context());
  const { publishReports, projectSlug, TOPICS } = await import("../publish.ts");
  const topics = (one(o, "topics")?.split(",").map((t) => t.trim()) ?? [...TOPICS]) as (typeof TOPICS)[number][];
  const bad = topics.filter((t) => !(TOPICS as readonly string[]).includes(t));
  if (bad.length) return console.error(`publish: no topic ${bad.join(", ")} (topics: ${TOPICS.join(", ")})`), 2;
  const id = await readNeedleConfig(ctx.root).then((c) => c.repository.id).catch(() => undefined);
  const done = await publishReports(ctx, projectSlug(ctx.root, id), topics);
  if (json) console.log(JSON.stringify({ published: done }, null, 2));
  else for (const d of done) console.log(`  • published ${d.topic}: ${d.summary}`);
  return 0;
}

export const command: Command = {
  name: "publish",
  group: "workflow",
  order: 150,
  mode: "publish",
  hidden: true, // moved with needle (docs/decisions/2026-12-16-agent-commands-leave-hs.md)
  summary: "put Haystack's reports on the postbox shelf",
  usage: ["publish [--topics stats,punchlist,verify,atlas]", "                                      put Haystack's reports on the postbox shelf (~/.postbox)"],
  reads: ["summary", "atlas", "verify"],
  run: publishNow,
};
