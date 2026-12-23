// What a command says when it is run with nothing to act on (NS-488): a short overview of what it works on, and
// one trailing line to the deeper form. A file whose name starts with _ is not itself a command. Plain text only:
// colour is applied at the edge (style.ts). Every overview reads and runs nothing.

import { basename } from "node:path";
import { catalog } from "../capabilities.ts";
import { clause, listed, show, type Worded } from "../frame.ts";
import type { RunContext } from "../execute.ts";
import { readRegister } from "../register.ts";

const SHOWN = 12;

/** Lines, then "… N more" when there are too many to be an overview. */
function capped(lines: string[], more: string): string[] {
  return lines.length > SHOWN ? [...lines.slice(0, SHOWN), `… ${lines.length - SHOWN} more (${more})`] : lines;
}

const say = (lines: string[]) => console.log(lines.join("\n"));

async function atlasOf(ctx: RunContext) {
  const { readAtlas } = await import("../facts.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  return { atlas: (await readAtlas(ctx.root, ctx.config, facts.items)).atlas, items: facts.items };
}

/** hs pin: the pins, as hs pins lists them, without running a proof. */
export async function pinOverview(ctx: RunContext, grep?: RegExp): Promise<void> {
  const { checkAtlasPins } = await import("../pins.ts");
  const { atlas } = await atlasOf(ctx);
  const atlasPins = (await checkAtlasPins(ctx.root, atlas, ctx.revision, (ctx.config as { pins?: { quarantine?: string } }).pins?.quarantine)).filter((p) => !grep || grep.test(`${p.name} ${p.capability}`));
  const own = Object.entries(ctx.config.pin ?? {}).filter(([n, p]) => !grep || grep.test(`${n} ${p.description ?? ""}`));
  if (!atlasPins.length && !own.length) return say(["no pins here: a claim in the atlas names its proof (a test), or hs pin add NAME --command C declares one"]);
  const lines = [
    ...own.map(([n, p]) => `· ${n.padEnd(28)} ${p.description ?? "declared in .haystack"}`),
    ...atlasPins.map((p) => `${p.holds ? "✓" : "✗"} ${p.name.padEnd(28)} ${p.capability}${p.holds ? "" : ` — ${p.detail[0] ?? ""}`}`.trimEnd()),
  ];
  const bad = atlasPins.filter((p) => !p.holds).length;
  say([`${atlasPins.length + own.length} pins${bad ? `, ${bad} not holding` : ""}`, ...capped(lines, "hs pins lists all"), "hs pin NAME shows one; hs pins --run runs the proofs"]);
}

/** hs ratchet: each ratchet with its last reading and baseline. */
export async function ratchetOverview(ctx: RunContext, grep?: RegExp): Promise<void> {
  const { readBaseline } = await import("../execute.ts");
  const { readings } = await import("../measure.ts");
  const list = Object.entries(ctx.config.ratchet ?? {}).filter(([n]) => !grep || grep.test(n));
  if (!list.length) return say(["no ratchets declared: hs ratchet add NAME --command C --compare nonincreasing sets one"]);
  const lines: string[] = [];
  for (const [name, r] of list) {
    const last = readings(ctx.root, { kind: "ratchet", name }).at(-1);
    const base = await readBaseline(ctx.root, r);
    lines.push(`${name.padEnd(20)} ${(last?.value !== undefined ? String(last.value) : "unread").padStart(7)}  baseline ${base ?? "none"}  ${r.compare ?? "nonincreasing"}`);
  }
  say([`${list.length} ratchets`, ...capped(lines, "hs ratchets lists all"), "hs ratchet NAME shows one; hs ratchets runs them"]);
}

/** hs trend: what has readings to trend. */
export async function trendOverview(ctx: RunContext): Promise<void> {
  const { readings, series } = await import("../measure.ts");
  const names = [...new Set([...Object.keys(ctx.config.ratchet ?? {}).map((n) => ["ratchet", n]), ...Object.keys(ctx.config.measure ?? {}).map((n) => ["measure", n])].map(([k, n]) => `${k} ${n}`))];
  if (!names.length) return say(["nothing to trend: no ratchets or measures declared"]);
  const lines = names.map((kn) => {
    const [kind, name] = kn.split(" ") as ["ratchet" | "measure", string];
    const n = series(readings(ctx.root, { kind, name }), 30).length;
    return `${kn.padEnd(30)} ${n ? `${n} reading${n === 1 ? "" : "s"}` : "no readings yet"}`;
  });
  say([...capped(lines, "hs measure lists all"), "hs trend NAME shows one's readings by revision; hs measure takes new readings"]);
}

/** hs validate: what can be validated, and the usage. */
export async function validateOverview(ctx: RunContext): Promise<void> {
  const { atlasPins } = await import("../pins.ts");
  const { atlas, items } = await atlasOf(ctx);
  const pins = atlasPins(atlas);
  const caps = new Map<string, number>();
  for (const p of pins) caps.set(p.capability, (caps.get(p.capability) ?? 0) + 1);
  const withPins = items.filter((i) => i.capability && caps.has(i.capability)).length;
  if (!pins.length) return say(["nothing to validate: no atlas pin claims anything yet", "hs validate ITEM|CAPABILITY|ASPECT|all runs the proofs the pins claim"]);
  const lines = [...caps].map(([c, n]) => `${c.padEnd(24)} ${n} pin${n === 1 ? "" : "s"}`);
  say([`${pins.length} pins over ${caps.size} capabilities${withPins ? `, ${withPins} register items reach them` : ""}`, ...capped(lines, "hs atlas shows all"), "hs validate ITEM|CAPABILITY|ASPECT|all runs those proofs and records them for hs verify"]);
}

/** hs adopt: where adoption stands, and the next step. */
export async function adoptOverview(ctx: RunContext): Promise<void> {
  const A = await import("../adopt.ts");
  const sh = await import("../shadow.ts");
  const provider = ctx.config.adopt?.provider;
  const runs = A.parityRuns(ctx.root);
  const lastRun = runs.at(-1);
  const shadows = sh.shadowObservations(ctx.root);
  const stand = [
    `provider  ${provider ? `${provider}${ctx.config.provider?.[provider]?.command ? "" : " (declared in [adopt] but has no command)"}` : "none configured"}`,
    `parity    ${lastRun ? `${lastRun.disagreements ? `${lastRun.disagreements} disagreements` : lastRun.established === false ? "not established" : "agrees"} at ${lastRun.revision.slice(0, 8)}` : "not run"}`,
    `shadow    ${shadows.length ? `${shadows.length} observation${shadows.length === 1 ? "" : "s"}` : "none recorded"}`,
  ];
  const next = !provider ? "hs adopt provider --command CMD   plans the files a provider-backed gate needs" : !lastRun ? "hs adopt parity   compares hs verify with the repository's own gate" : lastRun.disagreements || lastRun.established === false ? "hs adopt parity   again, once the disagreements are explained" : "hs adopt promote   once readiness holds";
  say([...stand, `next      ${next}`]);
}

/** hs provider: the configured providers, or how to add one. */
export function providerOverview(ctx: RunContext): void {
  const list = Object.entries(ctx.config.provider ?? {});
  if (!list.length) return say(["no providers configured: a provider is the repository's own runner for pins hs cannot read", "hs adopt provider --command CMD plans one; hs provider check --command CMD tries it"]);
  const lines = list.map(([n, p]) => `${n.padEnd(16)} ${p.command ? "pins" : ""}${p.command && p.patch ? " + " : ""}${p.patch ? "patch" : ""}  ${p.description ?? p.command ?? p.patch ?? ""}`.trimEnd());
  say([...lines, "hs provider check --name NAME runs one as hs will"]);
}

/** hs explain: the capabilities it can explain (NS-749). */
export function explainOverview(ctx: RunContext, json: boolean, whole: boolean, command: Worded): void {
  const caps = catalog(ctx.config);
  if (json) return console.log(JSON.stringify({ schema: 1, capabilities: caps.map((c) => ({ name: c.name, description: c.description })) }, null, 2));
  if (whole) return say(caps.map((c) => `${c.name.padEnd(20)} ${c.description ?? ""}`.trimEnd()));
  const names = listed(caps, (c) => c.name, "explain all", { most: 7 });
  show({
    name: "EXPLAIN",
    about: `${basename(ctx.root)} · which definition of a capability wins, and why`,
    lede: [names.filter((n) => !n.startsWith("…")).join(" · "), ...names.filter((n) => n.startsWith("…")), `Open one by its name: hs explain ${caps[0]?.name ?? "NAME"}`],
    aspects: [],
  }, command);
}

/** hs support: the repository's tasks, the first of them; hs support list has them all. */
export function supportOverview(ctx: RunContext, command: Worded): void {
  const tasks = Object.entries(ctx.config.support ?? {});
  const about = tasks.length
    ? `${basename(ctx.root)} · ${tasks.length} task${tasks.length === 1 ? "" : "s"} of this repository's own`
    : "no support tasks yet: [support.NAME] command = \"…\" in .haystack, or a script/NAME with a '# hs: …' line, makes one";
  show({
    name: "SUPPORT",
    about,
    aspects: [],
    ...(tasks.length
      ? { lede: listed(tasks, ([n, t]) => `${n.padEnd(14)}  ${clause(t.description ?? (t.script ? `from ${t.script}` : ""), 60)}`.trimEnd(), "support list"), after: ["Run one with hs NAME; hs support NAME --last shows how its last run ended."] }
      : {}),
  }, command);
}
