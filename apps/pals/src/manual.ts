// The pals manual: \`pals help\` prints it, and the library gives it to the pals, so "how do I open the page?" has
// an answer in the room as well as in the terminal.

import { home } from "../../../packages/postbox/src/postbox.ts";

export const HELP = `pals — small friends that live on your machine

  pals list                              who lives here
  pals menagerie [--fresh]               everyone, pretty: colours, characters, and a hello from each
  pals names [--apply] [--all]           each pal without a name picks its own (--apply keeps them)
  pals review                            they look over the backlog and may nominate one to Haystack (hs intake)
  pals lobby                             what is running on this machine, and why (services, workers, agents, puppets)
  pals new [--animal frog] [--voice model|claude|digest] [--cron "0 * * * *"]
           [--brief TEXT] [--reads "haystack/*"] [--outlets postbox,notify,slack,stdout]
           [--endpoint URL --model NAME]  model: any OpenAI-compatible endpoint (e.g. LM Studio);
                                          the default when one answers (found, then kept in pals.toml [defaults])
           [--model claude-opus-5-5]      claude: the Anthropic API (credentials from your environment)
  pals                                   the shared room: talk to all your pals at once
  pals room [--plain]                    everyone, full screen: the room, a box to type in, every pal in the tray
  pals chat PAL                          talk with one pal (/help inside for slash commands)
  pals chat PAL PAL…                     a shared chat with several pals
  pals view [--port 7428]                chat with your pals in a browser (also wakes them on schedule); also pals web
  pals inbox                             what pals and tools have sent you
  pals say PAL TEXT [--to you]           speak through a pal (for scripts and other systems)
  pals bind PAL LABEL | unbind LABEL | bindings
                                         let another system speak through a pal with a token
  pals stdio PAL [--for INTENT]          steer a pal from another program (NDJSON on stdin/stdout);
                                         it shows in the lobby as a puppet, with INTENT
  pals wake-up [--voice PAL]             everyone wakes, reads their sheets and huddles; the voice shares any news
  pals play [--rounds 3]                 the playground: the pals talk among themselves about today's news
  pals wake PAL | tick | daemon          wake one now / whoever is due / keep waking (missed is lost, never replayed)
  pals shelf [PATTERN] | read REF        what tools have published (the postbox shelf)
  pals doctor                            which model endpoints answer, and whether each pal's model is reachable
  pals rename PAL [NEW-ID]               a new id everywhere (default: an alliterative one); history kept
  pals forget PAL | animals

Everything lives in ${home()} (set POSTBOX_HOME to move it).`;

/** The room's slash commands: /help lists them, the input box suggests them, the library knows them. */
export const COMMANDS: [string, string][] = [
  ["/help", "this list"],
  ["/joke", "ask for a joke"],
  ["/wake", "wake it now: it reads its news and speaks through its outlets"],
  ["/who", "what is running on this machine, and which pals live here"],
  ["/pals", "everyone who lives here"],
  ["/menagerie", "everyone, with their colours, characters and a hello"],
  ["/news [N]", "today's headlines; /news N and they talk that one over"],
  ["/play", "the playground: they each pick a headline and talk while you watch"],
  ["/review", "they look over the backlog and may nominate an item to Haystack (READY: ID — why)"],
  ["/to PAL", "talk to another pal"],
  ["/room", "everyone at once"],
  ["/spaces", "the spaces pals and you have opened, with their topics"],
  ["/go NAME", "move the room to another space (/go for the lounge)"],
  ["/topic TEXT · /pin TEXT", "arrange this space yourself"],
  ["/pins", "what is kept and shared in this space"],
  ["/history [N]", "the last N messages"],
  ["@pal …", "in a room, only the pals you mention answer"],
  ["@all …", "the floor is open: the pal whose part it touches answers, then others add to it, one at a time"],
  ["/report", "each pal on its own part of the project, in a line; a card of open and urgent items first"],
  ["/brief TEXT", "steer it for this session only (/brief to reset)"],
  ["/style [TEXT]", "how every pal talks (house style in pals.toml; /style reset)"],
  ["/name NAME", "give it a display name (it keeps its id)"],
  ["/emoji E", "give it a face"],
  ["/voice model|claude|digest", "how it thinks: the local model, Claude, or a shelf digest"],
  ["/color #rrggbb", "give it a colour (/color to reset)"],
  ["/notify on|off", "also speak through system notifications"],
  ["/every CRON|hourly|off", "wake on a schedule (needs pals view, pals daemon or needle serve running)"],
  ["/todo", "the keeper's to-do list (pals.toml: powers = [\"todo\"] on one pal)"],
  ["/theme [NAME]", "how this space looks: daylight, meadow, dusk, harbour, ember, frost"],
  ["/nudge", "it's quiet: the quietest pal gets a turn to say something"],
  ["/clear", "clear the screen"],
  ["/quit", "leave"],
];
