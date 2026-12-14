# Mate Leads connector

J&C's owner and office lead connect using their own Mate logins. The connector shows the pipeline,
hot leads, recent messages and call notes, appointments, and activity. Changing a lead's stage
requires a preview and explicit approval. The stage action updates only `client_leads.status`.

## Founder setup

1. **Identify the serving deployment.** Production `mate.auto-mate.business` resolves to the KVM2
   address documented in the KVM2 runbook as of 2026-12-14. KVM2 runs the repo's Dockerfile and
   `next start` behind Traefik, with runtime variables from `/opt/mate/app.env`. Vercel is the
   alternate deployment described in the README. Its cron schedule lives in `vercel.json`.
   KVM2 uses the corresponding n8n workflow. If J&C has moved, use the deployment that serves
   its session. The old host will refuse that tenant. The dedicated-host runbook in this checkout
   describes a planned cutover. [KVM2 release and rollback](docs/deploy/kvm2.md) ·
   [Dedicated data deployment](docs/deploy/jc-dedicated-deployment.md)
2. **Ship the reviewed commit from clean, merged main.** On KVM2, archive the release into
   `/opt/mate/releases/<rev>` and follow the Docker Compose runbook. Set
   `NEXT_PUBLIC_MATE_URL` to the connector's canonical HTTPS origin at build time. KVM2 already
   supplies this Docker build argument from `MATE_HOST`. Set
   `MATE_CONNECTOR_SESSION_IDS=<J&C dashboard session UUID>` in the serving app's runtime env.
   Leave the setting empty until ready to enable access. Preserve it across rewrites of
   `/opt/mate/app.env` by reapplying it before recreating the container. Ensure the existing
   `MATE_SESSION_SECRET` is set for stage confirmations. On Vercel, set the same variables in
   Production and deploy clean main. Dedicated deployments honor their existing
   `JC_DASHBOARD_WRITES_ENABLED=1` cutover gate.
3. **Confirm membership.** Both people need separate authenticated accounts in the control
   Supabase project and direct `portal_members` rows for the J&C dashboard session.
   `NEXT_PUBLIC_SUPABASE_URL` remains the control project URL. Verify the deployment already has
   the dashboard's current schema, including `client_leads.is_test`, `status_updated_at`, the
   `client_lead_scores` view, the SMS mirror, and calendar/event tables.
   Before enabling dynamic registration, review direct Data API grants and RLS for the client
   tables in the control project and verify them against a staging copy with synthetic tenants.
   The checked-in history describes service-role access and records RLS as disabled on some base
   tables. An OAuth access token carries the `authenticated` role, so a permissive Data API grant
   could bypass the connector entirely. Resolve any such grant or policy before enabling the pilot.
4. **Configure the control project's authorization server.** In **Authentication → OAuth Server**,
   enable **OAuth 2.1 Server** and **Allow Dynamic Client Registration**, and set **Authorization
   Path** to `/oauth/consent`. In **Authentication → URL Configuration**, set **Site URL** to the
   same canonical Mate HTTPS origin, so the resulting consent URL is
   `https://mate.auto-mate.business/oauth/consent` on KVM2. Supabase appends the
   `authorization_id`. Keep the existing redirect allowlist entries and verify the serving
   host's `/auth/callback` (including a query string) is covered for Google sign-in. A Site URL
   change affects every app that shares the project and relies on this default. The KVM2 runbook
   recorded a localhost Site URL, so check today's setting and shared-app impact before
   changing it. Supabase manages authorization codes and S256 PKCE. [Supabase setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started) ·
   [Supabase MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)
