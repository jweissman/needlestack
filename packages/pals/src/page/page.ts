type Post = { id: string; at: string; from: { name: string; emoji?: string; kind: string }; to?: string; board: string; subject?: string; body: string };
type Pal = { name: string; emoji: string; voice: string; cron?: string; reads: string[]; last: Post | null };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const when = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

let you = "you";
let pals: Pal[] = [];
let current = "inbox";

async function loadPals() {
  const r = await (await fetch("/api/pals")).json();
  you = r.you;
  pals = r.pals;
  $("pals").innerHTML = pals
    .map((p) => `<button class="pal" data-name="${esc(p.name)}" title="${esc(p.name)}"><span class="face">${esc(p.emoji)}</span><span class="who">${esc(p.name.split("-").pop())}</span></button>`)
    .join("");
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
  return `<li class="${mine ? "mine" : ""}">${esc(head + p.body)}<small>${when(p.at)}</small></li>`;
}

async function show(name: string) {
  current = name;
  mark();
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

await loadPals();
await show(pals[0]?.name ?? "inbox");
setInterval(() => document.activeElement?.tagName !== "INPUT" && show(current), 8000);
