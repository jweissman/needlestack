# Magpie buglist

Status carries its own history: the state first, then the evidence.

| ID | What | Status | Pri | Capability |
|----|------|--------|-----|------------|
| MG-1 | Roads loop when a town names itself | open (2026-11-20): acceptance: a road from a town to itself is empty | P1 | travel.road |
| MG-2 | Ferries forget the port name | **fixed**: proved by test/route.test.ts | P2 | travel.sea |
| MG-3 | Travel times drift on long trips | open · progress: half the legs are timed | P2 | travel |
| MG-4 | Old map tiles flicker | fixed: replaced the tile cache | high | page-ui |
| MG-5 | Saved routes vanish after an upgrade | wontfix: routes are rebuilt on load | medium | travel |
| PG-1 | Page title wraps on narrow screens | _open_: being looked at | P3 | page-ui |
| SS-1 | Sea shanty plays twice | closed | low | sound |
