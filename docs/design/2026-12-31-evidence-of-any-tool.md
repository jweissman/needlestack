# Evidence of any tool: a provider gives tests

Status: accepted, 31 December 2026 (S-61: [NS-1154](../register.md), NS-1149).

## What is missing

hs reads the tests of five languages and runs those of three. Rust was added in S-60, and took some 130 lines in TypeScript, as many in Rust, and a
place in five files. The next language should take none of ours.

For a language hs asks two things, and nothing else of hs knows which language it is:

1. **Which tests does this file declare, and which are switched off?** Asked by every `hs verify`, which runs no tests.
2. **How did each test of this file end, and why?** Asked by `hs check`.

A provider can give a list of work (`items`), held numbers (`ratchets`), and claims (`pins`) already. It cannot give tests. So a repository in Kotlin
has to give whole claims through it, with a `holds` that hs takes on its word.

## What is decided

**A provider may list tests.** One more optional field in the manifest:

```json
{ "schema": 1, "revision": "<git sha>",
  "tests": [{ "file": "src/CartTest.kt", "name": "CartTest > emptyCartIsFree" },
            { "file": "src/CartTest.kt", "name": "CartTest > refunds", "disabled": true }] }
```

**A provider may run a file's tests.** One more key beside `command`:

```toml
[provider.kotlin]
command = "sh tools/tests.sh list"     # prints the manifest
run = "sh tools/tests.sh run"          # hs adds the file; it prints JUnit XML
inputs = ["src/**", "tools/tests.sh"]
```

A claim in the atlas names such a test as it names any other: `→ src/CartTest.kt › CartTest > emptyCartIsFree`.

**The schema stays 1.** The item asked for a schema 2 with observations and digests. What those were for is there: hs keeps a provider's answer with
the digest of its `inputs` and the revision, and records a run of a test with the digest of what it read. A provider that reckoned digests itself would
be one more thing to believe. Only fields are added, as the contract promises, and no provider that exists has to change.

**JUnit, and no format of ours, for a run.** Nearly every test tool writes it, and hs reads bun's and pytest's already. `run` is often one line.

## Rules

- **What hs runs is its own.** For a file in JavaScript, TypeScript, Python or Rust a provider's list is a fault, and not a second opinion. Of Go and RSpec hs
  reads the names and runs nothing, so there a provider's list counts, and hs's reading does not.
- **Nothing found is never a pass.** A test that is in the list and not in the report did not run: unknown. A file that two providers list is a fault.
- **An exit code alone proves nothing**, and neither does a report alone: one that says all passed, from a run that ended badly, is unknown.
- **`hs verify` runs `command` and never `run`.** With `--pure`, or while only reading, the last accepted answer for these inputs counts, or none does.
- **The native hs hands over** for a claim on a provider's test, until it has earned more. It may not answer differently.
- `run` is a named capability with one argument, a file that a claim names. It is no way to run any command.

## How it is known to work

`hs provider check NAME` tries it before it is adopted, and says each of these with what was seen:

1. each listed file exists, and no name is there twice in it;
2. `run`, on a file that it lists, reports each test that is on and no name that is not in the list;
3. two runs alike give the same list;
4. a file that does not exist is an error, and no report of nothing.

The acceptance test is a language hs has no word of: a toy one, whose tests are a text file and whose runner is a shell script. Perl was then tried by hand,
as a real language that hs knows nothing of: a provider of 25 lines lists and runs its tests. Go and Kotlin have not been tried. The adapters for Python and Rust stay as they are: they work, and need no
setting.

## Left out

- **Ready-made providers for each language, shipped with hs.** First one that somebody uses.
- **Coverage, lint and type errors.** A count is a ratchet with a command today.
