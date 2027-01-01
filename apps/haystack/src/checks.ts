// Adding pins, ratchets and measures: a patch to .haystack, applied only when asked.
// The result must still parse, and names never collide.

import { commandForm, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { FilePatch } from "./register-plan.ts";

export type CheckSection = "pin" | "ratchet" | "measure";

const SECTIONS: CheckSection[] = ["pin", "ratchet", "measure"];

/** Which section declares `name`, if any. Names are unique per section, so the first match wins. */
export function sectionOf(config: HaystackConfig, name: string): CheckSection | undefined {
  return SECTIONS.find((s) => config[s]?.[name]);
}

const toml =(v: string | string[]) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(", ")}]` : JSON.stringify(v));

export async function planCheckAdd(
  root: string,
  config: HaystackConfig,
  section: CheckSection,
  name: string,
  fields: { command: string; description?: string; inputs?: string[]; compare?: string; baseline?: string; unit?: string },
): Promise<FilePatch> {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`name "${name}" must be letters, digits, - or _`);
  if (config[section]?.[name]) throw new Error(`${section} ${name} already exists in .haystack`);
  if (!fields.command) throw new Error("--command is required");
  if (section === "ratchet") {
    fields.compare ??= "nonincreasing";
    if (!["nonincreasing", "nondecreasing"].includes(fields.compare)) throw new Error("--compare must be nonincreasing or nondecreasing");
    fields.baseline ??= `ratchets/${name}.json`;
  }
  const lines = [`[${section}.${name}]`];
  for (const key of ["description", "command", "compare", "baseline", "unit", "inputs"] as const) {
    const v = fields[key];
    if (v !== undefined && !(Array.isArray(v) && !v.length)) lines.push(`${key} = ${toml(v)}`);
    // Said where it is so, as hs lint asks of one written by hand.
    if (key === "command" && commandForm(fields.command).form === "shell") lines.push("shell = true");
  }
  const text = await Bun.file(`${root}/.haystack`).text();
  const next = `${text.trimEnd()}\n\n${lines.join("\n")}\n`;
  Bun.TOML.parse(next); // refuse to write something that will not load
  const after = section === "ratchet" ? "; then `hs ratchets --update` records its baseline" : "";
  return { path: ".haystack", next, description: `add ${section} ${name} to .haystack${after}` };
}

/** The gates whose requirements name this pin, ratchet or measure and would be left matching nothing without it (NS-327). */
export function gatesRequiring(config: HaystackConfig, section: CheckSection, name: string): { gate: string; requirement: string }[] {
  const others = Object.keys(config[section] ?? {}).filter((n) => n !== name);
  const out: { gate: string; requirement: string }[] = [];
  for (const [gate, g] of Object.entries(config.gate ?? {}))
    for (const requirement of g.requires ?? []) {
      const [head = "", ...rest] = requirement.split(":");
      const arg = rest.join(":").trim();
      if (head.trim() !== section) continue;
      const want = section === "measure" ? (arg.match(/^(\S+)\s*(?:<=|>=|==|<|>)/)?.[1] ?? arg) : arg;
      const hits = (n: string) => n === want || new Bun.Glob(want).match(n);
      if (hits(name) && !others.some(hits)) out.push({ gate, requirement });
    }
  return out;
}

/** The patch that takes a pin, ratchet or measure out of .haystack, the reverse of planCheckAdd. A ratchet's baseline file is left alone. */
export async function planCheckRemove(root: string, config: HaystackConfig, section: CheckSection, name: string): Promise<FilePatch> {
  if (!config[section]?.[name]) throw new Error(`no ${section} ${name} in .haystack`);
  const needed = gatesRequiring(config, section, name);
  if (needed.length) throw new Error(`gate ${needed.map((n) => `${n.gate} requires "${n.requirement}"`).join("; gate ")}: change the gate first, then remove ${section} ${name}`);
  const text = await Bun.file(`${root}/.haystack`).text();
  const lines = text.split("\n");
  // A measure may be declared under its old name, [metric.NAME].
  const own = new Set([`${section}.${name}`, ...(section === "measure" ? [`metric.${name}`] : [])]);
  const header = (l: string) => l.match(/^\s*\[\s*([^\]]+?)\s*\]\s*(?:#.*)?$/)?.[1]?.replace(/\s/g, "");
  const kept: string[] = [];
  let skipping = false;
  let found = false;
  for (const l of lines) {
    const h = header(l);
    if (h !== undefined && !l.trimStart().startsWith("[[")) skipping = [...own].some((o) => h === o || h.startsWith(`${o}.`));
    if (skipping) found = true;
    else kept.push(l);
  }
  if (!found) throw new Error(`${section} ${name} is not a table of its own in .haystack (it comes from elsewhere); edit where it is declared`);
  const next = `${kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
  Bun.TOML.parse(next); // refuse to write something that will not load
  const baseline = section === "ratchet" ? (config.ratchet?.[name]?.baseline ?? `ratchets/${name}.json`) : undefined;
  return { path: ".haystack", next, description: `remove ${section} ${name} from .haystack${baseline ? `; its baseline ${baseline} is left in place` : ""}` };
}
