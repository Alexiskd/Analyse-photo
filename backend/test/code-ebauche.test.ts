import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment } from '../src/analysis/mesure/segmentation';
import { CODE_BLOCS, codeEbauche, distanceCode, ressemblanceCode } from '../src/analysis/references/code-ebauche';
import { criteriaDistances, rankReferences, type RefInfo, type RefQuery, type RefSample } from '../src/analysis/references/reference-model';
import { completerParCode, reconnaitreMarquage } from '../src/analysis/identification/marquage';

type Tete = 'ronde' | 'carree' | 'ovale' | 'trefle';
interface Vue {
  /** Rotation de la clé dans la photo (degrés). */
  rot?: number;
  /** Taille de la clé dans la photo. */
  k?: number;
  /** Verso (dents de l'autre côté). */
  miroir?: boolean;
  /** Photo de biais : clé raccourcie le long de la lame (X) ou en travers (Y). */
  biaisX?: number;
  biaisY?: number;
  /** Clé taillée. */
  dents?: boolean;
  /** Bord irrégulier (px). */
  bruit?: number;
  teteL?: number;
}

/** Silhouette d'une clé plate vue de dessus, puis déplacée dans la photo selon la prise de vue. */
function cle(tete: Tete, o: Vue = {}) {
  const W = 900, H = 700;
  const alpha = new Uint8Array(W * H);
  const k = o.k ?? 1, rot = ((o.rot ?? 0) * Math.PI) / 180, c = Math.cos(rot), s = Math.sin(rot);
  const teteL = o.teteL ?? 150, lameH = 26, r = teteL / 2;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dedans = (x: number, y: number) => {
    const hx = x - r;
    const enTete =
      tete === 'ronde' ? hx * hx + y * y <= r * r
      : tete === 'carree' ? Math.abs(hx) <= r && Math.abs(y) <= r * 0.8
      : tete === 'ovale' ? (hx * hx) / (r * r) + (y * y) / (r * 0.6 * r * 0.6) <= 1
      : [[-r * 0.4, 0], [r * 0.35, r * 0.5], [r * 0.35, -r * 0.5]].some(([cx, cy]) => (hx - cx) ** 2 + (y - cy) ** 2 <= (r * 0.6) ** 2);
    let haut = lameH;
    if (o.dents && x > teteL + 40 && x < 440) haut = lameH - 14 * Math.abs(Math.sin((x - teteL) / 17)) * (0.4 + 0.6 * Math.abs(Math.sin(x / 61)));
    const biseau = Math.max(0, x - 440) * 0.45;
    return enTete || (x >= teteL - 10 && x <= 480 && y <= haut - biseau && y >= -lameH + biseau * 0.3);
  };
  for (let Y = 0; Y < H; Y++)
    for (let X = 0; X < W; X++) {
      const dx = (X - W / 2) / k, dy = (Y - H / 2) / k;
      let x = (c * dx + s * dy) / (o.biaisX ?? 1) + 240, y = (-s * dx + c * dy) / (o.biaisY ?? 1);
      if (o.miroir) y = -y;
      if (o.bruit) {
        x += (rnd() - 0.5) * o.bruit;
        y += (rnd() - 0.5) * o.bruit;
      }
      if (dedans(x, y)) alpha[Y * W + X] = 255;
    }
  const code = codeEbauche(segment(alpha, W, H));
  assert.ok(code, 'code calculé');
  return code!;
}

const ronde = cle('ronde');

test('code ébauche : empreinte de 34 valeurs entre 0 et 1, code lisible « EB-xxxxx-xx »', () => {
  assert.equal(ronde.v.length, CODE_BLOCS.reduce((a, b) => a + b, 0));
  assert.ok(ronde.v.every((x) => x >= 0 && x <= 1));
  assert.match(ronde.code, /^EB-[0-9A-F]{5}-[0-9A-F]{2}$/);
  assert.equal(distanceCode(ronde.v, ronde.v), 0);
  assert.ok(Number.isNaN(distanceCode(ronde.v, null)));
  assert.ok(Number.isNaN(distanceCode(ronde.v, [1, 2, 3])));
});

test('code ébauche : la même ébauche garde son empreinte quand le point de vue change', () => {
  const vues: Record<string, Vue> = {
    'tournée de 30°': { rot: 30 },
    'tournée de 117°': { rot: 117 },
    'tournée de 200°, plus petite': { rot: 200, k: 0.6 },
    'verso': { miroir: true },
    'de biais le long de la lame': { biaisX: 0.85 },
    'de biais en travers': { biaisY: 0.85 },
    'de biais et tournée': { biaisX: 0.8, rot: 40 },
    'bord irrégulier': { bruit: 3 },
  };
  for (const [nom, vue] of Object.entries(vues)) {
    const d = distanceCode(cle('ronde', vue).v, ronde.v);
    assert.ok(d <= 0.03, `${nom} : distance ${d}`);
    assert.ok(ressemblanceCode(d) >= 60, `${nom} : ressemblance ${ressemblanceCode(d)} %`);
  }
});

