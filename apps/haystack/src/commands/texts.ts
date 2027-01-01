// The two hand-written pages: the journey for someone who has just arrived, and the ideas (NS-295 keeps them as
// prose; every other page is generated from the registry).

// The short help: the journey in order, for someone who has just arrived. `hs help all` is everything.
export const START = `hs — the evidence for what your repository claims, from the files it already has

  first     hs stats                where things stand: open work, flow, the last gates (reads only)
            hs init                 what hs found here: one register, your tasks, CI (--apply keeps it, wires hs verify in)
            hs verify               the cheap first gate: register, pins, ratchets, boundaries (CI runs this first)
  then      hs register             the register in its own words (show · add · set; dry run unless --apply)
            hs atlas --items        the feature map, and the claims that prove it (pins)
            hs ratchets             numbers that may only get better (hs ratchets add NAME --command CMD)
            hs readiness            what of the feature map is ready, capability by capability
            hs ci --base main       the pull request comment: touched pins, ratchet deltas, items
  any day   hs note "…"             write anything down
            hs show NAME            look at an item, a file, a lane, a decision, anything with a name; hs set ID --state done changes an item (--apply writes)
            hs show NAME            an entry on an item, an epic, a capability or a word of ours
            hs bug "…"              say what is wrong; hs feature "…" says what it should do (an item in the register)
            hs decide "…"           write a decision down, and why (--because "…"; --apply keeps it)

  hs help ideas explains register, pin, ratchet, boundary, measure, gate and task.
  hs help is what you can ask and do, on one screen; hs help COMMAND is a page, hs help all every command.
  Docs: docs/adopt.md (an existing repository), docs/haystack/README.md.`;

