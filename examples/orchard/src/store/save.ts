import { Basket, type Fruit } from "../core/basket.ts";

/** A basket as a line of text, and back: "apple:3,pear:1". */
export const save = (b: Basket) => b.entries().map(([f, n]) => `${f}:${n}`).join(",");

export function load(text: string): Basket {
  const b = new Basket();
  for (const part of text.split(",").filter(Boolean)) {
    const [fruit, n] = part.split(":");
    b.add(fruit as Fruit, Number(n));
  }
  return b;
}
