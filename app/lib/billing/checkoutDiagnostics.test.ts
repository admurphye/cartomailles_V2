import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { checkoutStage, logCheckoutFailure, withCheckoutDiagnostics } from "./checkoutDiagnostics";

afterEach(() => vi.restoreAllMocks());

describe("safe Checkout diagnostics", () => {
  it.each([
    ["configuration", {}, "configuration", "CONFIG_INVALID"],
    ["stripe_price_validate", {}, "stripe_price", "PRICE_INVALID"],
    ["stripe_price_read", { code: "resource_missing" }, "stripe", "resource_missing"],
    ["stripe_session_create", { type: "StripeConnectionError" }, "stripe", "StripeConnectionError"],
    ["firestore_reserve_read", { code: 7 }, "firestore_read", "PERMISSION_DENIED"],
    ["firestore_customer_write", { code: 14 }, "firestore_write", "UNAVAILABLE"],
    ["firebase_auth", { code: "auth/insufficient-permission" }, "firebase_auth", "auth/insufficient-permission"],
    ["checkout_validate", {}, "technical", "UNEXPECTED_ERROR"],
  ] as const)("classifies %s without logging error details", (stage, fields, category, code) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    withCheckoutDiagnostics(() => {
      checkoutStage(stage);
      logCheckoutFailure(Object.assign(new Error("secret-message"), fields, {
        uid: "private-uid", email: "private@example.invalid", token: "private-token",
        apiKey: "sk_test_private", card: "4242424242424242", raw: { secret: "private-data" },
      }));
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const entry = JSON.parse(spy.mock.calls[0][0]);
    expect(entry).toEqual({ event: "checkout_failure", correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/), stage, category, code });
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/secret-message|private|424242/);
  });

  it("filters arbitrary codes and types, including getters", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const getter = vi.fn(() => "private-token");
    withCheckoutDiagnostics(() => {
      checkoutStage("stripe_customer_create");
      logCheckoutFailure({ code: "secret-api-key", type: "private-uid" });
      logCheckoutFailure(Object.defineProperty({}, "code", { get: getter }));
      checkoutStage("firestore_session_write");
      logCheckoutFailure({ code: "private-email@example.invalid" });
    });
    expect(getter).not.toHaveBeenCalled();
    expect(spy.mock.calls.map(([entry]) => JSON.parse(entry).code)).toEqual([
      "STRIPE_OPERATION_FAILED", "STRIPE_OPERATION_FAILED", "FIRESTORE_OPERATION_FAILED",
    ]);
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/secret-api-key|private/);
  });

  it("isolates concurrent requests and keeps one correlation ID per request", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await Promise.all([
      withCheckoutDiagnostics(async () => {
        checkoutStage("stripe_price_read");
        await new Promise((resolve) => setTimeout(resolve, 5));
        logCheckoutFailure(null); logCheckoutFailure(null);
      }),
      withCheckoutDiagnostics(async () => {
        checkoutStage("firebase_auth");
        await Promise.resolve();
        logCheckoutFailure(undefined);
      }),
    ]);
    const entries = spy.mock.calls.map(([entry]) => JSON.parse(entry));
    expect(entries.map((entry) => entry.stage)).toEqual(["firebase_auth", "stripe_price_read", "stripe_price_read"]);
    expect(entries[1].correlationId).toBe(entries[2].correlationId);
    expect(entries[0].correlationId).not.toBe(entries[1].correlationId);
    logCheckoutFailure(new Error("outside request"));
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("does not propagate a log sink error", () => {
    vi.spyOn(console, "error").mockImplementation(() => { throw new Error("sink failed"); });
    expect(() => withCheckoutDiagnostics(() => logCheckoutFailure(null))).not.toThrow();
  });
  it("does not propagate an error inspection failure", () => {
    const error = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error("private details"); } });
    expect(() => withCheckoutDiagnostics(() => logCheckoutFailure(error))).not.toThrow();
  });
});
