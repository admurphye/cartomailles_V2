import { FirebaseIdTokenError, verifyFirebaseIdToken } from "../../../lib/firebaseAdmin";
import { createSubscriptionPortal, getPortalConfig, PORTAL_RETURN_URL, PortalOwnershipError } from "../../../lib/billing/portal";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  const bearer = authorization && authorization.length <= 8192 ? authorization.match(/^Bearer ([^\s]+)$/i) : null;
  if (!bearer) return Response.json({ error: "Authentication required." }, { status: 401, headers });
  try {
    getPortalConfig();
    const origin = request.headers.get("origin");
    if (origin && origin !== PORTAL_RETURN_URL) return Response.json({ error: "Forbidden origin." }, { status: 403, headers });
    if (new URL(request.url).search) return Response.json({ error: "Unexpected parameters." }, { status: 400, headers });
    const body = (await request.text()).trim();
    if (body && body !== "{}") return Response.json({ error: "Unexpected parameters." }, { status: 400, headers });
    const uid = await verifyFirebaseIdToken(bearer[1]);
    return Response.json({ url: await createSubscriptionPortal(uid) }, { headers });
  } catch (error) {
    if (error instanceof FirebaseIdTokenError) return Response.json({ error: "Invalid authentication." }, { status: 401, headers });
    if (error instanceof PortalOwnershipError) return Response.json({ error: "Subscription management unavailable for this account." }, { status: 403, headers });
    // No SDK messages, session URLs or identifiers in logs or error responses.
    return Response.json({ error: "Subscription management temporarily unavailable." }, { status: 503, headers });
  }
}
