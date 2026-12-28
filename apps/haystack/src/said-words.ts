// What the words of our own reports mean: the states, kinds and verdicts a program's list holds, each once and typed by that list, so that a new one has no
// build until it is said here (NS-952). The states of hs readiness are in readiness.ts, and the nouns in gloss.ts.

import type { State as Affected } from "./assess.ts";
import type { Did } from "./check.ts";
import type { EffState } from "./epics.ts";
import type { Outcome } from "./evidence.ts";
import type { RatchetStatus } from "./ratchet-verdict.ts";
import type { Role } from "./facets.ts";
import type { QueueState } from "./landing-queue.ts";
import type { TrunkState } from "./landing-trunk.ts";
import type { Known } from "./proofs.ts";

/** Those of register.ts, whose lists are plain strings: the test walks them. */
type Kind = "initiative" | "defect" | "friction" | "requirement" | "direction" | "support" | "feature" | "debt";
type Said = Known["state"] | Affected | Did | EffState | Outcome | RatchetStatus | Role | QueueState | TrunkState | Kind | "stale" | "reference" | "runner" | "vouched";

/** Each: what it means, and the command that shows it. */
export const SAID_WORDS: Record<Said, [means: string, see: string]> = {
  // A spec, a claim, a check.
  proved: ["its test passed, and nothing it read has changed since", "hs proofs"],
  passed: ["it ran here, and passed", "hs check"],
  failed: ["it ran, and did not pass; of a landing: it did not land, and the reason is beside it", "hs proofs"],
  "must run": ["what it read has changed since it last passed, or it never ran here, or hs cannot see all it uses", "hs proofs"],
  "not run": ["nobody has run it on the files as they are, so whether it holds is not known", "hs assess"],
  left: ["it did not fit the time that --within gave: not run, and never called a pass", "hs check --within 60"],
  gone: ["the file that a claim names as its proof is not there", "hs pins"],
  "not ours": ["a file bun does not run: the repository's own runner proves it", "hs check"],
  quarantined: ["the spec is held out of the suite on purpose (test/quarantine.json, or [pins] quarantine), so what it proves does not hold", "hs pins"],
  holds: ["what was asked of it is so, on the files as they are", "hs verify"],
  fails: ["what was asked of it is not so", "hs verify"],
  unknown: ["it was not measured, or could not be: neither a pass nor a failure", "hs verify"],
  stale: ["taken at other files than these: true then, and it proves nothing now", "hs pins --run"],
  reference: ["the test that a claim names is there, and has not run on these files", "hs pins --run"],
  runner: ["the test that a claim names ran on these files, and passed", "hs pins"],
  vouched: ["the repository's own program says so, and hs takes its word", "hs verify"],
  // A number that is held.
  improved: ["the number is better than the one it is held to; hs ratchets --update holds it there", "hs ratchets"],
  regressed: ["the number is worse than the one it is held to", "hs ratchets"],
  unbaselined: ["there is no number to hold it to yet; hs ratchets --update writes the first", "hs ratchets"],
  observed: ["a number that is shown and held to nothing", "hs ratchets"],
  error: ["the command that measures it did not give a number", "hs ratchets"],
  // An item.
  open: ["work that is neither done nor set aside; begun work is open too", "hs register --state open"],
  active: ["open, and somebody has begun it", "hs register --state active"],
  held: ["set aside on purpose, with a reason; not counted as open work", "hs register --state held"],
  closed: ["done, or refused with a reason", "hs register --state closed"],
  defect: ["something that is wrong: what it does is not what it claims", "hs defects list"],
  friction: ["it works, and it cost somebody time", "hs register --kind friction"],
  debt: ["what slows the work down, though nothing is broken", "hs readiness debt"],
  requirement: ["something it must do", "hs register --kind requirement"],
  feature: ["something it should do", "hs features list"],
  direction: ["a question or a course that somebody must rule on", "hs decide"],
  support: ["work on the tools the project is built with", "hs register --kind support"],
  initiative: ["a number to move a little each sprint", "hs sprint initiatives"],
  observation: ["something that was seen, and nobody has said it is work", "hs stats register"],
  candidate: ["work that could be done, and nobody has taken it on yet", "hs stats register"],
  commitment: ["work that is taken on: begun, or in the running sprint", "hs stats register"],
  // A landing, and the trunk.
  queued: ["it waits its turn to land", "hs landing"],
  gating: ["its checks are running, on top of the trunk", "hs landing"],
  landing: ["it passed, and is being put on the trunk", "hs landing"],
  "waiting-for-ci": ["it is on the trunk here, and CI has not answered", "hs landing"],
  landed: ["it is on the trunk", "hs landing history"],
  "remote-red": ["it landed, and CI failed: the queue stops until a person acts", "hs landing"],
  unpublished: ["it landed here, and the trunk was not pushed", "hs landing"],
  retired: ["given up on purpose, with a reason", "hs landing --all"],
  green: ["the trunk's checks passed", "hs repo trunk"],
  red: ["the trunk's checks failed", "hs repo trunk"],
};

/** What a word means, however it is joined: must run, must-run. */
export const saidWord = (word: string): [means: string, see: string] | undefined => {
  const key = [word, word.replace(/-/g, " "), word.replace(/ /g, "-")].find((w) => Object.hasOwn(SAID_WORDS, w));
  return key === undefined ? undefined : SAID_WORDS[key as Said];
};
