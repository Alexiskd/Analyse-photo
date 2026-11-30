/**
 * Version portable (clé USB) : HORS_LIGNE=1 → le logiciel ne tente aucun accès à internet. Les outils qui en ont
 * besoin (recherche des cotes dans les catalogues en ligne, données de langue de l'OCR, détourage IA distant) répondent
 * qu'ils sont indisponibles hors ligne ; tout le reste (détourage, mesures, profil, cleservia) est local.
 */
export const horsLigne = () => process.env.HORS_LIGNE === '1' || process.env.HORS_LIGNE === 'true';

export function exigerEnLigne(outil: string): void {
  if (horsLigne()) throw new Error(`${outil} indisponible dans la version hors ligne (aucun accès à internet).`);
}
