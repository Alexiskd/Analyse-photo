import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeMask, maskToNdArray, parseMask, refineMask, toNdArray } from '../src/analysis/claude-cutout';
import { eraseBackground } from '../src/analysis/bg-eraser';
import { segmentFromWorkMask, workChannels, workGray } from '../src/analysis/segmentation';

/** Clé nickel chaude texturée sur papier neutre, avec ombre portée lisse. */
function photo() {
  const [w, h] = [1600, 900];
  const inKey = (x: number, y: number) => (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1400 && y >= 400 && y < 470);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    if (inKey(x, y)) {
      const v = 125 + 35 * Math.sin(x / 13) + 12 * Math.sin(y / 5);
      rgb[i] = Math.round(v * 1.08); rgb[i + 1] = Math.round(v); rgb[i + 2] = Math.round(v * 0.9);
    } else {
      const k = inKey(x - 10, y - 14) ? 0.7 : 1;
      rgb[i] = rgb[i + 1] = Math.round(205 * k); rgb[i + 2] = Math.round(202 * k);
    }
  }
  return { rgb, w, h, inKey };
}

test('tableau numpy : 400 pixels au plus, forme [h, w, 3], uint8, listes imbriquées', () => {
  const { rgb, w, h } = photo();
  const a = toNdArray(rgb, w, h);
  assert.deepEqual(a.shape, [15, 26, 3]);
  assert.ok(a.shape[0] * a.shape[1] <= 400);
  assert.equal(a.dtype, 'uint8');
  const data = a.data as number[][][];
  assert.equal(data.length, 15);
  assert.equal(data[0].length, 26);
  assert.deepEqual(data[0][0], [205, 205, 202]);
  // ≈ 5 ko de JSON (≈ 3 000 tokens).
  assert.ok(JSON.stringify(a).length < 7_000);
  // Autre format : le budget reste respecté.
  const b = toNdArray(new Uint8Array(1255 * 2576 * 3), 1255, 2576);
  assert.ok(b.shape[0] * b.shape[1] <= 400 && b.shape[0] * b.shape[1] >= 360, `${b.shape}`);
});

test('masque numpy : forme vérifiée, valeurs 0/1', () => {
  assert.equal(parseMask({ mask: [[0, 1], [1]] }, 2, 2), null);
  assert.equal(parseMask({ mask: [[0, 1]] }, 2, 2), null);
  const m = parseMask({ mask: [[0, 1], [1, 0]] }, 2, 2)!;
  assert.deepEqual(Array.from(m), [0, 1, 1, 0]);
  assert.deepEqual(maskToNdArray(m, 2, 2), { shape: [2, 2], dtype: 'uint8', data: [[0, 1], [1, 0]] });
});

test('détourage Claude (API simulée, 400 px) : filtre puis découpe au pixel, ombre exclue', async () => {
  const { rgb, w, h, inKey } = photo();
  const a = toNdArray(rgb, w, h);
  const [gh, gw] = a.shape;
  // Réponse simulée de Claude : la clé à la résolution de la grille (centre de cellule).
  const grid = Array.from({ length: gh }, (_, y) => Array.from({ length: gw }, (_, x) => (inKey(((x + 0.5) / gw) * w, ((y + 0.5) / gh) * h) ? 1 : 0)));
  const prev = globalThis.fetch;
  process.env.CLAUDE_API_KEY = 'test';
  let sent = '';
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent = String(init?.body ?? '');
    return new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'report_mask', input: { mask: grid } }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const { mask } = await claudeMask(a);
    assert.ok(sent.includes('[15,26,3]') && sent.includes('uint8'), 'tableau numpy envoyé');
    const { scale, gray } = workGray(rgb, w, h);
    const fine = eraseBackground(workChannels(rgb, w, h, scale), gray);
    const refined = refineMask(mask, gh, gw, fine.mask, fine.gray.width, fine.gray.height);
    const seg = segmentFromWorkMask(refined, rgb, w, h, fine.gray, fine.edges);
    const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
    assert.ok(at(450, 440) && at(1000, 435) && at(1395, 435), 'clé présente (tête, lame, pointe)');
    assert.ok(!at(1000, 478) && !at(1405, 450) && !at(100, 100), 'fond et ombre exclus');
  } finally {
    globalThis.fetch = prev;
    delete process.env.CLAUDE_API_KEY;
  }
});

test('service Django (simulé) : photo envoyée en JPEG, masque numpy relu', async () => {
  const { djangoMask } = await import('../src/analysis/claude-cutout');
  const { rgb, w, h } = photo();
  const prev = globalThis.fetch;
  process.env.DJANGO_CUTOUT_URL = 'https://django.test/';
  let url = '';
  let gotFile = false;
  globalThis.fetch = (async (u: unknown, init?: { body?: FormData }) => {
    url = String(u);
    gotFile = init?.body instanceof FormData && init.body.get('file') instanceof Blob && init.body.get('pixels') === '400';
    return new Response(JSON.stringify({ input: { shape: [15, 26, 3] }, mask: { shape: [2, 3], dtype: 'uint8', data: [[0, 1, 1], [0, 1, 0]] }, note: 'ok' }), { status: 200 });
  }) as typeof fetch;
  try {
    const r = await djangoMask(rgb, w, h);
    assert.equal(url, 'https://django.test/api/cutout');
    assert.ok(gotFile, 'photo et grille envoyées');
    assert.equal(r.gh, 2);
    assert.equal(r.gw, 3);
    assert.deepEqual(Array.from(r.mask), [0, 1, 1, 0, 1, 0]);
  } finally {
    globalThis.fetch = prev;
    delete process.env.DJANGO_CUTOUT_URL;
  }
});
