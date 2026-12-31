# The plumbing contract

What a script, CI job or other tool may rely on from hs. It is the first row of the
[surfaces table](../decisions/2026-12-07-surfaces-registry-and-scale.md): plumbing promises `--json` with a
schema number, stable exit codes and no prose to parse. Porcelain is free to change; plumbing changes only by
the rules below. (NS-335)

## The promise

For each plumbing command, `hs NAME --json`:

1. **carries a schema number**, a top-level `"schema": N`, where N is a whole number from 1;
2. **exits with one of its declared codes**, listed in the registry and on its page (`hs help NAME`);
3. keeps every field it had at that number: fields are added, never renamed, retyped or removed.

Where the number sits depends on the shape:

- **One document** (`state`, `stats`, `explain`, `support NAME --last`, and `gate` with no name, which lists the gates): `schema` is
  the first of the object's own keys, after `hs`.
- **A stream of records** (`verify`, `gate NAME`, `ratchets`, `pins`, `measure`, `run NAME`: NDJSON, one event
  per line, then the receipt): `schema` is on the **final line**, the receipt (`"type":"receipt"`). Events
  carry none. Read the last line.

## What every answer says (NS-845)

Every command's `--json` that is one document, plumbing or not, begins with one reserved key, `hs`, beside the answer's own keys. An answer that is a list has it
beside `rows`. A stream has none.

```json
{ "hs": { "report": "lint", "about": ["shop"], "at": { "revision": "1a2b3c4" }, "verdict": "holds" }, "schema": 1, "errors": [], "warnings": [] }
```

| Key | Says | There |
| --- | --- | --- |
| `report` | what to type after `hs` to see the report itself | always |
| `about` | what it is of, most general first: the repository, then what a command adds | always |
| `at.revision` | the commit it was asked at; `null` before the first one | always |
| `verdict` | `holds`, `fails` or `unknown` | on a report that judges, now `lint`, `boundaries` and `check` |
| `gaps` | what could not be read, so that the answer leaves it out | only where something could not |
| `next` | the commands to run next, as `{ command, why }` | on `next` and `assess` |
| `says` | the answer in one sentence | on none yet (NS-846) |

There is no time in it: two answers about the same files are the same bytes. Before v0.5.0 `lane`, `lease`, `boundaries`, `baselines`, `kanban`, `notes`, `punchlist`,
`trend`, `tutor`, bare `pin`, `ratchet`, `provider` and `validate`, `landing history`, `register similar` and `register show` of several ids printed an array: what read `.[]` reads `.rows[]`. Since v0.7.0 `validate NAME`
is `check NAME`: its claims are under `.parts[]`, those that do not hold in `.broke[]`.

A command that is plumbing says so in the registry with one field, `plumbing: { schema, json, exits, probe? }`
([registry.ts](../../apps/haystack/src/commands/registry.ts)). The two conventions for exits that matter:

| Exit | Meaning, for the commands that run checks (`verify`, `gate NAME`, `ratchets`, `pins`, `measure`, `run`) |
| --- | --- |
| 0 | the receipt's status is `passed`: every check holds |
| 1 | the receipt's status is `failed`, `unknown` or `refused`: a check fails, could not be run, or was not allowed to run |
| 2 | not a use of the command, or hs itself failed (message on stderr, no receipt) |

`explain` also exits 1 for a name it does not know; `state` and `stats` exit 0 or 2; `support NAME --last` exits 0 (with `receipt: null` when the task has not run here) or 2 for a task that is not declared.

## The same in fewer words (NS-1104)

`--compact` is `--json` for a reader who pays by the word, an agent most of all: one line, the first five of each list (two of a list inside a list; the last ones where it runs from old to new), and in a list no text longer than 160
characters. What was left out is counted by its place in `hs.left_out`, as in `{"items": 264, "flow.opened": 90}`; without that key nothing was. The envelope itself, an empty field and what
was asked for by name are never cut. A stream (one record to a line) comes whole: read as much of it as you want. It is for reading and carries no promise of shape: a script uses `--json`.

## Which commands

| Command | Shape | Schema |
| --- | --- | --- |
| `verify` | stream, receipt last | 1 |
| `gate` | stream (`gate NAME`) or one document (list) | 1 |
| `ratchets` | stream | 1 |
| `pins` | stream | 1 |
| `measure` | stream (with `--json`) | 1 |
| `run` | stream | 1 |
| `explain` | one document | 1 |
| `state` | one document | 1 |
| `stats` | one document | 2 (NS-764: `health` became `readiness`) |
| `next` | one document (`options`) | 1 |
| `decide` | one document (`questions`) | 1 |
| `repo` | one document (`repo --json`) | 1 |
| `register` | one document (the list: `items`, `faults`) | 1 |
| `atlas` | one document (`nodes`) | 1 |
| `lint` | one document (`errors`, `warnings`) | 1 |
| `capabilities` | one document (`capabilities`) | 1 |
| `db` | one document (`db`: `tables`; `db schema`: `tables` with `columns`; `db query`: `columns`, `rows`; `db path`: `path`) | 1 |
| `support` | one document (bare, the `tasks`; `support NAME --last`, the receipt) | 1 |
| `profile` | one document (`profile`, null where none is set) | 1 |

`kernel`, `serve` and `mcp` are wire protocols with their own versioning (the kernel's `hello` says
`protocol`: [kernel.md](kernel.md)). They carry no `plumbing` field.
What has no JSON to give under `--json` says so on stderr and exits 2; it never prints prose there (NS-843).
`register`, `atlas` and `lint` have a native `hsr` twin that must match byte for byte
([parity.ts](../../scripts/parity.ts)), so their number is written in both and changes in both together (NS-469).
Until v0.3.14 those three carried no number, and `capabilities --json` was a bare array.

## Ids in and out (NS-663)

A listing prints its ids alone, one a line, with `--ids`; a command that takes ids reads them from stdin where you write `-`:

```sh
hs register --state open --pri P1 --ids | hs register show -
hs register --where "tag = retro" --ids | hs register set - --pri P2          # a dry run, as ever, until --apply
id=$(hs register add --what "the lamp flickers" --apply --ids)                 # the new id alone; warnings go to stderr
```

`hs help NAME` says which words of a command list ids. From stdin the first word of each line is taken, so a listing's own lines do too. No ids on
stdin is nothing to do, and exits 0: it never means every item. The ids are read from the listing's `--json`, so the two cannot disagree.

## When to bump the number

- **Do not bump** for an added field, an added event kind, an added exit code that existing codes do not
  cover, or a new value in an open set. Readers ignore what they do not know.
- **Bump** (in the registry entry and where the command emits it, together) for anything that can break a
  reader of the old shape: a field renamed, removed or retyped, a changed meaning, an exit code reassigned, or
  the number's place moving. Say so in the commit, and keep the old shape reachable for a release where
  you can.

## How it is proved

[plumbing.test.ts](../../apps/haystack/src/commands/plumbing.test.ts) walks every command with a `plumbing`
field, runs it with `--json` on a fixture repository, and checks that the schema number is the declared one and
that the exit code is one of the declared ones. A plumbing-group command that advertises `--json` and declares
no schema number and exits fails the same test, so a new one cannot be added without them.

The same file guards the other half: hs's own porcelain never parses another hs command's prose. The files
that start hs as a child (`cold.ts`, the steward, and `land.ts`'s git merge driver) are a known list;
the first two only pass output on to a person or read the exit code. Anything that needs a value from another
command calls the function, or reads that command's `--json`.
