import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgbToGray } from '../src/analysis/vision';
import { segment, snapMarker } from '../src/analysis/segmentation';

/**
 * Photo synthétique : papier à éclairage non uniforme, clé plate (tête + lame dont le bord haut
 * porte des entailles en V, bord bas rectiligne) et ombre portée douce sous la clé.
 */
function keyPhoto(w: number, h: number) {
  const bladeTop = 400;
  const bladeBottom = 470;
  const notch = (x: number) => {
    // Entailles en V de 25 px de profondeur, tous les 80 px, entre x = 700 et x = 1340.
    if (x < 700 || x > 1340) return 0;
    const p = (x - 700) % 80;
    return Math.max(0, 25 - Math.abs(p - 40) * 1.2);
  };
  const inKey = (x: number, y: number) =>
    (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1400 && y >= bladeTop + notch(x) && y < bladeBottom);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 200 - (x + y) * 0.02; // dégradé d'éclairage
      // Ombre douce : plus sombre près de la clé, s'estompe sur ~12 px.
      if (!inKey(x, y)) for (let d = 2; d <= 12; d += 2) if (inKey(x - d / 2, y - d)) { v -= 20 - d * 1.5; break; }
      if (inKey(x, y)) v = 95 + 30 * Math.sin(x / 13);
      const i = (y * w + x) * 3;
      rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
    }
  }
  return { rgb, notch, bladeTop, bladeBottom };
}

test('détourage : la clé est isolée, le fond et l’ombre sont exclus', () => {
  const [w, h] = [1600, 900];
  const { rgb } = keyPhoto(w, h);
  const seg = segment(rgb, w, h);
  assert.equal(seg.components.length, 1);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  assert.ok(at(450, 440) && at(1000, 450), 'clé absente du masque');
  assert.ok(!at(100, 100) && !at(1500, 800), 'fond présent dans le masque');
  assert.ok(!at(1000, 485), 'ombre incluse dans le masque');
});

test('repère accroché : droit, d’un bord du contour à l’autre', () => {
  const [w, h] = [1600, 900];
  const { rgb, notch, bladeTop, bladeBottom } = keyPhoto(w, h);
  const seg = segment(rgb, w, h);
  const gray = rgbToGray(rgb, w, h);
  for (const x of [740, 780, 900, 1020]) {
    const res = snapMarker(seg, gray, [x, 430]);
    assert.ok(res, `pas de repère en x=${x}`);
    const [top, bottom] = res!.segment;
    assert.ok(Math.abs(top[0] - bottom[0]) < 1, `repère penché en x=${x}`);
    assert.ok(Math.abs(top[1] - (bladeTop + notch(x))) <= 2, `haut ${top[1]} ≠ ${bladeTop + notch(x)} (x=${x})`);
    assert.ok(Math.abs(bottom[1] - bladeBottom) <= 2, `bas ${bottom[1]} ≠ ${bladeBottom} (x=${x})`);
  }
  // Clic dans le creux d'une entaille (sur le papier) : le repère s'accroche quand même à la lame.
  const inNotch = snapMarker(seg, gray, [740, 410]);
  assert.ok(inNotch && Math.abs(inNotch.segment[0][1] - (bladeTop + notch(740))) <= 2);
  // Clic loin de la clé : pas de repère.
  assert.equal(snapMarker(seg, gray, [1500, 820]), null);
});

/**
 * Clé plate synthétique quelconque : rotation, tête à gauche ou à droite, entailles en haut,
 * en bas ou des deux côtés (réversible). Repère local : tête x ∈ [-550,-250], lame x ∈ [-250,550]
 * de hauteur 70 centrée sur y = 0, épaulement en x = -250.
 */
function flatKey(opts: { angle: number; headRight: boolean; cuts: 'top' | 'bottom' | 'both' }) {
  const [w, h, cx, cy] = [1600, 1200, 800, 600];
  const a = (opts.angle * Math.PI) / 180;
  const flip = opts.headRight ? -1 : 1;
  const toLocal = (x: number, y: number): [number, number] => {
    const dx = x - cx;
    const dy = y - cy;
    return [flip * (dx * Math.cos(a) + dy * Math.sin(a)), -dx * Math.sin(a) + dy * Math.cos(a)];
  };
  const toGlobal = (lx: number, ly: number): [number, number] => {
    const x = flip * lx;
    return [cx + x * Math.cos(a) - ly * Math.sin(a), cy + x * Math.sin(a) + ly * Math.cos(a)];
  };
  const notch = (x: number) => {
    if (x < -150 || x > 450) return 0;
    const p = (x + 150) % 75;
    return Math.max(0, 22 - Math.abs(p - 37.5) * 1.1);
  };
  const top = (x: number) => -35 + (opts.cuts !== 'bottom' ? notch(x) : 0);
  const bottom = (x: number) => 35 - (opts.cuts !== 'top' ? notch(x) : 0);
  const inKey = (lx: number, ly: number) =>
    (lx >= -550 && lx < -250 && Math.abs(ly) < 120) || (lx >= -250 && lx < 550 && ly >= top(lx) && ly < bottom(lx));
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [lx, ly] = toLocal(x, y);
      const v = inKey(lx, ly) ? 90 + 25 * Math.sin(lx / 11) : 205 - (x + y) * 0.02;
      const i = (y * w + x) * 3;
      rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
    }
  }
  return { rgb, w, h, toGlobal, flip, a };
}

