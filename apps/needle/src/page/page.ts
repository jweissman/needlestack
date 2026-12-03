// The needle dashboard. It renders one snapshot (/api/dashboard) and acts
// through a few endpoints: run, apply, reject, and the room.

type Tile = { key: string; label: string; value: string; note?: string; series?: number[]; tone?: string };
type Entry = { id: string; what: string; state: string; pri: string; kind: string };
type Section = { label: string; path: string; title: string; emoji?: string; closed: number; items: number; open: number; defects: number; wanted: number; urgent: number; entries: Entry[] };
type Aspect = Omit<Section, "path" | "entries"> & { sections: Section[] };
type Dashboard = {
  project: { id: string; branch: string | null; head: string | null; dirty: number };
  headline: string[];
  tiles: Tile[];
  atlas: Aspect[];
  agents: { name: string; emoji: string; profile: string; role: "agent" | "worker"; working: boolean; job?: { id: number; subject: string | null; doing: string | null } }[];
  review: { job: number; subject: string | null; agent: { name: string; emoji: string } | null; summary: string | null; stat: string; gates: { name: string; status: string }[] }[];
  actions: { capability: string; label: string; running: number | null; last: { status: string; at: string } | null }[];
  defects: { id: string; what: string; pri: string; where: string | null }[];
  next: { id: string; what: string; for: string }[];
  activity: { text: string; at: string; tone?: string }[];
  room: { id: number; at: string; author: string; body: string; subject: string | null }[];
};

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const send = (url: string, body: unknown = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ago = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? "now" : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
};
const ME = "you";
const open = new Set<string>();
let last: Dashboard | null = null;
let pending: { text: string } | null = null;

function spark(series?: number[]): string {
  if (!series || series.length < 2) return "";
  const lo = Math.min(...series);
  const hi = Math.max(...series);
  const pts = series.map((v, i) => [(i / (series.length - 1)) * 64, hi === lo ? 12 : 22 - ((v - lo) / (hi - lo)) * 20]);
  const [x, y] = pts.at(-1)!;
  return `<svg viewBox="0 0 64 24" aria-hidden="true"><polyline points="${pts.map((p) => p.join(",")).join(" ")}"/><circle cx="${x}" cy="${y}" r="2"/></svg>`;
}

function bar(r: { closed: number; items: number; open: number; defects: number; wanted: number }, max: number): string {
  const w = (n: number) => (max ? (n / max) * 100 : 0);
  const other = Math.max(0, r.open - r.defects - r.wanted);
  const title = `${r.closed} done · ${r.defects} defects · ${r.wanted} wanted${other ? ` · ${other} other` : ""}`;
  return `<div class="bar" title="${title}"><i class="done" style="width:${w(r.closed)}%"></i><i class="defect" style="width:${w(r.defects)}%"></i><i class="want" style="width:${w(r.wanted)}%"></i><i class="other" style="width:${w(other)}%"></i></div>`;
}

function renderActions(d: Dashboard) {
  $("actions").innerHTML = d.actions
    .map((a) => {
      const tone = a.running ? "run" : a.last?.status === "passed" ? "good" : a.last ? "bad" : "";
      const tip = a.running ? "running" : a.last ? `${a.last.status} ${ago(a.last.at)} ago` : "not run yet";
      return `<button data-run="${esc(a.capability)}" title="${esc(tip)}" ${a.running ? "disabled" : ""}><span class="dot ${tone}"></span>${esc(a.label)}</button>`;
    })
    .join("");
}

function renderAtlas(d: Dashboard) {
  const max = Math.max(1, ...d.atlas.flatMap((a) => a.sections.map((s) => s.items)));
  $("atlas").innerHTML = d.atlas
    .map(
      (a) => `<div class="aspect">
        <div class="aspect-head"><span class="emoji">${esc(a.emoji ?? "")}</span><span class="title">${esc(a.title.toUpperCase())}</span>${bar(a, a.items)}<span class="count">${a.closed}/${a.items}</span></div>
        ${a.sections
          .map(
            (s) => `<button class="section" data-path="${esc(s.path)}"><span></span><span class="lab">${esc(s.label)}</span><span class="name">${esc(s.emoji ?? "")} ${esc(s.title)}${s.urgent ? `<span class="urgent">${s.urgent} urgent</span>` : ""}</span>${bar(s, max)}<span class="count">${s.open ? `${s.open} open` : "✓"}</span></button>
            ${open.has(s.path) ? `<ul class="items">${s.entries.filter((e) => e.state !== "closed").map((e) => `<li><span class="mono">${esc(e.id)}</span><span class="mono pri-${esc(e.pri)}">${esc(e.pri)}</span><span>${esc(e.what)}</span></li>`).join("") || "<li><span></span><span></span><span class='tag'>nothing open</span></li>"}</ul>` : ""}`,
          )
          .join("")}
      </div>`,
    )
    .join("");
}

