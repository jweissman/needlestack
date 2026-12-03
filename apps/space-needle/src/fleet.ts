// needle fleet: the operator's view across repositories, and the one place that acts across them.
//
// Haystack reads a fleet (hs fleet: health and next work, read-only). Needle acts on it: it puts agents to
// work on the most urgent items, focused on defects, features or debt, one repository at a time and under
// that repository's own rules. A repository says what needle may do there with its Needlefile posture:
//
//   observe     needle reads, and says nothing unasked
//   recommend   needle says what it would dispatch, and does not
//   dispatch    needle may dispatch agents (backpressure as in `needle steer`: in flight, awaiting review)
//
// A repository with no Needlefile is observed. Nothing here widens what an agent may do inside a repository:
// a dispatched agent works under the same job, permissions and review as `needle dispatch`.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { readNeedleConfig, type NeedleConfig } from "../../../packages/protocol/src/index.ts";
import { fleetNext, fleetOf, fleetView, configFor, type FleetProject } from "../../../packages/haystack/src/fleet.ts";
import type { Facet } from "../../../packages/haystack/src/health.ts";
import { steer, type Coordinator } from "./coordinator.ts";
import { Store } from "./store.ts";

export interface FleetWork {
  project: string;
  path: string;
  posture: string;
  /** What happened: dispatched a job, would dispatch (recommend or dry run), or held and why. */
  outcome: "dispatched" | "would" | "held";
  item?: string;
  job?: number;
  why: string;
}

async function needleConfig(root: string): Promise<NeedleConfig | null> {
  if (!existsSync(join(root, "Needlefile"))) return null;
  return readNeedleConfig(root).catch(() => null);
}

/** The fleet as needle sees it: hs fleet's view, plus each repository's posture and agents at work. */
export async function fleet(root: string, o: { focus?: Facet } = {}) {
  const view = await fleetView(fleetOf(root, await configFor(root)), { focus: o.focus, per: 5 });
  return Promise.all(
    view.map(async (p) => {
      const cfg = await needleConfig(p.path);
      const db = join(p.path, ".needle", "needle.db");
      const store = existsSync(db) ? Store.at(p.path) : null;
      const working = store ? store.jobs(200).filter((j) => j.kind === "agent" && (j.status === "queued" || j.status === "running")).length : 0;
      const review = store ? store.awaitingReview().length : 0;
      store?.close();
      return { ...p, posture: cfg?.space_needle?.posture ?? "observe", working, review };
    }),
  );
}

/**
 * Puts agents to work across the fleet, most urgent repository first: at most one dispatch per repository per
 * call, at most `max` in all. Only where the posture is dispatch; elsewhere it says what it would do.
 */
export async function fleetWork(root: string, o: { focus?: Facet; agent?: string; dryRun?: boolean; max?: number; connect?: Coordinator["connect"] } = {}): Promise<FleetWork[]> {
  const view = await fleet(root, { focus: o.focus });
  const order = [...new Set(fleetNext(view as FleetProject[], 50).map((n) => n.path))];
  const out: FleetWork[] = [];
  let dispatched = 0;
  for (const path of order) {
    const p = view.find((x) => x.path === path)!;
    const first = p.next.find((n) => n.for === "agent") ?? p.next[0];
    if (p.posture !== "dispatch" || o.dryRun || dispatched >= (o.max ?? 2)) {
      const why =
        p.posture !== "dispatch"
          ? `posture is ${p.posture}${p.posture === "observe" ? "" : ": a person dispatches here"} (Needlefile [space_needle] posture = "dispatch" lets needle)`
          : o.dryRun
            ? "dry run"
            : `already dispatched ${dispatched} this round`;
      out.push({ project: p.name, path, posture: p.posture, outcome: first?.for === "agent" ? "would" : "held", item: first?.id, why: first?.for === "agent" ? why : `${first?.id ?? "nothing"} needs a person · ${why}` });
      continue;
    }
    const config = (await needleConfig(path))!;
    const store = Store.at(path);
    try {
      const r = await steer({ root: path, config, store, connect: o.connect }, { agent: o.agent ?? "claude", focus: o.focus });
      if (r.dispatched) {
        dispatched++;
        out.push({ project: p.name, path, posture: p.posture, outcome: "dispatched", item: r.candidate, job: r.dispatched.id, why: `job ${r.dispatched.id} → ${r.dispatched.pilot}` });
      } else out.push({ project: p.name, path, posture: p.posture, outcome: "held", item: r.candidate, why: r.held ?? "nothing to do" });
    } finally {
      store.close();
    }
  }
  return out;
}

export function renderFleetWork(ws: FleetWork[]): string {
  if (!ws.length) return "nothing ready across the fleet";
  const w = Math.max(8, ...ws.map((x) => x.project.length));
  const mark = { dispatched: "▶", would: "·", held: "‖" } as const;
  return ws.map((x) => `${mark[x.outcome]} ${x.project.padEnd(w)}  ${(x.item ?? "-").padEnd(8)} ${x.outcome.padEnd(10)} ${x.why}`).join("\n");
}
