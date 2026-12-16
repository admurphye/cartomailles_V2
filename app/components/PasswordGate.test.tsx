// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyEmail: vi.fn(),
  listener: undefined as undefined | ((user: { uid: string; getIdToken: () => Promise<string> } | null) => void),
  unsubscribe: vi.fn(), login: vi.fn(), logout: vi.fn(), reset: vi.fn(), signup: vi.fn(), token: vi.fn(), fetch: vi.fn(), navigate: vi.fn(),
}));
vi.mock("../lib/firebase", () => ({ auth: { name: "mock-auth" }, isFirebaseConfigured: true }));
vi.mock("../lib/checkoutNavigation", () => ({ navigateToCheckout: mocks.navigate }));
vi.mock("firebase/auth", () => ({
  sendEmailVerification: mocks.verifyEmail,
  onAuthStateChanged: (_auth: unknown, listener: typeof mocks.listener) => {
    mocks.listener = listener;
    return mocks.unsubscribe;
  },
  signInWithEmailAndPassword: mocks.login,
  createUserWithEmailAndPassword: mocks.signup,
  signOut: mocks.logout,
  sendPasswordResetEmail: mocks.reset,
}));
import PasswordGate from "./PasswordGate";

let container: HTMLDivElement;
let root: Root;
async function session(user: { uid: string } | null) {
  await act(async () => { mocks.listener!(user ? { ...user, getIdToken: mocks.token } : null); });
}
async function input(id: string, value: string) {
  await act(async () => {
    const element = container.querySelector<HTMLInputElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  mocks.login.mockResolvedValue({});
  mocks.logout.mockResolvedValue(undefined);
  mocks.reset.mockResolvedValue(undefined);
  mocks.signup.mockResolvedValue({}); mocks.token.mockResolvedValue("firebase-test-token");
  mocks.fetch.mockImplementation(async () => new Response(JSON.stringify({ authorized: false, status: "subscription_required" }), { status: 403 }));
  vi.stubGlobal("fetch", mocks.fetch);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(<PasswordGate><div data-editor>Editor</div></PasswordGate>); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Firebase login independently of retired routes", () => {
  const subscribe = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "S’abonner")!;
  const manage = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Gérer mon abonnement")!;
  it("keeps the billing portal out of the owner editor", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ authorized: true, owner: true, validUntil: Date.now() + 600000 }));
    await session({ uid: "owner" });
    expect(container.querySelector("[data-editor]")).toBeTruthy();
    expect(manage()).toBeUndefined();
  });
  it("requires an explicit action to send verification and keeps the editor closed", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ authorized: false, status: "verification_required" }, { status: 403 }));
    await session({ uid: "owner" });
    expect(mocks.verifyEmail).not.toHaveBeenCalled();
    const send = [...container.querySelectorAll("button")].find(button => button.textContent?.includes("Envoyer"));
    await act(async () => { send!.click(); });
    expect(mocks.verifyEmail).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("E-mail envoyé");
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(subscribe()).toBeUndefined();
    mocks.fetch.mockResolvedValueOnce(Response.json({ authorized: true, owner: true, validUntil: Date.now() + 600000 }));
    await act(async () => { [...container.querySelectorAll("button")].find(button => button.textContent === "Vérifier à nouveau")!.click(); });
    expect(mocks.token).toHaveBeenLastCalledWith(true);
    expect(container.querySelector("[data-editor]")).toBeTruthy();
  });
  const paidSession = async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 3600000 })));
    await session({ uid: "member" });
  };
  it("offers subscription management only after a server access grant", async () => {
    await session({ uid: "member" });
    expect(manage()).toBeUndefined();
    await paidSession();
    expect(manage()).toBeDefined();
    expect(container.querySelector("[data-editor]")).not.toBeNull();
    await session(null);
    expect(manage()).toBeUndefined();
  });
  it("opens an authenticated portal once without changing access rights", async () => {
    await paidSession();
    let resolve!: (response: Response) => void;
    mocks.fetch.mockReturnValueOnce(new Promise((finish) => { resolve = finish; }));
    await act(async () => { const button = manage(); button.click(); button.click(); });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch).toHaveBeenLastCalledWith("/api/stripe/portal", expect.objectContaining({
      method: "POST", headers: { Authorization: "Bearer firebase-test-token" }, credentials: "omit", cache: "no-store",
    }));
    expect(container.textContent).toContain("Ouverture du portail…");
    await act(async () => { resolve(new Response(JSON.stringify({ url: "https://billing.stripe.com/p/session/test" }))); });
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("https://billing.stripe.com/p/session/test");
    expect(container.querySelector("[data-editor]")).not.toBeNull();
    await act(async () => { window.dispatchEvent(new Event("pageshow")); });
    expect(mocks.fetch).toHaveBeenLastCalledWith("/api/billing/access", expect.anything());
  });
  it.each(["https://billing.stripe.com.evil.invalid/session", "http://billing.stripe.com/session",
    "https://user@billing.stripe.com/session", "javascript:alert(1)", null])("rejects an unsafe portal URL %s", async (url) => {
    await paidSession();
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ url })));
    await act(async () => { manage().click(); });
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(manage().disabled).toBe(false);
    expect(container.querySelector("[data-editor]")).not.toBeNull();
  });
  it.each([401, 403, 503])("shows a recoverable portal error for HTTP %s", async (status) => {
    await paidSession();
    mocks.fetch.mockResolvedValueOnce(new Response("private-service-data", { status }));
    await act(async () => { manage().click(); });
    expect(container.textContent).not.toContain("private-service-data");
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(manage().disabled).toBe(false);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it("ignores stale portal responses after an account change", async () => {
    await paidSession();
    let resolve!: (response: Response) => void;
    mocks.fetch.mockReturnValueOnce(new Promise((finish) => { resolve = finish; }));
    await act(async () => { manage().click(); });
    await session({ uid: "other" });
    await act(async () => { resolve(new Response(JSON.stringify({ url: "https://billing.stripe.com/p/session/test" }))); });
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it("times out a stalled portal token request and permits retry", async () => {
    vi.useFakeTimers();
    await paidSession();
    mocks.token.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => { manage().click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(container.querySelector("[role=alert]")?.textContent).toContain("trop de temps");
    expect(manage().disabled).toBe(false);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it.each([
    [403, { authorized: false, status: "forbidden" }],
    [200, { authorized: false, status: "subscription_required" }],
    [200, { authorized: true, validUntil: Date.now() - 1000 }],
  ])("does not offer checkout or open the editor for an invalid access response (%s, %j)", async (status, body) => {
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
    await session({ uid: "member" });
    expect(container.textContent).toContain("Vérification indisponible");
    expect(subscribe()).toBeUndefined();
    expect(container.querySelector("[data-editor]")).toBeNull();
  });
  it("keeps the offer closed while a manual server recheck is pending", async () => {
    await session({ uid: "member" });
    let resolve!: (response: Response) => void;
    mocks.fetch.mockReturnValueOnce(new Promise((finish) => { resolve = finish; }));
    await act(async () => {
      [...container.querySelectorAll("button")].find((button) => button.textContent === "Vérifier à nouveau")!.click();
    });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(subscribe()).toBeUndefined();
    await act(async () => { resolve(new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 3600000 }))); });
    expect(container.querySelector("[data-editor]")).not.toBeNull();
  });
  it("presents the monthly offer and clearly distinguishes the test price", async () => {
    await session({ uid: "member" });
    expect(container.querySelector("h1")?.textContent).toBe("S’abonner à Cartomailles");
    expect(container.textContent).toContain("5,90 €");
    expect(container.textContent).toContain("/mois");
    const notice = container.querySelector("#checkout-test-notice")!;
    expect(notice.textContent).toContain("1 €/mois");
    expect(notice.textContent).toContain("Aucun paiement réel");
    expect(subscribe().getAttribute("aria-describedby")).toBe(notice.id);
    expect(container.querySelectorAll("li")).toHaveLength(4);
    expect(container.textContent).toContain("PNG, SVG ou PDF");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(container.querySelector("[data-editor]")).toBeNull();
  });
  it("starts authenticated Checkout once and redirects only to Stripe", async () => {
    await session({ uid: "member" });
    let resolve!: (response: Response) => void;
    mocks.fetch.mockReturnValueOnce(new Promise((finish) => { resolve = finish; }));
    await act(async () => { const button = subscribe(); button.click(); button.click(); });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch).toHaveBeenLastCalledWith("/api/stripe/checkout", expect.objectContaining({ method: "POST", headers: { Authorization: "Bearer firebase-test-token" }, credentials: "omit" }));
    expect(container.querySelector("[role=status]")?.textContent).toContain("Stripe test");
    await act(async () => { resolve(new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/test" }))); });
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("https://checkout.stripe.com/c/pay/test");
    expect(container.querySelector("[data-editor]")).toBeNull();
  });
  it.each(["https://checkout.stripe.com.evil.invalid/pay", "http://checkout.stripe.com/pay", "https://evil@checkout.stripe.com/pay", "javascript:alert(1)", "/relative", null])("rejects unsafe Checkout URL %s", async (url) => {
    await session({ uid: "member" });
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ url })));
    await act(async () => { subscribe().click(); });
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(subscribe().disabled).toBe(false);
  });
  it.each([401, 409, 503])("shows a recoverable Checkout error for HTTP %s", async (status) => {
    await session({ uid: "member" });
    mocks.fetch.mockResolvedValueOnce(new Response("private service details", { status }));
    await act(async () => { subscribe().click(); });
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(container.textContent).not.toContain("private service details");
    expect(subscribe().disabled).toBe(false); expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it("ignores Checkout responses after the authenticated user changes", async () => {
    await session({ uid: "member" });
    let resolve!: (response: Response) => void;
    mocks.fetch.mockReturnValueOnce(new Promise((finish) => { resolve = finish; }));
    await act(async () => { subscribe().click(); });
    await session({ uid: "other" });
    await act(async () => { resolve(new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/test" }))); });
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it("bounds a stalled Checkout token request and allows retry", async () => {
    vi.useFakeTimers(); await session({ uid: "member" });
    mocks.token.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => { subscribe().click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(container.querySelector("[role=alert]")?.textContent).toContain("trop de temps");
    expect(subscribe().disabled).toBe(false); expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it("reports network and malformed JSON failures without redirecting", async () => {
    await session({ uid: "member" });
    mocks.fetch.mockRejectedValueOnce(new TypeError("network unavailable"));
    await act(async () => { subscribe().click(); });
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    mocks.fetch.mockResolvedValueOnce(new Response("invalid JSON"));
    await act(async () => { subscribe().click(); });
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it("rechecks server rights on a restored Checkout return, never trusting success", async () => {
    await session({ uid: "member" });
    window.history.replaceState({}, "", "/?checkout=success");
    await act(async () => { window.dispatchEvent(new Event("pageshow")); });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 3600000 })));
    await act(async () => { window.dispatchEvent(new Event("pageshow")); });
    expect(container.querySelector("[data-editor]")).not.toBeNull();
    window.history.replaceState({}, "", "/");
  });
  it("waits for Firebase and hides the editor when signed out", async () => {
    expect(container.querySelector("[data-editor]")).toBeNull();
    await session(null);
    expect(container.querySelector("form")).not.toBeNull();
    expect(container.querySelector("#offer-title")).toBeNull();
    expect(container.querySelector("[data-editor]")).toBeNull();
  });
  it("signs in with Firebase and opens the editor only after the server grants access", async () => {
    mocks.fetch.mockImplementation(async () => new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 3600000 })));
    await session(null);
    await input("email", "member@example.invalid");
    await input("password", "test-password");
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(mocks.login).toHaveBeenCalledWith(expect.anything(), "member@example.invalid", "test-password");
    expect(container.querySelector("[data-editor]")).toBeNull();
    await session({ uid: "test-user" });
    expect(container.querySelector("[data-editor]")).not.toBeNull();
    expect(container.querySelector("#offer-title")).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledWith("/api/billing/access", expect.objectContaining({ cache: "no-store", headers: { Authorization: "Bearer firebase-test-token" } }));
    await act(async () => { container.querySelector<HTMLButtonElement>("button")!.click(); });
    expect(mocks.logout).toHaveBeenCalledOnce();
    await session(null);
    expect(container.querySelector("[data-editor]")).toBeNull();
  });
  it("keeps the editor closed after a rejected login", async () => {
    mocks.login.mockRejectedValue(new Error("rejected"));
    await session(null);
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(container.querySelector("[data-editor]")).toBeNull();
  });
  it("uses Firebase password reset without the retired Supabase page", async () => {
    await session(null);
    await input("email", "member@example.invalid");
    await act(async () => { container.querySelector<HTMLButtonElement>('button[type="button"]')!.click(); });
    expect(mocks.reset).toHaveBeenCalledWith(expect.anything(), "member@example.invalid");
    expect(container.querySelector("[role=status]")).not.toBeNull();
  });
  it("creates an account without granting subscription access", async () => {
    await session(null);
    await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Créer un compte")!.click(); });
    await input("email", "new@example.invalid"); await input("password", "test-password");
    expect(container.querySelector<HTMLInputElement>("#password")!.autocomplete).toBe("new-password");
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(mocks.signup).toHaveBeenCalledWith(expect.anything(), "new@example.invalid", "test-password");
    expect(mocks.login).not.toHaveBeenCalled();
    await session({ uid: "new-user" });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(container.textContent).toContain("Un abonnement est nécessaire");
    expect([...container.querySelectorAll("button")].find((button) => button.textContent?.includes("S’abonner"))!.disabled).toBe(false);
  });
  it("shows a technical failure instead of claiming a subscription is missing", async () => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ authorized: false, status: "unavailable" }), { status: 503 }));
    await session({ uid: "member" });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(container.textContent).toContain("Vérification indisponible");
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(container.querySelector("#offer-title")).toBeNull();
    expect(subscribe()).toBeUndefined();
  });
  it("does not accept stale access responses after logout or a user change", async () => {
    let resolve!: (response: Response) => void;
    mocks.fetch.mockReturnValueOnce(new Promise((finish) => { resolve = finish; }));
    await session({ uid: "previous-user" });
    await session({ uid: "other-user" });
    await act(async () => { resolve(new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 3600000 }))); });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(container.textContent).toContain("Un abonnement est nécessaire");
    await session(null);
    expect(container.querySelector("form")).not.toBeNull();
  });
  it("ignores a Checkout success parameter and fails closed on malformed responses", async () => {
    window.history.replaceState({}, "", "/?checkout=success");
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ authorized: true })));
    await session({ uid: "member" });
    expect(container.querySelector("[data-editor]")).toBeNull();
    window.history.replaceState({}, "", "/");
  });
  it("closes the editor at expiry even while the renewal check is pending", async () => {
    vi.useFakeTimers();
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 1000 })));
    mocks.fetch.mockImplementationOnce(() => new Promise(() => {}));
    await session({ uid: "member" });
    expect(container.querySelector("[data-editor]")).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(container.textContent).toContain("Chargement de Cartomailles");
  });
  it("bounds a stalled token request and permits retry", async () => {
    vi.useFakeTimers();
    mocks.token.mockReturnValueOnce(new Promise(() => {}));
    await session({ uid: "member" });
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    expect(container.querySelector("[data-editor]")).toBeNull();
    await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Vérifier à nouveau")!.click(); });
    expect(container.textContent).toContain("Un abonnement est nécessaire");
  });

  it("explains an expired or revoked session without showing subscription checkout", async () => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ authorized: false, status: "unauthenticated" }), { status: 401 }));
    await session({ uid: "member" });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(container.querySelector("[role=alert]")?.textContent).toContain("session a expiré ou a été révoquée");
    expect(container.textContent).not.toContain("S’abonner");
  });

  it("revokes access on the periodic server check", async () => {
    vi.useFakeTimers();
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 3600000 })));
    await session({ uid: "member" });
    expect(container.querySelector("[data-editor]")).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(container.textContent).toContain("Un abonnement est nécessaire");
  });

  it("recovers from a network failure only after a fresh server grant", async () => {
    mocks.fetch.mockRejectedValueOnce(new TypeError("network unavailable"));
    await session({ uid: "member" });
    expect(container.querySelector("[data-editor]")).toBeNull();
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ authorized: true, validUntil: Date.now() + 3600000 })));
    await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Vérifier à nouveau")!.click(); });
    expect(container.querySelector("[data-editor]")).not.toBeNull();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
});
