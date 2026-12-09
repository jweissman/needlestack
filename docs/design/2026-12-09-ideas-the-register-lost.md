# Ideas the register lost

> Status: review, 2026-12-09 (NS-386). Input, not a decision. Nothing here is filed; a person triages.

The three Haystack gists and the older reviews were read for ideas that are about hs, still wanted, and have no
open, held, closed or retired item in [the register](../register.md) (searched by keyword and by id). Ideas that
are already there (pin kinds NS-210, human acceptance NS-250, the cheapest test plan NS-211, evidence health NS-212,
the medallion layers NS-252, drifted baselines NS-290, grounded judges NS-266, offboarding NS-306, the merge driver
NS-95) are left out. Sources: [the gists review](2026-12-03-haystack-and-the-gists.md),
[retro and the waist](../decisions/2026-12-04-retro-and-the-waist.md),
[architecture review](2026-12-07-architecture-review.md), [maturity](2026-12-04-haystack-maturity.md) and
[blind spots](2026-12-03-blind-spots.md). Needle- and pals-only ideas (quiet hours, a cost budget across pals) are frozen and omitted.

| # | Idea | Source | Nearest items |
| --- | --- | --- | --- |
| 1 | Each journey hs claims (adopt, read, enforce one standard, delegate one defect) has a named cold regime, and its bar blocks a release | blind spots 1; maturity phase 3 | NS-305, NS-310, NS-275 |
| 2 | A second human in a journey: two people editing the register and atlas at once, a review queue shared between them, and who may change what | retro negative space 6; blind spots 2 | NS-95 (closed), NS-310 |
| 3 | Health is calibrated against an outside reading (cold results, a person's judgement of "healthy") and its formula is versioned, so a change of weights is visible | blind spots 5 | NS-303, NS-305 |
| 4 | A stale-capability check: a capability whose code changed while its pins and tests did not, so pins that decay into documentation are seen | blind spots 4; gists review (pin kinds) | NS-306 (churn measure), NS-300, NS-210 |
| 5 | The first line of `hs stats` on an unconfigured repository names README claims that no longer have a test, and one command to fix the first | blind spots, "the pull factor" | NS-170, NS-267, NS-212 |
| 6 | Release questions from the gists' server: what blocks the release, and which one proof retires the most risk | gists review, owed 4 | NS-212, NS-211 (superseded), NS-370 |
| 7 | A verify receipt keeps the tally, and per-pin observations live only in `evidence/verify.json` (73 KB receipts, mostly one observation per pin) | architecture review, debt 6 | NS-296, NS-297 |
| 8 | Health has two paths (verify's evidence at a clean HEAD, the sources when dirty); a test holds them to the same answer, and the source path retires when verify runs on every commit | architecture review, debt 7 | NS-296, NS-303 |
| 9 | Reports as filters over the register's objects (open items with no owner, no recent evidence or no executable path) rather than a new command each | gists review, owed 5 | NS-212, NS-120 (merged), NS-251 (retired) |
| 10 | Bulk removal of lanes whose items are closed, as one explicit, confirmed command that keeps the `lane/*` branches | retro housecleaning (37 stale lanes) | NS-257 (held), NS-145 |
