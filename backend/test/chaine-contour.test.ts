import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChaineDeps, reconnaitreParContour } from '../src/analysis/identification/chaine-contour';
import { VisionError } from '../src/analysis/identification/cloud-vision';
import { ClaudeError } from '../src/analysis/identification/claude-vision';
import { identifie } from '../src/analysis/identification/marquage';

/** Chaîne factice : compteurs en mémoire, services simulés, journal des appels. */
function chaine(over: { google?: Partial<ChaineDeps['google']>; claude?: Partial<ChaineDeps['claude']>; app?: Partial<ChaineDeps['app']>; images?: ChaineDeps['images']; usage?: Record<string, number> } = {}) {
  const usage: Record<string, number> = { google: 0, claude: 0, ...over.usage };
  const appels: string[] = [];
  const deps: ChaineDeps = {
    images: over.images ?? (async () => ({ photo: Buffer.from('jpeg'), silhouette: Buffer.from('png'), mesures: null })),
    reserve: async (service, limite) => {
      if (usage[service] >= limite) return { ok: false, photos: usage[service] };
      usage[service]++;
      return { ok: true, photos: usage[service] };
    },
    google: {
      cle: 'G',
      limite: 950,
      lienLimite: 'https://console.cloud.google.com/quotas',
      lire: async () => {
        appels.push('google');
        return [{ text: 'Silca UL050 key blank', poids: 1, origine: 'libelle' as const }];
      },
      ...over.google,
    },
    claude: {
      cle: 'C',
      limite: 500,
      lienLimite: 'https://platform.claude.com/',
      lire: async () => {
        appels.push('claude');
        return { marque: 'JMA', reference: 'U-5D', confiance: 0.8, raison: 'tête ovale' };
      },
      ...over.claude,
    },
    app: {
      contour: async () => {
        appels.push('app-contour');
        return null;
      },
      texte: async () => {
        appels.push('app-texte');
        return [];
      },
      ...over.app,
    },
  };
  return { deps, appels, usage };
}

test('chaîne : Google reconnaît → ni Claude ni l’outil de l’app ne sont appelés, la photo est comptée', async () => {
  const c = chaine();
  const r = await reconnaitreParContour(c.deps);
  assert.equal(r.moteur, 'google');
  assert.equal(r.methode, 'contour');
  assert.equal(r.marque?.nom, 'SILCA');
  assert.equal(r.reference?.texte, 'UL050');
  assert.deepEqual(c.appels, ['google']);
  assert.equal(c.usage.google, 1);
  assert.equal(c.usage.claude, 0);
  assert.equal(r.avertissement, undefined);
  assert.deepEqual(r.essais?.map((e) => `${e.source}:${e.etat}`), ['google:ok']);
});

test('chaîne : limite Google atteinte → Claude, sans appeler Google, avec le lien de la console Google', async () => {
  const c = chaine({ usage: { google: 950 } });
  const r = await reconnaitreParContour(c.deps);
  assert.equal(r.moteur, 'claude');
  assert.equal(r.reference?.texte, 'U-5D');
  assert.deepEqual(c.appels, ['claude']);
  assert.equal(c.usage.google, 950, 'rien de compté chez Google');
  assert.equal(r.limiteAtteinte, true);
  assert.match(r.avertissement ?? '', /Google Cloud Vision : limite du mois atteinte \(950 \/ 950 photos\)\. Relais pris par Claude/);
  assert.equal(r.lien, 'https://console.cloud.google.com/quotas');
  assert.deepEqual(r.essais?.map((e) => `${e.source}:${e.etat}`), ['google:limite', 'claude:ok']);
});

test('chaîne : limites Google et Claude atteintes → outil de l’app (contour de cleservia)', async () => {
  const c = chaine({ usage: { google: 950, claude: 500 }, app: { contour: async () => ({ libelle: 'Vachette 5G', marque: 'Vachette', score: 84 }) } });
  const r = await reconnaitreParContour(c.deps);
  assert.equal(r.moteur, 'app');
  assert.equal(r.methode, 'contour');
  assert.equal(r.marque?.nom, 'VACHETTE');
  assert.equal(r.reference?.texte, 'Vachette 5G');
  assert.equal(r.confiance, 0.84);
  assert.deepEqual(c.appels, []);
  assert.equal(r.limiteAtteinte, true);
  assert.match(r.avertissement ?? '', /Relais pris par outil de l’app/);
  assert.deepEqual(r.essais?.map((e) => `${e.source}:${e.etat}`), ['google:limite', 'claude:limite', 'app:ok']);
});

