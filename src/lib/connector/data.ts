import { createServiceClient } from "@/lib/supabase/service";
import { fetchLiveScores, type LiveScoreQuery } from "@/lib/leads/liveScores";
import { PIPELINE_STATUSES, type LeadStatus } from "@/lib/metrics/leads";
import { ToolInputError } from "@/lib/connector-kit/server";

const LEAD_COLUMNS = "id, name, service, city, status, created_at";
const PIPELINE_LIMIT = 5;
const HOT_LIMIT = 10;
const HOT_STAGES = PIPELINE_STATUSES.filter(stage => stage !== "serviced");
const SCORE_PAGE = 100;
const MAX_SCORE_PAGES = 20;
export const DISPLAY_ZONE = "America/Denver";

type LeadRow = {
  id: string; name: string | null; service: string | null; city: string | null;
  status: LeadStatus; created_at: string;
};
type ScoreRow = { lead_id: string; score: number };
type ThreadRow = { author: string; channel: string; body: string; created_at: string };
type AppointmentRow = { customer_name: string | null; service: string | null; starts_at: string };
type EventRow = { agent: string | null; kind: string; message: string; created_at: string };

export function clip(value: string | null, max = 56): string {
  if (!value) return "";
  // Preserve newlines in messages. Omit other control characters from chat output.
  const clean = Array.from(value, char => char !== "\n" && /\p{Cc}/u.test(char) ? " " : char)
    .join("").trim();
  return clean.length <= max ? clean : clean.slice(0, max - 1).trimEnd() + "…";
}

function summarize(lead: LeadRow, score: number | null) {
  return {
    leadId: lead.id,
    name: clip(lead.name) || "Unnamed lead",
    service: clip(lead.service),
    city: clip(lead.city),
    stage: lead.status,
    score,
  };
}

export async function pipeline(sessionId: string, stage?: LeadStatus) {
  const db = createServiceClient();
  const stages = stage ? [stage] : PIPELINE_STATUSES;
  const raw = await Promise.all(stages.map(async key => {
    const { data, error } = await db.from("client_leads").select(LEAD_COLUMNS)
      .eq("session_id", sessionId).eq("is_test", false).eq("status", key)
      .order("created_at", { ascending: false }).order("id").limit(PIPELINE_LIMIT + 1)
      .returns<LeadRow[]>();
    if (error || !data) throw new ToolInputError("The pipeline is temporarily unavailable.");
    return { stage: key, more: data.length > PIPELINE_LIMIT, leads: data.slice(0, PIPELINE_LIMIT) };
  }));
  const ids = raw.flatMap(group => group.leads.map(row => row.id));
  const scores = await fetchLiveScores(db as unknown as LiveScoreQuery, sessionId, ids);
  return {
    scoresAvailable: scores.status === "live",
    groups: raw.map(group => ({
      stage: group.stage,
      more: group.more,
      leads: group.leads.map(row => summarize(row, scores.status === "live" ? scores.scores.get(row.id) ?? null : null)),
    })),
  };
}

/** Rank against the live score view, then intersect each page with eligible lead rows. */
export async function hotLeads(sessionId: string) {
  const db = createServiceClient();
  const leads: ReturnType<typeof summarize>[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < MAX_SCORE_PAGES; page += 1) {
    const { data: scores, error } = await db.from("client_lead_scores").select("lead_id, score")
      .eq("session_id", sessionId).not("score", "is", null)
      .order("score", { ascending: false }).order("lead_id")
      .range(page * SCORE_PAGE, (page + 1) * SCORE_PAGE - 1).returns<ScoreRow[]>();
    if (error || !scores) throw new ToolInputError("Live lead scores are temporarily unavailable.");
    if (!scores.length) return { leads, partial: false };
    const { data: eligible, error: leadError } = await db.from("client_leads").select(LEAD_COLUMNS)
      .eq("session_id", sessionId).eq("is_test", false).in("status", HOT_STAGES)
      .in("id", scores.map(row => row.lead_id)).returns<LeadRow[]>();
    if (leadError || !eligible) throw new ToolInputError("Hot leads are temporarily unavailable.");
    const byId = new Map(eligible.map(row => [row.id, row]));
    for (const row of scores) {
      const lead = byId.get(row.lead_id);
      if (!lead || seen.has(lead.id)) continue;
      seen.add(lead.id);
      leads.push(summarize(lead, row.score));
      if (leads.length === HOT_LIMIT) return { leads, partial: false };
    }
    if (scores.length < SCORE_PAGE) return { leads, partial: false };
  }
  return { leads, partial: true };
}

