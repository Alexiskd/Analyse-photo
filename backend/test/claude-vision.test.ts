import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLAUDE_LIENS, CLAUDE_LIMITE_DEFAUT, CLAUDE_MODELE_DEFAUT, ClaudeError, claudeLimite, claudeRequest, erreurClaude, lireClaude, lireReponseClaude } from '../src/analysis/identification/claude-vision';

const reponse = (text: string) => ({ content: [{ type: 'text', text }] });
const mesures = { longueurSurLame: 7.123, teteSurLame: 2.9, lameSurLongueur: 0.62 };

test('Claude : requête avec la silhouette en PNG, les proportions mesurées et la consigne « contour seul »', () => {
  const r = claudeRequest('QUJD', mesures);
  assert.equal(r.model, CLAUDE_MODELE_DEFAUT);
  const [image, texte] = r.messages[0].content as [{ type: string; source: { media_type: string; data: string } }, { type: string; text: string }];
  assert.equal(image.type, 'image');
  assert.equal(image.source.media_type, 'image/png');
  assert.equal(image.source.data, 'QUJD');
  assert.match(texte.text, /7\.12/);
  assert.match(texte.text, /SILCA/);
  assert.match(r.system, /contour/);
  assert.match(r.system, /Aucun texte/);
  assert.ok(!claudeRequest('QUJD', null).messages[0].content[1].text?.includes('Proportions'));
});

test('Claude : réponse JSON lue même entourée de texte ; « null », « inconnue » et réponses illisibles → rien', () => {
  assert.deepEqual(lireReponseClaude(reponse('Voici :\n```json\n{"marque":"Silca","reference":"UL050","confiance":0.8,"raison":"tête ronde, épaulement double"}\n```')), {
    marque: 'Silca',
    reference: 'UL050',
    confiance: 0.8,
    raison: 'tête ronde, épaulement double',
  });
  const vide = lireReponseClaude(reponse('{"marque":null,"reference":"inconnue","confiance":0.1,"raison":""}'));
  assert.equal(vide.marque, null);
  assert.equal(vide.reference, null);
  assert.equal(lireReponseClaude(reponse('{"marque":"JMA","confiance":70}')).confiance, 0.7, 'pourcentage ramené entre 0 et 1');
  assert.deepEqual(lireReponseClaude(reponse('je ne sais pas')), { marque: null, reference: null, confiance: 0, raison: '' });
  assert.equal(lireReponseClaude({}).confiance, 0);
});

test('Claude : refus de l’API traduits (clé, crédit, plafond de dépense, débit, surcharge)', () => {
  const e = (status: number, message = '', error_code?: string) => erreurClaude(status, { type: 'error', error: { type: 'x', message, details: error_code ? { error_code } : undefined } });
  assert.match(e(401).message, /clé Claude invalide/);
  assert.equal(e(401).lien, CLAUDE_LIENS.cle);
  assert.equal(e(401).quota, false);
  assert.equal(e(402).quota, true);
  assert.equal(e(400, 'Your credit balance is too low to access the API.').quota, true);
  assert.equal(e(429, 'rate limited').quota, true);
  assert.equal(e(429, 'You have reached your API usage limits', 'enforced_spend_limit_reached').lien, CLAUDE_LIENS.limites);
  assert.equal(e(400, 'spend limit reached').quota, true);
  assert.equal(e(529).quota, false);
  assert.match(e(529).message, /indisponible/);
  assert.match(e(404).message, /ANTHROPIC_MODEL/);
  assert.match(e(400, 'image too large').message, /400/);
});

test('Claude : appel avec la clé et la version en en-têtes, erreurs lisibles', async () => {
  let headers: Record<string, string> = {};
  let url = '';
  const ok = (async (u: string, init: { headers: Record<string, string> }) => {
    url = u;
    headers = init.headers;
    return new Response(JSON.stringify(reponse('{"marque":"ABUS","reference":null,"confiance":0.6,"raison":"tête carrée"}')), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await lireClaude(Buffer.from('png'), mesures, 'SECRET', ok);
  assert.equal(r.marque, 'ABUS');
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(headers['x-api-key'], 'SECRET');
  assert.equal(headers['anthropic-version'], '2023-06-01');
  const refus = (async () => new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'x' } }), { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(lireClaude(Buffer.from('png'), null, 'k', refus), (err: unknown) => err instanceof ClaudeError && err.quota);
  const panne = (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  await assert.rejects(lireClaude(Buffer.from('png'), null, 'k', panne), /injoignable/);
});

test('Claude : limite mensuelle par défaut, réglable, 0 = jamais', () => {
  assert.equal(claudeLimite(undefined), CLAUDE_LIMITE_DEFAUT);
  assert.equal(claudeLimite('40'), 40);
  assert.equal(claudeLimite('0'), 0);
  assert.equal(claudeLimite('x'), CLAUDE_LIMITE_DEFAUT);
});
