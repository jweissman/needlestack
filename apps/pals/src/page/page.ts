type Meta = { mind: "local" | "cloud" | "built-in"; voice: string; model?: string; ms?: number };
type Post = { id: string; at: string; from: { name: string; emoji?: string; kind: string }; to?: string; board: string; subject?: string; body: string; meta?: Meta };
type Mind = { where: "local" | "cloud" | "built-in"; voice: string; model?: string; endpoint?: string; label: string };
type Pal = { name: string; display: string; color: string; emoji: string; voice: string; brief: string; cron?: string; reads: string[]; outlets: string[]; mind: Mind; status: { ok: boolean | null; note: string }; last: Post | null };
type Presence = { id: string; kind: string; name: string; emoji?: string; what: string; intent: string; pid: number; url?: string; pal?: string; parent?: string; detail?: Record<string, string | number>; since: string };
// The room's view model, the same one the terminal draws (view.ts, /api/view/:space).
type View = {
  space: { name: string; title: string; topic?: string; pins: string[]; sources: { title: string; url: string }[] };
  theme: { name: string; mood: string; hex: Record<"accent" | "frame" | "quiet" | "ground" | "glow", string> };
  tray: { name: string; display: string; emoji: string; color: string; mood: string; sign: string; note?: string }[];
  messages: { id: string; at: string; kind: string; from: string; display: string; emoji: string; color: string; body: string; continues: boolean; replyTo?: { id: string; display: string } }[];
  todo?: { display: string; emoji: string; items: { text: string; done: boolean }[] };
  people: string[];
};
type Lobby = { lobby: Presence[]; bindings: { pal: string; label: string }[]; pals: number };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const when = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

let you = "you";
let pals: Pal[] = [];
let current = "room:lounge";
let arrivedId: string | null = null;
let waiting = false;
let here: Lobby = { lobby: [], bindings: [], pals: 0 };
/** Messages already on screen: only newcomers animate in, so a refresh never replays the room. */
const seen = new Set<string>();
let firstPaint = true;
/** Failures from the last thing you said: they stay on screen until you say something else. */
let failures: { pal: string; error: string }[] = [];

/** What a pal is like, in one line: the first sentence of its brief, as a description rather than an instruction. */
const likeness = (brief: string) => {
  const first = (brief.match(/^.*?[.!?](\s|$)/)?.[0] ?? brief).trim();
  const d = first.replace(/^you are\s+/i, "").replace(/^be\s+/i, "");
  return d.charAt(0).toUpperCase() + d.slice(1);
};

/** A schedule a person can read: the common shapes in words, anything else as written. */
const schedule = (cron?: string) => {
  if (!cron) return "when you talk to it";
  const [m, h, dom, mon, dow] = cron.split(/\s+/);
  const days = dow === "1-5" ? "on weekdays" : dow === "*" ? "every day" : `on days ${dow}`;
  if (m === "0" && h === "*" && dom === "*" && mon === "*") return `every hour, ${days}`;
  if (m === "0" && /^\d+-\d+$/.test(h!) && dom === "*" && mon === "*") { const [a, b] = h!.split("-"); return `every hour from ${a}:00 to ${b}:00, ${days}`; }
  if (/^\d+$/.test(m!) && /^\d+$/.test(h!) && dom === "*" && mon === "*") return `at ${h}:${m!.padStart(2, "0")}, ${days}`;
  return `on a schedule (${cron})`;
};

const WHERE: Record<Mind["where"], string> = { local: "on this Mac", cloud: "in the cloud", "built-in": "built in" };
/** "on this Mac · 3.1s": where a reply came from and how long it took. */
const source = (m?: Meta) => (m ? `${WHERE[m.mind]}${m.model ? ` · ${m.model.split("/").pop()}` : ""}${m.ms ? ` · ${(m.ms / 1000).toFixed(1)}s` : ""}` : "");
/** A pal's mind, with a dot that says whether it is answering. */
const mindLine = (p: Pal) => {
  const state = p.status.ok === true ? "up" : p.status.ok === false ? "down" : "unknown";
  return `<span class="mind ${state}" title="${esc(p.status.note || p.mind.endpoint || "")}"><i></i>${esc(p.mind.label)}</span>`;
};

