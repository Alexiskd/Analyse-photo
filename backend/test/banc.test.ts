/**
 * Banc de photos réelles (test/banc) : chaque photo passe dans la chaîne de repérage (repérage de la clé, silhouette,
 * repère de la clé, vote « dents vers le haut ») et le sens trouvé pour les dents est comparé au sens attendu.
 * Le taux de réussite est affiché ; toute photo du banc mal orientée fait échouer le test (non-régression).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reperageCle } from '../src/analysis/detourage/reperage';
import { keyFrame, segmentWork } from '../src/analysis/mesure/segmentation';
import { profilCle, voteDentsHaut } from '../src/analysis/mesure/geometrie-cle';

const DOSSIER = join(__dirname, 'banc');
const banc = JSON.parse(readFileSync(join(DOSSIER, 'banc.json'), 'utf8')) as { photos: Array<{ fichier: string; dents: 'haut' | 'bas' | 'gauche' | 'droite'; note?: string }> };
const ATTENDU: Record<string, [number, number]> = { haut: [0, -1], bas: [0, 1], gauche: [-1, 0], droite: [1, 0] };

/** Sens des dents trouvé dans l'image (vecteur unitaire), ou null si le vote est indécis. */
async function sensDents(fichier: string): Promise<{ sens: [number, number] | null; score: number; votes: number[] }> {
  const sharp = (await import('sharp')).default;
  const { data, info } = await sharp(join(DOSSIER, fichier)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const r = reperageCle(new Uint8Array(data), info.width, info.height);
  const m = new Uint8Array(r.mask.length);
  for (let i = 0; i < m.length; i++) m[i] = r.mask[i] ? 255 : 0;
  const seg = segmentWork(m, r.width, r.height, r.scale);
  const f = keyFrame(seg);
  assert.ok(f, `${fichier} : aucune clé repérée`);
  const v = voteDentsHaut(profilCle(seg, f!)!);
  assert.ok(v, `${fichier} : vote impossible`);
  return { sens: v!.cote === 0 ? null : [f!.n[0] * v!.cote, f!.n[1] * v!.cote], score: v!.score, votes: v!.votes };
}

test('banc de photos réelles : dents trouvées du bon côté', async (t) => {
  try {
    await import('sharp');
  } catch {
    t.skip('sharp indisponible (lecture des photos du banc)');
    return;
  }
  let ok = 0;
  const erreurs: string[] = [];
  for (const p of banc.photos) {
    const r = await sensDents(p.fichier);
    const a = ATTENDU[p.dents];
    const bon = !!r.sens && r.sens[0] * a[0] + r.sens[1] * a[1] > 0.7;
    if (bon) ok++;
    else erreurs.push(`${p.fichier} (attendu ${p.dents}, score ${r.score}, votes ${r.votes.join(' ')})`);
  }
  t.diagnostic(`banc : ${ok}/${banc.photos.length} photos bien orientées`);
  assert.equal(erreurs.length, 0, `mal orientées : ${erreurs.join(' ; ')}`);
});
