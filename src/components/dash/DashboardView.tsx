'use client';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react';
import type { Lead } from '@/lib/metrics/leads';
import { heroStats, heroSeries } from '@/lib/metrics/hero';
import { recoveredDailySeries, recoveredWowDeltaCents } from '@/lib/metrics/recovered';
import { SectionCard } from './Card';
import { HeroStrip } from './HeroStrip';
import { MonthOverviewBanner } from './MonthOverviewBanner';
import { isDemoSessionId } from '@/lib/portal/demo';
import { countTrailing, monthOverview } from '@/lib/metrics/monthOverview';
import { MobileNav, type MobileView } from './MobileNav';
import { useDashEditing } from '@/lib/dashEditing';
import { TrendCard } from './leadflow/TrendCard';
import { HotLeads } from './leadflow/HotLeads';
import { SourceDonut } from './leadflow/SourceDonut';
import { ServiceShareBar } from './leadflow/ServiceShareBar';
import { AreaBars } from './leadflow/AreaBars';
import { ReferralAttribution } from './leadflow/ReferralAttribution';
import { TwinRings } from './pipeline/TwinRings';
import { ReturnBySource } from './pipeline/ReturnBySource';
import type { ReturnSummary } from '@/lib/metrics/revenue';
import type { ClientReturnSummary } from '@/lib/metrics/revenueVisibility';
import { RaceCard } from './speed/RaceCard';
import { RescueRing } from './speed/RescueRing';
import { DayClock } from './speed/DayClock';
import { speedStats, hourBuckets } from '@/lib/metrics/speed';
import { Ticker } from './Ticker';
import { BookedCalendar } from './calendar/BookedCalendar';
import { FollowUpZone } from './followup/FollowUpZone';
import { ReputationZone } from './reputation/ReputationZone';
import { CrewRoster } from './ops/CrewRoster';
import { AgentActivity } from './ops/AgentActivity';
import { AssistantView } from './assistant/AssistantView';
import { AdPerformanceZone } from './ads/AdPerformanceZone';
import { MoneyZone } from './money/MoneyZone';
import { MovableDashGrid, type MovableCard } from './MovableDashGrid';
import { SortableStack, type StackItem } from './SortableStack';
import { SetupChecklist } from './SetupChecklist';
import type { DashData } from './types';
import { FLOW_AGENT_HINTS, FLOW_AGENT_NAMES, FLOW_PRODUCT_NAME } from '@/lib/demo-flow/names';
import { MONEY_CARD_ID, MoneySpotlight } from '@/components/demo-flow/MoneySpotlight';
import { ZONE_LABELS, ZONE_DESCRIPTIONS, type ZoneId, type ZoneLock } from '@/lib/dash/locks';
import type { SectionLock } from './Card';
import {
  BG_CARD, CARD_SHADOW, FONT_BODY, TEXT_DARK, brandVar, MQ_DASH_MOBILE, MQ_DASH_DESKTOP,
} from '@/lib/theme';

// Light-theme layout (2026-07 redesign): each zone is a large light-grey
// SectionCard holding white stat sub-cards. Mobile stacks the white cards
// directly on the warm canvas.

/** What the public demo's month banner and Recovered chip cover: full on any date. */
const DEMO_WINDOW_DAYS = 30;

/** Mobile row link styled as a white card: full-width 48px touch target. */
function LinkCard({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        minHeight: 48, padding: '0 16px', borderRadius: 16,
        background: BG_CARD, boxShadow: CARD_SHADOW, textDecoration: 'none',
        color: TEXT_DARK, fontFamily: FONT_BODY, fontSize: 13, fontWeight: 600,
      }}
    >
      {label}
      <CaretRight size={15} weight="bold" color={brandVar} aria-hidden />
    </Link>
  );
}

