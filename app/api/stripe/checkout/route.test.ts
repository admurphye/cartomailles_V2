import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ verify: vi.fn(), checkout: vi.fn(), config: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../../lib/firebaseAdmin", async (original) => ({ ...await original<typeof import("../../../lib/firebaseAdmin")>(), verifyFirebaseIdToken: mocks.verify }));
vi.mock("../../../lib/billing/checkout", () => ({ createSubscriptionCheckout: mocks.checkout, getCheckoutConfig: mocks.config }));
import { FirebaseIdTokenError, FirebaseAuthServiceError } from "../../../lib/firebaseAdmin";
import { CheckoutConflictError } from "../../../lib/billing/checkoutStore";
import { POST } from "./route";
import { checkoutStage } from "../../../lib/billing/checkoutDiagnostics";

let diagnosticLog: ReturnType<typeof vi.spyOn>;

function request(body?: string, authorization = "Bearer test-token", origin = "https://app.example.invalid", query = "") {
  return new Request(`https://app.example.invalid/api/stripe/checkout${query}`, { method: "POST", body, headers: { authorization, origin } });
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.config.mockReturnValue({ appUrl: "https://app.example.invalid" });
  diagnosticLog = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.verify.mockResolvedValue("verified-user"); mocks.checkout.mockResolvedValue("https://checkout.stripe.com/example");
});
afterEach(() => vi.restoreAllMocks());
describe("POST /api/stripe/checkout", () => {
  it("returns only the checkout URL after verifying the token", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ url: "https://checkout.stripe.com/example" });
    expect(mocks.verify).toHaveBeenCalledWith("test-token"); expect(mocks.checkout).toHaveBeenCalledWith("verified-user");
    expect(diagnosticLog).not.toHaveBeenCalled();
  });
  it.each(["", "Basic token", "Bearer", "Bearer token extra"])("rejects malformed authentication %s", async (auth) => {
    expect((await POST(request(undefined, auth))).status).toBe(401); expect(mocks.checkout).not.toHaveBeenCalled();
  });
  it.each(['{"uid":"attacker"}', '{"priceId":"price_other"}', '{"customerId":"cus_other"}', '{"environment":"live"}', "bad-json"])("rejects browser-selected parameters: %s", async (body) => {
    expect((await POST(request(body))).status).toBe(400); expect(mocks.checkout).not.toHaveBeenCalled();
  });
  it("rejects unexpected URL parameters", async () => {
    expect((await POST(request(undefined, "Bearer token", "https://app.example.invalid", "?uid=other"))).status).toBe(400);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });
  it("rejects a foreign origin", async () => {
    expect((await POST(request(undefined, "Bearer token", "https://evil.example.invalid"))).status).toBe(403);
    expect(mocks.verify).not.toHaveBeenCalled();
  });
  it.each([
    [new FirebaseIdTokenError(), 401], [new FirebaseAuthServiceError(), 503],
    [new CheckoutConflictError(), 409], [new Error("private-key-secret"), 503],
  ])("sanitizes authentication and service failures (%s)", async (error, status) => {
    mocks.verify.mockRejectedValue(error);
    const response = await POST(request()); expect(response.status).toBe(status);
    expect(await response.text()).not.toContain("private-key-secret"); expect(mocks.checkout).not.toHaveBeenCalled();
  });
  it("sanitizes Stripe and Firestore failures", async () => {
    mocks.checkout.mockRejectedValue(new Error("private-key-secret"));
    const response = await POST(request()); expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private-key-secret");
  });
  it("logs configuration failure once with a generated correlation ID and unchanged response", async () => {
    mocks.config.mockImplementation(() => { throw new Error("sk_test_private-secret"); });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Checkout temporarily unavailable." });
    expect(diagnosticLog).toHaveBeenCalledTimes(1);
    expect(JSON.parse(diagnosticLog.mock.calls[0][0])).toEqual({
      event: "checkout_failure", correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      stage: "configuration", category: "configuration", code: "CONFIG_INVALID",
    });
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(JSON.stringify(diagnosticLog.mock.calls)).not.toContain("private-secret");
  });
  it("logs Firebase service failure without a token or UID", async () => {
    mocks.verify.mockRejectedValue(new FirebaseAuthServiceError());
    expect((await POST(request())).status).toBe(503);
    expect(JSON.parse(diagnosticLog.mock.calls[0][0])).toMatchObject({ stage: "firebase_auth", category: "firebase_auth" });
    expect(JSON.stringify(diagnosticLog.mock.calls)).not.toMatch(/test-token|verified-user/);
  });
  it("logs the inner operation stage while preserving the generic client error", async () => {
    mocks.checkout.mockImplementation(async () => {
      checkoutStage("firestore_reserve_write");
      throw Object.assign(new Error("secret database details"), { code: 7, uid: "private-uid" });
    });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Checkout temporarily unavailable." });
    expect(JSON.parse(diagnosticLog.mock.calls[0][0])).toMatchObject({
      stage: "firestore_reserve_write", category: "firestore_write", code: "PERMISSION_DENIED",
    });
    expect(JSON.stringify(diagnosticLog.mock.calls)).not.toMatch(/secret|private-uid|verified-user|test-token/);
  });
});
