# Tutorial: a promise that is kept

In about ten minutes you will write down something that is wrong, mend it, and tie the mend to a test, so that nobody can undo it without being told. You need Git, [Bun](https://bun.sh) and [`hs`](../README.md#install).

Every command below is run, in this order, each time `hs` itself is tested, and what it prints is what you will see. Where you see `…`, yours differs: a date, a time, a commit.

## 1. A small shop

Make a folder called `shop`, and in it these three files.

`package.json`:

```json package.json
{ "name": "shop", "type": "module", "scripts": { "test": "bun test" } }
```

`src/basket.ts`:

```ts src/basket.ts
const PRICES: Record<string, number> = { apple: 30, pear: 25 };

/** What a basket costs, in pence. */
export function total(basket: Record<string, number>): number {
  return Object.entries(basket).reduce((sum, [fruit, count]) => sum + PRICES[fruit]! * count, 0);
}
```

`test/basket.test.ts`:

```ts test/basket.test.ts
import { expect, test } from "bun:test";
import { total } from "../src/basket.ts";

test("two apples and a pear", () => {
  expect(total({ apple: 2, pear: 1 })).toBe(85);
});
```

```console
$ git init -q -b main
$ git add -A
$ git commit -q -m "A fruit shop"
```

## 2. Set `hs` up

`hs init` alone shows what it would do. With `--apply` it does it:

```console
$ hs init --apply
wrote .haystack
wrote docs/atlas.md: where a promise is tied to the test that proves it
…
```

`.haystack` holds the settings. `docs/atlas.md` is a page for what the shop does, nearly empty as yet. Both are plain files in your repository. There is no account and no server.

## 3. Write down what is wrong

This shop will sell you half an apple. Say so:

```console
$ hs bug 'The till sells half an apple'
✓ ITEM-1 filed: P2 defect in docs/register.md
…
$ hs defects list
ITEM-1 P2  open   - The till sells half an apple
```

`ITEM-1` is its name from now on. It is one row of a table in `docs/register.md`, which you can open, edit and commit like any other file.

## 4. Mend it, with a test

Refuse what is not a whole number, in `src/basket.ts`:

```ts src/basket.ts
const PRICES: Record<string, number> = { apple: 30, pear: 25 };

/** What a basket costs, in pence. */
export function total(basket: Record<string, number>): number {
  for (const count of Object.values(basket)) if (!Number.isInteger(count)) throw new Error("only whole fruit is sold");
  return Object.entries(basket).reduce((sum, [fruit, count]) => sum + PRICES[fruit]! * count, 0);
}
```

And add a test to the end of `test/basket.test.ts`:

```ts test/basket.test.ts +
test("half a fruit is refused", () => {
  expect(() => total({ apple: 0.5 })).toThrow("only whole fruit is sold");
});
```

## 5. Make the promise

A test says what the code does today. It does not say that anybody *needs* that, so the next person to tidy up may drop it. Add to the end of `docs/atlas.md` what the shop promises, and which test proves it:

```markdown docs/atlas.md +
- `basket` The basket
  - pin: only whole fruit is sold → test/basket.test.ts › half a fruit is refused (ITEM-1)
```

The second line is called a *pin*: a promise, an arrow, and the test, by its file and its name. `(ITEM-1)` says what it was made for.

Ask whether every promise is true. This runs the tests that prove them:

```console
$ hs check
✓ CHECK  shop
  verify   ✓ holds: register · pins
  promises ✓ 1 of 1 proved · in 1 capability
…
```

So the defect is mended, and can be closed with the reason:

```console
$ hs set ITEM-1 --state closed --reason 'whole fruit only, and a test says so' --apply
set ITEM-1 state open → closed: whole fruit only, and a test says so
$ git add -A
$ git commit -q -m "Whole fruit only"
```

## 6. Break it

Months later somebody tidies the tests and gives this one a better name. In `test/basket.test.ts`, change `half a fruit is refused` to `whole fruit only`:

```sh
sed -i.bak 's/half a fruit is refused/whole fruit only/' test/basket.test.ts && rm test/basket.test.ts.bak
```

Every test still passes. The promise has lost its proof all the same:

```console
$ hs verify
✗ verify: 1 thing no longer holds

  ✗ only whole fruit is sold  (pin basket/only-whole-fruit-is-sold)
      its test is gone: test/basket.test.ts › half a fruit is refused
…
```

`hs verify` runs no tests, so it is quick enough for every push. It fails here, and says which promise and which test. Whoever renamed the test now has to choose: name the new test in the pin, or say openly that the promise is dropped. Name the new one:

```sh
sed -i.bak 's/half a fruit is refused/whole fruit only/' docs/atlas.md && rm docs/atlas.md.bak
```

```console
$ hs verify
✓ verify passed …
```

## What you have now

- **A list** of what is wrong and wanted: `hs bug`, `hs feature`, `hs defects list`.
- **Promises**, each with the test that proves it: `hs check` runs those tests, `hs verify` sees that they are still there.
- **An answer before you touch a file.** Try it on the one you just changed:

```console
$ hs context src/basket.ts
CONTEXT  src/basket.ts
  file         src/basket.ts  code · 7 lines
  imported by  test/basket.test.ts
  spec         test/basket.test.ts  reads it; proves: only whole fruit is sold
…
```

To do the same in a repository you already have, read [Adopting hs](adopt.md). `hs help` is one screen of everything else you may want to ask.
