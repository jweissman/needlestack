# Maps: the register as features, defects and debt

The register is one list. Haystack reads it as three maps, and gives each a
meter.

## The feature map (the atlas)

**The experience.** A tree of what the product does:
- aspects (`## I. Stand`);
- sections;
- capabilities (`` - `price` What a basket costs ``);
- pins under each capability.

`hs atlas --items` rolls the register onto it. Under each capability you see its
open items, its closed ones, and its claims with their state.

**What is gone** stays on the map, so that the items that cite it stay mapped, and says so in a line under it (NS-796):

```md
- `lobby` Who is up on this machine
  - retired: with the desktop app (docs/decisions/2026-12-17-retire-app.md)
```

Readiness does not count it. A retired capability that still has something open or broken is counted like any other, since someone still wants it.

Open work is counted as every report counts it: neither closed nor held. What is
held is said beside it (`240 open, 60 held`). `hs atlas unfiled` lists the
capabilities no item is filed under; *quiet*, below, is another question: no item
asks for anything there, though a defect may be filed.

The atlas can be **authored**, or **projected**. In a projection, items of kind
`feature`, grouped by their hashtags in the order applied, *are* the map. That's
how Kyrie works, and Haystack reads it the same way.

**Broad families.** A mature register often files history against a family
(`travel`), not a leaf (`travel.road`). Give the heading that family's name,
`### A. Travel \`travel\``, and those items belong to the section itself. The
atlas shows them as "filed here", apart from everything rolled up below, and
counts each item once. A name that matches nothing in the atlas can be pointed
somewhere in `.haystack`: `[atlas] aliases = { "page-ui" = "page.render" }`.
Nothing is guessed from titles, and the register keeps its own word.

**Why it matters alone.** It answers "what does this thing do, and is it true?"
on one page. It is also the join the gists called central: issue, capability
and proof.

## The defect map (the punchlist)

`hs register punchlist --why` puts open defects and friction in work order:
- P0s first;
- then severity × impact;
- impact read from the capability each one sits in.

Each line says why it is where it is.

## The debt map

Debt is a kind (`debt`), or a hashtag (`#debt`, `#refactor`). Numbers held in checked-in baseline files and slipped
ratchets count too. `hs readiness debt` lists all of it, and says when nobody has recorded any. Boundary crossings are
debt with an address.

## Readiness

`hs readiness` says how ready the project is in one count, and what is open: defects, features, debt. It says what each state means where it counts it. `--short` is one line. The number is
the share of capabilities that are ready, of those anything was asked of. Each capability is in one state, the first that fits:

| State | Rule |
| --- | --- |
| failing | a pin of it does not hold: a test it relies on is missing or does not pass |
| urgent | an open P0 or P1 defect is in it; it may well work for all that |
| retired | the map says it is retired, and nothing asked of it is open; it is not counted |
| quiet | no item asks for anything there |
| unstarted | items ask for it and none is delivered |
| partial | something is delivered and something is still open |
| untested | all it was asked for is delivered, and no pin holds it |
| ready | all it was asked for is delivered, and its pins hold |

Every word on the page opens: `hs readiness capabilities` counts the states, `hs readiness urgent` lists those capabilities with what put each there, and
`hs readiness NAME` opens one, with its pins and the next move. Nothing is weighed or blended
([design](../design/2026-12-23-readiness.md)). `hs health` is an old name for it.

**Try it:** `hs readiness` in examples/orchard.

**Owed:** a person's own acceptance of a capability (NS-250).

