// NS-391: one census for every set of identities a repository writes in Markdown: register items, atlas
// capabilities and atlas pins. The provider census's rules (providers.ts), for what people wrote: an ID that
// disappears is a fault by name, new IDs are fine and `hs ratchets --update` records them, and only a person
// retires one, by removing it from the census file in the same change. Opt-in: `[register] census = "PATH"`.

import { existsSync } from "node:fs";
import { readCensus, type Census } from "./providers.ts";
import { lostAt } from "./lost.ts";

export interface Identities {
  items: string[];
  capabilities: string[];
  pins: string[];
}

const KINDS = ["items", "capabilities", "pins"] as const;
const MOST = 12;

/** The last commit that touched `text` in `file`, for a fault that must say where an ID was last seen. */
function lastSeen(root: string, file: string | undefined, text: string): string {
  if (!file) return "";
  const r = Bun.spawnSync(["git", "log", "-1", "--format=%h", "-S", text, "--", file], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const sha = r.exitCode === 0 ? r.stdout.toString().trim() : "";
  return sha ? ` (last touched at ${sha})` : "";
}

/**
 * Judges what is written now against the census: faults (missing file once committed, unreadable, IDs gone) and the
 * IDs the census does not hold yet. `where` says which file each kind lives in.
 */
export function judgeIdentities(root: string, path: string, now: Identities, where: Partial<Record<keyof Identities, string>>): { errors: string[]; warnings: string[]; added: Identities } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const added: Identities = { items: [], capabilities: [], pins: [] };
  let census: Census | undefined;
  try {
    census = readCensus(root, path);
  } catch (e) {
    return { errors: [`census ${path} cannot be read (${(e as Error).message})`], warnings, added };
  }
  if (!census) {
    const lost = lostAt(root, path);
    if (lost) errors.push(`census ${path} was committed (last at ${lost}) and is gone; restore it (git checkout ${lost} -- ${path}); a census is never read as empty`);
    else warnings.push(`no census here yet; hs ratchets --update writes ${path}: commit it`);
    return { errors, warnings, added: now };
  }
  for (const kind of KINDS) {
    const have = new Set(now[kind]);
    const held = census[kind] ?? [];
    const gone = held.filter((id) => !have.has(id));
    if (gone.length) {
      const shown = gone.slice(0, MOST).map((id) => `${id}${kind === "pins" ? "" : lastSeen(root, where[kind], id)}`);
      errors.push(`${gone.length} ${kind} in ${path} are missing from ${where[kind] ?? "the sources"}: ${shown.join(", ")}${gone.length > MOST ? ` and ${gone.length - MOST} more` : ""}; restore ${gone.length === 1 ? "it" : "them"}, or retire ${gone.length === 1 ? "it" : "them"} by removing ${gone.length === 1 ? "it" : "them"} from ${path} in the same change`);
    }
    const heldSet = new Set(held);
    added[kind] = now[kind].filter((id) => !heldSet.has(id));
  }
  const n = added.items.length + added.capabilities.length + added.pins.length;
  if (n) warnings.push(`${n} new ID${n === 1 ? " is" : "s are"} not in ${path} yet (${added.items.length} items, ${added.capabilities.length} capabilities, ${added.pins.length} pins); hs ratchets --update records them`);
  return { errors, warnings, added };
}

/** The census after an update: what it held plus what is new. Nothing is ever removed here; undefined when nothing changes. */
export function grownIdentities(root: string, path: string, now: Identities): { census: Census; added: number } | undefined {
  const old = readCensus(root, path) ?? {};
  const grow = (a: string[] = [], b: string[]) => [...new Set([...a, ...b])].sort();
  const census: Census = { items: grow(old.items, now.items), capabilities: grow(old.capabilities, now.capabilities), pins: grow(old.pins, now.pins) };
  const added = KINDS.reduce((n, k) => n + census[k]!.length - (old[k]?.length ?? 0), 0);
  if (!added && existsSync(`${root}/${path}`)) return undefined;
  return { census, added };
}
