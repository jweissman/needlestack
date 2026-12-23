// What a gate's requirements can name, and why one cannot be judged (NS-393). Pure: no imports of its own layer's
// checks, so `hs lint` can resolve every gate's requirements before any run without reaching into gate.ts.

import type { Gate, HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { distance } from "./register.ts";

/** `verify` is a gate; this is what it means when [gate.verify] is not defined. */
export const DEFAULT_VERIFY: Gate = { description: "The register and atlas lint clean, every pin holds, every ratchet holds, no import crosses a boundary", requires: ["lint", "pins", "ratchets", "boundaries"] };

export function gates(config: HaystackConfig): Record<string, Gate> {
  return { verify: DEFAULT_VERIFY, ...config.gate };
}


/** `no open P0|P1|<kind> [in <capability>]`: the register rule a gate may require. A mission's targets may also say `no open in scope` (NS-756). */
export const REGISTER_RULE = /^no open (\S+)(?: in (\S+))?$/i;

/** The shapes of the requirements a higher layer owns (`cold >= 0.8`, `health >= 70`), registered by gate.ts's rule(). */
const shapes: RegExp[] = [];
export const registerShape = (m: RegExp): void => void shapes.push(m);

/** The nearest of `names` to `name` (an edit distance within a third of its length, at least 2), if any. */
export function nearest(name: string, names: string[]): string | undefined {
  const limit = Math.max(2, Math.floor(name.length / 3));
  const best = names.map((n) => [n, distance(name.toLowerCase(), n.toLowerCase())] as const).sort((a, b) => a[1] - b[1])[0];
  return best && best[1] <= limit ? best[0] : undefined;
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
}

const KINDS = ["pin", "ratchet", "boundary", "measure", "repo"] as const;

/**
 * Why a requirement cannot be judged, in words, or undefined when it resolves (NS-393): a name nothing has, with the
 * nearest valid one, or a requirement hs cannot read. This is cause `config`, not `product`: the gate is wrong, not the software.
 */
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
      const m = arg.match(/^(\S+)\s*(<=|>=|==|<|>)\s*(-?\d+(?:\.\d+)?)$/);
      if (!m) return `cannot read "${req}" (measure:NAME OP N, OP one of <, <=, >, >=, ==)`;
      return have.measure.includes(m[1]!) ? undefined : (() => { const near = nearest(m[1]!, have.measure); return `no measure named ${m[1]}${near ? ` (did you mean measure:${near}?)` : ""}`; })();
    }
    case "register":
      try {
        return REGISTER_RULE.test(arg.trim()) || /^no open in scope$/i.test(arg.trim()) ? undefined : `unknown register rule "${arg}" (no open P0|P1|<kind> [in <capability>], or no open in scope)`;
      } catch (e) {
        return (e as Error).message;
      }
  }
  if (shapes.some((m) => m.test(req))) return undefined;
  const near = nearest(req, ["lint", "pins", "ratchets", "boundaries"]);
  return `unknown requirement "${req}"${near ? ` (did you mean ${near}?)` : ""}`;
}

/** Every gate's requirements that do not resolve against what is declared (hs lint). `atlasPins` are the atlas's pin ids. */
export function gateProblems(config: HaystackConfig, atlasPins: string[]): { gate: string; requirement: string; problem: string }[] {
  const have: Declared = {
    pin: [...Object.keys(config.pin ?? {}), ...atlasPins, ...Object.keys(config.provider ?? {}).map((n) => `provider:${n}`)],
    ratchet: Object.keys(config.ratchet ?? {}),
    measure: Object.keys(config.measure ?? {}),
    boundary: Object.keys(config.boundary ?? {}),
    support: Object.keys(config.support ?? {}),
    provider: Object.keys(config.provider ?? {}),
  };
  return Object.entries(gates(config)).flatMap(([gate, g]) =>
    (g.requires ?? []).flatMap((requirement) => {
      const problem = requirementProblem(requirement, have);
      return problem ? [{ gate, requirement, problem }] : [];
    }),
  );
}

