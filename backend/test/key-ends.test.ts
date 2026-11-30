import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { segment } from '../src/analysis/mesure/segmentation';
import { autoKeyEnds } from '../src/analysis/mesure/key-ends';

/** Clé tournée de `deg` : tête x ∈ [0, 320), épaulement en x = 320, lame jusqu'à x = 1120, entailles côté y = 0. */
function rotatedKey(deg: number, opts: { headDrop?: number; flip?: boolean } = {}) {
  const [w, h] = [1600, 1200];
  const [cx, cy] = [800, 600];
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const toKey = (x: number, y: number): [number, number] => {
    const X = x - cx, Y = y - cy;
    const kx = X * c + Y * s + 560;
    return [opts.flip ? 1120 - kx : kx, -X * s + Y * c + 50];
  };
  const toImg = (kx: number, ky: number): [number, number] => {
    const X = (opts.flip ? 1120 - kx : kx) - 560, Y = ky - 50;
    return [X * c - Y * s + cx, X * s + Y * c + cy];
  };
  const notch = (kx: number) => (kx > 420 && kx < 1060 ? Math.max(0, 18 - Math.abs(((kx - 420) % 80) - 40) * 0.9) : 0);
  // Pointe en biseau (les 40 derniers px), comme une vraie clé.
  const tipCut = (kx: number) => (kx > 1080 ? (kx - 1080) * 1.2 : 0);
  const inKey = (kx: number, ky: number) =>
    (kx >= 0 && kx < 320 && ky >= -180 && ky < 100 + (opts.headDrop ?? 0)) || (kx >= 320 && kx < 1120 && ky >= notch(kx) + tipCut(kx) && ky < 100);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [kx, ky] = toKey(x, y);
    const v = inKey(kx, ky) ? 92 + 25 * Math.sin(kx / 11) : 205 - (x + y) * 0.02;
    const i = (y * w + x) * 3;
    rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
  }
  return { rgb, w, h, toImg };
}

const near = (p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]);

for (const [deg, flip] of [[0, false], [30, false], [-75, true], [160, false]] as Array<[number, boolean]>) {
  test(`butée et pointe automatiques : clé à ${deg}°${flip ? ', tête de l’autre côté' : ''}`, () => {
    const { rgb, w, h, toImg } = rotatedKey(deg, { flip });
    const seg = segment(maskOf(rgb, w, h), w, h);
    const res = autoKeyEnds(seg);
    assert.ok(res, 'aucun résultat');
    assert.ok(res.shoulderFound, 'épaulement non trouvé');
    assert.ok(res.confidence >= 0.9, `confiance ${res.confidence}`);
    // Cran de butée à l'épaulement (x = 320), pointe au bout (x = 1120) ; longueur de lame 800 px.
    assert.ok(Math.abs(res.ends.lengthPx - 800) < 8, `longueur ${res.ends.lengthPx.toFixed(1)} (800 attendu)`);
    const sAlong = (p: [number, number]) => {
      const a0 = toImg(0, 100), a1 = toImg(1000, 100);
      const ux = (a1[0] - a0[0]) / 1000, uy = (a1[1] - a0[1]) / 1000;
      return (p[0] - a0[0]) * ux + (p[1] - a0[1]) * uy;
    };
    assert.ok(Math.abs(sAlong(res.butee) - 320) < 6, `butée à x=${sAlong(res.butee).toFixed(1)} (320)`);
    assert.ok(Math.abs(sAlong(res.tip) - 1120) < 4, `pointe à x=${sAlong(res.tip).toFixed(1)} (1120)`);
    assert.ok(near(res.ends.tip, toImg(1120, 100)) < 6, 'pointe ramenée sur l’axe X (bord bas)');
  });
}

