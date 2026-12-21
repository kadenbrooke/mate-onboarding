import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { connectorTenant, connectorCallbackProvider, trustedOAuthClient } from "@/lib/connector/access";
import { authorizationId, CONSENT_PATH, consentPath } from "@/lib/connector/consent-path";
import { consentFailureReason, logConnectorRefusal, type ConsentStage, type RefusalResponse } from "@/lib/connector/diagnostics";

const login = (id: string) => `/login?next=${encodeURIComponent(consentPath(id))}`;

async function consentRequest(id: string, stage: ConsentStage) {
  const refuse = (branch: string, response?: RefusalResponse) => ({
    reason: logConnectorRefusal(stage, branch, response),
  });
  let supabase;
  try {
    supabase = await createClient();
  } catch (error) {
    return refuse("auth_client_error", { error });
  }
  const auth = await supabase.auth.getUser().catch((error: unknown) => ({ data: null, error }));
  const user = auth.data?.user;
  if (!user) {
    refuse("login_required", auth);
    redirect(login(id));
  }
  const tenant = await connectorTenant(user.id).catch((error: unknown) => ({
    branch: "tenant_lookup_error", response: { error },
  }));
  if ("branch" in tenant) return refuse(tenant.branch, tenant.response);

  const result = await supabase.auth.oauth.getAuthorizationDetails(encodeURIComponent(id))
    .catch((error: unknown) => ({ data: null, error }));
  const { data, error } = result;
  if (error) return refuse("details_error", result);
  if (data == null) return refuse("details_empty", result);
  if (typeof data !== "object" || Array.isArray(data)) return refuse("details_shape", result);
  if ("redirect_url" in data) {
    if (typeof data.redirect_url === "string" && connectorCallbackProvider(data.redirect_url, true)) {
      redirect(data.redirect_url);
    }
    return refuse("details_redirect_refused", result);
  }
  if (typeof data.user?.id !== "string" || typeof data.client?.id !== "string" ||
      typeof data.redirect_uri !== "string" || (data.scope != null && typeof data.scope !== "string")) {
    return refuse("details_shape", result);
  }
  if (data.user.id !== user.id) return refuse("details_user_mismatch", result);
  const provider = connectorCallbackProvider(data.redirect_uri);
  if (!provider) return refuse("details_callback_refused", result);
  const client = await trustedOAuthClient(data.client.id).catch((error: unknown) => ({
    branch: "client_lookup_error", response: { error },
  }));
  if ("branch" in client) return refuse(client.branch, client.response ?? result);
  return { supabase, details: data, provider, email: user.email };
}

function ConsentUnavailable({ id, reason }: { id: string | null; reason: string }) {
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="mb-3 text-xl font-semibold">Connection unavailable</h1>
      <p className="mb-3 break-words text-sm">Reason: {reason}</p>
      <p>Open a fresh connection request in Claude or ChatGPT and sign in with your Mate account.</p>
      {id && <Link href={login(id)} className="mt-4 inline-block underline">Switch Mate account</Link>}
    </main>
  );
}

export default async function ConsentPage({ searchParams }: {
  searchParams: Promise<{ authorization_id?: string | string[]; failed?: string | string[] }>;
}) {
  const params = await searchParams;
  const id = authorizationId(params.authorization_id);
  if (params.failed !== undefined) {
    // The server action already logged this refusal before redirecting.
    const reason = consentFailureReason(params.failed) ?? logConnectorRefusal("consent", "invalid_failure");
    return <ConsentUnavailable id={id} reason={reason} />;
  }
  if (!id) {
    const reason = logConnectorRefusal("consent",
      params.authorization_id === undefined ? "missing_authorization_id" : "invalid_authorization_id");
    return <ConsentUnavailable id={id} reason={reason} />;
  }
  const request = await consentRequest(id, "consent");
  if ("reason" in request) return <ConsentUnavailable id={id} reason={request.reason} />;
  const { details, provider, email } = request;

  async function decide(formData: FormData) {
    "use server";
    const decision = formData.get("decision");
    const finishFailure = (reason: string) => redirect(
      `${id ? consentPath(id) + "&" : CONSENT_PATH + "?"}failed=${encodeURIComponent(reason)}`,
    );
    if (!id || (decision !== "approve" && decision !== "deny")) {
      return finishFailure(logConnectorRefusal("consent_action", "invalid_decision"));
    }
    const current = await consentRequest(id, decision);
    if ("reason" in current) return finishFailure(current.reason);
    const oauth = current.supabase.auth.oauth;
    const authorizationSegment = encodeURIComponent(id);
    const result = await (decision === "approve"
      ? oauth.approveAuthorization(authorizationSegment, { skipBrowserRedirect: true })
      : oauth.denyAuthorization(authorizationSegment, { skipBrowserRedirect: true }))
      .catch((error: unknown) => ({ data: null, error }));
    if (result.error) return finishFailure(logConnectorRefusal(decision, "decision_error", result));
    if (result.data == null) return finishFailure(logConnectorRefusal(decision, "decision_empty", result));
    if (typeof result.data.redirect_url !== "string" ||
        !connectorCallbackProvider(result.data.redirect_url, true)) {
      return finishFailure(logConnectorRefusal(decision, "decision_redirect_refused", result));
    }
    redirect(result.data.redirect_url);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Connect Mate Leads</h1>
      <p>{provider} is requesting access to your Mate leads.</p>
      <p className="break-words text-sm">Signed in as {email ?? "your Mate account"}. <Link href={login(id)} className="underline">Switch account</Link></p>
      <p>This connection can read leads, conversations, appointments and activity, and move a lead to a different stage after confirmation.</p>
      {details.scope && <p className="break-words text-sm">Sign-in permissions requested: {details.scope}</p>}
      <form action={decide} className="flex gap-3">
        <button name="decision" value="approve" className="min-h-11 rounded-lg bg-[#e14d1a] px-4 font-semibold text-[#141414]">Allow</button>
        <button name="decision" value="deny" className="min-h-11 rounded-lg border px-4">Decline</button>
      </form>
    </main>
  );
}
