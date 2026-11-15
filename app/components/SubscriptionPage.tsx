"use client";

import { Check } from "lucide-react";

type SubscriptionPageProps = {
  preparing: boolean;
  submitting: boolean;
  error: string;
  onSubscribe: () => void;
  onRefresh: () => void;
  onLogout: () => void;
};

const features = [
  { title: "Créez vos diagrammes de crochet", description: "Composez vos ouvrages en rond et visualisez vos mailles dans l’éditeur." },
  { title: "Personnalisez vos créations", description: "Ajustez vos mailles et ajoutez des annotations à vos diagrammes." },
  { title: "Retrouvez vos projets", description: "Enregistrez vos projets au format Cartomailles et ouvrez-les pour continuer votre travail." },
  { title: "Exportez et partagez", description: "Exportez vos diagrammes en PNG, SVG ou PDF." },
];

export default function SubscriptionPage({ preparing, submitting, error, onSubscribe, onRefresh, onLogout }: SubscriptionPageProps) {
  const busy = preparing || submitting;
  return (
    <main className="min-h-screen bg-[#FFF9F5] px-4 py-6 text-[#5B2E4D] sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-5xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-pink-100 pb-6">
          <span className="flex items-center gap-2 text-xl font-bold"><span aria-hidden="true">🧶</span>Cartomailles</span>
          <button type="button" disabled={busy} onClick={onLogout} className="min-h-11 rounded-xl px-3 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-[#5B2E4D] disabled:opacity-60">Déconnexion</button>
        </header>
        <div className="grid items-start gap-8 py-10 sm:py-14 lg:grid-cols-[1.2fr_1fr] lg:gap-12">
          <section aria-labelledby="subscription-title">
            <p className="text-sm font-semibold uppercase tracking-widest text-[#9B496E]">Vos idées, maille après maille</p>
            <h1 id="subscription-title" className="mt-4 text-3xl font-bold leading-tight sm:text-4xl">S’abonner à Cartomailles</h1>
            <p className="mt-5 max-w-lg leading-relaxed text-[#725969]">Un espace pour dessiner, préparer et partager vos créations au crochet. Retrouvez les outils de Cartomailles dans un abonnement mensuel.</p>
            <ul className="mt-8 space-y-6">
              {features.map((feature) => <li key={feature.title} className="flex gap-3">
                <Check aria-hidden="true" size={20} className="mt-1 shrink-0 text-[#9B496E]" />
                <div><h2 className="font-semibold">{feature.title}</h2><p className="mt-1 text-sm leading-relaxed text-[#725969]">{feature.description}</p></div>
              </li>)}
            </ul>
          </section>
          <section aria-labelledby="offer-title" className="min-w-0 rounded-3xl border border-pink-100 bg-white p-6 shadow-xl shadow-pink-100/40 sm:p-8">
            <h2 id="offer-title" className="text-xl font-semibold">Votre abonnement Cartomailles</h2>
            <p className="mt-6"><span className="text-5xl font-bold tracking-tight">5,90 €</span><span className="ml-2 text-[#725969]">/mois</span></p>
            <p className="mt-2 text-sm text-[#725969]">Tarif commercial mensuel</p>
            <div id="checkout-test-notice" className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-950">
              <p className="font-semibold">Essais en mode test uniquement</p>
              <p className="mt-1">Le Checkout d’essai reste à 1 €/mois en mode Stripe test, au lieu du tarif commercial de 5,90 €/mois. Aucun paiement réel : utilisez uniquement une carte de test Stripe.</p>
            </div>
            <p className="mt-6 text-sm leading-relaxed text-[#725969]">Un abonnement est nécessaire pour accéder au logiciel. Votre compte est connecté ; l’accès s’ouvrira après confirmation de vos droits par le serveur.</p>
            <button type="button" disabled={busy} onClick={onSubscribe} aria-describedby="checkout-test-notice" aria-busy={preparing} className="mt-6 min-h-12 w-full rounded-xl bg-[#9B496E] px-4 py-3 font-semibold text-white transition hover:bg-[#813957] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5B2E4D] disabled:cursor-wait disabled:opacity-60">{preparing ? "Préparation du paiement…" : "S’abonner"}</button>
            {preparing && <p role="status" className="mt-3 text-sm">Préparation de votre session Stripe test…</p>}
            {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <button type="button" disabled={busy} onClick={onRefresh} className="mt-4 min-h-11 w-full rounded-xl px-3 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-[#5B2E4D] disabled:opacity-60">Vérifier à nouveau</button>
            <p className="mt-2 text-center text-xs leading-relaxed text-[#725969]">Abonnement déjà souscrit ? Vérifiez à nouveau vos droits.</p>
          </section>
        </div>
      </div>
    </main>
  );
}
