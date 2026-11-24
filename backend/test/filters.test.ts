import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment, keyFrame, alphaToWork } from '../src/analysis/segmentation';

const noise = (x: number, y: number) => {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return (((v ^ (v >>> 16)) >>> 0) / 4294967295) * 2 - 1;
};

/**
 * Photo avec d'autres objets : clé nickel (texturée, peu saturée) + stylo bleu lisse plus long que la clé
 * + bouchon rouge. Fond papier neutre.
 */
function clutter() {
  const [w, h] = [1600, 1000];
  const inKey = (x: number, y: number) => (x >= 200 && x < 420 && y >= 300 && y < 520) || (x >= 420 && x < 1000 && y >= 380 && y < 450);
  const inPen = (x: number, y: number) => x >= 250 && x < 1450 && y >= 700 && y < 760;
  const inCap = (x: number, y: number) => (x - 1300) ** 2 + (y - 250) ** 2 < 70 ** 2;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    let c: [number, number, number];
    if (inKey(x, y)) { const v = 150 + 35 * Math.sin(x / 7) + 15 * noise(x, y); c = [v * 1.05, v, v * 0.92]; }
    else if (inPen(x, y)) c = [40, 70, 190];
    else if (inCap(x, y)) c = [200, 40, 35];
    else { const v = 215 - (x + y) * 0.01; c = [v, v, v - 3]; }
    rgb[i] = Math.round(Math.max(0, Math.min(255, c[0]))); rgb[i + 1] = Math.round(Math.max(0, Math.min(255, c[1]))); rgb[i + 2] = Math.round(Math.max(0, Math.min(255, c[2])));
  }
  return { rgb, w, h, inKey, inPen, inCap };
}

for (const withAi of [false, true]) {
  test(`trois filtres${withAi ? ' (avec masque IA qui garde tous les objets)' : ''} : seule la clé est découpée, stylo et bouchon écartés`, () => {
    const { rgb, w, h, inKey, inPen, inCap } = clutter();
    let aiMask: Uint8Array | null = null;
    if (withAi) {
      const alpha = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = inKey(x, y) || inPen(x, y) || inCap(x, y) ? 255 : 0;
      aiMask = alphaToWork(alpha, w, h);
    }
    const seg = segment(rgb, w, h, { aiMask });
    const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
    assert.ok(at(300, 400) && at(700, 415) && at(980, 415), 'clé découpée');
    assert.ok(!at(800, 730) && !at(1300, 250), 'stylo / bouchon gardés');
    assert.ok(seg.filters, 'rapport des filtres');
    assert.deepEqual(seg.filters!.used, withAi ? ['ia', 'texture', 'palette'] : ['texture', 'palette']);
    const f = keyFrame(seg)!;
    assert.ok(Math.abs(f.lengthPx - 800) < 20, `longueur ${f.lengthPx.toFixed(1)}`);
  });
}
