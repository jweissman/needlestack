// Adding pins, ratchets and measures: a patch to .haystack, applied only when asked.
// The result must still parse, and names never collide.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { FilePatch } from "./register.ts";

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
  }
  const text = await Bun.file(`${root}/.haystack`).text();
  const next = `${text.trimEnd()}\n\n${lines.join("\n")}\n`;
  Bun.TOML.parse(next); // refuse to write something that will not load
  const after = section === "ratchet" ? "; then `hs ratchets --update` records its baseline" : "";
  return { path: ".haystack", next, description: `add ${section} ${name} to .haystack${after}` };
}