test('sans épaulement net : butée estimée, confiance basse', () => {
  const [w, h] = [1200, 600];
  const rgb = new Uint8Array(w * h * 3).fill(205);
  for (let y = 250; y < 350; y++) for (let x = 100; x < 1100; x++) rgb.fill(90, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const res = autoKeyEnds(segment(maskOf(rgb, w, h), w, h));
  if (res) {
    assert.equal(res.shoulderFound, false);
    assert.ok(res.confidence < 0.5);
  }
});

test('bas de la tête : l’ombre sous la lame ne le déplace pas', async () => {
  const { keyFrame } = await import('../src/analysis/mesure/segmentation');
  const { headBottomOffset } = await import('../src/analysis/mesure/key-ends');
  const { rgb, w, h, toImg } = rotatedKey(0);
  // Ombre sombre collée sous la lame (x 320 → 900, 25 px sous le dos) : gardée par le détourage.
  for (let kx = 330; kx < 900; kx++) for (let ky = 100; ky < 125; ky++) {
    const [x, y] = toImg(kx, ky).map(Math.round);
    rgb.fill(110, (y * w + x) * 3, (y * w + x) * 3 + 3);
  }
  const seg = segment(maskOf(rgb, w, h), w, h);
  const f = keyFrame(seg)!;
  const off = headBottomOffset(seg, f)!;
  const p: [number, number] = [f.origin[0] + off * f.n[0], f.origin[1] + off * f.n[1]];
  // Bas de la tête (y = 100 du repère clé, soit y = 650 dans la photo), pas le bas de l'ombre (y = 675).
  assert.ok(Math.abs(p[1] - toImg(0, 100)[1]) < 3, `bas de la tête à y=${p[1].toFixed(1)} (${toImg(0, 100)[1]} attendu)`);
});

test('axe X collé : tangent au bas de la tête, même pour un axe incliné de quelques degrés', async () => {
  const { bottomTangent } = await import('../src/analysis/mesure/key-ends');
  const { rgb, w, h, toImg } = rotatedKey(0);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // Axe horizontal passant 30 px sous le cran de butée : décalage ≈ +30 vers le haut... ici n = (0, −1).
  const butee = toImg(320, 130);
  const off = bottomTangent(seg, butee, [1, 0], [0, -1])!;
  assert.ok(Math.abs(off - 30) < 2, `décalage ${off} (30 attendu)`);
  // Axe incliné de 3° : la droite décalée touche le bas de la tête (y = 650 dans la photo) sans la couper.
  const a = (3 * Math.PI) / 180;
  const u: [number, number] = [Math.cos(a), Math.sin(a)], n: [number, number] = [Math.sin(a), -Math.cos(a)];
  const off2 = bottomTangent(seg, butee, u, n)!;
  const o: [number, number] = [butee[0] + off2 * n[0], butee[1] + off2 * n[1]];
  // Coin bas-gauche de la tête (x clé = 0, y = 100) : le plus bas pour un axe qui monte vers la droite.
  const corner = toImg(0, 100);
  const tCorner = (corner[0] - o[0]) * n[0] + (corner[1] - o[1]) * n[1];
  assert.ok(Math.abs(tCorner) < 2.5, `coin de la tête à ${tCorner.toFixed(2)} px de l'axe`);
});

/**
 * Clé horizontale (entailles en haut, y petit) : tête x ∈ [100, 420), lame jusqu'à x = 1300 entre y = 500 et y = 600.
 * `col` : col plus haut que la lame entre la tête et x = 640 (marche raide en x = 640, cran de butée).
 * `crochet` : col au niveau de la lame, puis crochet de butée de 40 px (x ∈ [600, 640), 35 px au-dessus de la lame).
 */
function shoulderKey(kind: 'col' | 'crochet') {
  const [w, h] = [1500, 900];
  const notch = (x: number) => (x > 700 && x < 1240 ? Math.max(0, 22 - Math.abs(((x - 700) % 90) - 45) * 0.9) : 0);
  const tipCut = (x: number) => (x > 1260 ? (x - 1260) * 1.2 : 0);
  const top = (x: number) => {
    if (kind === 'col' && x < 640) return 500 - 30;
    if (kind === 'crochet' && x >= 600 && x < 640) return 500 - 35;
    return 500 + notch(x) + tipCut(x);
  };
  const inKey = (x: number, y: number) => (x >= 100 && x < 420 && y >= 330 && y < 700) || (x >= 420 && x < 1300 && y >= top(x) && y < 600);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.fill(inKey(x, y) ? 95 : 210, (y * w + x) * 3, (y * w + x) * 3 + 3);
  return { rgb, w, h };
}

for (const kind of ['col', 'crochet'] as const) {
  test(`cran de butée : clé à ${kind} → butée sur la marche raide (x = 640), pas à la jonction tête / lame (x = 420)`, () => {
    const { rgb, w, h } = shoulderKey(kind);
    const res = autoKeyEnds(segment(maskOf(rgb, w, h), w, h));
    assert.ok(res?.shoulderFound, 'épaulement non trouvé');
    assert.ok(Math.abs(res.butee[0] - 640) < 12, `butée en x = ${res.butee[0]} (attendu ≈ 640)`);
    assert.ok(Math.abs(res.tip[0] - 1300) < 6, `pointe en x = ${res.tip[0]}`);
  });
}

test('cran de butée : le flanc en pente d’une dent plus haute que les autres n’est pas pris pour le cran', () => {
  // Lame non taillée près de la tête (x < 860) puis coupes profondes : le plateau non taillé dépasse les dents du bout.
  const [w, h] = [1500, 900];
  const cut = (x: number) => (x >= 860 && x < 1240 ? Math.min(40, (x - 860) * 1) - Math.max(0, 14 - Math.abs(((x - 860) % 90) - 45) * 0.9) : 0);
  const tipCut = (x: number) => (x > 1260 ? (x - 1260) * 1.2 : 0);
  const inKey = (x: number, y: number) => (x >= 100 && x < 420 && y >= 330 && y < 700) || (x >= 420 && x < 1300 && y >= 500 + Math.max(0, cut(x)) + tipCut(x) && y < 600);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.fill(inKey(x, y) ? 95 : 210, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const res = autoKeyEnds(segment(maskOf(rgb, w, h), w, h));
  assert.ok(res?.shoulderFound);
  assert.ok(Math.abs(res.butee[0] - 420) < 12, `butée en x = ${res.butee[0]} (attendu ≈ 420, la jonction tête / lame)`);
});

test('outil tête : bords haut et bas de la tête, le bas donne l’inclinaison et le décalage de l’axe X', async () => {
  const { bordsTete } = await import('../src/analysis/mesure/key-ends');
  const deg = 4;
  const { rgb, w, h, toImg } = rotatedKey(deg);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // Axe horizontal mal orienté (la clé est tournée de 4°), origine 30 px sous le bas de la tête au cran.
  const butee = toImg(320, 130);
  const r = bordsTete(seg, butee, [1, 0], [0, -1])!;
  assert.ok(r, 'tête détectée');
  const t = Math.tan((deg * Math.PI) / 180);
  assert.ok(Math.abs(r.bas.b + t) < 0.006, `pente du bas ${r.bas.b.toFixed(4)} (${(-t).toFixed(4)} attendu)`);
  assert.ok(Math.abs(r.haut.b + t) < 0.006, `pente du haut ${r.haut.b.toFixed(4)}`);
  assert.equal(r.haut.b, r.bas.b, 'haut et bas de la tête parallèles');
  // Bout de la tête : 320 px avant le cran le long de l'axe (à l'inclinaison près).
  assert.ok(Math.abs(r.debutTete + 320 / Math.cos((deg * Math.PI) / 180)) < 25, `bout de la tête à ${r.debutTete}`);
  assert.ok(Math.abs(r.bas.a - 30 / Math.cos((deg * Math.PI) / 180)) < 2, `décalage du bas ${r.bas.a.toFixed(2)}`);
  // Hauteur de la tête : 280 px (y clé de −180 à 100).
  assert.ok(Math.abs(r.haut.a - r.bas.a - 280 / Math.cos((deg * Math.PI) / 180)) < 4, `hauteur ${(r.haut.a - r.bas.a).toFixed(1)}`);
});

test('outil tête : affinage appris (pente ajoutée, bas de la tête glissé), bords toujours parallèles', async () => {
  const { bordsTete } = await import('../src/analysis/mesure/key-ends');
  const { rgb, w, h, toImg } = rotatedKey(4);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const butee = toImg(320, 130);
  const r0 = bordsTete(seg, butee, [1, 0], [0, -1])!;
  const r1 = bordsTete(seg, butee, [1, 0], [0, -1], { pente: 0.02, decalage: 0.1 })!;
  assert.ok(Math.abs(r1.bas.b - r0.bas.b - 0.02) < 1e-9, `pente ${r1.bas.b - r0.bas.b}`);
  assert.equal(r1.haut.b, r1.bas.b, 'haut et bas de la tête parallèles');
  const haut0 = r0.haut.a - r0.bas.a;
  // Bas glissé de 10 % de la hauteur de tête vers le haut ; le haut ne bouge pas (à la pente près).
  const sansPente = bordsTete(seg, butee, [1, 0], [0, -1], { decalage: 0.1 })!;
  assert.ok(Math.abs(sansPente.bas.a - r0.bas.a - 0.1 * haut0) < 1, `bas glissé de ${(sansPente.bas.a - r0.bas.a).toFixed(1)} px`);
  assert.ok(Math.abs(sansPente.haut.a - r0.haut.a) < 1e-6, 'haut inchangé');
  // Sans correction : résultat identique à l'appel sans option.
  assert.deepEqual(bordsTete(seg, butee, [1, 0], [0, -1], { pente: 0, decalage: 0 }), r0);
});

test('outil tête : tête ronde, clé tournée de 25° → direction prise sur la lame, tangentes haute et basse parallèles', async () => {
  const { bordsTete } = await import('../src/analysis/mesure/key-ends');
  const [w, h] = [1600, 1200];
  const [cx, cy] = [800, 600];
  const deg = 25;
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  // Repère clé : tête ronde (centre (150, −35), rayon 165 → bas de la tête à y = 130, 30 px sous le dos de la lame),
  // épaulement en x = 320, lame jusqu'à x = 1120 (dos en y = 100), entailles côté y = 0.
  const toKey = (x: number, y: number): [number, number] => {
    const X = x - cx, Y = y - cy;
    return [X * c + Y * s + 560, -X * s + Y * c + 50];
  };
  const toImg = (kx: number, ky: number): [number, number] => {
    const X = kx - 560, Y = ky - 50;
    return [X * c - Y * s + cx, X * s + Y * c + cy];
  };
  const notch = (kx: number) => (kx > 420 && kx < 1060 ? Math.max(0, 18 - Math.abs(((kx - 420) % 80) - 40) * 0.9) : 0);
  const inKey = (kx: number, ky: number) =>
    ((kx - 150) ** 2 + (ky + 35) ** 2 < 165 ** 2 && (kx - 110) ** 2 + (ky + 60) ** 2 > 40 ** 2) || (kx >= 300 && kx < 1120 && ky >= notch(kx) && ky < 100);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [kx, ky] = toKey(x, y);
      const v = inKey(kx, ky) ? 92 + 25 * Math.sin(kx / 11) : 205 - (x + y) * 0.02;
      const i = (y * w + x) * 3;
      rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
    }
  const seg = segment(maskOf(rgb, w, h), w, h);
  // Axe de départ horizontal (mauvais de 25°), origine au cran sur le dos de la lame ; n vers les dents (haut).
  const butee = toImg(320, 100);
  const r = bordsTete(seg, butee, [1, 0], [0, -1])!;
  assert.ok(r, 'tête détectée');
  assert.equal(r.haut.b, r.bas.b, 'haut et bas de la tête parallèles');
  assert.ok(Math.abs(r.lame.b + Math.tan(a)) < 0.01, `pente de la lame ${r.lame.b.toFixed(4)} (${(-Math.tan(a)).toFixed(4)} attendu)`);
  // Écart haut / bas : diamètre de la tête (330 px) mesuré perpendiculairement à la clé, ramené le long de n.
  const ecart = (r.haut.a - r.bas.a) * Math.cos(a);
  assert.ok(Math.abs(ecart - 330) < 6, `hauteur de la tête ${ecart.toFixed(1)} px (330 attendu)`);
  // Bas de la tête (y clé = 130) : 30 px sous le dos de la lame, perpendiculairement à la clé.
  assert.ok(Math.abs(r.bas.a * Math.cos(a) + 30) < 3, `bas de la tête à ${(r.bas.a * Math.cos(a)).toFixed(1)} px du dos`);
  assert.ok(Math.abs(r.debutTete + (320 - (150 - 165))) < 8, `bout de la tête à ${r.debutTete.toFixed(1)}`);
});
