/**
 * État d'un scan et ses actions. La photo part dans le Web Worker ; tout le reste (placement, échelle, mesures)
 * passe par les fonctions pures de shared/mesure.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ECHELLE_VIDE, estimerEchelle, proposerCote } from '../../../shared/mesure/echelle';
import { appliquerModele } from '../../../shared/mesure/modele';
import { ajouterCreux, deplacerCreux, hauteurLame, longueurLame, mesurer, placementInitial, recalculerCreux, retirerCreux } from '../../../shared/mesure/placement';
import { typeCle } from '../../../shared/mesure/type-cle';
import { normReference } from '../../../shared/reference';
import { MODELE_NEUTRE, type CreuxMesure, type Ebauche, type Echelle, type Modele, type Placement, type Profil, type ProfilCle, type TypeCle } from '../../../shared/types';
import type { ReperesGeometrie } from '../../../shared/vision/reperes';
import { api } from '../api';
import type { Demande, Reponse } from './analyse.worker';

export type Barre = 'butee' | 'pointe' | 'basLame' | 'hautLame';

export interface ScanPret {
  /** Photo redressée et détourée (URL locale). */
  url: string;
  blob: Blob;
  largeur: number;
  hauteur: number;
  profil: ProfilCle;
  geometrie: ReperesGeometrie;
  placementAuto: Placement;
  placement: Placement;
}

export interface Scan {
  id: string;
  /** Photo d'origine, affichée tout de suite pendant l'analyse. */
  apercu: string;
  etat: 'analyse' | 'pret' | 'erreur';
  erreur?: string;
  pret?: ScanPret;
  fabricant: string;
  reference: string;
  echelle: Echelle;
  /** Référence du catalogue qui a servi à estimer l'échelle. */
  estimation: string | null;
  /** Nombre de creux donné par l'utilisateur (null : automatique). */
  nombre: number | null;
  sauvegarde: 'aucune' | 'en-cours' | 'faite' | 'echec';
  valide: boolean;
}

const versDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resoudre, rejeter) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resoudre(String(lecteur.result));
    lecteur.onerror = () => rejeter(lecteur.error);
    lecteur.readAsDataURL(blob);
  });

/** Cotes de l'échelle d'après la référence tapée, sinon estimées d'après les proportions de la lame. */
function echelleDuCatalogue(s: Scan, catalogue: readonly Ebauche[]): Pick<Scan, 'echelle' | 'estimation'> {
  // Les cotes venues du catalogue sont remises à zéro ; une cote saisie est figée et reste.
  let e: Echelle = {
    xMm: s.echelle.sourceX === 'saisie' ? s.echelle.xMm : null,
    yMm: s.echelle.sourceY === 'saisie' ? s.echelle.yMm : null,
    sourceX: s.echelle.sourceX === 'saisie' ? 'saisie' : 'aucune',
    sourceY: s.echelle.sourceY === 'saisie' ? 'saisie' : 'aucune',
  };
  const cle = normReference(s.reference);
  const fiche = cle ? catalogue.find((c) => normReference(c.reference) === cle) : undefined;
  if (fiche) {
    e = proposerCote(proposerCote(e, 'x', fiche.xMm, 'reference'), 'y', fiche.yMm, 'reference');
    if (fiche.xMm || fiche.yMm) return { echelle: e, estimation: null };
  }
  const p = s.pret?.placement;
  const proche = p ? estimerEchelle(longueurLame(p), hauteurLame(p), catalogue) : null;
  if (!proche) return { echelle: e, estimation: null };
  e = proposerCote(proposerCote(e, 'x', proche.xMm, 'estimee'), 'y', proche.yMm, 'estimee');
  return { echelle: e, estimation: e.sourceX === 'estimee' || e.sourceY === 'estimee' ? proche.libelle : null };
}