const cases = [
  { angle: 0, headRight: false, cuts: 'top' as const },
  { angle: 30, headRight: true, cuts: 'bottom' as const },
  { angle: -60, headRight: false, cuts: 'both' as const },
  { angle: 90, headRight: true, cuts: 'top' as const },
];

for (const c of cases) {
  test(`toute clé plate : angle ${c.angle}°, tête ${c.headRight ? 'à droite' : 'à gauche'}, entailles ${c.cuts}`, async () => {
    const { keyFrame } = await import('../src/analysis/segmentation');
    const k = flatKey(c);
    const seg = segment(k.rgb, k.w, k.h);
    const f = keyFrame(seg)!;
    assert.ok(f, 'pas de repère');
    // X orienté vers la pointe.
    const tip = k.toGlobal(550, 0);
    const shoulder = k.toGlobal(-250, 0);
    const dir = [(tip[0] - shoulder[0]) / 800, (tip[1] - shoulder[1]) / 800];
    assert.ok(f.u[0] * dir[0] + f.u[1] * dir[1] > 0.998, `X mal orienté : ${f.u} / ${dir}`);
    // Longueur et origine à l'épaulement (le long de X).
    assert.ok(Math.abs(f.lengthPx - 1100) <= 8, `longueur ${f.lengthPx}`);
    const along = (f.origin[0] - shoulder[0]) * f.u[0] + (f.origin[1] - shoulder[1]) * f.u[1];
    assert.ok(Math.abs(along) <= 8, `origine à ${along.toFixed(1)} px de l'épaulement`);
    // Y vers les entailles : pour une clé taillée d'un seul côté, l'origine est sur le dos de la lame.
    if (c.cuts !== 'both') {
      const cutSide = k.toGlobal(0, c.cuts === 'top' ? -35 : 35);
      const back = k.toGlobal(0, c.cuts === 'top' ? 35 : -35);
      const toCuts = [cutSide[0] - back[0], cutSide[1] - back[1]];
      assert.ok(f.n[0] * toCuts[0] + f.n[1] * toCuts[1] > 0, 'Y non orienté vers les entailles');
      const off = (f.origin[0] - back[0]) * f.n[0] + (f.origin[1] - back[1]) * f.n[1];
      assert.ok(Math.abs(off) <= 3, `origine à ${off.toFixed(1)} px du dos de la lame`);
    }
    // Repère accroché : perpendiculaire à la lame, d'un bord à l'autre.
    const click = k.toGlobal(200, 0);
    const r = snapMarker(seg, rgbToGray(k.rgb, k.w, k.h), click)!;
    assert.ok(r, 'pas de repère accroché');
    const [p, q] = r.segment;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    assert.ok(Math.abs(((q[0] - p[0]) * f.u[0] + (q[1] - p[1]) * f.u[1]) / len) < 0.02, 'repère non perpendiculaire');
    assert.ok(len > 25 && len <= 72, `longueur du repère ${len.toFixed(1)}`);
    // Position de la caméra (vue de dessus) : trouvée, que la clé soit vue en miroir ou non.
    const { estimatePose } = await import('../src/analysis/pose');
    const pose = estimatePose(seg, k.w, k.h, { mmPerPx: 0.05 })!;
    assert.ok(pose, 'pas de pose');
    assert.ok(pose.tiltDeg < 12, `inclinaison ${pose.tiltDeg}°`);
  });
}

test('ébauche : dimensions en mm à partir de l’échelle, contour fermé', async () => {
  const { extractBlank, traceContour, simplify } = await import('../src/analysis/blank');
  const k = flatKey({ angle: 20, headRight: false, cuts: 'top' });
  const seg = segment(k.rgb, k.w, k.h);
  const mmPerPx = 0.05; // 1100 px → 55 mm
  const b = extractBlank(seg, { mmPerPx, source: 'client', coinDiameterPx: null })!;
  assert.ok(b, 'pas d’ébauche');
  assert.ok(Math.abs(b.dimensions.lengthMm! - 55) <= 0.5, `longueur ${b.dimensions.lengthMm} mm`);
  assert.ok(Math.abs(b.dimensions.bladeLengthMm! - 40) <= 0.5, `lame ${b.dimensions.bladeLengthMm} mm`);
  assert.ok(Math.abs(b.dimensions.bladeWidthMm! - 3.5) <= 0.35, `largeur lame ${b.dimensions.bladeWidthMm} mm`);
  assert.ok(Math.abs(b.dimensions.headWidthMm! - 12) <= 0.4, `largeur tête ${b.dimensions.headWidthMm} mm`);
  assert.ok(b.outline.px.length > 20 && b.outline.mm!.length === b.outline.px.length);
  // Contour : tous les points sur le bord de la clé (distance au masque ≤ 2 px de travail).
  const c = traceContour(seg.labels, seg.width, seg.height, b.frame.componentId);
  assert.ok(c.length > 100);
  assert.ok(simplify(c, 0.75).length < c.length / 3);
  const noScale = extractBlank(seg, { mmPerPx: null, source: null, coinDiameterPx: null })!;
  assert.equal(noScale.dimensions.lengthMm, null);
  assert.equal(noScale.outline.mm, null);
});

