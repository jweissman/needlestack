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
            hs health               where things stand, by part: defects, features, debt, newcomers
            hs ci --base main       the pull request comment: touched pins, ratchet deltas, items

  hs ideas explains register, pin, ratchet, boundary, measure, gate and task.
  hs help all lists every command by group (core, workflow, people, agents, plumbing); hs help COMMAND is its page.
  Docs: docs/adopt.md (an existing repository), docs/haystack.md.`;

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

  Built on them: hs health (defects, features, debt) · hs kanban · hs sprint · hs doctor · hs guru · hs tutor
  Adopt one rung at a time: hs init → verify in CI → a ratchet → pins → a boundary → a gate → sprints (hs tutor says which)`;
