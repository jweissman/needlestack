import type { Call, Command } from "../registry.ts";

async function trendRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  if (!action) {
    const { readings, series, sparkline } = await import("../../measure.ts");
    const all = [...Object.keys(ctx.config.ratchet ?? {}).map((n) => ["ratchet", n] as const), ...Object.keys(ctx.config.measure ?? {}).map((n) => ["measure", n] as const)].map(([kind, name]) => {
      const values = series(readings(ctx.root, { kind, name }), 30).map((x) => x.value);
      return { name, values, spark: values.length ? sparkline(values) : "" };
    });
    if (json) return console.log(JSON.stringify(all.map(({ name, values }) => ({ name, values })), null, 2)), 0;
    if (o.flags.has("all") && all.length) {
      for (const s of all) console.log(`${s.name.padEnd(30)} ${s.values.length ? `${s.values.length} reading${s.values.length === 1 ? "" : "s"}` : "no readings yet"}`);
      return 0;
    }
    const { show } = await import("../../frame.ts");
    const page = (await import("../../lists.ts")).trendFrame(ctx.root, all);
    return show(page, { name: "trend", aspects: Object.fromEntries(page.aspects.filter((a) => a.name !== "more").map((a) => [a.name, "here"])) });
  }
  const { readings, series, sparkline } = await import("../../measure.ts");
  const s = series(readings(ctx.root, { name: action }).filter((r) => r.kind !== "pin"), 30);
  if (!s.length) {
    if (json) return console.log("[]"), 0;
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
  family: "proof",
  order: 120,
  mode: "show",
  booleans: ["all"],
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "one ratchet's or measure's readings by revision",
  usage: [
    "trend [--all] [--json]                each ratchet and measure: its readings in outline and the value now (--all: every one)",
    "trend NAME [--json]                   one ratchet's or measure's readings by revision",
  ],
  reads: ["readings"],
  run: trendRun,
};
