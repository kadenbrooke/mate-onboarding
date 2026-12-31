import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import 'react-grid-layout/css/styles.css';
import { notFound, redirect } from 'next/navigation';
import { createServiceClient } from '@/lib/supabase/service';
import { createClient } from '@/lib/supabase/server';
import {
  brandToCssVars, BG_PAGE, TEXT_DARK, DASH_DESKTOP_MIN, MQ_DASH_MOBILE, MQ_DASH_DESKTOP,
} from '@/lib/theme';
import type { Brand } from '@/lib/research/website';
import { TopBar } from '@/components/dash/chrome/TopBar';
import { IconRail } from '@/components/dash/chrome/IconRail';
import { DashEditingProvider } from '@/lib/dashEditing';
import { DEMO_SESSION_ID, resolveSessionId } from '@/lib/portal/demo';
import { DashFirstPaint, DashFlowChrome } from '@/components/demo-flow/DashFlowChrome';
import { routeSession } from '@/lib/supabase/tenancy';
import { practiceCompanyName } from '@/lib/portal/practice';

async function signOutAction() {
  'use server';
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect('/login');
}

interface DashLayoutProps {
  children: ReactNode;
  params: Promise<{ sessionId: string }>;
}

// Point every dash at its OWN manifest, overriding the root layout's static
// `/manifest.json`. Android Chrome installs a WebAPK from the manifest and
// launches its `start_url`, ignoring the page the user tapped from -- the static
// manifest's `start_url: /onboard` therefore dumped every installed client on
// the login gate. See src/app/api/manifest/route.ts.
export async function generateMetadata({ params }: DashLayoutProps): Promise<Metadata> {
  const { sessionId } = await params;
  // Pass the raw segment through: the route validates it and keeps the "demo"
  // alias intact so a /dash/demo install reads as /dash/demo.
  return { manifest: `/api/manifest?session=${encodeURIComponent(sessionId)}` };
}

