// The age and pace of the work in hs stats register (NS-745, NS-67): a view of two named questions. It is given their rows and puts them into words;
// it reads no file, no git and no database itself.

import type { AskReport } from "./_nightly.ts";

interface Age { id: string; opened: string | null; how: "filed" | "named" | "numbered" | "unknown"; days: number | null }
interface Week { week: string; known: "whole" | "part" | "none"; opened: number | null; closed: number | null; open_at_end: number | null; median_days_to_close: number | null; in_commits: number }

export interface Flow {
  ages: { open: number; filed: number; at_least: number; unknown: number; median_days: number | null; median_at_least: boolean; oldest: { id: string; days: number; at_least: boolean }[] };
  weeks: Week[];
  notes: string[];
}

/** `since`: the day the register itself writes beside an item's state, which counts where it is the earlier. Undefined where hs keeps no history. */
export async function flowOf(ask: AskReport, since: ReadonlyMap<string, string>, now = new Date()): Promise<Flow | undefined> {
  const answer = await ask("item-ages", {});
  const weekly = answer && (await ask("weekly-flow", {}));
  if (!answer || !weekly) return undefined;
  const all = (answer.rows as unknown as Age[]).map((r) => {
    const written = since.get(r.id)?.slice(0, 10);
    // A day a person wrote is a day, not a bound: the item was opened then.
    return written && (!r.opened || written <= r.opened) ? { id: r.id, days: Math.floor((now.getTime() - Date.parse(written)) / 86_400_000), at_least: false } : { id: r.id, days: r.days, at_least: r.how !== "filed" };
  });
  const known = all.flatMap((x) => (x.days === null ? [] : [{ ...x, days: x.days }])).sort((a, b) => b.days - a.days);
  const middle = known[Math.floor((known.length - 1) / 2)];
  const bound = known.filter((x) => x.at_least).length;
  return {
    ages: { open: all.length, filed: known.length - bound, at_least: bound, unknown: all.length - known.length, median_days: middle?.days ?? null, median_at_least: !!middle?.at_least, oldest: known.slice(0, 3) },
    weeks: weekly.rows as unknown as Week[],
    notes: [...new Set([...answer.notes, ...weekly.notes])].filter((n) => !n.startsWith("current state")),
  };
}

/** Whole from ten up; one place below it. */
const one = (n: number) => String(Math.abs(n) >= 10 ? Math.round(n) : Math.round(n * 10) / 10);

export function renderFlow(f: Flow): string[] {
  const a = f.ages;
  const out: string[] = [];
  if (a.open) {
    const how = [a.filed ? `${a.filed} dated` : "", a.at_least ? `${a.at_least} by the first commit that names them or a later number, so at least so old` : "", a.unknown ? `${a.unknown} unknown` : ""].filter(Boolean).join(" · ");
    out.push(`  age        ${a.median_days === null ? "unknown" : `half the open items are at least ${a.median_days}d old`} (${how})`);
    if (a.oldest.length) out.push(`  oldest     ${a.oldest.map((o) => `${o.id} (${o.at_least ? "≥" : ""}${o.days}d)`).join(" · ")}`);
  }
  const shown = f.weeks.filter((w, i) => w.known !== "none" || w.in_commits || i === 0);
  const cell = (v: number | null, w: Week) => (v === null ? "?" : `${w.known === "part" ? "≥" : ""}${v}`).padStart(7);
  out.push("  week from    opened closed   open  days to close  items in commits");
  for (const w of shown) out.push(`  ${w.week}  ${cell(w.opened, w)}${cell(w.closed, w)}${(w.open_at_end === null ? "?" : String(w.open_at_end)).padStart(7)}${(w.median_days_to_close === null ? "–" : one(w.median_days_to_close)).padStart(15)}${String(w.in_commits).padStart(18)}`);
  const whole = f.weeks.filter((w) => w.known === "whole");
  if (whole.length > 1) {
    const mean = (k: "opened" | "closed") => whole.reduce((n, w) => n + w[k]!, 0) / whole.length;
    const [opened, closed] = [mean("opened"), mean("closed")];
    const [o, c] = [one(opened), one(closed)];
    const net = Number(one(opened - closed));
    out.push(`  pace       ${o} opened and ${c} closed a week over ${whole.length} whole weeks: open work ${net > 0 ? `grows by ${net} a week` : net < 0 ? `shrinks by ${-net} a week` : "holds level"}`);
  }
  if (f.weeks.some((w) => w.known === "none" && w.in_commits)) out.push("  ?          the register's history begins later (where a provider keeps it, hs facts refresh register --commits N reads further back)");
  out.push(...f.notes.map((n) => `  ·          ${n}`));
  return out;
}
