// pals serve: talk to your pals in a browser. Local only (127.0.0.1), guarded
// against cross-site requests. Built on the same API other tools use.

import page from "./page/index.html";
import { lobby } from "../../../packages/postbox/src/lobby.ts";
import { displayName, palColor, toHex } from "./tui.ts";
import { ANIMALS } from "../../../packages/postbox/src/names.ts";
import { createPals, type Pals } from "./pals.ts";
import { localGuard } from "./web.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status });

export function servePals(opts: { port: number; pals?: Pals; you?: string }) {
  const pals = opts.pals ?? createPals();
  const you = opts.you ?? "you";
  const bound = { port: 0 };
  type Handler = (req: any) => Response | Promise<Response>;
  const guarded = (h: Handler): Handler => (req: Request) => localGuard(req, bound.port) ?? h(req);
  const fail = (e: unknown) => json({ error: (e as Error).message }, 400);

  // Is each pal's mind answering? Probed at most every 20 s (pals doctor's checks); cloud voices are not probed.
  let checked: { at: number; byPal: Map<string, { ok: boolean | null; note: string }> } | null = null;
  const status = async (name: string) => {
    if (!checked || Date.now() - checked.at > 20_000) {
      const { doctor } = await import("./local.ts");
      const d = await doctor(pals);
      checked = { at: Date.now(), byPal: new Map(d.pals.map((x) => [x.name, { ok: x.ok, note: x.note }])) };
    }
    return checked.byPal.get(name) ?? { ok: null, note: "" };
  };

  const server = Bun.serve({
    port: opts.port,
    hostname: "127.0.0.1",
    routes: {
      "/": page,
      "/api/pals": {
        GET: guarded(async () =>
          json({
            you,
            animals: ANIMALS.map(([name, emoji]) => ({ name, emoji })),
            // What the page shows: the name a person sees and the pal's colour, beside its id.
            pals: await Promise.all(
              pals.list().map(async (p) => ({ ...p, display: displayName(p), color: toHex(palColor(p)), mind: pals.mind(p.name), status: await status(p.name), last: pals.box.posts({ from: p.name, limit: 1 })[0] ?? null })),
            ),
          }),
        ),
        POST: guarded(async (req: Request) => {
          try {
            const b = (await req.json()) as { animal?: string; voice?: string; cron?: string; reads?: string[]; brief?: string; endpoint?: string; model?: string };
            return json(pals.adopt({ animal: b.animal, voice: b.voice ?? pals.defaults().voice ?? "model", cron: b.cron || undefined, reads: b.reads, brief: b.brief, endpoint: b.endpoint, model: b.model }), 201);
          } catch (e) {
            return fail(e);
          }
        }),
      },
      "/api/pals/:name/conversation": guarded((req: Request & { params: { name: string } }) => json(pals.conversation(req.params.name, you, 100))),
      "/api/pals/:name/talk": {
        POST: guarded(async (req: Request & { params: { name: string } }) => {
          try {
            const { text } = (await req.json()) as { text?: string };
            if (!text?.trim()) return json({ error: "say something" }, 400);
            return json(await pals.talk(req.params.name, text.trim(), { name: you }));
          } catch (e) {
            return fail(e);
          }
        }),
      },
      "/api/pals/:name/wake": {
        POST: guarded(async (req: Request & { params: { name: string } }) => {
          try {
            return json(await pals.wake(req.params.name));
          } catch (e) {
            return fail(e);
          }
        }),
      },
      "/api/pals/:name": {
        DELETE: guarded((req: Request & { params: { name: string } }) => {
          try {
            pals.forget(req.params.name);
            return json({ ok: true });
          } catch (e) {
            return fail(e);
          }
        }),
      },
      "/api/inbox": guarded(() => json(pals.box.inbox(50))),
      // Where a message lives, so a notification can open the page at it.
      "/api/posts/:id": guarded((req: Request & { params: { id: string } }) => {
        const post = pals.box.posts({ limit: 1_000_000 }).find((p) => p.id === req.params.id);
        if (!post) return json({ error: "no such message" }, 404);
        const names = new Set(pals.list().map((p) => p.name));
        const view = post.board.startsWith("room:") ? post.board : post.board === "inbox" || post.to === "you" ? "inbox" : names.has(post.from.name) ? post.from.name : (post.to ?? "inbox");
        return json({ post, view });
      }),
      // The playground: the pals talk among themselves about today's news (playground.ts).
      "/api/playground": {
        POST: guarded(async (req: Request) => {
          try {
            const { rounds } = ((await req.json().catch(() => ({}))) ?? {}) as { rounds?: number };
            const { play } = await import("./playground.ts");
            return json(await play(pals, { rounds: Math.min(Math.max(Number(rounds ?? 3), 1), 5) }));
          } catch (e) {
            return fail(e);
          }
        }),
      },
      // The room as the terminal draws it: messages, the tray, the theme, the topic (view.ts).
      "/api/view/:room": guarded(async (req: Request & { params: { room: string } }) => {
        const { roomView } = await import("./view.ts");
        const { peopleHere } = await import("./ambient.ts");
        return json(roomView(pals, req.params.room, { limit: 100, people: peopleHere(pals) }));
      }),
      // A shared room: everyone who lives here, talking together.
      "/api/rooms/:room": {
        GET: guarded((req: Request & { params: { room: string } }) => json(pals.room(req.params.room, 100))),
        POST: guarded(async (req: Request & { params: { room: string } }) => {
          try {
            const { text, members } = (await req.json()) as { text?: string; members?: string[] };
            if (!text?.trim()) return json({ error: "say something" }, 400);
            // @mentions pick who answers, as in the terminal; unmentioned pals may answer or stay quiet.
            const { mentions } = await import("./tui.ts");
            const named = mentions(text, pals.list());
            const who = members?.length ? members : named.length ? named : pals.list().map((p) => p.name);
            return json(await pals.group(req.params.room, who, text.trim(), { name: you }, { addressed: named }));
          } catch (e) {
            return fail(e);
          }
        }),
      },
      // Bound systems speak through a pal with their token (pals bind PAL LABEL).
      "/api/pals/:name/say": {
        POST: guarded(async (req: Request & { params: { name: string } }) => {
          const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
          const binding = pals.authorize(token, req.params.name);
          if (!binding) return json({ error: "a binding token for this pal is required (pals bind)" }, 401);
          try {
            const { text, to, subject } = (await req.json()) as { text?: string; to?: string; subject?: string };
            if (!text?.trim()) return json({ error: "say something" }, 400);
            const d = await pals.say(req.params.name, text.trim(), { to: to ?? "you", subject: subject ?? `via ${binding.label}` });
            return json({ delivered: d.outlets });
          } catch (e) {
            return fail(e);
          }
        }),
      },
      // What is running here and why; bindings by label only (tokens never leave pals.bindings.json).
      "/api/lobby": guarded(() => json({ lobby: lobby(pals.box), bindings: pals.bindings().map(({ pal, label, created_at }) => ({ pal, label, created_at })), pals: pals.list().length })),
      "/api/shelf": guarded(() => json(pals.box.shelf().map(({ data, ...d }) => d))),
    },
    development: process.env.NODE_ENV !== "production",
  });
  bound.port = server.port!;
  return server;
}
