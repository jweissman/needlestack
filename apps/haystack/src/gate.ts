// Gates: a named list of requirements over checks, register rules and support
// tasks (docs/ontology.md). A gate passes when every requirement passes.

import type { Gate } from "../../../packages/protocol/src/index.ts";
import { checkPins, execute, factsOf, lintFacts, measureRatchets, takeMeasures, type RunContext } from "./execute.ts";
import { readRegister, type Item } from "./register.ts";

/** `verify` is a gate; this is what it means when [gate.verify] is not defined. */
export const DEFAULT_VERIFY: Gate = { description: "The register and atlas lint clean, every pin holds, every ratchet holds", requires: ["lint", "pins", "ratchets"] };

export function gates(config: RunContext["config"]): Record<string, Gate> {
  return { verify: DEFAULT_VERIFY, ...config.gate };
}

export interface RequirementResult {
  requirement: string;
  passed: boolean;
  detail: string[];
}

export interface GateResult {
  name: string;
  description?: string;
  passed: boolean;
  requirements: RequirementResult[];
  failures: string[];
}

const OPS: Record<string, (a: number, b: number) => boolean> = {
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
};

/** `no open P0|P1|<kind> [in <capability>]` over the register's items; returns the offenders. */
export function registerRule(rule: string, items: Item[]): Item[] {
  const m = rule.trim().match(/^no open (\S+)(?: in (\S+))?$/i);
  if (!m) throw new Error(`unknown register rule "${rule}" (no open P0|P1|<kind> [in <capability>])`);
  const [, what, capability] = m as unknown as [string, string, string | undefined];
  const byPri = /^P\d$/i.test(what);
  return items.filter(
    (i) =>
      i.state !== "closed" &&
      // Initiatives are the frame work moves in, not work: a priority rule never counts them.
      (byPri ? i.kind !== "initiative" && i.pri.toLowerCase() === what.toLowerCase() : i.kind === what) &&
      (!capability || i.capability === capability || !!i.capability?.startsWith(`${capability}/`)),
  );
}

async function requirement(ctx: RunContext, req: string, gateName: string): Promise<Omit<RequirementResult, "requirement">> {
  const [head, ...rest] = req.split(":");
  const arg = rest.join(":").trim();
  if (req === "lint") {
    const r = await lintFacts(ctx);
    return { passed: !r.errors.length, detail: r.errors.map((i) => `${i.where}: ${i.message}`) };
  }
  if (req === "pins" || head === "pin") {
    const glob = head === "pin" ? new Bun.Glob(arg) : undefined;
    const pins = (await checkPins(ctx)).filter((p) => !glob || glob.match(p.name));
    if (glob && !pins.length) return { passed: false, detail: [`no pin matches ${arg}`] };
    const bad = pins.filter((p) => !p.holds);
    return { passed: !bad.length, detail: bad.map((p) => `${p.name} does not hold${p.name.startsWith("provider:") && p.detail?.length ? `: ${p.detail.join("; ")}` : ""}`) };
  }
  if (req === "ratchets" || head === "ratchet") {
    if (head === "ratchet" && !ctx.config.ratchet?.[arg]) return { passed: false, detail: [`no ratchet named ${arg}`] };
    const bad = (await measureRatchets(ctx, head === "ratchet" ? arg : undefined)).filter((r) => r.status === "regressed" || r.status === "error");
    return {
      passed: !bad.length,
      detail: bad.map((r) =>
        r.status === "error"
          ? `${r.name} could not be measured (${r.detail})`
          : r.existence
            ? `${r.name} must stay at zero; found ${r.reading}`
            : `${r.name} regressed ${r.baseline} → ${r.reading} (${r.compare})`,
      ),
    };
  }
  if (head === "measure") {
    const m = arg.match(/^(\S+)\s*(<=|>=|==|<|>)\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return { passed: false, detail: [`cannot read "${req}" (measure:NAME OP N, OP one of <, <=, >, >=, ==)`] };
    const [, name, op, bound] = m as unknown as [string, string, string, string];
    if (!ctx.config.measure?.[name]) return { passed: false, detail: [`no measure named ${name}`] };
    const [r] = await takeMeasures(ctx, name);
    if (r?.value === undefined) return { passed: false, detail: [`${name} could not be measured (${r?.error})`] };
    const passed = OPS[op]!(r.value, Number(bound));
    return { passed, detail: [`${name} = ${r.value}${r.unit ? ` ${r.unit}` : ""}`] };
  }
  if (head === "register") {
    const { items } = (await factsOf(ctx)).register;
    try {
      const bad = registerRule(arg, items);
      return { passed: !bad.length, detail: bad.map((i) => `${i.id} ${i.pri} ${i.kind} open: ${i.what}`) };
    } catch (e) {
      return { passed: false, detail: [(e as Error).message] };
    }
  }
  // Cold tests (cold.ts): `cold >= 0.8` or `cold: NAME >= 0.8`: at least two of each regime's last three runs at the
  // bar, and all three current. And the meter itself: `health >= 70`, which counts cold tests as a fifth.
  if (/^cold\b/.test(req)) {
    const { coldRule } = await import("./cold.ts");
    const r = coldRule(req, ctx.root, ctx.config);
    if (!r) return { passed: false, detail: [`cannot read "${req}" (cold >= 0.8, or cold: NAME >= 0.8)`] };
    return { passed: r.ok, detail: [r.detail] };
  }
  const hm = /^health\s*>=\s*(\d+)$/.exec(req);
  if (hm) {
    const { projectHealth } = await import("./health.ts");
    const h = await projectHealth(ctx.root, ctx.config);
    return { passed: h.word !== "unknown" && h.score >= Number(hm[1]), detail: [`health ${h.score} (${h.word})`] };
  }
  if (head === "repo") {
    if (!ctx.config.support?.[arg]) return { passed: false, detail: [`no support task named ${arg}`] };
    const r = await execute(ctx, { run: `gate-${gateName}-${arg}-${Date.now().toString(36)}`, capability: req, origin: "requested" }, () => {});
    return { passed: r.status === "passed", detail: r.status === "passed" ? [] : ((r.outputs as { tail?: string[] }).tail ?? []).slice(-5) };
  }
  return { passed: false, detail: [`unknown requirement "${req}"`] };
}

/** Runs each requirement in order (sequential: checks share the cache file and the machine). */
export async function runGate(ctx: RunContext, name: string): Promise<GateResult> {
  const gate = gates(ctx.config)[name];
  if (!gate) throw new Error(`no gate named ${name} (gates: ${Object.keys(gates(ctx.config)).join(", ")})`);
  const requirements: RequirementResult[] = [];
  for (const req of gate.requires ?? []) requirements.push({ requirement: req, ...(await requirement(ctx, req.trim(), name)) });
  const failures = requirements.filter((r) => !r.passed).flatMap((r) => (r.detail.length ? r.detail.map((d) => `${r.requirement}: ${d}`) : [`${r.requirement}: failed`]));
  // A gate that passed over a provider snapshot accepts it, whole; a failed one leaves the last accepted (facts.ts).
  if (!failures.length && ctx.config.provider) (await import("./facts.ts")).acceptFacts(ctx.root, await factsOf(ctx), `gate:${name}`);
  return { name, description: gate.description, passed: requirements.every((r) => r.passed), requirements, failures };
}
