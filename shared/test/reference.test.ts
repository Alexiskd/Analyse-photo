import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleFabRef, normFabricant, normReference, resoudre, type FabRefEntree } from '../reference';

const entree = (fabricant: string, reference: string): FabRefEntree => {
  const f = normFabricant(fabricant);
  const r = normReference(reference);
  return { cle: cleFabRef(f, r), fabricant, reference, fabricantNorm: f, referenceNorm: r };
};

test('référence : les variantes de saisie donnent la même clé', () => {
  for (const [f, r] of [['Silca', 'CA 2'], ['SILCA', 'ca-2'], ['silca s.p.a.', 'Ca.2']])
    assert.equal(cleFabRef(normFabricant(f), normReference(r)), 'SILCA|CA2');
});

test('référence : une saisie retrouve la fiche déjà enregistrée', () => {
  const base = [entree('Silca', 'CA2'), entree('JMA', 'TE8I')];
  assert.equal(resoudre('silca', 'ca 2', base).maniere, 'exacte');
  assert.equal(resoudre('', 'TE-8I', base).entree?.cle, 'JMA|TE8I', 'fabricant vide : la seule fiche de ce nom');
  assert.equal(resoudre('Jma', 'TE81', base).maniere, 'faute-de-frappe', 'I et 1 confondus');
  assert.equal(resoudre('Vachette', 'V5', base).maniere, 'nouvelle');
});
