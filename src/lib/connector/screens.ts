import { renderScreen } from "@/lib/connector-kit/screen";

const css = `
:root { --cd-text:#38332d; --cd-strong:#211e19; --cd-muted:#625b54; --cd-fill:#f4f1eb; --cd-fill-2:#e8e2d9; --cd-accent:#97341a; --cd-accent-soft:#f9e2d7; --cd-accent-text:#8b3019; --cd-ring:#97341a; }
:root[data-theme="dark"] { --cd-accent:#9c3a22; --cd-accent-soft:#492e24; --cd-accent-text:#ffbc9e; --cd-ring:#ffbc9e; }
@media (prefers-color-scheme: dark) { :root:not([data-theme]) { --cd-accent:#9c3a22; --cd-accent-soft:#492e24; --cd-accent-text:#ffbc9e; --cd-ring:#ffbc9e; } }
body { padding-bottom: 22px; }
.header { display:flex; gap:12px; align-items:center; margin-bottom:18px; }
.header h1 { font-size:24px; letter-spacing:-.025em; }
.header .icon { width:22px; height:22px; }
.mark { display:grid; place-items:center; width:44px; height:44px; flex:none; border-radius:12px; color:var(--cd-accent-text); background:var(--cd-accent-soft); }
.group { margin-top:18px; }
.group h2 { color:var(--cd-strong); margin:0 0 8px; }
.filters { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:14px; }
.filters .chip { font-size:13px; padding:8px 10px; }
.card { overflow-wrap:anywhere; }
.card .btn { margin-top:8px; min-height:44px; width:100%; }
.card + .card { margin-top:8px; }
.message { white-space:pre-wrap; overflow-wrap:anywhere; margin-top:6px; }
.muted { color:var(--cd-muted); font-size:13px; }
.empty { padding:14px; background:var(--cd-fill); border-radius:var(--cd-radius); }
.score { font-variant-numeric:tabular-nums; }
.back { margin-bottom:12px; }
.move { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:12px 0; }
.result { margin-top:10px; }
`;

const shared = `
var root = document.getElementById("root");
var stages = ["open", "booked", "quoted", "serviced"];
var labels = { open: "Open", booked: "Booked", quoted: "Quoted", serviced: "Serviced" };
var mainResult, activeStage = "all";
var at = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
});
function stage(value) { return labels[pick(value, stages, "open")]; }
function stamp(value) {
  if (typeof value !== "string" || !value) return "";
  var date = new Date(value);
  return isNaN(date.getTime()) ? "" : at.format(date);
}
function header(title, subtitle, glyph) {
  return '<div class="header"><span class="mark">' + icon(glyph) + '</span><div class="grow"><h1>' +
    esc(title) + '</h1><p class="sub">' + esc(subtitle) + '</p></div></div>';
}
function empty(label) { return '<p class="empty">' + esc(label) + '</p>'; }
function more(show, message) { return show ? '<p class="muted result">' + esc(message) + '</p>' : ''; }
function note(message) {
  root.innerHTML += '<p class="note" role="alert">' + esc(message) + '</p>';
}
function leadCard(row) {
  var leadDetails = [row.service, row.city].filter(Boolean).map(esc).join(" · ");
  return '<article class="card"><div class="row"><div class="grow"><p class="title">' + esc(row.name) +
    '</p><p class="meta">' + leadDetails + '</p></div><span class="tag">' + esc(stage(row.stage)) +
    '</span>' + (row.score == null ? '' : '<span class="tag accent score">' + num(row.score) + '</span>') +
    '</div><button class="btn soft" data-action="thread" data-lead="' + esc(row.leadId) +
    '">' + icon("chat") + 'View conversation</button></article>';
}
function thread(data, back) {
  var authors = { lead: "Lead", agent: "Mate", human: "Office" };
  var messages = (data.messages || []).map(function (row) {
    var author = authors[pick(row.author, ["lead", "agent", "human"], "lead")];
    return '<article class="card"><div class="row"><p class="title grow">' + esc(author) +
      (row.channel === "call_note" ? ' · Call note' : '') + '</p><span class="muted">' +
      esc(stamp(row.at)) + '</span></div><p class="message">' + esc(row.body) + '</p></article>';
  }).join("");
  return (back ? '<button class="btn soft back" data-action="back">Back to leads</button>' : '') +
    header(data.name || "Unnamed lead", "Conversation", "chat") + (messages || empty("No messages or call notes yet.")) +
    more(data.more, "Showing the 10 latest messages and call notes.");
}
function leadActions(event, redraw) {
  var button = event.target.closest("[data-action]");
  if (!button) return;
  var action = button.getAttribute("data-action");
  if (action === "back") return redraw(mainResult);
  if (action === "filter") {
    activeStage = pick(button.getAttribute("data-stage"), ["all"].concat(stages), "all");
    return redraw(mainResult);
  }
  if (action !== "thread") return;
  button.disabled = true;
  app.callTool("lead_conversation", { leadId: button.getAttribute("data-lead") }).then(function (data) {
    root.innerHTML = thread(data, true);
  }).catch(function (error) {
    button.disabled = false;
    note(error.message);
  });
}
`;

