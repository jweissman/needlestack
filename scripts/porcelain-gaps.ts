// How many commands show something no plumbing gives (NS-687): the porcelain_gaps ratchet reads the number; --list says which.
// Hidden ones count too: hs still sends people to them by name (health, doctor, shadow), and what they show is shown (NS-758).
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";

const gaps = COMMANDS.all.filter((c) => c.beyond?.length);
if (process.argv.includes("--list")) for (const c of gaps) console.log(`${c.name}: ${c.beyond!.join(", ")}`);
else console.log(gaps.length);
