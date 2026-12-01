type Post = { id: string; at: string; from: { name: string; emoji?: string; kind: string }; to?: string; board: string; subject?: string; body: string };
type Pal = { name: string; emoji: string; voice: string; cron?: string; reads: string[]; last: Post | null };
type Presence = { id: string; kind: string; name: string; emoji?: string; what: string; intent: string; pid: number; url?: string; pal?: string; parent?: string; detail?: Record<string, string | number>; since: string };
type Lobby = { lobby: Presence[]; bindings: { pal: string; label: string }[]; pals: number };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const when = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

let you = "you";
let pals: Pal[] = [];
let current = "inbox";
let arrivedId: string | null = null;

let here: Lobby = { lobby: [], bindings: [], pals: 0 };

async function loadPals() {
  const r = await (await fetch("/api/pals")).json();
  here = await (await fetch("/api/lobby")).json();
  you = r.you;
  pals = r.pals;
  const puppeted = new Set(here.lobby.filter((p) => p.pal).map((p) => p.pal));
  const bound = new Set(here.bindings.map((b) => b.pal));
  $("pals").innerHTML = pals
    .map(
      (p) =>
        `<button class="pal" data-name="${esc(p.name)}" title="${esc(p.name)}${puppeted.has(p.name) ? " · being steered now" : bound.has(p.name) ? " · bound" : ""}"><span class="face">${esc(p.emoji)}${puppeted.has(p.name) ? '<i class="badge">🔌</i>' : ""}</span><span class="who">${esc(p.name.split("-").pop())}</span></button>`,
    )
    .join("");
  $("lobby-count").textContent = here.lobby.length ? String(here.lobby.length) : "";
  const grid = $("animals");
  if (!grid.childElementCount)
    grid.innerHTML = (r.animals as { name: string; emoji: string }[])
      .map((a, i) => `<label title="${esc(a.name)}"><input type="radio" name="animal" value="${esc(a.name)}" ${i === 0 ? "checked" : ""}/><span>${esc(a.emoji)}</span></label>`)
      .join("");
  mark();
}

function mark() {
  document.querySelectorAll<HTMLElement>(".pal").forEach((b) => b.classList.toggle("on", b.dataset.name === current));
}

function bubble(p: Post): string {
  const mine = p.from.kind === "person" && p.from.name === you;
  const head = !mine && (current === "inbox" || current.startsWith("room:")) ? `${p.from.emoji ?? "🤖"} ${p.from.name}${p.subject ? ` · ${p.subject}` : ""}\n` : "";
  return `<li class="${mine ? "mine" : ""}${p.id === arrivedId ? " marked" : ""}" data-id="${esc(p.id)}">${esc(head + p.body)}<small>${when(p.at)}</small></li>`;
}

const KINDS: [string, string][] = [["service", "Services"], ["worker", "Workers"], ["agent", "Agents"], ["puppet", "Pals being steered"], ["pal", "Pals"]];
const since = (iso: string) => {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
};

function showLobby() {
  $("face").textContent = "🚪";
  $("name").textContent = "Lobby";
  $("about").textContent = `${here.lobby.length} running · ${here.pals} pals · ${here.bindings.length} binding${here.bindings.length === 1 ? "" : "s"}`;
  $<HTMLInputElement>("say").hidden = true;
  const groups = KINDS.map(([k, title]) => [title, here.lobby.filter((p) => p.kind === k)] as const).filter(([, ps]) => ps.length);
  const row = (p: Presence) =>
    `<li class="presence"><span class="face">${esc(p.emoji ?? "•")}</span><div><b>${esc(p.name)}</b> <code>${esc(p.what)}</code><p>${esc(p.intent)}</p><small>${[
      p.pal ? `through ${esc(p.pal)}` : "",
      p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : "",
      ...Object.entries(p.detail ?? {}).map(([k, v]) => `${esc(k)} ${esc(v)}`),
      `pid ${p.pid}`,
      `up ${since(p.since)}`,
    ]
      .filter(Boolean)
      .join(" · ")}</small></div></li>`;
  const bindings = here.bindings.length ? `<li class="group">Bindings</li>${here.bindings.map((b) => `<li class="presence"><span class="face">🔑</span><div><b>${esc(b.label)}</b> may speak through <b>${esc(b.pal)}</b></div></li>`).join("")}` : "";
  $("thread").innerHTML =
    groups.map(([title, ps]) => `<li class="group">${esc(title)}</li>${ps.map(row).join("")}`).join("") + bindings ||
    `<li class="empty">Nothing is running. Start something: <code>pals view</code>, <code>needle serve</code>, <code>hs listen</code></li>`;
}

