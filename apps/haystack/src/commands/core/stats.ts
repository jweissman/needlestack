import { MOVES } from "../moves.ts";
import { counted } from "../kit.ts";
import { observed } from "../../observation.ts";
import type { RunContext } from "../../run-context.ts";
import type { Call, Command } from "../registry.ts";

// 2: `health`, the blended score, gave way to `readiness` (NS-764).
const STATS_SCHEMA = 2;

/** Everything the report reads, in one piece: what is kept between runs (NS-521). */
interface Computed {
  stats: import("../../stats.ts").Stats;
  mission: import("../../missions.ts").MissionView | null;
  sprint: { id: string; start: string; end: string } | null;
  signal: import("../../signal.ts").Signal;
  /** What was to be said of a provider's age when this was made (NS-1093). */
  stale?: import("../../staleness.ts").StaleNote[];
  /** How old the open work is and how fast it moves (NS-745), once a section or --json has asked for it; null where hs keeps no history. */
  flow?: import("../../views/flow.ts").Flow | null;
  /** Readiness in counts, once --json has asked for it: another command's (hs readiness), kept for the callers that read it here (NS-645). */
  readiness?: ReturnType<typeof import("../../readiness.ts").summaryOf>;
}

async function compute(ctx: RunContext, days: number | undefined): Promise<Computed> {
  const { stats, gitFacts } = await import("../../stats.ts");
  const S = await import("../../sprint.ts");
  const now = new Date();
  await gitFacts(ctx, { windowDays: days, now });
  const s = await stats(ctx, { windowDays: days, now });
  // NS-434: when missions are configured, the mission leads. A read: it keeps no evidence and runs no gate (NS-521).
  const mission = await (await import("../../news.ts")).missionHead(ctx);
  const sp = S.currentSprint(ctx.root, ctx.config);
  return { stats: s, mission, sprint: sp ? { id: sp.id, start: sp.start, end: sp.end } : null, signal: await (await import("../../signal.ts")).signalOf(ctx) };
}

