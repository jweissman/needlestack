// The actor: Haystack running a coding agent for a queued agent job.
//
// Safety posture (local-first, not a sandbox):
// - The agent never runs in the repository. It gets a disposable copy with its
//   own throwaway git baseline; the result is a patch that a person applies.
// - The agent is started from a declared profile (argv, no shell). The job's
//   goal is passed on stdin as data, never interpolated into a command.
// - The agent's view of Space Needle is an MCP server with a fixed grant
//   (default read + message): it cannot dispatch agents or widen authority.
// - Gates declared by the profile run in the workspace afterwards; their
//   receipts travel with the patch.
// - A timeout and remote cancel kill the agent's process.
// OS confinement is the profile's job, not the actor's: the actor runs whatever
// argv a profile declares. needlestack's own profiles turn it on (Claude Code's
// sandbox via --settings, Codex's workspace-write sandbox), and the direction
// decision requires it for goals not from the register. A profile without one
// is confined only by its own allowlist.

import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { AgentProfile, Receipt, RunEvent } from "../../../../packages/protocol/src/index.ts";
import { execute, whyFailed, type RunContext } from "../../../haystack/src/execute.ts";
import { readLanes, type Lane } from "../../../haystack/src/lanes.ts";
import { localState, record } from "../../../haystack/src/ledger.ts";
import { notesPath } from "../../../haystack/src/notes.ts";
import { readRegister } from "../../../haystack/src/register.ts";

const NEEDLE_CLI = new URL("../cli.ts", import.meta.url).pathname;
const SKIP = new Set(["node_modules", ".needle", ".git"]);
const PATCH_LIMIT = 512 * 1024;

/** The agent's environment: the operator's, minus Needlestack credentials. */
export function agentEnv(job: number, needleUrl?: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    NEEDLE_JOB: String(job),
    // hs runs inside the agent's copy report home tagged with the job, so Space Needle sees what the agent checks.
    HAYSTACK_TELEMETRY: needleUrl ? `${needleUrl.replace(/\/$/, "")}/api/telemetry` : "off",
    HAYSTACK_SESSION: `job-${job}`,
  };
  for (const key of Object.keys(env)) if (/^(NEEDLE_TOKEN|NEEDLE_PILOT_KEY)$/.test(key)) delete env[key];
  return env;
}

export interface AgentJob {
  id: number;
  goal: string;
  /** The agent profile in .haystack. */
  agent: string;
  /** The agent's name and face, given by Space Needle. */
  name?: string;
  emoji?: string;
  /** needle's MCP endpoint and a token scoped to this job, given at claim; without it the agent gets a stdio server. */
  mcp?: { url: string; token: string };
  /** Run in this lane instead of a disposable copy: commits stay on its branch and come back to the repository. */
  lane?: Lane;
}

export interface ActorIO {
  emit(event: RunEvent): void;
  /** Resolves true when the job has been cancelled remotely. */
  cancelled(): boolean;
  /** Told the agent process's pid once it starts (the lobby registers it); the returned function runs when it exits. */
  spawned?(pid: number): (() => void) | void;
}

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "user.email=needle@localhost", "-c", "user.name=needle", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stderr: "pipe",
  });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

/** A disposable copy of the repository with a git baseline, so any change becomes a patch. */
export function prepareWorkspace(root: string, job: number): string {
  const ws = mkdtempSync(join(tmpdir(), `needle-job-${job}-`));
  cpSync(root, ws, { recursive: true, filter: (src) => !SKIP.has(basename(src)) || src === root });
  if (existsSync(join(root, "node_modules"))) symlinkSync(join(root, "node_modules"), join(ws, "node_modules"));
  git(ws, "init", "-q");
  git(ws, "add", "-A");
  git(ws, "commit", "-qm", `needle job ${job} baseline`, "--allow-empty");
  return ws;
}

