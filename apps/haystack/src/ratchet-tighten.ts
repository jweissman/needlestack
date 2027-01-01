// Writes the baselines that improved (hs ratchets --update), and the censuses that only grow. Never loosens one.

import { existsSync } from "node:fs";
import { entering } from "./observation.ts";
import { isExistence } from "./ratchet-verdict.ts";
import { measureRatchets, providedRatchets } from "./ratchets.ts";
import type { RunContext } from "./run-context.ts";
import { factsOf, lintFacts } from "./run-facts.ts";
import { shell } from "./shell.ts";

/** Writes improved or missing baselines. Never loosens one. */
export async function tightenRatchets(ctx: RunContext, only?: string, adopt = false): Promise<string[]> {
  ctx = entering(ctx);
  const changed: string[] = [];
  // NS-701: measured before anything is written. A census or a baseline is among the files a suite reads, so writing one first threw away the pass
  // the landing had just earned on this very tree, and ran the whole suite again for a number already known.
  const measured = await measureRatchets(ctx, only);
  // A provider's census only grows here (NS-316): new IDs are added; one that disappeared stays, and keeps failing,
  // until a person removes it from the file.
  if (!only && ctx.config.provider) {
    const { grownCensus } = await import("./providers.ts");
    for (const r of (await factsOf(ctx)).providers) {
      const path = ctx.config.provider[r.provider]?.census;
      const grown = path && !r.faults.some((f) => f.includes(" exited ") || f.includes("timed out")) ? grownCensus(ctx.root, path, r) : undefined;
      if (!grown) continue;
      await Bun.write(`${ctx.root}/${path}`, `${JSON.stringify(grown.census, null, 2)}\n`);
      changed.push(`census ${r.provider}: +${grown.added} (${path})`);
    }
  }
  // The census of Markdown identities (NS-391) grows the same way: new IDs are added, a vanished one stays and keeps failing.
  const identityCensus = ctx.config.register?.census;
  if (!only && identityCensus) {
    const { identities } = await lintFacts(ctx);
    const { grownIdentities } = await import("./identities.ts");
    const grown = identities ? grownIdentities(ctx.root, identityCensus, identities) : undefined;
    if (grown) {
      await Bun.write(`${ctx.root}/${identityCensus}`, `${JSON.stringify(grown.census, null, 2)}\n`);
      changed.push(`census identities: +${grown.added} (${identityCensus})`);
    }
  }
  if (!only) changed.push(...(await tightenProvided(ctx)));
  const unread = new Map<string, string[]>();
  for (const r of measured) {
    const ratchet = ctx.config.ratchet?.[r.name];
    if (r.stale && ratchet?.from) {
      unread.set(ratchet.from, [...(unread.get(ratchet.from) ?? []), r.name]);
      continue;
    }
    if (ratchet?.baseline && r.reading === undefined && r.status === "error" && !existsSync(`${ctx.root}/${ratchet.baseline}`)) changed.push(`${r.name}: no first baseline written: ${r.detail}`);
    if (!ratchet?.baseline || r.reading === undefined) continue;
    if (r.lost) {
      if (!adopt) {
        changed.push(`${r.name}: lost, not new: restore it (git checkout ${r.lost} -- ${ratchet.baseline}), or adopt a new baseline explicitly with hs ratchets ${r.name} --adopt`);
        continue;
      }
      await Bun.write(`${ctx.root}/${ratchet.baseline}`, `${JSON.stringify({ value: r.reading }, null, 2)}\n`);
      changed.push(`${r.name}: replaced a lost baseline (${ratchet.baseline}, committed at ${r.lost}) → ${r.reading}`);
      continue;
    }
    if (r.status === "improved" || r.status === "unbaselined" || r.absent) {
      await Bun.write(`${ctx.root}/${ratchet.baseline}`, `${JSON.stringify({ value: r.reading }, null, 2)}\n`);
      const zero = isExistence(r.compare, r.reading) ? " (now an existence test)" : "";
      changed.push(`${r.name}: ${r.baseline ?? "none"} → ${r.reading}${zero}`);
    }
  }
  for (const [from, names] of unread) changed.push(`not read: ${names.join(", ")}: ${from} has not passed on these files (hs ratchets --update --run runs it)`);
  return changed;
}

/**
 * Tightens the numeric ratchets providers supply (NS-333). A provider that declares `tighten` is asked, by that one
 * named command, to write the better values; hs checks the files stay inside the repository, runs the provider again,
 * and puts every file back unless each asked value now reads as held and no other held value got looser. Without
 * `tighten`, it says which file and line to change. A value that did not improve is never offered: nothing loosens.
 */
