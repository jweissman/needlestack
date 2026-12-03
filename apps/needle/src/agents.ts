// Needle's identities are named with pals' names and faces; needle adds their working state.
// Only model sessions (profile agent:NAME) are agents; runner and pilot identities are workers.
export { ADJECTIVES, ANIMALS, gap, matches, mintName, paint, who, type Named } from "../../../packages/postbox/src/names.ts";

export type Role = "agent" | "worker";

export const roleOf = (profile: string): Role => (profile.startsWith("agent:") ? "agent" : "worker");

export interface Agent {
  id: number;
  name: string;
  emoji: string;
  profile: string;
  role: Role;
  status: "idle" | "working";
  job_id: number | null;
  created_at: string;
  last_seen: string;
}