const palOf = (name: string) => pals.find((p) => p.name === name);
const FORMS = ["circle", "triangle", "square"] as const;
/** Each pal's form, fixed by its id: the same token everywhere it appears. */
const formOf = (name?: string) => {
  if (!name) return "plain";
  // In the household's order, so a few pals get a mix of forms; others by their id.
  const k = pals.findIndex((p) => p.name === name);
  return FORMS[k >= 0 ? k % 3 : [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 3]!;
};
const face = (p: { name?: string; emoji?: string; color?: string } | undefined, fallback = "🤖") =>
  `<span class="face ${p?.color ? formOf(p?.name) : "plain"}" style="--c:${esc(p?.color ?? "")}">${esc(p?.emoji ?? fallback)}</span>`;

/** Text with @mentions picked out in the mentioned pal's colour. */
/** Escaped text with **bold** and `code`, the only markdown pals use. */
const inline = (s: string) => s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`\n]+)`/g, "<code>$1</code>");

function withMentions(text: string): string {
  return inline(esc(text)).replace(/(^|\s)@([\p{L}\p{N}_-]+)/gu, (m, pre: string, tag: string) => {
    const t = tag.toLowerCase();
    const p = t === "all" || t === "everyone" ? null : pals.find((x) => x.name === t || x.name.split("-").includes(t) || x.display.toLowerCase().replace(/\s+/g, "") === t);
    return p || t === "all" || t === "everyone" ? `${pre}<span class="mention" style="--c:${esc(p?.color ?? "")}">@${esc(tag)}</span>` : m;
  });
}

async function loadPals() {
  const r = await (await fetch("/api/pals")).json();
  here = await (await fetch("/api/lobby")).json();
  you = r.you;
  // An older server says nothing about minds: show what is known, never break.
  pals = (r.pals as Pal[]).map((p) => ({ ...p, mind: p.mind ?? { where: "built-in", voice: p.voice, label: p.voice }, status: p.status ?? { ok: null, note: "" }, outlets: p.outlets ?? [], brief: p.brief ?? "" }));
  const puppeted = new Set(here.lobby.filter((p) => p.pal).map((p) => p.pal));
  $("pals").innerHTML = pals
    .map(
      (p) =>
        `<button class="pal" data-name="${esc(p.name)}" style="--c:${esc(p.color)}" title="${esc(p.display)} · ${esc(p.name)}${puppeted.has(p.name) ? " · being steered now" : ""}"><span class="face">${esc(p.emoji)}${puppeted.has(p.name) ? '<i class="badge">🔌</i>' : ""}</span><span class="who">${esc(p.display)}</span></button>`,
    )
    .join("");
  $("lobby-count").textContent = here.lobby.length ? String(here.lobby.length) : "";
  // The sky: the pals' own faces drift by, very faintly.
  const drift = $("drift");
  if (!drift.childElementCount)
    drift.innerHTML = pals
      .flatMap((p, k) => [0, 1].map((j) => `<span style="left:${(k * 37 + j * 53) % 92}%;animation-delay:${-(k * 17 + j * 29)}s;animation-duration:${55 + ((k + j) % 4) * 12}s">${esc(p.emoji)}</span>`))
      .join("");
  const grid = $("animals");
  if (!grid.childElementCount)
    grid.innerHTML = (r.animals as { name: string; emoji: string }[])
      .map((a, i) => `<label title="${esc(a.name)}"><input type="radio" name="animal" value="${esc(a.name)}" ${i === 0 ? "checked" : ""}/><span>${esc(a.emoji)}</span></label>`)
      .join("");
  chips();
  mark();
}

