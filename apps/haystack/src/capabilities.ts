// Capability resolution. Unqualified names are Haystack intrinsics; extensions
// are always namespaced (`repo:test`). `explain` must make the winner inspectable.

import { commandWay, type CapabilityAd, type Command, type HaystackConfig, type InputSpec } from "../../../packages/protocol/src/index.ts";
import { DEFAULT_KINDS, statesOf } from "./register.ts";

export const INTRINSICS = {
  verify: "Check the register, pins and ratchets; the cheap first gate",
  gate: "Run a named gate ([gate.NAME] requires) and report each requirement; without a name, list the gates",
  pins: "Check every pinned value",
  ratchets: "Measure every ratchet against its baseline",
  measure: "Check pins, measure ratchets and measures (cached by declared inputs) and record the readings",
  register: "Read the register's items, optionally filtered",
  lint: "Check that every downstream tool can read the register and the atlas",
  atlas: "The feature map: aspects, sections and capabilities with the register rolled up onto them",
  punchlist: "Open defects in work order: P0s first, then severity × impact",
  publish: "Put stats, punchlist, verify and atlas on the local postbox shelf for pals and other readers",
  recon: "A portrait of the repository: areas, tests, churn hotspots, largest files, markers, agent authorship",
  stats: "What is happening: register counts and flow, initiatives, blockers, next best, last known gates",
  "register-add": "Add an item to the register (Markdown is edited in place)",
  "register-set": "Change a register item's state",
  land: "Run the repository's configured landing procedure",
} as const;

export type Intrinsic = keyof typeof INTRINSICS;

export interface Capability {
  name: string;
  description: string;
  intrinsic: boolean;
  permissions: string[];
  /** Whether the permissions were authored by a person, inferred by init, or are unknown, and why (NS-359). */
  basis?: { kind: "authored" | "inferred" | "unknown" | "absent"; why: string };
  /** NS-360: the effects the task declares, if it does (absent: undeclared). */
  effects?: string[];
  effects_basis?: { kind: "authored" | "inferred" | "undeclared"; why: string };
  /** Where the definition came from and why it won. */
  source: string;
  resolution: string;
  command?: Command;
  /** NS-299: how the command runs: "argv, no shell", "shell (shell = true)" or "shell (undeclared; lint warns)". */
  runs?: string;
  /** NS-299: the built-in provider the check runs through, if it is one (none exist yet: every command is the repository's own). */
  provider?: string;
  /** Seconds before the command's process group is killed. */
  timeout?: number;
  inputs: Record<string, InputSpec>;
  version: string;
}

function intrinsicInputs(name: Intrinsic, config: HaystackConfig): Record<string, InputSpec> {
  if (name === "register")
    return {
      state: { description: "Only items in this state", values: statesOf(config.register) },
      kind: { description: "Only items of this kind", values: config.register?.kinds ?? DEFAULT_KINDS },
      pri: { description: "Only items with this priority, e.g. P1" },
      capability: { description: "Only items about this product capability or area" },
    };
  if (name === "register-add")
    return {
      id: { description: "New unique id, following the register's prefix" },
      what: { description: "One line: what is wrong or wanted" },
      kind: { description: "Item kind", values: config.register?.kinds ?? DEFAULT_KINDS },
      pri: { description: "Priority, e.g. P1" },
      capability: { description: "Product capability or area" },
      section: { description: "Register section heading to add under" },
      initiative: { description: "Initiative id this item serves" },
      needs: { description: "Space-separated ids that must close first" },
      owner: { description: "agent (may be taken unattended) or human (needs a decision)", values: ["agent", "human"] },
    };
  if (name === "register-set")
    return {
      id: { description: "Existing item id" },
      state: { description: "New state", values: statesOf(config.register) },
    };
  if (name === "pins") return { run: { description: "Run the atlas pins' tests and record the results first", values: ["true", "false"] } };
  if (name === "gate") return { name: { description: "The gate to run", values: ["verify", ...Object.keys(config.gate ?? {}).filter((g) => g !== "verify")] } };
  if (name === "punchlist") return { kind: { description: "Only this kind (default: the configured defect kinds)" } };
  if (name === "publish") return { topics: { description: "Comma-separated: stats, punchlist, verify, atlas (default all)" } };
  if (name === "recon") return { days: { description: "Window for churn and authorship, in days (default 30)" } };
  if (name === "stats") return { days: { description: "Window for flow and activity, in days (default 7)" } };
  if (name === "land") return { change: { description: "The change to land, e.g. pr:184 or a branch name" } };
  return {};
}

function version(definition: unknown): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(JSON.stringify(definition));
  return `sha256:${hasher.digest("hex").slice(0, 12)}`;
}

