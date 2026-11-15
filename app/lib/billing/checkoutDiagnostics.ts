import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

type Stage = "configuration" | "request" | "firebase_auth" | "stripe_client" |
  "stripe_price_read" | "stripe_price_validate" | "stripe_customer_create" |
  "stripe_customer_read" | "stripe_session_create" | "stripe_session_read" |
  "checkout_validate" | "firestore_initialize" | "firestore_reserve_read" |
  "firestore_reserve_write" | "firestore_customer_read" | "firestore_customer_write" |
  "firestore_session_read" | "firestore_session_write" | "firestore_expire_read" | "firestore_expire_write";
const context = new AsyncLocalStorage<{ correlationId: string; stage: Stage }>();

export function withCheckoutDiagnostics<T>(operation: () => T): T {
  return context.run({ correlationId: randomUUID(), stage: "configuration" }, operation);
}

export function checkoutStage(stage: Stage) {
  const current = context.getStore();
  if (current) current.stage = stage;
}

// Exact allowlists only: never copy an arbitrary SDK code, message or stack.
const stripeCodes = new Set(["api_key_expired", "resource_missing", "parameter_invalid_empty",
  "parameter_invalid_integer", "parameter_unknown", "idempotency_key_in_use", "rate_limit"]);
const stripeTypes = new Set(["StripeAuthenticationError", "StripePermissionError", "StripeConnectionError",
  "StripeAPIError", "StripeRateLimitError", "StripeInvalidRequestError", "StripeIdempotencyError"]);
const authCodes = new Set(["auth/argument-error", "auth/id-token-expired", "auth/id-token-revoked",
  "auth/user-disabled", "auth/user-not-found", "auth/invalid-id-token", "auth/insufficient-permission",
  "auth/internal-error", "auth/invalid-credential"]);
const firestoreCodes: Record<number, string> = {
  1: "CANCELLED", 2: "UNKNOWN", 3: "INVALID_ARGUMENT", 4: "DEADLINE_EXCEEDED",
  5: "NOT_FOUND", 6: "ALREADY_EXISTS", 7: "PERMISSION_DENIED", 8: "RESOURCE_EXHAUSTED",
  9: "FAILED_PRECONDITION", 10: "ABORTED", 11: "OUT_OF_RANGE", 12: "UNIMPLEMENTED",
  13: "INTERNAL", 14: "UNAVAILABLE", 15: "DATA_LOSS", 16: "UNAUTHENTICATED",
};

function writeCheckoutFailure(error: unknown) {
  const current = context.getStore();
  if (!current) return;
  const { stage, correlationId } = current;
  let category = "technical";
  let code = "UNEXPECTED_ERROR";
  // Ignore accessor properties: diagnostics must not execute error-controlled code.
  const field = (key: string) => error && typeof error === "object"
    ? Object.getOwnPropertyDescriptor(error, key)?.value : undefined;
  const rawCode = field("code");
  const rawType = field("type");
  if (stage === "configuration") { category = "configuration"; code = "CONFIG_INVALID"; }
  else if (stage === "stripe_price_validate") { category = "stripe_price"; code = "PRICE_INVALID"; }
  else if (stage === "firebase_auth") {
    category = "firebase_auth";
    code = typeof rawCode === "string" && authCodes.has(rawCode) ? rawCode : "AUTH_VERIFICATION_FAILED";
  } else if (stage.startsWith("firestore_")) {
    category = stage.endsWith("_read") ? "firestore_read" : stage.endsWith("_write") ? "firestore_write" : "firestore";
    code = typeof rawCode === "number" && Object.hasOwn(firestoreCodes, rawCode)
      ? firestoreCodes[rawCode] : "FIRESTORE_OPERATION_FAILED";
  } else if (stage.startsWith("stripe_")) {
    category = "stripe";
    code = typeof rawCode === "string" && stripeCodes.has(rawCode) ? rawCode
      : typeof rawType === "string" && stripeTypes.has(rawType) ? rawType : "STRIPE_OPERATION_FAILED";
  }
  console.error(JSON.stringify({ event: "checkout_failure", correlationId, stage, category, code }));
}

export function logCheckoutFailure(error: unknown) {
  try { writeCheckoutFailure(error); }
  catch { /* Error inspection or a log sink failure must not change the HTTP response. */ }
}
