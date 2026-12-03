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
- other languages' imports (Python, Go, Ruby);
- a crossing that names its register item;
- a module map drawn on haystack-web.
