import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embeddedJson, parseJsonDimensions, parsePage, sanitizeDimensions } from '../src/analysis/catalogue/catalog-lookup';
import { rankSources, sourceOfHost } from '../src/analysis/catalogue/catalog-sources';

test('JSON : clés de cotes à toute profondeur (réponse d’API interne)', () => {
  const api = { data: { product: { code: 'LW4', specs: { blade_length_mm: '27,0', bladeWidth: 8.4, depthIncrement: { value: '0.38 mm' } } } } };
  assert.deepEqual(parseJsonDimensions(api), { bladeLengthMm: 27, bladeWidthMm: 8.4, depthStepMm: 0.38 });
});

test('JSON : paires schema.org { name, value }', () => {
  const ld = { '@type': 'Product', sku: 'CS14R', additionalProperty: [{ '@type': 'PropertyValue', name: 'Blade Length', value: '24.5 mm' }, { name: 'Overall length', value: 52 }] };
  assert.deepEqual(parseJsonDimensions(ld), { bladeLengthMm: 24.5, keyLengthMm: 52 });
});

test('page : JSON-LD embarqué complète le DOM', () => {
  const html = `<html><head><script type="application/ld+json">{"sku":"LW4","additionalProperty":[{"name":"Blade width","value":"8.4 mm"}]}</script></head>
    <body><p>Silca LW4</p><ul><li>Blade Length in mm 27</li></ul></body></html>`;
  assert.equal(embeddedJson(html).length, 1);
  assert.deepEqual(parsePage(html), { dims: { bladeLengthMm: 27, bladeWidthMm: 8.4 }, fromJson: true });
});

test('contributions : valeurs aberrantes ou inconnues rejetées', () => {
  assert.deepEqual(sanitizeDimensions({ bladeLengthMm: '27', bladeWidthMm: 400, foo: 3, depthStepMm: 0.5 }), { bladeLengthMm: 27, depthStepMm: 0.5 });
});

test('sources : hôte → catalogue, Silca en tête, marque lue prioritaire', () => {
  assert.equal(sourceOfHost('www.silca.biz')?.id, 'silca');
  assert.equal(sourceOfHost('shop.jma.es')?.id, 'jma');
  assert.equal(sourceOfHost('example.com'), undefined);
  assert.equal(rankSources('LW4')[0].id, 'silca');
  assert.equal(rankSources('XYZ', 'JMA')[0].id, 'jma');
});
