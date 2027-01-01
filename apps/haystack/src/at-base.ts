// Was it red before this change (NS-1032)? Nothing is run for it. A spec that has just run has said all it read and which functions it ran: where none of that
// is otherwise at the base, it ends the same there. It is the question hs proofs asks of the files as they are, asked of them as they were.

import type { At } from "./culprit.ts";
import { blobs } from "./history.ts";
import { hashOf } from "./measure.ts";
import { known, World } from "./proofs.ts";
import { endOf } from "./test-ends.ts";

const UNKNOWN = "not known at the base";

/** The files as they were: those that changed by their text at the base (undefined: not there), the rest from the disk. What a list or git said then is not known. */
export class AtBase extends World {
  constructor(root: string, private readonly texts: ReadonlyMap<string, string | undefined>, private readonly listsMoved: boolean) {
    super(root, true);
  }
  override state(how: string, path: string): string {
    if (how === "q" || (this.listsMoved && /^[gslL]$/.test(how))) return UNKNOWN;
    if (!this.texts.has(path)) return super.state(how, path);
    const text = this.texts.get(path);
    return text === undefined ? "absent" : /^[fmd]$/.test(how) ? hashOf(text) : UNKNOWN;
  }
  override text(path: string): string {
    return this.texts.get(path) ?? super.text(path);
  }
}

/** Of each red, by its spec and test: `before`, it ended the same on the files as they were at the base; `since`, it did not; `unknown`, no record says. */
export type When = "before" | "since" | "unknown";

/** What a run at the base says of a red; `absent`: it is red because there is no such test. Pure. */
export const whenOf = (then: At, absent: boolean): When => (then === "unknown" ? "unknown" : then === (absent ? "absent" : "failed") ? "before" : "since");

/** `changed`: each changed file, and how (A, D or M), since `base`. A test that is not there is asked of like one that failed: was it there before? */
export async function redAtBase(root: string, base: string, changed: ReadonlyMap<string, string>, reds: readonly { spec: string; test: string }[]): Promise<(spec: string, test: string) => When> {
  if (!reds.length) return () => "unknown";
  const paths = [...changed.keys()];
  const old = await blobs(root, paths.map((p) => `${base}:${p}`));
  const texts = new Map(paths.map((p, i) => [p, changed.get(p) === "A" ? undefined : old[i]]));
  // One that git could not give is no file that was not there.
  if (paths.some((p) => changed.get(p) !== "A" && texts.get(p) === undefined)) return () => "unknown";
  const specs = [...new Set(reds.map((r) => r.spec))];
  const now = known(root, specs);
  const then = known(root, specs, [], undefined, new AtBase(root, texts, [...changed.values()].some((how) => how !== "M")));
  const stands = new Set(then.specs.filter((k) => k.state !== "must run").map((k) => k.spec));
  return (spec, test) => (!stands.has(spec) ? "unknown" : endOf(then.tests(spec), test) === endOf(now.tests(spec), test) ? "before" : "since");
}
