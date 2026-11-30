// The project page: the same orientation `needle` prints, refreshed live.
// Every row keeps its source and age so stale facts read as stale.

type Fact = { text: string; source: string; at: string; ref?: string };
type Job = { id: number; goal: string; status: string; pilot: string | null; created_at: string; summary: string | null; doing?: string | null };
type Outputs = { patch?: string | null; stat?: string; gates?: { name: string; status: string }[]; summary?: string | null };
type Orientation = {
  project: { id: string; mode: string; posture: string; revision: string | null };
  observed_at: string;
  in_flight: Job[];
  attention: Fact[];
  recent: Fact[];
  register: { observed_at: string; stats: Record<string, number>; attention: { id: string; what: string; pri: string }[] } | null;
  runners: { id: string; revision: string; capabilities: string[]; seen_at: string }[];
  schedules: { name: string; cron: string; action: string; last_run_at: string | null; next_at: string | null; due: boolean }[];
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 0) return "soon";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

const tone = (text: string) => (/✓|passed|done/.test(text) ? "ok" : /✗|failed|regress|error/.test(text) ? "bad" : /decision|held|due/.test(text) ? "hold" : "");
const row = (main: string, sub: string, ref?: string) =>
  `<li${ref ? ` data-ref="${esc(ref)}"` : ""}><span class="${tone(main)}">${esc(main)}</span><small>${esc(sub)}</small></li>`;
const list = (id: string, rows: string[], empty: string) => ($(id).innerHTML = rows.join("") || `<li class="dim">${esc(empty)}</li>`);

async function refresh() {
  const o = (await (await fetch("/api/orient")).json()) as Orientation;
  document.title = `needle · ${o.project.id}`;
  $("project").textContent = o.project.id;
  $("meta").textContent = `${o.project.revision ?? "no revision"} · ${o.project.mode} · posture ${o.project.posture} · observed ${ago(o.observed_at)}`;
  list("attention", o.attention.map((f) => row(f.text, `${f.source} · ${ago(f.at)}`, f.ref)), "Nothing needs attention.");
  list("inflight", o.in_flight.map((j) => row(`job ${j.id} · ${j.status} · ${j.goal}`, `${j.doing ? `${j.doing} · ` : ""}${j.pilot ?? "no pilot"} · started ${ago(j.created_at)}`, `job:${j.id}`)), "Nothing in flight.");
  list("recent", o.recent.map((f) => row(f.text, `${f.source} · ${ago(f.at)}`, f.ref)), "No activity yet.");
  const r = o.register;
  $("register").innerHTML = r
    ? `<div class="stats"><span><b>${r.stats.open ?? 0}</b>open</span><span><b>${r.stats.openDefects ?? 0}</b>defects</span><span><b>${r.stats.items ?? 0}</b>items</span></div>
       <ul>${r.attention.map((i) => row(`${i.id} ${i.pri} · ${i.what}`, "open, high priority")).join("")}</ul>
       <p class="dim">from verify · ${ago(r.observed_at)}</p>`
    : `<p class="dim">Not observed yet. Run <code>needle run verify</code>.</p>`;
  list("schedules", o.schedules.map((s) => row(`${s.name} · ${s.action}${s.due ? " · due" : ""}`, `${s.cron} · last ${ago(s.last_run_at)} · next ${s.next_at ? new Date(s.next_at).toLocaleString() : "—"}`)), "No schedules in the Needlefile.");
  list("runners", o.runners.map((x) => row(`${x.id} at ${x.revision}`, `${x.capabilities.length} capabilities · seen ${ago(x.seen_at)}`)), "No runner has said hello yet.");
  const ms = (await (await fetch("/api/messages")).json()) as { author: string; body: string; at: string; subject: string | null }[];
  list("messages", ms.slice(-12).map((m) => row(m.body, `${m.author}${m.subject ? ` → ${m.subject}` : ""} · ${ago(m.at)}`, m.subject ?? undefined)), "The room is quiet.");
}

