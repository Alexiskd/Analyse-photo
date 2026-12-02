/**
 * Export CSV du rapport : les profondeurs en mm seulement (aucun pixel, aucun échelon de profondeur).
 * Une ligne par scan et par profil ; séparateur « ; » et virgule décimale, pour s'ouvrir tel quel dans Excel en
 * français. Fonction pure.
 */
import type { LigneRapport, Profil } from '../../../shared/types';

/** Cellule protégée : guillemets si besoin, et apostrophe devant un texte qu'Excel prendrait pour une formule. */
const cellule = (texte: string): string => {
  const v = /^[=+\-@]/.test(texte) ? `'${texte}` : texte;
  return /[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};
const mm = (v: number | null): string => (v === null ? '' : v.toFixed(3).replace('.', ','));

export function csvDesProfondeurs(lignes: readonly LigneRapport[]): string {
  const rangees: Array<{ scan: LigneRapport; profil: Profil; valeurs: Array<number | null> }> = [];
  for (const scan of lignes)
    for (const profil of ['haut', 'bas'] as const) {
      const valeurs = scan.creux.filter((c) => c.profil === profil).sort((a, b) => a.rang - b.rang).map((c) => c.profondeurMm);
      if (valeurs.length || profil === 'haut') rangees.push({ scan, profil, valeurs });
    }
  const colonnes = Math.max(1, ...rangees.map((r) => r.valeurs.length));
  const entete = ['Date', 'Fabricant', 'Référence', 'Type', 'Profil', ...Array.from({ length: colonnes }, (_, i) => `Creux ${i + 1} (mm)`)];
  const corps = rangees.map(({ scan, profil, valeurs }) =>
    [
      scan.date.slice(0, 16).replace('T', ' '),
      scan.fabricant ?? '',
      scan.reference ?? '',
      scan.type === 'taillee' ? 'Clé taillée' : scan.type === 'ebauche' ? 'Ébauche' : '',
      profil,
      ...Array.from({ length: colonnes }, (_, i) => mm(valeurs[i] ?? null)),
    ]
      .map(cellule)
      .join(';'),
  );
  // BOM : Excel lit le fichier en UTF-8.
  return `\uFEFF${[entete.map(cellule).join(';'), ...corps].join('\r\n')}\r\n`;
}
