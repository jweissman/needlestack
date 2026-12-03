// A basket of fruit: what is in it and how many.
export type Fruit = "apple" | "pear" | "plum" | "quince";

export class Basket {
  private counts = new Map<Fruit, number>();

  add(fruit: Fruit, n = 1): this {
    if (n <= 0) throw new Error("add at least one");
    this.counts.set(fruit, (this.counts.get(fruit) ?? 0) + n);
    return this;
  }

  count(fruit?: Fruit): number {
    if (fruit) return this.counts.get(fruit) ?? 0;
    return [...this.counts.values()].reduce((a, b) => a + b, 0);
  }

  entries(): [Fruit, number][] {
    return [...this.counts.entries()].sort(([a], [b]) => a.localeCompare(b));
  }
}
