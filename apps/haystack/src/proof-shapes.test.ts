// NS-980: A module's shape read back from the store is the shape its text has, and a store that cannot be read or written changes no answer.

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Shapes } from "./proof-shapes.ts";
import { changeOf, shapeOf, type Shape } from "./spec-shape.ts";

const plain = ({ uses, ...s }: Shape) => JSON.stringify({ ...s, imports: [...s.imports], members: [...s.members], uses: [...uses()] });
const within = (go: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "hs-shapes-"));
  try {
    go(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("a shape that was kept is the shape its text has, its names worked out before or after", () => within((dir) => {
  const files = ["spec-shape.ts", "data-flow.ts", "proofs.ts", "register.ts", "state.ts", "asking.ts"].map((f) => [f, readFileSync(join(import.meta.dir, f), "utf8")] as const);
  const asked = (names: (i: number) => boolean) => {
    const s = new Shapes(dir);
    const got = files.map(([f, t], i) => (names(i) ? plain(s.of(t, f)) : (s.of(t, f), undefined)));
    s.close();
    return got;
  };
  const want = files.map(([f, t]) => plain(shapeOf(t, f)));
  asked((i) => i % 2 === 0); // half are kept without their names
  expect(asked(() => true)).toEqual(want);
  expect(asked(() => true)).toEqual(want);
}));

test("texts are told apart by what they say and by how they are read, and compared as before", () => within((dir) => {
  const [was, now] = ["export function a() { return 1; }\nexport class C { static s = 1 }\n", "export function a() { return 2; }\nexport class C { static s = 2 }\n"];
  for (let i = 0; i < 2; i++) {
    const s = new Shapes(dir);
    expect(changeOf(s.of(was, "m.ts"), s.of(now, "m.ts"))).toEqual(changeOf(shapeOf(was, "m.ts"), shapeOf(now, "m.ts")));
    expect(s.of("const f = <T,>(x: T) => x;", "m.ts").js).toBe(shapeOf("const f = <T,>(x: T) => x;", "m.ts").js);
    expect(() => s.of("const x = <b>1</b>;", "m.ts")).toThrow();
    expect(s.of("const x = <b>1</b>;", "m.tsx").js).toBe(shapeOf("const x = <b>1</b>;", "m.tsx").js);
    s.close();
  }
}));

test("a store that is damaged, or has nowhere to be, changes no answer", () => within((dir) => {
  const text = "export const n = 1;\nexport const f = () => n;\n";
  writeFileSync(join(dir, "proof-shapes.db"), "not a database, and long enough that nobody could take it for an empty one");
  for (const at of [dir, undefined, join(dir, "proof-shapes.db", "below")]) {
    const s = new Shapes(at);
    expect(plain(s.of(text, "m.ts"))).toBe(plain(shapeOf(text, "m.ts")));
    s.close();
  }
  expect(existsSync(join(dir, "proof-shapes.db"))).toBe(true);
}));
