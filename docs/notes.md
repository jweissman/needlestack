# Notes

Raw intake, waiting for triage. `haystack note -m "…"` adds one; triage turns
a note into a register item and marks it `→ ID`.
- 2026-11-30T20:58:44Z joe: The dashboard tiles wrap to a second row when metrics are declared; metrics should live in their own strip → NS-87
- 2026-11-30T20:58:44Z joe: needle calls runner and pilot identities agents; they should be workers (see design doc) → NS-69
- 2026-11-30T20:59:53Z joe: Shell helpers that build hs flags can silently drop --needs (zsh passes '--needs X' as one word); hs should reject unknown options instead of ignoring them → NS-88
- 2026-11-30T21:19:18Z joe: Agents twice could not tell whether a failing test was pre-existing (stashing needs approval in their sandbox). The actor could run the gates on the untouched baseline too and say 'fails before and after'. → NS-79
- 2026-11-30T21:19:42Z joe: needle apply --commit refused because an unrelated note dirtied the tree; it now only requires the patch's own files (and the register when closing) to be clean → NS-80
- 2026-11-30T21:19:42Z joe: e2e 'Haystack telemetry posted over HTTP shows up in orientation' failed inside two agents' full-suite runs but passes alone: likely timing-flaky under load → NS-78
- 2026-11-30T21:52:38Z joe: Atlas pins cannot name tests whose names contain ';' (proof separator) or end in '(ID-N)' (read as the register reference); NS-83 had to pick other tests for 7 claims → NS-86
- 2026-12-01T14:23:54Z joe: Hit NS-86 again: a test named with ';' cannot be pinned; renamed the test instead of the pin. → NS-86
- 2026-12-01T15:01:31Z joe: needle job N shows only dispatch/claim/receipt; the agent's own run events (commands, messages) are only reachable by querying .needle/needle.db events. needle job --json returns no runs for agent jobs. → NS-106
- 2026-12-01T15:01:31Z joe: An agent that gives up ('I couldn't apply the changes', no diff) ends as status done with gates passed; it should read as gave-up/failed so it goes back to a person. → NS-105
- 2026-12-01T15:01:31Z joe: pals chat sessions do not enter the lobby, so a live chat with a pal is invisible to pals lobby. → NS-109
- 2026-12-01T15:01:31Z joe: Weak (local) agents need pointers: a deterministic brief step could add the files and functions likely involved (grep the item's words, the atlas capability's pinned test files) before the model starts. → NS-103
- 2026-12-01T15:19:04Z joe: Handoff (keen-bear, agent:local, NS-88): dispatched from the register entry alone, it gave up after exploring; re-briefed with files, lines and the exact rule. → NS-122
- 2026-12-01T15:19:04Z joe: Handoff (keen-bear, NS-88): stopped after planning, with no edits (a tool call leaked as text ends codex's turn); one 'continue' nudge produced a correct edit. → NS-122
- 2026-12-01T15:19:04Z joe: Handoff (keen-bear, NS-88): claimed 'I've added the check' with an empty diff; its test was a script ending in process.exit, rewritten by hand. → NS-122
- 2026-12-01T15:27:57Z joe: Handoff (earnest-butterfly, NS-103): the item text was not enough, so I sent design context as a room message after dispatch; the agent only sees it if it checks messages. Dispatch should carry linked context (design docs, notes) in the brief. → NS-122
- 2026-12-01T15:31:11Z earnest-butterfly: `bun bin/haystack verify` (a named gate in the brief) and running a scratch script needed approval the agent could not get, so verify went unrun; allowlisting the gate commands in the agent profile would have helped. (job 94) → NS-85
- 2026-12-01T15:31:11Z earnest-butterfly: Compound shell commands (`a | tail`, `cmd; cmd`) were refused for approval even when read-only; a note in the brief that single commands are allowed would save retries. (job 94) → NS-128
- 2026-12-01T15:35:06Z earnest-butterfly: `bun bin/haystack verify` still needs approval the agent cannot get (job 96, same as job 94), so the verify gate went unrun before handing back; allow `Bash(bun bin/haystack verify)` / `Bash(bun bin/hs:*)` in the claude profile. (job 96) → NS-85
- 2026-12-01T15:35:06Z earnest-butterfly: Editing a TOML profile with a `bun -e` script was refused because the inline script contains multiple operations; the Edit tool works, but the brief could say to use Edit rather than shell edits. (job 96) → NS-128
- 2026-12-01T15:37:00Z joe: Handoff (earnest-butterfly, NS-104): the agent could not try codex's resume flag order or the claude resume budget against the real tools; it asked, and the director decided (NO CHANGE NEEDED escape added by hand). → NS-122
- 2026-12-01T15:41:28Z joe: keen-bear (agent:local, NS-128) misread the goal: 'the brief says to run one command at a time' became 'allow pipes'; pointers did not fix intent. → NS-123
- 2026-12-01T15:41:28Z joe: keen-bear claimed 'the environment doesn't expose a patching tool' (codex apply_patch is unreliable through gpt-oss + LM Studio); a slim loop with a plain edit capability may do better. → NS-123
- 2026-12-01T15:41:28Z joe: Handoff: an agent's 'NO CHANGE NEEDED' is a claim, and keen-bear's was wrong; it should go to a person like a give-up, never count as done. → NS-105
- 2026-12-01T15:48:55Z earnest-butterfly: the agent allowlist permits only `hs verify`/`hs gate`, so I could not smoke-test a new CLI subcommand (`bun bin/hs land …`) end to end; allowing `bun bin/hs` subcommands without --apply, or a scratch-repo fixture runner, would have helped. (job 100) → NS-136
- 2026-12-01T16:02:15Z earnest-butterfly: no tier-0 way to check that Claude Code actually honours the `--settings` sandbox JSON (only that the profile declares it); a live opt-in smoke test (e.g. a sandboxed `touch ../outside` must fail) would have helped. (job 101) → NS-137
- 2026-12-01T16:12:07Z joe: Hit NS-86 a third time (pals tui test named with ';'); renamed the test again. Raised NS-86 to P1. → NS-86
- 2026-12-01T16:20:07Z earnest-butterfly: Bash refused python3 scripts and heredocs containing ${...} ("expansion obfuscation"), and `bun bin/hs verify` from a subdirectory needed approval, so multi-site edits went through many Edit calls and I could not run the verify gate myself; allowing `bun bin/hs verify` from any cwd and a scratchpad script runner would have helped. (job 105) → NS-128
