# UI concepts: haystack-web and needle

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: sketch, level 4 in the [precedence](../index.md#precedence). Drawn as
three boards on a design canvas: haystack-web (one repository), needle (the
operator), and the `.hs` console with a needle play. The canvas is the
director's (private until shared); this note says what the boards mean so it
stands on its own._

## The principles the boards follow

1. **The ideas lead.** The first screen of haystack-web shows the meter, then
   the checks *by idea*:
   - pins (claims that still hold);
   - ratchets (held, with readings);
   - boundaries (crossings, by module);
   - measures (with trends);
   - gates (verdicts).

   They come before any list of items.
2. **Every number is a link to its rows.** It's the gists' rule for gold: a
   verdict cites its facts. Clicking "23 crossings" lists the imports, and
   clicking a defect score lists the items that weigh most.
3. **Nothing is stored in the page.** haystack-web is a view of the Markdown and
   git, served by a warm `hs serve` (NS-252). An edit made on the page is a
   patch shown before it is written, as with `--apply`.
4. **needle's first screen is the fleet,** not one repository: health, the three
   facets, posture, agents at work and the next item, side by side. Posture is
   shown on every row, because it decides what needle may do there.
5. **What waits for a person is its own column:**
   - patches to land or send back, each with its gates, its judge and whether
     a test changed;
   - decisions blocking agent work (from the guru's critical paths).
6. **Evolution is visible:** each cycle's variants, ranked, with the best
   worktree one click away and "promote its genes" as an explicit act.
7. **Plays are a timeline,** with a dry run of the week before anything runs.
8. **One face speaks.** Plays and digests report through the steward, in the
   room and on Slack.

## The boards

| Board | Shows |
| --- | --- |
| haystack-web | header with the revision · the meter, its three parts, the doctor with an ask box · the checks by idea · the sprint by stream, with "cycle the sprint" |
| needle | the fleet table · the evolution cycle · waiting for you (patches, decisions) · plays this week |
| console | `hs repl` with the gists' questions as one-line expressions · a needle play and its dry run · the steward |

Numbers on the boards are needlestack's real readings on 2026-12-03 where they
are known. Placeholders in brackets mark what a run has not produced yet.

## Next

- **The pals page** already draws the room's view model (`/api/view`).
  haystack-web can take the same route: a view model per page, drawn by the
  terminal and the browser alike.
- **The order to build:**
  1. the meter and checks page (read-only, from `hs serve`);
  2. the fleet table;
  3. the review column, which replaces `needle patch` and `needle apply` for a
     person.
