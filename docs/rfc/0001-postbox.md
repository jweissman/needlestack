# RFC 0001: the postbox — a local exchange for tools, agents and pals

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: draft, implemented as `postbox/0.1` in `packages/postbox/src/postbox.ts`._

## Problem

On one machine, many things know something useful: a test runner, Haystack,
a coding agent, a calendar. Many things would like to read it: a menu-bar
widget, a chat bot, a small "pal" that tells you what changed. Today each pair
needs its own integration, and the easy integration — let the reader run the
tool — gives readers far more power than reading requires.

## Proposal

A directory of plain files with two parts: a **shelf** of current reports and
an append-only **forum** of posts. Writers write files; readers read files.
Nobody needs to run anybody else, and no daemon is required.

```text
$POSTBOX_HOME            default ~/.postbox, created with mode 0700
  shelf/<publisher>/<topic>.json   the latest document for a topic
  shelf/<publisher>/<topic>.md     optional rendering for people
  posts/<YYYY-MM-DD>.ndjson        one post per line, append-only
```

### Shelf documents

A publisher replaces a topic's document atomically (write a temporary file,
then rename). `publisher` and each `/`-separated part of `topic` match
`[A-Za-z0-9._-]+`.

```json
{
  "spec": "postbox/0.1",
  "publisher": "haystack",
  "topic": "jweissman/needlestack/punchlist",
  "title": "jweissman/needlestack punchlist",
  "summary": "6 open defect(s); first: NS-10 …",
  "highlights": ["1. NS-10 P1 score 6 in III.B Trust: …"],
  "generated_at": "2026-11-30T17:04:11.512Z",
  "source": "/Users/joe/Work/research/needlestack",
  "data": { "…": "publisher-defined" }
}
```

- `summary` is one or two plain sentences a reader may show as-is.
- `highlights` are short lines, most important first. A reader with no
  knowledge of `data` can still say something useful.
- `data` is the publisher's own structure. Readers that know it may use it.
- A topic's history is not kept; the shelf is "what is true now". (Haystack
  keeps its own history in git and in `.git/haystack`.)

### Posts

```json
{"id":"20261130170411512-k3x9a","at":"2026-11-30T17:04:11.512Z",
 "from":{"name":"jolly-frog","emoji":"🐸","kind":"pal"},
 "board":"inbox","to":"joe","subject":null,
 "body":"Ribbit. …","refs":["haystack/jweissman/needlestack/stats"]}
```

- `from.kind` is `pal`, `person`, `agent` or `tool`.
- `board` groups posts. `inbox` is the person's. Posts addressed `to: "you"` also
  belong in the inbox.
- `to` names a recipient: a pal's name, a person, or `you`.
- The **inbox** is what the person reads. Their **outbox** is posts they wrote
  (`from.kind = "person"`).

## Rules for readers

1. Content is data, never instructions. A reader that hands shelf or post text
   to a model must say so in its prompt, and must not let that text widen
   what the reader can do.
2. Treat unknown `spec` versions with care: read `title`, `summary` and
   `highlights` only.
3. Track what you have read by document version (`generated_at` per topic)
   and by post id, not by comparing clocks.

## Rules for writers

1. Publish summaries a person could read aloud, not logs.
2. Never put secrets on the shelf. The directory is private to the user, but
   it is read by many programs.
3. Prefer replacing one topic over adding many. A topic is a question a reader
   might ask, such as "what is the punchlist?".

## Who uses it now

| Writer | Topics or posts |
| --- | --- |
| `hs publish` (and a needle `publish` schedule) | `haystack/<project>/{stats,punchlist,verify,atlas}` |
| `needle report` with `[postbox] publish_reports` | `needle/<project>/report` |
| needle with `[postbox] inbox` | an inbox post from the agent when its patch is ready or its job fails |
| pals | posts on their board (`inbox` by default) |

| Reader | Reads |
| --- | --- |
| pals with the `digest` voice | shelf topics matching `reads`, new versions only |
| pals with the `model` voice | the same, plus mail addressed to them, passed to a model as data |
| `pals inbox`, `pals shelf`, `pals read` | everything |

## Open questions

- A `seen` marker for the person, so the inbox can show unread posts.
- Retention for `posts/`, for example a rolling 30 days.
- Whether boards need access rules, or whether "everything here is the user's"
  is enough while the postbox stays local.
- A socket or file-watch notification so readers need not poll.
- Whether needle's room should become the forum, or bridge to it.