/** NS-359: where a task's permissions came from. Unknown wins; inferred only while they still equal what init proposed. */
export function permissionsBasis(task: { permissions?: string[]; permissions_inferred?: string[]; permissions_why?: string }): NonNullable<Capability["basis"]> {
  if (task.permissions === undefined) return { kind: "absent", why: "declares no permissions, so it is unknown to agents, MCP, steward and warden (NS-367); add permissions = [...] in .haystack to let them run it. A person still runs it from the terminal" };
  const perms = task.permissions;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((p, i) => p === b[i]);
  if (perms.includes("unknown")) return { kind: "unknown", why: task.permissions_why ?? "declared unknown: nothing proves what it does, and no agent, MCP, steward or warden grant reaches it" };
  if (task.permissions_inferred && same(perms, task.permissions_inferred)) return { kind: "inferred", why: `${task.permissions_why ?? "proposed by hs init"}; edit permissions to author them` };
  return { kind: "authored", why: "declared in .haystack by a person" };
}

/**
 * NS-360: which effects a grant covers. Minimal and explicit: repository:read covers only reading the repository;
 * nothing covers remote writes, external state or delegation (a later, explicit grant would).
 */
export const GRANT_COVERS: Record<string, readonly string[]> = {
  "repository:read": ["repo:read"],
  "repository:write": ["repo:read", "worktree:write", "history:write"],
  "network:github": ["remote:read"],
};

/** The declared effects the held permissions do not cover; empty where the task declares none. */
export function effectsUncovered(effects: string[] | undefined, held: string[]): string[] {
  const covered = new Set(held.flatMap((p) => GRANT_COVERS[p] ?? []));
  return (effects ?? []).filter((e) => !covered.has(e));
}

/** NS-360: where a task's effects came from. */
export function effectsBasis(task: { effects?: string[]; effects_inferred?: string[]; effects_why?: string }): NonNullable<Capability["effects_basis"]> | undefined {
  if (task.effects === undefined) return { kind: "undeclared", why: "declares no effects (unknown, not none); add effects = [...] in .haystack beside the command" };
  const same = task.effects_inferred && task.effects.length === task.effects_inferred.length && task.effects.every((e, i) => e === task.effects_inferred![i]);
  if (same) return { kind: "inferred", why: `${task.effects_why ?? "proposed by hs init"}; edit effects to author them` };
  return { kind: "authored", why: "declared in .haystack by a person" };
}

export function catalog(config: HaystackConfig): Capability[] {
  const out: Capability[] = [];
  for (const [name, description] of Object.entries(INTRINSICS) as [Intrinsic, string][]) {
    if (name === "land") {
      const support = config.land?.support;
      const task = support ? config.support?.[support] : undefined;
      if (!task) continue; // landing is only advertised where the repository says how
      out.push({
        name,
        description,
        intrinsic: true,
        permissions: task.permissions ?? ["unknown"], // absent is unknown, never "all granted" (NS-367)
        basis: permissionsBasis(task),
        source: ".haystack [land]",
        resolution: `intrinsic land → repo:${support} (repository-local definition)`,
        command: task.command,
        runs: commandWay(task.command, task.shell),
        timeout: task.timeout,
        inputs: intrinsicInputs(name, config),
        version: version({ land: support, task }),
      });
      continue;
    }
    out.push({
      name,
      description,
      intrinsic: true,
      permissions: name.startsWith("register-") ? ["register:write"] : ["repository:read"],
      source: "haystack",
      resolution: "intrinsic",
      inputs: intrinsicInputs(name, config),
      version: version({ intrinsic: name, pin: config.pin, provider: config.provider, ratchet: config.ratchet, register: config.register, gate: config.gate }),
    });
  }
  for (const [name, task] of Object.entries(config.support ?? {})) {
    out.push({
      name: `repo:${name}`,
      description: task.description ?? "",
      intrinsic: false,
      permissions: task.permissions ?? ["unknown"], // absent is unknown, never "all granted" (NS-367)
      basis: permissionsBasis(task),
      ...(task.effects ? { effects: task.effects } : {}),
      effects_basis: effectsBasis(task),
      source: task.script ? `${task.script} (discovered)` : `.haystack [support.${name}]`,
      resolution: "repository-local definition (no profile, organization or default definition consulted yet)",
      command: task.command,
      runs: commandWay(task.command, task.shell),
      timeout: task.timeout,
      inputs: Object.fromEntries(Object.entries(task.inputs ?? {}).map(([k, d]) => [k, { description: d }])),
      version: version(task),
    });
  }
  return out;
}

export function resolve(config: HaystackConfig, name: string): Capability | undefined {
  // Accept the bare support name for compatibility with `hs support explain land`.
  return catalog(config).find((c) => c.name === name) ?? catalog(config).find((c) => c.name === `repo:${name}`);
}

export function advertise(c: Capability): CapabilityAd {
  return { name: c.name, description: c.description, permissions: c.permissions, intrinsic: c.intrinsic, inputs: c.inputs };
}
