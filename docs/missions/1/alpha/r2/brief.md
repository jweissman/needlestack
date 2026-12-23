---
goal: "The backlog holds only what we mean to do, and hs can say how old it is and how fast it moves"
targets:
  - "lint"
  - "pins"
  - "ratchets"
  - "boundaries"
  - "register: no open P0"
  - "register: no open defect in landing"
  - "register: no open defect in adopt"
  - "register: no open P1 in adopt"
  - "register: no open in scope"
epics: []
initiatives: []
target: 2027-01-19
scope: "id in (NS-745, NS-67, NS-746, NS-149, NS-84, NS-294, NS-100, NS-27, NS-121, NS-301, NS-250, NS-396, NS-673, NS-754, NS-756, NS-757, NS-758, NS-759, NS-760, NS-747, NS-762, NS-763, NS-764, NS-765)"
---

# m1-alpha-r2 (steady-heron): backlog burndown

**Why.** 26 items were held "until m1 holds", many about things we have since retired. Each planning reads them again. And hs could not
say how old its own or Kyrie's open items are, which is the first thing a burndown needs to know.

**Done looks like.**

- Every item in scope is closed: done, or refused with a reason.
- Nothing is held without a date or an event that ends the hold ([decision](../../../../decisions/2026-12-23-backlog-burndown.md)).
- `hs stats register` gives an age, or a bound on it, for every open item that git can date, here and on Kyrie's clone; and the rates of opening and closing.
- The words hs prints explain themselves: every command and idea it names exists and has a page.

**Not in scope.** New directions (the local app NS-461, the editor extension NS-443), outside trials (NS-310), and making hs's check required
on Kyrie (NS-334), which is the Kyrie lead's decision.

**Widened 2026-12-23** by the coherence review's findings and by readiness (NS-764), which the owner asked for: they are about the same goal, that what hs says is so.
