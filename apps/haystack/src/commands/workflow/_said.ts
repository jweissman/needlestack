// hs bug and hs feature: say it in a sentence and it is an item (docs/design/2026-12-24-five-verbs.md). It is `register add` with the answers filled in,
// but for the capability: the words of our own 898 items place one rightly half the time, and a wrong one spoils the map without a word. So it is asked for.

import type { Change } from "../../adapters.ts";
import type { Item } from "../../register.ts";
import type { Report } from "../../report.ts";
import { one } from "../kit.ts";
import type { Call } from "../registry.ts";

type Added = Extract<Change, { op: "add" }>["item"];

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The item that says exactly this, whatever its length. */
export const saysThis = (text: string, items: Item[]): Item | undefined => items.find((i) => plain(i.what) === plain(text));

/** An open item that says the same, or nearly: four words shared, and 70 % of the shorter text's. Of our own items, each beside the 60 before it, 2 % would be stopped. */
export async function saidBefore(text: string, open: Item[]): Promise<Item | undefined> {
  const exact = saysThis(text, open);
  if (exact) return exact;
  const { words } = await import("../../tidy.ts");
  const said = words(text);
  return open
    .map((item) => {
      const its = words(item.what);
      const shared = [...said].filter((w) => its.has(w)).length;
      return { item, shared, score: shared / Math.min(said.size, its.size) };
    })
    .filter((x) => x.shared >= 4 && x.score >= 0.7)
    .sort((a, b) => b.score - a.score || b.shared - a.shared)[0]?.item;
}

/** The capabilities whose items share the rarest words with TEXT, likeliest first. One of three is right for 75 % of our items. */
export async function likely(text: string, items: Item[], most = 3): Promise<string[]> {
  const { words } = await import("../../tidy.ts");
  const placed = items.filter((i) => i.capability).map((i) => ({ capability: i.capability!, its: words(i.what) }));
  const held = new Map<string, number>();
  for (const p of placed) for (const w of p.its) held.set(w, (held.get(w) ?? 0) + 1);
  const rare = (w: string) => Math.log(placed.length / (held.get(w) ?? placed.length));
  const near = placed
    .map((p) => ({ ...p, score: [...words(text)].reduce((n, w) => n + (p.its.has(w) ? rare(w) ** 2 : 0), 0) / (Math.hypot(...[...p.its].map(rare)) || 1) }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);
  const by = new Map<string, number>();
  for (const p of near) by.set(p.capability, (by.get(p.capability) ?? 0) + p.score);
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, most).map(([c]) => c);
}

export async function file(call: Call, kind: "defect" | "feature"): Promise<Report | number> {
  const { o, subject } = call;
  const what = o.words.slice(1).join(" ").replace(/\s+/g, " ").trim();
  if (!what) return console.error(`hs ${subject}: say it in a sentence: hs ${subject} "${kind === "defect" ? "what you ran, and what it did" : "what it should do"}"`), 2;
  // NS-1127: hs defect list was hs defects list, one letter short, and filed a defect called "list".
  if (!what.includes(" ") && !o.flags.has("new")) {
    const lists = kind === "defect" ? "defects" : "features";
    return console.error(`hs ${subject}: not filed: "${what}" is one word, and says too little to act on. hs ${lists} list shows those there are; hs ${subject} --new "${what}" files it all the same`), 2;
  }
  const ctx = await call.context();
  const { readRegister } = await import("../../register.ts");
  const { items } = await readRegister(ctx.root, ctx.config.register);
  const same = o.flags.has("new") ? undefined : await saidBefore(what, items.filter((i) => i.state !== "closed"));
  if (same) {
    const says = same.what.length > 150 ? `${same.what.slice(0, 149)}…` : same.what;
    return { exit: 1, data: { schema: 1, filed: false, like: same.id }, page: `· not filed: ${same.id} is open and says nearly the same\n  ${says}\n  hs ${subject} --new "…" files it all the same` };
  }
  const { laneLease, unplaced } = await import("../core/_register.ts");
  const { commitChange, seeRegister } = await import("../../register-write.ts");
  const { shell } = await import("../../shell.ts");
  const capability = one(o, "capability");
  const nowhere = await unplaced(ctx, capability, items);
  if (nowhere) return console.error(`hs ${subject}: not filed: ${nowhere}`), 2;
  const pri = one(o, "pri") ?? "P2";
  const item = {
    id: "", what, pri, capability,
    // A register that calls a wish a requirement, as ours does, goes on doing so.
    kind: kind === "feature" && !items.some((i) => i.kind === "feature") && items.some((i) => i.kind === "requirement") ? "requirement" : kind,
    guessed: ["kind", ...(one(o, "pri") ? [] : ["pri"])],
    lease: await laneLease(ctx.root, ctx.config.register, items),
  } as Added;
  const { ids, files } = await commitChange(ctx.root, ctx.config, { op: "add", item }, undefined, await seeRegister(ctx.root, ctx.config), (command, env, timeout) => shell(command, ctx.root, env, undefined, undefined, timeout));
  const id = ids[0]!;
  const once = saysThis(what, items.filter((i) => i.state === "closed"));
  // Read back, not taken for granted: a table without the column holds neither.
  const now = (await readRegister(ctx.root, ctx.config.register)).items.find((i) => i.id === id);
  const lost = now ? [...(now.kind === item.kind ? [] : ["kind"]), ...(now.pri === pri ? [] : ["priority"])] : [];
  const maybe = capability ? [] : await likely(what, items);
  // A checklist line holds a box and no reason, so there a way back that hs set refuses is not offered.
  const box = files[0] && (await Bun.file(`${ctx.root}/${files[0].path}`).text()).split("\n").some((l) => /^\s*[-*] \[ \] /.test(l) && l.includes(` ${id} `));
  const page = [
    `✓ ${id} filed: ${lost.length ? "" : `${pri} `}${item.kind}${files[0] ? ` in ${files[0].path}` : ""}`,
    ...(lost.length ? [`  the list has no place for a ${lost.join(" or a ")}, so ${lost.length > 1 ? "neither is" : "it is not"} kept there${lost.includes("kind") ? `: hs ${subject === "feature" ? "features" : "defects"} cannot tell this item from the rest` : ""}`] : []),
    ...(once ? [`  ${once.id} said this before and is closed${once.said ? ` (${once.said})` : ""}: hs show ${once.id}`] : []),
    ...(maybe.length ? ["  which part is it about? likeliest first:", ...maybe.map((c) => `    hs set ${id} --capability ${c} --apply`)] : []),
    box ? `  take it back: delete its line in ${files[0]!.path}` : `  take it back: hs set ${id} --state wontfix --reason "…" --apply`,
  ].join("\n");
  return { data: { schema: 1, filed: true, id, kind: item.kind, pri, capability: capability ?? null, likely: maybe, ...(once ? { closed: once.id } : {}) }, page };
}
