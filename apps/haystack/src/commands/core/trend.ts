// hs trend (NS-295: one file per command, NS-382: the directory is the registry).

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function trendRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  if (!action) {
    await (await import("../_bare.ts")).trendOverview(ctx);
    return 0;
  }
  const { readings, series, sparkline } = await import("../../measure.ts");
  const s = series(readings(ctx.root, { name: action }).filter((r) => r.kind !== "pin"), 30);
  if (!s.length) {
    console.log(`no readings for ${action} yet — run hs measure`);
    return 0;
  }
  if (json) console.log(JSON.stringify(s, null, 2));
  else {
    console.log(`${action}  ${sparkline(s.map((x) => x.value))}  min ${Math.min(...s.map((x) => x.value))} · max ${Math.max(...s.map((x) => x.value))} · now ${s.at(-1)!.value}`);
    for (const x of s.slice(-10)) console.log(`  ${x.revision.padEnd(16)} ${String(x.value).padStart(8)}  ${x.at.slice(0, 16).replace("T", " ")}`);
  }
  return 0;
}

export const command: Command = {
  name: "trend",
  group: "core",
  order: 120,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "one ratchet's or measure's readings by revision",
  usage: ["trend NAME                            one ratchet's or measure's readings by revision"],
  reads: ["readings"],
  run: trendRun,
};
