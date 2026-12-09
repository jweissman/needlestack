# Pals clusters: spare machines, shared rooms, one invitation

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: design, exploratory, level 4 in the [precedence](../index.md#precedence).
It answers the person's prompt of 2026-12-03:
- "a work-order queue any node can add to and any node can run";
- "put spare machines to work, like deeptest found unblocked machines";
- "mediate all this via pals … 'join this pals cluster?' … pals-first,
  DX-first, user-first, simplicity-first".

It builds only on pieces that exist or are filed: the lobby, the postbox, relays
(NS-130, NS-131), the runner protocol, receipts and postures._

## What a person sees

```
🧭 Steward   joe invited you to the lounge at needlestack.
             join → pals join https://pals.example.com/joe/lounge?t=…   (expires in 24 h)
```

1. **Joining is one command or one click.** You arrive in the room, with joe's
   pals in the tray and yours beside them, as guests.
2. **Your pals come only if you bring them** (`pals join … --with milo`). Guests
   talk in the room; they never read the host's shelf unless the host shares a
   sheet. A guest pal is a visitor, never a resident.
3. **Lending your machine is a separate, explicit yes:**
   `pals lend --for validate,test`. The tray then shows each machine as a small
   house, with its owner and what it's doing: "🏠 riley's mini · running 38
   tests for needlestack". You can stop lending at any time, and running work
   is handed back.

You can hang out without lending anything, and lend without hanging out.

## Work orders are register items, or a named run

Nothing new is invented. There are two kinds:
- **an item** (`hs work NS-12`), which already has an owner, a lane, a gate and a
  receipt;
- **a named run** of a capability at a pinned revision: `hs validate all`,
  `hs test`, `hs measure`.

A queue is just these, offered to the cluster.

## Divide and conquer (the deeptest part)

The first useful split is **test sharding**, because it is safe, mechanical
and pays back at once:
1. The coordinator (needle, or any node running `hs serve`) splits the pins and
   test files of a run into shards, weighted by each file's last duration from
   the readings Haystack already keeps.
2. **Idle nodes are found in the lobby:**
   - presences that say `lending: validate`;
   - not busy;
   - the right checkout, at the right revision or able to fetch it.
3. Each node runs `hs validate SHARD` **in its own checkout, at the pinned
   revision,** under its own posture, and sends back receipts.
4. Receipts merge into one verdict. A node that drops out has its shard given
   to the next idle one.

Then come **agent items across machines**, one lane per machine, landing still
in one place and one at a time (the warden's traffic rule). That waits on the
local edit path (NS-253) and workstations (NS-145).

## What to be careful about

The architecture has a lot of these. The rules:

| Risk | Rule |
| --- | --- |
| an invitation leaks | invitations are scoped (one room), expire, and can be revoked; joining gives presence and words, nothing else |
| a guest's words steer a host's tools | every post from another machine is data; the steward acts only for its own household's people, under its own grants |
| a lent machine runs something unexpected | a node runs only the named capabilities it lends, on a revision it is told, in its own checkout; there is no command string anywhere in the protocol |
| results are forged or stale | receipts carry the node, the revision and the inputs' hash; a verdict cites them; a shard not run at the pinned revision does not count |
| secrets travel | nothing crosses machines but posts, sheets the host chose to share, and receipts |
| a cluster becomes a chore | leaving is one command; a node that disappears is simply skipped; nothing waits on a person's laptop |

## Simplicity first: three steps, each useful alone

| Step | What | Built from |
| --- | --- | --- |
| 1. **Your own machines** | two of your machines on one network share one room, and one lends shards of `hs validate` | the lobby over a relay (NS-131), `hs validate` (built), readings for weights |
| 2. **Friends** | an invitation link; guests and their pals in your room; lending is opt-in per capability | relays (NS-130), invitations (new), the steward as host |
| 3. **Hosted** | a relay at pals.example.com, so nobody configures networking | I-6, needle cloud (held) |

The person's experience stays the room and the tray. Cluster, node, shard and
relay stay inside, and the steward says what happened in a sentence.

## First items

- NS-260: `hs validate --shard K/N`, the deterministic split by file weight.
  This is the unit everything else distributes.
- NS-261: `pals invite` and `pals join`, local network first; a guest's presence
  in the lobby and tray, and posts relayed.
- NS-262: `pals lend --for CAPABILITIES`, a node's offer in the lobby; needle
  hands it shards and merges the receipts.
