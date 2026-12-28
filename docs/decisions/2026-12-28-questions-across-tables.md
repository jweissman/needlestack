# Questions across tables: the selector takes a step, and every gadget is a table

2026-12-28. The owner's aim for the sprints from here: an ultrafast query language over notes, the register and the gadgets (measures, ratchets, pins,
boundaries). [Questions and commands](2026-12-22-questions-and-commands.md) gave one language over single tables and said "it gets no joins". This record
reopens that point and keeps the others.

## What is so today

Medians of five on this Mac, with other work running:

| Question | Time |
| --- | ---: |
| `hs register --where`, `hs notes`, `hs facts note`, `hs facts ratchet` | 40 to 90 ms |
| `hs facts item --where`, `hs facts query` | 105 to 111 ms |
| `hs facts pin`, `hs pins` | 612, 656 ms |
| `hs context NS-673` | 696 ms |
| `hs measure` | 3.3 s |

- **The language is not what is slow.** It is text to SQL in 62 lines. The `pin` table is: to say what holds, each question judges the proofs of every
  spec again, and takes apart each module that changed since they were recorded.
- **People leave the language at the first join.** Since 22 December `hs facts` was asked for a named report 176 times, by SQL 114 times, and by a table's
  own flags about 60 times. "Open items with a pin that fails" needs three tables and a page of the documentation.
- **Two gadgets are no tables**: measures and boundaries. Ratchets, pins and notes are.

## Decided

1. **A selector may step to a related table.** `pin.holds = 0` over items is true where some pin of the item does not hold. `pin (holds = 0 and asks = limit)`
   asks both of the same pin. `not pin (...)` says there is none. Steps chain: `pin.spec.state = failed`.
2. **A relation is declared once**, beside the tables, with the columns it joins by. A test fills each and walks it. A step that is not declared is an error that
   names those there are, and so is a field the table reached does not have.
3. **It still has no sums, functions or aliases.** Counting is `--by`. Past that, SQL, and a report's name when it is asked twice.
4. **Every gadget is a table**: `measure` and `boundary` join `ratchet`, `pin` and `note`. A question reads the last reading and says when it was taken;
   it starts no check, as before.
5. **A question over current state answers within 100 ms here**, the start of hs included, and within half a second on a full clone of the largest adopter
   (NS-943). What a table costs is kept by what it was worked out from, so that it is worked out again only when that has changed.
6. **Commands typed all day still open no warehouse.** `hs register --where` reads the register alone: given a step, it names the `hs facts item` that answers it.

## Order

NS-971 (pins within the 100 ms) comes first: a language that steps to pins is only as quick as pins. Then NS-972 (steps), then NS-973 (measures and boundaries). Rust fills
tables (NS-673) only where the measurements after these still ask for it.

## Not decided

A shorter way to ask than `hs facts TABLE --where`. The log will say, once steps exist, which questions are asked most.
