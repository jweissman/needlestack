// hs repo at-stake (NS-772): the plan `at-stake` in words: what the changes of this checkout reach, and what to run. As every view, it is given
// `ask` and nothing else (views/nightly.ts).

import { clause, listed, type Frame } from "../frame.ts";
import { said, type AskPlan } from "../plans.ts";

/** `assessed`: the specs hs assess says must run, and what it judged by. Those no record names, which the change reaches by import, must run too (NS-849). */
export async function stake(ask: AskPlan, assessed: { must_run: readonly string[]; judged?: string } = { must_run: [] }) {
  const got = await ask("at-stake");
  if (!got) return undefined;
  const coverage = said(got);
  const reached = got.reached.rows;
  const known = new Set(reached.map((r) => r.spec));
  const by_import = assessed.must_run.filter((s) => !known.has(s));
  return { changed: got.changed.rows, reached, by_import, must_run: [...reached.filter((r) => r.state !== "proved").map((r) => r.spec), ...by_import], proves_now: got.proves.rows, ...(assessed.judged ? { judged: assessed.judged } : {}), notes: coverage.map((c) => c.says), coverage };
}

export type Stake = NonNullable<Awaited<ReturnType<typeof stake>>>;

/** `far` is null where no import leads there; `red`: in how many CI runs it failed, and the last of them, where that is why it was picked. */
export interface Near { spec: string; far: number | null; ms: number; red?: { times: number; at: string } }

/**
 * hs repo at-stake --within SECONDS: what to run first, in the time there is. A changed spec is always one of them; one proved as the files are now, or
 * that [assess.lanes] sends elsewhere, never is. Up to half the time goes to the specs CI found red lately, by how often for what they cost, whether or not
 * the change is seen to reach them (NS-962); the rest to the nearest by import, cheapest first (NS-825). One with no time kept is taken for a slow one: as
 * long as nine in ten of those that have a time. What each was measured to find is in docs/haystack/facts.md. `here` says whether a spec CI names is a file still.
 */
export async function within(ask: AskPlan, seconds: number, here: (spec: string) => boolean = () => true) {
  const got = await ask("near");
  if (!got) return undefined;
  const past = got.changed.rows.length ? await ask("lately-red") : undefined;
  const due = got.near.rows.filter((r) => r.state !== "proved" && !r.lane);
  const timed = (rows: readonly { ms: number | null }[]) => rows.flatMap((r) => (r.ms === null ? [] : [r.ms])).sort((a, b) => a - b);
  const near = timed(got.near.rows);
  const times = near.length ? near : timed(past?.red.rows ?? []);
  const slow = times[Math.floor(times.length * 0.9)] ?? 0;
  const far = new Map(due.map((r) => [r.spec, r.far]));
  const picked = new Map<string, Near>();
  let left = seconds * 1000;
  const take = (n: Near) => ((left -= n.ms), picked.set(n.spec, n));
  for (const r of due) if (r.far === 0) take({ spec: r.spec, far: 0, ms: r.ms ?? slow });
  let half = Math.min(left, seconds * 500);
  const red = (past?.red.rows ?? []).filter((r) => r.state !== "proved" && !r.lane && !picked.has(r.spec) && here(r.spec)).map((r) => ({ ...r, ms: r.ms ?? slow }));
  for (const r of red.sort((a, b) => b.weight / Math.max(b.ms, 20) - a.weight / Math.max(a.ms, 20)))
    if (r.ms <= half) (half -= r.ms), take({ spec: r.spec, far: far.get(r.spec) ?? null, ms: r.ms, red: { times: r.times, at: r.at } });
  let further = 0;
  for (const r of due.map((r) => ({ ...r, ms: r.ms ?? slow })).sort((a, b) => a.far - b.far || a.ms - b.ms)) {
    if (picked.has(r.spec)) continue;
    if (r.ms > left) further++;
    else take({ spec: r.spec, far: r.far, ms: r.ms });
  }
  const run = [...picked.values()];
  const coverage = said({ ...got, ...past });
  return {
    within: seconds, changed: got.changed.rows, /** How many specs CI found red, of the runs mirrored here. */ reds: past?.red.rows.length, first: run, /** Their names: what --ids prints. */ must_run: run.map((r) => r.spec), seconds: Math.round(run.reduce((n, r) => n + r.ms, 0) / 100) / 10, further,
    proved: got.near.rows.filter((r) => r.state === "proved").length, elsewhere: got.near.rows.filter((r) => r.state !== "proved" && r.lane).length, untimed: due.filter((r) => r.ms === null).length, timed: times.length, notes: coverage.map((c) => c.says), coverage,
  };
}

export type Within = NonNullable<Awaited<ReturnType<typeof within>>>;

const FAR = (n: number | null) => (n === null ? "" : n === 0 ? "changed" : many(n, "step") + " away");
const WHY = (r: Near) => (r.red ? [`red in ${many(r.red.times, "CI run")}, last ${r.red.at.slice(0, 10)}`, FAR(r.far)].filter(Boolean).join(", ") : FAR(r.far));

