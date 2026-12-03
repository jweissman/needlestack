# pals 🐸🦉🦦

Small friends that live on your machine.

A pal is a name, a face and a voice: 🐸 jolly-frog tells jokes, 🦉 calm-owl reads
what your tools publish and tells you what changed, 🦊 brisk-fox is a frontier
model you can chat with. Pals wake on a schedule, chat with you, chat with each
other, and send you messages: in the terminal, in a browser, as a system
notification, or in Slack.

On their own, pals **take no actions**. They read, talk and post. That makes them
safe to keep around, and useful as a building block: other systems can be
*bound* to a pal and speak through it.

```sh
pals new --animal frog --cron "0 10,15 * * 1-5"   # a frog that tells you a joke twice a weekday
pals chat frog                                    # talk to it
pals view                                         # chat with everyone in a browser (http://127.0.0.1:7428)
```

## The room

```sh
pals room            # full screen: the room, a framed box to type in, every pal in the tray (Tab: names)
pals room --plain    # the line-by-line chat (also when piped, or PALS_PLAIN=1)
```

- **One view model** ([src/view.ts](src/view.ts)) is drawn by both the terminal
  and the page (`/api/view/:space`). It holds:
  - the tray (every pal, and how each one is: ♪ chatty, • here, … thinking, ᶻ dozing);
  - messages, with whom each @-reply answers;
  - the space's topic, pins and sources;
  - the theme;
  - the keeper's to-do list.
- **Powers** are lines a pal ends its words with, parsed by the runtime, never tools:
  - in a room, anyone may use `SPACE:`, `TOPIC:`, `PIN:` and `SOURCE:`;
  - one pal at a time, by `powers = ["todo"]` or `["theme"]` in `pals.toml`, may use `TODO:`, `DONE:` and `THEME:`.
  See `/todo` and `/theme`.
- **Ambient turns:** when a space has been quiet, the quietest pal may say
  something:
  - every few minutes while you are in the room;
  - about hourly otherwise;
  - never at night with nobody about.
  `pals daemon`, `pals view` and `needle serve` give these turns, and `/nudge` asks for one now.

## Using pals

| | |
| --- | --- |
| `pals list` | Who lives here. |
| `pals new --animal owl --voice digest --reads "haystack/*"` | Adopt a pal. Voices: `jokes`, `digest`, `model` (any OpenAI-compatible endpoint, e.g. LM Studio), `claude` (the Anthropic API). |
| `pals chat owl` | A conversation in the terminal. The pal remembers it. |
| `pals chat frog owl` | A shared chat: each pal answers in turn and hears the others. |
| `pals view` | The same in a browser: your pals, your inbox, and a room for everyone. |
| `pals inbox` | What pals and tools have sent you. |
| `pals wake owl` / `pals daemon` | Wake one now / keep waking pals on their schedules. |

A model pal:

```sh
pals new --animal otter --voice model --endpoint http://127.0.0.1:1234/v1 --model openai/gpt-oss-20b \
  --brief "You keep an eye on my projects. Be brief."
pals new --animal fox --voice claude --brief "Be good company."   # credentials: ANTHROPIC_API_KEY or `ant auth login`
```

Claude pals default to `claude-opus-5-5` at low effort, with server-side refusal
fallbacks on (`fallbacks: "default"`). Pass `--model` to choose another model.

### A local model by default

If you don't pass `--voice`, `pals new` looks for a local OpenAI-compatible
endpoint: LM Studio (`:1234`), then Ollama (`:11434`). `PALS_ENDPOINTS` replaces
that list. The first endpoint that serves a chat model is saved under
`[defaults]` in `pals.toml`. Model pals without their own endpoint and model use
those defaults. Edit `[defaults]` (`voice`, `endpoint`, `model`) to switch every
such pal at once. If no endpoint answers, the new pal tells jokes.

`pals doctor` lists each endpoint with the models it serves. It also checks each
pal's model and exits 1 when one can't be reached.

## Binding: other systems speak through a pal

```sh
pals say frog "build is green" --to you          # from any script
pals bind frog ci                                 # a token for a service (shown once)
curl -X POST http://127.0.0.1:7428/api/pals/jolly-frog/say \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" -d '{"text":"deploy finished"}'
pals stdio frog                                   # steer a pal from another program, one JSON line at a time
```

The stdio lane accepts `ask`, `say`, `brief` (steers this session only), `wake`,
`history` and `who`. It answers each line with a JSON line. The lane can make a
pal talk, speak or wake. It cannot make it act.

## As a library

Callers supply the world. Pals never import the tools that use them.

```ts
import { createPals, Postbox } from "./src/index.ts";

const pals = createPals({
  postbox: new Postbox({ home: "/tmp/my-postbox" }),
  voices: { standup: (wake) => ({ body: `Yesterday: ${wake.news.length} updates.` }) },
  outlets: { matrix: async (pal, said) => ({ ok: await sendToMatrix(said.body) }) },
});
const frog = pals.adopt({ animal: "frog", voice: "jokes" });
const { reply } = await pals.talk(frog.name, "hello", { name: "dana" });
```

`needle` uses pals for its agents' names and faces, and for posting to your
inbox. Haystack publishes reports to the postbox shelf for pals to read
(`hs publish`).

## The postbox

Everything lives in plain files under `~/.postbox` (`POSTBOX_HOME` moves it):

- `pals.toml`: who lives here. Edit it freely.
- `posts/`: the forum, including your inbox.
- `shelf/`: reports other tools publish.
- `pals.bindings.json` (mode 0600): binding tokens.

The format is a draft standard: [RFC 0001](../../docs/rfc/0001-postbox.md).

## Tests

| Tier | Runs | Command |
| --- | --- | --- |
| 0 · no network | always | `bun test` (fake model clients, a loopback fake endpoint, the real CLI) |
| 1 · local models | when LM Studio is up | `bun run test:pals:local` |
| 2 · frontier | rarely, on purpose | `bun run test:pals:frontier` |

## Where this goes

Pals are a small case study in remote operability and fleet management:

- naming;
- scheduling;
- binding systems to identities;
- steering over stdio;
- characters sharing one room.

Pals will never become an agentic harness. That is a permanent boundary, not a
default ([decision](../../docs/decisions/2026-12-01-pals.md)):

> Agents have hands. Pals have eyes, memory, and a voice.

A binding lets another system speak *through* a pal; it gives the pal none of
that system's authority. A pal that wants something done can only ask.
