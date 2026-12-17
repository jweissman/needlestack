# Where the code breaks, from hs

2026-12-17. The owner asked whether the component-risk spike (a dashboard built from a one-off script over this
repository's history, register and atlas) could become part of hs: folded into `hs stats`, and served as a page
like it, perhaps `hs report --serve`. This record decides where each part goes. NS-647 is the first item.

## Decision

1. **The numbers are core, computed once per commit.**
   - One pass over `git log --numstat` reads each commit's subject for the item ids it begins with. It records, for
     each source file, its commits and the distinct defects whose fixes touched it, and, for each pair of modules,
     the commits that touched both.
   - All of it is a pure function of HEAD and the register's defect ids. So it is cached by HEAD and never
     recomputed for the same commit.
   - It is a read, not a collector ([reads are observations](2026-12-16-reads-are-observations.md)). It runs
     `git log` and nothing the repository declares.
2. **`hs domains` replaces its risk score.** Its score today counts open work: `3×P0/P1 + 2×violations +
   churn×open defects/10`. Most open items cite no file, so it says little about where the code breaks. Each
   domain's new columns are:
   - defects fixed per kLOC;
   - pins per kLOC;
   - churn per line;
   - test lines per source line;
   - breadth (the capabilities its items and pins touch).

   The score combines their ranks, and `--json` and the page both print its formula, so it stays a ranking that
   anyone can check, not a probability. `--mermaid` colours boxes by it.
3. **`hs repo` stops counting documents as hotspots.**
   - A hotspot is a source file, ranked by the distinct defects fixed in it and weighted by how often it changes.
     Today `docs/register.md ×401` tops the list.
   - A new line shows hidden coupling: modules that change in the same commits but never import each other.
4. **`hs stats` gets one line, only from the cache.** It reads, for example, `code  riskiest kernel (0.68) ·
   hottest execute.ts (12 defects)`. If HEAD has no cached result, the line names an older commit's result with
   its age, or names `hs repo`. Stats never pays for the git pass, because the first status read after an edit has
   a budget of 100 ms (NS-645).
5. **The page is a live page of `hs site`, not a new command.**
   - `hs site --serve` already serves live pages (status, sprint, landing, lanes, register) from the commands' own
     code, escaped and read-only on 127.0.0.1.
   - **Code** joins them at `/code`, and `hs site` builds it statically too. It shows the component map, the risk
     table, defects against pins, hotspots, coupling and the Mermaid source.
   - It is rendered on the server as HTML and inline SVG. There is no client script and no charting library: the
     map uses a layered layout by import depth, and the bars are CSS widths.
   - `hs repo` ends with a pointer to the page.
6. **This repository declares its components.** A `[boundary.components]` in `.haystack` splits `apps/haystack/src`
   into the ten roles the spike used: register, atlas, gates and evidence, state and git, landing, planning, kernel,
   adoption, reports, front door. hsr and the packages sit beside them. This is configuration, not code. An adopter
   declares their own, and `hs domains` reads any boundary already.

## Why

- **Why not `hs report --serve`?** A second command that serves pages would duplicate the server, the escaping and
  the navigation `hs site` already has. "Report" is also the needle command that was declined because it overlapped
  `hs news`. One more live page costs about 150 lines. A new command would also cost its registry entry, help,
  MCP surface and tests.
- **Why no client script?** [hs stays small](2026-12-17-retire-needle.md): simple code over rich data. A
  server-rendered page is diffable and printable. It also goes through the escaping the other live pages already
  use, and register text is untrusted.
- **Why cache by HEAD?** History doesn't change under a commit. The spike's pass over 427 commits takes about a
  second, which is fine once per commit and not on every status read.

## What it costs

The score's weights (0.40 density, 0.25 breadth, 0.20 churn, 0.15 missing pins) are a guess written down. They
can be changed with a reason, like any held number. The pieces add about 400 lines in all, so they land after the
needle retirement makes room under the `source_lines` bound (NS-642).
