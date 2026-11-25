import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyColorRemovals, colorRemovalWeights, deltaE00, parseColorPick, rgbToLab, sampleColor } from '../src/analysis/color-removal';

/** Photo : fond vert (avec grain), deux pastilles vertes séparées par une clé grise, ombre vert foncé. */
function photo() {
  const [w, h] = [200, 100];
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    const n = ((x * 7 + y * 13) % 9) - 4; // grain
    let c: [number, number, number] = [60 + n, 160 + n, 70 + n]; // fond vert
    if (x >= 80 && x < 120) c = [150, 150, 155]; // clé (barre verticale) : sépare gauche / droite
    else if (y >= 80 && x < 80) c = [30, 80, 35]; // ombre : même teinte, plus sombre
    rgb.set(c, i);
  }
  return { rgb, w, h };
}

test('CIEDE2000 : valeurs de référence (Sharma et al.)', () => {
  assert.ok(Math.abs(deltaE00([50, 2.6772, -79.7751], [50, 0, -82.7485]) - 2.0425) < 1e-3);
  assert.ok(Math.abs(deltaE00([50, 2.5, 0], [73, 25, -18]) - 27.1492) < 1e-3);
  const white = rgbToLab(255, 255, 255);
  assert.ok(Math.abs(white[0] - 100) < 0.01 && Math.abs(white[1]) < 0.01);
});

test('pipette : médiane et dispersion de la couleur', () => {
  const { rgb, w, h } = photo();
  const s = sampleColor(rgb, w, h, [20, 20]);
  assert.ok(Math.abs(s.rgb[0] - 60) <= 4 && Math.abs(s.rgb[1] - 160) <= 4);
  assert.match(s.hex, /^#[0-9a-f]{6}$/);
  assert.ok(s.spread > 0 && s.spread < 5);
});

test('partout : tout le fond vert retiré, la clé grise gardée', () => {
  const { rgb, w, h } = photo();
  const res = colorRemovalWeights(rgb, w, h, { point: [20, 20], tolerance: 12, feather: 4, mode: 'global', chromaOnly: false });
  assert.equal(res.weight[20 * w + 20], 255);
  assert.equal(res.weight[20 * w + 180], 255); // de l'autre côté de la clé aussi
  assert.equal(res.weight[50 * w + 100], 0); // clé
  assert.equal(res.weight[90 * w + 20], 0); // ombre sombre gardée sans « teinte seule »
});

test('zone touchée : seulement le côté cliqué', () => {
  const { rgb, w, h } = photo();
  const res = colorRemovalWeights(rgb, w, h, { point: [20, 20], tolerance: 12, feather: 4, mode: 'contigu', chromaOnly: false });
  assert.equal(res.weight[20 * w + 20], 255);
  assert.equal(res.weight[20 * w + 180], 0);
});

test('teinte seule : l’ombre de même teinte est retirée avec le fond', () => {
  const { rgb, w, h } = photo();
  const res = colorRemovalWeights(rgb, w, h, { point: [20, 20], tolerance: 12, feather: 4, mode: 'global', chromaOnly: true });
  assert.equal(res.weight[90 * w + 20], 255);
  assert.equal(res.weight[50 * w + 100], 0); // gris neutre : teinte différente
});

test('sélections empilées sur un masque, pixels retirés comptés', () => {
  const { rgb, w, h } = photo();
  const base = new Uint8Array(w * h).fill(255);
  const picks = [
    { point: [20, 20] as [number, number], tolerance: 12, feather: 0, mode: 'global' as const, chromaOnly: false },
    { point: [20, 90] as [number, number], tolerance: 12, feather: 0, mode: 'global' as const, chromaOnly: false },
  ];
  const { alpha, lastRemovedPx } = applyColorRemovals(base, rgb, w, h, picks);
  assert.equal(alpha[50 * w + 100], 255);
  assert.equal(alpha[20 * w + 20], 0);
  assert.equal(alpha[90 * w + 20], 0);
  assert.equal(lastRemovedPx, 80 * 20); // ombre : 80 × 20 px
  assert.equal(base[20 * w + 20], 255, 'masque d’origine intact');
});

test('validation des paramètres', () => {
  assert.equal(parseColorPick({ point: [500, 1] }, 200, 100), null);
  const p = parseColorPick({ point: [1, 1], tolerance: 999, mode: 'contigu', chromaOnly: true }, 200, 100)!;
  assert.equal(p.tolerance, 60);
  assert.equal(p.mode, 'contigu');
  assert.equal(p.feather, 4);
});
