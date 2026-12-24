# Boundaries: the architecture you mean, held

**The experience.** You say which parts of the code are modules, and which may
import which:

```toml
[boundary.layers]
modules = { core = "src/core/**", ui = "src/ui/**", store = "src/store/**" }
allow = { core = [], ui = ["core"], store = ["core"] }   # a module not listed may import anything
ignore = ["**/*.test.ts"]
baseline = "ratchets/layers.json"
```

`hs boundaries --adopt` reads every import (static, re-export, dynamic,
type-only) and keeps today's crossings as the baseline. From then on:
- **a new crossing fails `hs verify`,** even if another was fixed the same day;
- **a cycle between modules** is always a violation;
- **the largest knot** (files that import each other in a ring) may not grow;
- **`--update`** drops fixed crossings from the baseline, and never adds one.

**When one import breaks it.** A wrong import often closes a cycle, and then every allowed import on the way round is caught too: on
one adopter, two wrong imports in one file made 586 violations. All of them fail, and hs tells them apart (NS-793): the forbidden
imports are listed first, each cycle is shown once with one import for each step (`✗` the forbidden one, `·` an allowed one), and
the allowed imports are a count (`--all` lists them). With `--json` they are `forbidden`, and `cycles` with `modules` and `witness`.

**Every file in a module** (NS-866). An import is judged only when both files are in a module, so a new folder that no module names is
not checked: the report counts it, and passes. `complete = true` makes that fail. Each file that `files`
names (`files = ["src/**/*.ts"]`) must then be in a module; `ignore` leaves files out, and `--adopt` holds today's in the baseline, as it holds crossings.

**What was read** (NS-792). The report counts the files it read apart from those that import something. `--json` has `coverage`:
`scanned`, `assigned` (in a module), `unassigned`, `importing`, and the files of each module (`files`, kept as it was, is the files
that import something). To compare with a classifier of your own, `hs boundaries layers --files` prints every file read, a tab, and
its module (`-` for none), sorted; `--json` gives the same as `path` and `module`.

**Where an import leads** (NS-813). To the file bun and tsc take: the file as named, the TypeScript a JavaScript name is made from
(`./x.js` is `x.ts`), the name with an ending, or a folder's `index`. What each version of a file imports is kept in the clone by its
content, so on a large repository only the files you edited are opened.

**Python too** (NS-293). Say which language reads the imports:

```toml
[boundary.layers]
language = "python"                  # default "typescript" (also .tsx, .js, .mjs)
roots = ["src"]                      # where absolute imports resolve from (default: the repository and src/)
modules = { web = "src/app/web/**", data = "src/app/data/**" }
allow = { web = ["data"], data = [] }
```

`import a.b`, `from a import b` (a submodule when `a/b.py` exists) and
relative imports (`from ..data import store`) become edges between files.
Anything that resolves to no file in the repository, such as the standard
library or an installed package, is not yours and is skipped. Each language is
an adapter: it says which files are source, and what each one imports.

**A picture** (NS-529). `hs boundaries layers --mermaid` prints the module graph as a Mermaid `flowchart TD`, to paste into a README or a PR: one node per module with its file count (`not scanned` where the boundary has `files = []` and only names parts), one arrow per module pair labelled with its import count, crossings dotted red (`✗`, and `✗ new` above the baseline), layered boundaries drawn as bands. It is a picture, not a gate: exit 0 whatever the violations.

**Why it matters alone.** Every codebase has an architecture in someone's
head, and nothing holds it. A boundary is that architecture written down and
checked in milliseconds.

It also works **in reverse**, as a plan for pulling code apart. Declare the
layout you want, adopt today's crossings, and the baseline becomes the work
list. Needlestack did exactly that on 2026-12-03:
- 37 crossings under the new rule (apps never import apps);
- 23 after one move;
- the remaining 23 are needle reaching into haystack and pals (NS-235, NS-236).

**Try it** (examples/orchard):

```sh
hs boundaries                   # modules, imports between them, crossings marked ✗
# add `import { save } from "../store/save.ts"` to src/ui/receipt.ts, then:
hs verify                       # boundary: layers: src/ui/receipt.ts -> src/store/save.ts crosses a line
```

**How it composes:**
- `hs verify` and the doctor;
- the tutor proposes modules from your own top-level directories;
- crossings are debt: file them as `kind = debt` and the architecture stream
  picks them up.

**Next:**
- Go's and Ruby's imports;
- a crossing that names its register item;
- a module map drawn on haystack-web.
