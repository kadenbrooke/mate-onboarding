// Mate uses finite Streamable HTTP POSTs, as in the AMOS connector kit.
// Refuse subscriptions before handing requests to a transport that can stream.
export function methodNotAllowed(): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null },
    { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } },
  );
}

type RpcMessage = { id?: string | number | null; method?: string };

export async function listenRefusal(request: Request): Promise<Response | null> {
  if (!request.headers.get("content-type")?.includes("application/json")) return null;
  const body: unknown = await request.clone().json().catch(() => null);
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]).filter(
    (message): message is RpcMessage => typeof message === "object" && message !== null,
  );
  const isListen = (message: RpcMessage) => message.method === "subscriptions/listen";
  if (!messages.some(isListen)) return null;
  const errors = messages.filter(message => "id" in message).map(message => ({
    jsonrpc: "2.0",
    id: message.id ?? null,
    error: isListen(message)
      ? { code: -32601, message: "Subscriptions are unavailable on this stateless endpoint." }
      : { code: -32600, message: "Batch refused because it contains a subscription." },
  }));
  if (!errors.length) return new Response(null, { status: 202 });
  return Response.json(batch ? errors : errors[0]);
}
