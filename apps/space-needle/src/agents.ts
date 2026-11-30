// Needle's agents are named with pals' names and faces; needle adds their working state.
export { ADJECTIVES, ANIMALS, gap, matches, mintName, paint, who, type Named } from "../../../packages/pals/src/names.ts";

export interface Agent {
  id: number;
  name: string;
  emoji: string;
  profile: string;
  status: "idle" | "working";
  job_id: number | null;
  created_at: string;
  last_seen: string;
}
