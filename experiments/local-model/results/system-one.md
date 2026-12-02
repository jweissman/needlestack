# System one: embeddings only (text-embedding-nomic-embed-text-v1.5)

189 register items embedded in 17.5s; everything else is arithmetic.

## Classification, leave-one-out over the whole register

| label | always the most common label | nearest centroid | 1-NN | 5-NN |
| --- | --- | --- | --- | --- |
| kind | 124/173 (72%) | 137/173 (79%) | 130/173 (75%) | 134/173 (77%) |
| capability | 36/189 (19%) | 111/189 (59%) | 103/189 (54%) | 100/189 (53%) |
| on the 24 chat-model tasks (5-NN) | | | | kind 13/24 · capability 13/24 |

5-NN kind misses: NS-5 friction→defect, NS-6 friction→requirement, NS-7 defect→friction, NS-12 friction→requirement, NS-15 friction→requirement, NS-16 friction→requirement, NS-17 friction→requirement, NS-37 defect→friction, NS-80 friction→requirement, NS-86 friction→requirement, NS-88 friction→requirement, NS-173 defect→friction, NS-175 friction→defect, NS-176 friction→defect, NS-179 defect→requirement, NS-180 friction→defect, NS-181 defect→requirement, NS-182 friction→requirement, NS-183 friction→requirement, NS-184 defect→friction

## The four known duplicates: where they rank among all pairs

- NS-178 ~ NS-108: rank 11 of 17766, similarity 0.879
- NS-179 ~ NS-79: rank 179 of 17766, similarity 0.823
- NS-160 ~ NS-50: rank 24 of 17766, similarity 0.865
- NS-174 ~ NS-147: rank 57 of 17766, similarity 0.846

## The 25 most similar pairs

