import "server-only";

import Stripe from "stripe";
import { createServerFirestoreStore } from "../firestore/store";

export const PORTAL_RETURN_URL = "https://app.cartomailles.com";

export class PortalOwnershipError extends Error {
  constructor() { super("Subscription management unavailable for this account."); }
}

export function getPortalConfig() {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (process.env.STRIPE_ENVIRONMENT !== "test" || !/^sk_test_[A-Za-z0-9_]+$/.test(secretKey ?? "")) {
    throw new Error("Invalid test portal configuration.");
  }
  return { secretKey: secretKey! };
}

/** UID must come from server-side Firebase token verification. Read-only Firestore. */
export async function createSubscriptionPortal(uid: string): Promise<string> {
  const { secretKey } = getPortalConfig();
  const store = createServerFirestoreStore("test");
  const account = await store.read("checkoutAccounts", uid);
  if (!account || account.uid !== uid || account.environment !== "test" || !account.customerId) {
    throw new PortalOwnershipError();
  }
  const association = await store.read("stripeCustomers", account.customerId);
  if (!association || association.uid !== uid || association.environment !== "test" || association.customerId !== account.customerId) {
    throw new PortalOwnershipError();
  }
  const stripe = new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 10_000 });
  const customer = await stripe.customers.retrieve(account.customerId);
  if (customer.deleted || customer.id !== account.customerId || customer.livemode !== false ||
      customer.metadata.firebaseUid !== uid || customer.metadata.environment !== "test") {
    throw new PortalOwnershipError();
  }
  // Use the existing default test configuration, never create or update it.
  const configurations = await stripe.billingPortal.configurations.list({ active: true, is_default: true, limit: 2 });
  const configuration = configurations.data[0];
  if (configurations.has_more || configurations.data.length !== 1 || !configuration.active ||
      !configuration.is_default || configuration.livemode !== false ||
      !configuration.features.subscription_cancel.enabled || configuration.features.subscription_cancel.mode !== "at_period_end") {
    throw new Error("Portal must cancel at the end of the paid period.");
  }
  const session = await stripe.billingPortal.sessions.create({
    customer: customer.id, configuration: configuration.id, return_url: PORTAL_RETURN_URL,
  });
  if (session.customer !== customer.id || session.livemode !== false || session.return_url !== PORTAL_RETURN_URL ||
      (typeof session.configuration === "string" ? session.configuration : session.configuration.id) !== configuration.id) {
    throw new Error("Invalid portal session.");
  }
  const url = new URL(session.url);
  if (url.origin !== "https://billing.stripe.com" || url.username || url.password) {
    throw new Error("Invalid portal URL.");
  }
  return url.href;
}
