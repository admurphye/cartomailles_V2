import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ verify: vi.fn(), config: vi.fn(), portal: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../../lib/firebaseAdmin", async (original) => ({ ...await original<typeof import("../../../lib/firebaseAdmin")>(), verifyFirebaseIdToken: mocks.verify }));
vi.mock("../../../lib/billing/portal", async (original) => ({ ...await original<typeof import("../../../lib/billing/portal")>(), getPortalConfig: mocks.config, createSubscriptionPortal: mocks.portal }));
import { FirebaseIdTokenError, FirebaseAuthServiceError } from "../../../lib/firebaseAdmin";
import { PortalOwnershipError } from "../../../lib/billing/portal";
import { POST } from "./route";

function request(body?: string, token = "Bearer test-token", origin = "https://app.cartomailles.com", query = "") {
  return new Request(`https://app.cartomailles.com/api/stripe/portal${query}`, { method: "POST", body, headers: { authorization: token, origin } });
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.verify.mockResolvedValue("verified-user");
  mocks.portal.mockResolvedValue("https://billing.stripe.com/p/session/test");
});
afterEach(() => vi.restoreAllMocks());

describe("authenticated Stripe portal route", () => {
  it("uses only the verified UID and returns a private uncached URL", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ url: "https://billing.stripe.com/p/session/test" });
    expect(mocks.verify).toHaveBeenCalledWith("test-token");
    expect(mocks.portal).toHaveBeenCalledExactlyOnceWith("verified-user");
  });
  it.each(["", "Basic token", "Bearer", "Bearer token extra"])("refuses invalid authentication", async (token) => {
    expect((await POST(request(undefined, token))).status).toBe(401);
    expect(mocks.portal).not.toHaveBeenCalled();
  });
  it.each(['{"uid":"other"}', '{"customer":"cus_other"}', '{"environment":"live"}', '{"return_url":"https://evil.invalid"}'])("refuses client-selected parameters", async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(mocks.verify).not.toHaveBeenCalled();
  });
  it("refuses foreign origins and query parameters", async () => {
    expect((await POST(request(undefined, "Bearer token", "https://evil.invalid"))).status).toBe(403);
    expect((await POST(request(undefined, "Bearer token", "https://app.cartomailles.com", "?customer=other"))).status).toBe(400);
    expect(mocks.portal).not.toHaveBeenCalled();
  });
  it.each([[new FirebaseIdTokenError(), 401], [new FirebaseAuthServiceError(), 503], [new PortalOwnershipError(), 403]])("preserves authentication and ownership failures", async (error, status) => {
    mocks.verify.mockRejectedValueOnce(error);
    expect((await POST(request())).status).toBe(status);
    expect(mocks.portal).not.toHaveBeenCalled();
  });
  it.each(["config", "verify", "portal"] as const)("sanitizes failures in %s and does not log secrets", async (operation) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("private-key-token-uid-email-bank-data");
    if (operation === "config") mocks.config.mockImplementationOnce(() => { throw error; });
    else mocks[operation].mockRejectedValueOnce(error);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Subscription management temporarily unavailable." });
    expect(spy).not.toHaveBeenCalled();
  });
});
