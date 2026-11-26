import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment } from '../src/analysis/mesure/segmentation';
import { removeBackground } from '../src/analysis/detourage/background-removal';

/** Bruit déterministe ([-1, 1]) par pixel. */
const noise = (x: number, y: number) => {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return (((v ^ (v >>> 16)) >>> 0) / 4294967295) * 2 - 1;
};

/**
 * Fond noir granuleux (similicuir) avec un large reflet clair à gauche, clé nickel claire au centre
 * (tête ronde percée), et le bout d'une autre clé qui sort du cadre en haut à gauche.
 */
function darkPhoto() {
  const [w, h] = [1200, 1600];
  const inKey = (x: number, y: number) => {
    const head = (x - 330) ** 2 + (y - 780) ** 2 < 130 ** 2 && (x - 290) ** 2 + (y - 760) ** 2 > 32 ** 2;
    const blade = x >= 430 && x < 900 && y >= 740 && y < 800;
    return head || blade;
  };
  const otherKey = (x: number, y: number) => x < 300 && y < 120 - x * 0.25 && y > 40 - x * 0.25;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (inKey(x, y) || otherKey(x, y)) {
        const v = 185 + 30 * Math.sin(x / 9) + 10 * noise(x, y);
        rgb[i] = Math.round(v * 1.04); rgb[i + 1] = Math.round(v); rgb[i + 2] = Math.round(v * 0.9);
        continue;
      }
      // Reflet (jusqu'à ×3) dont le grain grandit avec la lumière, plus un second reflet en haut à droite.
      const glare = 100 * Math.exp(-(((x - 150) / 320) ** 2) - (((y - 1100) / 500) ** 2)) + 60 * Math.exp(-(((x - 1050) / 260) ** 2) - (((y - 300) / 300) ** 2));
      const base = 45 + glare;
      const v = Math.max(0, Math.min(255, base * (1 + 0.4 * noise(x, y))));
      rgb[i] = rgb[i + 1] = Math.round(v); rgb[i + 2] = Math.round(v * 1.05);
    }
  }
  return { rgb, w, h, inKey };
}

test('gomme : fond noir granuleux avec reflet → seule la clé est détourée', async () => {
  const { rgb, w, h, inKey } = darkPhoto();
  const seg = segment(await removeBackground(rgb, w, h), w, h);
  assert.equal(seg.components.length, 1, `objets : ${seg.components.length}`);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  let keyIn = 0, keyN = 0, bgIn = 0, bgN = 0;
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
    if (inKey(x, y)) { keyN++; if (at(x, y)) keyIn++; } else { bgN++; if (at(x, y)) bgIn++; }
  }
  assert.ok(keyIn / keyN > 0.95, `clé détourée à ${(100 * keyIn / keyN).toFixed(1)} %`);
  assert.ok(bgIn / bgN < 0.01, `fond gardé à ${(100 * bgIn / bgN).toFixed(2)} %`);
  assert.ok(!at(150, 1100) && !at(1000, 300), 'reflet et grain exclus');
});
