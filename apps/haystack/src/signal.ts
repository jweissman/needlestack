// The first thing a report on the state of things says (NS-1083): is main red or green, and what stands between here and the milestone in hand. Both are read
// from what is already known: the last answer of the declared trunk_status task, and the slice that the [plan] command names. Nothing asks another machine.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { basename, dirname } from "node:path";
import type { Aspect } from "./frame.ts";
import { commonDirOf } from "./gitmemo.ts";
import { read as readLedger } from "./ledger.ts";
import type { PlanSlice } from "./next-plan.ts";
import type { Item } from "./register.ts";
import { isDefect } from "./register-item.ts";
import { since } from "./style.ts";

export interface TrunkSignal {
  state: "green" | "red" | "unknown";
  /** The [land] trunk_status task, when one is declared. */
  task?: string;
  /** When the last receipt was taken (a red state: when it turned red) and at which revision. */
  at?: string;
  since?: string;
  revision?: string;
  why: string;
}

/** The milestone in hand: its own items and no others, so what is wished for after it is not counted against it. */
export interface Toward {
  name: string;
  closed: number;
  of: number;
  /** Its open items that hold it back, by the rule the plan gives (P0 and P1 defects unless it says otherwise), the most pressing first. */
  blocking: string[];
  /** Ids the plan names and the register does not have: counted nowhere. */
  unknown: number;
}
export interface Signal { main: TrunkSignal; toward?: Toward }

/** An answer about main older than this is what it was, and not what it is. */
const OLD_MS = 24 * 60 * 60_000;

/** What the declared task last said of the trunk. Red is only exit 1 (as hs landing run reads it); anything else that is not a pass is unknown. */
export function trunkSignal(root: string, config: HaystackConfig): TrunkSignal {
  const task = config.land?.trunk_status;
  if (!task) return { state: "unknown", why: "no [land] trunk_status declared" };
  // The trunk is the same from every working tree, and landings ask of it in the main one: what was heard there counts here.
  const common = commonDirOf(root);
  const main = common && basename(common) === ".git" ? dirname(common) : root;
  const mine = [...new Set([root, main])].flatMap((tree) => readLedger(tree)).filter((e) => e.capability === `repo:${task}`).sort((a, b) => a.finished_at.localeCompare(b.finished_at));
  const last = mine.at(-1);
  if (!last) return { state: "unknown", task, why: `repo:${task} has no recorded result yet` };
  const isRed = (e: typeof last) => e.status === "failed" && e.digest.exit_code === 1;
  const state = last.status === "passed" ? "green" : isRed(last) ? "red" : "unknown";
  let from = last.finished_at;
  if (state === "red") for (let k = mine.length - 2; k >= 0 && isRed(mine[k]!); k--) from = mine[k]!.finished_at;
  const exit = last.digest.exit_code;
  return { state, task, at: last.finished_at, ...(state === "red" ? { since: from } : {}), revision: last.revision, why: `repo:${task} ${last.status}${exit != null ? ` (exit ${exit})` : ""}` };
}

export function towardOf(slice: PlanSlice, items: Item[]): Toward {
  const byId = new Map(items.map((i) => [i.id, i]));
  const mine = [...new Set(slice.members)];
  const known = mine.flatMap((id) => byId.get(id) ?? []);
  const pri = slice.gate.pri.map((p) => p.toUpperCase());
  const holds = (i: Item) => i.state !== "closed" && i.state !== "held" && pri.includes(i.pri.toUpperCase()) && (slice.gate.kinds ? slice.gate.kinds.includes(i.kind) : isDefect(i));
  return {
    name: slice.name,
    closed: known.filter((i) => i.state === "closed").length,
    of: known.length,
    blocking: known.filter(holds).sort((a, b) => a.pri.localeCompare(b.pri)).map((i) => i.id),
    unknown: mine.length - known.length,
  };
}

export async function signalOf(ctx: { root: string; config: HaystackConfig }): Promise<Signal> {
  const main = trunkSignal(ctx.root, ctx.config);
  if (!ctx.config.plan?.command) return { main };
  const { readPlan } = await import("./next-plan.ts");
  const { readRegister } = await import("./register.ts");
  const slice = (await readPlan(ctx)).view?.slice;
  const toward = slice && towardOf(slice, (await readRegister(ctx.root, ctx.config.register)).items);
  return toward?.of ? { main, toward } : { main };
}

/** The verdict in a word or two, for beside the big number: what is wrong if something is, and no mood. */
export function verdictOf({ main, toward }: Signal): { word: string; role: "pass" | "fail" | "unknown" } | undefined {
  if (main.state === "red") return { word: "MAIN IS RED", role: "fail" };
  if (!toward) return undefined;
  return toward.blocking.length ? { word: `${toward.blocking.length} IN THE WAY`, role: "fail" } : { word: "NOTHING URGENT", role: "pass" };
}

/** The rows, first in the report. One is left out where nothing was ever declared for it to say. */
export function signalRows({ main, toward: t }: Signal, now = new Date()): Aspect[] {
  const rows: Aspect[] = [];
  if (main.task) {
    const ago = main.at ? since(main.at, now.getTime()) : "";
    const old = !!main.at && now.getTime() - Date.parse(main.at) > OLD_MS;
    const ask = `hs repo:${main.task} asks`;
    if (main.state === "unknown") rows.push({ name: "main", mark: "?", value: [main.at ? `not known: the last look, ${ago}, could not say` : "not known: nobody has looked yet", ask] });
    else if (old) rows.push({ name: "main", mark: "?", value: [`not known now: it was ${main.state} ${ago}`, ask] });
    else if (main.state === "red") rows.push({ name: "main", mark: "✗", value: [`RED since ${since(main.since!, now.getTime())}`, `looked ${ago}`] });
    else rows.push({ name: "main", mark: "✓", value: `green, ${ago}` });
  }
  if (t) {
    const few = t.blocking.slice(0, 3).join(" ");
    rows.push({
      name: "toward",
      mark: t.blocking.length ? "✗" : "✓",
      value: [t.name, t.blocking.length ? `${t.blocking.length} must be fixed first: ${few}${t.blocking.length > 3 ? " …" : ""}` : "nothing urgent stands in the way", `${t.closed} of ${t.of} items closed`, ...(t.unknown ? [`${t.unknown} named that the register does not have`] : [])],
    });
  }
  return rows;
}
