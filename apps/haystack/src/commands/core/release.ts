import { selfArgv } from "../../self.ts";
import { collecting } from "../../observation.ts";
// hs release (NS-499): the ceremony. What the next release holds, its preconditions, and --apply to dispatch release.yml.

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function releaseRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const R = await import("../../release.ts");
  const gh = R.realGh(call.root);
  if (call.action === "status") {
    const s = await R.status(call.root, gh);
    console.log(json ? JSON.stringify({ schema: R.RELEASE_SCHEMA, ...s }, null, 2) : R.renderStatus(s));
    return 0;
  }
  if (call.action) {
    console.error(`hs release: no such word "${call.action}": hs release, hs release status, hs release --apply`);
    return 2;
  }
  const ctx = collecting(await call.context());
  const p = await R.plan(ctx.root, ctx.config, {
    version: one(o, "version"),
    hotfix: o.flags.has("hotfix"),
    reason: one(o, "reason"),
    gate: o.flags.has("gate") || o.flags.has("apply"),
    gh,
    async runGate() {
      const r = Bun.spawnSync([...selfArgv(), "--root", ctx.root, "gate", "release"], { cwd: ctx.root, stdout: "pipe", stderr: "pipe", maxBuffer: 64 * 1024 * 1024 });
      const last = (r.stdout.toString() + r.stderr.toString()).trim().split("\n").filter(Boolean).at(-1) ?? "";
      return { ok: r.exitCode === 0, detail: r.exitCode === 0 ? "hs gate release holds" : `hs gate release exited ${r.exitCode}: ${last.slice(0, 160)}` };
    },
  });
  if (!o.flags.has("apply")) {
    console.log(json ? JSON.stringify(p, null, 2) : R.render(p, { all: o.flags.has("all") }));
    return 0;
  }
  const done = await R.apply(p, gh);
  if (done.ok) {
    const wrote = R.recordHotfix(ctx.root, p);
    if (wrote) done.message += `; the hotfix is recorded in ${wrote} (commit it)`;
  }
  console.log(json ? JSON.stringify({ ...p, applied: done.ok, message: done.message }, null, 2) : `${R.render(p, { all: o.flags.has("all") })}\n\n${done.message}`);
  return done.ok ? 0 : 1;
}

export const command: Command = {
  name: "release",
  group: "core",
  family: "sprint",
  order: 150,
  // The most it does: dispatch release.yml with --apply, once every precondition holds. Without it, reads only.
  mode: "plan",
  booleans: ["gate", "no-gate", "all", "hotfix"],
  summary: "the release: what it would hold, its version and preconditions; --apply dispatches release.yml",
  usage: [
    "release [--version X.Y.Z] [--gate] [--all] [--json]   what the next release holds since the last v* tag, grouped (enhancements, fixes, friction), its version (a sprint a patch, a mission close or an item tagged #breaks a minor), and each precondition of release.yml (the gate runs only with --gate or --apply; long groups are capped, --all lists every item; with no release yet, counts and a few examples)",
    "release --apply [--version X.Y.Z] [--hotfix --reason R]                dispatch release.yml with those notes, only when every precondition holds (it runs the gate first, and refuses if it fails). A release closes a sprint: it refuses while the running sprint's retro is not recorded, unless --hotfix --reason R, which is recorded under ## Hotfixes in the sprint file (NS-511)",
    "release status [--json]                          the last release run and the latest tag",
  ],
  reads: ["items", "config"],
  facts: ["trunk_commit", "ci_run"],
  acts: ["run what .haystack declares", "ask GitHub"],
  examples: ["release", "release --gate", "release status"],
  see: ["sprint", "verify", "gate"],
  run: releaseRun,
};
