// pals — the public API.
//
// Inversion of control: pals knows nothing about needle or Haystack. Callers
// hand it what it needs — where the postbox lives, what time it is, extra
// voices, extra outlets — and get back a small object to use.
//
//   import { createPals, Postbox } from "apps/pals/src/index.ts";
//   const pals = createPals({ voices: { standup: myVoice }, outlets: { matrix: myOutlet } });
//   pals.box.publish({ publisher: "ci", topic: "main/build", title: "Build", summary: "green" });
//   const frog = pals.adopt({ animal: "frog", voice: "jokes" });
//   const reply = await pals.talk(frog.name, "hello", { name: "joe" });

export { ADJECTIVES, ANIMALS, displayWidth, gap, matches, mintName, nameWithAnimal, padTo, paint, who, type Named } from "../../../packages/postbox/src/names.ts";
export { isDue, matches as cronMatches, nextAfter, parseCron } from "../../../packages/postbox/src/cron.ts";
export { Postbox, SPEC, type Author, type Post, type ShelfDoc } from "../../../packages/postbox/src/postbox.ts";
export { candidates, discover, doctor, pickModel, probe, type Doctor, type Probe } from "./local.ts";
export { createPals, type Defaults, type Delivery, type Outlet, type OutletFn, type Pal, type Pals, type PalsOptions, type Voice } from "./pals.ts";
export type { Said, Wake, World } from "./voices.ts";
export { describeLobby, enterLobby, lobby, HEARTBEAT_MS, STALE_MS, type Entered, type Presence, type PresenceKind } from "../../../packages/postbox/src/lobby.ts";
export { localGuard } from "./web.ts";
