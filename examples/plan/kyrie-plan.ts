// Maps Kyrie's planning.json (doc/architecture/mission-22/planning.json) to the JSON `hs next` reads from a [plan] command
// (docs/haystack/work.md, "hs next knows your plan"). A worked example: Kyrie's file names are here, hs knows none of them.
//
//   bun examples/plan/kyrie-plan.ts PLANNING.json [--kinds register-kinds.json]
//
// slice  -> { name, members, gate: P0/P1 defects }    (the slice's `outside` rows are not members: they never gate)
// active -> one queue per list under `active` (blockers, platform, ...), its limit from `active.limits`, entries
//           with owner and accept. With --kinds, a queue's entries are ordered by how many register rows name them in
//           `blockedBy` (the maturity work that retires the most rows first), the file's order breaking ties.
// Prints the JSON on stdout; exits 1 with a line on stderr when the file cannot be read.

interface Planning {
  slice?: { name?: string; members?: string[] };
  active?: { limits?: Record<string, number> } & Record<string, unknown>;
}

const args = process.argv.slice(2);
const kindsAt = args.indexOf("--kinds");
const kindsPath = kindsAt >= 0 ? args.splice(kindsAt, 2)[1] : undefined;
const path = args[0];
if (!path) {
  console.error("usage: bun kyrie-plan.ts PLANNING.json [--kinds register-kinds.json]");
  process.exit(1);
}

async function readJson<T>(p: string): Promise<T> {
  try {
    return (await Bun.file(p).json()) as T;
  } catch (e) {
    console.error(`kyrie-plan: cannot read ${p}: ${(e as Error).message}`);
    process.exit(1);
  }
}

const planning = await readJson<Planning>(path);
const blocks = new Map<string, number>();
if (kindsPath) for (const on of Object.values((await readJson<{ blockedBy?: Record<string, string> }>(kindsPath)).blockedBy ?? {})) blocks.set(on, (blocks.get(on) ?? 0) + 1);

const queues = Object.entries(planning.active ?? {})
  .filter(([name, v]) => name !== "limits" && Array.isArray(v))
  .map(([name, v]) => {
    const entries = (v as { id: string; owner?: string; accept?: string }[]).map(({ id, owner, accept }) => ({ id, ...(owner ? { owner } : {}), ...(accept ? { accept } : {}) }));
    const ranked = entries.map((e, k) => ({ e, k })).sort((a, b) => (blocks.get(b.e.id) ?? 0) - (blocks.get(a.e.id) ?? 0) || a.k - b.k);
    const limit = planning.active?.limits?.[name];
    return { name, ...(typeof limit === "number" ? { limit } : {}), entries: ranked.map((r) => r.e) };
  });

console.log(
  JSON.stringify({
    ...(planning.slice?.members ? { slice: { name: planning.slice.name ?? "the supported slice", members: planning.slice.members, gate: { pri: ["P0", "P1"], kinds: ["defect"] } } } : {}),
    queues,
  }),
);