/**
 * Friction an agent wrote down: note lines it added to the notes file in its copy. They are lifted out
 * (the file goes back to its baseline) so they never ride in the patch: intake is immediate and needle
 * appends them to the real notes when the receipt arrives, whatever happens to the patch.
 */
export function liftNotes(ws: string, notesFile: string, since = "HEAD"): string[] {
  const path = join(ws, notesFile);
  if (!existsSync(path)) return [];
  const show = Bun.spawnSync(["git", "show", `${since}:${notesFile}`], { cwd: ws, stderr: "pipe" });
  const before = show.exitCode === 0 ? show.stdout.toString() : "";
  const now = readFileSync(path, "utf8");
  if (now === before) return [];
  const had = new Set(before.split("\n"));
  const added = now.split("\n").filter((l) => l.startsWith("- ") && !had.has(l));
  if (show.exitCode === 0) writeFileSync(path, before);
  else unlinkSync(path);
  // Keep the words; needle stamps the time and the agent's name.
  return added.map((l) => l.replace(/^- (\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?\s+)?([^:]{1,40}:\s+)?/, "").trim()).filter(Boolean).slice(0, 10);
}

/** Everything changed since `since` (the baseline, or a lane's base), committed or not. */
export function workspacePatch(ws: string, since = "HEAD"): { patch: string; stat: string; files: number; names: string[] } {
  git(ws, "add", "-A");
  const stat = git(ws, "diff", "--cached", "--stat", since).trim();
  const patch = git(ws, "diff", "--cached", "--binary", since);
  const names = git(ws, "diff", "--cached", "--name-only", since).split("\n").filter(Boolean);
  return { patch, stat, files: names.length, names };
}

export function brief(job: AgentJob, ws: string, profile: AgentProfile, notes = "docs/notes.md"): string {
  const gates = profile.gates?.length ? profile.gates.join(", ") : "none";
  return [
    job.name ? `You are ${job.emoji ?? ""} ${job.name}, working on needle job ${job.id} for this repository. Sign room messages naturally; your name is attached for you.`.replace("  ", " ") : `You are working on needle job ${job.id} for this repository.`,
    `Goal: ${job.goal}`,
    "",
    job.lane
      ? `You are in lane ${job.lane.id} (${ws}) on branch ${job.lane.branch}. Commit your work there; anything left uncommitted is committed for you. Do not push or touch anything outside this directory.`
      : `You are in an isolated copy of the repository (${ws}). Your changes come back to a person as a patch to review; do not commit, push or touch anything outside this directory.`,
    `The "needle" MCP tools show project state: orient, register_list, jobs, messages. Post a short progress note with message_post (to: "job:${job.id}") when you start and before you finish.`,
    `After you finish, Haystack runs these gates in your copy: ${gates}. Run the repository's tests and typecheck yourself first.`,
    // Agents' commands pass an allowlist and a sandbox; other forms are refused, so say the forms that pass (NS-128).
    "Commands: run them from your copy's root, one at a time, exactly as `bun test`, `bun check` and `bun bin/hs verify` (not `bun ../../bin/hs verify 2>&1 | tail`): no `cd`, pipes, `;`, `&&` or redirects. Edit files with the Edit tool, not shell scripts.",
    `Keep the change as small as the goal allows. End with a two-sentence summary of what you changed and why.`,
    `Friction is wanted: if the tools, the harness, the docs or your permissions got in your way, add one line per problem to ${notes} as \`- <what happened, and what would have helped>\`. These lines are taken out of your patch and filed straight away, so write them even if the work fails.`,
  ].join("\n");
}

