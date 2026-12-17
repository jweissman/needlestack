# Retire needle; hs stays small

2026-12-17. Settles the last open question in [haystack alone](2026-12-09-haystack-alone.md), which
[retire pals](2026-12-17-retire-pals.md) left open for needle. The owner decided it on 2026-12-17, after needle's
capabilities had been mapped against hs ([needle capabilities](2026-12-17-needle-capabilities.md)).

## Decision

1. **needle is retired.** The last commit that holds it is tagged `needle-final`. Its code, `bin/needle`,
   `bin/wake-up`, its frozen suites, `test:frozen`, its atlas sections and its boundary module are then removed. Its
   open and held items are closed with the reason "retired with needle (2026-12-17-retire-needle)". Items are never
   deleted.
2. **hs drops what served only needle.** This covers the "moved with needle" redirects, the nominations and
   publish paths, `fleet`, and the needle MCP entries in `.haystack`'s agent declarations. Anything hs still uses
   from `packages/postbox` stays. The rest of postbox goes.
3. **hs stays small. This is the rule for what comes next.** hs is simple code over rich data: the register, the
   atlas, evidence and the landing queue. A capability that hs would have to grow for goes elsewhere. That includes
   orchestrating agents, running a fleet, scheduling, dispatching work and keeping long-term intelligence. It lives
   in a separate tool that reads hs only through its published read contract (the kernel operations and the
   versioned `--json` shapes) and acts only through hs's named capabilities. If such a tool is ever wanted,
   `needle-final` is a place to start reading. It is not something to restore.

## Why

- needle has been frozen since 2026-12-09. Its one capability worth keeping, watching pull requests, comes into hs
  as NS-638. Its report overlaps `hs news`. The rest is agent orchestration, which
  [agent commands leave hs](2026-12-16-agent-commands-leave-hs.md) already put outside hs.
- A frozen app still costs. `bun check` covers it. It needs a separate suite (`test:frozen`) and a separate gate
  config. Its 51 held items sit in the register. And it keeps hs code alive: S-15 had to move pals' postbox, cron
  and lobby into needle just to keep it compiling.
- Point 3 keeps the option the owner named open: a home for higher-order capabilities that does not grow hs. Only
  a contract can make that work. A tool built on hs's internals would freeze hs's internals.

## What it costs

Anyone who wants needle back checks out `needle-final`. The vision's three-tool shape becomes one tool plus a
contract. The vision's needle section now points here.