export function withinFrame(w: Within): Frame {
  const rest = [w.further ? `${w.further} further off, or longer than what is left: the gate's and CI's` : "", w.elsewhere ? `${w.elsewhere} that [assess.lanes] sends elsewhere` : "", w.proved ? `${w.proved} proved as the files are now` : ""].filter(Boolean);
  const command = `repo at-stake --within ${w.within}`;
  return {
    name: "at stake",
    about: w.changed.length ? `${many(w.changed.length, "file")} changed since the trunk` : "nothing is changed since the trunk",
    aspects: w.changed.length ? [
      { name: "first", value: w.first.length ? [`${many(w.first.length, "spec")}, ${w.seconds} s by their kept times`, ...(w.untimed ? [`${w.untimed} reached with no time kept, taken for slow`] : [])] : "no spec is reached by an import", lines: listed(w.first, (r) => `${(r.ms / 1000).toFixed(1).padStart(5)} s  ${r.spec}  ${WHY(r)}`, `${command} --json`, { most: 8 }) },
      ...(rest.length ? [{ name: "not", value: rest }] : []),
      ...(w.first.length ? [{ name: "run", value: `hs ${command} --ids gives their names to your test command` }] : []),
    ] : [],
    after: [...w.coverage.filter((c) => c.missing && c.of !== "proofs" && c.of !== "ci").map((c) => `· ${c.says}`), ...(w.reds === 0 ? ["· by nearness alone: no CI run kept here names a spec that failed (hs facts refresh github)"] : [])],
  };
}

const MOST = 4;
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** `cost`: what running them takes and what to run in its place, in words, where that is long (NS-1027). `recorded`: how many specs have a record. */
export function stakeFrame(s: Stake, cost?: { takes: string; instead: string }, recorded = 1): Frame {
  const more = "repo at-stake --json";
  const reached = new Set(s.reached.map((r) => r.spec));
  // A changed spec is reached by itself, whatever reads it.
  const apart = s.reached.filter((r) => r.because === null);
  // Where no spec is on record it is true of every file, and says nothing of these: what they reach is said by import (NS-1028).
  const unread = recorded || !s.by_import.length ? s.changed.filter((c) => !c.specs && !reached.has(c.path)) : [];
  const claims = new Map(s.proves_now.map((p) => [`${p.capability}\0${p.pin}`, p]));
  const capabilities = new Map<string, number>();
  for (const p of claims.values()) capabilities.set(p.capability, (capabilities.get(p.capability) ?? 0) + 1);
  const names = [...capabilities].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c, n]) => `${c} ${n}`);
  const due = new Set(s.must_run);
  const again = [...claims.values()].filter((p) => due.has(p.spec)).length;
  const idle = s.reached.length + s.by_import.length - s.must_run.length;
  return {
    name: "at stake",
    about: s.changed.length ? `${many(s.changed.length, "file")} changed since the trunk` : "nothing is changed since the trunk",
    aspects: [
      ...(s.reached.length || s.by_import.length ? [{ name: "specs", value: [`${s.must_run.length} must run`, ...(s.by_import.length ? [`${s.by_import.length} of them reached by import, with no whole record of what they read`] : []), ...(apart.length ? [`${apart.length} of them for something other than these files`] : []), ...(idle ? [`${idle} proved as the files are now`] : [])],
        lines: listed([...s.reached.filter((r) => r.state !== "proved"), ...s.by_import.map((spec) => ({ spec, because: "", files: 0, why: null }))], (r) => r.because === "" ? `${r.spec}  by import` : r.because === null ? clause(`${r.spec}  ${r.why}`, 110) : clause(`${r.spec}  ${r.because === r.spec ? "changed" : `reads ${r.because}`}${r.files > 1 ? ` and ${r.files - 1} more` : ""}`, 110), more, { most: MOST }) }] : []),
      ...(names.length ? [{ name: "claims", value: [`${claims.size} rest on ${s.by_import.length ? "the specs with a record" : "those specs"}`, ...(again && again < claims.size ? [`${again} on what must run`] : []), ...names.slice(0, MOST), ...(names.length > MOST ? [`${names.length - MOST} more capabilities`] : [])] }] : []),
      ...(unread.length ? [{ name: "unread", value: `no recorded spec reads ${unread.length === s.changed.length ? "any of them" : `${unread.length} of them`}`, lines: listed(unread, (c) => c.path, more, { most: MOST - 1 }) }] : []),
      ...(unread.length && !s.must_run.length && !s.reached.length ? [{ name: "near", value: "hs repo at-stake --within 60 gives the specs nearest by import, for a minute" }] : []),
      ...(s.must_run.length && cost ? [{ name: "first", value: cost.instead }] : []),
      ...(s.must_run.length ? [{ name: "run", value: "hs repo at-stake --ids | hs proofs run -", lines: cost ? [cost.takes] : [] }] : []),
    ],
    after: s.changed.length ? [...s.coverage.filter((c) => c.missing && !(s.judged && c.of === "proofs")).map((c) => `· ${c.says}`), ...(s.judged && s.by_import.length ? [`· ${s.judged}`] : [])] : [],
  };
}