async function statsReport(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  // A read: it observes and never collects (NS-605, observation.ts).
  const ctx = observed(await call.context());
  const days = counted(o, "days");
  // A repeat with nothing changed reads one file and starts no process; the key is made without git (stats-cache.ts).
  const { statsKey, readStatsCache, writeStatsCache, addToStatsCache } = await import("../../stats-cache.ts");
  const key = ctx.fresh ? undefined : statsKey(ctx.root, ctx.config, `days:${days ?? ""}`);
  // NS-607: the sections that show proof lean on the proof files the atlas names, which the key does not stat.
  const section = call.action === "plan" ? "sprint" : call.action === "evidence" ? "proof" : call.action;
  const leansOnProof = json || !section || !["register", "sprint", "recent"].includes(section);
  const { staleNotes, sayAgain } = await import("../../staleness.ts");
  let kept = key;
  let data = readStatsCache<Computed>(ctx.root, key, Date.now(), leansOnProof);
  const { memoScope, collectDeps } = await import("../../gitmemo.ts");
  if (!data) {
    const { withoutReadings } = await import("../../measure.ts");
    const got = await collectDeps(() => memoScope(() => withoutReadings(() => compute(ctx, days))));
    data = got.value;
    // Keyed by what is there now: reading the repository may itself refresh git's index, which is no change in what was read.
    kept = key && statsKey(ctx.root, ctx.config, `days:${days ?? ""}`);
    // An answer made without the register is never kept: served again it would not say so, since only the read that failed knows (NS-842).
    const { unreadProviders, unreadSources } = await import("../../register-unread.ts");
    if (!unreadProviders().length && !unreadSources().length) writeStatsCache(ctx.root, kept, { ...data, stale: staleNotes() }, Date.now(), got.deps);
  } else sayAgain(data.stale ?? []);
  const { stats: s, mission, sprint: sp, signal } = data;
  const { summaryFrame, summaryShort, SECTIONS, render } = await import("../../stats.ts");
  const aged = json || section === "register" || section === "all";
  let flow = data.flow;
  if (aged && flow === undefined) {
    const { askPlan } = await import("../../asking.ts");
    const { readRegister } = await import("../../register.ts");
    const { flowOf } = await import("../../views/flow.ts");
    const { items } = await readRegister(ctx.root, ctx.config.register);
    const since = new Map(items.flatMap((i) => (i.since ? [[i.id, i.since] as const] : [])));
    const got = await collectDeps(async () => (await flowOf((plan, params) => askPlan(ctx, plan, params), since)) ?? null);
    flow = got.value;
    if (key) {
      const next = statsKey(ctx.root, ctx.config, `days:${days ?? ""}`);
      addToStatsCache(ctx.root, kept, next, { flow }, got.deps);
      kept = next;
    }
  }
  const words = { full: o.flags.has("full"), ...(flow ? { flow: (await import("../../views/flow.ts")).renderFlow(flow) } : {}) };
  if (json) {
    let ready = data.readiness;
    if (!ready) {
      const { readiness, summaryOf } = await import("../../readiness.ts");
      const { phase } = await import("../../phase.ts");
      const got = await collectDeps(() => phase("reading readiness: the feature map, pins, held numbers, cold reports", () => readiness(ctx)));
      ready = summaryOf(got.value);
      if (key) addToStatsCache(ctx.root, kept, statsKey(ctx.root, ctx.config, `days:${days ?? ""}`), { readiness: ready }, got.deps);
    }
    console.log(JSON.stringify({ schema: STATS_SCHEMA, ...(mission ? { mission } : {}), signal, ...s, ...(flow ? { pace: { ages: flow.ages, weeks: flow.weeks, notes: flow.notes } } : {}), readiness: ready }, null, 2));
  } else {
    const now = new Date();
    const day = sp ? Math.max(1, Math.ceil((now.getTime() - Date.parse(sp.start)) / 86_400_000)) : 0;
    const span = sp ? Math.round((Date.parse(sp.end) - Date.parse(sp.start)) / 86_400_000) : 0;
    const sprint = sp ? `${sp.id} day ${Math.min(day, span || day)} of ${span || "?"}` : undefined;
    const goal = mission ? { name: mission.name ?? mission.id, closed: mission.scope.closed, total: mission.scope.total, held: mission.holding.held, targets: mission.holding.total } : undefined;
    // `plan` is the old word for the sprint section (NS-512) and `evidence` for the proof section (NS-522): they still run, and are not listed.
    // NS-485: the summary by default; a section, or all of them, on request. Readiness lives in hs readiness.
    if (o.flags.has("short")) {
      if (section) throw new Error("--short is one line and takes no section");
      console.log(summaryShort(s));
    } else if (!section) (await import("../../frame.ts")).show(summaryFrame(s, { ...(sprint ? { sprint } : {}), ...(goal ? { goal } : {}), signal }, now), o.words.length ? command : undefined); // bare hs ends with where to ask, and not with twenty words
    else if (section === "all") console.log(render(s, now, undefined, words));
    else if ((SECTIONS as readonly string[]).includes(section)) console.log(render(s, now, [section as (typeof SECTIONS)[number]], words));
    else {
      console.error(`hs stats: no section "${section}": ${SECTIONS.join(", ")}, ${MOVES.filter((m) => m.host === "stats" && m.word !== "health").map((m) => m.word).join(", ")} or all`);
      return 2;
    }
  }
  // HAYSTACK_COUNT_READS=1: how many times each kind of read really happened, one JSON line on stderr (the test that holds the count down reads it, NS-609).
  if (process.env.HAYSTACK_COUNT_READS) console.error(JSON.stringify((await import("../../gitmemo.ts")).reads));
  return 0;
}

async function statsRun(call: Call): Promise<number | undefined> {
  // One snapshot per report (NS-609): stats, its JSON health and the mission headline read the register, the atlas, the readings and the ledger once.
  const { snapshotScope, memoScope } = await import("../../gitmemo.ts");
  return snapshotScope(() => memoScope(() => statsReport(call)));
}

export const command: Command = {
  name: "stats",
  group: "core",
  family: "status",
  order: 20,
  mode: "show",
  summary: "where things stand: open work, flow, plan, blockers, the last gates",
  usage: ["stats [SECTION] [--days N] [--full] [--short | --json]   where things stand, in a few lines; SECTION (register, sprint, gates, proof, recent, all)", "                                      shows that part in full (reads only: never runs a gate)", "stats news|attention|readiness|doctor    what changed, what needs you, readiness, the checks: each the command it was, with its flags"],
  plumbing: { schema: STATS_SCHEMA, json: "object", exits: { 0: "the report was written", 2: "hs failed (a message on stderr)" } },
  booleans: ["full", "short"],
  reads: ["summary", "items", "sprint"],
  facts: ["receipt"],
  asks: ["item", "item_commit", "item_event"],
  acts: ["run what .haystack declares"],
  examples: ["stats", "stats register", "stats --days 14"],
  aspects: { register: "", mission: "mission", work: "register --state open", landing: "landing", next: "next", sprint: "", gates: "", proof: "", recent: "", all: "", news: "", attention: "", readiness: "", doctor: "" },
  see: ["next", "repo", "register"],
  run: statsRun,
};
