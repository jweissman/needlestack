// The project page: the same orientation `needle` prints, refreshed live.
// Every row keeps its source and age so stale facts read as stale.

type Fact = { text: string; source: string; at: string; ref?: string };
type Job = { id: number; goal: string; status: string; pilot: string | null; created_at: string; summary: string | null; doing?: string | null; agent?: { name: string; emoji: string } | null };
type Outputs = { patch?: string | null; stat?: string; gates?: { name: string; status: string }[]; summary?: string | null };
type Orientation = {
  headline?: string[];
  project: { id: string; mode: string; posture: string; revision: string | null };
  observed_at: string;
  in_flight: Job[];
  attention: Fact[];
  recent: Fact[];
  register: { observed_at: string; stats: Record<string, number>; attention: { id: string; what: string; pri: string }[] } | null;
  runners: { id: string; revision: string; capabilities: string[]; seen_at: string }[];
  schedules: { name: string; cron: string; action: string; last_run_at: string | null; next_at: string | null; due: boolean }[];
  plan: {
    observed_at: string;
    initiatives: { id: string; what: string; state: string; pri: string; closed: number; total: number; inProgress: string[]; ready: string[]; waitingOn: string[] }[];
    next: { item: { id: string; what: string }; score: number; reasons: string[]; for: "agent" | "human" }[];
  } | null;
  review: { job: number; subject: string | null; stat: string }[];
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
  $("headline").innerHTML = (o.headline ?? []).map(esc).join("<br>");
  $("meta").textContent = `${o.project.revision ?? "no revision"} · ${o.project.mode} · posture ${o.project.posture} · observed ${ago(o.observed_at)}`;
  list("attention", o.attention.map((f) => row(f.text, `${f.source} · ${ago(f.at)}`, f.ref)), "Nothing needs attention.");
  list("inflight", o.in_flight.map((j) => row(`${j.agent ? `${j.agent.emoji} ${j.agent.name} · ` : ""}job ${j.id} · ${j.status} · ${j.goal.split("\n")[0]}`, `${j.doing ? `${j.doing} · ` : ""}${j.pilot ?? "no pilot"} · started ${ago(j.created_at)}`, `job:${j.id}`)), "Nothing in flight.");
  list("recent", o.recent.map((f) => row(f.text, `${f.source} · ${ago(f.at)}`, f.ref)), "No activity yet.");
  const r = o.register;
  $("register").innerHTML = r
    ? `<div class="stats"><span><b>${r.stats.open ?? 0}</b>open</span><span><b>${r.stats.openDefects ?? 0}</b>defects</span><span><b>${r.stats.items ?? 0}</b>items</span></div>
       <ul>${r.attention.map((i) => row(`${i.id} ${i.pri} · ${i.what}`, "open, high priority")).join("")}</ul>
       <p class="dim">from verify · ${ago(r.observed_at)}</p>`
    : `<p class="dim">Not observed yet. Run <code>needle run verify</code>.</p>`;
  renderPlan(o);
  list("schedules", o.schedules.map((s) => row(`${s.name} · ${s.action}${s.due ? " · due" : ""}`, `${s.cron} · last ${ago(s.last_run_at)} · next ${s.next_at ? new Date(s.next_at).toLocaleString() : "—"}`)), "No schedules in the Needlefile.");
  list("runners", o.runners.map((x) => row(`${x.id} at ${x.revision}`, `${x.capabilities.length} capabilities · seen ${ago(x.seen_at)}`)), "No runner has said hello yet.");
  const ms = (await (await fetch("/api/messages")).json()) as { author: string; body: string; at: string; subject: string | null }[];
  list("messages", ms.slice(-12).map((m) => row(m.body, `${m.author}${m.subject ? ` → ${m.subject}` : ""} · ${ago(m.at)}`, m.subject ?? undefined)), "The room is quiet.");
}

// The plan comes from the latest register observation; the review queue is live job state.
function renderPlan(o: Orientation) {
  const p = o.plan;
  $("plan-meta").textContent = p ? `from the register · observed ${ago(p.observed_at)}` : "";
  list(
    "initiatives",
    (p?.initiatives ?? []).filter((i) => i.state !== "closed").map((i) =>
      `<li><span>${esc(`${i.id} ${i.pri} · ${i.what}`)}</span><span class="bar"><i style="width:${i.total ? Math.round((i.closed / i.total) * 100) : 0}%"></i></span>
       <small>${esc(`${i.closed}/${i.total} closed · ${i.waitingOn.length ? `waits on ${i.waitingOn.join(" ")}` : `${i.ready.length} ready${i.inProgress.length ? ` · ${i.inProgress.length} in progress` : ""}`}`)}</small></li>`),
    p ? "No open initiatives." : "Not observed yet. Run needle plan.",
  );
  list("next", (p?.next ?? []).slice(0, 5).map((n) => row(`${n.item.id} · ${n.item.what}`, `for ${n.for} · ${n.reasons.join("; ")}`)), p ? "Nothing is ready." : "Not observed yet.");
  list(
    "review",
    o.review.map((r) =>
      `<li><span>${esc(`job ${r.job}${r.subject ? ` · ${r.subject}` : ""}`)}</span><small>${esc(r.stat)}</small>
       <span class="acts"><button data-act="patch" data-job="${r.job}">Patch</button><button data-act="apply" data-job="${r.job}">Apply</button><button data-act="reject" data-job="${r.job}">Reject</button></span></li>`),
    "No patches awaiting review.",
  );
}

async function review(act: string, id: string) {
  if (act === "patch") {
    const d = await (await fetch(`/api/jobs/${id}/patch`)).json();
    const panel = $("detail");
    panel.hidden = false;
    panel.innerHTML = `<button id="close">Close</button><h1>job ${esc(id)} · patch</h1>
      ${d.summary ? `<p>${esc(d.summary)}</p>` : ""}
      <ul>${(d.gates ?? []).map((g: { name: string; status: string }) => row(`${g.name} ${g.status}`, "gate")).join("") || `<li class="dim">No gates.</li>`}</ul>
      <pre>${esc(d.stat || "")}</pre><pre>${esc(d.patch ?? d.error ?? "no patch")}</pre>`;
    $("close").onclick = () => (panel.hidden = true);
    return;
  }
  const reason = act === "reject" ? prompt(`Why reject job ${id}?`)?.trim() : "";
  if (act === "reject" && !reason) return;
  const res = await fetch(`/api/jobs/${id}/${act}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(act === "reject" ? { reason } : {}) });
  if (!res.ok) alert(String((await res.json().catch(() => ({}))).error ?? res.statusText));
  await refresh();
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
  const btn = (e.target as HTMLElement).closest("[data-act]");
  if (btn) return void review(btn.getAttribute("data-act")!, btn.getAttribute("data-job")!);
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
