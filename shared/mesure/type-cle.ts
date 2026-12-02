import type { TypeCle } from '../types';

/**
 * Règle ébauche / clé taillée : 0 ou 1 creux = ébauche (le cran de butée peut compter pour un creux),
 * 2 creux ou plus = clé taillée.
 */
export function typeCle(nombreDeCreux: number): TypeCle {
  return nombreDeCreux >= 2 ? 'taillee' : 'ebauche';
}

export const LIBELLE_TYPE: Record<TypeCle, string> = { ebauche: 'Ébauche', taillee: 'Clé taillée' };
