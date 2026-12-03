import type { Basket } from "../core/basket.ts";
import { PRICES, total } from "../core/price.ts";

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** A receipt, one line per fruit and a total. */
export function receipt(b: Basket): string {
  const lines = b.entries().map(([fruit, n]) => `${fruit.padEnd(8)} ${String(n).padStart(3)} × ${money(PRICES[fruit])}`);
  return [...lines, `${"total".padEnd(8)} ${money(total(b)).padStart(12)}`].join("\n");
}
