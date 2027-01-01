import { CallFlow } from '@/components/demo-flow/CallFlow';

// Public, unauthed sales demo, step 1 of 4: his call. One link runs the lot:
//   /demo -> /demo/story -> /dash/demo?flow=1 -> /demo/your-turn
//
// Flow: the prospect enters website + mobile -> POST /api/demo/start scrapes the
// site and builds a First Responder persona in their voice -> we show the ONE
// shared demo number. They call it; it does not pick up; a text back follows
// about 30 seconds later. Caller ID is the join key. The page polls
// GET /api/demo/session/<id> and shows that text once it was sent or scheduled.
// Skip is always there, and a marked sample steps in when the text is slow.
//
// Auto Mate branded: the founder chose Auto Mate branding for this demo (D3 a),
// which replaces the earlier white-label rule for this page. The product and
// agent names live in lib/demo-flow/names.ts. Phosphor icons, no emoji, no em dash.
export default function DemoPage() {
  return <CallFlow />;
}