function fill(arg: string, vars: Record<string, string>): string {
  return arg.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

const TEST_FILE = /(^|\/)(tests?|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

const CLAIMED_PATH = /(?:[\w.-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:m?[jt]sx?|cjs|py|go|rs|rb|md|json|toml|ya?ml|css|html)\b/g;
const EDIT_VERB = /\b(add(?:ed|s)?|wr(?:ote|ites?)|creat(?:ed|es?)|updat(?:ed|es?)|modif(?:ied|ies|y)|chang(?:ed|es?)|edit(?:ed|s)?|fix(?:ed|es)?|implement(?:ed|s)?|extend(?:ed|s)?|rewr(?:ote|ites?)|introduc(?:ed|es?)|insert(?:ed|s)?|append(?:ed|s)?|remov(?:ed|es?)|delet(?:ed|es?)|refactor(?:ed|s)?|renam(?:ed|es?)|mov(?:ed|es?))\b/i;
const NOT_DONE = /\b(no|not|without|unchanged|already|nothing|would|should|could|need(?:s|ed)? to)\b|n't\b/i;

/**
 * Files an agent's summary says it edited that are not among the files it changed (NS-105). Only sentences that
 * claim an edit count ("Added a test in lanes.test.ts"); a sentence that says something was not done, or only
 * could be, does not.
 */
export function unbackedClaims(summary: string | undefined | null, changed: string[]): string[] {
  if (!summary) return [];
  const backed = (claim: string) =>
    changed.some((f) => (claim.includes("/") ? f === claim || f.endsWith(`/${claim}`) || claim.endsWith(`/${f}`) : f === claim || f.endsWith(`/${claim}`)));
  const out = new Set<string>();
  for (const sentence of summary.split(/(?<=[.!?])\s+|\n+/)) {
    if (!EDIT_VERB.test(sentence) || NOT_DONE.test(sentence)) continue;
    for (const m of sentence.matchAll(CLAIMED_PATH)) {
      const claim = m[0].replace(/^\.\//, "");
      if (!backed(claim)) out.add(claim);
    }
  }
  return [...out];
}

/** What a finished agent left out, as a nudge to resume it with; undefined when nothing is missing. */
export function missingWork(changed: string[], summary?: string): string | undefined {
  // An agent may judge that nothing needs to change; it says so, and is not nudged again.
  if (summary && /\bNO CHANGE NEEDED\b/.test(summary)) return undefined;
  // An agent that reports it is blocked (a refused edit, a permission) is not nudged into the same wall again.
  if (summary && /\b(blocked|refused|not permitted|permission (?:denied|check)|sensitive file)\b/i.test(summary)) return undefined;
  if (!changed.length) return `You stopped without changing any files. If the goal needs a change, make it now with tests, run the tests and typecheck, then summarize. If it truly needs none, reply "${"NO CHANGE NEEDED"}: <why>".`;
  // Saying is not doing (NS-105): name the files it says it edited that the disk does not show.
  const claimed = unbackedClaims(summary, changed);
  if (claimed.length)
    return `Your summary says you edited ${claimed.slice(0, 5).join(", ")}, and ${claimed.length === 1 ? "that file is" : "those files are"} not among the changes on disk (you changed ${changed.slice(0, 5).join(", ")}). Make the edit you described, run the tests and typecheck, then summarize only what is on disk.`;
  // Name the files: a small model told only "no test" answers "I added a test" without writing one.
  if (!changed.some((f) => TEST_FILE.test(f)))
    return `You changed ${changed.slice(0, 5).join(", ")}${changed.length > 5 ? " and more" : ""}, and no *.test.ts file is among the changes on disk. Saying you added a test does not add one: open the nearest *.test.ts, add a test case that fails without your change, run it with bun test, then summarize.`;
  return undefined;
}

/** A command or tool call the agent finished, and whether it failed. */
export interface Call {
  command: string;
  output: string;
  failed: boolean;
}

/**
 * Notices an agent repeating itself (NS-254): true on the `limit`th time running that the same command failed with
 * the same output. A success, or anything different, starts the count again.
 */
export function repeatWatch(limit = 3) {
  let last = "";
  let n = 0;
  return (c: Call): boolean => {
    if (!c.failed) return ((last = ""), (n = 0), false);
    const key = `${c.command}\u0000${c.output.trim()}`;
    n = key === last ? n + 1 : 1;
    last = key;
    return n >= limit;
  };
}

/** What a stuck agent is told: the command and its failure in their own words, and to do something else. */
export const repeatNudge = (c: Call, times = 3) =>
  `You ran \`${c.command.slice(0, 300)}\` ${times} times running and it failed the same way each time:\n${c.output.trim().split("\n").slice(-8).join("\n").slice(0, 1200)}\nRunning it again will not help. Read that error, change your approach (a different command, a different edit, or a smaller step), then continue.`;

const toolCalls = new Map<string, string>();

/** Turns an agent's structured output into events; returns its final summary if it states one. */
function interpret(line: string, format: AgentProfile["format"], say: (kind: RunEvent["kind"], message: string, data?: unknown) => void): { summary?: string; cost?: number; session?: string; call?: Call } {
  if (format === "text") {
    say("output", line);
    return {};
  }
  let o: Record<string, any>;
  try {
    o = JSON.parse(line);
  } catch {
    say("output", line);
    return {};
  }
  if (format === "claude-stream-json") {
    if (o.type === "system" && o.session_id) return { session: o.session_id };
    if (o.type === "assistant")
      for (const block of o.message?.content ?? []) {
        if (block.type === "text" && block.text?.trim()) say("notice", block.text.trim().slice(0, 500));
        if (block.type === "tool_use") {
          say("notice", `tool ${block.name} ${JSON.stringify(block.input).slice(0, 200)}`, { tool: block.name });
          if (block.id) toolCalls.set(block.id, `${block.name} ${JSON.stringify(block.input)}`);
        }
      }
    // The tool's answer comes back as the user's turn; an error there is a failed call.
    if (o.type === "user")
      for (const block of o.message?.content ?? [])
        if (block.type === "tool_result" && block.tool_use_id && toolCalls.has(block.tool_use_id)) {
          const output = typeof block.content === "string" ? block.content : (block.content ?? []).map((c: { text?: string }) => c.text ?? "").join("\n");
          return { call: { command: toolCalls.get(block.tool_use_id)!, output, failed: !!block.is_error } };
        }
    if (o.type === "result") return { summary: o.result, cost: o.total_cost_usd, session: o.session_id };
    return {};
  }
  // codex exec --json
  if (o.type === "thread.started" && o.thread_id) return { session: o.thread_id };
  const item = o.item;
  if (o.type === "item.completed" && item) {
    if (item.type === "agent_message") {
      say("notice", String(item.text ?? "").slice(0, 500));
      return { summary: item.text };
    }
    if (item.type === "command_execution") {
      say("notice", `command ${item.command}`.slice(0, 300));
      const failed = item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0);
      return { call: { command: String(item.command ?? ""), output: String(item.aggregated_output ?? ""), failed } };
    }
    if (item.type === "file_change") say("notice", `edit ${JSON.stringify(item.changes ?? []).slice(0, 200)}`);
  }
  return {};
}

export async function runAgent(ctx: RunContext, job: AgentJob, needleRoot: string, io: ActorIO, needleUrl?: string): Promise<Receipt> {
  const run = `agent-${job.id}-${Date.now().toString(36)}`;
  let seq = 0;
  const say = (kind: RunEvent["kind"], message: string, data?: unknown) =>
    io.emit({ type: "event", run, seq: ++seq, kind, at: new Date().toISOString(), message, data });
  const started_at = new Date().toISOString();
  const profile = ctx.config.agent?.[job.agent];
  const receipt = (status: Receipt["status"], outputs: Record<string, unknown>, exit_code?: number): Receipt => ({
    type: "receipt",
    run,
    status,
    capability: { name: `agent:${job.agent}`, version: profile ? `argv:${profile.command[0]}` : "unknown", source: `.haystack [agent.${job.agent}]` },
    revision: ctx.revision,
    runner: ctx.runner,
    started_at,
    finished_at: new Date().toISOString(),
    exit_code,
    outputs,
    origin: "requested",
  });
  if (!profile) {
    say("refused", `no agent profile "${job.agent}" in .haystack`);
    return receipt("refused", { reason: `no agent profile ${job.agent}` });
  }

  const ws = job.lane?.path ?? prepareWorkspace(ctx.root, job.id);
  const since = job.lane?.base ?? "HEAD";
  say("started", `${job.name ? `${job.emoji} ${job.name}` : `agent ${job.agent}`} (${job.agent}) in ${ws}`, { workspace: ws });
  const mcpConfig = join(ws, "..", `${basename(ws)}.mcp.json`);
  const grant = (profile.grant ?? ["read", "message"]).join(",");
  const mcpArgs = [NEEDLE_CLI, "--root", needleRoot, "mcp", "--grant", grant, "--as", job.name ? `${job.emoji} ${job.name}` : `agent:${job.agent}`, "--job", String(job.id)];
  // Over HTTP the agent's harness talks to needle serve itself, so no MCP process runs inside the agent's sandbox (NS-16).
  const needle = job.mcp
    ? { type: "http", url: job.mcp.url, headers: { Authorization: `Bearer ${job.mcp.token}` } }
    : { command: process.execPath, args: mcpArgs };
  writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { needle } }), { mode: 0o600 });
  const vars = {
    workspace: ws,
    job: String(job.id),
    mcp_config: mcpConfig, // Claude Code: --mcp-config {mcp_config}
    mcp_url: JSON.stringify(job.mcp?.url ?? ""), // Codex: -c mcp_servers.needle.url={mcp_url}, bearer_token_env_var="NEEDLE_MCP_TOKEN"
    mcp_command: JSON.stringify(process.execPath), // Codex (stdio): -c mcp_servers.needle.command={mcp_command}
    mcp_args: JSON.stringify(mcpArgs), // Codex (stdio): -c mcp_servers.needle.args={mcp_args} (a JSON array is a TOML array)
  };
  const timeoutMs = (profile.timeout ?? 900) * 1000;
  let killedFor: string | undefined;
  let proc: ReturnType<typeof Bun.spawn> | undefined;
  // One budget of time across the first run and every resume.
  const watchdog = setInterval(() => {
    if (io.cancelled()) killedFor = "cancelled";
    else if (Date.now() - Date.parse(started_at) > timeoutMs) killedFor = `timed out after ${profile.timeout ?? 900}s`;
    if (killedFor) proc?.kill();
  }, 1000);

  // NS-254: the same failing call three times running stops the turn; the agent is resumed with the failure's words.
  const repeated = repeatWatch(3);
  let stuck: Call | undefined;
  let summary: string | undefined;
  let cost: number | undefined;
  let session: string | undefined;
  const stderrTail: string[] = [];
  const pump = async (stream: ReadableStream<Uint8Array>, onLine: (l: string) => void) => {
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of stream) {
      buf += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (line.trim()) onLine(line);
      }
    }
    if (buf.trim()) onLine(buf);
  };
  const spawn = async (template: string[], input: string): Promise<number> => {
    const argv = template.map((a) => fill(a, { ...vars, session: session ?? "" }));
    say("notice", `$ ${argv.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
    const p = (proc = Bun.spawn(argv, {
      cwd: ws,
      stdin: new TextEncoder().encode(input),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...agentEnv(job.id, needleUrl), NEEDLE_MCP_TOKEN: job.mcp?.token },
    }));
    // Into the lobby at once, so anyone looking (the agent included) sees the session for what it is.
    const leave = io.spawned?.(p.pid);
    await Promise.all([
      pump(p.stdout, (line) => {
        const r = interpret(line, profile.format ?? "text", say);
        if (r.summary) summary = r.summary;
        if (r.cost !== undefined) cost = (cost ?? 0) + r.cost;
        if (r.session) session = r.session;
        if (r.call && !stuck && repeated(r.call)) {
          stuck = r.call;
          say("notice", `the same command failed 3 times running: ${r.call.command.slice(0, 200)}`);
          p.kill();
        }
      }),
      pump(p.stderr, (line) => {
        stderrTail.push(line);
        if (stderrTail.length > 20) stderrTail.shift();
      }),
    ]);
    const code = await p.exited;
    leave?.();
    return code;
  };

  const notes = notesPath(ctx.config.register);
  const friction: string[] = [];
  let exitCode = await spawn(profile.command, brief(job, ws, profile, notes));
  // Continue-nudge (NS-104): an agent that stopped short is resumed with what is missing, a bounded number of times.
  const nudges: string[] = [];
  let gaveUpOn: Call | undefined;
  for (;;) {
    friction.push(...liftNotes(ws, notes, since));
    if (stuck && !killedFor) {
      const call = stuck;
      stuck = undefined;
      if (!profile.resume || !session || nudges.length >= (profile.nudges ?? 2)) {
        gaveUpOn = call;
        break;
      }
      const words = repeatNudge(call);
      nudges.push(words);
      say("notice", `nudge ${nudges.length}: ${words.split("\n")[0]}`);
      exitCode = await spawn(profile.resume, words);
      continue;
    }
    if (killedFor || exitCode !== 0 || !profile.resume || !session || nudges.length >= (profile.nudges ?? 2)) break;
    const missing = missingWork(workspacePatch(ws, since).names, summary);
    if (!missing) break;
    nudges.push(missing);
    say("notice", `nudge ${nudges.length}: ${missing}`);
    exitCode = await spawn(profile.resume, missing);
  }
  clearInterval(watchdog);

  for (const f of friction) say("notice", `friction: ${f}`);
  const { patch, stat, files, names } = workspacePatch(ws, since);
  say("notice", files ? `${files} files changed\n${stat}` : "no changes");
  const lane = job.lane && laneResult(ctx.root, job.lane, `${job.name ?? `agent:${job.agent}`}: ${job.goal.split("\n")[0]!.slice(0, 72)}`);
  if (lane) say("notice", `lane ${lane.id}: ${lane.commits} commit(s) on ${lane.branch} at ${lane.head.slice(0, 9)}`);
  // Edits the summary claims that the diff does not show (NS-105): the run is not done, whatever its gates say.
  const unbacked = unbackedClaims(summary, names);
  if (unbacked.length) say("notice", `claims edits not in its diff: ${unbacked.join(", ")}`);
  const base = { summary: summary ?? null, workspace: ws, files, stat, cost_usd: cost, stderr: stderrTail.slice(-5), friction, nudges, lane, ...(unbacked.length ? { unbacked } : {}) };
  if (killedFor) return receipt("cancelled", { ...base, reason: killedFor }, exitCode);
  if (gaveUpOn) return receipt("failed", { ...base, reason: `stopped: \`${gaveUpOn.command.slice(0, 160)}\` failed 3 times running with the same output: ${gaveUpOn.output.trim().split("\n").at(-1)?.slice(0, 200) ?? ""}` }, exitCode);
  if (exitCode !== 0) return receipt("failed", { ...base, reason: `agent exited ${exitCode}` }, exitCode);

  // Gates run against the agent's copy, by the same executor as everywhere else.
  const gates: { name: string; status: string; failures?: unknown; why?: string }[] = [];
  // In the order declared (cheapest first), stopping at the first failure: the rest are skipped, not run (NS-176).
  for (const name of profile.gates ?? []) {
    if (gates.some((g) => g.status !== "passed")) {
      gates.push({ name, status: "skipped" });
      continue;
    }
    const r = await execute({ ...ctx, root: ws, revision: `${ctx.revision}+job-${job.id}` }, { run: `${run}-gate-${name}`, capability: name }, () => {});
    gates.push({ name, status: r.status, failures: (r.outputs as { failures?: unknown }).failures, why: r.status === "passed" ? undefined : whyFailed(r.outputs) });
    say("finding", `gate ${name} ${r.status}`);
  }
  const gatesPass = gates.every((g) => g.status === "passed");
  const outputs = { ...base, gates, patch: patch.length > PATCH_LIMIT ? null : patch, patch_truncated: patch.length > PATCH_LIMIT };
  return receipt(files === 0 ? "passed" : gatesPass ? "passed" : "failed", outputs, exitCode);
}

