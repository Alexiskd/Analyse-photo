/**
 * Web Worker du scan : décodage de la photo, détourage, orientation et repères, hors du fil de l'interface.
 * Tout est local au navigateur, sans API externe.
 */
import type { ProfilCle } from '../../../shared/types';
import { COTE_TRAVAIL, analyser } from '../../../shared/vision/analyser';
import type { Redressement } from '../../../shared/vision/orientation';
import type { ReperesGeometrie } from '../../../shared/vision/reperes';

export interface Demande {
  id: number;
  photo: Blob;
}

export type Reponse =
  | { id: number; ok: true; image: Blob; largeur: number; hauteur: number; profil: ProfilCle; reperes: ReperesGeometrie; redressement: Redressement; dureeMs: number }
  | { id: number; ok: false; message: string };

interface Portee {
  onmessage: ((e: MessageEvent<Demande>) => void) | null;
  postMessage(message: Reponse): void;
}
const portee = self as unknown as Portee;

async function traiter({ id, photo }: Demande): Promise<Reponse> {
  if (typeof OffscreenCanvas === 'undefined') return { id, ok: false, message: 'Navigateur trop ancien pour analyser la photo : mets-le à jour.' };
  const debut = performance.now();
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  const echelle = Math.min(1, COTE_TRAVAIL / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * echelle));
  const h = Math.max(1, Math.round(bitmap.height * echelle));
  const entree = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  if (!entree) return { id, ok: false, message: 'Lecture de la photo impossible.' };
  // Fond blanc sous les images à fond transparent.
  entree.fillStyle = '#fff';
  entree.fillRect(0, 0, w, h);
  entree.imageSmoothingQuality = 'high';
  entree.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const pixels = entree.getImageData(0, 0, w, h);

  const r = analyser({ largeur: w, hauteur: h, data: pixels.data });

  const sortie = new OffscreenCanvas(r.image.largeur, r.image.hauteur);
  const ctx = sortie.getContext('2d');
  if (!ctx) return { id, ok: false, message: 'Rendu de la photo impossible.' };
  const donnees = new ImageData(r.image.largeur, r.image.hauteur);
  donnees.data.set(r.image.data);
  ctx.putImageData(donnees, 0, 0);
  const image = await sortie.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  return { id, ok: true, image, largeur: r.image.largeur, hauteur: r.image.hauteur, profil: r.profil, reperes: r.reperes, redressement: r.redressement, dureeMs: Math.round(performance.now() - debut) };
}

portee.onmessage = (e) => {
  traiter(e.data)
    .catch((erreur: unknown): Reponse => ({ id: e.data.id, ok: false, message: erreur instanceof Error ? erreur.message : 'Analyse impossible.' }))
    .then((reponse) => portee.postMessage(reponse));
};
