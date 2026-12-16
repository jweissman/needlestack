// hs steward (NS-295: one file per command, NS-382: the directory is the registry).

import { join } from "node:path";
import { readRegister } from "../../../../haystack/src/register.ts";
import { self } from "../../../../../packages/protocol/src/build.ts";
import { one } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function stewardRun(call: Call): Promise<number | undefined> {
  const { o, action } = call;
  const ctx = await call.context();
  // Haystack's own agent wearing a pal's face (steward.ts): it answers @steward in the rooms by running Haystack's
  // named commands under [steward] grant, and speaks for the household in a daily digest.
  const St = await import("../steward.ts");
  const { Postbox } = await import("../../../../../packages/postbox/src/postbox.ts");
  const { mindOf } = await import("../../../../haystack/src/doctor.ts");
  const box = new Postbox();
  if (action === "digest") {
    const { projectHealth, healthLine } = await import("../../../../haystack/src/health.ts");
    const S = await import("../../../../haystack/src/sprint.ts");
    const { items: _, ...h } = await projectHealth(ctx.root, ctx.config);
    const sp = S.currentSprint(ctx.root, ctx.config);
    const facts = await readRegister(ctx.root, ctx.config.register);
    const text = St.digest(box, { health: healthLine(h), sprint: sp ? `${sp.id} · ${S.progress(sp, facts.items).map((p) => `${p.stream} ${p.done}/${p.total}`).join(" · ")}` : undefined });
    console.log(text);
    if (o.flags.has("apply")) {
      box.post({ from: { name: St.STEWARD.name, emoji: St.STEWARD.emoji, kind: "pal" }, board: "room:lounge", body: text });
      const env = (ctx.config as { steward?: { slack_env?: string } }).steward?.slack_env ?? "STEWARD_SLACK_WEBHOOK";
      const slack = await St.toSlack(text, process.env[env]).catch(() => false);
      console.log(`\nposted in the lounge${slack ? " and to Slack" : ` (Slack: set ${env} to a webhook URL)`}`);
    } else console.log("\n(dry run: --apply posts it in the lounge, and to Slack when configured)");
    return 0;
  }
  const hs = self(join(import.meta.dir, "..", "..", "..", "..", "haystack", "src", "cli.ts"));
  const mind = o.flags.has("no-mind") ? undefined : mindOf(ctx.config);
  const round = async () => {
    const r = await St.steward(ctx, { box, hs, mind });
    for (const a of r.answered) console.log(`${new Date().toISOString().slice(11, 19)} answered ${a.post}: ${a.command ?? "none"}${a.ran ? "" : " (not run)"}`);
  };
  if (o.flags.has("once") || action === "once") return await round(), 0;
  console.log(`🧭 the steward is listening for @steward in the rooms (grants: ${St.grantsOf(ctx.config).join(", ")}) — Ctrl-C to stop`);
  for (;;) {
    await round().catch((e) => console.error(`steward: ${(e as Error).message}`));
    await Bun.sleep(Number(one(o, "every") ?? 10) * 1000);
  }
}

export const command: Command = {
  name: "steward",
  group: "agents",
  order: 70,
  mode: "serve",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["no-mind", "once"],
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "Haystack's agent with a pal's face: answers @steward by running named hs commands",
  usage: ["steward [once] [--every S] [--no-mind]", "                                      Haystack's agent with a pal's face (🧭): answers @steward in the rooms by", "                                      running hs's named commands under [steward] grant (read by default)", "steward digest [--apply]              the day in the household and the meter; --apply posts it (and to Slack)"],
  beyond: ["postbox"],
  experimental: true,
  run: stewardRun,
};
