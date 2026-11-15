"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { navigateToCheckout } from "../lib/checkoutNavigation";

export default function ManageSubscriptionButton({ getUser }: { getUser: () => User | null }) {
  const request = useRef<AbortController | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const reset = () => { request.current?.abort(); request.current = null; setPreparing(false); };
    window.addEventListener("pageshow", reset);
    return () => { request.current?.abort(); request.current = null; window.removeEventListener("pageshow", reset); };
  }, []);

  const openPortal = async () => {
    const user = getUser();
    if (!user || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPreparing(true); setError("");
    const current = () => request.current === controller && getUser() === user;
    const timeout = setTimeout(() => {
      controller.abort();
      if (current()) {
        request.current = null; setPreparing(false);
        setError("L’ouverture du portail prend trop de temps. Veuillez réessayer.");
      }
    }, 30_000);
    let redirected = false;
    try {
      const token = await user.getIdToken();
      if (!current() || controller.signal.aborted) return;
      const response = await fetch("/api/stripe/portal", {
        method: "POST", headers: { Authorization: `Bearer ${token}` },
        cache: "no-store", credentials: "omit", signal: controller.signal,
      });
      if (!current() || controller.signal.aborted) return;
      if (!response.ok) throw new Error("Portal unavailable");
      const result = await response.json();
      if (!current() || controller.signal.aborted) return;
      if (typeof result.url !== "string") throw new Error("Invalid portal URL");
      const url = new URL(result.url);
      if (url.origin !== "https://billing.stripe.com" || url.username || url.password) throw new Error("Invalid portal URL");
      navigateToCheckout(url.href);
      redirected = true;
    } catch {
      if (current() && !controller.signal.aborted) setError("Impossible d’ouvrir la gestion de votre abonnement. Veuillez réessayer.");
    } finally {
      clearTimeout(timeout);
      if (current() && !redirected) { request.current = null; setPreparing(false); }
    }
  };

  return <div className="max-w-full">
    <button type="button" onClick={openPortal} disabled={preparing} aria-busy={preparing}
      className="min-h-11 rounded-xl border border-white/15 bg-[#302A34] px-4 py-2 text-sm text-white shadow-lg transition hover:bg-[#423A47] disabled:opacity-60">
      {preparing ? "Ouverture du portail…" : "Gérer mon abonnement"}
    </button>
    {error && <p role="alert" className="absolute right-0 bottom-full mb-2 max-w-sm rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
  </div>;
}