function chips() {
  const room = current.startsWith("room:");
  $("chips").innerHTML = room
    ? [`<button type="button" class="chip" data-at="all"><i class="dot"></i>everyone</button>`, ...pals.map((p) => `<button type="button" class="chip" data-at="${esc(p.name.split("-").pop())}" style="--c:${esc(p.color)}"><i class="dot ${formOf(p.name)}"></i>${esc(p.display)}</button>`)].join("")
    : "";
}

function mark() {
  document.querySelectorAll<HTMLElement>(".pal, .home, .orb").forEach((b) => b.classList.toggle("on", b.dataset.name === current));
}

function bubble(p: Post): string {
  const mine = p.from.kind === "person" && p.from.name === you;
  const pal = palOf(p.from.name);
  const fresh = !firstPaint && !!p.id && !seen.has(p.id);
  if (p.id) seen.add(p.id);
  const cls = `msg${mine ? " mine" : ""}${p.from.kind === "tool" ? " tool" : ""}${p.id === arrivedId ? " marked" : ""}${fresh || !p.id ? " new" : ""}`;
  const who = pal ? pal.display : p.from.name;
  const subject = p.subject ? `<small>${esc(p.subject)}</small>` : "";
  const from = !mine && p.meta ? `<small class="meta">${esc(source(p.meta))}</small>` : "";
  // A pal is its face and its words; who, when and where it thinks are a hover away.
  if (pal && !mine) {
    const tip = [pal.display, when(p.at), p.meta ? source(p.meta) : ""].filter(Boolean).join(" · ");
    return `<li class="${cls} bare" data-id="${esc(p.id)}" style="--c:${esc(pal.color)}" title="${esc(tip)}">${face(pal)}<div><div class="bubble">${p.subject ? `<small class="subject">${esc(p.subject)}</small>` : ""}${withMentions(p.body)}</div></div></li>`;
  }
  return `<li class="${cls}" data-id="${esc(p.id)}" style="--c:${esc(pal?.color ?? "")}">${face(pal ?? { name: p.from.name, emoji: p.from.emoji })}<div><div class="who-line">${esc(who)}<small>${when(p.at)}</small>${subject}${from}</div><div class="bubble">${withMentions(p.body)}</div></div></li>`;
}

const KINDS: [string, string][] = [["service", "Services"], ["worker", "Workers"], ["agent", "Agents"], ["puppet", "Pals being steered"], ["pal", "Pals"]];
const since = (iso: string) => {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
};

function header(title: string, about: string, members: Pal[]) {
  $("name").textContent = title;
  $("about").textContent = about;
  stage(members);
}