async function show(name: string) {
  current = name;
  mark();
  if (name === "lobby") return showLobby();
  const pal = pals.find((p) => p.name === name);
  const room = name.startsWith("room:") ? name.slice(5) : null;
  $("face").textContent = pal ? pal.emoji : room ? "🛋️" : "📬";
  $("name").textContent = pal ? pal.name : room ? "Together" : "Inbox";
  $("about").textContent = pal ? `${pal.voice}${pal.cron ? ` · ${pal.cron}` : ""}` : room ? pals.map((p) => p.emoji).join(" ") : "";
  $<HTMLInputElement>("say").hidden = !pal && !room;
  const url = pal ? `/api/pals/${encodeURIComponent(name)}/conversation` : room ? `/api/rooms/${encodeURIComponent(room)}` : "/api/inbox";
  const thread = (await (await fetch(url)).json()) as Post[];
  $("thread").innerHTML = thread.length ? thread.map(bubble).join("") : `<li class="empty">${pal ? `Say hi to ${esc(pal.emoji)}` : room ? "Everyone's here. Say something." : "Nothing here yet"}</li>`;
  $("thread").scrollTop = $("thread").scrollHeight;
}

document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>(".pal");
  if (b?.dataset.name) show(b.dataset.name);
});

$<HTMLFormElement>("say").onsubmit = async (e) => {
  e.preventDefault();
  const input = (e.target as HTMLFormElement).elements.namedItem("text") as HTMLInputElement;
  const text = input.value.trim();
  if (!text || current === "inbox") return;
  input.value = "";
  const thread = $("thread");
  thread.querySelector(".empty")?.remove();
  thread.insertAdjacentHTML("beforeend", `<li class="mine">${esc(text)}<small>now</small></li><li class="typing">…</li>`);
  thread.scrollTop = thread.scrollHeight;
  if (current.startsWith("room:")) await post(`/api/rooms/${encodeURIComponent(current.slice(5))}`, { text });
  else await post(`/api/pals/${encodeURIComponent(current)}/talk`, { text });
  await show(current);
};

$("adopt").onclick = () => $<HTMLDialogElement>("adoption").showModal();
$<HTMLDialogElement>("adoption").addEventListener("close", async () => {
  const dialog = $<HTMLDialogElement>("adoption");
  if (dialog.returnValue !== "ok") return;
  const f = new FormData($<HTMLFormElement>("adopt-form"));
  const voice = String(f.get("voice"));
  const res = await post("/api/pals", { animal: f.get("animal"), voice, reads: voice === "digest" ? ["*"] : [] });
  const pal = await res.json();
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
  await show(view === "room:lounge" ? "room:lounge" : view);
  const li = document.querySelector<HTMLElement>(`#thread li[data-id="${CSS.escape(id)}"]`);
  if (li) {
    li.scrollIntoView({ block: "center", behavior: "smooth" });
    li.classList.add("arrived");
  }
  return true;
}
window.addEventListener("hashchange", arrive);

await loadPals();
if (!(await arrive())) await show(pals[0]?.name ?? "inbox");
setInterval(async () => {
  if (document.activeElement?.tagName === "INPUT") return;
  await loadPals();
  await show(current);
}, 8000);
