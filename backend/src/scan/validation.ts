/**
 * Lecture stricte d'un scan envoyé par le navigateur : tout ce qui n'a pas la forme attendue est refusé.
 * Fonctions pures.
 */
import type { Echelle, Placement, ProfilTransport, Repere, RepereCreux, ScanEnvoi, SourceCote } from '../../../shared/types';

export class ScanInvalide extends Error {}

const refuser = (quoi: string): never => {
  throw new ScanInvalide(`Scan invalide : ${quoi}.`);
};

const objet = (v: unknown, quoi: string): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : refuser(quoi));
const nombre = (v: unknown, quoi: string, min = -1e5, max = 1e5): number => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : refuser(quoi));
const booleen = (v: unknown, quoi: string): boolean => (typeof v === 'boolean' ? v : refuser(quoi));
const texte = (v: unknown, quoi: string, max: number): string => (typeof v === 'string' && v.length <= max ? v.trim() : refuser(quoi));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCES: readonly SourceCote[] = ['saisie', 'reference', 'estimee', 'aucune'];
/** Photo redressée : data URL JPEG, 6 Mo au plus. */
const IMAGE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

function repere(v: unknown, quoi: string): Repere {
  const o = objet(v, quoi);
  return { valeur: nombre(o.valeur, quoi), manuel: booleen(o.manuel, quoi) };
}

function placement(v: unknown, quoi: string): Placement {
  const o = objet(v, quoi);
  const creux = Array.isArray(o.creux) && o.creux.length <= 60 ? o.creux : refuser(`${quoi} (creux)`);
  return {
    butee: repere(o.butee, `${quoi} (cran de butée)`),
    pointe: repere(o.pointe, `${quoi} (pointe)`),
    basLame: repere(o.basLame, `${quoi} (côté bas lame)`),
    hautLame: repere(o.hautLame, `${quoi} (côté haut lame)`),
    creux: creux.map((c): RepereCreux => {
      const r = objet(c, `${quoi} (creux)`);
      return {
        id: texte(r.id, `${quoi} (creux)`, 12),
        profil: r.profil === 'haut' || r.profil === 'bas' ? r.profil : refuser(`${quoi} (profil d'un creux)`),
        x: nombre(r.x, `${quoi} (creux)`),
        y: nombre(r.y, `${quoi} (creux)`),
        manuel: booleen(r.manuel, `${quoi} (creux)`),
      };
    }),
    creuxFiges: booleen(o.creuxFiges, quoi),
    doubleProfil: booleen(o.doubleProfil, quoi),
  };
}

function echelle(v: unknown): Echelle {
  const o = objet(v, 'échelle');
  const cote = (x: unknown) => (x === null ? null : nombre(x, 'échelle (cote en mm)', 0.001, 500));
  const source = (x: unknown) => (SOURCES.includes(x as SourceCote) ? (x as SourceCote) : refuser('échelle (source)'));
  return { xMm: cote(o.xMm), yMm: cote(o.yMm), sourceX: source(o.sourceX), sourceY: source(o.sourceY) };
}

function profil(v: unknown): ProfilTransport {
  const o = objet(v, 'profil');
  const bord = (x: unknown) => {
    const t = Array.isArray(x) && x.length <= 5000 ? x : refuser('profil');
    return t.map((y) => (y === null ? null : nombre(y, 'profil')));
  };
  return { haut: bord(o.haut), bas: bord(o.bas) };
}

export function lireScan(corps: unknown): ScanEnvoi {
  const o = objet(corps, 'corps');
  const id = typeof o.id === 'string' && UUID.test(o.id) ? o.id.toLowerCase() : refuser('identifiant');
  let image: string | undefined;
  if (o.image !== undefined) image = typeof o.image === 'string' && o.image.length <= 8_400_000 && IMAGE.test(o.image) ? o.image : refuser('image');
  return {
    id,
    image,
    largeur: nombre(o.largeur, 'largeur', 16, 10000),
    hauteur: nombre(o.hauteur, 'hauteur', 16, 10000),
    fabricant: texte(o.fabricant ?? '', 'fabricant', 80),
    reference: texte(o.reference ?? '', 'référence', 80),
    echelle: echelle(o.echelle),
    placementAuto: placement(o.placementAuto, 'placement automatique'),
    placement: placement(o.placement, 'placement'),
    profil: profil(o.profil),
    valide: booleen(o.valide, 'validation'),
  };
}
