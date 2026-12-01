type Post = { id: string; at: string; from: { name: string; emoji?: string; kind: string }; to?: string; board: string; subject?: string; body: string };
type Pal = { name: string; display: string; color: string; emoji: string; voice: string; cron?: string; reads: string[]; last: Post | null };
type Presence = { id: string; kind: string; name: string; emoji?: string; what: string; intent: string; pid: number; url?: string; pal?: string; parent?: string; detail?: Record<string, string | number>; since: string };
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
function withMentions(text: string): string {
  return esc(text).replace(/(^|\s)@([\p{L}\p{N}_-]+)/gu, (m, pre: string, tag: string) => {
    const t = tag.toLowerCase();
    const p = t === "all" || t === "everyone" ? null : pals.find((x) => x.name === t || x.name.split("-").includes(t) || x.display.toLowerCase().replace(/\s+/g, "") === t);
    return p || t === "all" || t === "everyone" ? `${pre}<span class="mention" style="--c:${esc(p?.color ?? "")}">@${esc(tag)}</span>` : m;
  });
}

async function loadPals() {
  const r = await (await fetch("/api/pals")).json();
  here = await (await fetch("/api/lobby")).json();
  you = r.you;
  pals = r.pals;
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
  return `<li class="${cls}" data-id="${esc(p.id)}" style="--c:${esc(pal?.color ?? "")}">${face(pal ?? { name: p.from.name, emoji: p.from.emoji })}<div><div class="who-line">${esc(who)}<small>${when(p.at)}</small>${subject}</div><div class="bubble">${withMentions(p.body)}</div></div></li>`;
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
  const key = `${current}:${members.map((p) => p.name).join(",")}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = members
    .map((p, k) => {
      const seed = [...p.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
      const dur = 6 + (seed % 40) / 10;
      return `<button class="orb${p.name === current ? " on" : ""}" data-name="${esc(p.name)}" style="--c:${esc(p.color)};--dur:${dur}s;--delay:${-(k * 1.7 + (seed % 10) / 3)}s" title="Talk with ${esc(p.display)}">${face(p)}<span class="name">${esc(p.display)}</span></button>`;
    })
    .join("");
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
  mark();
  chips();
  if (name === "lobby") return showLobby();
  const pal = palOf(name);
  const room = name.startsWith("room:") ? name.slice(5) : null;
  if (pal) header(pal.display, `${pal.name} · ${pal.voice}${pal.cron ? ` · wakes ${pal.cron}` : ""}`, [pal]);
  else if (room === "huddle") header("Morning huddle", "what the pals noticed on their sheets when they woke", pals);
  else if (room) header("Everyone", "say something to all of them, or @ one", pals);
  else header("Inbox", "what pals and tools have sent you", []);
  // The huddle is theirs: you read it, you talk in the lounge.
  $<HTMLFormElement>("say").hidden = (!pal && !room) || room === "huddle";
  const url = pal ? `/api/pals/${encodeURIComponent(name)}/conversation` : room ? `/api/rooms/${encodeURIComponent(room)}` : "/api/inbox";
  const thread = (await (await fetch(url)).json()) as Post[];
  const atBottom = $("thread").scrollHeight - $("thread").scrollTop - $("thread").clientHeight < 80;
  $("thread").innerHTML = thread.length
    ? thread.map(bubble).join("")
    : `<li class="empty"><span class="big">${esc(pal ? pal.emoji : room ? "🛋️" : "📬")}</span>${pal ? `Say hi to ${esc(pal.display)}.` : room ? "Everyone's here. Say something." : "Nothing here yet."}</li>`;
  // After layout (fonts, emoji), land on the latest message unless a notification pointed elsewhere.
  firstPaint = false;
  if (atBottom || !arrivedId) {
    const bottom = () => ($("thread").scrollTop = $("thread").scrollHeight);
    bottom();
    requestAnimationFrame(bottom);
  }
}

document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const b = t.closest<HTMLElement>(".pal, .home, .orb");
  if (b?.dataset.name) return void show(b.dataset.name);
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
  for (const p of answering(text)) thread.insertAdjacentHTML("beforeend", `<li class="msg typing" style="--c:${esc(p.color)}">${face(p)}<div><div class="who-line">${esc(p.display)}</div><div class="bubble"><span class="dots"><i></i><i></i><i></i></span></div></div></li>`);
  thread.scrollTop = thread.scrollHeight;
  const thinking = answering(text).map((p) => p.name);
  for (const n of thinking) orb(n)?.classList.add("thinking");
  try {
    if (current.startsWith("room:")) await post(`/api/rooms/${encodeURIComponent(current.slice(5))}`, { text });
    else await post(`/api/pals/${encodeURIComponent(current)}/talk`, { text });
  } finally {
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
  const id = new URLSearchParams(location.hash.slice(1)).get("post");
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
