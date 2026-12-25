# hsr: the native hs

hsr is hs in Rust. It answers the kernel contract ([docs/haystack/kernel.md](../../docs/haystack/kernel.md)) and,
installed as `hs`, it is the **native front door**:

- **Answered natively:** the commands whose output is proven byte for byte equal to the TypeScript hs's, listed in
  [native.json](native.json) (the one list the front door and `scripts/parity.ts` both read): `register --json`,
  `atlas --json`, `lint --json`, `register` with its filters, `sprint`, and `register show ID...` (ids only: the
  short explanation, in [src/show.rs](src/show.rs); `--why`, `--verbose` and `--json` are handed over, and so is any
  item whose pins do not hold or whose selectors hsr cannot evaluate exactly).
- **A fault is handed over** (one rule): where the register or the map has a fault (a duplicate ID, an unknown state,
  a missing or unreadable file, a map with no `##` heading, and every other fault hsr finds as it reads them), the
  TypeScript hs answers the whole question, so a fault has one wording. A `sprint` or `register` listing reads only the
  register, so only its faults hand those over. What lint says of items and tables that hsr reads soundly (an empty
  `what`, a priority that is not P0–P3) stays native, and the parity shapes hold those words. A clean repository keeps
  its native answer. Windows line endings, a byte order mark and columns in another order are no faults: both read them
  alike. Run by itself (no `HS_FALLBACK`, not installed as `hs`), and as `hsr kernel`, hsr words faults its own way, and
  those words are not held equal to the TypeScript hs's.
- **Handed over:** every other command goes to the TypeScript hs, unchanged: the same arguments, environment and
  exit code.
- **Repositories with providers** are always handed over. hs's views read accepted provider results, which hsr does
  not share yet.

The TypeScript hs is found through `$HS_FALLBACK`, or as `hs-ts` beside this binary.

```sh
cargo build --release
cargo test --release
bun scripts/parity.ts --suite --b "$PWD/target/release/hsr kernel"   # kernel parity, 150 requests
bun scripts/parity.ts --porcelain "$PWD/target/release/hsr"          # the native commands, through the front door
```

CI runs all four (`.github/workflows/haystack.yml`, job `hsr`). A command joins native.json only when it matches on
every repository shape in the suite, the faulty ones included (`faultShapes` in [scripts/parity.ts](../../scripts/parity.ts)).

**Measured on this machine:**
- native register, atlas and lint answer in 5–9 ms, against 31–48 ms for the TypeScript hs;
- at 10k items, kernel load plus the atlas plus every row takes about 21 ms.

Design: [a fast hs by default](../../docs/design/2026-12-08-fast-hs-by-default.md).
