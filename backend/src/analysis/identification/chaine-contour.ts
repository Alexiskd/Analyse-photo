/**
 * Chaîne de reconnaissance de la marque (fabricant) et de la référence de la clé par le CONTOUR de l'ébauche, pas par
 * le texte gravé :
 *   1. Google Cloud Vision — images ressemblant à la clé détourée ;
 *   2. Claude — silhouette seule, si Google n'a pas de clé, a atteint sa limite, est en panne ou n'a pas reconnu ;
 *   3. outil de l'app — base de contours de cleservia (références déjà enregistrées), puis, en dernier recours, lecture
 *      locale du marquage gravé.
 * Chaque service externe a sa limite mensuelle ; limite atteinte → la source suivante prend le relais, et l'essai garde
 * le lien direct de la console qui la règle. Une source qui ne donne que la marque laisse les suivantes chercher la
 * référence. Dépendances injectées : la chaîne est testable sans réseau, sans base et sans image.
 */
import type { ClaudeReconnu, MesuresContour } from './claude-vision';
import type { TexteWeb } from './cloud-vision';
import { reconnaitreWeb } from './cloud-vision';
import type { ContourImages } from './contour';
import { MarquageResult, MotLu, identifie, marqueConnue, reconnaitreMarquage, referenceConnue } from './marquage';
import { Essai, ServiceError } from './service-externe';

/** Confiance minimale pour retenir la proposition de Claude (il lui est demandé de ne rien inventer). */
export const SEUIL_CLAUDE = 0.5;

export const NOM_SOURCE: Record<Essai['source'], string> = { google: 'Google Cloud Vision', claude: 'Claude', app: 'outil de l’app' };

interface ServiceCfg<T> {
  /** Clé du service (null : non configuré). */
  cle: string | null;
  /** Photos par mois avant de passer à la source suivante. */
  limite: number;
  /** Lien direct de la console à ouvrir quand la limite du mois est atteinte. */
  lienLimite: string;
  lire: T;
}

export interface ChaineDeps {
  /** Images du contour (clé détourée, silhouette) ; null si la clé n'est pas détourée. Appelée une seule fois. */
  images: () => Promise<ContourImages | null>;
  /** Compte une photo pour le service ce mois-ci si sa limite n'est pas atteinte. */
  reserve: (service: 'google' | 'claude', limite: number) => Promise<{ ok: boolean; photos: number }>;
  google: ServiceCfg<(photo: Buffer, cle: string) => Promise<TexteWeb[]>>;
  claude: ServiceCfg<(silhouette: Buffer, mesures: MesuresContour | null, cle: string) => Promise<ClaudeReconnu>>;
  app: {
    /** Référence de cleservia reconnue par le contour (ressemblance 0 → 100), ou null. */
    contour: () => Promise<{ libelle: string; marque: string | null; score: number } | null>;
    /** Mots lus sur le marquage gravé (dernier recours). */
    texte: () => Promise<MotLu[]>;
  };
}

interface Propose {
  marque: string | null;
  reference: string | null;
  confiance: number;
  lus?: string[];
  /** Raison d'un refus (« pas assez sûr »…). */
  detail?: string;
}

