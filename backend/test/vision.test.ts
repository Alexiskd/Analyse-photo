import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgbToGray, laplacianVariance, medianBlur5, resizeArea, glareAndDark } from '../src/analysis/mesure/vision';
import { analyze, detectCoin, validDiameter } from '../src/analysis/analysis.logic';

/** Photo synthétique : fond texturé + disque (pièce) avec bord anti-crénelé. */
function synthetic(w: number, h: number, cx: number, cy: number, r: number): Uint8Array {
  const rgb = new Uint8Array(w * h * 3);
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const inside = Math.min(1, Math.max(0, r + 0.5 - d));
      const bg = 150 + 20 * Math.sin(x / 37) + 8 * (rand() - 0.5);
      const coin = 70 + 25 * Math.sin((x + y) / 9);
      const v = inside * coin + (1 - inside) * bg;
      const i = (y * w + x) * 3;
      rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return rgb;
}

test('détection automatique : diamètre retrouvé à moins de 2 %', () => {
  const [w, h, cx, cy, r] = [2000, 1500, 1130.4, 640.7, 140];
  const gray = rgbToGray(synthetic(w, h, cx, cy, r), w, h);
  const res = detectCoin(gray);
  assert.equal(res.status, 'ok', res.message);
  const err = Math.abs(res.diameter! - 2 * r) / (2 * r);
  assert.ok(err < 0.02, `écart ${(err * 100).toFixed(2)} % (diamètre ${res.diameter})`);
  assert.ok(Math.hypot(res.center![0] - cx, res.center![1] - cy) < 4, `centre ${res.center}`);
  assert.ok(res.confidence! >= 67);
});

test('aucun cercle sur une image uniforme', () => {
  const gray = rgbToGray(new Uint8Array(400 * 300 * 3).fill(128), 400, 300);
  assert.equal(detectCoin(gray).status, 'none');
});

test('Laplacien : nul sur image uniforme, élevé sur damier', () => {
  const flat = { data: new Uint8Array(100).fill(90), width: 10, height: 10 };
  assert.equal(laplacianVariance(flat), 0);
  const board = { data: new Uint8Array(400).map((_, i) => ((i % 20) + Math.floor(i / 20)) % 2 ? 255 : 0), width: 20, height: 20 };
  assert.ok(laplacianVariance(board) > 10000);
});

test('médian 5x5 supprime un pixel isolé, réduction par surface', () => {
  const g = { data: new Uint8Array(81).fill(10), width: 9, height: 9 };
  g.data[40] = 250;
  assert.equal(medianBlur5(g).data[40], 10);
  const small = resizeArea({ data: new Uint8Array([0, 100, 200, 100]), width: 2, height: 2 }, 0.5);
  assert.deepEqual([...small.data], [100]);
});

test('reflets et zones sombres', () => {
  const rgb = new Uint8Array([255, 255, 255, 10, 10, 10, 120, 120, 120, 250, 20, 20]);
  const gray = rgbToGray(rgb, 4, 1);
  const { glare, dark } = glareAndDark(rgb, gray);
  assert.equal(glare, 25);
  assert.equal(dark, 25);
});

test('garde-fou de diamètre et rapport', () => {
  assert.equal(validDiameter(10, 1000, 800), false);
  assert.equal(validDiameter(100, 1000, 800), true);
  assert.equal(validDiameter(400, 1000, 800), false);
  const gray = { data: new Uint8Array(1000 * 800).fill(100), width: 1000, height: 800 };
  const res = analyze(gray, { sharp: 300, glare: 0, dark: 0 }, {
    pts: [[400, 400], [500, 400]], diameter: 100, method: 'Manuel', autoDiameter: 103, manualDiameter: 100,
    coinConfidence: 80, perspectiveNote: 'Non évaluée', annotationsCount: 2, fileName: 'a.jpg',
  });
  assert.equal(res.summaryLevel, 'alert');
  assert.equal(res.metrics.ecart_auto_manuel_pct, 3);
  assert.equal(res.metrics.echelle_indicative_mm_par_px, 0.2575);
  assert.ok(res.lines.at(-1)!.includes('Aucun code de clé extrait'));
});