export function DashboardView({ session, leads, optedOutPhones = [], optedOutReadAvailable = true, returns = null, data, locks, glance, isDemo = false, flowFocus = false }: {
  session: {
    id: string; mate_name?: string | null;
    agent_name?: string;
    /** When this client came online with us. Anchors the manual/automated split
     *  so pre-agent backfilled leads cannot distort a post-agent stat. */
    created_at?: string | null;
    /** From contacts.monthly_retainer via the session's contact, converted to
     *  cents. null when there is no linked contact or no retainer on it, which
     *  suppresses the ROI multiple rather than inventing one. */
    monthlyRetainerCents?: number | null;
  };
  leads: Lead[]; optedOutPhones?: string[]; optedOutReadAvailable?: boolean; data: DashData;
  /** Return by lead source + partner-share basis (page.tsx, migration 0021).
   *  null until job outcomes are set up, which leaves the card out. */
  returns?: ReturnSummary | ClientReturnSummary | null;
  locks: Record<ZoneId, ZoneLock | null>;
  /** Month Overview counts computed server-side from ungated data (page.tsx). */
  glance: { activeAgents: number; reviewsCollected: number };
  /** The public sample dashboard. Hides the NEEDS ATTENTION placeholder, which
   *  has no queue behind it yet and would read as unfinished in a sales demo. */
  isDemo?: boolean;
  /** Opened from the sales demo (page.tsx sets it for the demo session only):
   *  land on the Follow-Up Engine, highlighted. */
  flowFocus?: boolean;
}) {
  // The phone layout keeps the Follow-Up Engine on its Money tab.
  const [view, setView] = useState<MobileView>(flowFocus ? 'money' : 'home');
  // Turns a computed lock into the prop SectionCard expects, or undefined when
  // the zone is unlocked. The view never evaluates gates: it receives locks
  // already computed in page.tsx, keeping the gate logic in one place.
  const lockFor = (id: ZoneId): SectionLock | undefined => {
    const lock = locks[id];
    return lock
      ? {
          zoneLabel: ZONE_LABELS[id], kind: lock.kind, reason: lock.reason,
          description: ZONE_DESCRIPTIONS[id], cta: lock.cta,
        }
      : undefined;
  };
  // Mobile zones render as bare cards on the canvas, not inside a SectionCard.
  // When one is locked, wrap it so the MISSING INFO card shows AND its children
  // never mount -- the same data-exposure guard the desktop grid gets. When
  // unlocked, return the raw node so the existing mobile layout is unchanged.
  const mobileZone = (id: ZoneId, title: string, node: ReactNode): ReactNode => {
    const lock = lockFor(id);
    return lock ? <SectionCard title={title} locked={lock}>{node}</SectionCard> : node;
  };
  const { editing, setEditing } = useDashEditing();
  // Tab switch resets scroll: landing mid-scroll on a shorter view strands
  // the user below the fold. try/catch: jsdom has no scrollTo implementation.
  const switchView = (v: MobileView) => {
    setView(v);
    try { window.scrollTo({ top: 0 }); } catch { /* non-browser env */ }
  };
  const hero = heroStats(leads, {
    monthlyRetainerCents: session.monthlyRetainerCents ?? null,
    actionsThisWeek: data.weekActionCount,
    minutesPerAction: 5,
  });
  const series = heroSeries(leads, data.events, { minutesPerAction: 5 });
  // What only the one public demo shows differently. `isDemo` covers any is_demo session.
  const isPublicDemo = isDemo && isDemoSessionId(session.id);
  // The demo's figures carry the UTC day, which on a Utah evening is already tomorrow.
  const byUtahDay = <T extends { date_pulled: string | null }>(x: T | null) => (isPublicDemo && x?.date_pulled ? { ...x, date_pulled: [x.date_pulled, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' })].sort()[0] } : x);
  const ads = byUtahDay(data.ads), money = byUtahDay(data.money);
  const overview = monthOverview(leads, data.events, undefined, isPublicDemo ? DEMO_WINDOW_DAYS : undefined);
  // The demo's banner says "Last 30 days", so its reviews are counted over them too.
  // The demo loads its whole last 30 days of activity for the Agent activity card; the strip keeps to 50.
  const tickerEvents = isPublicDemo ? data.events.slice(0, 50) : data.events;
  const reviewsCollected = isPublicDemo ? countTrailing(data.reviews, DEMO_WINDOW_DAYS) : glance.reviewsCollected;
  // Daily cumulative series + WoW dollar delta for the Mercury-style dark card.
  // Demo only: its newest leads are still open or booked by design, so a week is
  // always behind the one before it. It shows what the drawn 30 days brought in.
  const recovered = {
    points: recoveredDailySeries(leads, 30, undefined, isPublicDemo),
    ...(isPublicDemo
      ? { deltaCents: overview.revenueEarned.value, deltaLabel: `in ${DEMO_WINDOW_DAYS} days` }
      : { deltaCents: recoveredWowDeltaCents(leads) }),
  };
  // monthRevenue() is no longer called here: the Month Overview banner dropped
  // its revenue headline (the Recovered card below owns that number). The
  // helper and its tests stay put for whenever business revenue gets its own
  // labelled home.

  // Demo only: the crew, activity and follow-up cards take the demo's agent names (demo-flow/names.ts).
  const crewRoster = <CrewRoster capabilities={data.capabilities} names={isDemo ? FLOW_AGENT_NAMES : undefined} hints={isDemo ? FLOW_AGENT_HINTS : undefined} />;
  const followUpName = isDemo ? FLOW_AGENT_NAMES.reactivator : 'Follow-up engine';

  // Calendar zone
  const calendarZone = <BookedCalendar appointments={data.appointments} rolling={isPublicDemo} />;

  // Follow-up zone
  const followUpZone = <FollowUpZone reactivation={data.reactivation} wins={data.wins} name={followUpName} />;

  // Reputation zone
  const reputationZone = <ReputationZone reputation={data.reputation} reviews={data.reviews} />;

  // Ad Performance zone (Meta spend + cost-per-lead)
  const adPerformanceZone = <AdPerformanceZone ads={ads} />;

  // Money zone (QuickBooks revenue, collections, receivables)
  const moneyZone = <MoneyZone money={money} namePeriod={isPublicDemo} />;

  // Setup completion checklist: counts connected gated zones. Replaces the
  // former placeholder stub.
  const setupCard = <SetupChecklist locks={locks} />;

  // Speed cards (2026-07: no longer one bundled "Speed to lead" group --
  // Reply Time moved to Crew, Missed Calls Rescued + When Leads Arrive
  // reordered relative to City on the Leads tab).
  // Denominator comes from the session-wide count query (data.missedCallCount),
  // NOT from data.events: that list is capped at 50 rows for the Ticker while
  // `rescued` counts across up to 500 leads, so counting it here silently
  // clamped the rate. 0 means nothing records missed calls for this session,
  // which RescueRing renders as an explicit "not tracking" state rather than
  // as a rate built out of its own numerator.
  const totalMissedCalls = data.missedCallCount > 0 ? data.missedCallCount : undefined;
  const speed = speedStats(leads, totalMissedCalls);
  const raceCard = <RaceCard avgReplySeconds={speed.avgReplySeconds} leadCount={speed.leadCount} />;
  const rescueCard = <RescueRing rescued={speed.rescued} missedTotal={speed.missedTotal} />;
  const dayClockCard = <DayClock buckets={hourBuckets(speed.hourCounts)} />;
  // Agent Activity (2026-07): pairs with Reply Time on the Agents tab --
  // speed (Reply Time) + volume (this) is the CEO-glance pair, not a pile
  // of extra agent stats.
  const agentActivityCard = <AgentActivity events={data.events} names={isDemo ? { ...FLOW_AGENT_NAMES, reputation: FLOW_AGENT_NAMES.reputation_builder } : undefined} />;

  // Lead-flow zone: trend on top, 2x2 stat grid below (quality gauge lives
  // on the HOT RIGHT NOW card since the 2026-07 merge).
  const leadFlowZone = (
    <div style={{ display: 'grid', gap: 10 }}>
      <TrendCard leads={leads} trailing={isPublicDemo} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <HotLeads leads={leads} sessionId={session.id} optedOutPhones={optedOutPhones} optedOutReadAvailable={optedOutReadAvailable} />
        <SourceDonut leads={leads} />
        <ServiceShareBar leads={leads} />
        <AreaBars leads={leads} />
        <ReferralAttribution leads={leads} />
      </div>
    </div>
  );
  // Desktop movable card set. Geometry (x/y/w) is the founder-designed default:
  // Calendar full-width on top, then a left column (Lead flow, Speed, Pipeline,
  // Ad performance) and a right column (Lead journey, Follow-up, Reputation,
  // Operations). Heights are measured at runtime by MovableDashGrid; the `id`s
  // remain the IconRail scroll anchors.
  const movableCards: MovableCard[] = [
    { id: 'zone-calendar', x: 0, y: 0, w: 12, node: (
      <SectionCard title="Calendar" locked={lockFor('zone-calendar')}><BookedCalendar appointments={data.appointments} showLabel={false} wide rolling={isPublicDemo} /></SectionCard>
    ) },
    { id: 'zone-leadflow', x: 0, y: 1, w: 6, node: (
      <SectionCard title="Lead flow">{leadFlowZone}</SectionCard>
    ) },
    { id: 'zone-speed', x: 0, y: 2, w: 6, node: (
      <SectionCard title="Speed to lead">
        <div style={{ display: 'grid', gap: 10 }}>
          {rescueCard}
          {dayClockCard}
        </div>
      </SectionCard>
    ) },
    { id: 'zone-followup', x: 6, y: 2, w: 6, node: (
      <SectionCard title={followUpName} locked={lockFor('zone-followup')}><FollowUpZone reactivation={data.reactivation} wins={data.wins} name={followUpName} showLabel={false} /></SectionCard>
    ) },
    // Pipeline lives in the RIGHT column: the left stack (Lead flow + Speed +
    // Ads + Revenue) runs much taller than the right (Follow-up + Reputation +
    // Operations), and the imbalance rendered as a grey void under the right
    // column. Pipeline over there roughly evens the two columns out.
    { id: 'zone-pipeline', x: 6, y: 3, w: 6, node: (
      <SectionCard title="Pipeline">
        <div style={{ display: 'grid', gap: 10 }}>
          <TwinRings leads={leads} showLabel={false} />
          {returns && <ReturnBySource summary={returns} sessionId={session.id} />}
        </div>
      </SectionCard>
    ) },
    { id: 'zone-reputation', x: 6, y: 4, w: 6, node: (
      <SectionCard title="Reputation" locked={lockFor('zone-reputation')}><ReputationZone reputation={data.reputation} reviews={data.reviews} showLabel={false} /></SectionCard>
    ) },
    { id: 'zone-ads', x: 0, y: 3, w: 6, node: (
      <SectionCard title="Ad performance" locked={lockFor('zone-ads')}><AdPerformanceZone ads={ads} showLabel={false} /></SectionCard>
    ) },
    { id: 'zone-operations', x: 6, y: 5, w: 6, node: (
      <SectionCard title="Operations" locked={lockFor('zone-operations')}>
        <div style={{ display: 'grid', gap: 10 }}>
          {crewRoster}
          {raceCard}
          {agentActivityCard}
        </div>
      </SectionCard>
    ) },
    { id: 'zone-money', x: 0, y: 4, w: 6, node: (
      <SectionCard title="Revenue" locked={lockFor('zone-money')}><MoneyZone money={money} showLabel={false} namePeriod={isPublicDemo} /></SectionCard>
    ) },
    // Setup checklist: always visible (never gated -- it is the thing that tells
    // the client what to unlock). Full-width row at the bottom of the grid. Its
    // own label is suppressed since the SectionCard title carries it.
    { id: 'zone-setup', x: 0, y: 6, w: 12, node: (
      <SectionCard title="Setup"><SetupChecklist locks={locks} showLabel={false} /></SectionCard>
    ) },
  ];

  // Mobile view stacks. Each non-assistant tab is a reorderable list
  // (SortableStack); on 'home' the Hero strip + Ticker stay pinned above the
  // sortable cards. Reorder-only (resize is desktop-only). The assistant tab is
  // a full chat view, rendered directly below (never reorderable).
  const mobileStacks: Record<Exclude<MobileView, 'assistant'>, StackItem[]> = {
    home: [
      { id: 'm-hotleads', node: <HotLeads leads={leads} sessionId={session.id} optedOutPhones={optedOutPhones} optedOutReadAvailable={optedOutReadAvailable} /> },
      { id: 'm-calendar', node: mobileZone('zone-calendar', 'Calendar', calendarZone) },
    ],
    // Order (2026-07 design pass): Leads, Open full leads table, Source,
    // City, When Leads Arrive, Service, Missed Calls Rescued. Reply Time
    // moved to the Crew tab. Lead Journey is pulled for now (2026-07): its
    // Won/Open/Lost split now lives as the outcome strip inside the Leads
    // card (TrendCard) instead -- see JourneyRiver.tsx, still in the tree
    // in case it comes back.
    leads: [
      { id: 'm-trend', node: <TrendCard leads={leads} trailing={isPublicDemo} /> },
      { id: 'm-leadslink', node: <LinkCard href={`/dash/${session.id}/pipeline`} label="Open full pipeline table" /> },
      { id: 'm-source', node: <SourceDonut leads={leads} /> },
      { id: 'm-referrals', node: <ReferralAttribution leads={leads} /> },
      { id: 'm-area', node: <AreaBars leads={leads} /> },
      { id: 'm-dayclock', node: dayClockCard },
      { id: 'm-value', node: <ServiceShareBar leads={leads} /> },
      { id: 'm-rescue', node: rescueCard },
    ],
    money: [
      { id: 'm-pipeline', node: <TwinRings leads={leads} /> },
      ...(returns ? [{ id: 'm-return', node: <ReturnBySource summary={returns} sessionId={session.id} /> }] : []),
      { id: 'm-revenue', node: mobileZone('zone-money', 'Revenue', moneyZone) },
      { id: 'm-ads', node: mobileZone('zone-ads', 'Ad performance', adPerformanceZone) },
      { id: 'm-followup', node: flowFocus
        ? <div id={MONEY_CARD_ID}>{mobileZone('zone-followup', followUpName, followUpZone)}</div>
        : mobileZone('zone-followup', followUpName, followUpZone) },
      { id: 'm-reputation', node: mobileZone('zone-reputation', 'Reputation', reputationZone) },
    ],
    crew: [
      { id: 'm-crew', node: crewRoster },
      { id: 'm-race', node: raceCard },
      { id: 'm-agent-activity', node: agentActivityCard },
      { id: 'm-chatlink', node: <LinkCard href={`/dash/${session.id}/assistant`} label="Chat with Assistant" /> },
      { id: 'm-setup', node: setupCard },
    ],
  };

  return (
    <main>
      <style>{`
        ${MQ_DASH_MOBILE} { .dash-desktop { display: none !important; } }
        ${MQ_DASH_DESKTOP} { .dash-mobile, .dash-nav { display: none !important; } }
      `}</style>

      {/* Desktop layout. Hero + Ticker stay pinned at the top; everything below
          lives in MovableDashGrid, where a client can drag to reorder and drag
          a card's SE corner to resize once they enter Customize mode. The
          default arrangement reproduces the prior two-column masonry (Calendar
          full-width on top; heights measured at runtime). Zone `id`s ride the
          grid cells so the IconRail scroll anchors still resolve. */}
      <div className="dash-desktop" data-testid="dash-desktop" style={{ display: 'grid', gap: 10 }}>
        <MonthOverviewBanner
          overview={overview}
          sessionId={session.id}
          activeAgents={glance.activeAgents}
          reviewsCollected={reviewsCollected}
          hoursSaved={hero.hoursSaved}
          hideNeedsAttention={isDemo}
          productName={isDemo ? FLOW_PRODUCT_NAME : undefined}
        />
        <HeroStrip
          {...hero}
          series={series}
          recovered={recovered}
          leads={leads}
          agentLiveAt={session.created_at}
          agentName={session.agent_name}
        />
        <Ticker events={tickerEvents} sessionId={session.id} leads={leads} />
        <MovableDashGrid
          sessionId={session.id}
          cards={movableCards}
          editing={editing}
          onDone={() => setEditing(false)}
        />
      </div>

      {/* Mobile layout. Each tab is a reorderable SortableStack behind the same
          Customize (editing) mode; on 'home' the Hero strip + Ticker stay
          pinned above it. `key={view}` remounts the stack per tab so its order
          state is scoped to that tab. */}
      <div
        className="dash-mobile"
        data-testid={`view-${view}`}
        // Demo only for now: an auto-sized column grows to its widest card, which
        // pushed the banner's right-hand tiles off a phone screen.
        style={{ display: 'grid', gap: 10, ...(isDemo ? { gridTemplateColumns: 'minmax(0, 1fr)' } : null) }}
      >
        {view === 'assistant' ? (
          <AssistantView sessionId={session.id} />
        ) : (
          <>
            {view === 'home' && (
              <>
                <MonthOverviewBanner
                  overview={overview}
                  sessionId={session.id}
                  activeAgents={glance.activeAgents}
                  reviewsCollected={reviewsCollected}
                  hoursSaved={hero.hoursSaved}
                  hideNeedsAttention={isDemo}
                  productName={isDemo ? FLOW_PRODUCT_NAME : undefined}
                  variant="mobile"
                  onSelectView={switchView}
                />
                <HeroStrip
                  {...hero}
                  series={series}
                  recovered={recovered}
                  leads={leads}
                  agentLiveAt={session.created_at}
                  agentName={session.agent_name}
                />
                <Ticker events={tickerEvents} sessionId={session.id} leads={leads} />
              </>
            )}
            <SortableStack
              key={view}
              sessionId={session.id}
              stackId={`mobile-${view}`}
              items={mobileStacks[view]}
              editing={editing}
              onDone={() => setEditing(false)}
              fit={isPublicDemo}
            />
          </>
        )}
      </div>

      <MobileNav view={view} onChange={switchView} />
      {flowFocus && data.reactivation && <MoneySpotlight reactivation={data.reactivation} />}
    </main>
  );
}
