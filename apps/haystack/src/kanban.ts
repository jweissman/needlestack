// hs kanban: the register as a board. Columns by state (the default), or by owner, initiative, stream or kind,
// with each card's state as an icon. Read-only, like everything that only shows.

import { effectiveOf } from "./effective.ts";
import type { Item } from "./register.ts";

export type By = "state" | "owner" | "initiative" | "stream" | "kind";

const STATE_ICON: Record<string, string> = { open: "○", active: "◐", held: "⏸", closed: "●" };
const STATE_ORDER = ["open", "active", "held", "closed"];
const PRI_ICON: Record<string, string> = { P0: "‼", P1: "!", P2: "·", P3: " " };

export interface Column {
  title: string;
  cards: Item[];
  /** All the cards in it, even those not shown (closed shows only the last few). */
  total: number;
}

/** Columns of cards. `streamOf` names an item's stream when grouping by stream. */
export function board(items: Item[], o: { by?: By; streamOf?: (i: Item) => string; closed?: number; sprint?: Set<string> } = {}): Column[] {
  const by = o.by ?? "state";
  const eff = effectiveOf(items);
  const work = items.filter((i) => i.kind !== "initiative" && (!o.sprint || o.sprint.has(i.id)));
  const key = (i: Item) =>
    by === "state" ? eff.get(i.id)!.state : by === "owner" ? (i.owner ?? "nobody") : by === "initiative" ? (i.initiative ?? "no initiative") : by === "stream" ? (o.streamOf?.(i) ?? "unsorted") : i.kind;
  const cols = new Map<string, Item[]>();
  if (by === "state") for (const s of STATE_ORDER) cols.set(s, []);
  for (const i of work) cols.set(key(i), [...(cols.get(key(i)) ?? []), i]);
  const pri = (i: Item) => Number(/\d/.exec(i.pri ?? "")?.[0] ?? 9);
  return [...cols.entries()]
    .map(([title, cards]) => ({
      title,
      total: cards.length,
      // Urgent first; closed cards newest-last, and only the last few (a board is for what is moving).
      cards: title === "closed" ? cards.slice(-(o.closed ?? 5)) : [...cards].sort((a, b) => pri(a) - pri(b) || a.id.localeCompare(b.id, undefined, { numeric: true })),
    }))
    .filter((c) => c.cards.length || by === "state");
}

export function renderBoard(cols: Column[], o: { width?: number; by?: By; color?: boolean; limit?: number } = {}): string {
  const width = o.width ?? 100;
  const c = o.color ?? false;
  const paint = (code: string, s: string) => (c ? `\x1b[${code}m${s}\x1b[0m` : s);
  const STATE_COLOR: Record<string, string> = { open: "38;5;111", active: "38;5;214", held: "38;5;245", closed: "38;5;114" };
  const PRI_COLOR: Record<string, string> = { P0: "1;38;5;196", P1: "38;5;208", P2: "38;5;250", P3: "38;5;242" };
  const n = Math.max(1, Math.min(cols.length, Math.floor(width / 28)));
  const colW = Math.floor(width / n) - 2;
  const cut = (s: string, w: number) => ([...s].length > w ? `${[...s].slice(0, w - 1).join("")}…` : s.padEnd(w));
  const card = (i: Item) => {
    const icon = paint(STATE_COLOR[i.state] ?? "0", STATE_ICON[i.state] ?? "?");
    const p = paint(PRI_COLOR[i.pri?.toUpperCase()] ?? "0", PRI_ICON[i.pri?.toUpperCase()] ?? " ");
    return `${icon}${p} ${paint("1", i.id)} ${cut(i.what, Math.max(4, colW - i.id.length - 4))}`;
  };
  const out: string[] = [];
  // Rows of columns: as many side by side as fit.
  for (let k = 0; k < cols.length; k += n) {
    const row = cols.slice(k, k + n);
    const limit = o.limit ?? 12;
    out.push(row.map((col) => paint(STATE_COLOR[col.title] ?? "1", cut(`${STATE_ICON[col.title] ?? "▸"} ${col.title.toUpperCase()} ${col.total}`, colW))).join("  "));
    out.push(row.map(() => "─".repeat(colW)).join("  "));
    const depth = Math.min(limit, Math.max(...row.map((col) => col.cards.length)));
    for (let r = 0; r < depth; r++)
      out.push(
        row
          .map((col) => {
            const i = col.cards[r];
            if (!i) return " ".repeat(colW);
            const text = card(i);
            const visible = text.replace(/\x1b\[[0-9;]*m/g, "");
            return text + " ".repeat(Math.max(0, colW - [...visible].length));
          })
          .join("  ")
          .trimEnd(),
      );
    const more = row.map((col) => (col.total > Math.min(limit, col.cards.length) ? cut(`  … ${col.total - Math.min(limit, col.cards.length)} more`, colW) : " ".repeat(colW))).join("  ").trimEnd();
    if (more.trim()) out.push(paint("2", more));
    out.push("");
  }
  out.push(paint("2", `○ open  ◐ active  ⏸ held  ● closed  ·  ‼ P0  ! P1  · P2${o.by && o.by !== "state" ? `  ·  columns by ${o.by}` : ""}`));
  return out.join("\n");
}