const scripts = {
  pipeline: `
function draw(data) {
  var groups = (data.groups || []).filter(function (group) { return activeStage === "all" || activeStage === group.stage; });
  var filters = (data.groups || []).length < 2 ? '' : '<div class="filters">' +
    ["all"].concat(stages).map(function (item) {
      return '<button class="chip" data-action="filter" data-stage="' + item + '" aria-pressed="' +
        (item === activeStage) + '">' + (item === "all" ? "All" : esc(stage(item))) + '</button>';
    }).join("") + '</div>';
  root.innerHTML = header("Pipeline", "Latest leads by stage", "list") + filters +
    more(data.scoresAvailable === false, "Live scores are temporarily unavailable.") +
    groups.map(function (group) {
      return '<div class="group"><h2>' + esc(stage(group.stage)) + '</h2>' +
        ((group.leads || []).map(leadCard).join("") || empty("No leads at this stage.")) +
        more(group.more, "Showing the 5 newest leads.") + '</div>';
    }).join("");
}
app.onResult(function (data) { mainResult = data; activeStage = "all"; draw(data); });
root.addEventListener("click", function (event) { leadActions(event, draw); });
`,
  hot: `
function draw(data) {
  root.innerHTML = header("Hot leads", "Ranked by live score", "lightning") +
    ((data.leads || []).map(leadCard).join("") || empty("No active leads with a score.")) +
    more(data.partial, "Score scan reached its limit. Some leads may be missing.");
}
app.onResult(function (data) { mainResult = data; draw(data); });
root.addEventListener("click", function (event) { leadActions(event, draw); });
`,
  conversation: `
app.onResult(function (data) { root.innerHTML = thread(data, false); });
`,
  appointments: `
app.onResult(function (data) {
  var today = data.window === "today";
  var rows = (data.appointments || []).map(function (row) {
    return '<article class="card"><p class="title">' + esc(row.name) +
      '</p><p class="meta">' + esc(row.service) + '</p><p class="meta">' + icon("clock") +
      esc(stamp(row.at)) + '</p></article>';
  }).join("");
  root.innerHTML = header("Appointments", today ? "Today · Mountain time" : "Next 7 days · Mountain time", "calendar") +
    (rows || empty("No appointments in this window.")) + more(data.more, "Showing the first 15 appointments.");
});
`,
  activity: `
app.onResult(function (data) {
  var rows = (data.events || []).map(function (row) {
    return '<article class="card"><p class="title">' + esc(row.message || row.kind) +
      '</p><p class="meta">' + esc([row.agent, stamp(row.at)].filter(Boolean).join(" · ")) + '</p></article>';
  }).join("");
  root.innerHTML = header("Recent activity", "Latest Mate events", "bell") +
    (rows || empty("No activity yet.")) + more(data.more, "Showing the 12 latest events.");
});
`,
  stage: `
var current;
function draw(data) {
  current = data;
  var pending = data.state === "preview";
  root.innerHTML = header(pending ? "Review stage change" : "Lead stage", data.name, "check") +
    '<article class="card"><div class="move"><span class="tag">' + esc(stage(data.from)) +
    '</span><span aria-hidden="true">→</span><span class="tag accent">' + esc(stage(data.to)) + '</span></div>' +
    (pending ? '<button class="btn" data-action="confirm">Confirm move to ' + esc(stage(data.to)) + '</button>' :
      '<p class="result">' + (data.state === "changed" ? "Stage updated." : "Already at this stage.") + '</p>') +
    '</article>';
}
app.onResult(draw);
root.addEventListener("click", function (event) {
  var button = event.target.closest('[data-action="confirm"]');
  if (!button || !current || current.state !== "preview" || button.disabled) return;
  button.disabled = true;
  app.callTool("move_lead_stage", {
    leadId: current.leadId, stage: current.to, confirm: true, confirmation: current.confirmation
  }).then(function (data) {
    draw(data);
    app.tellModel("Lead stage changed to " + stage(data.to) + ".");
  }).catch(function (error) { draw(current); note(error.message); });
});
`,
};

export type ScreenName = keyof typeof scripts;
const titles: Record<ScreenName, string> = {
  pipeline: "Pipeline",
  hot: "Hot leads",
  conversation: "Lead conversation",
  appointments: "Appointments",
  activity: "Recent activity",
  stage: "Lead stage change",
};

export const screens = Object.fromEntries(
  (Object.keys(titles) as ScreenName[]).map(key => [key, {
    uri: `ui://mate-leads/${key}.html`,
    name: titles[key],
    html: renderScreen({ title: titles[key], css, script: shared + scripts[key] }),
  }]),
) as Record<ScreenName, { uri: string; name: string; html: string }>;
