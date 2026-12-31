// What hs set changes that is no item (NS-1067, docs/design/2026-12-30-core-verbs.md). Another kind of thing is one more entry in THINGS: how its names look,
// the flags that are its fields, and the file as it would be with them. An item has a way of its own (register-plan.ts), for it has rules and an adapter.

import { join } from "node:path";
import { diffText, type ChangePlan } from "./adapters.ts";
import { withLock, writeAtomic } from "./lock.ts";
import type { RunContext } from "./run-context.ts";
import { readSprints, withGoal } from "./sprint-file.ts";

interface Settable {
  kind: string;
  named: RegExp;
  /** Its fields, each with what is said of it in a refusal. */
  fields: Record<string, string>;
  /** Where the thing is written, and its text with the fields as they are now said. Throws where there is no such thing, or it may not be changed. */
  change(ctx: RunContext, name: string): { path: string; next(text: string, said: Record<string, string>): string };
}

const sprint: Settable = {
  kind: "sprint",
  named: /^S-\d+$/i,
  fields: { goal: "TEXT" },
  change({ root, config }, name) {
    const all = readSprints(root, config);
    const s = all.find((x) => x.id === name.toUpperCase());
    if (!s) throw new Error(`no sprint ${name}${all.length ? `: the newest is ${all.at(-1)!.id}` : ""}`);
    if (s.closed) throw new Error(`${s.id} closed on ${s.closed}: its file is a record, and is not changed`);
    return { path: s.path, next: (text, said) => withGoal(text, said.goal!) };
  },
};

export const THINGS: Settable[] = [sprint];

export const settable = (name: string): Settable | undefined => THINGS.find((t) => t.named.test(name));
/** What hs set can change beside an item, as it is typed. */
export const alsoSet = (): string => THINGS.map((t) => `a ${t.kind} (${Object.entries(t.fields).map(([f, v]) => `--${f} ${v}`).join(", ")})`).join(", ");

/** The change of one thing: planned, and with `apply` written under the lock from the file as it is then. */
export async function setThing(ctx: RunContext, thing: Settable, name: string, said: Record<string, string>, apply: boolean): Promise<ChangePlan> {
  const { path, next } = thing.change(ctx, name);
  const file = join(ctx.root, path);
  const run = async (): Promise<ChangePlan> => {
    const text = await Bun.file(file).text();
    const now = next(text, said);
    if (apply && now !== text) await writeAtomic(file, now);
    const description = now === text ? `${name.toUpperCase()} says so already` : `set ${name.toUpperCase()} ${Object.keys(said).join(" ")}`;
    return { ids: [name.toUpperCase()], description, files: now === text ? [] : [{ path, next: now }], diff: now === text ? [] : [diffText(path, text, now)] };
  };
  return apply ? withLock(ctx.root, "register", run) : run();
}