/** The stage: the pals in this view, floating and breathing, each at its own pace. */
function stage(members: Pal[]) {
  const el = $("stage");
  if (members.length === 1 && current === members[0]!.name) return profile(members[0]!);
  const key = `${current}:${members.map((p) => p.name).join(",")}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  // A crowd (more than four) is smaller faces that wrap; where they think is said once when they all share a mind.
  const crowd = members.length > 4;
  el.classList.toggle("crowd", crowd);
  // Balanced rows: eight is four and four, seven is four and three; never one alone on a row.
  el.style.setProperty("--per-row", String(Math.ceil(members.length / Math.ceil(members.length / 5))));
  const minds = new Set(members.map((p) => p.mind.label));
  const shared = crowd && minds.size === 1;
  const dot = (p: Pal) => `<i class="live ${p.status.ok === true ? "up" : p.status.ok === false ? "down" : "unknown"}"></i>`;
  el.innerHTML =
    members
      .map((p, k) => {
        const seed = [...p.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
        const dur = 6 + (seed % 40) / 10;
        const tip = `Talk with ${p.display} · thinks ${p.mind.label}${p.status.note ? ` · ${p.status.note}` : ""}`;
        return `<button class="orb${p.name === current ? " on" : ""}" data-name="${esc(p.name)}" style="--c:${esc(p.color)};--dur:${dur}s;--delay:${-(k * 1.7 + (seed % 10) / 3)}s" title="${esc(tip)}">${face(p)}<span class="name">${crowd ? dot(p) : ""}${esc(p.display)}</span>${crowd ? "" : mindLine(p)}</button>`;
      })
      .join("") + (shared ? `<p class="minds">everyone thinks ${esc([...minds][0]!)}</p>` : "");
}

/** One pal: what it is like, where it thinks, when it wakes, what it reads, whether it can reach you. */
function profile(p: Pal) {
  const el = $("stage");
  const key = `profile:${p.name}:${p.status.ok}:${p.cron}:${p.outlets.join()}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  const fact = (k: string, v: string) => `<dt>${esc(k)}</dt><dd>${v}</dd>`;
  el.innerHTML = `<div class="profile" style="--c:${esc(p.color)}">
    <button class="orb on" data-name="${esc(p.name)}" style="--c:${esc(p.color)}">${face(p)}</button>
    <div class="card">
      <p class="brief">${esc(likeness(p.brief))}</p>
      <dl>
        ${fact("thinks", `${mindLine(p)}${p.status.ok === false ? `<small class="why">${esc(p.status.note)}</small>` : ""}`)}
        ${fact("wakes", esc(schedule(p.cron)))}
        ${fact("reads", esc(p.reads.length ? p.reads.join(", ") : "nothing: it only talks"))}
        ${fact("reaches you", esc(p.outlets.map((o) => (o === "notify" ? "notifications" : o === "postbox" ? "inbox" : o)).join(", ")))}
      </dl>
      <button class="wake" data-wake="${esc(p.name)}">wake ${esc(p.display)} now</button>
    </div>
  </div>`;
}

const orb = (name: string) => document.querySelector<HTMLElement>(`#stage .orb[data-name="${CSS.escape(name)}"]`);

function showLobby() {
  header("Lobby", `${here.lobby.length} running · ${here.pals} pals · ${here.bindings.length} binding${here.bindings.length === 1 ? "" : "s"}`, []);
  $<HTMLFormElement>("say").hidden = true;
  const groups = KINDS.map(([k, title]) => [title, here.lobby.filter((p) => p.kind === k)] as const).filter(([, ps]) => ps.length);
  const row = (p: Presence) =>
    `<li class="presence">${face({ emoji: p.emoji ?? "•", color: palOf(p.pal ?? p.name)?.color })}<div><b>${esc(p.name)}</b> <code>${esc(p.what)}</code><p>${esc(p.intent)}</p><small>${[
      p.pal ? `through ${esc(p.pal)}` : "",
      p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : "",
      ...Object.entries(p.detail ?? {}).map(([k, v]) => `${esc(k)} ${esc(v)}`),
      `pid ${p.pid}`,
      `up ${since(p.since)}`,
    ]
      .filter(Boolean)
      .join(" · ")}</small></div></li>`;
  const bindings = here.bindings.length ? `<li class="group">Bindings</li>${here.bindings.map((b) => `<li class="presence">${face({ emoji: "🔑" })}<div><b>${esc(b.label)}</b> may speak through <b>${esc(b.pal)}</b></div></li>`).join("")}` : "";
  $("thread").innerHTML =
    groups.map(([title, ps]) => `<li class="group">${esc(title)}</li>${ps.map(row).join("")}`).join("") + bindings ||
    `<li class="empty"><span class="big">🌙</span>Nothing is running. <code>bun bin/wake-up</code> starts the day.</li>`;
}