function renderRoom(d: Dashboard) {
  const list = $("room");
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const face = (author: string) => /^\p{Extended_Pictographic}/u.exec(author)?.[0] ?? (author.startsWith("needle") ? "🪡" : "💬");
  list.innerHTML =
    d.room
      .map((m) => {
        if (m.author === ME) return `<li class="mine"><div class="body">${esc(m.body)}</div></li>`;
        const name = m.author.replace(/^\p{Extended_Pictographic}\S*\s*/u, "");
        return `<li><span class="face">${face(m.author)}</span><div><div class="who">${esc(name)} · ${ago(m.at)}</div><div class="body">${esc(m.body.length > 280 ? `${m.body.slice(0, 280)}…` : m.body)}</div></div></li>`;
      })
      .join("") + (pending ? `<li class="mine"><div class="body">${esc(pending.text)}</div></li><li class="thinking"><span class="face">…</span><div class="body">thinking</div></li>` : "");
  if (atBottom || pending) list.scrollTop = list.scrollHeight;
}

function render(d: Dashboard) {
  last = d;
  document.title = `needle · ${d.project.id}`;
  $("project").textContent = d.project.id;
  $("rev").textContent = `${d.project.branch ?? ""} ${d.project.head ?? ""}${d.project.dirty ? ` +${d.project.dirty}` : ""}`;
  $("headline").innerHTML = d.headline.map(esc).join("<br>");
  renderActions(d);
  $("tiles").innerHTML = d.tiles
    .map((t) => `<div class="tile ${t.tone ?? ""}"><div class="label">${esc(t.label)}</div><div class="value">${esc(t.value)}</div><div class="note">${esc(t.note ?? "")}</div>${spark(t.series)}</div>`)
    .join("");
  renderAtlas(d);
  $("review-card").hidden = !d.review.length;
  $("review").innerHTML = d.review
    .map(
      (r) => `<div class="rev"><span class="face">${esc(r.agent?.emoji ?? "🤖")}</span><div><div class="sub">${esc(r.subject ?? `job ${r.job}`)} <span class="tag">${esc(r.agent?.name ?? "")} · ${esc(r.stat)}</span></div><div class="sum">${esc(r.summary ?? "")}</div><div class="gates">${r.gates.map((g) => `<span><span class="dot ${g.status === "passed" ? "good" : "bad"}" style="display:inline-block"></span> ${esc(g.name)}</span>`).join("")}</div></div><div class="btns"><button data-reject="${r.job}">Reject</button><button class="apply" data-apply="${r.job}">Apply</button></div></div>`,
    )
    .join("");
  $("agents").innerHTML = d.agents
    .map((a) => `<div class="agent ${a.role} ${a.working ? "working" : ""}" title="${esc(`${a.role} · ${a.profile}${a.job?.doing ? ` — ${a.job.doing}` : ""}`)}"><div class="face">${esc(a.emoji)}</div><div class="nm">${esc(a.name)}</div><div class="doing">${esc(a.job ? (a.job.subject ?? `job ${a.job.id}`) : "idle")}</div></div>`)
    .join("");
  $("next").innerHTML = d.next.map((n) => `<li><span class="mono">${esc(n.id)}</span><span class="what" title="${esc(n.what)}">${esc(n.what)}</span><span class="tag ${n.for}">${n.for === "human" ? "you" : "agent"}</span></li>`).join("");
  $("defects").innerHTML =
    d.defects.map((x) => `<li><span class="mono pri-${esc(x.pri)}">${esc(x.id)}</span><span class="what" title="${esc(x.what)}">${esc(x.what)}</span><span class="tag">${esc(x.where?.split(" ")[0] ?? "")}</span></li>`).join("") ||
    "<li><span></span><span class='tag'>none open</span><span></span></li>";
  $("activity").innerHTML = d.activity
    .slice(0, 10)
    .map((a) => `<li><span class="${a.tone ?? ""}">${a.tone === "good" ? "✓" : a.tone === "bad" ? "✗" : "·"}</span><span class="what">${esc(a.text.replace(/^[✓✗]\s*/, ""))}</span><span class="tag">${ago(a.at)}</span></li>`)
    .join("");
  renderRoom(d);
}

let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const res = await fetch("/api/dashboard");
    if (res.ok) render((await res.json()) as Dashboard);
  } finally {
    refreshing = false;
  }
}

document.addEventListener("click", async (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-run],[data-path],[data-apply],[data-reject]");
  if (!el) return;
  if (el.dataset.path) {
    open.has(el.dataset.path) ? open.delete(el.dataset.path) : open.add(el.dataset.path);
    if (last) renderAtlas(last);
  } else if (el.dataset.run) {
    el.setAttribute("disabled", "");
    el.querySelector(".dot")?.setAttribute("class", "dot run");
    await send("/api/run", { capability: el.dataset.run });
    refresh();
  } else if (el.dataset.apply) {
    const res = await send(`/api/jobs/${el.dataset.apply}/apply`);
    if (!res.ok) alert((await res.json()).error);
    refresh();
  } else if (el.dataset.reject) {
    const reason = prompt("Why?");
    if (reason) await send(`/api/jobs/${el.dataset.reject}/reject`, { reason });
    refresh();
  }
});

$("say").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = (e.target as HTMLFormElement).elements.namedItem("text") as HTMLInputElement;
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  pending = { text };
  if (last) renderRoom(last);
  await send("/api/messages", { body: text, author: ME });
  // Poll briefly for the listener's answer.
  const before = last?.room.length ?? 0;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    await refresh();
    if ((last?.room.length ?? 0) >= before + 2) break;
  }
  pending = null;
  if (last) renderRoom(last);
});

refresh();
setInterval(refresh, 5000);
