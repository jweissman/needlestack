# Why nine files collect the defects

Status: diagnosis, 2026-12-28. It guided the split of `execute.ts`. The other splits are proposals.

The list is `hs facts report hot-files` at d8a87dc2: defects fixed, commits and lines changed in 180 days.

## Read the counts with care

The count is items, not mistakes. A commit that leads with five ids gives each id to every file it touched. In
`current.ts`, 4 of 12 fixing commits carry 14 of its 22 items. In `item-history.ts`, 4 of 12 carry 13 of 21. A one-line
call-site edit counts like a repair: 10 of the 38 fixing commits of `execute.ts` changed four lines or fewer, and 9 of 15
in `config.ts`. Two files were already split after most of their fixes (`land.ts`, `current.ts`).

## The files

**`execute.ts`** (45 defects, 38 commits). First cause: many jobs in one file. Shell processes, pins, measures, ratchets,
verify and the capability engine shared it, so their defects add up here. Second cause, and a move alone does not cure
it: one decision taken in several places.
- Whether a read may run a command was asked at each call to the shell (NS-482, NS-605, NS-836).
- A reading was judged against its baseline in three places (NS-390, NS-927).
- A pass of a task was kept in two places (NS-710, NS-883).
- Each command spelled its own words for a verdict (NS-393, NS-399).
It calls for one module per job, and one function per decision.

**`commands/kit.ts`** (38). A hub: what every command shares. Much of its history is register commands that have since
left (NS-410, NS-423, NS-456). What remains is three jobs: options and context, printing a receipt (NS-484, NS-485,
NS-818), and the verbs on one pin or ratchet (NS-399). The last repeats what `hs ratchets` says, so it can drift. Split
those three. Splitting options and context would move defects and not prevent them.

**`land.ts`** (27). One long `land()` that was one state machine. NS-869 made the batch, its judgement and its record
files of their own on 2026-12-24, and `land.ts` went from about 1,100 lines to 300. Two fixes have touched it since.
The count is history. Leave it.

**`register.ts`** (26). Two causes. Rows are strings that are parsed and rewritten in place, so a writer loses what the
reader did not model (NS-424, NS-515, NS-528, NS-904). And "could not be read" had the same shape as "empty": an empty
list (NS-343, NS-421, NS-797, NS-827). A second reader in Rust must agree with this one (NS-760, NS-888). It calls for
words and states, parsing, reading with what could not be read, and writing, as separate modules. The split helps only if
the reader returns a type that cannot be taken for an empty register.

**`current.ts`** (22). A second way to the same facts. A table here and a command elsewhere worked out one thing and
disagreed (NS-816, NS-834, NS-853 to NS-857, NS-867). The rest is time on large repositories (NS-724 to NS-732). It has
been one method per source since 2026-12-24. More files would move defects. What prevents them is one producer for each
fact.

**`gate.ts`** (21, 21 commits). `requirement()` is one ladder with a branch per kind of rule, and each branch builds its
own answer. So each rule about answers was fixed branch by branch: cite what was read (NS-695), unknown is not failed
(NS-392, NS-393), nothing found over nothing read is not a pass (NS-421, NS-927, NS-945). `passed` and `outcome` say one
thing twice. It calls for one judge per kind, each returning a verdict over observations, with `passed` derived. Timing,
order and progress (NS-518, NS-596, NS-789) are a second job that can leave.

**`proofs.ts`** (21). It must record everything a spec can read, and it calls a spec proved unless it knows better. Each
kind of input it missed was a defect (NS-777, NS-778, NS-886, NS-913, NS-922). Splitting record, compare and run makes it
easier to read. It does not prevent the next missing input. Only "unknown means must run" does that.

**`item-history.ts`** (21, 12 commits). Three jobs: the mirror of a provider's past register, the reading of trunk, and
loading the warehouse. The defects are large or partial clones (NS-688, NS-689, NS-743, NS-935) and the provider being a
second path beside files (NS-802, NS-803, NS-811, NS-822). Splitting by job is cheap and helps reading. It would mostly
move defects.

**`protocol/config.ts`** (20, 84 commits). A hub: every feature adds a key. Its one real cause, types and accepted keys
drifting apart, was cured by generating the keys from the types (NS-708). Leave it. Splitting would move defects and not
prevent them.

## What a split must not cost

`handlers.ts` and `commands/kit.ts` load before hs knows the command. A file split in sixteen loads sixteen modules there:
the first split of `execute.ts` took the startup count from 55 to 71, past the release bound of 60. So the engine now
loads a check when it runs one, and `gate.ts` when a gate runs. The count is 55 again. Each later split needs the same
look: `bun scripts/startup.ts --modules`.

## Order of the next splits

1. `gate.ts`: the clearest cause, and the file that changes with verdicts.
2. `register.ts`: after deciding the type for "not read".
3. `commands/kit.ts`: the check verbs and the receipt printing.
4. `item-history.ts`: when next worked on.

Not `land.ts`, `current.ts` or `config.ts`. `proofs.ts` is being changed separately.
