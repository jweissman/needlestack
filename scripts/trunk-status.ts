// What CI says of main (NS-690), for `[land] trunk_status`: exit 0 green, 1 red, 2 could not say.
//   bun scripts/trunk-status.ts
// A push run that failed since the last landing is named on a line of its own (`failed run: …`), whether or not a later one
// passed: a flake that passed again is still a flake nobody looked at (one hid in S-19 behind the next push).

import { landingHistory } from "../apps/haystack/src/landing-history.ts";
import { offline } from "../apps/haystack/src/release.ts";

export interface Run { databaseId: number; headSha: string; status: string; conclusion: string; createdAt: string; url: string }

/** Pure. `runs` newest first, as gh gives them; `since` is when the last landing landed. */
export function judge(runs: Run[], since: string): { code: 0 | 1 | 2; lines: string[] } {
  const done = runs.filter((r) => r.status === "completed" && !["cancelled", "skipped"].includes(r.conclusion));
  const good = (r: Run) => r.conclusion === "success" || r.conclusion === "neutral";
  if (!done.length) return { code: 2, lines: ["no finished push run on main"] };
  const red = !good(done[0]!);
  // The newest is named when it is red, however old: main is still red.
  const failed = done.filter((r, k) => !good(r) && (k === 0 || r.createdAt > since));
  return {
    code: red ? 1 : 0,
    lines: [`main is ${red ? "red" : "green"} at ${done[0]!.headSha.slice(0, 8)}`, ...failed.map((r) => `failed run: ${r.url} at ${r.headSha.slice(0, 8)}${r === done[0] ? "" : red ? "" : ", and a later run passed"}`)],
  };
}

if (import.meta.main) {
  const say = (code: number, lines: string[]) => (console.log(lines.join("\n")), process.exit(code));
  if (offline()) say(2, ["not asked (offline)"]);
  const p = Bun.spawnSync(["gh", "run", "list", "--branch", "main", "--event", "push", "--limit", "30", "--json", "databaseId,headSha,status,conclusion,createdAt,url"], { stdout: "pipe", stderr: "pipe", timeout: 15_000 });
  if (p.exitCode !== 0) say(2, [`gh could not say: ${p.stderr.toString().trim().slice(0, 200)}`]);
  // A landing is pushed after it lands, so its own run is newer than its receipt.
  const last = (await landingHistory(process.cwd(), new Date(0))).find((l) => l.status === "landed")?.at ?? "";
  const r = judge(JSON.parse(p.stdout.toString()) as Run[], last);
  say(r.code, r.lines);
}