export function useScan(catalogue: readonly Ebauche[]) {
  const [scan, setScan] = useState<Scan | null>(null);
  const modele = useRef<Modele>(MODELE_NEUTRE);
  const worker = useRef<Worker | null>(null);
  const numero = useRef(0);
  const courant = useRef<Scan | null>(null);
  courant.current = scan;

  useEffect(() => {
    api.modele().then((m) => (modele.current = m)).catch(() => undefined);
    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, []);

  /** Envoie le scan au serveur ; la photo n'est jointe que la première fois. */
  const sauver = useCallback(async (s: Scan, valide: boolean, avecImage: boolean): Promise<void> => {
    if (!s.pret) return;
    setScan((c) => (c?.id === s.id ? { ...c, sauvegarde: 'en-cours' } : c));
    const transport = (v: number[]) => v.map((y) => (Number.isFinite(y) ? Math.round(y) : null));
    try {
      const recu = await api.enregistrerScan({
        id: s.id,
        image: avecImage ? await versDataUrl(s.pret.blob) : undefined,
        largeur: s.pret.largeur,
        hauteur: s.pret.hauteur,
        fabricant: s.fabricant,
        reference: s.reference,
        echelle: s.echelle,
        placementAuto: s.pret.placementAuto,
        placement: s.pret.placement,
        profil: { haut: transport(s.pret.profil.haut), bas: transport(s.pret.profil.bas) },
        valide,
      });
      modele.current = recu.modele;
      setScan((c) => (c?.id === s.id ? { ...c, sauvegarde: 'faite', valide: c.valide || valide } : c));
    } catch {
      setScan((c) => (c?.id === s.id ? { ...c, sauvegarde: 'echec' } : c));
    }
  }, []);

  /** Nouvelle photo : affichée tout de suite, analysée dans le Web Worker. */
  const charger = useCallback(
    (photo: Blob) => {
      const precedent = courant.current;
      if (precedent) {
        URL.revokeObjectURL(precedent.apercu);
        if (precedent.pret) URL.revokeObjectURL(precedent.pret.url);
      }
      const id = crypto.randomUUID();
      const depart: Scan = { id, apercu: URL.createObjectURL(photo), etat: 'analyse', fabricant: '', reference: '', echelle: ECHELLE_VIDE, estimation: null, nombre: null, sauvegarde: 'aucune', valide: false };
      setScan(depart);
      worker.current ??= new Worker(new URL('./analyse.worker.ts', import.meta.url), { type: 'module' });
      const demande: Demande = { id: ++numero.current, photo };
      worker.current.onmessage = (e: MessageEvent<Reponse>) => {
        const r = e.data;
        if (r.id !== numero.current) return;
        if (!r.ok) {
          setScan((c) => (c?.id === id ? { ...c, etat: 'erreur', erreur: r.message } : c));
          return;
        }
        // Repères de la géométrie corrigés par le modèle, puis creux : tout est posé d'un coup, sans file d'attente.
        const reperes = appliquerModele(r.reperes, modele.current);
        const placement = recalculerCreux(r.profil, placementInitial(reperes), { seuil: modele.current.seuilCreux, nombre: null });
        const pret: ScanPret = { url: URL.createObjectURL(r.image), blob: r.image, largeur: r.largeur, hauteur: r.hauteur, profil: r.profil, geometrie: r.reperes, placementAuto: placement, placement };
        const base = courant.current?.id === id ? courant.current : depart;
        const suivant: Scan = { ...base, etat: 'pret', pret };
        const complet = { ...suivant, ...echelleDuCatalogue(suivant, catalogue) };
        setScan(complet);
        void sauver(complet, false, true);
      };
      worker.current.postMessage(demande);
    },
    [catalogue, sauver],
  );

  /** Applique une modification au placement du scan prêt. */
  const modifier = useCallback((f: (p: Placement, s: Scan & { pret: ScanPret }) => Placement) => {
    setScan((s) => {
      if (!s?.pret) return s;
      const pret = s.pret;
      return { ...s, pret: { ...pret, placement: f(pret.placement, { ...s, pret }) } };
    });
  }, []);

  const options = (s: Scan) => ({ seuil: modele.current.seuilCreux, nombre: s.nombre });

  const actions = useMemo(
    () => ({
      /** Barre déplacée à la main : elle n'est plus jamais recalculée ; les creux automatiques suivent. */
      deplacerBarre: (barre: Barre, valeur: number) =>
        modifier((p, s) => {
          const borne = barre === 'butee' || barre === 'pointe' ? s.pret.largeur : s.pret.hauteur;
          const suivant: Placement = { ...p, [barre]: { valeur: Math.min(borne, Math.max(0, valeur)), manuel: true } };
          if (suivant.pointe.valeur - suivant.butee.valeur < 10 || suivant.basLame.valeur - suivant.hautLame.valeur < 4) return p;
          return recalculerCreux(s.pret.profil, suivant, options(s));
        }),
      deplacerCreux: (id: string, x: number, y?: number) => modifier((p, s) => deplacerCreux(s.pret.profil, p, id, x, y)),
      ajouterCreux: (profil: Profil) => modifier((p, s) => ajouterCreux(s.pret.profil, p, profil)),
      retirerCreux: (profil: Profil, id?: string) => modifier((p, s) => retirerCreux(s.pret.profil, p, profil, id)),
      /** Nombre de creux donné : l'app garde les N meilleurs (les repères placés à la main restent). */
      definirNombre: (nombre: number | null) =>
        setScan((s) => {
          if (!s) return s;
          const suivant = { ...s, nombre };
          if (!s.pret) return suivant;
          const placement = recalculerCreux(s.pret.profil, s.pret.placement, { seuil: modele.current.seuilCreux, nombre }, { force: true });
          return { ...suivant, pret: { ...s.pret, placement } };
        }),
      basculerDoubleProfil: () =>
        modifier((p, s) => {
          const suivant = { ...p, doubleProfil: !p.doubleProfil };
          return suivant.doubleProfil ? recalculerCreux(s.pret.profil, suivant, options(s), { force: true, seulement: 'bas' }) : suivant;
        }),
      definirReference: (fabricant: string, reference: string) =>
        setScan((s) => {
          if (!s) return s;
          const suivant = { ...s, fabricant, reference };
          return { ...suivant, ...echelleDuCatalogue(suivant, catalogue) };
        }),
      /** Cote tapée : figée, plus jamais remplacée par le catalogue ou l'estimation. */
      saisirCote: (axe: 'x' | 'y', valeurMm: number | null) =>
        setScan((s) => {
          if (!s) return s;
          const suivant = { ...s, echelle: proposerCote(s.echelle, axe, valeurMm, 'saisie') };
          return valeurMm === null ? { ...suivant, ...echelleDuCatalogue(suivant, catalogue) } : suivant;
        }),
      /** Valider : fige tout le placement et l'enregistre ; les corrections font avancer le modèle. */
      valider: () => {
        const s = courant.current;
        if (!s?.pret) return;
        const p = s.pret.placement;
        const fige: Placement = {
          ...p,
          butee: { ...p.butee, manuel: true },
          pointe: { ...p.pointe, manuel: true },
          basLame: { ...p.basLame, manuel: true },
          hautLame: { ...p.hautLame, manuel: true },
          creux: p.creux.map((c) => ({ ...c, manuel: true })),
          creuxFiges: true,
        };
        const suivant: Scan = { ...s, pret: { ...s.pret, placement: fige } };
        setScan(suivant);
        void sauver(suivant, true, s.sauvegarde === 'echec' || s.sauvegarde === 'aucune');
      },
    }),
    [catalogue, modifier, sauver],
  );

  const mesures: CreuxMesure[] = useMemo(() => (scan?.pret ? mesurer(scan.pret.placement, scan.echelle) : []), [scan?.pret, scan?.echelle]);
  const type: TypeCle | null = scan?.pret ? typeCle(mesures.filter((m) => m.profil === 'haut').length) : null;

  return { scan, mesures, type, charger, ...actions };
}

export type ScanActions = ReturnType<typeof useScan>;
