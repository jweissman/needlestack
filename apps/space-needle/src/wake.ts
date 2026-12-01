// needle wake-up: the morning routine, end to end, with as soft a touch as possible.
//
//   1. the services are up (needle serve, with its actor and the pals page)
//   2. Haystack's sheets go on the shelf (stats, punchlist, verify, atlas)
//   3. the pals wake together, read their sheets, and confer in the room
//   4. one pal (the voice) decides whether there is news, and says it once
//   5. needle, not the pals, looks at the work queue and puts free staff to work
//
// The pals only read, talk and post. Step 5 is needle's own decision, under
// needle's own policy (the steer schedule), and its agents wear their faces.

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

  // 2. Sheets.
  const pub = Bun.spawnSync([process.execPath, HS_CLI, "--root", c.root, "publish"], { stdout: "pipe", stderr: "pipe" });
  // One line per sheet: "stats: 88 open of 162 …".
  const published = pub.stdout.toString().split("\n").map((l) => /•\s*published (\w+): (.*)/.exec(l)).filter((m) => !!m).map((m) => `${m![1]}: ${m![2]}`);
  await push({ step: "sheets", ok: pub.exitCode === 0, lines: pub.exitCode === 0 ? published.slice(0, 6) : [pub.stderr.toString().trim().split("\n").at(-1) ?? "hs publish failed"] });

  // 3. The huddle: every pal wakes, reads its sheets, and confers in the room.
  const everyone = pals.list();
  if (!everyone.length) {
    await push({ step: "huddle", ok: false, lines: ["nobody lives here yet: pals new --animal frog"] });
    return steps;
  }
  const morning = { name: "wake-up", emoji: "🌅", kind: "tool" as const };
  const stop = busy("the pals are waking up");
  const huddle = await pals
    .group(
      "lounge",
      everyone.map((p) => p.name),
      "Good morning. You all just woke up. Read what is new on your sheets and tell each other, briefly, what stands out. Skip anything you have nothing to add to.",
      morning,
      { addressed: everyone.map((p) => p.name), readShelf: true },
    )
    .finally(stop);
  await push({ step: "huddle", ok: true, lines: huddle.replies.map((r) => `${r.from.emoji ?? ""} ${r.from.name} › ${r.body}`) });

  // 4. News: the voice decides whether there is any, and says it once (through its outlets: inbox, notifications).
  const voiceName = c.config.postbox?.voice && pals.find(c.config.postbox.voice) ? c.config.postbox.voice : everyone[0]!.name;
  const voice = pals.find(voiceName)!;
  let news: string[] = [`nobody said anything new, so ${voice.emoji} ${voice.name} stayed quiet`];
  if (huddle.replies.length) {
    const transcript = huddle.replies.map((r) => `${r.from.name}: ${r.body}`).join("\n");
    const stopNews = busy(`${voice.name} is deciding what to tell you`);
    const { reply } = await pals
      .talk(voice.name, `The morning huddle:\n${transcript}\n\nIf there is real news for ${opts.you ?? "the person"}, say it in one or two plain sentences. If not, reply SKIP.`, morning)
      .finally(stopNews);
    if (!reply) news = [`${voice.emoji} ${voice.name} heard the huddle and judged it was not worth interrupting you`];
    if (reply) {
      const d = await pals.say(voice.name, reply.body, { to: "you", subject: "Morning huddle" });
      news = [`${voice.emoji} ${voice.name} told you: ${reply.body}`, `(delivered: ${d.outlets.map((o) => `${o.outlet}${o.ok ? "" : " ✗"}`).join(", ")})`];
    }
  }
  await push({ step: "news", ok: true, lines: news });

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
