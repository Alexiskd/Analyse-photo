import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToLines, parseDimensions, parseSearchResults } from '../src/analysis/catalogue/catalog-lookup';
import { parseIdentification } from '../src/analysis/identification/identify';
import { catalogScale } from '../src/analysis/mesure/measure';

test('DOM : tableau « Uses / Blade Length / Blade Width » d’une fiche produit', () => {
  const html = `<html><head><script>var x = "Blade Length 99 mm";</script></head><body>
    <h1>Silca LW35 Key Blank</h1><p>Silca key blank LW35</p>
    <table><tr><th>Uses</th><th>Blade Length</th><th>Blade Width</th></tr>
    <tr><td>Window locks</td><td>21.5 mm</td><td>8.8&nbsp;mm</td></tr></table></body></html>`;
  assert.deepEqual(parseDimensions(htmlToLines(html)), { bladeLengthMm: 21.5, bladeWidthMm: 8.8 });
});

test('DOM : caractéristiques « libellé valeur » (anglais et français)', () => {
  const en = htmlToLines('<ul><li>Brand SILCA</li><li>Blade height in mm 6.35</li><li>Blade Length in mm 17.4</li></ul>');
  assert.deepEqual(parseDimensions(en), { bladeLengthMm: 17.4, bladeWidthMm: 6.35 });
  const fr = htmlToLines('<dl><dt>Longueur totale</dt><dd>56,5 mm</dd><dt>Longueur de lame</dt><dd>27 mm</dd><dt>Largeur de lame</dt><dd>8,4 mm</dd></dl>');
  assert.deepEqual(parseDimensions(fr), { keyLengthMm: 56.5, bladeLengthMm: 27, bladeWidthMm: 8.4 });
});

test('DOM : texte aplati « Uses Blade Length Blade Width / Cylinders 27.000mm 8.400mm »', () => {
  const lines = ['Uses Blade Length Blade Width', 'Cylinders 27.000mm 8.400mm'];
  assert.deepEqual(parseDimensions(lines), { bladeLengthMm: 27, bladeWidthMm: 8.4 });
});

test('DOM : valeurs aberrantes ignorées', () => {
  assert.deepEqual(parseDimensions(['Blade Length 500 mm', 'Blade Width 0.2 mm']), {});
});

test('résultats du moteur HTML : liens décodés', () => {
  const html = `<div><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Flsc.com.au%2Fsilca-blank-te5&amp;rut=x">Silca <b>TE5</b> blank</a>
    <a class="result__a" href="https://example.com/te5">TE5 key</a><a class="other" href="https://x.y">x</a></div>`;
  assert.deepEqual(parseSearchResults(html), [
    { url: 'https://lsc.com.au/silca-blank-te5', title: 'Silca TE5 blank' },
    { url: 'https://example.com/te5', title: 'TE5 key' },
  ]);
});

test('identification : textes recto / verso triés en fabricants et références (JSON)', () => {
  const id = parseIdentification({
    name: ' TE5 ',
    brand: 'Tesa',
    texts: [
      { text: 'TE5', face: 'recto', kind: 'reference' },
      { text: 'MADE IN SPAIN', face: 'recto', kind: 'autre' },
      { text: 'TESA', face: 'verso', kind: 'fabricant' },
      { text: '', face: 'verso', kind: 'reference' },
      { text: 'X1', face: 'bidon', kind: 'bidon' },
    ],
    candidates: [{ brand: 'Silca', reference: 'TE5' }, { brand: 'JMA', reference: 'TE-5D' }, { brand: 'x' }],
    confidence: 1.4,
    cut_sides: 'un',
  });
  assert.equal(id.name, 'TE5');
  assert.equal(id.confidence, 1);
  assert.deepEqual(id.texts, [
    { text: 'TE5', face: 'recto', kind: 'reference' },
    { text: 'MADE IN SPAIN', face: 'recto', kind: 'autre' },
    { text: 'TESA', face: 'verso', kind: 'fabricant' },
    { text: 'X1', face: 'recto', kind: 'autre' },
  ]);
  assert.deepEqual(id.fabricants, ['TESA', 'Tesa']);
  assert.deepEqual(id.references, ['TE5', 'TE-5D']);
  assert.equal(id.candidates.length, 2);
  assert.equal(id.cutSides, 'un');
  const empty = parseIdentification(undefined);
  assert.equal(empty.name, null);
  assert.deepEqual(empty.references, []);
});

test('échelle catalogue : longueur de lame en priorité', () => {
  const m = { bladeLengthPx: 430, lengthPx: 867, bladeWidthPx: 146 };
  assert.deepEqual(catalogScale(m, { bladeLengthMm: 29, keyLengthMm: 59 }), { mmPerPx: 29 / 430, basis: 'lame', catalogMm: 29, measuredPx: 430 });
  assert.equal(catalogScale(m, { keyLengthMm: 59 })!.basis, 'longueur');
  assert.equal(catalogScale(m, { bladeWidthMm: 9.9 })!.basis, 'largeur');
  assert.equal(catalogScale(m, {}), null);
});

test('DOM : pas de profondeur (code de taille)', () => {
  assert.deepEqual(parseDimensions(['Blade Length 27 mm', 'Depth increment 0.5 mm']), { bladeLengthMm: 27, depthStepMm: 0.5 });
  assert.deepEqual(parseDimensions(['Pas de profondeur : 0,3 mm']), { depthStepMm: 0.3 });
  assert.deepEqual(parseDimensions(['Depth step 4 mm']), {});
});