export async function reconnaitreParContour(d: ChaineDeps): Promise<MarquageResult> {
  const essais: Essai[] = [];
  const acquis: { ref: (Propose & { source: Essai['source'] }) | null; marque: { nom: string; source: Essai['source']; confiance: number } | null } = { ref: null, marque: null };
  let images: Promise<ContourImages | null> | null = null;
  const contour = () => (images ??= d.images().catch(() => null));

  const externe = async <T>(source: 'google' | 'claude', cfg: ServiceCfg<T>, run: (i: ContourImages, cle: string) => Promise<Propose>) => {
    const nom = NOM_SOURCE[source];
    if (!cfg.cle) return void essais.push({ source, etat: 'sans-cle', message: `${nom} : aucune clé configurée.` });
    const i = await contour();
    if (!i) return void essais.push({ source, etat: 'erreur', message: `${nom} : clé non détourée, contour indisponible.` });
    // La photo est comptée avant l'appel : limite atteinte → le service n'est pas appelé, rien n'est facturé.
    const q = await d.reserve(source, cfg.limite);
    if (!q.ok) return void essais.push({ source, etat: 'limite', message: `${nom} : limite du mois atteinte (${q.photos} / ${cfg.limite} photos).`, lien: cfg.lienLimite });
    try {
      const r = await run(i, cfg.cle);
      if (!r.marque && !r.reference) return void essais.push({ source, etat: 'rien', message: `${nom} : ébauche non reconnue${r.detail ? ` (${r.detail})` : ''}.` });
      essais.push({ source, etat: 'ok', message: `${nom} : ${[r.marque, r.reference].filter(Boolean).join(' · ')}${r.reference ? '' : ' (marque seule)'}.` });
      if (r.reference) acquis.ref = { ...r, source };
      else if (r.marque && !acquis.marque) acquis.marque = { nom: r.marque, source, confiance: r.confiance };
    } catch (e) {
      const quota = e instanceof ServiceError && e.quota;
      essais.push({ source, etat: quota ? 'limite' : 'erreur', message: `${nom} : ${(e as Error).message}.`, lien: e instanceof ServiceError ? e.lien : undefined });
      console.warn(`[contour] ${nom} non utilisé : ${(e as Error).message}`);
    }
  };

  // 1. Google Cloud Vision : images ressemblant à la clé détourée.
  await externe('google', d.google, async (i, cle) => reconnaitreWeb(await d.google.lire(i.photo, cle)));
  // 2. Claude : silhouette seule (aucun texte visible), proposition gardée seulement si elle est assez sûre.
  if (!acquis.ref)
    await externe('claude', d.claude, async (i, cle) => {
      const c = await d.claude.lire(i.silhouette, i.mesures, cle);
      if (c.confiance < SEUIL_CLAUDE) return { marque: null, reference: null, confiance: c.confiance, detail: `pas assez sûr, confiance ${Math.round(c.confiance * 100)} %` };
      return {
        marque: c.marque ? (marqueConnue(c.marque)?.nom ?? c.marque) : null,
        reference: c.reference ? (referenceConnue(c.reference) ?? c.reference.toUpperCase()) : null,
        confiance: c.confiance,
        lus: c.raison ? [c.raison] : [],
      };
    });

  let res: MarquageResult | null = null;
  let moteur: Essai['source'] = 'app';
  let methode: 'contour' | 'texte' = 'contour';
  // 3. Outil de l'app : base de contours de cleservia, puis lecture du marquage gravé en dernier recours.
  if (!acquis.ref) {
    const c = await d.app.contour().catch(() => null);
    if (c) {
      acquis.ref = { marque: c.marque, reference: c.libelle, confiance: c.score / 100, source: 'app' };
      essais.push({ source: 'app', etat: 'ok', message: `Outil de l’app : ${[c.marque, c.libelle].filter(Boolean).join(' · ')} (contour, ressemblance ${Math.round(c.score)} %).` });
    } else {
      let mots: MotLu[] = [];
      let panne: string | null = null;
      try {
        mots = await d.app.texte();
      } catch (e) {
        panne = (e as Error).message;
      }
      const t = reconnaitreMarquage(mots);
      if (t.reference || (t.marque && !acquis.marque)) {
        methode = 'texte';
        // La marque donnée par le contour (Google, Claude) passe avant celle lue sur le métal.
        res = acquis.marque && t.reference ? identifie(acquis.marque.nom, t.reference.texte, t.confiance, t.message, t.lus) : t;
        essais.push({ source: 'app', etat: 'ok', message: `Outil de l’app : ${[res.marque?.nom, res.reference?.texte].filter(Boolean).join(' · ')} (contour inconnu de cleservia, marquage gravé lu).` });
      } else {
        essais.push({ source: 'app', etat: panne ? 'erreur' : 'rien', message: panne ? `Outil de l’app : lecture impossible (${panne}).` : 'Outil de l’app : contour inconnu de cleservia, marquage illisible.' });
        if (!acquis.marque) res = { ...t, message: 'Ébauche non reconnue : ni par son contour, ni par son marquage.' };
      }
    }
  }
  if (acquis.ref) {
    const r = acquis.ref;
    moteur = r.source;
    const marque = r.marque ?? acquis.marque?.nom ?? null;
    res = identifie(marque, r.reference, r.confiance, `Ébauche reconnue par son contour (${NOM_SOURCE[r.source]}) : ${[marque, r.reference].filter(Boolean).join(' · ')}.`, r.lus ?? []);
  } else if (!res && acquis.marque) {
    moteur = acquis.marque.source;
    res = identifie(acquis.marque.nom, null, acquis.marque.confiance * 0.4, `Marque reconnue par le contour (${NOM_SOURCE[moteur]}) : ${acquis.marque.nom} ; référence non trouvée.`);
  }
  const out: MarquageResult = { ...(res ?? identifie(null, null, 0, 'Ébauche non reconnue.')), moteur, methode, essais };
  // Limite atteinte ou service en panne : dit en clair, avec le lien de la console et la source qui a pris le relais.
  const gene = essais.find((e) => e.etat === 'limite') ?? essais.find((e) => e.etat === 'erreur' && e.source !== 'app');
  if (gene && gene.source !== moteur) {
    out.avertissement = `${gene.message} Relais pris par ${NOM_SOURCE[moteur]}.`;
    out.lien = gene.lien;
  }
  if (essais.some((e) => e.etat === 'limite')) out.limiteAtteinte = true;
  return out;
}
