# Getting started: hs in a repository you already have

You have code, tests, and a list of things to do. In ten minutes hs reads the list, holds one test to its promise, and puts a change on your main branch only once its checks pass. Nothing you
have is moved. (New to the idea? [The tutorial](tutorial.md) begins in an empty folder.)

This page is run as a test, on the small repository below. Use your own, or make this one to follow along word for word.

<details><summary>The repository we begin with</summary>

`package.json`:

```json package.json
{ "name": "paint", "scripts": { "test": "bun test" } }
```

`src/litres.ts`:

```ts src/litres.ts
export const litres = (m2: number, coats = 1) => Math.ceil((m2 * coats) / 10);
```

`test/litres.test.ts`:

```ts test/litres.test.ts
import { expect, test } from "bun:test";
import { litres } from "../src/litres";

test("two coats take twice the paint", () => {
  expect(litres(20, 2)).toBe(4);
});
```

`TODO.md`:

```md TODO.md
# To do

- [ ] T-1 Windows are painted over: take them off the wall
- [x] T-2 Two coats
- [ ] T-3 Say the price
```

```sh
git init -q -b main && git add -A && git commit -qm "Paint for a wall"
```

</details>

## 1. Look before you keep anything

`hs init` reads the repository and says what it would set up. It writes nothing.

```console
$ hs init
hs init sets up paint:

  your list   TODO.md
  promises    docs/atlas.md, a new page: what the product does, and the test that proves each promise
  tests       your own test command, run by hs test and before a change lands
  every push  .github/workflows/haystack.yml, which runs hs verify on each pull request and push to main
  settings    .haystack, shown below; every line of it is yours to change

nothing is written yet: hs init --apply writes it
…
```

Your list can be a table, a checklist, or a heading for each issue. What it needs is an id for each item, such as `T-1`, so that a commit, a test and a person can all mean the same one. A
list without ids is named there as `not read`.

```console
$ hs init --apply
wrote .haystack
wrote docs/atlas.md: where a promise is tied to the test that proves it
…
$ hs register --state open
T-1 … Windows are painted over: take them off the wall
T-3 … Say the price
2 items
```

## 2. Hold one test to its promise

You have a test that matters. Say in `docs/atlas.md` what it promises, and to which item it belongs:

```md docs/atlas.md +
- `amount` How much paint a wall takes
  - pin: two coats take twice the paint → test/litres.test.ts › two coats take twice the paint (T-2)
```

```console
$ hs check
✓ CHECK  paint
  verify   ✓ holds: register · pins
  promises ✓ 1 of 1 proved · in 1 capability
…
```

From now on `hs verify`, which takes a moment and runs no test, fails if that test is renamed, skipped or deleted. It reads the tests of JavaScript, TypeScript, Python, Go and RSpec by name; for another language, Rust among them, a promise is a command that runs its test (`hs pins add NAME --command C`). Keep what you have:

```sh
git add -A && git commit -qm "hs, and the first promise"
```

## 3. Make a change beside your work

A **lane** is one change, in a folder and a branch of its own. You, a colleague and an agent can each have one.

```console
$ hs lane add windows
windows: …
…
```

Work there as you always do. Here is the change, its test, and a commit that begins with the item's id:

`../paint.lanes/windows/src/litres.ts`:

```ts ../paint.lanes/windows/src/litres.ts
export const litres = (m2: number, coats = 1, windows = 0) => Math.ceil(((m2 - windows) * coats) / 10);
```

At the end of `../paint.lanes/windows/test/litres.test.ts`:

```ts ../paint.lanes/windows/test/litres.test.ts +
test("windows are not painted", () => {
  expect(litres(20, 1, 10)).toBe(1);
});
```

```sh
cd ../paint.lanes/windows && git add -A && git commit -qm "T-1: windows are not painted" -m "Shown-by: test/litres.test.ts › windows are not painted" -m "Left: none"
```

## 4. Land it

`hs land` puts the lane on top of your main branch in a folder aside, runs your checks and tests there, and moves main only if they pass.

```console
$ hs land windows
✓ landed on main: … (rebase-ff)
  stacked   windows (lane/windows, 1 commit)
  closed: T-1
  receipt → …
```

The commit said `T-1:`, so its item is closed, and `Shown-by:` said which test shows it. The box in `TODO.md` is ticked. Had a test failed, main would be where it was, and `hs land` would have
said which.

```console
$ hs register --state open
T-3 … Say the price
1 item
$ hs lane remove windows --apply
removed lane windows
```

## 5. Tomorrow

```console
$ hs
STATS  paint · main @ …
  work     1 open
  gates    ? verify … ago (stale)
  next     T-3 Say the price
  hs help · what you can ask and do, on one screen
```

- **On every push**: commit `.github/workflows/haystack.yml`, and `hs verify` runs on each pull request and each push to main.
- **Your agent**: `hs mcp setup` prints what connects it, so that it reads the same list; `--compact` after any report is the short form for it.
- **Something is wrong, or wanted**: `hs bug '…'` and `hs feature '…'` add to your list.
- **It is not for you**: delete `.haystack` and `docs/atlas.md`. Your list was never moved.

All of it is on one screen under `hs help`. [Adopting hs](adopt.md) has the longer answers: several lists, your own words for a state, a landing script you already have.
