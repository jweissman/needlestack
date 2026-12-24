// hs repo at-stake (NS-772): the plan `at-stake` in words: what the changes of this checkout reach, and what to run. As every view, it is given
// `ask` and nothing else (views/nightly.ts).

import { clause, listed, type Frame } from "../frame.ts";
import { said, type AskPlan } from "../plans.ts";

export async function stake(ask: AskPlan) {
  const got = await ask("at-stake");
  if (!got) return undefined;
  const coverage = said(got);
  const reached = got.reached.rows;
  return { changed: got.changed.rows, reached, must_run: reached.filter((r) => r.state !== "proved").map((r) => r.spec), proves_now: got.proves.rows, notes: coverage.map((c) => c.says), coverage };
}

export type Stake = NonNullable<Awaited<ReturnType<typeof stake>>>;

const MOST = 4;
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function stakeFrame(s: Stake): Frame {
  const more = "repo at-stake --json";
  const reached = new Set(s.reached.map((r) => r.spec));
  // A changed spec is reached by itself, whatever reads it.
  const unread = s.changed.filter((c) => !c.specs && !reached.has(c.path));
  const claims = new Map(s.proves_now.map((p) => [`${p.capability}\0${p.pin}`, p]));
  const capabilities = new Map<string, number>();
  for (const p of claims.values()) capabilities.set(p.capability, (capabilities.get(p.capability) ?? 0) + 1);
  const names = [...capabilities].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c, n]) => `${c} ${n}`);
  const idle = s.reached.length - s.must_run.length;
  return {
    name: "at stake",
    about: s.changed.length ? `${many(s.changed.length, "file")} changed since the trunk` : "nothing is changed since the trunk",
    aspects: [
      ...(s.reached.length ? [{ name: "specs", value: [`${s.must_run.length} must run`, ...(idle ? [`${idle} proved as the files are now`] : [])],
        lines: listed(s.reached.filter((r) => r.state !== "proved"), (r) => clause(`${r.spec}  ${r.because === r.spec ? "changed" : `reads ${r.because}`}${r.files > 1 ? ` and ${r.files - 1} more` : ""}`, 110), more, { most: MOST }) }] : []),
      ...(names.length ? [{ name: "claims", value: [`${claims.size} proved by those specs`, ...names.slice(0, MOST), ...(names.length > MOST ? [`${names.length - MOST} more capabilities`] : [])] }] : []),
      ...(unread.length ? [{ name: "unread", value: `no recorded spec reads ${unread.length === s.changed.length ? "any of them" : `${unread.length} of them`}`, lines: listed(unread, (c) => c.path, more, { most: MOST - 1 }) }] : []),
      ...(s.must_run.length ? [{ name: "run", value: "hs repo at-stake --ids | hs proofs run -" }] : []),
    ],
    after: s.changed.length ? s.coverage.filter((c) => c.missing).map((c) => `· ${c.says}`) : [],
  };
}