export async function connectorLead(sessionId: string, leadId: string) {
  const { data, error } = await createServiceClient().from("client_leads")
    .select("id, name, status, status_updated_at")
    .eq("session_id", sessionId).eq("id", leadId).eq("is_test", false).maybeSingle();
  if (error) throw new ToolInputError("The lead is temporarily unavailable.");
  if (!data || !PIPELINE_STATUSES.includes(data.status)) throw new ToolInputError("Lead not found.");
  return {
    id: leadId,
    name: clip(data.name) || "Unnamed lead",
    status: data.status as LeadStatus,
    updatedAt: (data.status_updated_at ?? null) as string | null,
  };
}

export async function conversation(sessionId: string, leadId: string) {
  const lead = await connectorLead(sessionId, leadId);
  // Mate's dashboard uses this tenant-scoped mirror of J&C SMS turns. The
  // legacy jc_sms_conversations table has no session_id and is never queried here.
  const { data, error } = await createServiceClient().from("lead_messages")
    .select("author, channel, body, created_at")
    .eq("session_id", sessionId).eq("lead_id", lead.id)
    .in("channel", ["sms", "call_note"])
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(11)
    .returns<ThreadRow[]>();
  if (error || !data) throw new ToolInputError("The conversation is temporarily unavailable.");
  return {
    leadId, name: lead.name, more: data.length > 10,
    messages: data.slice(0, 10).reverse().map(row => ({
      author: clip(row.author, 20), channel: clip(row.channel, 20), body: clip(row.body, 400), at: row.created_at,
    })),
  };
}

const localDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: DISPLAY_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});
const zoneOffset = new Intl.DateTimeFormat("en", { timeZone: DISPLAY_ZONE, timeZoneName: "shortOffset" });

function denverMidnight(utcCalendarDate: number) {
  // 06:00 UTC is at or just before midnight in Denver. Either instant uses
  // the offset in effect at midnight, including on the two DST change dates.
  const reference = new Date(utcCalendarDate + 6 * 3_600_000);
  const offset = zoneOffset.formatToParts(reference).find(part => part.type === "timeZoneName")!.value;
  return new Date(utcCalendarDate - Number(offset.slice(3)) * 3_600_000).toISOString();
}

export async function appointments(sessionId: string, window: "today" | "upcoming", now = new Date()) {
  const date = Date.parse(`${localDate.format(now)}T00:00:00Z`);
  const start = window === "today" ? denverMidnight(date) : now.toISOString();
  const end = denverMidnight(date + (window === "today" ? 1 : 8) * 86_400_000);
  const { data, error } = await createServiceClient().from("client_appointments")
    .select("customer_name, service, starts_at").eq("session_id", sessionId)
    .gte("starts_at", start).lt("starts_at", end).order("starts_at").order("id").limit(16)
    .returns<AppointmentRow[]>();
  if (error || !data) throw new ToolInputError("Appointments are temporarily unavailable.");
  return {
    window, more: data.length > 15,
    appointments: data.slice(0, 15).map(row => ({
      name: clip(row.customer_name) || "Appointment", service: clip(row.service), at: row.starts_at,
    })),
  };
}

export async function activity(sessionId: string) {
  const { data, error } = await createServiceClient().from("client_events")
    .select("agent, kind, message, created_at").eq("session_id", sessionId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(13)
    .returns<EventRow[]>();
  if (error || !data) throw new ToolInputError("Recent activity is temporarily unavailable.");
  return {
    more: data.length > 12,
    events: data.slice(0, 12).map(row => ({
      agent: clip(row.agent, 30), kind: clip(row.kind, 30), message: clip(row.message, 220), at: row.created_at,
    })),
  };
}
