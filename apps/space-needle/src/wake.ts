// needle wake-up: needle wakes a cluster. Each part wakes itself; needle only
// nudges them, then does its own job.
//
//   1. the services are up (needle serve, with its actor and the pals page)
//   2. the haystack wakes itself (hs wake: its sheets on the shelf)
//   3. the pals wake themselves (pals wake-up: huddle, then the voice decides about news)
//   4. needle, not the pals, looks at the work queue and puts free staff to work
//
// Nothing replays what was missed while asleep: missed is lost.

import { join } from "node:path";
import type { Coordinator } from "./coordinator.ts";
import { steer } from "./coordinator.ts";

const REPO = new URL("../../..", import.meta.url).pathname;
const NEEDLE_CLI = join(REPO, "apps/space-needle/src/cli.ts");
const HS_CLI = join(REPO, "packages/haystack/src/cli.ts");

export interface WakeStep {
  step: "services" | "sheets" | "huddle" | "news" | "work";
  ok: boolean;
  lines: string[];
}

export interface WakeOptions {
  /** Start needle serve if it is not running (default true). */
  start?: boolean;
  /** Let needle dispatch work after the huddle (default true). */
  work?: boolean;
  /** Who the news is for. */
  you?: string;
  /** Called as each step finishes, so a terminal can show it live. */
  onStep?: (s: WakeStep) => void | Promise<void>;
  /** Shown while a step waits on models. */
  busy?: (label: string) => () => void;
}

export async function wakeUp(c: Coordinator, opts: WakeOptions = {}): Promise<WakeStep[]> {
  const steps: WakeStep[] = [];
  const push = async (s: WakeStep) => {
    steps.push(s);
    await opts.onStep?.(s);
  };
  const busy = opts.busy ?? (() => () => {});
  const { createPals } = await import("../../../packages/pals/src/pals.ts");
  const { lobby } = await import("../../../packages/pals/src/lobby.ts");
  const pals = createPals();

  // 1. Services.
  const serving = lobby(pals.box).find((p) => p.what === "needle serve");
  if (serving) await push({ step: "services", ok: true, lines: [`needle serve is up (pid ${serving.pid}) at ${serving.url ?? "?"}`] });
  else if (opts.start === false) await push({ step: "services", ok: false, lines: ["needle serve is not running (wake-up --no-start)"] });
  else {
    // Detached, logging beside needle's database; it enters the lobby itself.
    Bun.spawn(["sh", "-c", `nohup "${process.execPath}" "${NEEDLE_CLI}" --root "${c.root}" serve --actor > "${c.root}/.needle/serve.log" 2>&1 &`], { stdio: ["ignore", "ignore", "ignore"] });
    let up: ReturnType<typeof lobby>[number] | undefined;
    for (let i = 0; i < 40 && !up; i++) {
      await Bun.sleep(250);
      up = lobby(pals.box).find((p) => p.what === "needle serve");
    }
    await push({ step: "services", ok: !!up, lines: [up ? `started needle serve (pid ${up.pid}) at ${up.url}` : "started needle serve, but it has not entered the lobby (see .needle/serve.log)"] });
  }

  // 2. The haystack wakes itself: its sheets go on the shelf (and, later, its tasks due now: missed is lost).
  const pub = Bun.spawnSync([process.execPath, HS_CLI, "--root", c.root, "wake"], { stdout: "pipe", stderr: "pipe" });
  // One line per sheet: "stats: 88 open of 162 …".
  const published = pub.stdout.toString().split("\n").map((l) => /•\s*published (\w+): (.*)/.exec(l)).filter((m) => !!m).map((m) => `${m![1]}: ${m![2]}`);
  await push({ step: "sheets", ok: pub.exitCode === 0, lines: pub.exitCode === 0 ? published : [pub.stderr.toString().trim().split("\n").at(-1) ?? "hs wake failed"] });

  // 3–4. The pals wake themselves: huddle, then the voice decides about news (packages/pals/src/morning.ts).
  if (!pals.list().length) {
    await push({ step: "huddle", ok: false, lines: ["nobody lives here yet: pals new --animal frog"] });
    return steps;
  }
  const { wakeUp: palsWakeUp } = await import("../../../packages/pals/src/morning.ts");
  const m = await palsWakeUp(pals, { voice: c.config.postbox?.voice, you: opts.you, busy });
  await push({ step: "huddle", ok: true, lines: m.huddle.map((r) => `${r.from.emoji ?? ""} ${r.from.name} › ${r.body}`) });
  const v = m.voice ? pals.find(m.voice) : undefined;
  await push({
    step: "news",
    ok: true,
    lines: !m.huddle.length
      ? ["nobody said anything new"]
      : m.news
        ? [`${v?.emoji ?? ""} ${m.voice} told you: ${m.news}`, `(delivered: ${(m.delivered ?? []).map((o) => `${o.outlet}${o.ok ? "" : " ✗"}`).join(", ")})`]
        : [`${v?.emoji ?? ""} ${m.voice} heard the huddle and judged it was not worth interrupting you`],
  });

  // 5. Work: needle's own decision, under the steer schedule's policy.
  if (opts.work === false) {
    await push({ step: "work", ok: true, lines: ["not dispatching (wake-up --no-work)"] });
    return steps;
  }
  const policy = (c.config as { schedule?: Record<string, { steer?: string; max_in_flight?: number; max_review?: number }> }).schedule?.steer;
  const r = await steer(c, { agent: policy?.steer ?? "ladder", maxInFlight: policy?.max_in_flight ?? 1, maxReview: policy?.max_review ?? 2 });
  const agent = r.dispatched?.agent_id ? c.store.agent(r.dispatched.agent_id) : null;
  await push({
    step: "work",
    ok: true,
    lines: [
      r.dispatched
        ? `${agent ? `${agent.emoji} ${agent.name}` : "an agent"} took ${r.candidate} (job ${r.dispatched.id}, ${r.dispatched.pilot})`
        : r.held
          ? `holding: ${r.held}${r.candidate ? ` · next up: ${r.candidate}` : ""}`
          : `nothing to dispatch`,
    ],
  });
  return steps;
}