export default async function DashLayout({ children, params }: DashLayoutProps) {
  const { sessionId: rawSessionId } = await params;
  // "demo" alias -> real demo UUID so the brand/incident reads and the TopBar
  // links resolve to the same public session as /dash/<uuid>.
  const sessionId = resolveSessionId(rawSessionId);
  // Tenancy before the brand/incident reads below (lib/supabase/tenancy). The
  // proxy already stops these requests; this keeps the layout safe on its own.
  if (!routeSession(sessionId).served) notFound();

  // Fetch session brand + client identity + open incident count. Fail-open:
  // missing data falls back to Auto Mate defaults (black logo, zero badge).
  let brand: Brand | null = null;
  let businessName: string | null = null;
  let logoUrl: string | null = null;
  let isPractice = false;
  let openIncidents = 0;
  try {
    const supabase = createServiceClient();
    const [{ data: session }, incidentsResult] = await Promise.all([
      supabase
        .from('onboarding_sessions')
        .select('brand, collected, is_practice')
        .eq('id', sessionId)
        .maybeSingle(),
      supabase
        .from('client_incidents')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', sessionId)
        .is('resolved_at', null),
    ]);
    if (session?.brand && typeof session.brand === 'object') {
      brand = session.brand as Brand;
      logoUrl = brand.logo_url ?? null;
    }
    if (session?.collected && typeof session.collected === 'object') {
      const collected = session.collected as Record<string, unknown>;
      const company = collected.company;
      if (company && typeof company === 'object') {
        businessName = (company as { name?: string }).name ?? null;
      }
    }
    isPractice = session?.is_practice === true;
    openIncidents = incidentsResult.count ?? 0;
  } catch {
    // Non-fatal: layout still renders with defaults.
  }

  // UI convenience only: show the sign-out control when a Supabase user is
  // present. Security is enforced by requireDashAccess in the dash pages, not
  // here (demo viewers are unauthenticated and simply never see the control).
  let signedIn = false;
  try {
    const authClient = await createClient();
    const {
      data: { user },
    } = await authClient.auth.getUser();
    signedIn = !!user;
  } catch {
    // Fail-open to hidden control; page gates still enforce access.
  }

  // Wire session brand into CSS vars so all dash components that reference
  // var(--brand-primary) or var(--mate-*) pick up the client color without
  // any client-side JS. brandToCssVars produces --mate-* vars; we also alias
  // --brand-primary so the brandVar constant in theme.ts resolves correctly.
  //
  // The alias is derived FROM the brandToCssVars output rather than read off
  // `brand` a second time. A session that never reached the color-pick step
  // stores brand as `{}`, which is truthy, so the previous `brand ? ... : {}`
  // check passed and then threw on `brand.colors.primary`, 500ing the whole
  // dash layout for that client. Guarding brandToCssVars alone did not fix it,
  // because this line bypassed the guard. One guarded read, not two.
  const mateVars = brandToCssVars(brand);
  const cssVars: React.CSSProperties = {
    ...mateVars,
    '--brand-primary': mateVars['--mate-primary'],
  } as React.CSSProperties;

  return (
    <>
    {sessionId === DEMO_SESSION_ID && <DashFirstPaint />}
    <div
      style={{
        // Dash light shell (2026-07 redesign): warm off-white canvas + dark
        // text. Tenant brand vars still cascade for accent colors; the dark
        // --mate-bg shell now belongs only to onboarding/portal/demo.
        minHeight: '100vh',
        background: BG_PAGE,
        color: TEXT_DARK,
        // Kill stray horizontal overflow (wide SVGs, popovers at row edges)
        // without creating a scroll container: clip-x keeps overflow-y visible.
        overflowX: 'clip',
        ...cssVars,
      }}
    >
      <style>{`
        /* Bottom clearance = fixed MobileNav height + iPhone home indicator.
           Class-based so env() survives (CSSOM drops it from inline styles in
           some engines). */
        .dash-shell { padding: 4px 12px calc(90px + env(safe-area-inset-bottom, 0px)); }
        /* Icon rail is desktop chrome; on the phone layout the bottom MobileNav owns nav. */
        ${MQ_DASH_MOBILE} { .dash-rail { display: none !important; } }
        /* MobileNav is mobile-only chrome everywhere it renders, including
           standalone sub-pages (leads table, assistant) that aren't wrapped
           by DashboardView's own copy of this rule. */
        ${MQ_DASH_DESKTOP} { .dash-nav { display: none !important; } }
        /* The fixed rail (left:14 + 40px chips) needs ~68px of clearance until
           the centered 1480px shell's own margin provides it, i.e. up to
           1480 + 2*(68-12) = ~1600px viewports. Symmetric padding keeps the
           content column centered. !important because base padding is inline. */
        @media (min-width: ${DASH_DESKTOP_MIN}px) and (max-width: 1600px) { .dash-shell { padding-left: 70px !important; padding-right: 70px !important; } }
        /* Touch-target slop: extends the effective hit area of small controls
           (range chips, ring legend buttons, calendar dots) without changing
           their visual size. */
        .dash-tap { position: relative; }
        .dash-tap::after { content: ''; position: absolute; inset: -8px; }
        /* Vertical-only slop for tightly packed siblings (calendar dots sit
           12px apart center-to-center; full slop would cover the neighbor). */
        .dash-tap-y { position: relative; }
        .dash-tap-y::after { content: ''; position: absolute; inset: -8px -1px; }
        /* Card light/dark star toggle: 13px glyph + 16px slop = ~45px target. */
        .dash-star { position: relative; }
        .dash-star::after { content: ''; position: absolute; inset: -16px; }
        /* Movable dashboard grid (Customize mode): brand the drop placeholder
           and keep the SE resize handle visible while editing. */
        .dash-rgl-wrap { position: relative; }
        .dash-rgl .react-grid-item.react-grid-placeholder {
          background: var(--brand-primary, #e14d1a); opacity: 0.14; border-radius: 24px;
        }
        .dash-editing .dash-cell { outline: 1px dashed var(--brand-primary, #e14d1a); outline-offset: -1px; }
        .dash-editing .react-grid-item > .react-resizable-handle { opacity: 1; }
        .dash-editing .react-grid-item > .react-resizable-handle::after {
          right: 5px; bottom: 5px; width: 8px; height: 8px;
          border-right: 2px solid var(--brand-primary, #e14d1a);
          border-bottom: 2px solid var(--brand-primary, #e14d1a);
        }
      `}</style>

      <DashEditingProvider>
        {/* The /demo flow's header and Back / Next: public demo session only. */}
        {sessionId === DEMO_SESSION_ID && <DashFlowChrome />}
        <TopBar
          sessionId={sessionId}
          businessName={practiceCompanyName(businessName, isPractice)}
          logoUrl={logoUrl}
          openIncidents={openIncidents}
          signedIn={signedIn}
          signOutAction={signOutAction}
        />
        {isPractice && (
          <div
            role="status"
            data-testid="practice-banner"
            style={{
              maxWidth: 1100, margin: '0 auto', padding: '0 16px 8px',
              color: TEXT_DARK, fontSize: 12, fontWeight: 700, textAlign: 'center',
            }}
          >
            Practice | No real messages, calls, or emails are sent.
          </div>
        )}
        <IconRail />

        <div className="dash-shell" style={{ maxWidth: 1480, margin: '0 auto' }}>
          {children}
        </div>
      </DashEditingProvider>
    </div>
    </>
  );
}
