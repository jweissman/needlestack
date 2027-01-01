# What hs is worth to an agent: a pilot

Status: a pilot, 1 January 2027 (NS-1153, which stays open). Four runs. They show where hs is in the way, and not yet what it is worth.

## What was done

Two past bugs of the largest adopter, each given as a player reported it. The repository was a clone at the commit before the fix, with nothing later in
it. For each bug one agent was told of hs and one was told to do without; all else in the two instructions was the same. Both had the
repository's own tools, which are good (`test:for`, `test:small`, `check:fast`). The judge was the test that came with the real fix, which no agent saw, then the repository's small
tests (against those that failed before any change) and its types.

| | level drained, with hs | without | endless search, with hs | without |
| --- | --- | --- | --- | --- |
| the hidden test | passes | passes | passes | passes |
| new failures in the small tests | 0 | 0 | 0 | 0 |
| said it was done, and was | yes | yes | yes | yes |
| tokens | 144,000 | 151,000 | 91,000 | 99,000 |
| minutes | 13 | 8 | not comparable | not comparable |

## What it says

**Nothing of whether hs makes a fix more right.** All four were right, so these bugs cannot tell. One run of each proves nothing of time or tokens either.

**Where hs was in the way**, seen in what the agents did, and each tried again by hand:

1. *Did I break this?* On a right fix, `hs check --changed --within 30` said "18 of 18 reds may be its doing". None was. All four agents settled it in the same way: they
   undid their change and ran the failing tests again. That is work for hs (NS-1169).
2. *An answer too late is none.* `hs check --changed` took 347 specs, some 15 minutes. The agent's own limit ended it, and nothing was said of what had run (NS-1170).
3. *A red that was the machine's.* `hs verify` failed on five specs that pass alone, since they had last run on a loaded machine (NS-1171).

`hs context` was asked three times, at the start, and nothing in the agents' reports leans on it.

## What was wrong with the trial

- The agents read this repository's CLAUDE.md as well, which says that `bun check` checks types. In the adopter's repository it runs every test. One agent started the whole
  suite so, and it slowed both of the second pair: their minutes are left out.
- The bugs were too easy to tell two ways of working apart: one file each, and a report that said where to look.
- hs had no record there of what each spec reads, which a builder who uses it daily has.

## Next

The three findings first, since a second trial would only meet them again. Then bugs whose first fix broke something elsewhere (the adopter's history names such:
a fix that a later commit mends), three runs of each or more, in a session that does not read this repository's instructions, one run at a time.
