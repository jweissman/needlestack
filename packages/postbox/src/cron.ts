// Five-field cron (minute hour day-of-month month day-of-week), local time.
// Supports *, n, a-b, lists and /step. Day-of-month and day-of-week OR together
// when both are restricted, as in Vixie cron.

type Field = Set<number>;

export interface Cron {
  source: string;
  minute: Field;
  hour: Field;
  dom: Field;
  month: Field;
  dow: Field;
  domAny: boolean;
  dowAny: boolean;
}

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 6],
];

function field(text: string, [lo, hi]: [number, number]): Field {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const [range = "", stepText] = part.split("/");
    const step = stepText ? Number(stepText) : 1;
    let [a, b] = range === "*" ? [lo, hi] : range.split("-").map(Number) as [number, number?];
    if (b === undefined) b = stepText ? hi : a;
    if (![a, b, step].every(Number.isInteger) || a < lo || b > hi + (hi === 6 ? 1 : 0) || a > b || step < 1)
      throw new Error(`bad cron field "${text}"`);
    for (let n = a; n <= b; n += step) out.add(hi === 6 && n === 7 ? 0 : n);
  }
  return out;
}

export function parseCron(source: string): Cron {
  const parts = source.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`cron needs 5 fields: "${source}"`);
  const [minute, hour, dom, month, dow] = parts.map((p, i) => field(p, RANGES[i]!)) as Field[];
  return { source, minute: minute!, hour: hour!, dom: dom!, month: month!, dow: dow!, domAny: parts[2] === "*", dowAny: parts[4] === "*" };
}

export function matches(c: Cron, d: Date): boolean {
  if (!c.minute.has(d.getMinutes()) || !c.hour.has(d.getHours()) || !c.month.has(d.getMonth() + 1)) return false;
  const dom = c.dom.has(d.getDate());
  const dow = c.dow.has(d.getDay());
  if (c.domAny && c.dowAny) return true;
  if (c.domAny) return dow;
  if (c.dowAny) return dom;
  return dom || dow;
}

/** The first matching minute strictly after `after`, within about a year. */
export function nextAfter(c: Cron, after: Date): Date | undefined {
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (matches(c, d)) return d;
    d.setMinutes(d.getMinutes() + 1);
  }
  return undefined;
}

/** Due when an occurrence has passed since the schedule last ran (or was first seen). Missed runs coalesce into one. */
/** How recently an occurrence must have come round to count when the ticker looks. */
export const GRACE_MS = 2 * 60_000;

/**
 * Is an occurrence due now? **Missed is lost**: an occurrence counts only if it came round in the last
 * `graceMs` (and after the last run). Whatever came round while the machine slept, or nobody was
 * ticking, is not replayed on waking; the next occurrence will come.
 */
export function isDue(c: Cron, since: Date, now: Date, graceMs = GRACE_MS): boolean {
  const from = new Date(Math.max(since.getTime(), now.getTime() - graceMs));
  const next = nextAfter(c, from);
  return !!next && next <= now;
}
