import type { Basket, Fruit } from "./basket.ts";

// Prices in cents. TODO: seasonal prices
export const PRICES: Record<Fruit, number> = { apple: 40, pear: 55, plum: 30, quince: 90 };

/** The basket's total in cents; a dozen of one fruit is a tenth off that fruit. */
export function total(b: Basket): number {
  return b.entries().reduce((sum, [fruit, n]) => sum + Math.round(PRICES[fruit] * n * (n >= 12 ? 0.9 : 1)), 0);
}
