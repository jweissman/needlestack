// What a gate's requirements can name, and why one cannot be judged (NS-393). Pure: no imports of its own layer's
// checks, so `hs lint` can resolve every gate's requirements before any run without reaching into gate.ts.

import type { Gate, HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { gitText } from "./git.ts";
import { allCapabilities, type Atlas, type AtlasNode } from "./atlas.ts";
import { DEFAULT_KINDS, distance } from "./register-words.ts";
import { DEFECT_KINDS } from "./register-item.ts";
import type { Item } from "./register.ts";

/** `verify` is a gate; this is what it means when [gate.verify] is not defined. */
export const DEFAULT_VERIFY: Gate = { description: "The register and atlas lint clean, every pin holds, every ratchet holds, no import crosses a boundary", requires: ["lint", "pins", "ratchets", "boundaries"] };

export function gates(config: HaystackConfig): Record<string, Gate> {
  return { verify: DEFAULT_VERIFY, ...config.gate };
}


/**
 * NS-928: what in a .haystack is not of the shape hs reads, so that nothing can be judged by it: a check with no command, a list that is none.
 * `hs lint` reports these and goes no further, and nothing is run on such a file.
 */
export function shapeProblems(config: HaystackConfig): { where: string; message: string }[] {
  const out: { where: string; message: string }[] = [];
  const bad = (table: string, message: string) => out.push({ where: `.haystack [${table}]`, message });
  const text = (v: unknown) => typeof v === "string";
  const list = (v: unknown) => Array.isArray(v) && v.every(text);
  const table = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const command = (v: unknown) => text(v) || (list(v) && (v as string[]).length > 0);
  const entries = (name: "support" | "pin" | "measure" | "ratchet" | "boundary" | "gate") => Object.entries((config[name] ?? {}) as Record<string, Record<string, unknown>>);
  const sources: unknown = config.register?.sources;
  if (sources !== undefined && !list(sources)) bad("register", 'sources must be a list of files, as sources = ["docs/register.md"]');
  for (const name of ["support", "pin", "measure", "ratchet"] as const)
    for (const [key, entry] of entries(name)) {
      const given = entry.command;
      // A ratchet may read numbers or a task's output instead; a script describes its own task.
      const optional = name === "ratchet" || (name === "support" && text(entry.script));
      if (given === undefined ? !optional : !command(given)) bad(`${name}.${key}`, `${name} ${key} ${given === undefined ? "has no command" : "has a command that is neither a line nor a list of words"}: command = "…"`);
    }
  for (const [key, b] of entries("boundary")) {
    const at = `boundary.${key}`;
    if (!table(b.modules) || !Object.values(b.modules).every((v) => text(v) || list(v))) bad(at, `boundary ${key}: modules must name its parts, as modules = { app = "src/app/**" }`);
    if (b.allow !== undefined && (!table(b.allow) || !Object.values(b.allow).every(list))) bad(at, `boundary ${key}: allow must say what each part may import, as allow = { app = ["core"] }`);
    for (const k of ["files", "ignore", "roots"]) if (b[k] !== undefined && !list(b[k])) bad(at, `boundary ${key}: ${k} must be a list of globs, as ${k} = ["…"]`);
  }
  // A gate with nothing to require passes whatever is wrong.
  for (const [key, g] of entries("gate")) if (!list(g.requires) || !(g.requires as string[]).length) bad(`gate.${key}`, `gate ${key} requires nothing: requires = ["lint", …] is a list of what must hold`);
  return out;
}

/** `no open P0|P1|<kind> [in <capability>]`: the register rule a gate may require. A mission's targets may also say `no open in scope` (NS-756). */
export const REGISTER_RULE = /^no open (\S+)(?: in (\S+))?$/i;

/** The same rule over what a mission took on: `no open in scope`, `no open P1 in scope`. */
const SCOPE_RULE = /^no open (?:(\S+) )?in scope$/i;

/** A register rule, read: what it counts (a priority or a kind; none is any item of the scope) and over what (a capability, the mission's scope, or all). */
export interface RegisterRule { what?: string; capability?: string; scope: boolean }

/** The one reading of the words after `register:`, for the gate, a mission and hs lint alike (NS-945). Undefined: no rule hs has. */
export function parseRegisterRule(arg: string): RegisterRule | undefined {
  const scope = SCOPE_RULE.exec(arg.trim());
  if (scope) return { ...(scope[1] ? { what: scope[1] } : {}), scope: true };
  const m = REGISTER_RULE.exec(arg.trim());
  return m ? { what: m[1]!, ...(m[2] ? { capability: m[2] } : {}), scope: false } : undefined;
}

/** The names a register rule may use. */
export interface RegisterNames {
  priorities: string[];
  kinds: string[];
  capabilities: string[];
  /** Headings of the feature map, which are no capability. */
  headings: string[];
  /** Why not every name is here (a map or a register that could not be read): then a name not found is not known to be absent. */
  unread?: string;
}

/** What the configuration, the register's items (open or not) and the feature map name (NS-945). A capability `a/b` names `a` too. */
export function registerNames(config: HaystackConfig, items: Pick<Item, "kind" | "pri" | "capability">[], atlas?: Atlas, unread?: string): RegisterNames {
  const named = [...items.map((i) => i.capability ?? ""), ...(atlas ? allCapabilities(atlas).keys() : []), ...Object.entries(config.atlas?.aliases ?? {}).flat()];
  const headings: string[] = [];
  const walk = (n: AtlasNode) => (headings.push(n.path, ...(n.key ? [n.key] : [])), n.children.forEach(walk));
  atlas?.roots.forEach(walk);
  const unique = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  return {
    priorities: unique(["P0", "P1", "P2", "P3", ...items.map((i) => i.pri.toUpperCase()).filter((p) => /^P\d$/.test(p))]),
    kinds: unique([...(config.register?.kinds ?? []), ...DEFAULT_KINDS, ...DEFECT_KINDS, ...items.map((i) => i.kind)]),
    capabilities: unique(named.flatMap((c) => c.split("/").map((_, k, parts) => parts.slice(0, k + 1).join("/")))),
    headings,
    ...(unread ? { unread } : {}),
  };
}

/** Why the feature map was not read whole, or nothing when it was (or none is declared, and the register is the map). */
export function mapUnread(root: string, config: HaystackConfig, atlas: Atlas | null | undefined): string | undefined {
  const source = config.atlas?.source;
  if (!source) return undefined;
  if (source.startsWith("provider:")) return atlas?.roots.length ? undefined : `the feature map from ${source} was not read`;
  return existsSync(join(root, source)) ? undefined : `the feature map ${source} is not there`;
}

/** The nearest of `names` to `name`, said as a question. */
const meant = (name: string, among: string[]) => {
  const near = nearest(name, among);
  return near ? ` (did you mean ${near}?)` : "";
};

/**
 * The rule as it can be judged here, or why it cannot: a name nothing has would count nothing and hold (NS-945). `config` is a wrong rule; `unread`
 * is a name that may be in what was not read, so nobody knows. Without `names` only the shape is judged.
 */
export function resolveRegisterRule(arg: string, names: RegisterNames | undefined, mission: boolean): { rule: RegisterRule; problem?: undefined } | { rule?: undefined; problem: string; cause: "config" | "unread" } {
  const config = (problem: string) => ({ problem, cause: "config" as const });
  let rule = parseRegisterRule(arg);
  if (!rule) return config(`unknown register rule "${arg}" (no open P0|P1|<kind> [in <capability>], or no open in scope)`);
  // A capability that is itself called scope is that capability, outside a mission.
  if (rule.scope && rule.what && !mission && names?.capabilities.includes("scope")) rule = { what: rule.what, capability: "scope", scope: false };
  if (!names) return { rule };
  if (rule.scope && !mission) return config(`"register: ${arg}" judges a mission's scope: name it among a mission's targets`);
  const { what, capability } = rule;
  if (what && /^P\d+$/i.test(what)) {
    if (!names.priorities.includes(what.toUpperCase())) return config(`no priority ${what} (${names.priorities.join(", ")})`);
  } else if (what && !names.kinds.includes(what)) return config(`no kind ${what}${meant(what, names.kinds)}`);
  if (!capability || names.capabilities.includes(capability)) return { rule };
  if (names.unread) return { problem: `whether ${capability} is a capability is not known: ${names.unread}`, cause: "unread" };
  if (names.headings.includes(capability)) return config(`${capability} is a heading of the feature map, not a capability, and no item names it`);
  return config(`no capability ${capability} in the register or the feature map${meant(capability, names.capabilities)}`);
}

/** The shapes of the requirements a higher layer owns (`cold >= 0.8`, `health >= 70`), registered by gate.ts's rule(). */
const shapes: RegExp[] = [];
export const registerShape = (m: RegExp): void => void shapes.push(m);

/** The nearest of `names` to `name` (an edit distance within a third of its length, at least 2), if any. */
export function nearest(name: string, names: string[]): string | undefined {
  const limit = Math.max(2, Math.floor(name.length / 3));
  const best = names.map((n) => [n, distance(name.toLowerCase(), n.toLowerCase())] as const).sort((a, b) => a[1] - b[1])[0];
  return best && best[1] <= limit ? best[0] : undefined;
}

/**
 * NS-927: HEAD already declares this ratchet with this baseline, and neither the disk nor HEAD has the file: the ratchet is past being set
 * up and nobody is about to make it, so a mistyped path would stay green for ever. Undefined while it is being set up, and with no git.
 */
export function goneBaseline(root: string, name: string, path: unknown): string | undefined {
  if (typeof path !== "string" || existsSync(join(root, path)) || gitText(root, "ls-tree", "--name-only", "HEAD", "--", path)) return undefined;
  try {
    const committed = Bun.TOML.parse(gitText(root, "show", "HEAD:./.haystack") ?? "") as { ratchet?: Record<string, { baseline?: unknown }> };
    if (committed.ratchet?.[name]?.baseline !== path) return undefined;
  } catch {
    return undefined;
  }
  const dir = dirname(path);
  const near = existsSync(join(root, dir)) ? nearest(basename(path), readdirSync(join(root, dir))) : undefined;
  return `its baseline ${path} is committed in .haystack and the file is not there, so nothing it reads is judged${near ? ` (did you mean ${join(dir, near)}?)` : ""}: hs ratchets ${name} --update makes it`;
}

/** What a requirement can name: the checks and tasks the configuration (and the atlas) declare. */
export interface Declared {
  pin: string[];
  ratchet: string[];
  measure: string[];
  boundary: string[];
  support: string[];
  /** Declared providers: `PROVIDER/NAME` ratchets resolve when the provider runs (NS-333). */
  provider?: string[];
  /** The names register rules may use; without them only a rule's shape is judged. */
  register?: RegisterNames;
  /** Set for a mission's targets, where `in scope` is the mission's scope. */
  mission?: boolean;
}

const KINDS = ["pin", "ratchet", "boundary", "measure", "repo"] as const;

const OPS: Record<string, (a: number, b: number) => boolean> = {
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
};

/** The words after `measure:`, read; undefined where they are no bound. */
export function parseBound(arg: string): { name: string; op: string; bound: number; within: (value: number) => boolean } | undefined {
  const m = arg.trim().match(/^(\S+)\s*(<=|>=|==|<|>)\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return undefined;
  const [name, op, bound] = [m[1]!, m[2]!, Number(m[3])];
  return { name, op, bound, within: (value) => OPS[op]!(value, bound) };
}

/**
 * Why a requirement cannot be judged, in words, or undefined when it resolves (NS-393): a name nothing has, with the
 * nearest valid one, or a requirement hs cannot read. This is cause `config`, not `product`: the gate is wrong, not the software.
 */
export function requirementFault(req: string, have: Declared): { problem: string; cause: "config" | "unread" } | undefined {
  const [head, ...rest] = req.trim().split(":");
  if (head === "register") {
    const r = resolveRegisterRule(rest.join(":").trim(), have.register, !!have.mission);
    return r.problem === undefined ? undefined : { problem: r.problem, cause: r.cause };
  }
  const problem = requirementProblem(req, have);
  return problem ? { problem, cause: "config" } : undefined;
}

export function requirementProblem(req: string, have: Declared): string | undefined {
  req = req.trim();
  if (["lint", "lint:strict", "pins", "pins:ran", "ratchets", "boundaries"].includes(req)) return undefined;
  const [head = "", ...rest] = req.split(":");
  const arg = rest.join(":").trim();
  const suggest = (kind: (typeof KINDS)[number], names: string[], what: string) => {
    const near = nearest(arg, names);
    return `no ${what} ${kind === "pin" || kind === "ratchet" ? "matches" : "named"} ${arg}${near ? ` (did you mean ${kind === "repo" ? "repo" : kind}:${near}?)` : names.length ? ` (declared: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ", …" : ""})` : " (none declared)"}`;
  };
  switch (head) {
    case "pin":
      return have.pin.some((n) => n === arg || new Bun.Glob(arg).match(n)) ? undefined : suggest("pin", have.pin, "pin");
    case "ratchet":
      if (arg.includes("/") && (have.provider ?? []).includes(arg.slice(0, arg.indexOf("/")))) return undefined;
      return have.ratchet.some((n) => n === arg || new Bun.Glob(arg).match(n)) ? undefined : suggest("ratchet", have.ratchet, "ratchet");
    case "boundary":
      return have.boundary.includes(arg) ? undefined : suggest("boundary", have.boundary, "boundary");
    case "repo":
      return have.support.includes(arg) ? undefined : suggest("repo", have.support, "support task");
    case "measure": {
      const b = parseBound(arg);
      if (!b) return `cannot read "${req}" (measure:NAME OP N, OP one of <, <=, >, >=, ==)`;
      return have.measure.includes(b.name) ? undefined : (() => { const near = nearest(b.name, have.measure); return `no measure named ${b.name}${near ? ` (did you mean measure:${near}?)` : ""}`; })();
    }
    case "register":
      return resolveRegisterRule(arg, have.register, !!have.mission).problem;
  }
  if (shapes.some((m) => m.test(req))) return undefined;
  const near = nearest(req, ["lint", "pins", "ratchets", "boundaries"]);
  return `unknown requirement "${req}"${near ? ` (did you mean ${near}?)` : ""}`;
}

/** Why nothing answers to a requirement, given the names there are of its kind. */
export const nothingNamed = (req: string, names: Partial<Declared>): string => requirementProblem(req, { pin: [], ratchet: [], measure: [], boundary: [], support: [], ...names }) ?? `unknown requirement "${req}"`;

/** The gates that are a mission's targets, made while they are judged: such a one may ask of the mission's scope, as no gate the config writes can (NS-990). */
export const MISSION_GATES = new WeakSet<object>();

/** Every gate's requirements that do not resolve against what is declared (hs lint). `atlasPins` are the atlas's pin ids. */
export function gateProblems(config: HaystackConfig, atlasPins: string[], register?: RegisterNames): { gate: string; requirement: string; problem: string; cause: "config" | "unread" }[] {
  const have = declared(config, atlasPins, register);
  return Object.entries(gates(config)).flatMap(([gate, g]) =>
    (g.requires ?? []).flatMap((requirement) => {
      const fault = requirementFault(requirement, MISSION_GATES.has(g) ? { ...have, mission: true } : have);
      return fault ? [{ gate, requirement, ...fault }] : [];
    }),
  );
}

/** What a requirement may name here. */
export function declared(config: HaystackConfig, atlasPins: string[], register?: RegisterNames): Declared {
  return {
    ...(register ? { register } : {}),
    pin: [...Object.keys(config.pin ?? {}), ...atlasPins, ...Object.keys(config.provider ?? {}).map((n) => `provider:${n}`)],
    ratchet: Object.keys(config.ratchet ?? {}),
    measure: Object.keys(config.measure ?? {}),
    boundary: Object.keys(config.boundary ?? {}),
    support: Object.keys(config.support ?? {}),
    provider: Object.keys(config.provider ?? {}),
  };
}