async function show(name: string) {
  current = name;
  // The address follows the view, so a reload (or a shared link) comes back here.
  if (decodeURIComponent(location.hash.slice(1)) !== name && !location.hash.includes("post=")) history.replaceState(null, "", `#${encodeURIComponent(name)}`);
  mark();
  chips();
  if (name === "lobby") return showLobby();
  const pal = palOf(name);
  const room = name.startsWith("room:") ? name.slice(5) : null;
  // One pal: the portrait takes the left third (a huge face in an aura of its colour), the talk the right two.
  document.body.classList.toggle("oneone", !!pal);
  const portrait = $("portrait");
  portrait.hidden = !pal;
  if (pal) {
    document.documentElement.style.setProperty("--aura", pal.color);
    const said = pal.last ? `said something ${since(pal.last.at)} ago` : "hasn't said anything yet";
    portrait.innerHTML = `<div class="aura"><i></i><i></i><i></i></div><div class="big-face">${esc(pal.emoji)}</div><p class="who">${esc(pal.display)}</p><p class="mood">${esc(likeness(pal.brief))}</p><p class="meta">${esc(said)} · thinks ${esc(pal.mind.label)}</p>`;
  }
  if (pal) header(pal.display, `${pal.name} · thinks ${pal.mind.label}`, [pal]);
  else if (room === "huddle") header("Morning huddle", "what the pals noticed on their sheets when they woke", pals);
  else if (room === "playground") header("Playground", "the pals talk among themselves about today's news; you watch", pals);
  else if (room) header("Everyone", "say something to all of them, or @ one", pals);
  else header("Inbox", "what pals and tools have sent you", []);
  // The huddle is theirs: you read it, you talk in the lounge.
  $<HTMLFormElement>("say").hidden = (!pal && !room) || room === "huddle" || room === "playground";
  $("play").hidden = room !== "playground";
  const url = pal ? `/api/pals/${encodeURIComponent(name)}/conversation` : room ? `/api/view/${encodeURIComponent(room)}` : "/api/inbox";
  const got = await (await fetch(url)).json();
  // A room comes as its view model: the messages, the tray, the theme, the topic.
  const view = room ? (got as View) : null;
  const thread: Post[] = view
    ? view.messages.map((m) => ({ id: m.id, at: m.at, from: { name: m.from, emoji: m.emoji, kind: m.kind }, board: `room:${room}`, body: m.body, ...(m.replyTo ? { subject: `↩ ${m.replyTo.display}` } : {}) }))
    : (got as Post[]);
  dress(view);
  if (view && room !== "huddle" && room !== "playground") $("about").textContent = view.space.topic ?? "say something to all of them, or @ one";
  const atBottom = $("thread").scrollHeight - $("thread").scrollTop - $("thread").clientHeight < 80;
  $("thread").innerHTML = thread.length
    ? thread.map(bubble).join("")
    : `<li class="empty"><span class="big">${esc(pal ? pal.emoji : room ? "🛋️" : "📬")}</span>${pal ? `Say hi to ${esc(pal.display)}.` : room ? "Everyone's here. Say something." : "Nothing here yet."}</li>`;
  // After layout (fonts, emoji), land on the latest message unless a notification pointed elsewhere.
  for (const f of failures) {
    const pal = palOf(f.pal);
    $("thread").insertAdjacentHTML("beforeend", `<li class="msg failure bare" style="--c:${esc(pal?.color ?? "")}" title="${esc(pal?.display ?? f.pal)}">${face(pal)}<div><div class="bubble"><small class="subject">couldn't answer</small>${esc(f.error)}</div></div></li>`);
  }
  firstPaint = false;
  if (atBottom || !arrivedId) {
    const bottom = () => ($("thread").scrollTop = $("thread").scrollHeight);
    bottom();
    requestAnimationFrame(bottom);
  }
}