5. **Check signing keys.** In **Authentication → JWT Signing Keys**, use an active asymmetric
   key, preferably ES256 (P-256). If the project still uses the legacy shared secret, use
   **Migrate JWT secret**, verify dependent apps support asymmetric tokens, and **Rotate keys**
   to the standby asymmetric key. Wait for the previous key's token TTL and key caches before
   revoking it. Asymmetric signing is required if the host requests an OpenID ID token.
   Mate verifies the access token via Supabase's SDK and project issuer. Keep the private signing key in
   Supabase. [Supabase signing keys and rotation](https://supabase.com/docs/guides/auth/signing-keys)
6. **Verify discovery and sign-in before inviting both users.** An unauthenticated POST to
   `https://mate.auto-mate.business/api/mcp` should return 401 and a `WWW-Authenticate` header
   with `resource_metadata`. Fetch the advertised `/.well-known/oauth-protected-resource` and check that
   its resource ends in `/api/mcp` and its authorization server in `/auth/v1`. The same
   document is available at `/.well-known/oauth-protected-resource/api/mcp`.
   From the control project's `/.well-known/oauth-authorization-server/auth/v1`, verify the
   issuer, registration endpoint and S256. Test both hosts with a designated safe test account
   and fixture lead before connecting actual client accounts. In each host, check consent,
   discovery, a rendered read screen, and a stage preview with no write. Verify denial with an
   account outside J&C.

## Claude on a phone

1. In the phone browser, sign in to `claude.ai` under the user's account and open **Customize →
   Connectors → Add custom connector**. If the mobile browser omits connector setup, use Claude
   web on a computer under that same account. On Team or Enterprise, an authorized owner adds
   a **Custom → Web** connector in organization settings first. Each member connects individually.
2. Name it **Mate Leads** and give it the full `https://mate.auto-mate.business/api/mcp` URL.
   Select **OAuth → Automatic registration (DCR)**. After adding it, select **Connect**.
   Sign in with that person's Mate login and choose **Allow**. Supabase handles the registered
   callback. Mate accepts `https://claude.ai/api/mcp/auth_callback` and
   `https://claude.com/api/mcp/auth_callback`.
3. On iOS or Android, open a chat under the same Claude account, use **+ → Connectors** to enable
   Mate Leads, and ask “Show my hot leads.” Tap **View conversation** to inspect a lead.
   Availability of in-chat surfaces can vary by app version. The same tools return plain text
   when an inline card is unavailable.
   [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) ·
   [Claude interactive connectors](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude)

## ChatGPT web

1. In a Business or Enterprise/Edu workspace, an admin, owner, or authorized Enterprise/Edu
   developer opens **Plugins → + → Add custom MCP server** on ChatGPT web. Enter
   **Mate Leads**, the full `https://mate.auto-mate.business/api/mcp` URL, and **OAuth**. Leave
   client credentials blank to use DCR. Review the warning and choose **Create as a plugin**.
2. Install the draft and sign in to Mate under the test user's account. Verify the return URI
   shown by ChatGPT. The connector accepts the documented stable callback and callback-ID-specific
   ChatGPT endpoints, as well as the documented Claude callback. The founder can publish the
   tested plugin privately to the intended workspace. Each person connects with their own Mate
   login, then types **@Mate Leads** in a new chat. Setup for custom MCP servers is web-only.
   [Connect custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) ·
   [ChatGPT OAuth and callback requirements](https://developers.openai.com/plugins/build/auth)

For a stage move in either host, first ask for the change, then verify the lead and both stages
in the preview. Tap **Confirm move** or explicitly approve the displayed change in the chat.
A preview expires after five minutes or when the lead stage changes.

## Access and limitations

- The connector checks the project JWT and the OAuth client registration. It requires a direct
  membership in exactly one enabled, non-demo session served by this deployment. Requests
  have no tenant selector. Lead IDs are looked up within the member's tenant, and messages
  additionally match both that tenant and lead. All data queries use the established service
  client because the score view is explicitly granted only to `service_role` and the portal
  already relies on app-enforced gates. The conversation uses the dashboard's tenant-scoped
  mirror of `jc_sms_conversations`. A failed upstream mirror sync can leave a conversation
  incomplete.
- Supabase's built-in OAuth exchange checks the resource indicator against its authorization
  code. By default its access JWT carries the project audience `authenticated` and a signed
  OAuth `client_id`. Mate requires both and validates the registered redirect URLs on every
  request. A connector-specific JWT audience would require token customization beyond this
  pilot. Check both chat hosts' interoperability as part of founder acceptance.
  [Supabase authorization code exchange](https://github.com/supabase/auth/blob/master/internal/api/oauthserver/handlers.go) ·
  [Supabase access token claims](https://github.com/supabase/auth/blob/master/internal/tokens/service.go)
- Data returned by a tool, including conversation text, goes to the selected chat provider.
  Check workspace data controls and retention before use with client leads. Confirm that
  deployed automation treats a manual stage change as internal bookkeeping before enabling
  the write pilot. The connector itself has no messaging, alerting, or external-write tools.

## Rollback

Clear `MATE_CONNECTOR_SESSION_IDS` on the serving deployment and recreate the KVM2 container
or redeploy Vercel. New MCP calls then fail closed, including calls with existing tokens.
Disconnect Mate Leads in each host. In the Supabase dashboard, revoke the connector registrations
as appropriate. If the OAuth server and dynamic registration were enabled only for this pilot,
restore their previous settings and restore the previous Site URL if it was changed for this
release. Only rotate or revoke signing keys through the project's normal key-management process.
If the app release itself needs rollback, use the previous KVM2 image with the runbook or promote
the previous Vercel release. A stage already changed remains in its current stage until an
operator changes it through Mate.
