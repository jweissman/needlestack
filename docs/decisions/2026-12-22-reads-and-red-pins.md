# A red pin does not hide a register nobody has accepted yet, and providers stay whole

2026-12-22. Trying `hs mission` on a fresh clone of Kyrie showed no items at all. The provider had run and printed 4,214 rows without a fault, but two
browser pins do not hold on that machine, so `hs verify` failed, and only its pass accepts a provider's result (NS-394). Every read showed the
register as empty.

## Decided

1. **Until something is accepted, reads show the last run without a fault (NS-692).** Such a run is whole: its counts and digests agree, and no
   identity its census holds is lost. Whether every pin holds is another question, and it says nothing against the rows.
2. **After that, nothing changes.** Once verify has accepted a result, only its next pass replaces what reads show (NS-394, NS-584), and a read
   whose inputs have moved on says it is stale. A first version let any newer run without a fault through; NS-584's acceptance test refused it, and
   that rule is deliberate. Its cost is worth watching: where a pin stays red, reads stay at the last pass, and say so.
3. **No incremental provider protocol (NS-551, declined).** It was asked for when a read after an edit re-ran the provider. Reads stopped doing that
   (NS-605). Measured on Kyrie (4,214 items, 1.8 MB of answer): a read after an edit takes 0.24 s and says it is stale; `hs verify` after an edit takes
   1.2 s, about half of it the provider; with nothing changed, 0.4 s. A protocol of changes could save at most that half, and would ask each adopter's provider to know everything a changed file touches. One
   missed dependency is a wrong fact that looks right. Ask again when a provider takes seconds.

**Measured again the same day, with a profile (the owner asked why verify takes over a second).** Point 3's numbers hold, and their cause is now known.
Of 1.25 s after an edit, 0.73 s is the provider, and 0.55 s of that is one function of Kyrie's own: `Haystack.kind` reads and parses the 223 KB
`register-kinds.json` once for each of 2,558 rows. Reading it once, tried on a scratch clone, gives the same bytes and takes the provider from 763 to
217 ms and `hs verify` from 1,247 to 676 ms. The decision stands, and more firmly: a protocol of changes would have been built around a repeated read.
What is hs's own (0.24 s of git before the provider starts) is an item in S-21.
