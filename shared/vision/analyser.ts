/**
 * Analyse complète d'une photo de clé plate, 100 % locale : détourage, orientation, repères.
 * Appelée par le Web Worker du navigateur. Fonction pure.
 */
import type { ProfilCle } from '../types';
import { couverture, detourer } from './detourage';
import { reduire, type ImageRGBA } from './image';
import { profilDuMasque, redresser, type Redressement } from './orientation';
import { trouverReperes, type ReperesGeometrie } from './reperes';

/** Grand côté de l'image de travail (px) : assez pour le millième de mm, assez peu pour rester instantané. */
export const COTE_TRAVAIL = 1400;

export interface Analyse {
  /** Clé détourée et redressée (tête à gauche, pointe à droite, dents en haut). */
  image: ImageRGBA;
  profil: ProfilCle;
  reperes: ReperesGeometrie;
  redressement: Redressement;
}

export class CleIntrouvable extends Error {
  constructor() {
    super('Clé introuvable sur la photo : pose-la seule sur un fond uni et reprends la photo.');
  }
}

export function analyser(photo: ImageRGBA): Analyse {
  const travail = reduire(photo, COTE_TRAVAIL);
  const masque = detourer(travail);
  const part = couverture(masque);
  // Rien de net sur la photo, ou un « objet » qui remplit tout le cadre : ce n'est pas une clé détourable.
  if (part < 0.004 || part > 0.85) throw new CleIntrouvable();
  const droit = redresser(travail, masque);
  const profil = profilDuMasque(droit.masque);
  const reperes = trouverReperes(profil);
  if (!(reperes.pointe - reperes.butee > 20) || !(reperes.basLame - reperes.hautLame > 4)) throw new CleIntrouvable();
  return { image: droit.image, profil, reperes, redressement: droit.redressement };
}