/** The theme and the tray, from the room's view model; a pal's own page keeps the house look. */
function dress(v: View | null) {
  const root = document.documentElement.style;
  for (const k of ["accent", "frame", "quiet", "ground", "glow"] as const) v ? root.setProperty(`--${k}`, v.theme.hex[k]) : root.removeProperty(`--${k}`);
  const tray = $("tray");
  tray.hidden = !v;
  if (!v) return;
  tray.innerHTML =
    v.tray
      .map((p) => `<button class="pal-dot ${esc(p.mood)}" data-name="${esc(p.name)}" style="--c:${esc(p.color)}" title="${esc(p.display)} · ${esc(p.mood)}${p.note ? ` · ${esc(p.note)}` : ""}"><span class="face">${esc(p.emoji)}</span><span class="who">${esc(p.display)}</span><i>${esc(p.sign)}</i></button>`)
      .join("") +
    (v.todo?.items.length ? `<span class="todo" title="${esc(v.todo.items.map((t) => `${t.done ? "✓" : "•"} ${t.text}`).join("\n"))}">${esc(v.todo.emoji)} ${v.todo.items.filter((t) => !t.done).length} to do</span>` : "") +
    `<span class="theme">${esc(v.theme.name)}${v.people.length ? ` · ${esc(v.people.join(", "))} here` : ""}</span>`;
}

document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const b = t.closest<HTMLElement>(".pal, .home, .orb");
  if (b?.dataset.name) return void show(b.dataset.name);
  if (t.closest("#play")) {
    const b = $("play") as HTMLButtonElement;
    b.disabled = true;
    b.textContent = "they're reading the paper…";
    // Rounds land in the room as they happen; the page's refresh shows them.
    const poll = setInterval(() => void show(current), 3000);
    void post("/api/playground", { rounds: 3 }).finally(() => {
      clearInterval(poll);
      b.disabled = false;
      b.textContent = "📰 let them talk about today's news";
      void show(current);
    });
    return;
  }
  const wake = t.closest<HTMLElement>("[data-wake]");
  if (wake?.dataset.wake) {
    wake.textContent = "waking…";
    void post(`/api/pals/${encodeURIComponent(wake.dataset.wake)}/wake`, {}).then(async (r) => {
      const d = (await r.json()) as { said?: { body: string } | null; error?: string };
      wake.textContent = d.error ? `couldn't: ${d.error}` : d.said ? "it said something: see your inbox" : "awake, nothing to say";
      setTimeout(() => (wake.textContent = "wake now"), 4000);
    });
    return;
  }
  const chip = t.closest<HTMLElement>(".chip");
  if (chip?.dataset.at) {
    const input = $<HTMLFormElement>("say").elements.namedItem("text") as HTMLInputElement;
    const tag = `@${chip.dataset.at} `;
    if (!input.value.includes(tag)) input.value = `${tag}${input.value}`;
    input.focus();
  }
});

/** Who will answer: the pals mentioned, else everyone in a room, else the one you are talking to. */
function answering(text: string): Pal[] {
  if (!current.startsWith("room:")) return pals.filter((p) => p.name === current);
  const tags = [...text.matchAll(/(?:^|\s)@([\p{L}\p{N}_-]+)/gu)].map((m) => m[1]!.toLowerCase());
  if (tags.some((t) => t === "all" || t === "everyone")) return pals;
  const named = pals.filter((p) => tags.some((t) => p.name === t || p.name.split("-").includes(t) || p.display.toLowerCase().replace(/\s+/g, "") === t));
  return named.length ? named : pals;
}

