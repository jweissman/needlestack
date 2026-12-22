// How many listed commands show something no plumbing gives (NS-687): the porcelain_gaps ratchet reads the number; --list says which.
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";

const gaps = COMMANDS.all.filter((c) => !c.hidden && c.beyond?.length);
if (process.argv.includes("--list")) for (const c of gaps) console.log(`${c.name}: ${c.beyond!.join(", ")}`);
else console.log(gaps.length);