/** Words hs prints that are ideas and not commands (NS-744): `hs help WORD`, `hs WORD help` and `hs WORD --help` explain each. */
export const TOPICS: Record<string, string> = {
  pin: `pin — a claim bound to the test that proves it

  written   in the atlas, under the capability it is about:
              - \`basket\` The basket
                - pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off
            the claim, an arrow, the test's file, a ›, and the test's name as its runner prints it; -> does for the arrow
  items     (A-12) at the end of the claim says which items it closes
  fails     hs verify, when the test is gone or switched off; hs check runs it
  see       hs atlas NAME shows a capability's`,
  stays: `the process that stays — hs answers sooner when what it read is kept

  what      asked twice within ten minutes, hs leaves one process running, for you alone and for every repository and
            working tree; it answers what only reads, in a third to a half of the time on a large repository
  old?      never on purpose: it looks at the files and at git before each answer, and hs without it says the same;
            what writes, or runs a command of the repository, is done by the hs you typed
  holds     some 100 MB; no port, a socket in your own temporary folder that only you can open; of files it
            writes what any hs does, its own caches under .git, and none of yours
  ends      with hs stay stop; else after half an hour without a question, or when hs is updated
  off       HAYSTACK_STAYS=0 in the environment; =1 turns it on where it is off: in CI, and in a checkout of hs
  whose     an hs that bun installed, and the binaries of install.sh on Linux and macOS
  sure?     a wrong answer is a bug: ask again with HAYSTACK_STAYS=0, and report where the two differ`,
  cold: `cold tests — can someone who has never seen this project do a task in it?

  what      an agent that knows nothing of the project gets one task (a journey) in a fresh copy,
            such as "set hs up here from the README alone"; checks score what it left behind, 0 to 1
  why       the people who built a thing cannot tell whether it explains itself
  declare   in .haystack:
              [cold.first-hour]
              prompt = "You have never used this. Read the README and make the tests pass."
              criteria = ["file .haystack", "contains README.md Usage", "hs verify"]
  run       hs starts no agents: run one yourself, check the criteria, and write docs/cold/first-hour/DATE.json:
              { "regime": "first-hour", "at": "2026-01-31T10:00:00Z", "revision": "abc1234", "profile": "who tried",
                "score": 0.67, "minutes": 4, "commands": [], "said": "its last words",
                "criteria": [{ "criterion": "hs verify", "kind": "check", "value": 1, "why": "exit 0" }] }
  passes    two of its last three tries score 0.8 or more, and all three are from the last 21 days
  read by   hs readiness (its newcomers line) and a gate's rule: cold >= 0.8
  docs      docs/haystack/cold.md`,
  debt: `debt — what slows the work down, though nothing is broken

  record    hs register add --kind debt --what "two parsers read the same table" --apply
  list      hs register --kind debt --state open
  measured  a ratchet holds a number that may only get better: hs ratchets add NAME --command CMD
  read by   hs readiness debt: debt items, numbers held in checked-in baselines, slipped ratchets;
            it says "not tracked" only where no item was ever debt and no file holds a number`,
  defects: `defect — something that is wrong: what it does is not what it claims

  record    hs bug "what you ran, and what it printed"   (--pri P1 where it cannot wait)
  list      hs defects list (open ones, one a line); hs defects count
  read by   hs readiness (an open P0 or P1 makes its capability urgent) and gates such as "register: no open defect in CAPABILITY"
  near      friction: it works, and it cost you time (--kind friction, where the register has that kind)`,
  features: `feature — something it should do

  record    hs feature "what it should do"
  list      hs features list (open ones, one a line); hs features count
  proven    by a pin: a claim in the atlas bound to the test that proves it (hs help pin)
  read by   hs readiness: whether what a capability was asked for is delivered, and its pins hold`,
  capability: `capability — one thing the product can do, a line of the feature map (the atlas)

  see       hs atlas
  used by   items (--capability NAME), and pins, which prove what is claimed under it`,
  states: `states — where a capability stands in hs readiness; the first that fits

  failing    a test it relies on is missing or does not pass (a pin of it does not hold: hs help pin)
  urgent     a P0 or P1 defect is open in it; it may well work for all that
  quiet      nothing is asked of it: no item names it
  unstarted  items ask for it, and none is built
  partial    something is built, and something asked for is still open
  untested   all of it is built, but no test is tied to it, or how it did is not known
  ready      all of it is built, and no test it relies on is known to fail (hs readiness NAME says which ran)
  see        hs readiness capabilities · hs readiness urgent`,
  evidence: `evidence — what a check saw, kept with the revision it saw it at

  see       hs proofs, hs gate NAME
  rule      it speaks for the revision and machine it was taken at; what was not measured is "unknown", never a pass`,
  task: `task — one of your own commands by name, run the same by people, CI and agents

  declare   [support.test] in .haystack, with its command
  run       hs test, or hs run repo:test
  see       hs support`,
  item: `item — one thing that is wrong or wanted: a row of the register, with an id

  add       hs register add --what "what you want, or what is wrong" --apply
  see       hs show ID; hs context ID before work on it
  states    open, active, held, closed; closed may mean done, or refused with a reason (wontfix, duplicate)
  kinds     defect, friction, debt, requirement, feature, direction, or your register's own`,
  claim: `claim — one sentence that says what the product does, under a capability of the atlas

  see       hs atlas --items
  held by   a pin: the claim, and the test that proves it (hs help pin)`,
  proof: `proof — why a claim may be believed: the test a pin names, passed at these files

  see       hs pins; hs proofs (what each spec read, so an unchanged one need not run again)
  says      ran and passed here · by reference (the test is there, and has not run here) · recorded elsewhere, by a provider`,
  receipt: `receipt — what one run did, kept: the command, the revision, the result, how long, and why it failed

  see       hs support NAME --last (a task) · hs landing history (landings) · the last line of a check
  kept in   .git/haystack, on this machine alone (hs state)`,
  trunk: `trunk — the branch that work lands on (main, unless [land] says another)

  see       hs repo trunk (is its CI green?)
  moved by  hs land, which checks a lane on top of it first, and hs repo push, which sends it to its remote`,
  batch: `batch — changes that land together: stacked on the trunk and checked once

  make      hs land LANE LANE, or hs landing enqueue REF REF --batch --apply
  see       hs landing batches (which could go together)
  fails     hs finds the one to blame, and lands the others`,
  epic: `epic — a large piece of work: an item that others belong to, or [epic.NAME] in .haystack, which picks items by a rule

  see       hs register epics`,
  stream: `stream — a line of work that a sprint draws from: [stream.NAME] in .haystack picks its items by a rule

  see       hs register streams; hs sprint STREAM`,
  initiative: `initiative — a number to move a little each sprint, such as "2 percent fewer long files"

  declare   [initiative.NAME] in .haystack, with a measure and per_sprint
  see       hs sprint initiatives
  misses    two sprints running count as debt`,
  baseline: `baseline — the number or the list that a ratchet or a boundary is held to, in a file you commit

  see       hs ratchets --baselines
  moves     only the better way: hs ratchets --update; the other way takes a person (hs land --accept-config)`,
  held: `held — set aside on purpose, with a reason; not counted as open work

  set       hs set ID --state held --reason "why" --apply
  see       hs register --state held`,
  census: `census — the ids there have been (items, capabilities, pins), so that one that goes missing is noticed

  kept in   ratchets/identities.json, or where .haystack says
  retire    take the id out of that file, in the change that removes the thing`,
  slot: `slot — a turn to run something heavy: one at a time on a machine, so that two test suites do not slow each other

  see       hs support slots (who has it)
  declare   heavy = true beside a task in .haystack; slots = 2 under [machine] for a machine that can take two`,
};
/** Other spellings of a topic. */
const SAME: Record<string, string> = { broken: "states", failing: "states", urgent: "states", quiet: "states", unstarted: "states", unbegun: "states", partial: "states", untested: "states", unproven: "states", ready: "states", newcomer: "cold", "cold-test": "cold", "cold-tests": "cold", newcomers: "cold", capabilities: "capability", tasks: "task", items: "item", claims: "claim", proven: "proof", receipts: "receipt", main: "trunk", batches: "batch", baselines: "baseline", slots: "slot" };
export const topicOf = (word: string): string | undefined => TOPICS[SAME[word] ?? word];

