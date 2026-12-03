// pals menagerie: the household, pretty. Each pal's face and name in its colour, its colour's hex, its
// character, whether it follows the project, where it thinks, and a hello in its own voice. Hellos are cached
// in the postbox and written again only when the pal's character changes (or with --fresh). Then the animals
// who could move in, each with its character.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHARACTERS } from "./characters.ts";
import type { Pal, Pals } from "./pals.ts";
import { displayName, ink, palColor, toHex, type Ink } from "./tui.ts";
import { ANIMALS } from "../../../packages/postbox/src/names.ts";
import { face } from "./look.ts";

interface Cache { [pal: string]: { brief: string; hello: string; at: string } }
const tag = (p: Pal) => createHash("sha256").update(`${p.emoji}|${p.brief}`).digest("hex").slice(0, 12);

export interface Member { pal: Pal; color: string; hello: string | null; follows: boolean; mind: string }

/** Everyone, with a hello each (cached by character; written now if missing or stale). */
export async function menagerie(pals: Pals, opts: { fresh?: boolean; you?: string } = {}): Promise<Member[]> {
  const file = join(pals.box.home, "menagerie.json");
  const cache: Cache = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const all = pals.list();
  // Missing hellos are written together: each pal thinks at its own pace.
  await Promise.all(
    all.map(async (p) => {
      const c = cache[p.name];
      if (!opts.fresh && c && c.brief === tag(p)) return;
      try {
        const hello = await pals.introduce(p.name, opts.you);
        if (hello) cache[p.name] = { brief: tag(p), hello, at: new Date().toISOString() };
      } catch {
        // A mind that is not answering just has no hello yet; the menagerie still shows the pal.
      }
    }),
  );
  writeFileSync(file, `${JSON.stringify(cache, null, 2)}\n`);
  return all.map((pal) => ({ pal, color: toHex(palColor(pal)), hello: cache[pal.name]?.hello ?? null, follows: pal.reads.length > 0, mind: pals.mind(pal.name).label }));
}

/** Who could move in: animals with a character that nobody here is yet. */
export function vacancies(pals: Pals): { animal: string; emoji: string; role: string; color: string }[] {
  const here = new Set(pals.list().map((p) => p.name.split("-").at(-1)));
  return Object.entries(CHARACTERS)
    .filter(([a]) => !here.has(a))
    .map(([animal, c]) => ({ animal, emoji: ANIMALS.find(([n]) => n === animal)?.[1] ?? "🙂", role: c.role, color: c.color }));
}

const wrap = (text: string, width: number) => {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    if ((line + " " + w).trim().length > width) (out.push(line.trim()), (line = w));
    else line += ` ${w}`;
  }
  if (line.trim()) out.push(line.trim());
  return out;
};

export function renderMenagerie(members: Member[], open: ReturnType<typeof vacancies>, i: Ink = ink()): string {
  const lines: string[] = ["", `  ${i.bold("the menagerie")}  ${i.dim(`· ${members.length} pal${members.length === 1 ? "" : "s"} live here`)}`, ""];
  for (const m of members) {
    const c = palColor(m.pal);
    lines.push(`  ${i.fg(c, "██")} ${face(m.pal)}  ${i.fg(c, i.bold(displayName(m.pal)))}  ${i.dim(`${m.color} · ${m.pal.name}`)}`);
    // The character, without the sample lines that show its voice to the model.
    for (const l of wrap(m.pal.brief.split(/\s*The voice, on other subjects:/)[0]!, 72)) lines.push(`      ${l}`);
    lines.push(`      ${i.dim(`${m.follows ? "follows the project" : "company: doesn't follow the project"} · thinks ${m.mind}${m.pal.cron ? ` · wakes ${m.pal.cron}` : ""}`)}`);
    lines.push(m.hello ? `      ${i.fg(c, "“")}${m.hello}${i.fg(c, "”")}` : `      ${i.dim("(no hello yet: is its mind answering? pals doctor)")}`);
    lines.push("");
  }
  if (open.length) {
    lines.push(`  ${i.dim("could move in")}`);
    for (const v of open) lines.push(`  ${i.fg(palColor({ name: v.animal, color: v.color }), "▪")} ${face(v)} ${v.animal.padEnd(7)} ${i.dim(v.role)}   ${i.dim(`pals new --animal ${v.animal}`)}`);
    lines.push("");
  }
  return lines.join("\n");
}

/** A name a pal chose: one word, a name and not its animal; anything else is no choice. */
export function chosenName(said: string | null, animal: string): string | null {
  const w = (said ?? "").replace(/[*_"'“”‘’.!?,:;()]/g, " ").trim().split(/\s+/).find((x) => /^[A-Z][a-z]{1,13}$/.test(x)) ?? null;
  return w && !w.toLowerCase().includes(animal) && !/^(I|My|Name|Call|Hello|Hi|Sure|Okay)$/.test(w) ? w : null;
}

/**
 * Each pal without a display name picks one for itself (NS-111: adoption is meeting someone). Proposals only: the
 * person keeps them with --apply. A pal whose answer is not a name is asked nothing more and keeps its id.
 */
export async function nameThemselves(pals: Pals, opts: { all?: boolean } = {}): Promise<{ pal: Pal; name: string | null }[]> {
  const taken = new Set(pals.list().map((p) => p.display).filter(Boolean));
  const who = pals.list().filter((p) => opts.all || !p.display);
  const out = await Promise.all(
    who.map(async (pal) => {
      const animal = pal.name.split("-").at(-1)!;
      const said = await pals.ask(pal.name, `You're new in the household and get to pick your own first name. One word, a real name that suits you, not the word ${animal}. Reply with only the name.`).catch(() => null);
      return { pal, name: chosenName(said, animal) };
    }),
  );
  for (const o of out) if (o.name && taken.has(o.name)) o.name = null;
  return out;
}