test('code ébauche : une clé taillée a l’empreinte de son ébauche, même tournée, au verso et de biais', () => {
  assert.ok(distanceCode(cle('ronde', { dents: true }).v, ronde.v) <= 0.03);
  assert.ok(distanceCode(cle('ronde', { dents: true, rot: 75, miroir: true }).v, ronde.v) <= 0.03);
  assert.ok(distanceCode(cle('ronde', { dents: true, biaisY: 0.88, bruit: 2, rot: 15, k: 0.8 }).v, ronde.v) <= 0.03);
});

test('code ébauche : des ébauches différentes ont des empreintes éloignées et des codes différents', () => {
  for (const [nom, autre] of [['carrée', cle('carree')], ['ovale', cle('ovale')], ['trèfle', cle('trefle')], ['tête courte', cle('ronde', { teteL: 120 })]] as const) {
    const d = distanceCode(autre.v, ronde.v);
    assert.ok(d >= 0.06, `${nom} : distance ${d}`);
    assert.notEqual(autre.code, ronde.code, nom);
  }
  // Une autre ébauche vue de biais reste plus loin que la même ébauche vue de biais.
  assert.ok(distanceCode(cle('ovale', { biaisX: 0.85, rot: 50 }).v, ronde.v) > 2 * distanceCode(cle('ronde', { biaisX: 0.85, rot: 50 }).v, ronde.v));
});

test('références : le code ébauche est un critère de reconnaissance (absent : ignoré)', () => {
  const vide: RefQuery = { signature: null, ratio: null, profil: null, cleType: null, longueurMm: null, largeurMm: null, creux: null };
  const ech = (reference: string, code: number[] | null): RefSample => ({ reference, signature: null, ratio: null, profil: null, cleType: null, longueurMm: null, largeurMm: null, creux: null, code });
  const q = { ...vide, code: cle('ronde', { rot: 40, biaisY: 0.9, dents: true }).v };
  const meme = criteriaDistances(q, ech('RONDE', ronde.v));
  const autre = criteriaDistances(q, ech('CARREE', cle('carree').v));
  assert.ok(meme[7] !== null && meme[7] < 1, `même ébauche : ${meme[7]}`);
  assert.ok(autre[7] !== null && autre[7] > 2, `autre ébauche : ${autre[7]}`);
  assert.equal(criteriaDistances(q, ech('SANS', null))[7], null);
  const refs: RefInfo[] = ['RONDE', 'CARREE'].map((reference) => ({ reference, libelle: reference, marque: null, longueurMm: null, largeurMm: null, creux: null, echantillons: 1 }));
  const rang = rankReferences(q, [ech('RONDE', ronde.v), ech('CARREE', cle('carree').v)], refs);
  assert.equal(rang[0].reference, 'RONDE');
  assert.ok(rang[0].score >= 65, `score ${rang[0].score}`);
  assert.ok(rang[1].score < 40, `score de l’autre ${rang[1].score}`);
});

test('marquage : sans référence lisible, l’ébauche reconnue par son code complète le résultat ; une référence lue est gardée', () => {
  const rien = { ...reconnaitreMarquage([]), code: 'EB-BF855-5C' };
  const r = completerParCode(rien, { libelle: 'UL050', marque: 'Silca', score: 82 });
  assert.equal(r.reference?.texte, 'UL050');
  assert.equal(r.reference?.source, 'code');
  assert.equal(r.marque?.nom, 'SILCA');
  assert.equal(r.marque?.type, 'ebauche');
  assert.equal(r.parCode?.score, 82);
  assert.match(r.message, /reconnue par sa forme \(code EB-BF855-5C\) — SILCA · UL050, ressemblance 82 %/);
  // Marque lue sur la clé gardée, marque inconnue de la liste acceptée telle quelle.
  const abus = completerParCode({ ...reconnaitreMarquage([{ text: 'ABUS', confidence: 90 }]), code: null }, { libelle: 'Profil 12', marque: 'Maison Dupont', score: 75 });
  assert.equal(abus.marque?.nom, 'ABUS');
  assert.equal(completerParCode(rien, { libelle: 'X1', marque: 'Maison Dupont', score: 75 }).marque?.nom, 'MAISON DUPONT');
  const lu = reconnaitreMarquage([{ text: 'SILCA', confidence: 90 }, { text: 'UL050', confidence: 90 }]);
  assert.equal(completerParCode(lu, { libelle: 'AUTRE', marque: null, score: 99 }), lu);
});