test('chaîne : sans aucune clé → outil de l’app seul, sans avertissement ; contour inconnu → marquage gravé lu', async () => {
  const c = chaine({ google: { cle: null }, claude: { cle: null }, app: { texte: async () => [{ text: 'SILCA', confidence: 90 }, { text: 'UL050', confidence: 88 }] } });
  const r = await reconnaitreParContour(c.deps);
  assert.equal(r.moteur, 'app');
  assert.equal(r.methode, 'texte');
  assert.equal(r.reference?.texte, 'UL050');
  assert.equal(r.avertissement, undefined);
  assert.equal(r.limiteAtteinte, undefined);
  assert.deepEqual(r.essais?.map((e) => `${e.source}:${e.etat}`), ['google:sans-cle', 'claude:sans-cle', 'app:ok']);
});

test('chaîne : quota refusé par Google en cours d’appel → compté comme limite, Claude prend le relais', async () => {
  const c = chaine({
    google: {
      lire: async () => {
        throw new VisionError('quota Google dépassé', 'https://console.cloud.google.com/q', true);
      },
    },
  });
  const r = await reconnaitreParContour(c.deps);
  assert.equal(r.moteur, 'claude');
  assert.equal(r.limiteAtteinte, true);
  assert.equal(r.lien, 'https://console.cloud.google.com/q');
});

test('chaîne : Google ne reconnaît rien, Claude pas assez sûr ou en panne → outil de l’app ; rien nulle part → message clair', async () => {
  const c = chaine({
    google: { lire: async () => [{ text: 'Key', poids: 1, origine: 'entite' as const }] },
    claude: { lire: async () => ({ marque: 'Silca', reference: 'UL050', confiance: 0.3, raison: '' }) },
  });
  const r = await reconnaitreParContour(c.deps);
  assert.equal(r.moteur, 'app');
  assert.equal(r.marque, null);
  assert.equal(r.reference, null);
  assert.match(r.message, /non reconnue/);
  assert.deepEqual(r.essais?.map((e) => `${e.source}:${e.etat}`), ['google:rien', 'claude:rien', 'app:rien']);
  assert.match(r.essais?.[1].message ?? '', /pas assez sûr, confiance 30 %/);
  assert.equal(c.usage.google, 1);
  assert.equal(c.usage.claude, 1);
  const panne = chaine({
    google: { cle: null },
    claude: {
      lire: async () => {
        throw new ClaudeError('clé Claude invalide ou expirée', 'https://platform.claude.com/docs/en/get-api-key');
      },
    },
    app: { contour: async () => ({ libelle: 'TE5', marque: null, score: 75 }) },
  });
  const p = await reconnaitreParContour(panne.deps);
  assert.equal(p.moteur, 'app');
  assert.equal(p.limiteAtteinte, undefined);
  assert.match(p.avertissement ?? '', /clé Claude invalide/);
  assert.equal(p.lien, 'https://platform.claude.com/docs/en/get-api-key');
});

test('chaîne : marque seule chez Google → Claude cherche la référence, la marque du contour est gardée', async () => {
  const c = chaine({
    google: { lire: async () => [{ text: 'Abus', poids: 0.9, origine: 'entite' as const }] },
    claude: { lire: async () => ({ marque: null, reference: 'ab12', confiance: 0.7, raison: '' }) },
  });
  const r = await reconnaitreParContour(c.deps);
  assert.equal(r.moteur, 'claude');
  assert.equal(r.marque?.nom, 'ABUS');
  assert.equal(r.reference?.texte, 'AB12');
  // Marque seule partout : gardée, référence annoncée manquante.
  const seule = chaine({ google: { lire: async () => [{ text: 'Abus', poids: 0.9, origine: 'entite' as const }] }, claude: { cle: null } });
  const s = await reconnaitreParContour(seule.deps);
  assert.equal(s.moteur, 'google');
  assert.equal(s.marque?.nom, 'ABUS');
  assert.equal(s.reference, null);
  assert.match(s.message, /référence non trouvée/);
});

test('chaîne : clé non détourée → aucun service externe appelé ni compté', async () => {
  const c = chaine({ images: async () => null });
  const r = await reconnaitreParContour(c.deps);
  assert.deepEqual(c.appels, ['app-contour', 'app-texte']);
  assert.equal(c.usage.google + c.usage.claude, 0);
  assert.equal(r.moteur, 'app');
});

test('identifie : marque et référence connues complétées (fabricant, équivalences) ; inconnues gardées telles quelles', () => {
  const r = identifie('silca', 'UL050', 0.9, 'm');
  assert.equal(r.marque?.nom, 'SILCA');
  assert.equal(r.reference?.texte, 'UL050');
  assert.equal(r.confiance, 0.9);
  const libre = identifie('Maison Dupont', 'Profil 12 bis', 0.6, 'm');
  assert.equal(libre.marque?.nom, 'MAISON DUPONT');
  assert.equal(libre.reference?.texte, 'Profil 12 bis');
  assert.equal(libre.reference?.source, 'motif');
  const vide = identifie(null, null, 0, 'rien');
  assert.equal(vide.marque, null);
  assert.equal(vide.reference, null);
});