test('mesure automatique : priorité mm/px fourni, puis longueur de clé si pas de pièce', async () => {
  const { measure, autoScale } = await import('../src/analysis/measure');
  const k = flatKey({ angle: 10, headRight: true, cuts: 'top' });
  const seg = segment(k.rgb, k.w, k.h);
  const gray = rgbToGray(k.rgb, k.w, k.h);
  // Sans option (plus de pièce de référence) : pas d'échelle.
  const none = autoScale(gray, seg);
  assert.equal(none.source, null);
  assert.equal(none.mmPerPx, null);
  // Longueur fournie : 1100 px ↔ 55 mm.
  const byLength = measure(gray, seg, { keyLengthMm: 55 });
  assert.equal(byLength.scale.source, 'longueur');
  assert.ok(Math.abs(byLength.scale.mmPerPx! - 0.05) < 0.0005, `mm/px ${byLength.scale.mmPerPx}`);
  assert.ok(Math.abs(byLength.blank!.dimensions.bladeLengthMm! - 40) <= 0.5);
  // mm/px fourni : prioritaire.
  const given = measure(gray, seg, { mmPerPx: 0.1, keyLengthMm: 55 });
  assert.equal(given.scale.source, 'client');
  assert.ok(Math.abs(given.blank!.dimensions.lengthMm! - 110) <= 1);
});

test('perspective : rectangle de la lame et pose sur une photo prise à la verticale', async () => {
  const { bladeCorners, estimatePose } = await import('../src/analysis/pose');
  const k = flatKey({ angle: 15, headRight: false, cuts: 'top' });
  const seg = segment(k.rgb, k.w, k.h);
  const b = bladeCorners(seg)!;
  assert.ok(b, 'pas de rectangle de lame');
  const expected = [k.toGlobal(-250, 35), k.toGlobal(550, 35), k.toGlobal(550, -35), k.toGlobal(-250, -35)];
  b.corners.forEach((c, i) => {
    const d = Math.hypot(c[0] - expected[i][0], c[1] - expected[i][1]);
    assert.ok(d <= 6, `coin ${i} à ${d.toFixed(1)} px`);
  });
  const pose = estimatePose(seg, k.w, k.h, { bladeLengthMm: 40, bladeWidthMm: 3.5 })!;
  assert.ok(pose, 'pas de pose');
  assert.ok(pose.tiltDeg < 12, `inclinaison ${pose.tiltDeg}° pour une vue de dessus`);
  assert.ok(pose.reprojErrorPx < 0.01);
});

/**
 * Ombre portée nette (lumière ponctuelle) : ombre = fond × 0,55, décalée de (12, 18) px, bord franc.
 * Fond papier légèrement chaud, clé grise texturée (nickel).
 */
function hardShadowPhoto(w: number, h: number) {
  const bladeTop = 400;
  const bladeBottom = 470;
  const inKey = (x: number, y: number) => (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1400 && y >= bladeTop && y < bladeBottom);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (inKey(x, y)) {
        const v = 110 + 30 * Math.sin(x / 13) + 12 * Math.sin(y / 5);
        rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
        continue;
      }
      const k = inKey(x - 12, y - 18) ? 0.55 : 1;
      const base = 210 - (x + y) * 0.015;
      rgb[i] = Math.round(base * k);
      rgb[i + 1] = Math.round((base - 6) * k);
      rgb[i + 2] = Math.round((base - 16) * k);
    }
  }
  return { rgb, bladeTop, bladeBottom };
}

test('ombre portée nette : exclue du détourage et des repères', () => {
  const [w, h] = [1600, 900];
  const { rgb, bladeTop, bladeBottom } = hardShadowPhoto(w, h);
  const seg = segment(rgb, w, h);
  const gray = rgbToGray(rgb, w, h);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  assert.ok(at(450, 440) && at(1000, 450), 'clé absente du masque');
  assert.ok(!at(1000, 480) && !at(1000, 484), 'ombre (sous la lame) incluse dans le masque');
  assert.ok(!at(1405, 450), 'ombre (après la pointe) incluse dans le masque');
  for (const x of [700, 900, 1200]) {
    const res = snapMarker(seg, gray, [x, 435]);
    assert.ok(res, `pas de repère en x=${x}`);
    const [top, bottom] = res!.segment;
    assert.ok(Math.abs(top[1] - bladeTop) <= 2, `haut ${top[1]} ≠ ${bladeTop} (x=${x})`);
    assert.ok(Math.abs(bottom[1] - bladeBottom) <= 2, `bas ${bottom[1]} ≠ ${bladeBottom} (x=${x}) : ombre prise en compte`);
  }
});
