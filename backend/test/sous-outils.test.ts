import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFONDEUR_OUTILS, SOUS_OUTILS, creuxMesures, grayStats, imageStats, photoMesures, type ProfondeurContexte } from '../src/analysis/mesure/sous-outils';

test('130 sous-outils : 10 par outil, mesures de taille 10', () => {
  assert.equal(PROFONDEUR_OUTILS.length, 13);
  for (const o of PROFONDEUR_OUTILS) assert.equal(SOUS_OUTILS[o].length, 10, o);
  const w = 64, h = 48, rgb = new Uint8Array(w * h * 3).map((_, i) => (i * 37) % 256);
  const gray = { data: new Uint8Array(w * h).map((_, i) => (i * 13) % 256), width: w, height: h };
  const ctx: ProfondeurContexte = {
    width: w, height: h, version: 1, image: imageStats(rgb, w, h), gris: grayStats(gray), stats: { sharp: 120, glare: 1, dark: 2 },
    detourage: { surfaceCle: 0.1, composantes: 1, ombre: false, ombreSurface: 0, compacite: 0.7, contrasteBord: 0.4, objetsRetires: 0, msGomme: 400, msOmbre: 20, cadre: 0.5 },
    orientation: null, butee: null, pointe: null, axe: null, reference: null, echelle: null,
    profil: { lignes: 800, L: 800, nominal: 100, meanHeight: 90, removedPercent: 10, dosUtilise: true, step: 1, ms: 40, ecartes: 0, bladeH: 100 },
    type: null, qualite: { bord: 0.3, fond: 0.2 },
  };
  const m = photoMesures(ctx);
  for (const [k, v] of Object.entries(m)) assert.equal(v.length, 10, k);
  const c = creuxMesures([{ features: [0.2, 0.4, 1, 0.9, 0.3, 1], score: 0.8, xb: 240, depthPx: 20, widthPx: 40, hauteurDosPx: 80, footT: 0, shift: 0, slopeL: 1, slopeR: 1, fondNettete: 0.3 }], 100, 100, 800);
  assert.equal(c[0].creux.length, 10);
  assert.equal(c[0].reperes.length, 10);
});