async function showJob(id: string) {
  const d = await (await fetch(`/api/jobs/${id}`)).json();
  const panel = $("detail");
  panel.hidden = false;
  panel.innerHTML = `<button id="close">Close</button>
    <h1>job ${esc(d.job.id)} · ${esc(d.job.status)}</h1><p>${esc(d.job.goal)}</p>
    <p class="dim">${esc(d.job.pilot ?? "no pilot")} · ${esc(d.job.runner ?? "")} · ${esc(d.job.origin)}</p>
    ${d.job.summary ? `<p>${esc(d.job.summary)}</p>` : ""}
    ${d.job.kind === "agent" ? agentDetail(d) : ""}
    <h2>Trace</h2><pre>${d.trace.map((t: { at: string; actor: string; kind: string; body: string }) => esc(`${t.at.slice(11, 19)}  ${t.actor}  ${t.kind}  ${t.body}`)).join("\n")}</pre>
    <h2>Receipts</h2><pre>${esc(JSON.stringify(d.runs.map((r: { receipt: unknown }) => r.receipt), null, 2))}</pre>`;
  $("close").onclick = () => (panel.hidden = true);
  const act = async (what: "cancel" | "apply") => {
    const res = await fetch(`/api/jobs/${id}/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return void ($("act-error").textContent = String(body.error ?? res.statusText));
    await refresh();
    showJob(id);
  };
  document.getElementById("cancel")?.addEventListener("click", () => act("cancel"));
  document.getElementById("apply")?.addEventListener("click", () => act("apply"));
}

// Runs come newest first, so runs[0] holds the latest receipt.
function agentDetail(d: { job: { status: string }; runs: { receipt: { outputs: Outputs } }[]; events: { at: string; kind: string; message?: string }[] }): string {
  const o = d.runs[0]?.receipt.outputs ?? {};
  const gates = o.gates ?? [];
  const canCancel = d.job.status === "queued" || d.job.status === "running";
  const canApply = !!o.patch && gates.every((g) => g.status === "passed");
  return `${canCancel || canApply ? `<p>${canCancel ? `<button id="cancel">Cancel</button> ` : ""}${canApply ? `<button id="apply">Apply</button>` : ""}</p>` : ""}
    <p id="act-error" class="bad"></p>
    ${d.runs[0] ? `<h2>Result</h2>${o.summary ? `<p>${esc(o.summary)}</p>` : ""}
    <ul>${gates.map((g) => row(`${g.name} ${g.status}`, "gate")).join("") || `<li class="dim">No gates.</li>`}</ul>
    <pre>${esc(o.stat || "no changes")}</pre>` : ""}
    <h2>Agent</h2><pre>${d.events.filter((e) => e.kind !== "output").map((e) => esc(`${e.at.slice(11, 19)}  ${e.kind}  ${e.message ?? ""}`)).join("\n") || "No events yet."}</pre>`;
}

document.addEventListener("click", (e) => {
  const ref = (e.target as HTMLElement).closest("[data-ref]")?.getAttribute("data-ref");
  if (ref?.startsWith("job:")) showJob(ref.slice(4));
});

// Agent jobs pick an agent profile instead of a pilot.
const ask = $<HTMLFormElement>("ask");
const field = (name: string) => ask.elements.namedItem(name) as HTMLSelectElement;
function toggleAgent() {
  const agent = field("kind").value === "agent";
  field("agent").hidden = !agent;
  field("pilot").hidden = agent;
}
field("kind").onchange = toggleAgent;
fetch("/api/agents")
  .then((r) => r.json())
  .then((names: string[]) => (field("agent").innerHTML = names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("")));

ask.onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target as HTMLFormElement);
  const goal = String(f.get("q") ?? "").trim();
  if (!goal) return;
  const body = f.get("kind") === "agent" ? { goal, kind: "agent", agent: f.get("agent") } : { goal, kind: f.get("kind"), pilot: f.get("pilot") };
  const res = await fetch("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const job = await res.json();
  (e.target as HTMLFormElement).reset();
  toggleAgent();
  await refresh();
  if (job.id) showJob(String(job.id));
};

$<HTMLFormElement>("post").onsubmit = async (e) => {
  e.preventDefault();
  const input = (e.target as HTMLFormElement).elements.namedItem("body") as HTMLInputElement;
  if (!input.value.trim()) return;
  await fetch("/api/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: input.value }) });
  input.value = "";
  refresh();
};

refresh();
setInterval(refresh, 4000);
