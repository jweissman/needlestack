// Needle's own configuration: the Needlefile (Space Needle identity, runners, pilots, schedules, postbox). It left the
// shared protocol with the rest of what only needle reads (NS-549).

import { parseToml } from "../../../packages/protocol/src/index.ts";

export type Posture = "observe" | "recommend" | "dispatch";

export interface RunnerConfig {
  kind: "local" | "cloud";
  endpoint?: string;
  command?: string;
}

export interface PilotConfig {
  kind: "local-model" | "frontier-model" | "external-agent" | "deterministic";
  endpoint?: string;
  model?: string;
  max_steps?: number;
}

export interface ScheduleConfig {
  cron: string;
  /** A capability to run directly, e.g. "verify" or "repo:test". */
  run?: string;
  /** A goal for a pilot, e.g. "summarize open defects". */
  task?: string;
  pilot?: string;
  /** Steer toward the plan: dispatch the next best agent-owned item to this agent profile, if there is room. */
  steer?: string;
  /** Post a `needle report` over this many days to the room. */
  report?: number;
  max_in_flight?: number;
  max_review?: number;
}

export interface NeedleConfig {
  repository: {
    id: string;
    provider?: string;
    remote?: string;
  };
  space_needle?: {
    connection?: string;
    posture?: Posture;
    mode?: "local" | "cloud" | "hybrid";
    /** A running job with no progress for this long is stopped and handed to a person (NS-175). Default 60. */
    stall_minutes?: number;
  };
  runner?: Record<string, RunnerConfig>;
  pilot?: Record<string, PilotConfig>;
  schedule?: Record<string, ScheduleConfig>;
  /** The room's listening agent: a pilot from [pilot.*] that answers with read-only capabilities, or "off". */
  chat?: { pilot?: string };
  /** The local postbox (docs/rfc/0001-postbox.md). */
  postbox?: {
    /** Post to the person's inbox, as the agent, when an agent's patch is ready for review or its job fails. */
    inbox?: boolean;
    /** Put each `needle report` on the shelf. */
    publish_reports?: boolean;
    /** Announce through this pal (its outlets: the inbox, system notifications, Slack) instead of posting as the agent. */
    voice?: string;
    /** Wake pals on their schedules while needle serve runs its schedules. */
    pals?: boolean;
  };
}

export function readNeedleConfig(root: string): Promise<NeedleConfig> {
  return parseToml<NeedleConfig>(root, "Needlefile");
}
