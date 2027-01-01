'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MagnifyingGlass, CaretRight, CaretDown } from '@phosphor-icons/react';
import { STAGE_STATUSES, type Lead, type LeadStatus, type StageStatus } from '@/lib/metrics/leads';
import {
  FREE_GREEN, BORDER_SOFT, TEXT_MUTED, TEXT_DARK, TEXT_FAINT, BG_CARD,
  NUM_TABLE, NUM_DISPLAY, FONT_BODY, scoreColor, STAGE_COLOR, STAGE_LABEL,
  MQ_DASH_MOBILE, MQ_DASH_DESKTOP,
} from '@/lib/theme';
import {
  searchLeads, applySort, cycleSort, nextStatus, SORT_CHIPS,
  loadControls, saveControls, partitionByRecency, RECENT_WINDOW_DAYS,
  type SortEntry,
} from './leadsControls';
import { DriverPill } from './DriverPill';
import { ContactDots } from './ContactDots';
import { DeleteLeadButton } from './DeleteLeadButton';
import { leadIdentity } from './leadName';
import { useHydrated } from '@/lib/useHydrated';
import { normalizeHandler, toggleHandler, type HandlerState } from './driverToggle';

// Stage toggle button styling. All three stages are always shown; the one the
// lead is currently at is filled (it doubles as the status indicator), the rest
// are outlines. Clicking the filled one clears back to 'open'.
function stageBtnStyle(kind: StageStatus, active: boolean, variant: 'desktop' | 'mobile'): React.CSSProperties {
  const base = STAGE_COLOR[kind];
  const size: React.CSSProperties = variant === 'desktop'
    ? { fontSize: 9, padding: '3px 7px' }
    : { fontSize: 10, minHeight: 40, padding: '0 9px' };
  return {
    background: active ? base : 'transparent',
    border: `1px solid ${base}`,
    borderRadius: 99,
    color: active ? '#fff' : base,
    fontFamily: FONT_BODY,
    fontWeight: active ? 700 : 600,
    cursor: 'pointer',
    ...size,
  };
}

const dollars = (cents: number | null) => cents == null ? '' : `$${Math.round(cents / 100).toLocaleString()}`;
// Compact captured date, e.g. "Aug 5" -- matches RecoveredCard's short-date style.
// Null/absent (legacy/demo rows) render as an em-free dash.
// The day depends on the viewer's timezone, so it is blank until hydrated.
const captured = (iso: string | null | undefined, hydrated: boolean) =>
  iso == null ? '-' : hydrated ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '\u00a0';

const SPOTLIGHT_BG = 'color-mix(in srgb, var(--brand-primary, #e14d1a) 12%, transparent)';

// Desktop: 10-column table (SCORE NAME CONTACT SERVICE CITY SOURCE QUOTE DRIVER
// CAPTURED STAGE) plus a trailing chevron. Phone layout: the table crushed
// unreadably at 390px, so leads render as stacked card rows with 40px stage
// buttons and the Driver pill + contact dots inline. Both variants render and
// CSS toggles display; state (optimistic status + handler) is shared so
// switching breakpoints never desyncs.
//
// A row (or the trailing chevron) opens the lead's conversation thread via the
// ?spotlight= param -- the same navigation HotLeads uses -- so the full thread
// and its Take-over control are reachable straight from the table.

