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

Debt is a kind (`debt`), or a hashtag (`#debt`, `#refactor`). Slipped ratchets
and a pile of untriaged notes count too. `hs register --where "facet = debt"`
lists it. Boundary crossings are debt with an address.

## The meter

`hs stats health` turns the three maps into one score, 0 to 100, with each part
labelled by what it counts:

| Part | Counts | Weight |
| --- | --- | --- |
| defects | open defects and friction, weighted by priority (P0 40, P1 15, P2 5, P3 2) | 32% |
| features | promised items delivered (held ones are not yet promised), and pins that hold | 28% |
| debt | debt items, slipped ratchets, more than ten untriaged notes | 20% |
| newcomers (`cold` in `--json`) | [cold tests](cold.md): whether someone who has never seen the project can do a task in it | 20% |

A part with nothing to judge does not count, and the meter says how to have it judged; debt
that nobody ever recorded is "not tracked", not 100. A repository with no register is
**unknown**, never "thriving". `hs stats` opens with the meter, `hs fleet` shows
it per repository, and the pals read it from the shelf.

**Try it:** `hs stats health` in examples/orchard shows 71, healthy. OR-5 (a P1
defect) weighs most.

**Owed:** human acceptance as a fourth part (NS-250), and the meter over time
(NS-232).
