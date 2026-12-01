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
- 2026-12-01T14:23:54Z joe: Hit NS-86 again: a test named with ';' cannot be pinned; renamed the test instead of the pin.
