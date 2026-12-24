import { expect, test } from "bun:test";
import { Marks } from "./marks.ts";

test("marks hold what a set of numbers does, through writing and reading, and both ways of comparing two (NS-786)", () => {
  let seed = 11;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (const size of [0, 1, 31, 32, 33, 64, 1000]) {
    const some = () => new Set(Array.from({ length: size ? rnd(size) + 1 : 0 }, () => rnd(size)));
    const sorted = (s: Iterable<number>) => [...s].sort((a, b) => a - b);
    for (let i = 0; i < 20; i++) {
      const [a, b] = [some(), some()];
      if (size > 31 && i === 0) a.add(31), a.add(size - 1); // the sign bit of a word, and the last place
      const [x, y] = [Marks.of([...a], size), Marks.of([...b], size)];
      expect(x.places()).toEqual(sorted(a));
      expect(Marks.read(x.toString(), size).places()).toEqual(sorted(a));
      expect(x.and(y).places()).toEqual(sorted(a).filter((p) => b.has(p)));
      expect(x.less(y).places()).toEqual(sorted(a).filter((p) => !b.has(p)));
      expect(Array.from({ length: size }, (_, p) => x.has(p))).toEqual(Array.from({ length: size }, (_, p) => a.has(p)));
      expect(Marks.none(size).join(x).join(y).places()).toEqual(sorted(new Set([...a, ...b])));
    }
  }
  expect(() => Marks.read(Marks.none(64).toString(), 65)).toThrow("8 bytes of marks for 65 places"); // of another list
});
