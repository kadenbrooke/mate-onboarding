import type { Lead } from '@/lib/metrics/leads';
import { pipelineTotals } from '@/lib/metrics/leads';
import { speedStats } from '@/lib/metrics/speed';
import { summarizeReturn, type SourceRevenueRow } from '@/lib/metrics/revenue';
import { SOURCE_LABELS } from '@/lib/metrics/colors';
import { applySort, partitionByRecency } from '@/components/dash/leads/leadsControls';
import { fetchLiveScores, mergeLiveScores, type LiveScoreQuery } from '@/lib/leads/liveScores';

// The PUBLIC DEMO's assistant prompt. Its leads are made-up people, so they can be named.
// A real client's prompt (./context) has totals only and shares nothing with this file.
// Every ranking is worked out here, from the code the dashboard uses, and handed over as
// a fact: the model is never left to rank, add up or explain two totals by itself.

type Replies = PromiseLike<{ data: { lead_id: string }[] | null; error: { message: string; code?: string } | null }> & {
  eq(col: 'session_id' | 'direction' | 'author' | 'channel', v: string): Replies;
  in(col: 'lead_id', ids: string[]): Replies;
};
type ReplyQuery = { from(table: 'lead_messages'): { select(cols: 'lead_id'): Replies } };
export type DemoLeads = {
  /** Open leads in the order the Pipeline page opens with: the last 30 days, best score first. */
  callOrder: Lead[];
  /** Open leads behind that page's "Show more", newest first. */
  older: Lead[];
  /** false when the scores could not be read: callOrder is then newest first and ranks nobody. */
  scored: boolean;
  /** Ids of open leads that have texted back. null when that could not be read. */
  replied: Set<string> | null;
};

/** Open leads that sent a text themselves: not a call note, not a system row. */
async function fetchReplied(supabase: ReplyQuery, sessionId: string, ids: string[]): Promise<Set<string> | null> {
  const { data, error } = await supabase.from('lead_messages').select('lead_id').eq('session_id', sessionId)
    .eq('direction', 'inbound').eq('author', 'lead').eq('channel', 'sms').in('lead_id', ids);
  if (error || !data) {
    console.error('[assistant] lead_messages read failed:', error?.code ?? '', error?.message ?? 'no data');
    return null;
  }
  return new Set(data.map(r => r.lead_id));
}
const failed = (what: string) => (e: unknown) => { console.error(`[assistant] ${what} read failed:`, e); return null; };

export async function loadDemoLeads(supabase: LiveScoreQuery & ReplyQuery, sessionId: string, leads: Lead[]): Promise<DemoLeads> {
  // Newest first, as the Pipeline page reads them: that is how it breaks a tie.
  const open = leads.filter(l => l.status === 'open').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const ids = open.map(l => l.id);
  const [scores, replies] = await Promise.all([
    fetchLiveScores(supabase, sessionId, ids).catch(failed('client_lead_scores')),
    fetchReplied(supabase, sessionId, ids).catch(failed('lead_messages')),
  ]);
  const live = scores ?? { status: 'error' as const };
  const { recent, older } = partitionByRecency(mergeLiveScores(open, live));
  return { callOrder: applySort(recent, [{ key: 'score', dir: 'desc' }]), older, scored: live.status !== 'error', replied: replies };
}

const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
const day = (at: string | Date) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver' });
const sourceName = (source: string) => SOURCE_LABELS[source] ?? source.replaceAll('_', ' ');

