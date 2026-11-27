/**
 * Dimensionnement du stockage des scans sur la taille maximale de la base (750 Mo par défaut). Partie pure.
 *
 * Mesuré sur la base en service : un scan avec sa photo complète pèse environ 70 Ko (photo WebP ≈ 45 Ko + vignette,
 * mesures, descripteurs, questionnaire), un scan réduit à son aperçu environ 50 Ko, un scan archivé (vignette et
 * mesures) environ 10 Ko ; une base vide pèse environ 8 Mo.
 */
export const KO_PHOTO_COMPLETE = 70;
export const KO_APERCU = 50;
export const KO_ARCHIVE = 10;
export const MO_BASE_VIDE = 8;

/**
 * Paliers pour une base de `maxMo` : nombre de scans récents gardés avec leur photo complète, et nombre de scans
 * gardés avec une image (photo complète ou aperçu) et leurs descripteurs. Pour 750 Mo : 3 000 photos complètes
 * (≈ 210 Mo) et 10 000 scans avec image (7 000 aperçus ≈ 350 Mo) ; le reste de la place sert aux scans archivés.
 */
export function paliersStockage(maxMo: number): { originaux: number; apercus: number } {
  return { originaux: Math.round(maxMo * 4), apercus: Math.round((maxMo * 40) / 3) };
}

/**
 * Capacité estimée : scans enregistrables en tout avant que les plus anciens ne soient résumés (paliers pleins, puis
 * archives jusqu'à la taille maximale), et scans encore enregistrables d'ici là.
 */
export function capaciteStockage(maxMo: number, originaux: number, apercus: number, scansActuels: number): { scansMax: number; scansRestants: number } {
  const ko = (maxMo - MO_BASE_VIDE) * 1024;
  const avecPhoto = Math.min(originaux, Math.floor(ko / KO_PHOTO_COMPLETE));
  const reste1 = ko - avecPhoto * KO_PHOTO_COMPLETE;
  const avecApercu = Math.min(Math.max(0, apercus - originaux), Math.floor(reste1 / KO_APERCU));
  const archives = Math.max(0, Math.floor((reste1 - avecApercu * KO_APERCU) / KO_ARCHIVE));
  const scansMax = avecPhoto + avecApercu + archives;
  return { scansMax, scansRestants: Math.max(0, scansMax - scansActuels) };
}