/** Commit what the agent left uncommitted, then bring the lane's branch home (a clone's commits live only in the clone). */
function laneResult(root: string, lane: Lane, message: string) {
  git(lane.path, "add", "-A");
  if (git(lane.path, "diff", "--cached", "--name-only").trim()) git(lane.path, "commit", "-qm", message);
  if (lane.kind === "clone") git(root, "fetch", "--quiet", lane.path, `+${lane.branch}:${lane.branch}`);
  const head = git(lane.path, "rev-parse", "HEAD").trim();
  return { id: lane.id, branch: lane.branch, head, commits: Number(git(lane.path, "rev-list", "--count", `${lane.base}..HEAD`).trim()) };
}

export interface AgentRun {
  /** A lane id (hs lane list); without one the agent works in a disposable copy and returns a patch. */
  lane?: string;
  /** The agent profile; defaults to the first one declared. */
  profile?: string;
  /** Defaults to the lane's register item. */
  goal?: string;
  id?: number;
  name?: string;
  emoji?: string;
  mcp?: { url: string; token: string };
}

/** hs agent run: start an agent profile, in a lane when given one, gate its result, and record the receipt. hs listen calls it too. */
export async function agentRun(ctx: RunContext, run: AgentRun, io: ActorIO, needleUrl?: string): Promise<Receipt> {
  const lane = run.lane === undefined ? undefined : (await readLanes(ctx.root)).find((l) => l.id === run.lane);
  if (run.lane !== undefined && !lane) throw new Error(`no lane ${run.lane} (hs lane list; hs lane add ${run.lane})`);
  if (lane && !existsSync(lane.path)) throw new Error(`lane ${lane.id}'s working copy is missing: ${lane.path}`);
  const agent = run.profile ?? Object.keys(ctx.config.agent ?? {})[0];
  if (!agent) throw new Error("no agent profiles in .haystack ([agent.NAME])");
  let goal = run.goal;
  if (!goal && lane?.item) {
    const item = (await readRegister(ctx.root, ctx.config.register)).items.find((i) => i.id === lane.item);
    if (item) goal = `${item.id}: ${item.what}`;
  }
  if (!goal) throw new Error(`no goal: pass --goal${lane ? ` (lane ${lane.id} has no register item)` : ""}`);
  const receipt = await runAgent(ctx, { id: run.id ?? 0, goal, agent, name: run.name, emoji: run.emoji, mcp: run.mcp, lane }, ctx.root, io, needleUrl);
  record(ctx.root, receipt);
  return receipt;
}

/**
 * Each attempt is a trial: which profile, on which rung, and whether it landed. Trials are what will
 * tell us when a task kind can stay on the local model (NS-98, NS-107). Kept per clone, never committed.
 */
export function recordTrial(root: string, t: { item: string; profile: string; rung: number; landed: boolean; cost?: number }) {
  const dir = localState(root);
  try {
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "trials.ndjson"), `${JSON.stringify({ at: new Date().toISOString(), ...t })}\n`);
  } catch {
    // history is a convenience; it never fails work
  }
}

/** What hs work's attempts cost since local midnight, from the trials (NS-144). */
export function spentToday(root: string, now = new Date()): number {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  let text = "";
  try {
    text = readFileSync(localState(root, "trials.ndjson"), "utf8");
  } catch {
    return 0;
  }
  let sum = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const t = JSON.parse(line) as { at?: string; cost?: number };
      const at = t.at ? new Date(t.at) : null;
      if (at && at >= midnight && at <= now) sum += t.cost ?? 0;
    } catch {
      // a torn line is skipped, never fatal
    }
  }
  return sum;
}