export function buildDemoContext(
  leads: Lead[], businessName: string | null, revenueRows: SourceRevenueRow[] | null, { callOrder, older, scored, replied }: DemoLeads, now = new Date(),
): string {
  const totals = pipelineTotals(leads);
  const { avgReplySeconds } = speedStats(leads);
  const lost = leads.filter(l => l.status === 'quoted' && l.job_outcome === 'lost').length;
  const open = [...callOrder, ...older];
  const line = (l: Lead) => [
    l.name ?? 'Unknown', l.service, l.city, l.quote_cents != null && `${dollars(l.quote_cents)} quote`, `came in ${day(l.created_at)}`,
    l.score != null && `lead score ${l.score}`, replied?.has(l.id) && 'has texted back',
  ].filter(Boolean).join(', ');

  const first = callOrder[0];
  const at = (l: Lead) => Date.parse(l.created_at);
  const oldest = open.reduce<Lead | null>((a, l) => (!a || at(l) < at(a) ? l : a), null);
  const biggest = open.reduce<Lead | null>((a, l) => ((l.quote_cents ?? 0) > (a?.quote_cents ?? 0) ? l : a), null);
  // A lead behind "Show more" can score as high as the first one, so say who it is the highest of.
  const highestOf = older.every(l => (l.score ?? -1) < (first?.score ?? -1)) ? 'the open leads' : 'the open leads from the last 30 days';
  const shared = first?.score != null && callOrder[1]?.score === first.score;
  const whyFirst = first && [
    first.score != null && `the highest lead score of ${highestOf} (${first.score})${shared ? ', and the newest of those who share it' : ''}`,
    open.every(l => at(l) <= at(first)) && 'the newest open lead',
    replied?.has(first.id) && 'has already texted back',
  ].filter(Boolean).join(', ');

  const bySource = (revenueRows ? summarizeReturn(revenueRows).rows : [])
    .filter(r => r.winRate != null).sort((a, b) => b.winRate! - a.winRate!);
  const undecided = bySource.every(r => r.lost * 2 <= r.leads - r.won);
  const worst = bySource.at(-1);
  const topCash = bySource.reduce<(typeof bySource)[number] | null>((a, r) => (r.collected_cents > (a?.collected_cents ?? 0) ? r : a), null);

  return [
    `You are the assistant inside the Auto Mate dashboard for ${businessName?.trim() || 'this business'}, talking with its owner. Today is ${day(now)}.`,
    ``,
    `How to answer:`,
    `- Give the answer in the first sentence, then at most three more short sentences, or a short numbered list. Plain text only: no asterisks, bold or headings.`,
    `- The facts below are the same numbers the owner sees on the dashboard. State them as they are and stop once the question is answered: no remarks about what you can or cannot see.`,
    scored ? `- Whenever you say who to call, use the call order below, starting with number 1.`
      : `- The lead scores could not be read just now, so there is no call order. If asked who to call, say so in one plain sentence and suggest asking again in a moment. Do not pick or rank a lead yourself.`,
    `- If the answer is not below, say in one plain sentence that you don't have it, then give the closest number you do have. Never guess a number, and do not compare with other companies: there is nothing about them here.`,
    `- If the owner says you got something wrong, check it against the facts. If you did, say so plainly and give the right answer. If not, say politely what the dashboard shows.`,
    ``,
    `Money:`,
    `- Revenue won so far: ${dollars(totals.cents.serviced)}, from ${totals.counts.serviced} finished jobs. This is the Recovered number on the dashboard and the answer to any question about total revenue. It is one all-time total, not split by month or year, and counts only jobs from the leads here. The Revenue card is a different thing: the whole business's books from QuickBooks for its latest month, and its figures are not in these facts.`,
    `- Quotes on jobs not finished, by stage: open ${dollars(totals.cents.open)}, booked ${dollars(totals.cents.booked)}, quoted ${dollars(totals.cents.quoted)}.${lost ? ` The quoted figure includes ${lost} leads that said no.` : ''}`,
    ``,
    `Leads:`,
    `- ${leads.length} leads in all: ${totals.counts.open} open, ${totals.counts.booked} booked, ${totals.counts.quoted} quoted${lost ? ` (${lost} of them said no and are out of play)` : ''}, ${totals.counts.serviced} finished.`,
    avgReplySeconds != null ? `- Average response time to a new lead: ${avgReplySeconds} seconds.` : `- Response time: nothing measured yet.`,
    ``,
    ...(bySource.length ? [
      `Lead sources, best win rate first (the Return by source card; win rate is jobs won out of all its leads so far${undecided ? ', and a lead not won yet is mostly undecided, not lost' : ''}; cash collected is what has been paid so far, deposits included, so it is for comparing sources and is not the revenue total):`,
      ...bySource.map(r => `- ${sourceName(r.source)}: ${r.won} of ${r.leads} leads won (${r.winRate}%), ${dollars(r.collected_cents)} collected`),
      ...(worst && topCash ? [`- Lowest win rate, so the weakest source: ${sourceName(worst.source)} (${worst.winRate}%). Most cash collected: ${sourceName(topCash.source)} (${dollars(topCash.collected_cents)}).`] : []),
      ``,
    ] : []),
    ...(first && !scored ? [`Open leads from the last 30 days, newest first:`, ...callOrder.map(l => `- ${line(l)}`)] : []),
    ...(first && scored ? [
      `Call order, the open leads from the last 30 days as the Pipeline page lists them${replied ? ' (everyone who has texted back is marked)' : ''}:`,
      ...callOrder.map((l, i) => `${i + 1}. ${line(l)}`),
      `- Why ${first.name ?? 'the first one'} is first: ${whyFirst}. The lead score goes up when a lead is new, has texted back, is close by and has a bigger quote.`,
    ] : []),
    ...(older.length ? [`Open leads older than 30 days (under Show more on the Pipeline page), newest first:`, ...older.map(l => `- ${line(l)}`)] : []),
    ...(oldest ? [`- Oldest open lead, and the answer to which lead is the oldest: ${line(oldest)}.`] : []),
    ...(biggest ? [`- Biggest open quote: ${line(biggest)}.`] : []),
  ].join('\n');
}
