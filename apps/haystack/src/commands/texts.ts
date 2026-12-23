// The two hand-written pages: the journey for someone who has just arrived, and the ideas (NS-295 keeps them as
// prose; every other page is generated from the registry).

// The short help: the journey in order, for someone who has just arrived. `hs help all` is everything.
export const START = `hs — the evidence for what your repository claims, from the files it already has

  first     hs stats                where things stand: open work, flow, the last gates (reads only)
            hs init                 what hs found here: one register, your tasks, CI (--apply keeps it, wires hs verify in)
            hs verify               the cheap first gate: register, pins, ratchets, boundaries (CI runs this first)
  then      hs register             the register in its own words (show · add · set; dry run unless --apply)
            hs atlas --items        the feature map, and the claims that prove it (pins)
            hs ratchets             numbers that may only get better (hs ratchet add NAME --command CMD)
            hs stats health         where things stand, by part: defects, features, debt, newcomers
            hs ci --base main       the pull request comment: touched pins, ratchet deltas, items

  hs ideas explains register, pin, ratchet, boundary, measure, gate and task.
  hs help lists the porcelain, then every command by group; hs help COMMAND is its page.
  Docs: docs/adopt.md (an existing repository), docs/haystack/README.md.`;

/** Words hs prints that are ideas and not commands (NS-744): `hs help WORD`, `hs WORD help` and `hs WORD --help` explain each. */
export const TOPICS: Record<string, string> = {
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
  read by   hs health (the newcomers part) and a gate's rule: cold >= 0.8
  docs      docs/haystack/cold.md`,
  debt: `debt — what slows the work down, though nothing is broken

  record    hs register add --kind debt --what "two parsers read the same table" --apply
  list      hs register --kind debt --state open
  measured  a ratchet holds a number that may only get better: hs ratchet add NAME --command CMD
  read by   hs health: open debt items, slipped ratchets, more than ten untriaged notes;
            with no debt ever recorded it says "not tracked" and leaves debt out of the number`,
  defect: `defect — something that is wrong: what it does is not what it claims

  record    hs register add --kind defect --pri P1 --what "what you ran, and what it printed" --apply
  list      hs register --kind defect --state open
  read by   hs health (weighted by priority) and gates such as "register: no open defect in CAPABILITY"
  near      friction: it works, and it cost you time (--kind friction, where the register has that kind)`,
  feature: `feature — something it should do

  record    hs register add --kind feature --what "what it should do" --apply
  proven    by a pin: a claim in the atlas bound to the test that proves it (hs help pin)
  read by   hs health: how much of what is taken on is delivered, and how many pins hold`,
  capability: `capability — one thing the product can do, a line of the feature map (the atlas)

  see       hs atlas
  used by   items (--capability NAME), and pins, which prove what is claimed under it`,
  evidence: `evidence — what a check saw, kept with the revision it saw it at

  see       hs proofs, hs gate NAME
  rule      it speaks for the revision and machine it was taken at; what was not measured is "unknown", never a pass`,
  task: `task — one of your own commands by name, run the same by people, CI and agents

  declare   [support.test] in .haystack, with its command
  run       hs test, or hs run repo:test
  see       hs support`,
};
/** Other spellings of a topic. */
const SAME: Record<string, string> = { newcomer: "cold", "cold-test": "cold", "cold-tests": "cold", defects: "defect", features: "feature", newcomers: "cold", capabilities: "capability", tasks: "task" };
export const topicOf = (word: string): string | undefined => TOPICS[SAME[word] ?? word];

export const IDEAS = `hs — the ideas, each checkable, each useful alone (docs/ontology.md)

  register   one list of what is wrong and wanted, a Markdown table in your words     hs register · hs lint
  pin        a claim bound to the test that proves it, under a capability in the atlas hs verify · hs pins --run
               - pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off
  ratchet    a number that may only move one way from its baseline; at zero, a rule   hs verify · hs ratchet NAME --update
               kinds: count (TODOs) · floor (passing tests) · size (longest file) · existence (0 console.log)
  boundary   which modules may import which; no cycles; known crossings only shrink   hs boundaries [--adopt]
  measure    a number with history, watched and not judged                            hs measure · hs trend NAME
  gate       a named policy over all of these, the same locally and in CI             hs gate NAME
  task       your own commands by name, run alike by people, CI and agents            hs test · hs land X

  Words, not commands: hs help cold · debt · defect · feature · capability · evidence · task

  Built on them: hs stats health (defects, features, debt, newcomers) · hs kanban · hs sprint · hs doctor · hs guru · hs tutor
  Adopt one rung at a time: hs init → verify in CI → a ratchet → pins → a boundary → a gate → sprints (hs tutor says which)`;
