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

**A picture** (NS-529). `hs boundaries layers --mermaid` prints the module graph as a Mermaid `flowchart TD`, to paste into a README or a PR: one node per module with its file count, one arrow per module pair labelled with its import count, crossings dotted red (`✗`, and `✗ new` above the baseline), layered boundaries drawn as bands. It is a picture, not a gate: exit 0 whatever the violations.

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
