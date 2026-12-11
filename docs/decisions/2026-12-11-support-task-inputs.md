# Support tasks take only named inputs from jobs and MCP

**Decided** 2026-12-11 by the director, on the owner's lead, answering NS-217. Status: accepted.

## The decision

A support task's command can receive free words as `"$@"` only from a person's terminal (`hs land feature-x`,
`hs test tokenizer`). Needle jobs and MCP calls (`run_capability`) may pass only the inputs the task declares by name
(`inputs = { NAME = "…" }`, delivered as `HAYSTACK_INPUT_<NAME>`), each with its own description and, where it has one,
its own type or allowed values. There is no `args` input, and none is added for agents.

## Why

- A free `args` list from an agent is a run-anything path by another name. Whoever writes the words decides what the
  repository's wrapper does with them (`script/support land -- --force`), and the grant that allowed the task never
  covered that. Capabilities are named, and a named input is what the repository's author reviewed.
- A declared input can be checked, shown in `hs explain` and `capabilities`, and narrowed by a type. A word list cannot.
- A person at the terminal is the one who can already run anything in the repository, so letting them type words
  widens nothing.

## What it rules out

- A `args` field on `run_capability`, on a needle job, or on a kernel op that runs a support task.
- A declared "args" input that a task uses to take a free list from an agent.
- Treating `origin: "direct"` as proof of a terminal: it is set by MCP too. The words are what must be absent from
  those paths: hs's MCP `run_capability` builds its request with `inputs` alone and never sets `args`.

## What stays

- `hs <task> WORDS` from a terminal passes the words as `"$@"` (data to the shell, never code), as today.
- The landing queue passes the names of the refs it holds to the repository's declared `queue_support` task. Those
  names come from hs's own queue, not from a caller's argument list; a later decision may narrow them further.

Closes NS-217.