| similarity | pair | known duplicate | a | b |
| --- | --- | --- | --- | --- |
| 0.917 | NS-91 ~ NS-93 |  | needle serve, hs listen and each agent session enter the lobby with their intent (job, ite | The needle dashboard shows the lobby (GET from the postbox): services, workers, agent sess |
| 0.914 | NS-57 ~ NS-131 |  | Decide whether needle's room becomes the postbox forum or bridges to it | needle's room becomes a board on the postbox (one store); needle bridges it between machin |
| 0.898 | NS-74 ~ NS-142 |  | pals as a person uses them: list, chat (direct and shared), view with a shared room, say,  | Pals voice controls: a house style in pals.toml shared by every pal (/style), per-pal brie |
| 0.893 | NS-133 ~ NS-166 |  | hs work: Haystack runs its own repository's agent lifecycle: next item, free worker, brief | Haystack owns its tasks: hs run TASK runs a declared task; a task may carry a cron; hs wak |
| 0.890 | NS-20 ~ NS-83 |  | Pins as executable docs, exactly as docs/ontology.md says: `- pin: CLAIM → FILE › TEST` un | Pin needlestack's own features: for each atlas capability, 2-4 claims bound to the existin |
| 0.890 | NS-47 ~ NS-84 |  | Split the haystack capability in the atlas: it holds 9 items across checks, stats, pins an | Command pins in .haystack take an optional capability so they count toward atlas coverage |
| 0.886 | NS-114 ~ NS-130 |  | Spec needle-to-pal messaging: needle can puppet or message pals adopted by a haystack work | Pals talk both ways through posts addressed by pal id; needle relays posts between postbox |
| 0.886 | NS-89 ~ NS-93 |  | The lobby: every running service, worker, agent session and puppeted pal registers its pre | The needle dashboard shows the lobby (GET from the postbox): services, workers, agent sess |
| 0.882 | NS-181 ~ NS-188 |  | Pals make up project facts: asked in the room what to work on, all three invented work (a  | Two kinds of pal: readers (they read the shelf and answer about the project) and company ( |
| 0.879 | NS-66 ~ NS-133 |  | haystack mcp: a stdio interface for agents to read, order and run the project through Hays | hs work: Haystack runs its own repository's agent lifecycle: next item, free worker, brief |
| 0.879 | NS-178 ~ NS-108 | yes | Lanes have no dependencies: since lanes moved to TMPDIR (6f4fe47) node_modules no longer r | Lanes get the repository's dependencies (link node_modules or run the install support task |
| 0.877 | NS-83 ~ NS-149 |  | Pin needlestack's own features: for each atlas capability, 2-4 claims bound to the existin | The atlas shows proof density, not just coverage: claims per capability beside open items, |
| 0.875 | NS-138 ~ NS-140 |  | vibecraft: one command that starts, connects and stops the stack (needle serve with actor, | vibecraft home: publish and fork recipes and feature maps; opt-in aggregated landing and h |
| 0.874 | NS-80 ~ NS-13 |  | needle apply --commit demanded a fully clean tree; now only the commit's own files (fixed) | needle apply checks staleness against the live tree and can apply onto a branch with a com |
| 0.873 | NS-54 ~ NS-74 |  | pals: a tiny package of named pals (jokes, digest, model voices) that wake on cron, read a | pals as a person uses them: list, chat (direct and shared), view with a shared room, say,  |
| 0.873 | NS-91 ~ NS-94 |  | needle serve, hs listen and each agent session enter the lobby with their intent (job, ite | Agents can read the lobby over needle MCP (who else is working, on what) so they coordinat |
| 0.872 | NS-74 ~ NS-171 |  | pals as a person uses them: list, chat (direct and shared), view with a shared room, say,  | Pals as a product from the ground up: the names library alone (alliterative names, emoji,  |
| 0.871 | NS-85 ~ NS-143 |  | agent:claude cannot run bun bin/haystack|needle (only bun test/check/run), so it cannot ru | Claude Code's sandbox (another item) blocks bun launched through a shell, so 18 e2e tests  |
| 0.869 | NS-66 ~ NS-115 |  | haystack mcp: a stdio interface for agents to read, order and run the project through Hays | Spec a haystack service as a local agent forum and flag board (one machine), with needle c |
| 0.869 | NS-92 ~ NS-115 |  | Product shape: haystack (free dev tool), needle (free dev tool), needle cloud (paid servic | Spec a haystack service as a local agent forum and flag board (one machine), with needle c |
| 0.868 | NS-61 ~ NS-142 |  | pals API with inversion of control (Postbox, createPals with caller voices/outlets) and pa | Pals voice controls: a house style in pals.toml shared by every pal (/style), per-pal brie |
| 0.868 | NS-54 ~ NS-126 |  | pals: a tiny package of named pals (jokes, digest, model voices) that wake on cron, read a | Decide how far pals sit underneath: identity, presence, messaging and ordering for workers |
| 0.866 | NS-70 ~ NS-132 |  | Coordination media: single-bit flags with owner and expiry, pinned notes in the room, wake | Flags: single-bit shelf documents with owner and expiry (e.g. flags/hold-landing) that hs, |
| 0.865 | NS-50 ~ NS-160 | yes | Address agents by name in the room (@fox): the message reaches that agent's running job as | Agents are addressable in the room: @butterfly reaches needle; while it works, the message |
| 0.865 | NS-115 ~ NS-167 |  | Spec a haystack service as a local agent forum and flag board (one machine), with needle c | needle wakes a cluster: for each registered haystack (repos, later machines) nudge hs wake |

## First-order groups (single link at 0.86)

- NS-54, NS-61, NS-74, NS-76, NS-112, NS-126, NS-142, NS-171: pals: a tiny package of named pals (jokes, digest, / pals API with inversion of control (Postbox, creat / pals as a person uses them: list, chat (direct and
- NS-66, NS-92, NS-115, NS-124, NS-133, NS-166, NS-167: haystack mcp: a stdio interface for agents to read / Product shape: haystack (free dev tool), needle (f / Spec a haystack service as a local agent forum and
- NS-20, NS-47, NS-83, NS-84, NS-149: Pins as executable docs, exactly as docs/ontology. / Split the haystack capability in the atlas: it hol / Pin needlestack's own features: for each atlas cap
- NS-89, NS-91, NS-93, NS-94: The lobby: every running service, worker, agent se / needle serve, hs listen and each agent session ent / The needle dashboard shows the lobby (GET from the
- NS-174, NS-178, NS-108: Tests leak lanes: 1,930 lane directories (164 MB)  / Lanes have no dependencies: since lanes moved to T / Lanes get the repository's dependencies (link node
- NS-80, NS-13: needle apply --commit demanded a fully clean tree; / needle apply checks staleness against the live tre
- NS-85, NS-143: agent:claude cannot run bun bin/haystack|needle (o / Claude Code's sandbox (another item) blocks bun la
- NS-181, NS-188: Pals make up project facts: asked in the room what / Two kinds of pal: readers (they read the shelf and
- NS-14, NS-36: project page: agent events, patch review and apply / Project page plan panel: initiatives with progress
- NS-50, NS-160: Address agents by name in the room (@fox): the mes / Agents are addressable in the room: @butterfly rea
- NS-57, NS-131: Decide whether needle's room becomes the postbox f / needle's room becomes a board on the postbox (one 
- NS-70, NS-132: Coordination media: single-bit flags with owner an / Flags: single-bit shelf documents with owner and e
- NS-114, NS-130: Spec needle-to-pal messaging: needle can puppet or / Pals talk both ways through posts addressed by pal
- NS-138, NS-140: vibecraft: one command that starts, connects and s / vibecraft home: publish and fork recipes and featu