async function tightenProvided(ctx: RunContext): Promise<string[]> {
  const out: string[] = [];
  const { readManifest } = await import("./providers.ts");
  const better = (await providedRatchets(ctx)).filter((r) => r.status === "improved" && r.provider);
  for (const [provider, p] of Object.entries(ctx.config.provider ?? {})) {
    const mine = better.filter((r) => r.provider === provider);
    if (!mine.length) continue;
    const ask = mine.map((r) => ({ name: r.name.slice(provider.length + 1), to: r.reading!, held: r.baseline!, direction: r.compare === "nonincreasing" ? "lower" : "higher", file: r.file, line: r.line }));
    const manual = (why: string) => mine.map((r) => `${r.name}: ${r.baseline} → ${r.reading}: change ${r.file}:${r.line} by hand (${why})`);
    if (!p.tighten) {
      out.push(...manual(`provider ${provider} declares no tighten command`));
      continue;
    }
    const r = await shell(p.tighten, ctx.root, { HAYSTACK_REQUEST: JSON.stringify({ schema: 1, op: "tighten", ratchets: ask }) }, undefined, undefined, p.timeout);
    let answer: { schema?: unknown; files?: unknown; error?: unknown } = {};
    try {
      answer = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
    } catch {}
    const refuse = (why: string) => out.push(...mine.map((x) => `${x.name}: not tightened: ${why}; change ${x.file}:${x.line} by hand`));
    if (r.timedOut || r.exitCode !== 0) {
      refuse(`provider ${provider}'s tighten ${r.timedOut ?? `exited ${r.exitCode}`}`);
      continue;
    }
    if (answer.schema !== 1 || !Array.isArray(answer.files) || !answer.files.length) {
      refuse(typeof answer.error === "string" ? `provider ${provider} refused: ${answer.error}` : `provider ${provider}'s tighten gave no schema-1 files`);
      continue;
    }
    const { isAbsolute, normalize } = await import("node:path");
    const files = (answer.files as { path?: unknown; next?: unknown }[]).map((f) => ({ path: normalize(String(f.path ?? "")), next: f.next }));
    const bad = files.find((f) => !f.path || f.path === "." || isAbsolute(f.path) || f.path.startsWith("..") || /^(\.git|\.haystack)(\/|$)/.test(f.path) || typeof f.next !== "string");
    if (bad) {
      refuse(`provider ${provider} may not write ${bad.path || "a file with no path"}`);
      continue;
    }
    const was = await Promise.all(files.map(async (f) => ({ path: f.path, text: await Bun.file(`${ctx.root}/${f.path}`).text().catch(() => undefined) })));
    for (const f of files) await Bun.write(`${ctx.root}/${f.path}`, f.next as string);
    // Read it back: the provider, run again, must hold each asked value, and no held value may be looser than it was.
    const undo = async () => {
      for (const w of was) {
        if (w.text === undefined) await Bun.file(`${ctx.root}/${w.path}`).delete().catch(() => {});
        else await Bun.write(`${ctx.root}/${w.path}`, w.text);
      }
    };
    const again = await shell(p.command ?? "", ctx.root, {}, undefined, undefined, p.timeout);
    const read = again.exitCode === 0 && !again.timedOut ? readManifest(provider, again.stdout, ctx.revision) : undefined;
    const now = new Map((read?.ratchets ?? []).map((x) => [x.name, x]));
    const wasHeld = new Map(((await providedRatchets(ctx)).filter((x) => x.provider === provider)).map((x) => [x.name.slice(provider.length + 1), x]));
    const problem = !read || read.faults.length
      ? "the provider no longer reads cleanly after the change"
      : ask.map((a) => (now.get(a.name)?.held === a.to ? "" : `${a.name} reads ${now.get(a.name)?.held ?? "nothing"}, not ${a.to}`)).find(Boolean) ??
        [...wasHeld].map(([n, w]) => {
          const h = now.get(n)?.held;
          return h === undefined ? `${n} went missing` : (w.compare === "nonincreasing" ? h > w.baseline! : h < w.baseline!) ? `${n} got looser (${w.baseline} → ${h})` : "";
        }).find(Boolean);
    if (problem) {
      await undo();
      refuse(`${problem}; the files were put back`);
      continue;
    }
    out.push(...mine.map((x) => `${x.name}: ${x.baseline} → ${x.reading} (${x.file}:${x.line}, by provider ${provider})`));
  }
  return out;
}
