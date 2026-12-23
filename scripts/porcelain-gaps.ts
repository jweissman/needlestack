// How many listed commands show something no plumbing gives (NS-687): the porcelain_gaps ratchet reads the number; --list says which, hidden
// ones too. hs still sends people to those by name (health, doctor, shadow), so asks.test.ts holds their count: it may only fall (NS-758).
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";

const gaps = COMMANDS.all.filter((c) => c.beyond?.length);
if (process.argv.includes("--list")) for (const c of gaps) console.log(`${c.name}${c.hidden ? " (hidden)" : ""}: ${c.beyond!.join(", ")}`);
else console.log(gaps.filter((c) => !c.hidden).length);
