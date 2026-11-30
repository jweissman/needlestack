// pals stdio NAME: steer one pal from another program, one JSON object per
// line in and out. The lane can only make the pal talk, speak, or wake — the
// same things a person can — never act.
//
//   → {"id":1,"op":"ask","text":"how are the tests?","from":"ci"}
//   ← {"id":1,"ok":true,"op":"ask","reply":{"body":"…","at":"…"}}
//   → {"id":2,"op":"say","text":"build is green","to":"you"}
//   ← {"id":2,"ok":true,"op":"say","delivered":[{"outlet":"postbox","ok":true}]}
//   → {"op":"brief","text":"Answer like a ship's captain."}   (steers this session only)
//   → {"op":"wake"}  → {"op":"history","with":"ci"}  → {"op":"who"}

import type { Pals } from "./pals.ts";

type Request = { id?: unknown; op?: string; text?: string; from?: string; to?: string; subject?: string; with?: string };

export async function stdioLane(pals: Pals, name: string, input: ReadableStream<Uint8Array> = Bun.stdin.stream(), write: (line: string) => unknown = (line) => process.stdout.write(`${line}\n`)) {
  const pal = pals.find(name);
  if (!pal) throw new Error(`no pal named ${name}`);
  let brief: string | undefined;
  const reply = (req: Request, body: Record<string, unknown>) => write(JSON.stringify({ ...(req.id !== undefined ? { id: req.id } : {}), op: req.op, ...body }));
  write(JSON.stringify({ op: "hello", ok: true, pal: { name: pal.name, emoji: pal.emoji, voice: pal.voice } }));

  const decoder = new TextDecoder();
  let buffered = "";
  const handle = async (line: string) => {
    let req: Request;
    try {
      req = JSON.parse(line) as Request;
    } catch {
      return write(JSON.stringify({ ok: false, error: "each line must be one JSON object" }));
    }
    try {
      switch (req.op) {
        case "ask": {
          if (!req.text) throw new Error("ask needs text");
          const { reply: r } = await pals.talk(pal.name, req.text, { name: req.from ?? "stdio", emoji: "🔌" }, { brief });
          return reply(req, { ok: true, reply: r ? { body: r.body, at: r.at } : null });
        }
        case "say": {
          if (!req.text) throw new Error("say needs text");
          const d = await pals.say(pal.name, req.text, { to: req.to, subject: req.subject });
          return reply(req, { ok: true, delivered: d.outlets });
        }
        case "brief":
          brief = req.text || undefined;
          return reply(req, { ok: true, brief: brief ?? pal.brief });
        case "wake": {
          const d = await pals.wake(pal.name);
          return reply(req, { ok: true, said: d.said?.body ?? null, delivered: d.outlets });
        }
        case "history":
          return reply(req, { ok: true, posts: pals.conversation(pal.name, req.with ?? "stdio").map((p) => ({ from: p.from.name, body: p.body, at: p.at })) });
        case "who":
          return reply(req, { ok: true, pal: { name: pal.name, emoji: pal.emoji, voice: pal.voice, brief: brief ?? pal.brief } });
        default:
          throw new Error(`unknown op "${req.op}" (ask, say, brief, wake, history, who)`);
      }
    } catch (e) {
      return reply(req, { ok: false, error: (e as Error).message });
    }
  };
  for await (const chunk of input) {
    buffered += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (line) await handle(line);
    }
  }
  if (buffered.trim()) await handle(buffered.trim());
}
