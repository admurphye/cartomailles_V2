import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ read: vi.fn(), store: vi.fn(), customer: vi.fn(), configurations: vi.fn(), session: vi.fn(), stripe: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../firestore/store", () => ({ createServerFirestoreStore: mocks.store }));
vi.mock("stripe", () => ({ default: class {
  constructor(...args: unknown[]) { mocks.stripe(...args); }
  customers = { retrieve: mocks.customer };
  billingPortal = { configurations: { list: mocks.configurations }, sessions: { create: mocks.session } };
} }));
import { createSubscriptionPortal, PORTAL_RETURN_URL, PortalOwnershipError } from "./portal";

const account = () => ({ uid: "member", environment: "test", customerId: "cus_test" });
const association = () => ({ uid: "member", environment: "test", customerId: "cus_test" });
const configuration = () => ({ id: "bpc_test", active: true, is_default: true, livemode: false,
  features: { subscription_cancel: { enabled: true, mode: "at_period_end" } } });
const session = () => ({ customer: "cus_test", configuration: "bpc_test", livemode: false,
  return_url: PORTAL_RETURN_URL, url: "https://billing.stripe.com/p/session/test" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_ENVIRONMENT", "test"); vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  mocks.store.mockReturnValue({ read: mocks.read });
  mocks.read.mockResolvedValueOnce(account()).mockResolvedValueOnce(association());
  mocks.customer.mockResolvedValue({ id: "cus_test", livemode: false, metadata: { firebaseUid: "member", environment: "test" } });
  mocks.configurations.mockResolvedValue({ data: [configuration()], has_more: false });
  mocks.session.mockResolvedValue(session());
});
afterEach(() => vi.unstubAllEnvs());

describe("test-only subscription portal", () => {
  it("verifies both ownership records and Stripe metadata before creating a session", async () => {
    expect(await createSubscriptionPortal("member")).toBe(session().url);
    expect(mocks.store).toHaveBeenCalledWith("test");
    expect(mocks.read.mock.calls).toEqual([["checkoutAccounts", "member"], ["stripeCustomers", "cus_test"]]);
    expect(mocks.customer).toHaveBeenCalledWith("cus_test");
    expect(mocks.configurations).toHaveBeenCalledWith({ active: true, is_default: true, limit: 2 });
    expect(mocks.session).toHaveBeenCalledExactlyOnceWith({ customer: "cus_test", configuration: "bpc_test", return_url: PORTAL_RETURN_URL });
    expect(mocks.customer.mock.invocationCallOrder[0]).toBeLessThan(mocks.session.mock.invocationCallOrder[0]);
  });
  it.each([["STRIPE_ENVIRONMENT", "live"], ["STRIPE_ENVIRONMENT", ""], ["STRIPE_SECRET_KEY", "sk_live_fake"],
    ["STRIPE_SECRET_KEY", ""], ["STRIPE_SECRET_KEY", "pk_test_fake"]])("refuses invalid configuration %s=%s before any I/O", async (name, value) => {
    vi.stubEnv(name, value);
    await expect(createSubscriptionPortal("member")).rejects.toThrow();
    expect(mocks.store).not.toHaveBeenCalled(); expect(mocks.stripe).not.toHaveBeenCalled();
  });
  it.each([null, { ...account(), uid: "other" }, { ...account(), environment: "live" }, { ...account(), customerId: null }])("rejects missing or foreign accounts", async (value) => {
    mocks.read.mockReset().mockResolvedValueOnce(value);
    await expect(createSubscriptionPortal("member")).rejects.toBeInstanceOf(PortalOwnershipError);
    expect(mocks.stripe).not.toHaveBeenCalled();
  });
  it.each([null, { ...association(), uid: "other" }, { ...association(), environment: "live" }, { ...association(), customerId: "cus_other" }])("rejects a missing or mismatched reverse mapping", async (value) => {
    mocks.read.mockReset().mockResolvedValueOnce(account()).mockResolvedValueOnce(value);
    await expect(createSubscriptionPortal("member")).rejects.toBeInstanceOf(PortalOwnershipError);
    expect(mocks.stripe).not.toHaveBeenCalled();
  });
  it.each([{ deleted: true }, { livemode: true }, { id: "cus_other" }, { metadata: {} },
    { metadata: { firebaseUid: "other", environment: "test" } }, { metadata: { firebaseUid: "member", environment: "live" } }])("rejects an unsafe Stripe customer %j", async (overrides) => {
    mocks.customer.mockResolvedValue({ id: "cus_test", livemode: false, metadata: { firebaseUid: "member", environment: "test" }, ...overrides });
    await expect(createSubscriptionPortal("member")).rejects.toBeInstanceOf(PortalOwnershipError);
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it.each(["immediately", "disabled", "live", "missing", "multiple", "inactive"])("refuses unsafe portal configuration: %s", async (mode) => {
    const value = configuration();
    if (mode === "immediately") value.features.subscription_cancel.mode = mode;
    if (mode === "disabled") value.features.subscription_cancel.enabled = false;
    if (mode === "live") value.livemode = true;
    if (mode === "inactive") value.active = false;
    mocks.configurations.mockResolvedValue({ data: mode === "missing" ? [] : mode === "multiple" ? [value, value] : [value], has_more: false });
    await expect(createSubscriptionPortal("member")).rejects.toThrow();
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it.each([{ livemode: true }, { customer: "cus_other" }, { configuration: "bpc_other" }, { return_url: "https://evil.invalid" },
    { url: "https://billing.stripe.com.evil.invalid/session" }, { url: "http://billing.stripe.com/session" },
    { url: "https://user@billing.stripe.com/session" }, { url: "javascript:alert(1)" }])("rejects an unsafe session %j", async (overrides) => {
    mocks.session.mockResolvedValue({ ...session(), ...overrides });
    await expect(createSubscriptionPortal("member")).rejects.toThrow();
  });
  it.each(["read", "customer", "configurations", "session"] as const)("propagates %s failures without logging sensitive data", async (operation) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("private-api-key-and-user-data");
    mocks[operation].mockReset().mockRejectedValueOnce(error);
    try {
      await expect(createSubscriptionPortal("member")).rejects.toBe(error);
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});
