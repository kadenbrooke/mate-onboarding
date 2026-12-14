import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { connectorTenant, connectorCallbackProvider, trustedOAuthClient } from "@/lib/connector/access";
import { authorizationId, consentPath } from "@/lib/connector/consent-path";

const login = (id: string) => `/login?next=${encodeURIComponent(consentPath(id))}`;

async function consentRequest(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(login(id));
  const tenant = await connectorTenant(user.id).catch(() => null);
  if (!tenant) return null;

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) return null;
  if ("redirect_url" in data) {
    if (connectorCallbackProvider(data.redirect_url, true)) redirect(data.redirect_url);
    return null;
  }
  const provider = connectorCallbackProvider(data.redirect_uri);
  if (data.user.id !== user.id || !provider ||
      !await trustedOAuthClient(data.client.id).catch(() => false)) return null;
  return { supabase, details: data, provider, email: user.email };
}

function ConsentUnavailable({ id }: { id: string | null }) {
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="mb-3 text-xl font-semibold">Connection unavailable</h1>
      <p>Open a fresh connection request in Claude or ChatGPT and sign in with your Mate account.</p>
      {id && <Link href={login(id)} className="mt-4 inline-block underline">Switch Mate account</Link>}
    </main>
  );
}

export default async function ConsentPage({ searchParams }: {
  searchParams: Promise<{ authorization_id?: string | string[]; failed?: string }>;
}) {
  const params = await searchParams;
  const id = authorizationId(params.authorization_id);
  if (!id || params.failed) return <ConsentUnavailable id={id} />;
  const request = await consentRequest(id);
  if (!request) return <ConsentUnavailable id={id} />;
  const { details, provider, email } = request;

  async function decide(formData: FormData) {
    "use server";
    const decision = formData.get("decision");
    if (!id || (decision !== "approve" && decision !== "deny")) redirect("/oauth/consent?failed=1");
    const current = await consentRequest(id);
    if (!current) redirect(`${consentPath(id)}&failed=1`);
    const oauth = current.supabase.auth.oauth;
    const result = decision === "approve"
      ? await oauth.approveAuthorization(id, { skipBrowserRedirect: true })
      : await oauth.denyAuthorization(id, { skipBrowserRedirect: true });
    if (!result.data || !connectorCallbackProvider(result.data.redirect_url, true)) {
      redirect(`${consentPath(id)}&failed=1`);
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
