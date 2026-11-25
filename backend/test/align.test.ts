import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf, fakeRemoveBgFetch } from './helpers';
import { segment, keyFrame } from '../src/analysis/segmentation';
import { alignKey } from '../src/analysis/align';

/** Clé (tête carrée, lame entaillée) tournée de `deg`, tête à droite ou à gauche. */
function photo(deg: number, headRight: boolean) {
  const [w, h, cx, cy] = [1400, 1100, 700, 550];
  const a = (deg * Math.PI) / 180, flip = headRight ? -1 : 1;
  const toLocal = (x: number, y: number): [number, number] => {
    const dx = x - cx, dy = y - cy;
    return [flip * (dx * Math.cos(a) + dy * Math.sin(a)), -dx * Math.sin(a) + dy * Math.cos(a)];
  };
  const notch = (x: number) => (x > -100 && x < 400 ? Math.max(0, 20 - Math.abs(((x + 100) % 70) - 35)) : 0);
  const inKey = (lx: number, ly: number) => (lx >= -450 && lx < -200 && Math.abs(ly) < 110) || (lx >= -200 && lx < 450 && ly >= -35 + notch(lx) && ly < 35);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [lx, ly] = toLocal(x, y);
    const k = inKey(lx, ly);
    const v = k ? 120 + 30 * Math.sin(lx / 8) : 210;
    const i = (y * w + x) * 3;
    rgb[i] = Math.round(k ? v * 1.05 : v); rgb[i + 1] = Math.round(v); rgb[i + 2] = Math.round(k ? v * 0.92 : v - 3);
  }
  return { rgb, w, h };
}

for (const [deg, headRight] of [[35, false], [-120, true], [90, false], [170, true]] as Array<[number, boolean]>) {
  test(`alignement : clé à ${deg}°, tête ${headRight ? 'à droite' : 'à gauche'} → dents au nord, horizontale`, () => {
    const { rgb, w, h } = photo(deg, headRight);
    const f = keyFrame(segment(maskOf(rgb, w, h, 180), w, h))!;
    const res = alignKey(rgb, w, h, f);
    const f2 = keyFrame(segment(maskOf(res.rgb, res.width, res.height, 180), res.width, res.height))!;
    assert.ok(f2, 'clé perdue après alignement');
    assert.ok(Math.abs(f2.u[0]) > 0.999, `X après alignement ${f2.u.map((v) => v.toFixed(3))} (lame horizontale)`);
    assert.ok(f2.n[1] < -0.999, `Y après alignement ${f2.n.map((v) => v.toFixed(3))} (dents au nord)`);
    assert.ok(Math.abs(f2.lengthPx - 900) < 15, `longueur ${f2.lengthPx.toFixed(1)}`);
    // Recadrage autour de la clé : bien plus petit que la photo d'origine pivotée.
    assert.ok(res.width < 1400 && res.height < 600, `taille ${res.width}×${res.height}`);
  });
}

test('recto / verso : alignement puis mise à la même échelle (même longueur de clé en pixels)', async () => {
  const sharp = (await import('sharp')).default;
  const { ImageStoreService } = await import('../src/analysis/image-store.service');
  const restore = await fakeRemoveBgFetch(180);
  const store = new ImageStoreService();
  const png = async (deg: number, headRight: boolean, k: number) => {
    const { rgb, w, h } = photo(deg, headRight);
    return sharp(Buffer.from(rgb), { raw: { width: w, height: h, channels: 3 } }).resize(Math.round(w * k), Math.round(h * k)).png().toBuffer();
  };
  const recto = await store.add(await png(20, false, 1));
  const verso = await store.add(await png(-150, true, 0.8)); // photo prise de plus loin
  assert.equal(recto.background, 'pending'); // réponse immédiate, détourage remove.bg en arrière-plan
  await store.ready(recto.id);
  await store.ready(verso.id);
  assert.equal(store.info(store.get(recto.id)).background, 'removed-ai');
  store.align(recto.id);
  store.align(verso.id);
  const lr = keyFrame(store.segmentation(recto.id))!.lengthPx;
  const lv = keyFrame(store.segmentation(verso.id))!.lengthPx;
  assert.ok(Math.abs(lv / lr - 0.8) < 0.03, `rapport avant ${lv / lr}`);
  await store.resize(verso.id, lr / lv);
  const fv = keyFrame(store.segmentation(verso.id))!;
  assert.ok(Math.abs(fv.lengthPx - lr) < 10, `verso ${fv.lengthPx.toFixed(1)} / recto ${lr.toFixed(1)}`);
  assert.ok(fv.n[1] < -0.999, 'verso : dents au nord');
  restore();
});
