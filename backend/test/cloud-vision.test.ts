import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITE_DEFAUT, VISION_LIENS, VisionError, erreurVision, lireReponseVision, lireVision, reconnaitreWeb, visionLimite, visionRequest } from '../src/analysis/identification/cloud-vision';
import { moisUsage } from '../src/analysis/identification/service-externe';

const web = (labels: string[], entites: Array<[string, number]>, pages: string[] = []) => ({
  responses: [
    {
      webDetection: {
        bestGuessLabels: labels.map((label) => ({ label })),
        webEntities: entites.map(([description, score]) => ({ description, score })),
        pagesWithMatchingImages: pages.map((pageTitle) => ({ pageTitle, url: 'https://exemple.test' })),
      },
    },
  ],
});

test('Cloud Vision : requête « images ressemblantes » seulement, aucune lecture de texte demandée', () => {
  const r = visionRequest('QUJD').requests[0];
  assert.equal(r.image.content, 'QUJD');
  assert.deepEqual(r.features.map((f) => f.type), ['WEB_DETECTION']);
});

test('Cloud Vision : supposition, sujets et titres de pages lus avec leur poids ; balises retirées', () => {
  const t = lireReponseVision(web(['silca ul050 key blank'], [['Key', 0.9], ['Silca', 1.4], ['', 0.5]], ['<b>Ébauche</b> Silca UL050 &amp; UL051']));
  assert.deepEqual(t.map((x) => x.origine), ['libelle', 'entite', 'entite', 'page']);
  assert.equal(t[0].poids, 1);
  assert.equal(t[2].poids, 1, 'score de Google borné à 1');
  assert.ok(!t[3].text.includes('<') && !t[3].text.includes('&amp;'));
  assert.deepEqual(lireReponseVision({}), []);
  assert.throws(() => lireReponseVision({ responses: [{ error: { message: 'Bad image data.' } }] }), /Bad image data/);
});

test('contour (Google) : marque et référence connue tirées des textes des images ressemblantes', () => {
  const r = reconnaitreWeb(lireReponseVision(web(['silca ul050'], [['Key blank', 0.8], ['Silca', 0.7]], ['Clé brute SILCA UL050 pour Universal', 'UL050 - Silca key blank'])));
  assert.equal(r.marque, 'SILCA');
  assert.equal(r.reference, 'UL050');
  assert.ok(r.confiance >= 0.8, `confiance ${r.confiance}`);
  assert.ok(r.lus.length >= 1);
});

test('contour (Google) : référence en deux mots recollée, marque en plusieurs mots reconnue', () => {
  assert.equal(reconnaitreWeb([{ text: 'Silca UL 050 blank', poids: 1, origine: 'libelle' }]).reference, 'UL050');
  assert.equal(reconnaitreWeb([{ text: 'Mul T Lock key', poids: 1, origine: 'libelle' }]).marque, 'MULTLOCK');
});

test('contour (Google) : un titre de page seul ne suffit ni pour la marque ni pour un motif inconnu', () => {
  const seul = reconnaitreWeb([{ text: 'Lot 10PCS clé ZZ9999 Abus pas cher', poids: 0.35, origine: 'page' }]);
  assert.equal(seul.marque, null);
  assert.equal(seul.reference, null);
  assert.equal(seul.confiance, 0);
  // Deux textes qui donnent le même motif inconnu : gardé.
  const deux = reconnaitreWeb([
    { text: 'Abus ZZ9999 key', poids: 0.35, origine: 'page' },
    { text: 'ABUS ZZ9999', poids: 0.6, origine: 'entite' },
  ]);
  assert.equal(deux.marque, 'ABUS');
  assert.equal(deux.reference, 'ZZ9999');
  // Rien de reconnaissable : rien n'est inventé.
  assert.deepEqual(reconnaitreWeb([{ text: 'Key', poids: 1, origine: 'entite' }, { text: 'Metal 2024', poids: 0.5, origine: 'entite' }]), { marque: null, reference: null, confiance: 0, lus: [] });
});

test('Cloud Vision : refus de Google traduits, avec le lien de la console qui les règle', () => {
  const e = (status: number, message: string, st?: string) => erreurVision(status, { error: { message, status: st } });
  const quota = e(429, 'Quota exceeded for quota metric');
  assert.match(quota.message, /quota/);
  assert.equal(quota.quota, true);
  assert.equal(quota.lien, VISION_LIENS.quotas);
  assert.equal(e(403, 'x', 'RESOURCE_EXHAUSTED').quota, true);
  const cle = e(400, 'API key not valid. Please pass a valid API key.');
  assert.match(cle.message, /clé Google invalide/);
  assert.equal(cle.lien, VISION_LIENS.cle);
  assert.equal(cle.quota, false);
  assert.equal(e(403, 'Cloud Vision API has not been used in project 123 before or it is disabled.').lien, VISION_LIENS.api);
  assert.equal(e(403, 'This API method requires billing to be enabled.').lien, VISION_LIENS.facturation);
  assert.match(e(500, '').message, /500/);
});

test('Cloud Vision : appel avec la clé en en-tête (jamais dans l’adresse), erreurs lisibles', async () => {
  let url = '';
  let headers: Record<string, string> = {};
  const ok = (async (u: string, init: { headers: Record<string, string> }) => {
    url = u;
    headers = init.headers;
    return new Response(JSON.stringify(web(['abus key'], [])), { status: 200 });
  }) as unknown as typeof fetch;
  const v = await lireVision(Buffer.from('img'), 'SECRET', ok);
  assert.equal(v[0].text, 'abus key');
  assert.ok(!url.includes('SECRET'), 'clé absente de l’adresse');
  assert.equal(headers['x-goog-api-key'], 'SECRET');
  const refus = (async () => new Response(JSON.stringify({ error: { message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } }), { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(lireVision(Buffer.from('img'), 'k', refus), (err: unknown) => err instanceof VisionError && err.quota);
  const panne = (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  await assert.rejects(lireVision(Buffer.from('img'), 'k', panne), /injoignable/);
});

test('Cloud Vision : limite mensuelle (défaut 950, réglable, 0 = jamais) et mois de comptage', () => {
  assert.equal(visionLimite(undefined), LIMITE_DEFAUT);
  assert.equal(visionLimite(''), LIMITE_DEFAUT);
  assert.equal(visionLimite('abc'), LIMITE_DEFAUT);
  assert.equal(visionLimite('-5'), LIMITE_DEFAUT);
  assert.equal(visionLimite('200'), 200);
  assert.equal(visionLimite('0'), 0);
  assert.equal(moisUsage(new Date('2026-11-27T13:00:00Z')), '2026-11');
  assert.equal(moisUsage(new Date('2026-12-01T00:00:01Z')), '2026-12');
});
