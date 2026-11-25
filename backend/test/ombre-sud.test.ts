import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentFromAlpha } from '../src/analysis/segmentation';

const noise = (x: number, y: number) => {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return (((v ^ (v >>> 16)) >>> 0) / 4294967295) * 2 - 1;
};

/**
 * Clé dents au nord (entailles en haut de la lame), ombre de CONTACT très sombre (×0,15 à ×0,5) décalée
 * de 16 px vers le sud, gardée par le détourage IA (masque alpha = clé + ombre) : cas de l'ombre sous la tête.
 */
function photo() {
  const [w, h] = [1600, 1000];
  const inKey = (x: number, y: number) => {
    if ((x - 380) ** 2 + (y - 480) ** 2 < 150 ** 2 && (x - 330) ** 2 + (y - 470) ** 2 > 40 ** 2) return true;
    if (x < 500 || x >= 1250 || y < 440 || y >= 520) return false;
    // Entailles en V sur le haut de la lame.
    const p = (x - 560) % 90;
    return !(x >= 560 && x < 1150 && p < 40 && y < 440 + 22 - Math.abs(p - 20));
  };
  const inShadow = (x: number, y: number) => !inKey(x, y) && inKey(x, y - 16);
  const rgb = new Uint8Array(w * h * 3);
  const alpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    let c: number[];
    if (inKey(x, y)) { const v = 175 + 40 * Math.sin(x / 6 + y / 40) + 12 * noise(x, y); c = [v * 1.08, v * 0.9, v * 0.5]; }
    else {
      const v = 222 + 2 * noise(x, y);
      // Plus sombre au contact (haut de la bande d'ombre).
      let k = 1;
      if (inShadow(x, y)) { let d = 0; while (d < 16 && !inKey(x, y - d)) d++; k = 0.15 + 0.35 * (d / 16); }
      c = [v * k, v * k, (v - 4) * k];
    }
    for (let k = 0; k < 3; k++) rgb[i + k] = Math.round(Math.max(0, Math.min(255, c[k])));
    alpha[y * w + x] = inKey(x, y) || inShadow(x, y) ? 255 : 0;
  }
  return { rgb, alpha, w, h, inKey };
}

test('ombre sous la tête gardée par le détourage IA : retirée, le bas de la tête reste à sa place', () => {
  const { rgb, alpha, w, h, inKey } = photo();
  const seg = segmentFromAlpha(alpha, w, h, rgb);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  let headBottom = 0, bladeBottom = 0;
  for (let y = 300; y < 700; y++) if (at(380, y)) headBottom = y;
  for (let y = 400; y < 600; y++) if (at(900, y)) bladeBottom = y;
  assert.ok(Math.abs(headBottom - 629) <= 4, `bas de la tête en ${headBottom} (629 attendu) : ombre gardée`);
  assert.ok(Math.abs(bladeBottom - 519) <= 3, `bas de la lame en ${bladeBottom} (519 attendu)`);
  // Clé perdue hors du liseré de 3 px (arrondi de la taille de travail) : aucune.
  const border = (x: number, y: number) => !inKey(x - 3, y) || !inKey(x + 3, y) || !inKey(x, y - 3) || !inKey(x, y + 3);
  let lost = 0, key = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (inKey(x, y) && !border(x, y)) { key++; if (!at(x, y)) lost++; }
  assert.ok(lost / key < 0.002, `clé perdue ${(100 * lost / key).toFixed(2)} %`);
  assert.equal(seg.shadow?.removed, true);
});