$<HTMLFormElement>("say").onsubmit = async (e) => {
  e.preventDefault();
  const input = (e.target as HTMLFormElement).elements.namedItem("text") as HTMLInputElement;
  const text = input.value.trim();
  if (!text || current === "inbox" || waiting) return;
  input.value = "";
  waiting = true;
  const thread = $("thread");
  thread.querySelector(".empty")?.remove();
  thread.insertAdjacentHTML("beforeend", bubble({ id: "", at: new Date().toISOString(), from: { name: you, kind: "person" }, board: "", body: text }));
  // Each pal who might answer shows its own dots, in its own colour.
  failures = [];
  const started = Date.now();
  for (const p of answering(text))
    thread.insertAdjacentHTML("beforeend", `<li class="msg typing bare" style="--c:${esc(p.color)}" title="${esc(p.display)} is thinking ${esc(p.mind.label)}">${face(p)}<div><div class="bubble"><span class="dots"><i></i><i></i><i></i></span><small class="meta clock">0s</small></div></div></li>`);
  const tick = setInterval(() => document.querySelectorAll(".typing .clock").forEach((c) => (c.textContent = `${Math.round((Date.now() - started) / 1000)}s`)), 500);
  thread.scrollTop = thread.scrollHeight;
  const thinking = answering(text).map((p) => p.name);
  for (const n of thinking) orb(n)?.classList.add("thinking");
  try {
    const res = current.startsWith("room:") ? await post(`/api/rooms/${encodeURIComponent(current.slice(5))}`, { text }) : await post(`/api/pals/${encodeURIComponent(current)}/talk`, { text });
    const body = (await res.json()) as { error?: string; failures?: { pal: string; error: string }[] };
    // Never fail silently: whoever could not answer, and why, stays on screen.
    failures = body.failures ?? (body.error ? [{ pal: current, error: body.error }] : []);
  } finally {
    clearInterval(tick);
    waiting = false;
    await show(current);
    for (const n of thinking) {
      const o = orb(n);
      if (!o) continue;
      o.classList.remove("thinking");
      o.classList.add("spoke");
      setTimeout(() => o.classList.remove("spoke"), 1000);
    }
  }
};

$("adopt").onclick = () => $<HTMLDialogElement>("adoption").showModal();
$<HTMLDialogElement>("adoption").addEventListener("close", async () => {
  const dialog = $<HTMLDialogElement>("adoption");
  if (dialog.returnValue !== "ok") return;
  const f = new FormData($<HTMLFormElement>("adopt-form"));
  const voice = String(f.get("voice"));
  const res = await post("/api/pals", { animal: f.get("animal"), voice, reads: voice === "digest" ? ["*"] : [] });
  const pal = await res.json();
  if (pal.error) return alert(pal.error);
  await loadPals();
  if (pal.name) show(pal.name);
});

/** Opened from a notification (#post=ID): show the message where it lives, and light it up. */
async function arrive() {
  const hash = decodeURIComponent(location.hash.slice(1));
  // A view by name (#room:playground, #fond-frog, #inbox, #lobby) opens it; #post=ID lands on a message.
  if (hash && !hash.includes("=")) {
    if (hash !== current && (hash.startsWith("room:") || hash === "inbox" || hash === "lobby" || palOf(hash))) await show(hash);
    return true;
  }
  const id = new URLSearchParams(hash).get("post");
  if (!id) return false;
  arrivedId = id;
  const r = await fetch(`/api/posts/${encodeURIComponent(id)}`);
  if (!r.ok) return false;
  const { view } = (await r.json()) as { view: string };
  await show(view);
  const li = document.querySelector<HTMLElement>(`#thread li[data-id="${CSS.escape(id)}"]`);
  if (li) {
    li.scrollIntoView({ block: "center", behavior: "smooth" });
    li.classList.add("arrived");
  }
  return true;
}
window.addEventListener("hashchange", arrive);

// Clouds: soft white shapes sailing slowly across, in front of the forms.
// Lanes of cloud over the forms: high (the circle), low (the triangle and square), and one passing through.
const LANES = [2, 14, 62, 74, 84, 40];
$("clouds").innerHTML = LANES.map((top, k) => {
  const w = 30 + ((k * 17) % 26);
  return `<i class="cloud" style="top:${top}vh;width:${w}vw;height:${w * 0.28}vw;animation-duration:${160 + ((k * 41) % 140)}s;animation-delay:${-((k * 67) % 300)}s"></i>`;
}).join("");

await loadPals();
if (!(await arrive())) await show("room:lounge");
setInterval(async () => {
  if (waiting || document.activeElement?.tagName === "INPUT") return;
  await loadPals();
  await show(current);
}, 8000);
