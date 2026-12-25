import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

async function trendRun(call: Call): Promise<Report> {
  const { o, action } = call;
  const ctx = await call.context();
  const { readings, series, sparkline } = await import("../../measure.ts");
  if (!action) {
    const all = [...Object.keys(ctx.config.ratchet ?? {}).map((n) => ["ratchet", n] as const), ...Object.keys(ctx.config.measure ?? {}).map((n) => ["measure", n] as const)].map(([kind, name]) => {
      const values = series(readings(ctx.root, { kind, name }), 30).map((x) => x.value);
      return { name, values, spark: values.length ? sparkline(values) : "" };
    });
    const data = all.map(({ name, values }) => ({ name, values }));
    if (o.flags.has("all") && all.length) return { data, page: all.map((s) => `${s.name.padEnd(30)} ${s.values.length ? `${s.values.length} reading${s.values.length === 1 ? "" : "s"}` : "no readings yet"}`).join("\n") };
    const page = (await import("../../lists.ts")).trendFrame(ctx.root, all);
    return { data, page, of: { name: "trend", aspects: Object.fromEntries(page.aspects.filter((a) => a.name !== "more").map((a) => [a.name, "here"])) } };
  }
  const s = series(readings(ctx.root, { name: action }).filter((r) => r.kind !== "pin"), 30);
  if (!s.length && !ctx.config.ratchet?.[action] && !ctx.config.measure?.[action]) throw new Error(`no ratchet or measure ${action}; hs trend --all lists them`);
  if (!s.length) return { data: [], page: `no readings for ${action} yet — run hs measure` };
  const values = s.map((x) => x.value);
  const head = `${action}  ${sparkline(values)}  min ${Math.min(...values)} · max ${Math.max(...values)} · now ${values.at(-1)}`;
  return { data: s, page: [head, ...s.slice(-10).map((x) => `  ${x.revision.padEnd(16)} ${String(x.value).padStart(8)}  ${x.at.slice(0, 16).replace("T", " ")}`)].join("\n") };
}

export const command: Command = {
  name: "trend",
  group: "core",
  family: "proof",
  order: 120,
  mode: "show",
  booleans: ["all"],
  hidden: true, // moved (NS-500)
  now: "measure NAME --trend",
  summary: "one ratchet's or measure's readings by revision",
  usage: [
    "trend [--all] [--json]                each ratchet and measure: its readings in outline and the value now (--all: every one)",
    "trend NAME [--json]                   one ratchet's or measure's readings by revision",
  ],
  reads: ["readings"],
  run: trendRun,
};
