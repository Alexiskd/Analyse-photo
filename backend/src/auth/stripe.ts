/**
 * Abonnement Stripe (89,99 € par mois), par l'API REST de Stripe (clé STRIPE_API_KEY, variable d'environnement Render) :
 * session de paiement Checkout en mode abonnement, relecture de la session au retour, état de l'abonnement.
 */
const API = 'https://api.stripe.com/v1';
export const PRIX_CENTIMES = 8999;

export const stripeDisponible = () => !!process.env.STRIPE_API_KEY;

async function appel<T>(chemin: string, corps?: Record<string, string>): Promise<T> {
  const cle = process.env.STRIPE_API_KEY;
  if (!cle) throw new Error('Paiement indisponible : STRIPE_API_KEY absente.');
  const res = await fetch(`${API}${chemin}`, {
    method: corps ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${cle}`, ...(corps ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: corps ? new URLSearchParams(corps).toString() : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe : ${json.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

/** Session de paiement de l'abonnement mensuel ; renvoie l'adresse de la page de paiement Stripe. */
export async function creerPaiement(utilisateurId: string, nom: string, base: string): Promise<string> {
  const s = await appel<{ url: string }>('/checkout/sessions', {
    mode: 'subscription',
    success_url: `${base}/api/auth/abonnement/retour?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/?abonnement=annule`,
    client_reference_id: utilisateurId,
    'metadata[utilisateur]': utilisateurId,
    'subscription_data[metadata][utilisateur]': utilisateurId,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'eur',
    'line_items[0][price_data][unit_amount]': String(PRIX_CENTIMES),
    'line_items[0][price_data][recurring][interval]': 'month',
    'line_items[0][price_data][product_data][name]': `Abonnement Analyse Photo clé plate (${nom})`,
  });
  return s.url;
}

/** Session de paiement relue au retour : payée et terminée, pour quel utilisateur, avec quel abonnement. */
export async function lirePaiement(sessionId: string): Promise<{ utilisateur: string | null; paye: boolean; abonnement: string | null; client: string | null }> {
  const s = await appel<{ status?: string; payment_status?: string; client_reference_id?: string | null; subscription?: string | null; customer?: string | null }>(
    `/checkout/sessions/${encodeURIComponent(sessionId)}`,
  );
  return {
    utilisateur: s.client_reference_id ?? null,
    paye: s.status === 'complete' && (s.payment_status === 'paid' || s.payment_status === 'no_payment_required'),
    abonnement: s.subscription ?? null,
    client: s.customer ?? null,
  };
}

/** Abonnement encore valable (actif, en essai, ou paiement en retard toléré par Stripe). */
export async function abonnementActif(abonnementId: string): Promise<boolean> {
  const a = await appel<{ status?: string }>(`/subscriptions/${encodeURIComponent(abonnementId)}`);
  return a.status === 'active' || a.status === 'trialing' || a.status === 'past_due';
}