export function LeadsTable({ leads, sessionId, spotlightId, initialSort, agentName }: {
  leads: Lead[]; sessionId: string; spotlightId: string | null;
  agentName?: string;
  /** Sort intent carried in from the URL (`?sort=captured`), e.g. the NEW LEADS
   *  glance tile deep-linking to newest-captured-first. When present it seeds
   *  the sort AND wins over the stored controls -- an explicit link must not be
   *  silently overridden by whatever the client last sorted by. */
  initialSort?: SortEntry[] | null;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [rows, setRows] = useState(leads);
  const [query, setQuery] = useState('');
  // Per-lead driver in-flight + error state (keyed by lead id).
  const [driverBusy, setDriverBusy] = useState<Record<string, boolean>>({});
  const [driverErr, setDriverErr] = useState<Record<string, string | null>>({});
  // Default sort: earliest pipeline stage first (open>booked>quoted>serviced),
  // then highest score first.
  const [sort, setSort] = useState<SortEntry[]>(initialSort ?? [
    { key: 'status', dir: 'asc' },
    { key: 'score', dir: 'desc' },
  ]);
  // Opening a thread (?spotlight=) remounts this table; restore the search +
  // sort the client had, from sessionStorage. Mount effect, not useState
  // initializer, so SSR HTML and the first client render stay identical.
  // A URL sort intent skips the restore entirely (see initialSort) but still
  // persists forward, so the order survives the thread round-trip.
  const restored = useRef(false);
  useEffect(() => {
    if (initialSort) { restored.current = true; return; }
    const stored = loadControls(sessionId);
    if (stored) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restores saved controls from localStorage after mount
      setQuery(stored.query);
      setSort(stored.sort);
    }
    restored.current = true;
    // initialSort is a per-navigation constant; deliberately not a dependency
    // so a re-render can't re-trigger the restore.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
  useEffect(() => {
    if (!restored.current) return; // don't clobber storage with defaults pre-restore
    saveControls(sessionId, { query, sort });
  }, [sessionId, query, sort]);
  // Default view is the last 30 days; older leads sit behind "Show more".
  const [showOlder, setShowOlder] = useState(false);
  const searched = useMemo(() => searchLeads(rows, query), [rows, query]);
  // A search looks across the WHOLE pipeline. Searching and silently matching
  // only the last 30 days would report "no results" for a lead the client can
  // see is in the system, which reads as data loss rather than a filter.
  const searching = query.trim() !== '';
  const { recent, older } = useMemo(() => partitionByRecency(searched), [searched]);
  const visible = useMemo(
    () => applySort(searching || showOlder ? searched : recent, sort),
    [searched, recent, searching, showOlder, sort],
  );
  const hiddenCount = searching ? 0 : older.length;
  // Landing on a thread for a lead older than the window (a ticker chip, a
  // shared link) must not show an empty sheet with the row filtered out from
  // under it. Opens the older section once; the client can still collapse it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opens the older section once for a spotlighted lead
    if (spotlightId && older.some(l => l.id === spotlightId)) setShowOlder(true);
    // Deliberately keyed on the spotlight only: re-running as `older` changes
    // would re-expand a section the client just chose to collapse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotlightId]);
  const spotRef = useRef<HTMLTableRowElement>(null);
  const spotCardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Scroll whichever spotlight element is visible; display:none no-ops.
    for (const el of [spotRef.current, spotCardRef.current]) {
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }, []);

  async function mark(id: string, status: LeadStatus) {
    setRows(r => r.map(l => l.id === id ? { ...l, status } : l));
    await fetch(`/api/leads/${id}/status`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status, session_id: sessionId }),
    });
  }

  function removeRow(id: string) {
    setRows(r => r.filter(l => l.id !== id));
  }

  function openThread(id: string) {
    router.push(`/dash/${sessionId}/pipeline?spotlight=${id}`);
  }

  async function toggleDriver(id: string) {
    if (driverBusy[id]) return; // guard against overlapping PATCHes
    const current: HandlerState = normalizeHandler(rows.find(l => l.id === id)?.handler);
    setDriverBusy(b => ({ ...b, [id]: true }));
    setDriverErr(e => ({ ...e, [id]: null }));
    await toggleHandler({
      leadId: id, sessionId, current,
      apply: (h) => setRows(r => r.map(l => l.id === id ? { ...l, handler: h } : l)),
      onError: (msg) => setDriverErr(e => ({ ...e, [id]: msg })),
    });
    setDriverBusy(b => ({ ...b, [id]: false }));
  }

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '4px 4px 12px' }}>
        <label style={{
          display: 'inline-flex', alignItems: 'center', gap: 6, flex: '1 1 200px',
          background: BG_CARD, border: `1px solid ${BORDER_SOFT}`, borderRadius: 99,
          padding: '6px 12px', color: TEXT_MUTED,
        }}>
          <MagnifyingGlass size={14} aria-hidden />
          <input
            type="search" value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Search pipeline" aria-label="Search pipeline"
            style={{
              border: 'none', outline: 'none', background: 'transparent',
              fontFamily: FONT_BODY, fontSize: 13, color: TEXT_DARK, width: '100%',
            }}
          />
        </label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {SORT_CHIPS.map(chip => {
            const entry = sort.find(e => e.key === chip.key);
            const active = !!entry;
            const order = sort.findIndex(e => e.key === chip.key);
            return (
              <button
                key={chip.key} type="button" onClick={() => setSort(s => cycleSort(s, chip.key))}
                aria-pressed={active}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  borderRadius: 99, padding: '5px 12px', cursor: 'pointer',
                  fontFamily: FONT_BODY, fontSize: 12, fontWeight: active ? 600 : 500,
                  border: `1px solid ${active ? 'var(--brand-primary, #e14d1a)' : BORDER_SOFT}`,
                  background: active ? 'var(--brand-primary, #e14d1a)' : BG_CARD,
                  color: active ? '#fff' : TEXT_MUTED,
                }}
              >
                {chip.label}
                {active && <span aria-hidden>{entry!.dir === 'asc' ? '↑' : '↓'}</span>}
                {active && sort.length > 1 && (
                  <span aria-hidden style={{ fontSize: 9, opacity: 0.8 }}>{order + 1}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <style>{`
        ${MQ_DASH_MOBILE} { .leads-desktop { display: none !important; } }
        ${MQ_DASH_DESKTOP} { .leads-mobile { display: none !important; } }
        .leads-row { cursor: pointer; }
        .leads-row:hover { background: rgba(20,20,20,0.025); }
        .lead-open { cursor: pointer; }
        .driver-pill:focus-visible, .lead-open:focus-visible {
          outline: 2px solid rgba(20,20,20,0.55); outline-offset: 2px; border-radius: 99px;
        }
      `}</style>

      {/* Desktop table */}
      <table className="leads-desktop" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead>
          <tr style={{ textAlign: 'left', opacity: .5, fontSize: 10, letterSpacing: 1, fontFamily: FONT_BODY }}>
            <th style={{ padding: 8 }}>SCORE</th><th>NAME</th><th>CONTACT</th><th>SERVICE</th><th>CITY</th>
            <th>SOURCE</th><th>QUOTE</th><th>DRIVER</th><th>CAPTURED</th><th>STAGE</th><th aria-hidden></th>
          </tr>
        </thead>
        <tbody>
          {visible.map(l => {
          const who = leadIdentity(l);
          return (
            <tr key={l.id} data-testid={`lead-row-${l.id}`} data-status={l.status}
              data-handler={normalizeHandler(l.handler)}
              data-spotlight={l.id === spotlightId ? 'true' : 'false'}
              className="leads-row"
              onClick={() => openThread(l.id)}
              ref={l.id === spotlightId ? spotRef : undefined}
              style={{
                borderTop: `1px solid ${BORDER_SOFT}`,
                background: l.id === spotlightId ? SPOTLIGHT_BG : undefined,
              }}>
              {/* Score: tnum Geist 400 -- column of aligned numerics */}
              <td style={{ padding: 8, ...NUM_TABLE, color: l.score != null ? scoreColor(l.score) : undefined, fontWeight: l.score != null ? 600 : undefined }}>{l.score ?? ''}</td>
              {/* Never blank: a nameless row falls back to its phone (see leadName.ts). */}
              <td data-named={who.named ? 'true' : 'false'}
                style={who.named ? undefined : { color: TEXT_MUTED, fontStyle: 'italic', whiteSpace: 'nowrap' }}>
                {who.label}
              </td>
              <td><ContactDots lead={l} testId={`contact-dots-${l.id}`} /></td>
              <td>{l.service}</td><td>{l.city}</td>
              <td style={{ color: ['referral', 'revived'].includes(l.source) ? FREE_GREEN : undefined }}>
                <span>{l.source.replaceAll('_', ' ')}</span>
                {l.source === 'referral' && l.referrer_name && <small data-testid={`referrer-${l.id}`} style={{ display: 'block', color: TEXT_MUTED }}>via {l.referrer_name}</small>}
              </td>
              <td>{dollars(l.quote_cents)}</td>
              <td>
                <DriverPill
                  handler={normalizeHandler(l.handler)}
                  name={who.label}
                  busy={driverBusy[l.id]}
                  error={driverErr[l.id]}
                  onToggle={() => toggleDriver(l.id)}
                  testId={`driver-pill-${l.id}`}
                  agentName={agentName}
                />
              </td>
              <td style={{ color: TEXT_MUTED, whiteSpace: 'nowrap' }}>{captured(l.created_at, hydrated)}</td>
              <td>
                {/* Always-visible BOOKED|QUOTED|SERVICED toggle: the stage the
                    lead is at is filled (it doubles as the status indicator);
                    clicking the filled stage clears back to 'open'. */}
                <span style={{ display: 'flex', gap: 3 }}>
                  {STAGE_STATUSES.map(stage => (
                    <button key={stage} type="button"
                      onClick={(e) => { e.stopPropagation(); mark(l.id, nextStatus(l.status, stage)); }}
                      aria-label={`${stage} ${who.label}`} aria-pressed={l.status === stage}
                      style={stageBtnStyle(stage, l.status === stage, 'desktop')}>{STAGE_LABEL[stage]}</button>
                  ))}
                </span>
              </td>
              {/* Trailing controls: remove the lead, then the chevron that
                  opens its thread (keyboard-accessible affordance). */}
              <td style={{ textAlign: 'right', paddingRight: 6, whiteSpace: 'nowrap' }}>
                <DeleteLeadButton
                  leadId={l.id} sessionId={sessionId} name={who.label}
                  onDeleted={() => removeRow(l.id)} testId={`delete-lead-${l.id}`}
                />
                <button type="button" className="lead-open"
                  onClick={(e) => { e.stopPropagation(); openThread(l.id); }}
                  aria-label={`Open conversation with ${who.label}`}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: TEXT_FAINT, display: 'inline-flex', padding: 4 }}>
                  <CaretRight size={14} weight="bold" aria-hidden />
                </button>
              </td>
            </tr>
          );
          })}
        </tbody>
      </table>

      {/* Mobile card list */}
      <div className="leads-mobile" style={{ display: 'flex', flexDirection: 'column' }}>
        {visible.map((l, i) => {
        const who = leadIdentity(l);
        return (
          <div
            key={l.id}
            data-testid={`lead-card-${l.id}`}
            data-status={l.status}
            data-handler={normalizeHandler(l.handler)}
            data-spotlight={l.id === spotlightId ? 'true' : 'false'}
            className="leads-row"
            onClick={() => openThread(l.id)}
            ref={l.id === spotlightId ? spotCardRef : undefined}
            style={{
              display: 'flex', alignItems: 'center', gap: 12,
              padding: '12px 8px',
              borderTop: i > 0 ? `1px solid ${BORDER_SOFT}` : undefined,
              background: l.id === spotlightId ? SPOTLIGHT_BG : undefined,
              borderRadius: l.id === spotlightId ? 10 : undefined,
            }}
          >
            {/* Score: traffic-light colored display numeral */}
            <span style={{
              ...NUM_DISPLAY, fontSize: 20, minWidth: 32, textAlign: 'right',
              flexShrink: 0, color: l.score != null ? scoreColor(l.score) : TEXT_MUTED,
            }}>
              {l.score ?? '--'}
            </span>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: FONT_BODY, fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span data-named={who.named ? 'true' : 'false'} style={{
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  ...(who.named ? {} : { color: TEXT_MUTED, fontStyle: 'italic' }),
                }}>{who.label}</span>
                {l.quote_cents != null && (
                  <span style={{ ...NUM_TABLE, fontSize: 12, color: TEXT_MUTED, flexShrink: 0 }}>{dollars(l.quote_cents)}</span>
                )}
              </div>
              <div style={{
                fontSize: 11, color: TEXT_MUTED, fontFamily: FONT_BODY, marginTop: 2,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {[l.service, l.city].filter(Boolean).join(' · ')}
                {' · '}
                <span style={{ color: ['referral', 'revived'].includes(l.source) ? FREE_GREEN : undefined }}>
                  {l.source.replaceAll('_', ' ')}
                </span>
                {l.source === 'referral' && l.referrer_name && <> · via {l.referrer_name}</>}
                {l.created_at && <>{' · '}{captured(l.created_at, hydrated)}</>}
              </div>
              {/* Driver pill on its own line so it stays tappable without crowding the meta row */}
              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                <DriverPill
                  handler={normalizeHandler(l.handler)}
                  name={who.label}
                  busy={driverBusy[l.id]}
                  error={driverErr[l.id]}
                  onToggle={() => toggleDriver(l.id)}
                  testId={`driver-pill-card-${l.id}`}
                  agentName={agentName}
                />
                <ContactDots lead={l} testId={`contact-dots-card-${l.id}`} />
                <DeleteLeadButton
                  leadId={l.id} sessionId={sessionId} name={who.label}
                  onDeleted={() => removeRow(l.id)} testId={`delete-lead-card-${l.id}`}
                />
              </div>
            </div>

            {/* Always-visible stage toggle (mobile). Same deselect-to-open
                semantics as the desktop table. Stacked vertically: three 40px
                pills side by side do not fit a 390px row next to the name. */}
            <span style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
              {STAGE_STATUSES.map(stage => (
                <button key={stage} type="button"
                  onClick={(e) => { e.stopPropagation(); mark(l.id, nextStatus(l.status, stage)); }}
                  aria-label={`mark ${stage} ${who.label}`} aria-pressed={l.status === stage}
                  style={stageBtnStyle(stage, l.status === stage, 'mobile')}>{STAGE_LABEL[stage]}</button>
              ))}
            </span>
          </div>
        );
        })}
      </div>

      {/* Older leads live behind this rather than being dropped: the rows are
          already loaded, so revealing them is instant and nothing is hidden
          from a search. Absent when a search is running (search spans the whole
          pipeline) or when there is nothing older to show. */}
      {hiddenCount > 0 && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '10px 4px 4px' }}>
          <button
            type="button"
            data-testid="toggle-older-leads"
            aria-expanded={showOlder}
            onClick={() => setShowOlder(v => !v)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              border: `1px solid ${BORDER_SOFT}`, background: BG_CARD,
              borderRadius: 99, padding: '7px 16px', cursor: 'pointer',
              fontFamily: FONT_BODY, fontSize: 12, fontWeight: 600, color: TEXT_MUTED,
            }}
          >
            {showOlder
              ? `Show less`
              : `Show more (${hiddenCount} older than ${RECENT_WINDOW_DAYS} days)`}
            <CaretDown
              size={12} weight="bold" aria-hidden
              style={{ transform: showOlder ? 'rotate(180deg)' : undefined, transition: 'transform 150ms ease' }}
            />
          </button>
        </div>
      )}
    </>
  );
}