/** What one of the ideas is, in the words of hs help ideas: pin, ratchet, gate. */
export const ideaOf = (word: string): string | undefined => IDEAS.split("\n").map((l) => /^ {2}(\S+) {2,}(.+?) +hs [a-z]/.exec(l)).find((m) => m?.[1] === word)?.[2];

export const IDEAS = `hs — the ideas, each checkable, each useful alone (docs/ontology.md)

  register   one list of what is wrong and wanted, a Markdown table in your words     hs register · hs lint
  pin        a claim bound to the test that proves it, under a capability in the atlas hs verify · hs pins --run
               - pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off
  ratchet    a number that may only move one way from its baseline; at zero, a rule   hs verify · hs ratchets NAME --update
               kinds: count (TODOs) · floor (passing tests) · size (longest file) · existence (0 console.log)
  boundary   which modules may import which; no cycles; known crossings only shrink   hs boundaries [--adopt]
  measure    a number with history, watched and not judged                            hs measure · hs measure NAME --trend
  gate       a named policy over all of these, the same locally and in CI             hs gate NAME
  task       your own commands by name, run alike by people, CI and agents            hs test · hs land X

  Words, not commands: hs help item · claim · proof · evidence · receipt · capability · defects · features · debt · task
                       hs help trunk · batch · epic · stream · initiative · baseline · census · slot · cold

  Built on them: hs readiness (the feature map, debt, newcomers) · hs kanban · hs sprint · hs doctor · hs register paths · hs tutor
  Adopt one rung at a time: hs init → verify in CI → a ratchet → pins → a boundary → a gate → sprints (hs tutor says which)`;
