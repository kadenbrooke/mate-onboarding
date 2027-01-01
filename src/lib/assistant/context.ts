import type { Lead } from '@/lib/metrics/leads';
import { pipelineTotals, scoreStats, sourceBreakdown } from '@/lib/metrics/leads';
import { summarizeReturn, type SourceRevenueRow } from '@/lib/metrics/revenue';
import { SOURCE_LABELS } from '@/lib/metrics/colors';
import { isDemoSessionId } from '@/lib/portal/demo';
import { fetchLiveScores, mergeLiveScores, type LiveScoreQuery } from '@/lib/leads/liveScores';

const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString()}`;

/** The public demo's open leads to call first, in the Pipeline page's order. Sample
 *  people, so they can be named. Empty for everyone else: a real client's prompt has
 *  totals only, never a person. */
export async function demoCallFirst(supabase: LiveScoreQuery, sessionId: string, leads: Lead[]): Promise<Lead[]> {
  if (!isDemoSessionId(sessionId)) return [];
  const open = leads.filter(l => l.status === 'open');
  return scoreStats(mergeLiveScores(open, await fetchLiveScores(supabase, sessionId, open.map(l => l.id)))).hot;
}

const callLine = (l: Lead) => [
  l.name ?? 'Unknown', l.service, l.city, l.quote_cents != null && `${dollars(l.quote_cents)} quote`,
  `came in ${new Date(l.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Denver' })} (${(SOURCE_LABELS[l.source] ?? l.source).toLowerCase()})`,
].filter(Boolean).join(', ');

/** Build the system prompt for the client assistant: identity + a compact,
 *  factual snapshot of THIS session's live lead data. Kept short so it fits
 *  cheaply in every turn. Pure — unit tested. */
export function buildAssistantContext(
  leads: Lead[], businessName: string | null, revenueRows: SourceRevenueRow[] | null = null,
  callFirst: Lead[] = [],
): string {
  const name = businessName?.trim() || 'your business';
  const totals = pipelineTotals(leads);
  const replies = leads.map(l => l.first_reply_seconds).filter((s): s is number => s != null);
  const avgReply = replies.length
    ? Math.round(replies.reduce((a, s) => a + s, 0) / replies.length)
    : null;
  const sources = sourceBreakdown(leads).segments
    .map(s => `${s.count} ${s.source.replaceAll('_', ' ')}`).join(', ') || 'none yet';

  // Return by lead source, from the job outcomes and payments the client
  // enters (migration 0021), as client_lead_revenue_by_source sums them over
  // the whole book. Only sources with an outcome are listed, to keep the
  // prompt short. The partner revenue-share estimate is deliberately left out:
  // it is a draft agreement figure, not something the assistant should quote
  // to the owner. null rows (0021 not applied, or the read failed) say nothing.
  const returns = revenueRows ? summarizeReturn(revenueRows) : null;
  const returnLine = !returns ? null : returns.hasOutcomes
    ? `- Return by lead source (jobs marked won or lost by the team): ${returns.rows
        .filter(r => r.won > 0 || r.lost > 0)
        .map(r => `${SOURCE_LABELS[r.source] ?? r.source.replaceAll('_', ' ')}: ${r.won} won, ${r.lost} lost of ${r.leads} leads, ${dollars(r.job_value_cents)} sold, ${dollars(r.collected_cents)} collected`)
        .join('; ')}.`
    : `- Return by lead source: no jobs have been marked won or lost yet.`;

  const lines = [
    `You are the AI assistant inside the Auto Mate dashboard for ${name}.`,
    `You help the owner understand their leads and performance. Be concise, plain-spoken, and practical.`,
    `Write plain text only: the chat shows your reply as-is, so no markdown (no asterisks, bold, or headings). Numbered lines are fine.`,
    `Answer ONLY from the data below and general small-business advice. If the data does not contain the answer, say so plainly — never invent numbers.`,
    ``,
    `LIVE DATA SNAPSHOT (their real numbers right now):`,
    `- ${leads.length} total leads (${totals.counts.open} open, ${totals.counts.booked} booked for an estimate, ${totals.counts.quoted} quoted, ${totals.counts.serviced} serviced).`,
    `- Service rate: ${totals.serviceRate}% of leads that got past open were serviced.`,
    `- Revenue from serviced jobs: ${dollars(totals.cents.serviced)}. Still in the pipeline: ${dollars(totals.cents.open + totals.cents.booked + totals.cents.quoted)}.`,
    `- Lead sources: ${sources}.`,
    ...(returnLine ? [returnLine] : []),
    ...(callFirst.length ? [`- Open leads to call first, hottest first: ${callFirst.map((l, i) => `${i + 1}. ${callLine(l)}`).join('; ')}.`] : []),
    avgReply != null ? `- Average first-reply time: ${avgReply} seconds.` : `- First-reply time: not enough data yet.`,
  ];
  return lines.join('\n');
}
